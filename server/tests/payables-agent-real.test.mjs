import './helpers/console-to-stderr.mjs'; // first: code under test logs to stdout, see helper
import test, { after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { expressRequest } from './helpers/express-request.mjs';
import * as model from '../src/models/payables.model.js';
import payablesRoutes, { agentReasonOf, resetPinAttemptsForTests } from '../src/routes/payables.routes.js';
import { signScopedToken } from '../src/utils/jwt.js';
import pool from '../src/config/database.js';

// เจ้าของ 16 ธ.ค. 2569: "ทางเข้าของผมสำหรับเทสต์ สามารถแก้ไขได้ด้วยแต่มี log บันทึก"
// Claude แก้บิลจริงได้ทุกอย่างที่คน PIN ทำได้กับบิล ต้องมีเหตุผล (X-Payables-Agent-Reason) · ลงประวัติบิล + บันทึกของ Claude ทุกครั้ง
// ไม่ได้: สร้างบิลจริง · ขอให้ AI อ่านบิลจริง · ทางเขียนที่ไม่ชี้บิล · ไม่มีอะไรเข้าคิว iMac หรือคิว LINE จากงานของ Claude
const realQuery = pool.query;
const realGetConnection = pool.getConnection;
after(async () => { pool.query = realQuery; pool.getConnection = realGetConnection; await pool.end().catch(() => {}); });
const AGENT_TOKEN = 'r'.repeat(20) + 'E'.repeat(20);
const saved = { agent: process.env.PAYABLES_AGENT_TOKEN, reader: process.env.PAYABLES_AI_READER };
afterEach(() => {
  pool.query = realQuery; pool.getConnection = realGetConnection; model.resetPayablesTablesForTests(); resetPinAttemptsForTests();
  for (const [key, value] of [['PAYABLES_AGENT_TOKEN', saved.agent], ['PAYABLES_AI_READER', saved.reader]]) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
});
const NOW = new Date('2026-12-16T05:00:00Z'); // 16 ธ.ค. 2569 12:00 น. กรุงเทพ
const TODAY = '2026-12-16';
const JPEG = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]).toString('base64')}`;
const SHOPS = { 32: 'พิสมัยปลาสด', 7: 'ไทยน้ำทิพย์' };
const REASON = 'ทดสอบแก้ยอดตามที่เจ้าของสั่ง';
const settle = () => new Promise(resolve => setImmediate(resolve));

// ฐานข้อมูลจำลอง: ทำตาม is_test = 0 / AND paid_at IS NULL / AND status = 'saved' ในคำสั่งจริง · เก็บประวัติ บันทึกของ Claude
// คิว iMac (ocr_status = 'queued') และคิว LINE (receiving_payable_line_notices) นับไว้ตรวจ · transaction จำลอง: ย้อนได้จริง
function fakeDb() {
  const state = { bills: new Map(), images: [], events: [] };
  const agentLog = []; const queued = []; const notices = []; const sql = []; const tx = [];
  let nextId = 1; let clock = Date.UTC(2026, 11, 16, 1, 0);
  const tick = () => new Date(clock += 60000);
  const asRow = b => ({ ...b, doc_date_iso: b.doc_date, paid_at_iso: b.paid_at ?? null });
  const db = { state, agentLog, queued, notices, sql, tx, failEvents: false, hidePagesOnce: false,
    get bills() { return state.bills; }, get events() { return state.events; }, get images() { return state.images; },
    async query(text, params = []) {
      const s = text.replace(/\s+/g, ' ').trim(); sql.push(s);
      const hides = s.includes('is_test = 0');
      const seen = b => Boolean(b) && !(hides && b.is_test === 1);
      const unpaidOnly = / AND paid_at IS NULL\b/.test(s);
      const { bills, images, events } = state;
      if (/receiving_payable_line_notices/.test(s)) { notices.push(s); return [[]]; }
      if (s.startsWith('CREATE TABLE') || s.startsWith('SELECT COLUMN_NAME') || s.startsWith('ALTER TABLE')) return [[]];
      if (s.startsWith('SELECT INDEX_NAME')) return [[{ name: 'idx_payable_image_sha' }]];
      if (s.startsWith('INSERT INTO receiving_payable_agent_log')) {
        const [sid, method, pathName, query_summary, status_code, bill_id, action, real_bill, reason] = params;
        agentLog.push({ id: agentLog.length + 1, sid, method, path: pathName, query_summary, status_code, bill_id, action, real_bill, reason, created_at: NOW }); return [{}];
      }
      if (s.startsWith('SELECT id, sid, created_at, method, path')) {
        return [[...agentLog].reverse().filter(row => (!s.includes("method NOT IN ('GET', 'HEAD', 'OPTIONS')") || !['GET', 'HEAD', 'OPTIONS'].includes(row.method))
          && (!s.includes('real_bill = 1') || row.real_bill === 1))];
      }
      if (s.startsWith('INSERT INTO receiving_payable_bill_events')) {
        if (db.failEvents) throw new Error('events table is gone');
        const [bill_id, actor_name, actor_kind, action, changes_json] = params;
        events.push({ id: events.length + 1, bill_id, actor_name, actor_kind, action, changes_json, created_at: tick() }); return [{ insertId: events.length }];
      }
      if (s.startsWith('SELECT e.id, e.created_at, e.actor_name, e.actor_kind, e.action, e.changes_json FROM receiving_payable_bill_events e JOIN receiving_payable_bills b')) {
        return [events.filter(e => e.bill_id === params[0] && seen(bills.get(e.bill_id))).sort((a, b) => b.id - a.id)];
      }
      if (s.startsWith('SELECT name FROM supplier_masters')) return [SHOPS[params[0]] ? [{ name: SHOPS[params[0]] }] : []];
      if (s.startsWith('INSERT INTO receiving_payable_bills (supplier_key')) {
        const id = nextId++;
        const [supplier_key, supplier_name, period, doc_date] = params;
        bills.set(id, { id, supplier_key, supplier_name, period, status: 'draft', doc_date, total: null, doc_ref: null, note: null, ocr_status: 'none', ocr_attempts: 0, ocr_claim: null,
          created_by_name: params[5], source: 'app', line_message_id: null, is_test: s.includes(', is_test)') ? 1 : 0, lines_json: null, warnings_json: null,
          status_before_void: null, voided_at: null, voided_by_name: null, paid_at: null, paid_method: null, paid_note: null, paid_by_name: null, paid_marked_at: null });
        return [{ insertId: id }];
      }
      if (s.startsWith('SELECT is_test FROM receiving_payable_bills WHERE id = ?')) return [[bills.get(params[0])].filter(Boolean).map(b => ({ is_test: b.is_test }))];
      if (s.includes('FROM receiving_payable_bills b WHERE b.id = ?')) { const b = bills.get(Number(params[0])); return [b ? [asRow(b)] : []]; }
      if (s.startsWith('SELECT id, page_no FROM receiving_payable_bill_images')) return [images.filter(i => i.bill_id === params[0])];
      if (s.startsWith('SELECT COUNT(*) AS pages')) return [[{ pages: images.filter(i => i.bill_id === params[0]).length }]];
      if (s.startsWith('DELETE FROM receiving_payable_bill_images')) { state.images = images.filter(i => !(i.bill_id === params[0] && i.page_no === params[1])); return [{}]; }
      // หน้าเดียวกันของบิลเดียวกันมีได้ใบเดียว (UNIQUE uq_payable_page) · hidePagesOnce = จำลองอีกคำขอใส่หน้าเดียวกันไปก่อนระหว่างตรวจ
      if (s.startsWith('SELECT id FROM receiving_payable_bill_images WHERE bill_id = ? AND page_no = ?')) {
        if (db.hidePagesOnce) { db.hidePagesOnce = false; return [[]]; }
        return [images.filter(i => i.bill_id === params[0] && i.page_no === params[1]).map(i => ({ id: i.id }))];
      }
      if (s.startsWith('INSERT INTO receiving_payable_bill_images') && images.some(i => i.bill_id === params[0] && i.page_no === params[1])) {
        throw Object.assign(new Error('Duplicate entry'), { code: 'ER_DUP_ENTRY' });
      }
      if (s.startsWith('INSERT INTO receiving_payable_bill_images')) { images.push({ id: images.length + 1, bill_id: params[0], page_no: params[1], mime_type: params[2], sha256: params[4] }); return [{}]; }
      if (s.startsWith("UPDATE receiving_payable_bills SET ocr_status = 'queued', read_keep_date")) {
        queued.push(params[2]); Object.assign(bills.get(params[2]), { ocr_status: 'queued', ocr_claim: null }); return [{}];
      }
      if (s.startsWith('UPDATE receiving_payable_bills SET supplier_key = ?, supplier_name = ?')) {
        const b = bills.get(params[2]);
        if (unpaidOnly && b.paid_at) return [{ affectedRows: 0 }];
        Object.assign(b, { supplier_key: params[0], supplier_name: params[1] }); return [{ affectedRows: 1 }];
      }
      if (s.startsWith('UPDATE receiving_payable_bills SET doc_ref = ?, doc_date = ?, period = ?, total = ?')) {
        const b = bills.get(params.at(-1));
        if (unpaidOnly && b.paid_at) return [{ affectedRows: 0 }];
        Object.assign(b, { doc_ref: params[0], doc_date: params[1], period: params[2], total: params[3], total_source: params[4], note: params[5], status: params[6], warnings_json: params[7] });
        return [{ affectedRows: 1 }];
      }
      if (s.startsWith('UPDATE receiving_payable_bills SET paid_at = ?, paid_method = ?, paid_note = ?, paid_by_name = ?, paid_marked_at = NOW()')) {
        const b = bills.get(params[4]);
        if (!b || b.status !== 'saved') return [{ affectedRows: 0 }];
        Object.assign(b, { paid_at: params[0], paid_method: params[1], paid_note: params[2], paid_by_name: params[3], paid_marked_at: tick() }); return [{ affectedRows: 1 }];
      }
      if (s.startsWith('UPDATE receiving_payable_bills SET paid_at = NULL, paid_method = NULL, paid_note = NULL, paid_by_name = NULL, paid_marked_at = NULL')) {
        const b = bills.get(params[0]);
        if (!b || !b.paid_at) return [{ affectedRows: 0 }];
        Object.assign(b, { paid_at: null, paid_method: null, paid_note: null, paid_by_name: null, paid_marked_at: null }); return [{ affectedRows: 1 }];
      }
      if (s.startsWith("UPDATE receiving_payable_bills SET status = 'void', status_before_void = ?, voided_at = NOW(), voided_by_name = ? WHERE id = ? AND status <> 'void'")) {
        const b = bills.get(params[2]);
        if (!b || b.status === 'void' || (unpaidOnly && b.paid_at)) return [{ affectedRows: 0 }];
        Object.assign(b, { status: 'void', status_before_void: params[0], voided_at: tick(), voided_by_name: params[1] }); return [{ affectedRows: 1 }];
      }
      if (s.startsWith('UPDATE receiving_payable_bills SET status = ?, warnings_json = ?, status_before_void = NULL, voided_at = NULL, voided_by_name = NULL')) {
        const b = bills.get(params[2]);
        if (!b || b.status !== 'void') return [{ affectedRows: 0 }];
        Object.assign(b, { status: params[0], warnings_json: params[1], status_before_void: null, voided_at: null, voided_by_name: null });
        if (s.includes("ocr_status = 'queued'")) { queued.push(b.id); Object.assign(b, { ocr_status: 'queued', ocr_claim: null }); }
        else if (s.includes("ocr_status = 'none'")) Object.assign(b, { ocr_status: 'none', ocr_claim: null });
        return [{ affectedRows: 1 }];
      }
      if (s.startsWith('SELECT id, doc_ref,') || s.startsWith('SELECT DISTINCT b.id, b.status')) return [[]];
      if (s.includes('FROM receiving_documents')) return [[]];
      if (s.startsWith('SELECT supplier_key, supplier_name, status, total, paid_at IS NOT NULL AS paid FROM receiving_payable_bills')) {
        return [[...bills.values()].filter(b => b.status !== 'void' && seen(b) && b.period === params[0])
          .map(b => ({ supplier_key: b.supplier_key, supplier_name: b.supplier_name, status: b.status, total: b.total, paid: b.paid_at ? 1 : 0 }))];
      }
      if (s.includes("FROM receiving_payable_bills b WHERE b.status <> 'void'")) {
        return [[...bills.values()].filter(b => b.status !== 'void' && seen(b)).sort((a, b) => b.id - a.id).map(asRow)];
      }
      throw new Error(`fake db: unexpected SQL ${s.slice(0, 120)}`);
    },
    // transaction จำลอง: begin = จำสภาพ, rollback = คืนสภาพ (บันทึกของ Claude เขียนผ่าน pool นอก transaction จึงไม่ถูกย้อน)
    async connection() {
      let snapshot = null;
      return {
        query: (text, params) => db.query(text, params),
        beginTransaction: async () => { tx.push('begin'); snapshot = structuredClone(state); },
        commit: async () => { tx.push('commit'); snapshot = null; },
        rollback: async () => { tx.push('rollback'); if (snapshot) { state.bills = snapshot.bills; state.images = snapshot.images; state.events = snapshot.events; } },
        release: () => { tx.push('release'); },
      };
    } };
  return db;
}
const human = { userId: null, name: 'บัญชี (PIN)', rateKey: 'pin:t' };
const claude = (reason = REASON) => ({ userId: null, name: model.AGENT_NAME, agent: true, sid: 's1', rateKey: 'agent:s1', ...(reason ? { reason } : {}) });
const create = (db, actor = human, date = '2026-12-10') => model.createBill(db, { actor, body: { supplier_key: 'sm:32', doc_date: date }, now: NOW });
const update = (db, bill, body, actor = human) => model.updateBill(db, { id: String(bill.id), actor, body, now: NOW });
const savedBill = async (db, { ref = 'INV-1', total = 500, actor = human } = {}) => { const bill = await create(db, actor); return update(db, bill, { doc_ref: ref, total, status: 'saved' }, actor); };
const eventsOf = (db, id) => db.events.filter(e => e.bill_id === id).map(e => ({ ...e, changes: e.changes_json ? JSON.parse(e.changes_json) : null }));
const code = (name, status) => error => error.code === name && error.statusCode === status;
function app() { const server = express(); server.use('/api/payables', payablesRoutes); return server; }
const call = (server, url, { method = 'GET', token, auth, body, reason, rawReason } = {}) => expressRequest(server, url, { method, body: body === undefined ? undefined : JSON.stringify(body),
  headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(token ? { 'x-payables-token': token } : {}), ...(auth ? { authorization: auth } : {}),
    ...(reason !== undefined ? { 'x-payables-agent-reason': encodeURIComponent(reason) } : {}), ...(rawReason !== undefined ? { 'x-payables-agent-reason': rawReason } : {}) } });
const pinSession = () => signScopedToken({ scope: 'payables', sid: 'pin-sid' }, '1h');
async function setup() {
  process.env.PAYABLES_AGENT_TOKEN = AGENT_TOKEN;
  const db = fakeDb(); pool.query = db.query.bind(db); pool.getConnection = () => db.connection();
  const server = app();
  const res = await call(server, '/api/payables/agent/session', { method: 'POST', auth: `Bearer ${AGENT_TOKEN}` });
  assert.equal(res.status, 200);
  return { db, server, token: (await res.json()).data.token };
}
const writesOf = db => db.agentLog.filter(row => row.method !== 'GET' && row.action !== 'session.create');

test('reason text: URI-decoded, control characters and repeated spaces removed, 3–200 characters (code points); anything else = none', () => {
  const of = value => agentReasonOf({ headers: value === undefined ? {} : { 'x-payables-agent-reason': value } });
  assert.equal(of(encodeURIComponent('  แก้ยอด\nตาม   บิล ')), 'แก้ยอด ตาม บิล');
  assert.equal(of(encodeURIComponent('abc')), 'abc');
  assert.equal(of(encodeURIComponent('ab')), null, 'too short');
  assert.equal(of(encodeURIComponent('  a \t ')), null, 'short after trimming');
  assert.equal(of('%E0%B8'), null, 'broken encoding');
  assert.equal(of('%zz'), null);
  assert.equal(of(undefined), null); assert.equal(of(''), null);
  assert.equal(of(encodeURIComponent('ก'.repeat(200))), 'ก'.repeat(200));
  assert.equal(of(encodeURIComponent('ก'.repeat(201))), null, 'over 200');
  assert.equal(of(encodeURIComponent('😀😀😀')), '😀😀😀', 'counted as characters, not bytes');
  assert.equal(model.cleanAgentReason(42), null);
});

test('Claude edits a real bill with a reason: 200, the bill changes, the event names Claude with from→to and the reason, the agent log has real_bill=1 + reason', async () => {
  const { db, server, token } = await setup();
  const real = await savedBill(db);
  const res = await call(server, `/api/payables/bills/${real.id}`, { method: 'PUT', token, reason: REASON, body: { total: 480, note: 'ยอดตามใบเสร็จ' } });
  assert.equal(res.status, 200);
  const data = (await res.json()).data;
  assert.deepEqual([data.total, data.note, data.is_test], [480, 'ยอดตามใบเสร็จ', false]);
  assert.deepEqual([db.bills.get(real.id).total, db.bills.get(real.id).is_test], [480, 0]);
  const event = eventsOf(db, real.id).at(-1);
  assert.deepEqual([event.action, event.actor_kind, event.actor_name], ['update', 'agent', 'Claude (ทดสอบ)']);
  assert.deepEqual(event.changes, { total: [500, 480], note: [null, 'ยอดตามใบเสร็จ'], agent_reason: REASON });
  assert.deepEqual(db.tx, ['begin', 'commit', 'release'], 'one transaction for the whole request');
  await settle();
  const [row] = writesOf(db);
  assert.deepEqual({ method: row.method, status: row.status_code, bill: row.bill_id, real: row.real_bill, reason: row.reason, action: row.action },
    { method: 'PUT', status: 200, bill: real.id, real: 1, reason: REASON, action: 'PUT /bills/:id' });
  // คนบัญชีเห็นในประวัติของบิลจริง ว่า Claude แก้อะไร ทำไม
  const history = await call(server, `/api/payables/bills/${real.id}/history`, { token: pinSession() });
  assert.deepEqual((await history.json()).data.items[0].changes.agent_reason, REASON);
});

test('no reason / too short / broken encoding = 400 AGENT_REASON_REQUIRED, nothing changes, no event, no transaction; the refusal is logged with 400', async () => {
  const { db, server, token } = await setup();
  const real = await savedBill(db);
  const before = JSON.stringify(db.bills.get(real.id)); const events = db.events.length;
  for (const extra of [{}, { reason: 'ab' }, { reason: '   ' }, { rawReason: '%E0%B8%' }, { reason: 'ก'.repeat(201) }]) {
    for (const [method, url, body] of [['PUT', `/bills/${real.id}`, { total: 1 }], ['DELETE', `/bills/${real.id}`], ['POST', `/bills/${real.id}/pay`, { paid_at: TODAY, method: 'cash' }],
      ['POST', `/bills/${real.id}/pages`, { page_no: 2, image_data_url: JPEG }]]) {
      const res = await call(server, `/api/payables${url}`, { method, token, body, ...extra });
      assert.equal(res.status, 400, `${method} ${url} ${JSON.stringify(extra)}`);
      assert.deepEqual(await res.json(), { success: false, code: 'AGENT_REASON_REQUIRED', message: 'แก้บิลจริงต้องบอกเหตุผล (header X-Payables-Agent-Reason)' });
    }
  }
  assert.equal(JSON.stringify(db.bills.get(real.id)), before);
  assert.equal(db.events.length, events); assert.equal(db.images.length, 0); assert.deepEqual(db.tx, []);
  await settle();
  const rows = writesOf(db);
  assert.equal(rows.length, 20);
  assert.ok(rows.every(row => row.status_code === 400 && row.real_bill === 1 && row.reason === null && row.bill_id === real.id));
  // ชั้น model กันซ้ำ: ไม่มีเหตุผล = ปฏิเสธ (เผื่อทางใหม่ลืมผ่านด่าน)
  for (const action of [() => update(db, real, { total: 1 }, claude(null)), () => model.voidBill(db, { id: String(real.id), actor: claude('x') }),
    () => model.payBill(db, { id: String(real.id), actor: claude(null), body: { paid_at: TODAY, method: 'cash' }, now: NOW })]) {
    await assert.rejects(action(), code('AGENT_REASON_REQUIRED', 400));
  }
  assert.equal(JSON.stringify(db.bills.get(real.id)), before);
});

test('every real-bill write route works for Claude with a reason and leaves an event with the reason: update, save, back to draft, pay, unpay, delete, restore, page', async () => {
  const { db, server, token } = await setup();
  const real = await create(db);
  const steps = [
    ['PUT', '', { doc_ref: 'R-1', total: 250 }, 'update'],
    ['PUT', '', { status: 'saved' }, 'update'],
    ['POST', '/pay', { paid_at: TODAY, method: 'transfer' }, 'pay'],
    ['DELETE', '/pay', undefined, 'unpay'],
    ['PUT', '', { status: 'draft' }, 'update'],
    ['POST', '/pages', { page_no: 1, image_data_url: JPEG }, 'page'],
    ['DELETE', '', undefined, 'void'],
    ['POST', '/restore', undefined, 'restore'],
  ];
  for (const [index, [method, sub, body, action]] of steps.entries()) {
    const reason = `ขั้นที่ ${index + 1} ${action}`;
    const res = await call(server, `/api/payables/bills/${real.id}${sub}`, { method, token, body, reason });
    assert.ok([200, 201].includes(res.status), `${method} ${sub} → ${res.status}`);
    const event = eventsOf(db, real.id).at(-1);
    assert.deepEqual([event.action, event.actor_kind, event.changes.agent_reason], [action, 'agent', reason], `${method} ${sub}`);
  }
  const row = db.bills.get(real.id);
  assert.deepEqual([row.status, row.doc_ref, row.total, row.paid_at, row.is_test], ['draft', 'R-1', 250, null, 0]);
  assert.equal(db.images.length, 1);
  await settle();
  const rows = writesOf(db);
  assert.equal(rows.length, steps.length);
  assert.ok(rows.every(r => r.real_bill === 1 && [200, 201].includes(r.status_code) && r.reason.startsWith('ขั้นที่')));
  // ชื่อคนทำในบิลจริงคือ Claude (คนบัญชีเห็น)
  await call(server, `/api/payables/bills/${real.id}`, { method: 'PUT', token, reason: REASON, body: { status: 'saved' } });
  await call(server, `/api/payables/bills/${real.id}/pay`, { method: 'POST', token, reason: REASON, body: { paid_at: TODAY, method: 'cash' } });
  assert.equal(db.bills.get(real.id).paid_by_name, 'Claude (ทดสอบ)');
  // บันทึกโดยไม่มีช่องไหนเปลี่ยน: Claude ยังลงประวัติ (คำเตือนถูกคิดใหม่) / คนไม่ลงเหมือนเดิม
  const count = db.events.length;
  assert.equal((await call(server, `/api/payables/bills/${real.id}`, { method: 'PUT', token, reason: 'ตรวจซ้ำ', body: { note: null } })).status, 200);
  assert.equal(db.events.length, count + 1); assert.deepEqual(eventsOf(db, real.id).at(-1).changes, { agent_reason: 'ตรวจซ้ำ' });
  await update(db, real, { note: null });
  assert.equal(db.events.length, count + 1);
});

test('the rules of PIN users still apply to Claude on real bills (PAID_LOCKED, NOT_SAVED, NOT_PAID, NOT_DRAFT); a refused write changes nothing and is rolled back', async () => {
  const { db, server, token } = await setup();
  const real = await savedBill(db);
  const draft = await create(db);
  await model.payBill(db, { id: String(real.id), actor: human, body: { paid_at: TODAY, method: 'cash' }, now: NOW });
  const before = JSON.stringify([...db.bills.values()]); const events = db.events.length;
  for (const [method, url, body, want, status] of [
    ['PUT', `/bills/${real.id}`, { total: 1 }, 'PAID_LOCKED', 409],
    ['DELETE', `/bills/${real.id}`, undefined, 'PAID_LOCKED', 409],
    ['PUT', `/bills/${real.id}`, { supplier_key: 'sm:7' }, 'PAID_LOCKED', 409],
    ['POST', `/bills/${draft.id}/pay`, { paid_at: TODAY, method: 'cash' }, 'NOT_SAVED', 409],
    ['DELETE', `/bills/${draft.id}/pay`, undefined, 'NOT_PAID', 409],
    ['POST', `/bills/${draft.id}/restore`, undefined, 'NOT_DRAFT', 409],
    ['PUT', `/bills/${draft.id}`, { status: 'saved' }, 'VALIDATION_FAILED', 422],
    ['PUT', '/bills/9999', { total: 1 }, 'NOT_FOUND', 404],
  ]) {
    const res = await call(server, `/api/payables${url}`, { method, token, body, reason: REASON });
    assert.equal(res.status, status, `${method} ${url}`); assert.equal((await res.json()).code, want, `${method} ${url}`);
  }
  assert.equal(JSON.stringify([...db.bills.values()]), before); assert.equal(db.events.length, events);
  assert.ok(db.tx.filter(step => step === 'rollback').length >= 7, 'refusals inside the transaction roll back');
  assert.equal(db.tx.filter(step => step === 'begin').length, db.tx.filter(step => step === 'release').length, 'every connection is released');
});

test('a failed history write never leaves an unlogged real-bill edit: the whole request is rolled back (500 AGENT_EVENT_FAILED); people keep the old behaviour', async () => {
  const { db, server, token } = await setup();
  const real = await savedBill(db);
  const before = JSON.stringify(db.bills.get(real.id));
  db.failEvents = true;
  const warn = console.warn; console.warn = () => {};
  try {
    for (const [method, sub, body] of [['PUT', '', { total: 1, supplier_key: 'sm:7' }], ['DELETE', ''], ['POST', '/pay', { paid_at: TODAY, method: 'cash' }], ['POST', '/pages', { page_no: 1, image_data_url: JPEG }]]) {
      const res = await call(server, `/api/payables/bills/${real.id}${sub}`, { method, token, body, reason: REASON });
      assert.equal(res.status, 500, `${method} ${sub}`); assert.equal((await res.json()).code, 'AGENT_EVENT_FAILED');
      assert.equal(JSON.stringify(db.bills.get(real.id)), before, `${method} ${sub} rolled back`);
    }
    assert.equal(db.images.length, 0);
    // คน PIN: ประวัติพังไม่ทำให้งานพัง (แบบเดิม)
    assert.equal((await update(db, real, { note: 'คนแก้' })).note, 'คนแก้');
  } finally { console.warn = warn; }
  await settle();
  assert.ok(writesOf(db).every(row => row.status_code === 500 && row.real_bill === 1 && row.reason === REASON), 'the failed attempts are in the agent log');
});

test('asking the AI to read a real bill stays closed (AGENT_NO_READ_REQUEST, even with a reason); a test bill still answers AGENT_TEST_NO_READ', async () => {
  const { db, server, token } = await setup();
  const real = await create(db);
  await model.uploadPage(db, { id: String(real.id), actor: human, body: { page_no: 1, image_data_url: JPEG } });
  for (const extra of [{}, { reason: REASON }]) {
    const res = await call(server, `/api/payables/bills/${real.id}/read`, { method: 'POST', token, body: { auto_save: true }, ...extra });
    assert.equal(res.status, 403);
    assert.deepEqual(await res.json(), { success: false, code: 'AGENT_NO_READ_REQUEST', message: 'Claude ส่งบิลจริงให้ AI อ่านใหม่ไม่ได้ ให้ผู้ใช้กดเอง' });
  }
  await assert.rejects(model.readBill(db, { id: String(real.id), actor: claude(), now: NOW }), code('AGENT_NO_READ_REQUEST', 403));
  assert.equal(db.bills.get(real.id).ocr_status, 'none'); assert.deepEqual(db.queued, []);
  const t = await create(db, claude(null));
  await model.uploadPage(db, { id: String(t.id), actor: claude(null), body: { page_no: 1, image_data_url: JPEG } });
  const testRead = await call(server, `/api/payables/bills/${t.id}/read`, { method: 'POST', token, body: {} });
  assert.equal(testRead.status, 409); assert.equal((await testRead.json()).code, 'AGENT_TEST_NO_READ');
});

test('Claude still creates only hidden test bills (reason or not), cannot flip is_test, and every write route that does not point at a bill stays closed', async () => {
  const { db, server, token } = await setup();
  const res = await call(server, '/api/payables/bills', { method: 'POST', token, reason: REASON, body: { supplier_key: 'sm:32', doc_date: '2026-12-12', is_test: 0 } });
  assert.equal(res.status, 201);
  const bill = (await res.json()).data;
  assert.equal(bill.is_test, true); assert.equal(db.bills.get(bill.id).is_test, 1);
  // ช่อง is_test ใน body ไม่มีผล (แก้ไม่ได้ทั้งสองทาง)
  const real = await savedBill(db);
  await call(server, `/api/payables/bills/${real.id}`, { method: 'PUT', token, reason: REASON, body: { is_test: 1, note: 'x' } });
  await call(server, `/api/payables/bills/${bill.id}`, { method: 'PUT', token, body: { is_test: 0, total: 5 } });
  assert.deepEqual([db.bills.get(real.id).is_test, db.bills.get(bill.id).is_test], [0, 1]);
  assert.ok(!db.sql.some(s => s.startsWith('UPDATE') && s.includes('is_test')), 'no statement ever writes is_test');
  // คนไม่เห็นบิลทดสอบ (เหมือนเดิม)
  assert.equal((await call(server, `/api/payables/bills/${bill.id}`, { token: pinSession() })).status, 404);
  assert.ok(!(await model.listBills(db, { query: { recent: '1' }, actor: human })).items.some(item => item.id === bill.id));
  for (const [method, url] of [['POST', '/pin'], ['POST', '/some-future-write'], ['PUT', '/bills'], ['POST', '/suppliers'], ['POST', '/agent/log'], ['DELETE', '/bills'],
    ['POST', `/bills/${real.id}/history`], ['POST', `/bills/${real.id}/future`], ['PUT', `/bills/${real.id}/pay`], ['POST', `/bills/${real.id}/pages/1`]]) {
    const res2 = await call(server, `/api/payables${url}`, { method, token, reason: REASON, body: {} });
    if (url === '/pin') { assert.notEqual(res2.status, 200, 'PIN login is not an agent route'); continue; }
    assert.equal(res2.status, 403, `${method} ${url}`);
    assert.deepEqual(await res2.json(), { success: false, code: 'AGENT_READ_ONLY', message: 'ทางนี้ Claude ใช้ไม่ได้' });
  }
  // ทางของตัวอ่าน iMac ใช้ token ของตัวเอง session ของ Claude เข้าไม่ได้
  assert.ok([401, 503].includes((await call(server, '/api/payables/runner/claim', { method: 'POST', token, auth: `Bearer ${token}` })).status));
});

test('nothing is queued for the iMac reader or LINE by Claude on real bills: restore of a bill waiting for a read is not re-queued (the event says so); a bill being read cannot be edited', async () => {
  process.env.PAYABLES_AI_READER = 'imac';
  const { db, server, token } = await setup();
  // บิลจาก LINE ที่รออ่าน แล้วคนลบ → Claude กู้คืน
  const waiting = await create(db);
  Object.assign(db.bills.get(waiting.id), { source: 'line', line_message_id: '555', ocr_status: 'queued' });
  await model.voidBill(db, { id: String(waiting.id), actor: human });
  const restored = await call(server, `/api/payables/bills/${waiting.id}/restore`, { method: 'POST', token, reason: 'กู้คืนเพื่อทดสอบ' });
  assert.equal(restored.status, 200);
  assert.deepEqual([db.bills.get(waiting.id).status, db.bills.get(waiting.id).ocr_status], ['draft', 'none']);
  assert.deepEqual(eventsOf(db, waiting.id).at(-1).changes, { status: 'draft', read: 'none', read_skipped: 'agent', agent_reason: 'กู้คืนเพื่อทดสอบ' });
  // คนกู้คืนแบบเดียวกัน = เข้าคิวใหม่ (เหมือนเดิม)
  const other = await create(db);
  Object.assign(db.bills.get(other.id), { ocr_status: 'reading', ocr_claim: 'c9' });
  await model.voidBill(db, { id: String(other.id), actor: human });
  await model.restoreBill(db, { id: String(other.id), actor: human, reader: 'imac' });
  assert.deepEqual(db.queued, [other.id], 'only the person restore re-queues');
  // บิลที่รอ AI อ่าน/กำลังอ่าน: Claude แก้ไม่ได้ (ผลที่มาทีหลังจะทับ หรือทำให้คนส่ง LINE ไม่ได้คำตอบ)
  for (const [method, sub, body] of [['PUT', '', { total: 1 }], ['DELETE', ''], ['POST', '/pages', { page_no: 2, image_data_url: JPEG }]]) {
    const res = await call(server, `/api/payables/bills/${other.id}${sub}`, { method, token, body, reason: REASON });
    assert.equal(res.status, 409, `${method} ${sub}`); assert.equal((await res.json()).code, 'AGENT_BILL_READING');
  }
  assert.equal(db.bills.get(other.id).ocr_status, 'queued');
  // ทุกทางเขียนของ Claude บนบิลจริง (รวมบิลจาก LINE ที่อ่านแล้ว): ไม่มีคำสั่งไปที่คิว LINE และไม่มีอะไรเข้าคิว iMac เพิ่ม
  const line = await create(db);
  Object.assign(db.bills.get(line.id), { source: 'line', line_message_id: '777', ocr_status: 'done' });
  for (const [method, sub, body] of [['PUT', '', { total: 99, doc_ref: 'L-1' }], ['PUT', '', { status: 'saved' }], ['POST', '/pay', { paid_at: TODAY, method: 'cash' }],
    ['DELETE', '/pay'], ['PUT', '', { status: 'draft' }], ['POST', '/pages', { page_no: 2, image_data_url: JPEG }], ['DELETE', ''], ['POST', '/restore']]) {
    const res = await call(server, `/api/payables/bills/${line.id}${sub}`, { method, token, body, reason: REASON });
    assert.ok([200, 201].includes(res.status), `${method} ${sub} → ${res.status}`);
  }
  assert.deepEqual(db.notices, [], 'no LINE notice queued'); assert.deepEqual(db.queued, [other.id], 'no new iMac queue entry');
});

test('PIN sessions: the reason header is ignored (not required, not stored, no transaction); the agent log filters writes=1 and real=1 return the new fields', async () => {
  const { db, server, token } = await setup();
  const real = await savedBill(db);
  const pin = pinSession();
  const res = await call(server, `/api/payables/bills/${real.id}`, { method: 'PUT', token: pin, reason: 'คนใส่ header มาเอง', body: { total: 450 } });
  assert.equal(res.status, 200);
  const event = eventsOf(db, real.id).at(-1);
  assert.deepEqual([event.actor_kind, event.changes], ['pin', { total: [500, 450] }]);
  assert.ok(!JSON.stringify(db.events).includes('คนใส่ header'), 'not stored anywhere');
  assert.deepEqual(db.tx, []);
  assert.equal((await call(server, `/api/payables/bills/${real.id}`, { method: 'PUT', token: pin, body: { total: 460 } })).status, 200, 'not required');
  // บันทึกของ Claude: อ่าน 1 · บิลทดสอบ 1 · บิลจริงสำเร็จ 1 · บิลจริงไม่มีเหตุผล 1
  const t = await create(db, claude(null));
  await call(server, `/api/payables/bills/${real.id}`, { token });
  await call(server, `/api/payables/bills/${t.id}`, { method: 'PUT', token, reason: 'ใส่มาแต่บิลทดสอบไม่ใช้', body: { total: 3 } });
  await call(server, `/api/payables/bills/${real.id}`, { method: 'PUT', token, reason: REASON, body: { note: 'ok' } });
  await call(server, `/api/payables/bills/${real.id}`, { method: 'DELETE', token });
  await settle();
  const log = async query => (await (await call(server, `/api/payables/agent/log${query}`, { token })).json()).data.items;
  const all = await log('');
  assert.ok(all.every(item => typeof item.real_bill === 'boolean' && 'reason' in item));
  assert.deepEqual((await log('?writes=1')).map(item => [item.method, item.real_bill, item.reason, item.status_code]),
    [['DELETE', true, null, 400], ['PUT', true, REASON, 200], ['PUT', false, null, 200], ['POST', false, null, 200]], 'every non-GET row, the session request included');
  assert.deepEqual((await log('?real=1')).map(item => [item.method, item.status_code]), [['DELETE', 400], ['PUT', 200]]);
  assert.deepEqual((await log('?writes=1&real=1&limit=1')).length, 2, 'the fake ignores limit; the SQL carries it');
  assert.match(db.sql.filter(q => q.startsWith('SELECT id, sid')).at(-1), / WHERE method NOT IN \('GET', 'HEAD', 'OPTIONS'\) AND real_bill = 1 ORDER BY id DESC LIMIT 1$/);
  const bad = await call(server, '/api/payables/agent/log?real=yes', { token });
  assert.equal(bad.status, 422);
});

test('schema: an existing agent log table gets real_bill and reason added once (additive, with defaults); a new table has them', async () => {
  const seen = [];
  const db = { async query(text) {
    const s = text.replace(/\s+/g, ' ').trim(); seen.push(s);
    if (s.startsWith('SELECT COLUMN_NAME') && s.includes("'receiving_payable_agent_log'")) return [['id', 'sid', 'created_at', 'method', 'path', 'query_summary', 'status_code', 'bill_id', 'action'].map(name => ({ name }))];
    if (s.startsWith('SELECT COLUMN_NAME')) return [Object.keys({ read_keep_date: 1 }).map(name => ({ name }))];
    if (s.startsWith('SELECT INDEX_NAME')) return [[{ name: 'idx_payable_image_sha' }]];
    return [[]];
  } };
  model.resetPayablesTablesForTests();
  await model.ensurePayablesTables(db);
  assert.deepEqual(seen.filter(s => s.startsWith('ALTER TABLE receiving_payable_agent_log')), [
    'ALTER TABLE receiving_payable_agent_log ADD COLUMN real_bill TINYINT(1) NOT NULL DEFAULT 0',
    'ALTER TABLE receiving_payable_agent_log ADD COLUMN reason VARCHAR(200) NULL',
  ]);
  assert.match(seen.find(s => s.startsWith('CREATE TABLE IF NOT EXISTS receiving_payable_agent_log')), /action VARCHAR\(60\) NOT NULL, real_bill TINYINT\(1\) NOT NULL DEFAULT 0, reason VARCHAR\(200\) NULL, KEY idx_agent_log_sid/);
  model.resetPayablesTablesForTests();
});

test('pages: on a real bill Claude may only ADD a page; replacing one is refused (409 AGENT_NO_PAGE_REPLACE) even in a race; test bills and people replace as before', async () => {
  const { db, server, token } = await setup();
  const real = await savedBill(db);
  await model.uploadPage(db, { id: String(real.id), actor: human, body: { page_no: 1, image_data_url: JPEG } });
  const original = JSON.stringify(db.images); const events = db.events.length; const mark = db.sql.length;
  const PNG = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9]).toString('base64')}`; // อีกรูป (sha256 ต่าง)
  const firstSha = db.images[0].sha256;
  const replace = await call(server, `/api/payables/bills/${real.id}/pages`, { method: 'POST', token, reason: REASON, body: { page_no: 1, image_data_url: PNG } });
  assert.equal(replace.status, 409);
  assert.deepEqual(await replace.json(), { success: false, code: 'AGENT_NO_PAGE_REPLACE', message: 'Claude แทนรูปหน้าเดิมของบิลจริงไม่ได้ (รูปเดิมจะหาย) เพิ่มเป็นหน้าใหม่ได้' });
  assert.equal(JSON.stringify(db.images), original, 'the original photo is untouched'); assert.equal(db.events.length, events, 'no event');
  assert.ok(!db.sql.slice(mark).some(q => q.startsWith('DELETE FROM receiving_payable_bill_images')), 'Claude never deletes a page');
  // อีกคำขอใส่หน้า 2 ไปก่อนระหว่างตรวจ: UNIQUE กัน → รหัสเดียวกัน ย้อน transaction
  await model.uploadPage(db, { id: String(real.id), actor: human, body: { page_no: 2, image_data_url: JPEG } });
  db.hidePagesOnce = true;
  const race = await call(server, `/api/payables/bills/${real.id}/pages`, { method: 'POST', token, reason: REASON, body: { page_no: 2, image_data_url: PNG } });
  assert.equal(race.status, 409); assert.equal((await race.json()).code, 'AGENT_NO_PAGE_REPLACE');
  assert.deepEqual(db.images.filter(i => i.bill_id === real.id).map(i => i.sha256), [firstSha, firstSha], 'pages 1 and 2 are still the originals');
  const added = await call(server, `/api/payables/bills/${real.id}/pages`, { method: 'POST', token, reason: REASON, body: { page_no: 3, image_data_url: PNG } });
  assert.equal(added.status, 201); assert.deepEqual(eventsOf(db, real.id).at(-1).changes, { page_no: 3, agent_reason: REASON });
  await settle();
  assert.deepEqual(writesOf(db).map(row => [row.status_code, row.real_bill]), [[409, 1], [409, 1], [201, 1]], 'refusals are in the agent log');
  // บิลทดสอบของ Claude และคน PIN: แทนหน้าเดิมได้เหมือนเดิม
  const t = await create(db, claude(null));
  await model.uploadPage(db, { id: String(t.id), actor: claude(null), body: { page_no: 1, image_data_url: JPEG } });
  assert.equal((await call(server, `/api/payables/bills/${t.id}/pages`, { method: 'POST', token, body: { page_no: 1, image_data_url: PNG } })).status, 201);
  assert.notEqual(db.images.find(i => i.bill_id === t.id && i.page_no === 1).sha256, firstSha);
  await model.uploadPage(db, { id: String(real.id), actor: human, body: { page_no: 1, image_data_url: PNG } });
  assert.notEqual(db.images.find(i => i.bill_id === real.id && i.page_no === 1).sha256, firstSha, 'people still replace');
});

