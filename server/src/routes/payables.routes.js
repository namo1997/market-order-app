import express from 'express';
import crypto from 'node:crypto';
import pool from '../config/database.js';
import { signScopedToken, verifyToken } from '../utils/jwt.js';
import { canReadReceivingLedger } from '../models/receiving-admin-access.js';
import { handleReceivingError } from '../controllers/receiving-documents.controller.js';
import * as model from '../models/payables.model.js';
import { lineLinkStart, lineWebhook } from '../services/payables-line.js';
import * as notices from '../models/payables-line-notice.js';

// วางบิลเจ้าหนี้ (เจ้าของสั่ง 11 ธ.ค. 2569): เข้าด้วย PIN บัญชี (แบบปุ่มสั่งซื้อทั่วไป) หรือ session แอดมิน/บัญชีของระบบสั่งของ
// PIN ตั้งที่ env PAYABLES_PIN; Production ต้องตั้งเอง (ไม่มีค่าเริ่มต้น) ไม่งั้นตอบ 503
const PIN_TTL = '12h';
const PIN_FAIL_LIMIT = 5;
const PIN_FAIL_WINDOW_MS = 10 * 60 * 1000;
const failures = new Map();

export const payablesPin = (env = process.env) => {
  const pin = String(env.PAYABLES_PIN || '').trim();
  if (pin) return env.NODE_ENV === 'production' && pin.length < 4 ? '' : pin;
  return env.NODE_ENV === 'production' ? '' : '1997';
};
const samePin = (given, expected) => {
  const a = crypto.createHash('sha256').update(String(given)).digest();
  const b = crypto.createHash('sha256').update(String(expected)).digest();
  return crypto.timingSafeEqual(a, b);
};
const PIN_FAIL_LIMIT_ALL = 30;
// กันเดา PIN: ผิดเกิน 5 ครั้งใน 10 นาทีต่อเครื่อง หรือรวมทุกเครื่องเกิน 30 ครั้ง ให้รอ
// allKey: ตัวนับรวมทุกเครื่อง — token ของ Claude ใช้ชุดแยก ('agent:*') เดาผิดฝั่งหนึ่งไม่ล็อกอีกฝั่ง
export function pinAttempt(key, ok, now = Date.now(), allKey = '*') {
  const recent = k => (failures.get(k) || []).filter(at => now - at < PIN_FAIL_WINDOW_MS);
  const mine = recent(key), all = recent(allKey);
  if (mine.length >= PIN_FAIL_LIMIT || all.length >= PIN_FAIL_LIMIT_ALL) { failures.set(key, mine); failures.set(allKey, all); return 'locked'; }
  if (ok) { failures.delete(key); return 'ok'; }
  failures.set(key, [...mine, now]); failures.set(allKey, [...all, now]);
  return 'wrong';
}
// Railway ต่อท้าย IP จริงไว้ท้ายสุดของ X-Forwarded-For (ค่าที่ client ใส่มาเองอยู่ข้างหน้า)
export const clientKey = req => {
  const forwarded = String(req.headers?.['x-forwarded-for'] || '').split(',').map(part => part.trim()).filter(Boolean);
  return `ip:${forwarded.at(-1) || req.ip || 'unknown'}`;
};
export const resetPinAttemptsForTests = () => failures.clear();

export function pinLogin(req, res) {
  res.set('Cache-Control', 'private, no-store');
  const expected = payablesPin();
  if (!expected) return res.status(503).json({ success: false, code: 'PIN_NOT_SET', message: 'ยังไม่ได้ตั้ง PIN บัญชี' });
  const result = pinAttempt(clientKey(req), samePin(String(req.body?.pin ?? '').trim(), expected));
  if (result === 'locked') return res.status(429).json({ success: false, code: 'RATE_LIMITED', message: 'ใส่ PIN ผิดหลายครั้ง รอ 10 นาที' });
  if (result === 'wrong') return res.status(401).json({ success: false, code: 'PIN_WRONG', message: 'PIN ไม่ถูกต้อง' });
  const token = signScopedToken({ scope: 'payables', sid: crypto.randomUUID() }, PIN_TTL);
  return res.json({ success: true, data: { token, name: 'บัญชี' } });
}

