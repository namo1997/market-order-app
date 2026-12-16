import test, { after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import jwt from 'jsonwebtoken';
import { expressRequest } from './helpers/express-request.mjs';
import * as model from '../src/models/payables.model.js';
import payablesRoutes, { agentToken, querySummary, resetPinAttemptsForTests } from '../src/routes/payables.routes.js';
import { queueLineNotice } from '../src/models/payables-line-notice.js';
import { signScopedToken } from '../src/utils/jwt.js';
import pool from '../src/config/database.js';
import { main as sessionCli, readAgentToken, sessionUrl } from '../scripts/payables-agent-session.mjs';

// เจ้าของ 15 ธ.ค. 2569: "ทำทางเข้าระบบที่เป็น Claude โดยตรง ไว้ใช้ทดสอบ บันทึกว่าเป็น Claude ที่เข้ามา แต่ผู้ใช้ต้องไม่เห็น"
// เลือกแล้ว: token แยก (env) → session 2 ชม. · อ่านได้ทุกบิล · บิลทดสอบไม่โผล่ให้คน/ตัวอ่าน iMac/LINE · บันทึกทุกคำขอ
// 16 ธ.ค. 2569: แก้บิลจริงได้เมื่อมีเหตุผล (ดู payables-agent-real.test.mjs) — ที่นี่ตรวจว่าไม่มีเหตุผล = ไม่เปลี่ยนอะไร
const realQuery = pool.query;
after(async () => { pool.query = realQuery; await pool.end().catch(() => {}); });
const AGENT_TOKEN = 'a'.repeat(20) + 'B'.repeat(20);
const savedEnv = { agent: process.env.PAYABLES_AGENT_TOKEN, reader: process.env.PAYABLES_AI_READER };
afterEach(() => {
  pool.query = realQuery; model.resetPayablesTablesForTests(); resetPinAttemptsForTests();
  for (const [key, value] of [['PAYABLES_AGENT_TOKEN', savedEnv.agent], ['PAYABLES_AI_READER', savedEnv.reader]]) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
});
const NOW = new Date('2026-12-15T05:00:00Z'); // 15 ธ.ค. 2569 12:00 น. กรุงเทพ
const TODAY = '2026-12-15';
const JPEG = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]).toString('base64')}`;
const settle = () => new Promise(resolve => setImmediate(resolve));

// ฐานข้อมูลจำลอง: ทำตาม "is_test = 0" ในคำสั่งจริง (ไม่มีเงื่อนไขนี้ = เห็นบิลทดสอบด้วย)
function fakeDb() {
  const bills = new Map(); const images = []; const agentLog = []; let nextId = 1;
  const asRow = b => ({ ...b, doc_date_iso: b.doc_date });
  const db = { bills, images, agentLog, failLog: false, async query(sql, params = []) {
    const s = sql.replace(/\s+/g, ' ').trim();
    const hides = s.includes('is_test = 0');
    const seen = b => !(hides && b.is_test === 1);
    if (s.startsWith('CREATE TABLE') || s.startsWith('SELECT COLUMN_NAME') || s.startsWith('ALTER TABLE')) return [[]];
    // index รูปซ้ำมีอยู่แล้ว (ไม่ให้เทสต์ไปเปิด connection จริงของ pool เพื่อสร้าง index)
    if (s.startsWith('SELECT INDEX_NAME')) return [[{ name: 'idx_payable_image_sha' }]];
    if (s.startsWith('INSERT INTO receiving_payable_agent_log')) {
      if (db.failLog) throw new Error('disk full');
      const [sid, method, pathName, query_summary, status_code, bill_id, action] = params;
      agentLog.push({ id: agentLog.length + 1, sid, method, path: pathName, query_summary, status_code, bill_id, action, created_at: NOW }); return [{}];
    }
    if (s.startsWith('SELECT id, sid, created_at, method, path')) return [[...agentLog].reverse()];
    if (s.startsWith('SELECT name FROM supplier_masters')) return [[{ name: 'พิสมัยปลาสด' }]];
    if (s.startsWith('INSERT INTO receiving_payable_bills (supplier_key')) {
      const [supplier_key, supplier_name, period, doc_date, created_by, created_by_name] = params;
      const id = nextId++;
      bills.set(id, { id, supplier_key, supplier_name, period, status: 'draft', doc_date, total: null, doc_ref: null, ocr_status: 'none', created_by, created_by_name,
        source: 'app', is_test: s.includes(', is_test)') ? 1 : 0, lines_json: null, warnings_json: null });
      return [{ insertId: id }];
    }
    if (s.startsWith('SELECT is_test FROM receiving_payable_bills WHERE id = ?')) return [[bills.get(params[0])].filter(Boolean).map(b => ({ is_test: b.is_test }))];
    if (s.includes('FROM receiving_payable_bills b WHERE b.id = ?')) { const b = bills.get(Number(params[0])); return [b ? [asRow(b)] : []]; }
    if (s.startsWith('SELECT id, page_no FROM receiving_payable_bill_images')) return [images.filter(i => i.bill_id === params[0])];
    if (s.startsWith('SELECT COUNT(*) AS pages')) return [[{ pages: images.filter(i => i.bill_id === params[0]).length }]];
    if (s.startsWith('DELETE FROM receiving_payable_bill_images')) return [{}];
    if (s.startsWith('INSERT INTO receiving_payable_bill_images')) { images.push({ id: images.length + 1, bill_id: params[0], page_no: params[1], mime_type: params[2], sha256: params[4], image_data: params[5] }); return [{}]; }
    if (s.startsWith('SELECT i.mime_type, i.image_data FROM receiving_payable_bill_images i JOIN receiving_payable_bills b')) {
      return [images.filter(i => i.bill_id === params[0] && i.page_no === params[1] && seen(bills.get(i.bill_id))).map(i => ({ mime_type: i.mime_type, image_data: i.image_data }))];
    }
    if (s.startsWith("UPDATE receiving_payable_bills SET ocr_status = 'queued', read_keep_date")) { Object.assign(bills.get(params[2]), { ocr_status: 'queued' }); return [{}]; }
    if (s.startsWith("UPDATE receiving_payable_bills SET ocr_status = 'reading', ocr_claim = ?")) {
      const next = [...bills.values()].filter(b => b.status !== 'void' && b.ocr_status === 'queued' && seen(b)).sort((a, b) => a.id - b.id)[0];
      if (!next) return [{ affectedRows: 0 }];
      Object.assign(next, { ocr_status: 'reading', ocr_claim: params[0] }); return [{ affectedRows: 1 }];
    }
    if (s.startsWith('SELECT ocr_status, COUNT(*) AS n')) {
      const counts = {}; for (const b of bills.values()) if (b.status !== 'void' && seen(b) && ['queued', 'reading'].includes(b.ocr_status)) counts[b.ocr_status] = (counts[b.ocr_status] || 0) + 1;
      return [Object.entries(counts).map(([ocr_status, n]) => ({ ocr_status, n }))];
    }
    if (s.startsWith('UPDATE receiving_payable_bills SET doc_ref = ?, doc_date = ?, period = ?, total = ?')) {
      Object.assign(bills.get(params.at(-1)), { doc_ref: params[0], doc_date: params[1], period: params[2], total: params[3], note: params[5], status: params[6], warnings_json: params[7] }); return [{}];
    }
    if (s.startsWith("UPDATE receiving_payable_bills SET status = 'void'")) { Object.assign(bills.get(params[2]), { status: 'void', status_before_void: params[0], voided_by_name: params[1] }); return [{ affectedRows: 1 }]; }
    if (s.startsWith('INSERT INTO receiving_payable_bill_events')) return [{ insertId: 1 }];
    // บิลซ้ำร้านเดียวกัน (รวมร่าง ไม่นับที่ลบ): เลขที่ หรือ วันที่+ยอด ตามที่ SQL ขอ
    if (s.startsWith('SELECT id, doc_ref, status,')) {
      const byRef = s.includes('doc_ref IS NOT NULL OR') || s.includes('(doc_ref IS NOT NULL)');
      const day = s.includes('doc_date = ? AND total = ?') ? params.slice(2, 4) : null;
      return [[...bills.values()].filter(b => b.supplier_key === params[0] && b.id !== params[1] && b.status !== 'void' && seen(b)
        && ((byRef && b.doc_ref) || (day && b.doc_date === day[0] && Number(b.total) === Number(day[1])))).sort((a, b) => a.id - b.id)
        .map(b => ({ id: b.id, doc_ref: b.doc_ref, status: b.status, doc_date: b.doc_date, total: b.total }))];
    }
    // รูปเดียวกัน (sha256) ทุกร้าน
    if (s.startsWith('SELECT DISTINCT b.id, b.status, b.supplier_name')) {
      const mine = new Set(images.filter(i => i.bill_id === params[0] && i.sha256).map(i => i.sha256));
      const ids = [...new Set(images.filter(i => i.bill_id !== params[0] && mine.has(i.sha256)).map(i => i.bill_id))].sort((a, b) => a - b);
      return [ids.map(id => bills.get(id)).filter(b => b && b.status !== 'void' && seen(b)).slice(0, 3)
        .map(b => ({ id: b.id, status: b.status, supplier_name: b.supplier_name, doc_ref: b.doc_ref, doc_date: b.doc_date, total: b.total }))];
    }
    if (s.includes('FROM receiving_documents')) return [[]];
    if (s.startsWith('SELECT supplier_key, supplier_name AS name, MAX(id)')) {
      const keys = new Map(); for (const b of bills.values()) if (b.status !== 'void' && seen(b)) keys.set(b.supplier_key, { supplier_key: b.supplier_key, name: b.supplier_name });
      return [[...keys.values()]];
    }
    if (s.startsWith('SELECT supplier_key, name, code, inactive FROM')) return [[]];
    if (s.startsWith('SELECT supplier_key, supplier_name, status, total, paid_at IS NOT NULL AS paid FROM receiving_payable_bills')) {
      const inRange = s.includes('BETWEEN') ? b => b.doc_date >= params[0] && b.doc_date <= params[1] : b => b.period === params[0];
      return [[...bills.values()].filter(b => b.status !== 'void' && inRange(b) && seen(b))];
    }
    if (s.includes('FROM receiving_payable_bills b')) { // รายการ (ล่าสุด/วัน/ช่วง/เดือน)
      const range = s.includes('b.doc_date BETWEEN') ? params : null;
      const keep = b => b.status !== 'void' && seen(b) && (s.includes('ORDER BY b.id DESC') ? true : range ? b.doc_date >= range[0] && b.doc_date <= range[1]
        : s.includes('b.doc_date = ?') ? b.doc_date === params[0] : b.period === params[0]);
      return [[...bills.values()].filter(keep).sort((a, b) => b.id - a.id).map(asRow)];
    }
    throw new Error(`fake db: unexpected SQL ${s.slice(0, 80)}`);
  } };
  return db;
}
const human = { userId: null, name: 'บัญชี (PIN)', rateKey: 'pin:t' };
const claude = { userId: null, name: model.AGENT_NAME, agent: true, sid: 's1', rateKey: 'agent:s1' };
// บิลจริง 1 ใบ บันทึกแล้ว เลขที่ INV-7 ยอด 500
async function withRealBill(db) {
  const real = await model.createBill(db, { actor: human, body: { supplier_key: 'sm:32', doc_date: '2026-12-10' }, now: NOW });
  await model.updateBill(db, { id: String(real.id), actor: human, body: { doc_ref: 'INV-7', total: 500, status: 'saved' }, now: NOW });
  return real;
}
function app() { const server = express(); server.use('/api/payables', payablesRoutes); return server; }
const call = (server, url, { method = 'GET', token, auth, body } = {}) => expressRequest(server, url, { method, body: body === undefined ? undefined : JSON.stringify(body),
  headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(token ? { 'x-payables-token': token } : {}), ...(auth ? { authorization: auth } : {}) } });
async function agentSession(server) {
  const res = await call(server, '/api/payables/agent/session', { method: 'POST', auth: `Bearer ${AGENT_TOKEN}` });
  assert.equal(res.status, 200);
  return (await res.json()).data.token;
}
const pinSession = () => signScopedToken({ scope: 'payables', sid: 'pin-sid' }, '1h');

test('Claude access: off without PAYABLES_AGENT_TOKEN (or shorter than 32) — every agent route answers 404 like a route that does not exist', async () => {
  assert.equal(agentToken({}), ''); assert.equal(agentToken({ PAYABLES_AGENT_TOKEN: 'x'.repeat(31) }), ''); assert.equal(agentToken({ PAYABLES_AGENT_TOKEN: ` ${AGENT_TOKEN} ` }), AGENT_TOKEN);
  const db = fakeDb(); pool.query = db.query.bind(db);
  const server = app();
  delete process.env.PAYABLES_AGENT_TOKEN;
  const off = await call(server, '/api/payables/agent/session', { method: 'POST', auth: `Bearer ${AGENT_TOKEN}` });
  assert.equal(off.status, 404); assert.deepEqual(await off.json(), { success: false, message: 'Route not found' });
  process.env.PAYABLES_AGENT_TOKEN = 'x'.repeat(31);
  assert.equal((await call(server, '/api/payables/agent/session', { method: 'POST', auth: `Bearer ${'x'.repeat(31)}` })).status, 404, 'too short = off');
  // session ที่ออกตอนเปิดอยู่ ใช้ไม่ได้ทันทีเมื่อปิด
  process.env.PAYABLES_AGENT_TOKEN = AGENT_TOKEN;
  const token = await agentSession(server);
  delete process.env.PAYABLES_AGENT_TOKEN;
  assert.equal((await call(server, '/api/payables/whoami', { token })).status, 401);
  assert.equal((await call(server, '/api/payables/agent/log', { token: pinSession() })).status, 404);
  await settle();
  assert.equal(db.agentLog.filter(row => row.action !== 'session.create').length, 0, 'nothing is logged while off');
});

test('Claude access: wrong or missing token = 401 and logged without the token; its own lockout never touches the PIN and vice versa', async () => {
  process.env.PAYABLES_AGENT_TOKEN = AGENT_TOKEN;
  const db = fakeDb(); pool.query = db.query.bind(db);
  const server = app();
  const wrong = await call(server, '/api/payables/agent/session', { method: 'POST', auth: `Bearer ${AGENT_TOKEN.slice(0, -1)}x` });
  assert.equal(wrong.status, 401); assert.equal((await wrong.json()).code, 'UNAUTHORIZED');
  assert.equal((await call(server, '/api/payables/agent/session', { method: 'POST' })).status, 401, 'no token');
  assert.equal((await call(server, '/api/payables/agent/session', { method: 'POST', token: AGENT_TOKEN })).status, 401, 'only the Authorization header');
  // PIN session ใน Authorization แลกเป็น Claude ไม่ได้ / token ของ Claude ตรงๆ ใช้แทน session ไม่ได้
  assert.equal((await call(server, '/api/payables/agent/session', { method: 'POST', auth: `Bearer ${pinSession()}` })).status, 401);
  assert.equal((await call(server, '/api/payables/whoami', { token: AGENT_TOKEN })).status, 401);
  assert.equal((await call(server, '/api/payables/whoami', { auth: `Bearer ${AGENT_TOKEN}` })).status, 401);
  for (let i = 0; i < 2; i += 1) await call(server, '/api/payables/agent/session', { method: 'POST', auth: 'Bearer nope' });
  const locked = await call(server, '/api/payables/agent/session', { method: 'POST', auth: `Bearer ${AGENT_TOKEN}` });
  assert.equal(locked.status, 429, '5 wrong tries from this machine = wait, even with the right token');
  assert.equal((await call(server, '/api/payables/pin', { method: 'POST', body: { pin: '1997' } })).status, 200, 'the accounting PIN still works from the same machine');
  resetPinAttemptsForTests();
  for (let i = 0; i < 5; i += 1) await call(server, '/api/payables/pin', { method: 'POST', body: { pin: '0000' } });
  assert.equal((await call(server, '/api/payables/pin', { method: 'POST', body: { pin: '1997' } })).status, 429, 'PIN locked');
  assert.ok(await agentSession(server), 'Claude is not locked out by wrong PINs');
  await settle();
  const failedRows = db.agentLog.filter(row => row.action !== 'session.create');
  assert.deepEqual(failedRows.map(row => [row.action, row.status_code, row.sid]).slice(0, 2), [['session.failed', 401, null], ['session.failed', 401, null]]);
  // ถูกล็อก = ไม่เขียนบันทึก (ทางนี้ไม่ต้องล็อกอิน ห้ามให้ใครยิงจนตารางโต); ผิดจริง 5 ครั้ง = 5 แถว (ตัวล็อกจำกัดไว้)
  assert.equal(failedRows.filter(row => row.action === 'session.locked').length, 0, 'a locked attempt writes no row');
  assert.deepEqual(failedRows.map(row => row.action), Array(5).fill('session.failed'));
  assert.ok(!JSON.stringify(db.agentLog).includes(AGENT_TOKEN.slice(0, 20)), 'the presented token is never stored');
});

test('Claude access: a 2-hour session reads everything, sees its test bills marked, whoami says who; rotating the token ends old sessions', async () => {
  process.env.PAYABLES_AGENT_TOKEN = AGENT_TOKEN;
  const db = fakeDb(); pool.query = db.query.bind(db);
  const real = await withRealBill(db);
  const testBill = await model.createBill(db, { actor: claude, body: { supplier_key: 'sm:32', doc_date: '2026-12-10' }, now: NOW });
  const server = app();
  const token = await agentSession(server);
  const claims = jwt.decode(token);
  assert.equal(claims.scope, 'payables'); assert.equal(claims.agent, true); assert.equal(claims.exp - claims.iat, 7200); assert.ok(!token.includes(AGENT_TOKEN));
  assert.deepEqual((await (await call(server, '/api/payables/whoami', { token })).json()).data, { name: 'Claude (ทดสอบ)', agent: true });
  assert.deepEqual((await (await call(server, '/api/payables/whoami', { token: pinSession() })).json()).data, { name: 'บัญชี (PIN)', agent: false });
  const list = (await (await call(server, '/api/payables/bills?from=2026-12-01&to=2026-12-15', { token })).json()).data.items;
  assert.deepEqual(list.map(bill => [bill.id, bill.is_test]), [[testBill.id, true], [real.id, false]]);
  const one = await call(server, `/api/payables/bills/${real.id}`, { token });
  assert.equal(one.status, 200); assert.equal((await one.json()).data.total, 500, 'reads real bills');
  assert.equal((await call(server, '/api/payables/summary?period=2026-12', { token })).status, 200);
  // PIN token ปลอมช่อง agent ไม่ได้ (ลายเซ็น) และ session ที่ใส่ agent ผิดรูปไม่ตกไปเป็น PIN
  const halfAgent = signScopedToken({ scope: 'payables', sid: 'x', agent: false }, '1h');
  assert.equal((await call(server, '/api/payables/whoami', { token: halfAgent })).status, 401);
  process.env.PAYABLES_AGENT_TOKEN = 'z'.repeat(40);
  assert.equal((await call(server, '/api/payables/whoami', { token })).status, 401, 'a new token ends sessions made with the old one');
});

test('Claude access: a write to a real bill without a reason is refused (route guard and model), AI reads of real bills and unknown write routes are refused', async () => {
  process.env.PAYABLES_AGENT_TOKEN = AGENT_TOKEN;
  const db = fakeDb(); pool.query = db.query.bind(db);
  const real = await withRealBill(db);
  const before = JSON.stringify(db.bills.get(real.id));
  const server = app();
  const token = await agentSession(server);
  for (const [method, url, body, status, want] of [['PUT', `/bills/${real.id}`, { total: 1 }, 400, 'AGENT_REASON_REQUIRED'], ['DELETE', `/bills/${real.id}`, undefined, 400, 'AGENT_REASON_REQUIRED'],
    ['POST', `/bills/${real.id}/pages`, { page_no: 1, image_data_url: JPEG }, 400, 'AGENT_REASON_REQUIRED'],
    ['POST', `/bills/${real.id}/read`, {}, 403, 'AGENT_NO_READ_REQUEST'], ['POST', '/bills/abc/read', {}, 403, 'AGENT_READ_ONLY'], ['POST', '/some-future-write', {}, 403, 'AGENT_READ_ONLY']]) {
    const res = await call(server, `/api/payables${url}`, { method, token, body });
    assert.equal(res.status, status, `${method} ${url}`);
    const json = await res.json();
    assert.equal(json.code, want, `${method} ${url}`);
  }
  assert.equal(JSON.stringify(db.bills.get(real.id)), before, 'the real bill is untouched');
  assert.equal(db.images.length, 0);
  // ชั้น model กันซ้ำ (เผื่อทางใหม่ลืมผ่านด่าน)
  for (const action of [
    () => model.updateBill(db, { id: String(real.id), actor: claude, body: { total: 1 }, now: NOW }),
    () => model.voidBill(db, { id: String(real.id), actor: claude }),
    () => model.uploadPage(db, { id: String(real.id), actor: claude, body: { page_no: 1, image_data_url: JPEG } }),
    () => model.readBill(db, { id: String(real.id), actor: claude, now: NOW }),
  ]) await assert.rejects(action(), error => ['AGENT_REASON_REQUIRED', 'AGENT_NO_READ_REQUEST'].includes(error.code) && [400, 403].includes(error.statusCode));
  assert.equal(JSON.stringify(db.bills.get(real.id)), before);
});

test('Claude access: create → photo → edit → save → delete a test bill; it is never sent to the AI reader', async () => {
  process.env.PAYABLES_AGENT_TOKEN = AGENT_TOKEN;
  const db = fakeDb(); pool.query = db.query.bind(db);
  const server = app();
  const token = await agentSession(server);
  const created = await call(server, '/api/payables/bills', { method: 'POST', token, body: { supplier_key: 'sm:32', doc_date: '2026-12-12' } });
  assert.equal(created.status, 201);
  const bill = (await created.json()).data;
  assert.equal(bill.is_test, true); assert.equal(bill.created_by_name, 'Claude (ทดสอบ)'); assert.equal(db.bills.get(bill.id).is_test, 1);
  assert.equal((await call(server, `/api/payables/bills/${bill.id}/pages`, { method: 'POST', token, body: { page_no: 1, image_data_url: JPEG } })).status, 201);
  const page = await call(server, `/api/payables/bills/${bill.id}/pages/1`, { token });
  assert.equal(page.status, 200); assert.equal(page.headers.get('content-type'), 'image/jpeg');
  const read = await call(server, `/api/payables/bills/${bill.id}/read`, { method: 'POST', token, body: {} });
  assert.equal(read.status, 409); assert.equal((await read.json()).code, 'AGENT_TEST_NO_READ');
  assert.equal(db.bills.get(bill.id).ocr_status, 'none', 'not queued for the iMac');
  const saved = await call(server, `/api/payables/bills/${bill.id}`, { method: 'PUT', token, body: { doc_ref: 'T-1', total: 123, status: 'saved' } });
  assert.equal(saved.status, 200);
  assert.deepEqual([(await saved.json()).data.status, db.bills.get(bill.id).total], ['saved', 123]);
  const removed = await call(server, `/api/payables/bills/${bill.id}`, { method: 'DELETE', token });
  assert.equal(removed.status, 200); assert.equal(db.bills.get(bill.id).status, 'void');
});

test('Claude access: PIN users, the iMac reader and LINE never see a test bill; totals, duplicates and shop lists are unchanged by it', async () => {
  const db = fakeDb();
  const real = await withRealBill(db);
  const before = { summary: await model.summary(db, { query: { period: '2026-12' }, now: NOW, actor: human }),
    round: await model.summary(db, { query: { from: '2026-12-01', to: '2026-12-15' }, actor: human }) };
  // บิลทดสอบร้านเดียวกัน เลขที่ซ้ำกับบิลจริง บันทึกแล้ว และมีรูป
  const t = await model.createBill(db, { actor: claude, body: { supplier_key: 'sm:32', doc_date: '2026-12-10' }, now: NOW });
  await model.uploadPage(db, { id: String(t.id), actor: claude, body: { page_no: 1, image_data_url: JPEG } });
  const tSaved = await model.updateBill(db, { id: String(t.id), actor: claude, body: { doc_ref: 'INV-7', total: 9999, status: 'saved' }, now: NOW });
  assert.ok(tSaved.warnings.some(w => w.code === 'DUPLICATE'), 'a test bill still sees real duplicates (useful for testing)');
  assert.deepEqual(await model.summary(db, { query: { period: '2026-12' }, now: NOW, actor: human }), before.summary);
  assert.deepEqual(await model.summary(db, { query: { from: '2026-12-01', to: '2026-12-15' }, actor: human }), before.round);
  assert.equal((await model.summary(db, { query: { period: '2026-12' }, now: NOW, actor: claude })).total, 500 + 9999, 'Claude sees both');
  for (const query of [{ recent: '1' }, { date: '2026-12-10' }, { period: '2026-12' }, { from: '2026-12-01', to: '2026-12-15' }]) {
    const items = (await model.listBills(db, { query, actor: human })).items;
    assert.deepEqual(items.map(b => b.id), [real.id], JSON.stringify(query));
    assert.ok(!('is_test' in items[0]), 'human answers carry no test field');
  }
  for (const action of [
    () => model.getBill(db, { id: String(t.id), actor: human }),
    () => model.updateBill(db, { id: String(t.id), actor: human, body: { total: 1 }, now: NOW }),
    () => model.voidBill(db, { id: String(t.id), actor: human }),
    () => model.uploadPage(db, { id: String(t.id), actor: human, body: { page_no: 2, image_data_url: JPEG } }),
    () => model.readBill(db, { id: String(t.id), actor: human, now: NOW }),
    () => model.pageImage(db, { id: String(t.id), page: '1', actor: human }),
    () => model.pageImage(db, { id: String(t.id), page: '1' }),
  ]) await assert.rejects(action(), error => error.code === 'NOT_FOUND', 'same as a bill that does not exist');
  // บิลจริงที่แก้ภายหลังไม่ถูกเตือนว่าซ้ำกับบิลทดสอบ
  const again = await model.updateBill(db, { id: String(real.id), actor: human, body: { note: 'ตรวจแล้ว' }, now: NOW });
  assert.ok(!again.warnings.some(w => w.code === 'DUPLICATE'));
  // ร้านล่าสุดในหน้าเลือกร้าน: มาจากบิลจริงเท่านั้น
  const test2 = await model.createBill(db, { actor: claude, body: { supplier_key: 'sm:99', doc_date: '2026-12-10' }, now: NOW });
  assert.ok(test2.is_test);
  assert.deepEqual((await model.searchSuppliers(db, { query: {} })).recent.map(row => row.supplier_key), ['sm:32']);
  // ตัวอ่าน iMac: แม้บิลทดสอบจะค้างสถานะรออ่าน (ไม่ควรเกิด) ก็ไม่ถูกนับ ไม่ถูกจอง และส่งผลเข้าไม่ได้
  db.bills.get(t.id).ocr_status = 'queued';
  assert.deepEqual(await model.runnerStatus(db), { queued: 0, reading: 0 });
  assert.deepEqual(await model.runnerClaim(db, { now: NOW }), { task: null });
  db.bills.get(t.id).ocr_status = 'reading'; db.bills.get(t.id).ocr_claim = 'c1';
  await assert.rejects(model.runnerResult(db, { id: String(t.id), body: { claim: 'c1', analysis: { total: 1 } }, now: NOW }), error => error.code === 'NOT_FOUND');
  // LINE: ไม่มีวันใส่คิวแจ้งผลของบิลทดสอบ
  assert.equal(await queueLineNotice(db, { id: t.id, source: 'line', is_test: true }, { lineMessageId: '123' }), false);
  const source = await fs.readFile(new URL('../src/models/payables.model.js', import.meta.url), 'utf8');
  assert.match(source, /AND is_test = 0 ORDER BY id DESC LIMIT 500/, 'learned shop names come from real bills only');
});

test('Claude access: every request of the session is logged after it answers (also failures); the log is for Claude only and never breaks a request', async () => {
  process.env.PAYABLES_AGENT_TOKEN = AGENT_TOKEN;
  const db = fakeDb(); pool.query = db.query.bind(db);
  const real = await withRealBill(db);
  const server = app();
  const token = await agentSession(server);
  await call(server, '/api/payables/bills?from=2026-12-01&to=2026-12-15&secret=xyz', { token });
  await call(server, `/api/payables/bills/${real.id}`, { method: 'PUT', token, body: { total: 1 } });
  await call(server, '/api/payables/bills/999', { token });
  await call(server, '/api/payables/summary?period=2026-12', { token: pinSession() });
  await settle();
  const rows = db.agentLog.map(({ sid, method, path: p, query_summary, status_code, bill_id, action }) => ({ sid: Boolean(sid), method, path: p, query_summary, status_code, bill_id, action }));
  assert.deepEqual(rows, [
    { sid: true, method: 'POST', path: '/api/payables/agent/session', query_summary: null, status_code: 200, bill_id: null, action: 'session.create' },
    { sid: true, method: 'GET', path: '/api/payables/bills', query_summary: 'from=2026-12-01&to=2026-12-15&+1', status_code: 200, bill_id: null, action: 'GET /bills' },
    { sid: true, method: 'PUT', path: `/api/payables/bills/${real.id}`, query_summary: null, status_code: 400, bill_id: real.id, action: 'PUT /bills/:id' },
    { sid: true, method: 'GET', path: '/api/payables/bills/999', query_summary: null, status_code: 404, bill_id: 999, action: 'GET /bills/:id' },
  ], 'PIN requests are not logged');
  assert.equal(new Set(db.agentLog.map(row => row.sid)).size, 1, 'one session id on every row');
  assert.ok(!JSON.stringify(db.agentLog).includes(token) && !JSON.stringify(db.agentLog).includes(AGENT_TOKEN) && !JSON.stringify(db.agentLog).includes('xyz'));
  assert.equal(querySummary({ q: 'ร้าน', period: '2026-12', from: "1' OR 1=1" }), 'q&period=2026-12&from');
  // อ่านบันทึก: Claude ได้ / PIN ได้ 404 เหมือนไม่มีทาง
  const log = await call(server, '/api/payables/agent/log?limit=2', { token });
  assert.equal(log.status, 200); assert.ok((await log.json()).data.items.length >= 4);
  const hidden = await call(server, '/api/payables/agent/log', { token: pinSession() });
  assert.equal(hidden.status, 404); assert.deepEqual(await hidden.json(), { success: false, message: 'Route not found' });
  // บันทึกพัง: คำขอยังสำเร็จ
  db.failLog = true;
  const warn = console.warn; console.warn = () => {};
  try {
    assert.equal((await call(server, `/api/payables/bills/${real.id}`, { token })).status, 200);
    await settle();
  } finally { console.warn = warn; }
});

test('Claude session helper: token file must be private; https only (http just for localhost); prints only the session token', async () => {
  const base = fileURLToPath(new URL('../.test-tmp/', import.meta.url));
  await fs.mkdir(base, { recursive: true });
  const dir = await fs.mkdtemp(path.join(base, 'payables-agent-'));
  try {
    const file = path.join(dir, 'token');
    await fs.writeFile(file, `${AGENT_TOKEN}\n`, { mode: 0o644 });
    await fs.chmod(file, 0o644);
    await assert.rejects(readAgentToken(file), /chmod 600/);
    await fs.chmod(file, 0o600);
    assert.equal(await readAgentToken(file), AGENT_TOKEN);
    await assert.rejects(readAgentToken(path.join(dir, 'missing')), /ไม่พบไฟล์/);
    assert.throws(() => sessionUrl('http://example.com'), /https/);
    assert.equal(sessionUrl('http://localhost:3000/'), 'http://localhost:3000/api/payables/agent/session');
    assert.equal(sessionUrl('https://x.up.railway.app'), 'https://x.up.railway.app/api/payables/agent/session');
    const sent = []; let printed = '';
    const fetchImpl = async (url, init) => { sent.push([url, init]); return new Response(JSON.stringify({ success: true, data: { token: 'SESSION.JWT' } }), { status: 200 }); };
    await sessionCli(['https://x.up.railway.app'], { PAYABLES_AGENT_TOKEN_FILE: file }, { write: text => { printed += text; } }, fetchImpl);
    assert.equal(printed, 'SESSION.JWT\n');
    assert.equal(sent[0][1].headers.authorization, `Bearer ${AGENT_TOKEN}`); assert.equal(sent[0][1].redirect, 'error');
    const refused = async () => new Response(JSON.stringify({ success: false, code: 'UNAUTHORIZED', message: 'x' }), { status: 401 });
    await assert.rejects(sessionCli(['https://x.up.railway.app'], { PAYABLES_AGENT_TOKEN_FILE: file }, { write() {} }, refused),
      error => /HTTP 401 UNAUTHORIZED/.test(error.message) && !error.message.includes(AGENT_TOKEN));
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('Claude access: no agent code path in the default model calls (human/runner answers identical to before)', async () => {
  const db = fakeDb();
  const bill = await model.createBill(db, { actor: human, body: { supplier_key: 'sm:32' }, now: NOW });
  assert.equal(bill.doc_date, TODAY); assert.equal(bill.created_by_name, 'บัญชี (PIN)'); assert.ok(!('is_test' in bill));
  assert.equal(db.bills.get(bill.id).is_test, 0);
});