test('a bill id that is not written the canonical way (%35, 05, 5%20, +5) is refused for every Claude write (403), so the agent log can never point at the wrong bill; reads still work', async () => {
  const { db, server, token } = await setup();
  for (let i = 0; i < 4; i += 1) await create(db);
  const real = await savedBill(db);
  assert.equal(real.id, 5);
  const before = JSON.stringify(db.bills.get(5)); const events = db.events.length;
  for (const segment of ['%35', '05', '5%20', '%2B5', '5.0']) {
    for (const [method, sub, body] of [['PUT', '', { total: 1 }], ['DELETE', ''], ['POST', '/pay', { paid_at: TODAY, method: 'cash' }], ['POST', '/restore'], ['POST', '/pages', { page_no: 2, image_data_url: JPEG }]]) {
      const res = await call(server, `/api/payables/bills/${segment}${sub}`, { method, token, reason: REASON, body });
      assert.equal(res.status, 403, `${method} ${segment}${sub}`); assert.equal((await res.json()).code, 'AGENT_READ_ONLY');
    }
  }
  assert.equal(JSON.stringify(db.bills.get(5)), before); assert.equal(db.events.length, events); assert.deepEqual(db.tx, []);
  assert.equal((await call(server, '/api/payables/bills/%35', { token })).status, 200, 'reads are unaffected');
  // แบบปกติ: เลขบิลในบันทึกตรงกับบิลที่แก้จริง
  assert.equal((await call(server, '/api/payables/bills/5/', { method: 'PUT', token, reason: REASON, body: { note: 'ok' } })).status, 200);
  await settle();
  const last = writesOf(db).at(-1);
  assert.deepEqual([last.bill_id, last.real_bill, last.status_code], [5, 1, 200]);
  assert.equal(eventsOf(db, 5).at(-1).bill_id, 5);
});