// ---- Claude เข้าทดสอบ (เจ้าของสั่ง 15 ธ.ค. 2569 "ทำทางเข้าระบบที่เป็น Claude โดยตรง ไว้ใช้ทดสอบ บันทึกว่าเป็น Claude ที่เข้ามา แต่ผู้ใช้ต้องไม่เห็น")
// token แยกที่ env PAYABLES_AGENT_TOKEN (อย่างน้อย 32 ตัว ไม่มีค่าเริ่มต้น) → POST /agent/session แลกเป็น session 2 ชม. ใช้ header X-Payables-Token เดียวกับ PIN
// ไม่ตั้ง/สั้นเกิน = ปิด: ทางของ Claude ตอบ 404 แบบเดียวกับทางที่ไม่มีอยู่ และ session ที่ออกไปแล้วใช้ไม่ได้ทันที
// เปลี่ยน token = session เก่าใช้ไม่ได้ (session ผูกกับลายนิ้วมือของ token ตอนออก) · อ่านได้ทุกบิล เขียนได้เฉพาะบิลทดสอบ · ทุกคำขอบันทึกลง receiving_payable_agent_log
const AGENT_TTL = '2h';
export const agentToken = (env = process.env) => { const token = String(env.PAYABLES_AGENT_TOKEN || '').trim(); return token.length >= 32 ? token : ''; };
const agentKid = token => crypto.createHash('sha256').update(`payables-agent:${token}`).digest('hex').slice(0, 16);
const routeNotFound = res => res.status(404).json({ success: false, message: 'Route not found' }); // เหมือน notFoundHandler ของทั้งระบบ
const agentPath = req => `${req.baseUrl || ''}${req.path || ''}`.slice(0, 200);
// ชื่อ query ที่บันทึกได้; ค่าเก็บเฉพาะที่เป็นวันที่/เดือน/รหัสสั้นๆ (คำค้น q เก็บแค่ชื่อ) ชื่ออื่นนับเป็นจำนวน
const LOG_QUERY_KEYS = ['period', 'date', 'from', 'to', 'recent', 'deleted', 'supplier_key', 'limit', 'q'];
export const querySummary = query => {
  const keys = Object.keys(query || {});
  const parts = keys.filter(key => LOG_QUERY_KEYS.includes(key))
    .map(key => (key !== 'q' && typeof query[key] === 'string' && /^[\w:.-]{1,20}$/.test(query[key]) ? `${key}=${query[key]}` : key));
  if (keys.length > parts.length) parts.push(`+${keys.length - parts.length}`);
  return parts.join('&').slice(0, 200) || null;
};
// ชื่อทางแบบไม่มีเลข: "PUT /bills/:id", "GET /bills/:id/pages/:page"
const agentAction = req => `${req.method} ${String(req.path || '').replace(/\/bills\/[^/]+/, '/bills/:id').replace(/\/pages\/[^/]+/, '/pages/:page')}`.slice(0, 60);
const billIdOf = req => /^\/bills\/([1-9]\d{0,15})(?:\/|$)/.exec(req.path || '')?.[1] || null;
const logAgent = entry => { model.logAgentAccess(pool, entry).catch(() => {}); };

export function agentSession(req, res) {
  res.set('Cache-Control', 'private, no-store');
  const expected = agentToken();
  if (!expected) return routeNotFound(res);
  const auth = String(req.headers.authorization || '');
  const given = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  const result = pinAttempt(`agent:${clientKey(req)}`, Boolean(given) && samePin(given, expected), Date.now(), 'agent:*');
  const entry = { method: req.method, path: agentPath(req), query_summary: querySummary(req.query) };
  // ถูกล็อก = ไม่เขียนบันทึก: ทางนี้ไม่ต้องล็อกอิน ถ้าเขียนทุกครั้ง ใครก็ยิงให้ตารางบันทึกโตไม่สิ้นสุดได้ (ผิด = เขียน แต่ตัวล็อกจำกัดจำนวนไว้แล้ว)
  if (result === 'locked') return res.status(429).json({ success: false, code: 'RATE_LIMITED', message: 'ลองผิดหลายครั้ง รอ 10 นาที' });
  if (result !== 'ok') {
    logAgent({ ...entry, sid: null, status_code: 401, action: 'session.failed' }); // ไม่เก็บ token ที่ส่งมา
    return res.status(401).json({ success: false, code: 'UNAUTHORIZED', message: 'token ไม่ถูกต้อง' });
  }
  const sid = crypto.randomUUID();
  const token = signScopedToken({ scope: 'payables', sid, agent: true, kid: agentKid(expected) }, AGENT_TTL);
  logAgent({ ...entry, sid, status_code: 200, action: 'session.create' });
  return res.json({ success: true, data: { token, name: model.AGENT_NAME, expires_in: 2 * 60 * 60 } });
}

