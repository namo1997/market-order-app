import express from 'express';
import crypto from 'node:crypto';
import pool from '../config/database.js';
import { signScopedToken, verifyToken } from '../utils/jwt.js';
import { canReadReceivingLedger } from '../models/receiving-admin-access.js';
import { handleReceivingError } from '../controllers/receiving-documents.controller.js';
import * as model from '../models/payables.model.js';
import { LINE_TEXT, lineConfig, lineWebhook, linkNonceCookie, linkStart } from '../services/payables-line.js';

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
export function pinAttempt(key, ok, now = Date.now()) {
  const recent = k => (failures.get(k) || []).filter(at => now - at < PIN_FAIL_WINDOW_MS);
  const mine = recent(key), all = recent('*');
  if (mine.length >= PIN_FAIL_LIMIT || all.length >= PIN_FAIL_LIMIT_ALL) { failures.set(key, mine); failures.set('*', all); return 'locked'; }
  if (ok) { failures.delete(key); return 'ok'; }
  failures.set(key, [...mine, now]); failures.set('*', [...all, now]);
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

// ผู้ใช้ที่ทำรายการ: PIN บัญชี (x-payables-token) ก่อน แล้วค่อย session ระบบสั่งของที่เป็นแอดมิน/บัญชี
export function payablesAccess(req, res, next) {
  const pinToken = String(req.headers['x-payables-token'] || '').trim();
  try {
    if (pinToken) {
      const decoded = verifyToken(pinToken);
      if (decoded?.scope === 'payables' && typeof decoded.sid === 'string' && decoded.sid) {
        req.payablesActor = { userId: null, name: 'บัญชี (PIN)', rateKey: `pin:${decoded.sid}` };
        return next();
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

// สร้างตารางครั้งแรกหลังตรวจสิทธิ์แล้วเท่านั้น
const endpoint = (action, status = 200) => async (req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    await model.ensurePayablesTables(pool);
    return res.status(status).json({ success: true, data: await action(req) });
  } catch (error) { return handleReceivingError(error, res, next, req); }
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

// ช่องทาง LINE OA (14 ธ.ค. 69): ผูกบัญชีครั้งแรก = PIN บัญชี (นับผิดรวมกับหน้า PIN) แล้วไป LINE Login ต่อ
export function lineLinkStart(req, res) {
  res.set('Cache-Control', 'private, no-store');
  const config = lineConfig();
  if (!config.linkEnabled) return res.status(503).json({ success: false, code: 'LINE_NOT_SET', message: LINE_TEXT.notReady });
  const expected = payablesPin();
  if (!expected) return res.status(503).json({ success: false, code: 'PIN_NOT_SET', message: 'ยังไม่ได้ตั้ง PIN บัญชี' });
  const linkToken = String(req.body?.t ?? '').trim();
  if (!/^[A-Za-z0-9_-]{10,100}$/.test(linkToken)) return res.status(400).json({ success: false, code: 'BAD_LINK', message: 'ลิงก์ไม่ถูกต้อง กดปุ่มยืนยันในแชท LINE ใหม่' });
  const result = pinAttempt(clientKey(req), samePin(String(req.body?.pin ?? '').trim(), expected));
  if (result === 'locked') return res.status(429).json({ success: false, code: 'RATE_LIMITED', message: 'ใส่ PIN ผิดหลายครั้ง รอ 10 นาที' });
  if (result === 'wrong') return res.status(401).json({ success: false, code: 'PIN_WRONG', message: 'PIN ไม่ถูกต้อง' });
  const { nonce, url } = linkStart(config, linkToken);
  res.setHeader('Set-Cookie', linkNonceCookie(nonce, 600));
  return res.json({ success: true, data: { url } });
}

const router = express.Router();
router.post('/pin', express.json({ limit: '1kb' }), pinLogin);
router.post('/line/webhook', express.raw({ type: '*/*', limit: '1mb' }), lineWebhook());
router.post('/line/link/start', express.json({ limit: '1kb' }), lineLinkStart);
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
router.use('/runner', runner);
router.use(payablesAccess);
router.get('/suppliers', endpoint(req => model.searchSuppliers(pool, { query: req.query })));
router.get('/summary', endpoint(req => model.summary(pool, { query: req.query })));
router.get('/bills', endpoint(req => model.listBills(pool, { query: req.query })));
router.post('/bills', express.json({ limit: '4kb' }), endpoint(req => model.createBill(pool, { ...ctx(req), body: req.body }), 201));
router.get('/bills/:id', endpoint(req => model.getBill(pool, ctx(req))));
router.post('/bills/:id/pages', express.json({ limit: '6mb' }), endpoint(req => model.uploadPage(pool, { ...ctx(req), body: req.body }), 201));
router.post('/bills/:id/read', express.json({ limit: '1kb' }), endpoint(req => model.readBill(pool, { ...ctx(req), options: req.body || {} })));
router.put('/bills/:id', express.json({ limit: '8kb' }), endpoint(req => model.updateBill(pool, { ...ctx(req), body: req.body })));
router.delete('/bills/:id', endpoint(req => model.voidBill(pool, ctx(req))));
router.get('/bills/:id/pages/:page', async (req, res, next) => {
  try {
    await model.ensurePayablesTables(pool);
    const { mime, data } = await model.pageImage(pool, { ...ctx(req), page: req.params.page });
    res.set('Cache-Control', 'private, no-store');
    res.set('Content-Type', mime);
    return res.send(data);
  } catch (error) { return handleReceivingError(error, res, next, req); }
});
// body เกินขนาด/JSON เสีย ตอบแบบเดียวกับระบบรับสินค้า
router.use((err, req, res, next) => handleReceivingError(err, res, next, req));
export default router;