test('history can give back every field a Claude edit changes: shop name and key, total with its source, note; unpay keeps the old pay note', async () => {
  const { db, server, token } = await setup();
  const real = await savedBill(db);
  db.bills.get(real.id).total_source = 'ai';
  const res = await call(server, `/api/payables/bills/${real.id}`, { method: 'PUT', token, reason: REASON, body: { supplier_key: 'sm:7', total: 510, note: 'แก้' } });
  assert.equal(res.status, 200);
  assert.deepEqual(eventsOf(db, real.id).at(-1).changes, { total: [500, 510], note: [null, 'แก้'], shop: ['พิสมัยปลาสด', 'ไทยน้ำทิพย์'],
    total_source: ['ai', 'bill'], supplier_key: ['sm:32', 'sm:7'], agent_reason: REASON });
  await call(server, `/api/payables/bills/${real.id}/pay`, { method: 'POST', token, reason: REASON, body: { paid_at: TODAY, method: 'cheque', note: 'เช็ค 12' } });
  await call(server, `/api/payables/bills/${real.id}/pay`, { method: 'DELETE', token, reason: REASON });
  assert.deepEqual(eventsOf(db, real.id).at(-1).changes, { paid_at: TODAY, method: 'cheque', note: 'เช็ค 12', agent_reason: REASON });
});