// ผู้ใช้ที่ทำรายการ: PIN บัญชี (x-payables-token) ก่อน แล้วค่อย session ระบบสั่งของที่เป็นแอดมิน/บัญชี
export function payablesAccess(req, res, next) {
  const pinToken = String(req.headers['x-payables-token'] || '').trim();
  try {
    if (pinToken) {
      const decoded = verifyToken(pinToken);
      if (decoded?.scope === 'payables' && typeof decoded.sid === 'string' && decoded.sid) {
        // token ที่มีช่อง agent ไม่มีวันเป็น session PIN (ใช้ไม่ได้ = ตกไปตอบ 401) และ token PIN ไม่มีช่องนี้ จึงกลายเป็น Claude ไม่ได้
        if ('agent' in decoded) {
          const expected = agentToken();
          if (decoded.agent === true && expected && decoded.kid === agentKid(expected)) {
            req.payablesActor = { userId: null, name: model.AGENT_NAME, agent: true, sid: decoded.sid, rateKey: `agent:${decoded.sid}` };
            return next();
          }
        } else {
          req.payablesActor = { userId: null, name: 'บัญชี (PIN)', rateKey: `pin:${decoded.sid}` };
          return next();
        }
      }
    }
  } catch { /* token หมดอายุ/ไม่ถูกต้อง: ลอง session ต่อ */ }
  const auth = String(req.headers.authorization || '');
  if (auth.startsWith('Bearer ')) {
    try {
      const decoded = verifyToken(auth.slice(7));
      if (!decoded?.scope && Number.isSafeInteger(decoded?.id) && decoded.id > 0) {
        if (!canReadReceivingLedger(decoded)) return res.status(403).json({ success: false, code: 'FORBIDDEN', message: 'เฉพาะบัญชีหรือผู้ดูแล ใส่ PIN บัญชี' });
        req.payablesActor = { userId: decoded.id, name: String(decoded.name || decoded.username || '').slice(0, 255) || null, rateKey: `user:${decoded.id}` };
        return next();
      }
    } catch { /* ตกไปตอบ 401 */ }
  }
  return res.status(401).json({ success: false, code: 'UNAUTHORIZED', message: 'ใส่ PIN บัญชีก่อน' });
}

// บันทึกทุกคำขอของ session Claude ตอนตอบเสร็จ (สำเร็จหรือไม่ก็ตาม) — คำขอของคนอื่นไม่ผ่านตรงนี้
// ห่อ res.end แทนรอ 'finish' เพราะตัวช่วยเทสต์ไม่ส่ง 'finish'; 'close' = ผู้เรียกตัดสายก่อนตอบ
export function agentAccessLog(req, res, next) {
  const actor = req.payablesActor;
  if (!actor?.agent) return next();
  // จับทาง/เลขบิลตอนเข้า (ก่อน Express เปลี่ยน req.url ระหว่างทาง) แล้วเขียนครั้งเดียว: ตอบเสร็จ = รหัสผล, ตัดสายก่อนตอบ = ไม่มีรหัส
  const entry = { sid: actor.sid, method: req.method, path: agentPath(req), query_summary: querySummary(req.query), bill_id: billIdOf(req), action: agentAction(req) };
  let written = false;
  const write = statusCode => { if (written) return; written = true; logAgent({ ...entry, status_code: statusCode }); };
  const end = res.end;
  res.end = function agentLoggedEnd(...args) { const out = end.apply(this, args); write(res.statusCode); return out; };
  res.once('close', () => write(null));
  return next();
}
// ด่านเขียนของ Claude (ที่เดียวสำหรับทุกทาง): อ่าน (GET/HEAD) ผ่านได้ · สร้างบิล = บิลทดสอบเสมอ · ทางเขียนอื่นต้องชี้ /bills/<บิลทดสอบ>
// ทางเขียนใหม่ในอนาคตที่ไม่ได้ชี้บิล ถูกปฏิเสธเองจนกว่าจะเพิ่มที่นี่ · ฝั่ง model ตรวจซ้ำอีกชั้น (writable)
const AGENT_READS = new Set(['GET', 'HEAD', 'OPTIONS']);
export async function agentWriteGuard(req, res, next) {
  if (!req.payablesActor?.agent || AGENT_READS.has(req.method)) return next();
  if (req.method === 'POST' && req.path === '/bills') return next();
  try {
    const match = /^\/bills\/([^/]+)(?:\/|$)/.exec(req.path);
    if (match) {
      await model.ensurePayablesTables(pool);
      if (await model.isTestBill(pool, match[1])) return next();
    }
  } catch (error) { return handleReceivingError(error, res, next, req); }
  return res.status(403).json({ success: false, code: 'AGENT_READ_ONLY', message: model.AGENT_READ_ONLY_MESSAGE });
}
// รหัสเฉพาะของวางบิล (Claude / จ่ายแล้ว) ไม่อยู่ในรายการรหัสของระบบรับสินค้า จึงตอบเองให้รหัสไม่หาย
const AGENT_ERRORS = { AGENT_READ_ONLY: 403, AGENT_TEST_NO_READ: 409, PAID_LOCKED: 409, NOT_SAVED: 409, NOT_PAID: 409 };
const failed = (error, res, next, req) => (AGENT_ERRORS[error?.code]
  ? res.status(AGENT_ERRORS[error.code]).json({ success: false, code: error.code, message: error.message })
  : handleReceivingError(error, res, next, req));

// สร้างตารางครั้งแรกหลังตรวจสิทธิ์แล้วเท่านั้น
const endpoint = (action, status = 200) => async (req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    await model.ensurePayablesTables(pool);
    return res.status(status).json({ success: true, data: await action(req) });
  } catch (error) { return failed(error, res, next, req); }
};
const ctx = req => ({ actor: req.payablesActor, id: req.params.id });

// ตัวอ่านบน iMac: token แยก (env PAYABLES_RUNNER_TOKEN อย่างน้อย 24 ตัว) ใช้ได้แค่ /runner/* — ไม่มี token = 503
export const runnerToken = (env = process.env) => { const token = String(env.PAYABLES_RUNNER_TOKEN || '').trim(); return token.length >= 24 ? token : ''; };
export function runnerAccess(req, res, next) {
  const expected = runnerToken();
  if (!expected) return res.status(503).json({ success: false, code: 'RUNNER_NOT_SET', message: 'ยังไม่ได้ตั้ง token ตัวอ่าน iMac' });
  const auth = String(req.headers.authorization || '');
  if (!auth.startsWith('Bearer ') || !samePin(auth.slice(7).trim(), expected)) return res.status(401).json({ success: false, code: 'UNAUTHORIZED', message: 'token ตัวอ่านไม่ถูกต้อง' });
  return next();
}

const router = express.Router();
router.post('/pin', express.json({ limit: '1kb' }), pinLogin);
router.post('/agent/session', agentSession);
router.post('/line/webhook', express.raw({ type: '*/*', limit: '1mb' }), lineWebhook());
// ช่องทาง LINE OA (14 ธ.ค. 69): ปุ่ม "ยืนยันตัวตน" ในแชท → LINE Login (ไม่ใช้ PIN, สิทธิ์ตามรายชื่อ LINE)
router.get('/line/link', (req, res) => lineLinkStart(req, res));
const runner = express.Router();
runner.use(runnerAccess);
runner.get('/status', endpoint(() => model.runnerStatus(pool)));
runner.post('/claim', endpoint(() => model.runnerClaim(pool)));
runner.post('/bills/:id/result', express.json({ limit: '512kb' }), endpoint(req => model.runnerResult(pool, { id: req.params.id, body: req.body })));
runner.post('/bills/:id/fail', express.json({ limit: '8kb' }), endpoint(req => model.runnerFail(pool, { id: req.params.id, body: req.body })));
runner.post('/bills/:id/release', express.json({ limit: '8kb' }), endpoint(req => model.runnerRelease(pool, { id: req.params.id, body: req.body })));
runner.get('/bills/:id/pages/:page', async (req, res, next) => {
  try {
    await model.ensurePayablesTables(pool);
    const { mime, data } = await model.pageImage(pool, { id: req.params.id, page: req.params.page });
    res.set('Cache-Control', 'private, no-store'); res.set('Content-Type', mime);
    return res.send(data);
  } catch (error) { return handleReceivingError(error, res, next, req); }
});
// ผลอ่านบิลที่มาทาง LINE → iMac พิมพ์ตอบในแชท 1:1 ของ OA (token เดียวกับตัวอ่าน)
runner.get('/line-notices/status', endpoint(() => notices.lineNoticeStatus(pool)));
runner.post('/line-notices/claim', express.json({ limit: '8kb' }), endpoint(req => notices.claimLineNotices(pool, { limit: req.body?.limit })));
runner.post('/line-notices/:id/result', express.json({ limit: '8kb' }), endpoint(req => notices.lineNoticeResult(pool, { id: req.params.id, body: req.body })));
router.use('/runner', runner);
router.use(payablesAccess);
router.use(agentAccessLog);
router.use(agentWriteGuard);
router.get('/whoami', (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  return res.json({ success: true, data: { name: req.payablesActor.name, agent: req.payablesActor.agent === true } });
});
// ดูบันทึกการเข้า: session ของ Claude เท่านั้น (session อื่นได้ 404 เหมือนไม่มีทางนี้)
router.get('/agent/log', (req, res, next) => (req.payablesActor.agent === true ? next() : routeNotFound(res)),
  endpoint(req => model.agentLog(pool, { limit: req.query.limit })));
router.get('/suppliers', endpoint(req => model.searchSuppliers(pool, { query: req.query })));
router.get('/summary', endpoint(req => model.summary(pool, { query: req.query, actor: req.payablesActor })));
router.get('/bills', endpoint(req => model.listBills(pool, { query: req.query, actor: req.payablesActor })));
router.post('/bills', express.json({ limit: '4kb' }), endpoint(req => model.createBill(pool, { ...ctx(req), body: req.body }), 201));
router.get('/bills/:id', endpoint(req => model.getBill(pool, ctx(req))));
router.post('/bills/:id/pages', express.json({ limit: '6mb' }), endpoint(req => model.uploadPage(pool, { ...ctx(req), body: req.body }), 201));
router.post('/bills/:id/read', express.json({ limit: '1kb' }), endpoint(req => model.readBill(pool, { ...ctx(req), options: req.body || {} })));
router.put('/bills/:id', express.json({ limit: '8kb' }), endpoint(req => model.updateBill(pool, { ...ctx(req), body: req.body })));
router.delete('/bills/:id', endpoint(req => model.voidBill(pool, ctx(req))));
// กู้คืนบิลที่ลบ + ประวัติบิล (15 ธ.ค. 2569) — ด่านของ Claude ใช้กติกาเดิม: กู้คืนได้เฉพาะบิลทดสอบ
router.post('/bills/:id/restore', endpoint(req => model.restoreBill(pool, ctx(req))));
router.get('/bills/:id/history', endpoint(req => model.billHistory(pool, ctx(req))));
// จ่ายแล้ว / ยกเลิกจ่าย (15 ธ.ค. 2569): เครื่องหมายในบัญชีเท่านั้น · ด่านของ Claude ใช้กติกาเดิม: ทำได้เฉพาะบิลทดสอบ
router.post('/bills/:id/pay', express.json({ limit: '2kb' }), endpoint(req => model.payBill(pool, { ...ctx(req), body: req.body })));
router.delete('/bills/:id/pay', endpoint(req => model.unpayBill(pool, ctx(req))));
router.get('/bills/:id/pages/:page', async (req, res, next) => {
  try {
    await model.ensurePayablesTables(pool);
    const { mime, data } = await model.pageImage(pool, { ...ctx(req), page: req.params.page });
    res.set('Cache-Control', 'private, no-store');
    res.set('Content-Type', mime);
    return res.send(data);
  } catch (error) { return failed(error, res, next, req); }
});
// body เกินขนาด/JSON เสีย ตอบแบบเดียวกับระบบรับสินค้า
router.use((err, req, res, next) => handleReceivingError(err, res, next, req));
export default router;
