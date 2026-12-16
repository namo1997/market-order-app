import './helpers/console-to-stderr.mjs'; // first: code under test logs to stdout, see helper
import test, { after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { expressRequest } from './helpers/express-request.mjs';
import * as model from '../src/models/payables.model.js';
import { PAY_METHODS, paidLockedFields, payFromBody, summarize } from '../src/models/payables-logic.js';
import payablesRoutes, { resetPinAttemptsForTests } from '../src/routes/payables.routes.js';
import { signScopedToken } from '../src/utils/jwt.js';
import pool from '../src/config/database.js';

// เจ้าของ 15 ธ.ค. 2569: "จ่ายแล้ว / ยังไม่จ่าย" ต่อบิล — เครื่องหมายในบัญชีเท่านั้น ระบบไม่ได้จ่ายเงิน
// บิลที่จ่ายแล้วล็อกยอด ร้าน วันที่บนบิล สถานะ และการลบ · AI อ่านซ้ำเปลี่ยนยอดไม่ได้ · กติกาบิลทดสอบเดิม
const realQuery = pool.query;
after(async () => { pool.query = realQuery; await pool.end().catch(() => {}); });
const AGENT_TOKEN = 'p'.repeat(20) + 'Q'.repeat(20);
const savedAgent = process.env.PAYABLES_AGENT_TOKEN;
afterEach(() => {
  pool.query = realQuery; model.resetPayablesTablesForTests(); resetPinAttemptsForTests();
  if (savedAgent === undefined) delete process.env.PAYABLES_AGENT_TOKEN; else process.env.PAYABLES_AGENT_TOKEN = savedAgent;
});
const NOW = new Date('2026-12-15T05:00:00Z'); // 15 ธ.ค. 2569 12:00 น. กรุงเทพ
const TODAY = '2026-12-15';
const JPEG = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]).toString('base64')}`;
const SHOPS = { 32: 'พิสมัยปลาสด', 7: 'ไทยน้ำทิพย์' };

// ฐานข้อมูลจำลอง: ทำตาม "is_test = 0" และเงื่อนไขเรื่องจ่ายแล้ว (AND paid_at IS NULL / AND status = 'saved') ในคำสั่งจริง
function fakeDb() {
  const bills = new Map(); const images = []; const events = []; const sql = []; let nextId = 1; let clock = Date.UTC(2026, 11, 15, 1, 0);
  const tick = () => new Date(clock += 60000);
  const asRow = b => ({ ...b, doc_date_iso: b.doc_date, paid_at_iso: b.paid_at ?? null });
  const db = { bills, images, events, sql, before: null, async query(text, params = []) {
    const s = text.replace(/\s+/g, ' ').trim(); sql.push(s);
    if (db.before) db.before(s, params);
    const hides = s.includes('is_test = 0');
    const seen = b => Boolean(b) && !(hides && b.is_test === 1);
    const unpaidOnly = / AND paid_at IS NULL\b/.test(s);
    if (s.startsWith('CREATE TABLE') || s.startsWith('SELECT COLUMN_NAME') || s.startsWith('ALTER TABLE')) return [[]];
    // index รูปซ้ำมีอยู่แล้ว (ไม่ให้เทสต์ไปเปิด connection จริงของ pool เพื่อสร้าง index)
    if (s.startsWith('SELECT INDEX_NAME')) return [[{ name: 'idx_payable_image_sha' }]];
    if (s.startsWith('INSERT INTO receiving_payable_agent_log')) return [{}];
    if (s.startsWith('INSERT INTO receiving_payable_bill_events')) {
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
      bills.set(id, { id, supplier_key, supplier_name, period, status: 'draft', doc_date, total: null, doc_ref: null, note: null, ocr_status: 'none', ocr_attempts: 0,
        created_by_name: params[5], source: 'app', line_message_id: null, is_test: s.includes(', is_test)') ? 1 : 0, lines_json: null, warnings_json: null,
        status_before_void: null, voided_at: null, voided_by_name: null, paid_at: null, paid_method: null, paid_note: null, paid_by_name: null, paid_marked_at: null });
      return [{ insertId: id }];
    }
    if (s.startsWith('SELECT is_test FROM receiving_payable_bills WHERE id = ?')) return [[bills.get(params[0])].filter(Boolean).map(b => ({ is_test: b.is_test }))];
    if (s.includes('FROM receiving_payable_bills b WHERE b.id = ?')) { const b = bills.get(Number(params[0])); return [b ? [asRow(b)] : []]; }
    if (s.includes('FROM receiving_payable_bills b WHERE b.ocr_claim = ?')) return [[...bills.values()].filter(b => b.ocr_claim === params[0]).map(asRow)];
    if (s.startsWith('SELECT id, page_no FROM receiving_payable_bill_images')) return [images.filter(i => i.bill_id === params[0])];
    if (s.startsWith('SELECT page_no, mime_type')) return [images.filter(i => i.bill_id === params[0])];
    if (s.startsWith('SELECT COUNT(*) AS pages')) return [[{ pages: images.filter(i => i.bill_id === params[0]).length }]];
    if (s.startsWith('DELETE FROM receiving_payable_bill_images')) return [{}];
    if (s.startsWith('INSERT INTO receiving_payable_bill_images')) { images.push({ id: images.length + 1, bill_id: params[0], page_no: params[1], mime_type: params[2] }); return [{}]; }
    if (s.startsWith("UPDATE receiving_payable_bills SET ocr_status = 'queued', read_keep_date")) {
      Object.assign(bills.get(params[2]), { ocr_status: 'queued', read_keep_date: params[0], read_auto_save: params[1], ocr_claim: null, ocr_attempts: 0 }); return [{}];
    }
    if (s.startsWith("UPDATE receiving_payable_bills SET ocr_status = 'reading', ocr_claim = ?")) {
      const next = [...bills.values()].filter(b => b.status !== 'void' && b.ocr_status === 'queued' && seen(b)).sort((a, b) => a.id - b.id)[0];
      if (!next) return [{ affectedRows: 0 }];
      Object.assign(next, { ocr_status: 'reading', ocr_claim: params[0], ocr_attempts: next.ocr_attempts + 1 }); return [{ affectedRows: 1 }];
    }
    if (s.startsWith("UPDATE receiving_payable_bills SET ocr_status = 'pending'")) { bills.get(params[0]).ocr_status = 'pending'; return [{}]; }
    if (s.startsWith("UPDATE receiving_payable_bills SET lines_json = ?, ocr_status = 'done'")) { Object.assign(bills.get(params[2]), { lines_json: params[0], ocr_status: 'done', ocr_claim: null }); return [{ affectedRows: 1 }]; }
    if (s.startsWith('UPDATE receiving_payable_bills SET supplier_key = ?, supplier_name = ?')) {
      const b = bills.get(params[2]);
      if (unpaidOnly && b.paid_at) return [{ affectedRows: 0 }];
      Object.assign(b, { supplier_key: params[0], supplier_name: params[1] }); return [{ affectedRows: 1 }];
    }
    if (s.startsWith('UPDATE receiving_payable_bills SET doc_ref = ?, doc_date = ?, period = ?, subtotal')) {
      const b = bills.get(params.at(-1));
      if (unpaidOnly && b.paid_at) return [{ affectedRows: 0 }];
      Object.assign(b, { doc_ref: params[0], doc_date: params[1], period: params[2], total: params[6], total_source: params[7], lines_json: params[10],
        warnings_json: params[11], ocr_status: 'done', status: params[13], ocr_claim: null }); return [{ affectedRows: 1 }];
    }
    if (s.startsWith('UPDATE receiving_payable_bills SET doc_ref = ?, doc_date = ?, period = ?, total = ?')) {
      const b = bills.get(params.at(-1));
      if (unpaidOnly && b.paid_at) return [{ affectedRows: 0 }];
      Object.assign(b, { doc_ref: params[0], doc_date: params[1], period: params[2], total: params[3], total_source: params[4], note: params[5], status: params[6], warnings_json: params[7] });
      return [{ affectedRows: 1 }];
    }
    if (s.startsWith('UPDATE receiving_payable_bills SET paid_at = ?, paid_method = ?, paid_note = ?, paid_by_name = ?, paid_marked_at = NOW()')) {
      assert.match(s, /WHERE id = \? AND status = 'saved'$/);
      const b = bills.get(params[4]);
      if (!b || b.status !== 'saved') return [{ affectedRows: 0 }];
      Object.assign(b, { paid_at: params[0], paid_method: params[1], paid_note: params[2], paid_by_name: params[3], paid_marked_at: tick() }); return [{ affectedRows: 1 }];
    }
    if (s.startsWith('UPDATE receiving_payable_bills SET paid_at = NULL, paid_method = NULL, paid_note = NULL, paid_by_name = NULL, paid_marked_at = NULL')) {
      assert.match(s, /WHERE id = \? AND paid_at IS NOT NULL$/);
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
      if (s.includes('paid_at = NULL')) Object.assign(b, { paid_at: null, paid_method: null, paid_note: null, paid_by_name: null, paid_marked_at: null });
      return [{ affectedRows: 1 }];
    }
    if (s.startsWith('SELECT id, doc_ref,') || s.startsWith('SELECT DISTINCT b.id, b.status')) return [[]];
    if (s.includes('FROM receiving_documents')) return [[]];
    if (s.startsWith('SELECT supplier_key, supplier_name, status, total, paid_at IS NOT NULL AS paid')) {
      const inRange = s.includes('BETWEEN') ? b => b.doc_date >= params[0] && b.doc_date <= params[1] : b => b.period === params[0];
      return [[...bills.values()].filter(b => b.status !== 'void' && inRange(b) && seen(b))
        .map(b => ({ supplier_key: b.supplier_key, supplier_name: b.supplier_name, status: b.status, total: b.total, paid: b.paid_at ? 1 : 0 }))];
    }
    if (s.includes("FROM receiving_payable_bills b WHERE b.status <> 'void'")) {
      const range = s.includes('b.doc_date BETWEEN') ? params : null;
      return [[...bills.values()].filter(b => b.status !== 'void' && seen(b) && (!range || (b.doc_date >= range[0] && b.doc_date <= range[1]))).sort((a, b) => b.id - a.id).map(asRow)];
    }
    throw new Error(`fake db: unexpected SQL ${s.slice(0, 120)}`);
  } };
  return db;
}
const human = { userId: null, name: 'บัญชี (PIN)', rateKey: 'pin:t' };
const staff = { userId: 41, name: 'แอดมินบัญชี', rateKey: 'user:41' };
const claude = { userId: null, name: model.AGENT_NAME, agent: true, sid: 's1', rateKey: 'agent:s1' };
const create = (db, actor = human, date = '2026-12-10') => model.createBill(db, { actor, body: { supplier_key: 'sm:32', doc_date: date }, now: NOW });
const update = (db, bill, body, actor = human) => model.updateBill(db, { id: String(bill.id), actor, body, now: NOW });
const savedBill = async (db, { ref = 'INV-1', total = 500, actor = human, date = '2026-12-10' } = {}) => { const bill = await create(db, actor, date); return update(db, bill, { doc_ref: ref, total, status: 'saved' }, actor); };
const pay = (db, bill, body = { paid_at: '2026-12-14', method: 'transfer' }, actor = human) => model.payBill(db, { id: String(bill.id), actor, body, now: NOW });
const unpay = (db, bill, actor = human) => model.unpayBill(db, { id: String(bill.id), actor });
const eventsOf = (db, id) => db.events.filter(e => e.bill_id === id).map(e => ({ ...e, changes: e.changes_json ? JSON.parse(e.changes_json) : null }));
const code = (name, status = 409) => error => error.code === name && error.statusCode === status;
function app() { const server = express(); server.use('/api/payables', payablesRoutes); return server; }
const call = (server, url, { method = 'GET', token, auth, body } = {}) => expressRequest(server, url, { method, body: body === undefined ? undefined : JSON.stringify(body),
  headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(token ? { 'x-payables-token': token } : {}), ...(auth ? { authorization: auth } : {}) } });
const pinSession = () => signScopedToken({ scope: 'payables', sid: 'pin-sid' }, '1h');
async function agentSession(server) {
  const res = await call(server, '/api/payables/agent/session', { method: 'POST', auth: `Bearer ${AGENT_TOKEN}` });
  assert.equal(res.status, 200);
  return (await res.json()).data.token;
}

test('pay rules: date real, not in the future (Bangkok), at most 400 days back; one of four methods; note trimmed and at most 255; nothing else accepted', () => {
  assert.deepEqual(PAY_METHODS, ['transfer', 'cash', 'cheque', 'other']);
  assert.deepEqual(payFromBody({ paid_at: TODAY, method: 'cash', note: '  โอนผ่าน   KBank \n ' }, { today: TODAY }), { paid_at: TODAY, method: 'cash', note: 'โอนผ่าน KBank' });
  assert.deepEqual(payFromBody({ paid_at: '2025-11-10', method: 'other' }, { today: TODAY }), { paid_at: '2025-11-10', method: 'other', note: null }, 'exactly 400 days back');
  assert.equal(payFromBody({ paid_at: TODAY, method: 'cheque', note: '   ' }, { today: TODAY }).note, null);
  assert.equal(payFromBody({ paid_at: TODAY, method: 'transfer', note: 'ก'.repeat(255) }, { today: TODAY }).note.length, 255);
  for (const [bad, why] of [[{ paid_at: '2026-12-16', method: 'cash' }, /ไม่เกินวันนี้/], [{ paid_at: '2025-11-09', method: 'cash' }, /ย้อนได้ไม่เกิน 400/],
    [{ paid_at: '2026-02-30', method: 'cash' }, /วันที่จ่ายไม่ถูกต้อง/], [{ paid_at: '15/12/2569', method: 'cash' }, /วันที่จ่ายไม่ถูกต้อง/], [{ method: 'cash' }, /วันที่จ่ายไม่ถูกต้อง/],
    [{ paid_at: TODAY, method: 'card' }, /เลือกวิธีจ่าย/], [{ paid_at: TODAY }, /เลือกวิธีจ่าย/], [{ paid_at: TODAY, method: 'cash', note: 'x'.repeat(256) }, /ไม่เกิน 255/],
    [{ paid_at: TODAY, method: 'cash', note: 5 }, /หมายเหตุการจ่าย/], [{ paid_at: TODAY, method: 'cash', amount: 10 }, /ไม่รองรับ/], [null, /รูปแบบ/], [[], /รูปแบบ/]]) {
    assert.throws(() => payFromBody(bad, { today: TODAY }), error => error.code === 'VALIDATION_FAILED' && why.test(error.message), JSON.stringify(bad));
  }
  assert.throws(() => payFromBody({ paid_at: TODAY, method: 'cash' }, {}), /ไม่เกินวันนี้/, 'no today = refuse rather than guess');
});

test('pay: only saved, non-deleted bills; the bill answer carries paid fields only once paid (other answers unchanged); history says date and method', async () => {
  const db = fakeDb();
  const draft = await create(db);
  await assert.rejects(pay(db, draft), error => code('NOT_SAVED')(error) && /บันทึกบิลก่อน/.test(error.message));
  const bill = await savedBill(db);
  for (const key of ['paid_at', 'paid_method', 'paid_note', 'paid_by_name', 'paid_marked_at']) assert.ok(!(key in bill), `unpaid answers have no ${key}`);
  await assert.rejects(pay(db, bill, { paid_at: '2026-12-16', method: 'cash' }), error => error.code === 'VALIDATION_FAILED' && error.statusCode === 422);
  const paid = await pay(db, bill, { paid_at: '2026-12-14', method: 'transfer', note: ' งวดแรก ' }, staff);
  assert.equal(paid.paid_at, '2026-12-14'); assert.equal(typeof paid.paid_at, 'string', 'a YYYY-MM-DD string from SQL, never a JS Date');
  assert.deepEqual([paid.paid_method, paid.paid_note, paid.paid_by_name], ['transfer', 'งวดแรก', 'แอดมินบัญชี']);
  assert.ok(paid.paid_marked_at instanceof Date);
  assert.equal(paid.status, 'saved'); assert.equal(paid.total, 500, 'nothing else changes');
  assert.match(db.sql.find(s => s.startsWith('SELECT b.*')), /DATE_FORMAT\(b\.paid_at, '%Y-%m-%d'\) AS paid_at_iso/);
  const event = eventsOf(db, bill.id).at(-1);
  assert.deepEqual([event.action, event.actor_kind, event.actor_name, event.changes], ['pay', 'user', 'แอดมินบัญชี', { paid_at: '2026-12-14', method: 'transfer', note: 'งวดแรก' }]);
  // ลบแล้ว: ทำเครื่องหมายไม่ได้
  const gone = await savedBill(db, { ref: 'G-1' });
  await model.voidBill(db, { id: String(gone.id), actor: human });
  await assert.rejects(pay(db, gone), error => error.code === 'NOT_DRAFT' && /ถูกลบแล้ว/.test(error.message));
  // ย้ายเป็นร่างระหว่างนั้น (เขียนจริงเช็ค status = 'saved' อีกครั้ง)
  const racing = await savedBill(db, { ref: 'R-1' });
  db.before = (s, params) => { if (s.startsWith('UPDATE receiving_payable_bills SET paid_at = ?')) { db.bills.get(params[4]).status = 'draft'; db.before = null; } };
  await assert.rejects(pay(db, racing), code('NOT_SAVED'));
  assert.equal(db.bills.get(racing.id).paid_at, null);
});

test('paid lock: total, shop, bill date and un-save are refused with "cancel the paid mark first"; bill number and note stay editable; same values resent are fine', async () => {
  const db = fakeDb();
  const bill = await savedBill(db, { ref: 'INV-9', total: 1200 });
  await pay(db, bill);
  const before = JSON.stringify(db.bills.get(bill.id));
  for (const [body, field] of [[{ total: 1250 }, 'ยอดรวม'], [{ total: null }, 'ยอดรวม'], [{ supplier_key: 'sm:7' }, 'ร้าน'], [{ doc_date: '2026-12-09' }, 'วันที่บนบิล'],
    [{ status: 'draft' }, 'สถานะ'], [{ total: 1, doc_date: '2026-12-01', note: 'x' }, 'ยอดรวม']]) {
    await assert.rejects(update(db, bill, body), error => code('PAID_LOCKED')(error) && error.message.includes(field) && /ยกเลิกจ่ายก่อน/.test(error.message), JSON.stringify(body));
  }
  assert.equal(JSON.stringify(db.bills.get(bill.id)), before, 'nothing written, not even the note sent with a locked field');
  // ฟอร์มแบบคอม/มือถือส่งทุกช่องทุกครั้ง: ค่าเดิม + แก้เลขที่/หมายเหตุ ผ่าน
  const edited = await update(db, bill, { doc_ref: 'INV-10', doc_date: '2026-12-10', total: '1200.00', status: 'saved', note: 'ตรวจแล้ว', supplier_key: 'sm:32' });
  assert.deepEqual([edited.doc_ref, edited.note, edited.total, edited.paid_at], ['INV-10', 'ตรวจแล้ว', 1200, '2026-12-14']);
  assert.deepEqual(eventsOf(db, bill.id).at(-1).changes, { doc_ref: ['INV-9', 'INV-10'], note: [null, 'ตรวจแล้ว'] });
  // ลบไม่ได้
  await assert.rejects(model.voidBill(db, { id: String(bill.id), actor: human }), error => code('PAID_LOCKED')(error) && /ลบไม่ได้ ยกเลิกจ่ายก่อน/.test(error.message));
  assert.equal(db.bills.get(bill.id).status, 'saved');
  // ยกเลิกจ่ายแล้วแก้/ลบได้ตามปกติ
  await unpay(db, bill);
  assert.equal((await update(db, bill, { total: 1250 })).total, 1250);
  assert.deepEqual(await model.voidBill(db, { id: String(bill.id), actor: human }), { id: bill.id, status: 'void' });
  assert.deepEqual(paidLockedFields({ total: '10.00', supplier_key: 'sm:1', doc_date: '2026-12-01', status: 'saved' }, { total: 10, supplier_key: 'sm:1', doc_date: '2026-12-01', status: 'saved', note: 'x' }), []);
  assert.deepEqual(paidLockedFields({ total: 10 }, { total: 10.01 }), ['ยอดรวม']);
});

test('paid lock is checked where it is written: someone marking paid at the same moment wins over an edit/delete that was already on its way', async () => {
  const db = fakeDb();
  const bill = await savedBill(db, { total: 300 });
  const markPaid = () => Object.assign(db.bills.get(bill.id), { paid_at: '2026-12-15', paid_method: 'cash' });
  db.before = s => { if (s.startsWith('UPDATE receiving_payable_bills SET doc_ref = ?, doc_date = ?, period = ?, total = ?')) { markPaid(); db.before = null; } };
  await assert.rejects(update(db, bill, { total: 999 }), code('PAID_LOCKED'));
  assert.equal(db.bills.get(bill.id).total, 300);
  assert.match(db.sql.filter(s => s.startsWith('UPDATE receiving_payable_bills SET doc_ref = ?')).at(-1), /WHERE id = \? AND paid_at IS NULL$/);
  Object.assign(db.bills.get(bill.id), { paid_at: null, paid_method: null });
  db.before = s => { if (s.startsWith('UPDATE receiving_payable_bills SET supplier_key = ?')) { markPaid(); db.before = null; } };
  await assert.rejects(update(db, bill, { supplier_key: 'sm:7' }), code('PAID_LOCKED'));
  assert.equal(db.bills.get(bill.id).supplier_key, 'sm:32');
  Object.assign(db.bills.get(bill.id), { paid_at: null, paid_method: null });
  db.before = s => { if (s.startsWith("UPDATE receiving_payable_bills SET status = 'void'")) { markPaid(); db.before = null; } };
  await assert.rejects(model.voidBill(db, { id: String(bill.id), actor: human }), code('PAID_LOCKED'));
  assert.equal(db.bills.get(bill.id).status, 'saved');
  // แก้เฉพาะหมายเหตุ: ไม่มีเงื่อนไขจ่าย (ไม่ติดล็อกเลย)
  await update(db, bill, { note: 'ok' });
  assert.match(db.sql.filter(s => s.startsWith('UPDATE receiving_payable_bills SET doc_ref = ?')).at(-1), /WHERE id = \?$/);
});

test('re-pay edits the details and records what changed; identical details write nothing; cancelling clears the mark and is refused when not paid', async () => {
  const db = fakeDb();
  const bill = await savedBill(db);
  await pay(db, bill, { paid_at: '2026-12-14', method: 'transfer' });
  const count = db.events.length;
  const same = await pay(db, bill, { paid_at: '2026-12-14', method: 'transfer', note: '' }, staff);
  assert.equal(db.events.length, count, 'nothing changed = no history line');
  assert.equal(same.paid_by_name, 'บัญชี (PIN)', 'who marked it stays');
  const edited = await pay(db, bill, { paid_at: '2026-12-15', method: 'cash', note: 'เงินสดหน้าร้าน' }, staff);
  assert.deepEqual([edited.paid_at, edited.paid_method, edited.paid_note, edited.paid_by_name], ['2026-12-15', 'cash', 'เงินสดหน้าร้าน', 'แอดมินบัญชี']);
  assert.deepEqual(eventsOf(db, bill.id).at(-1).changes, { paid_at: '2026-12-15', method: 'cash',
    changed: { paid_at: ['2026-12-14', '2026-12-15'], method: ['transfer', 'cash'], note: [null, 'เงินสดหน้าร้าน'] } });
  const cleared = await unpay(db, bill);
  assert.ok(!('paid_at' in cleared) && !('paid_method' in cleared), 'back to the unpaid answer');
  assert.deepEqual(eventsOf(db, bill.id).at(-1).changes, { paid_at: '2026-12-15', method: 'cash', note: 'เงินสดหน้าร้าน' }, 'the cleared pay note is kept in the history (16 ธ.ค. 2569)');
  assert.equal(eventsOf(db, bill.id).at(-1).action, 'unpay');
  await assert.rejects(unpay(db, bill), error => code('NOT_PAID')(error) && /ยังไม่ได้ทำเครื่องหมายจ่าย/.test(error.message));
  const items = (await model.billHistory(db, { id: String(bill.id), actor: human })).items;
  assert.deepEqual(items.slice(0, 3).map(item => item.action), ['unpay', 'pay', 'pay']);
});

test('summary: paid and unpaid amounts of saved bills, overall and per shop, for both forms; existing fields unchanged; test bills only for Claude', async () => {
  assert.deepEqual(summarize([
    { supplier_key: 'sm:6', supplier_name: 'ไทยน้ำทิพย์', status: 'saved', total: '4170.00', paid: 1 },
    { supplier_key: 'sm:6', supplier_name: 'ไทยน้ำทิพย์', status: 'saved', total: 830.5, paid: 0 },
    { supplier_key: 'sm:32', supplier_name: 'พิสมัย', status: 'saved', total: 2280 },
    { supplier_key: 'sm:32', supplier_name: 'พิสมัย', status: 'draft', total: 999, paid: 0 },
    { supplier_key: 'sm:8', supplier_name: 'แพปลา', status: 'void', total: 5000, paid: 1 },
  ]), { shops: [
    { supplier_key: 'sm:6', supplier_name: 'ไทยน้ำทิพย์', bill_count: 2, draft_count: 0, total: 5000.5, paid_total: 4170, unpaid_total: 830.5, paid_count: 1, unpaid_count: 1 },
    { supplier_key: 'sm:32', supplier_name: 'พิสมัย', bill_count: 1, draft_count: 1, total: 2280, paid_total: 0, unpaid_total: 2280, paid_count: 0, unpaid_count: 1 },
  ], total: 7280.5, bill_count: 3, draft_count: 1, paid_total: 4170, unpaid_total: 3110.5, paid_count: 1, unpaid_count: 2 });

  const db = fakeDb();
  const a = await savedBill(db, { ref: 'A', total: 1000 });
  await savedBill(db, { ref: 'B', total: 250.25 });
  await create(db); // ร่าง ไม่นับ
  await pay(db, a);
  const t = await savedBill(db, { ref: 'T', total: 9999, actor: claude });
  await pay(db, t, undefined, claude);
  for (const query of [{ period: '2026-12' }, { from: '2026-12-01', to: '2026-12-15' }]) {
    const people = await model.summary(db, { query, now: NOW, actor: human });
    assert.deepEqual([people.total, people.bill_count, people.draft_count], [1250.25, 2, 1], 'existing numbers as before');
    assert.deepEqual([people.paid_total, people.unpaid_total, people.paid_count, people.unpaid_count], [1000, 250.25, 1, 1], JSON.stringify(query));
    assert.deepEqual(people.shops.map(shop => [shop.supplier_key, shop.total, shop.paid_total, shop.unpaid_total]), [['sm:32', 1250.25, 1000, 250.25]]);
    assert.match(db.sql.at(-1), /^SELECT supplier_key, supplier_name, status, total, paid_at IS NOT NULL AS paid, drop_place, drop_section, drop_split_json FROM receiving_payable_bills WHERE .* AND status <> 'void' AND is_test = 0$/);
    const forClaude = await model.summary(db, { query, now: NOW, actor: claude });
    assert.equal(forClaude.paid_total, 1000 + 9999, 'Claude sees its paid test bill');
    assert.doesNotMatch(db.sql.at(-1), /is_test/);
  }
  const keys = Object.keys(await model.summary(db, { query: { period: '2026-12' }, now: NOW, actor: human }));
  assert.deepEqual(keys.slice(0, 5), ['period', 'shops', 'total', 'bill_count', 'draft_count'], 'old fields first and unchanged; new ones appended');
});

test('Claude marks paid its test bills freely, but a real bill needs a reason (route guard and model); people never see a test bill or its pay history', async () => {
  process.env.PAYABLES_AGENT_TOKEN = AGENT_TOKEN;
  const db = fakeDb(); pool.query = db.query.bind(db);
  const server = app();
  const real = await savedBill(db);
  const token = await agentSession(server);
  for (const [method, body] of [['POST', { paid_at: TODAY, method: 'cash' }], ['DELETE', undefined]]) {
    const res = await call(server, `/api/payables/bills/${real.id}/pay`, { method, token, body });
    assert.equal(res.status, 400, method); assert.equal((await res.json()).code, 'AGENT_REASON_REQUIRED');
  }
  assert.equal(db.bills.get(real.id).paid_at, null);
  await assert.rejects(pay(db, real, undefined, claude), code('AGENT_REASON_REQUIRED', 400));
  await pay(db, real);
  await assert.rejects(unpay(db, real, claude), code('AGENT_REASON_REQUIRED', 400));
  const t = await savedBill(db, { ref: 'T-1', total: 42, actor: claude });
  const paid = await call(server, `/api/payables/bills/${t.id}/pay`, { method: 'POST', token, body: { paid_at: TODAY, method: 'other', note: 'ทดสอบ' } });
  assert.equal(paid.status, 200);
  const data = (await paid.json()).data;
  assert.deepEqual([data.paid_at, data.paid_by_name, data.is_test], [TODAY, 'Claude (ทดสอบ)', true]);
  const pin = pinSession();
  assert.equal((await call(server, `/api/payables/bills/${t.id}/pay`, { method: 'POST', token: pin, body: { paid_at: TODAY, method: 'cash' } })).status, 404);
  assert.equal((await call(server, `/api/payables/bills/${t.id}/pay`, { method: 'DELETE', token: pin })).status, 404);
  assert.equal((await call(server, `/api/payables/bills/${t.id}/history`, { token: pin })).status, 404);
  assert.equal((await call(server, `/api/payables/bills/${t.id}/pay`, { method: 'DELETE', token })).status, 200);
  assert.equal(db.bills.get(t.id).paid_at, null);
});

test('routes: PIN users mark paid / cancel; refusals keep their own codes (PAID_LOCKED, NOT_SAVED, NOT_PAID) and validation is 422', async () => {
  const db = fakeDb(); pool.query = db.query.bind(db);
  const server = app();
  const pin = pinSession();
  const bill = await savedBill(db);
  const draft = await create(db);
  const post = (id, body) => call(server, `/api/payables/bills/${id}/pay`, { method: 'POST', token: pin, body });
  assert.equal((await call(server, `/api/payables/bills/${bill.id}/pay`, { method: 'POST', body: { paid_at: TODAY, method: 'cash' } })).status, 401, 'needs the PIN');
  const bad = await post(bill.id, { paid_at: '2027-01-01', method: 'cash' });
  assert.equal(bad.status, 422); assert.equal((await bad.json()).code, 'VALIDATION_FAILED');
  const notSaved = await post(draft.id, { paid_at: TODAY, method: 'cash' });
  assert.equal(notSaved.status, 409); assert.equal((await notSaved.json()).code, 'NOT_SAVED');
  const ok = await post(bill.id, { paid_at: TODAY, method: 'cash' });
  assert.equal(ok.status, 200); assert.equal((await ok.json()).data.paid_method, 'cash');
  const locked = await call(server, `/api/payables/bills/${bill.id}`, { method: 'PUT', token: pin, body: { total: 1 } });
  assert.equal(locked.status, 409); assert.equal((await locked.json()).code, 'PAID_LOCKED');
  const noDelete = await call(server, `/api/payables/bills/${bill.id}`, { method: 'DELETE', token: pin });
  assert.equal(noDelete.status, 409); assert.equal((await noDelete.json()).code, 'PAID_LOCKED');
  assert.equal((await call(server, `/api/payables/bills/${bill.id}/pay`, { method: 'DELETE', token: pin })).status, 200);
  const again = await call(server, `/api/payables/bills/${bill.id}/pay`, { method: 'DELETE', token: pin });
  assert.equal(again.status, 409); assert.equal((await again.json()).code, 'NOT_PAID');
  assert.equal((await call(server, `/api/payables/bills/${bill.id}/pay`, { method: 'POST', token: pin })).status, 422, 'no body = no date');
});

test('AI re-read of a paid bill never changes its total, shop or date (only the line items), also when the mark lands while the AI is reading', async () => {
  const db = fakeDb();
  const bill = await savedBill(db, { ref: 'P-1', total: 700 });
  await model.uploadPage(db, { id: String(bill.id), actor: human, body: { page_no: 1, image_data_url: JPEG } });
  await pay(db, bill);
  // ให้ AI อ่านใหม่ (ตัวอ่าน iMac) บนบิลที่จ่ายแล้ว
  await model.readBill(db, { id: String(bill.id), actor: human, now: NOW, options: { keep_date: false, auto_save: true } });
  let task = (await model.runnerClaim(db, { now: NOW })).task;
  const result = await model.runnerResult(db, { id: String(bill.id), body: { claim: task.claim,
    analysis: { doc_kind: 'bill', doc_ref: 'OTHER', doc_date: '2026-12-01', total: 99999, supplier_name: 'ไทยน้ำทิพย์', lines: [{ bill_text: 'ปลา', amount: 99999 }] } }, now: NOW });
  assert.deepEqual([result.total, result.doc_date, result.supplier_key, result.doc_ref, result.status, result.paid_at], [700, '2026-12-10', 'sm:32', 'P-1', 'saved', '2026-12-14']);
  assert.equal(result.lines.length, 1, 'line items are kept');
  assert.deepEqual(eventsOf(db, bill.id).at(-1).changes.lines_only, true);
  // แบบ API ก็เหมือนกัน
  const api = await model.readBill(db, { id: String(bill.id), actor: { ...human, rateKey: 'pin:paid-api' }, now: NOW, reader: 'api', read: async () => ({ doc_ref: 'X', doc_date: '2026-12-02', total: 1, doc_kind: 'bill', lines: [] }) });
  assert.deepEqual([api.total, api.doc_date], [700, '2026-12-10']);

  // ร่างที่ AI กำลังอ่าน → คนบันทึก+ทำเครื่องหมายจ่ายก่อนผลมา (ตัวอ่านจับแถวไว้เป็นร่าง) → ผลมาทีหลังไม่ทับ
  const draft = await create(db);
  await model.uploadPage(db, { id: String(draft.id), actor: human, body: { page_no: 1, image_data_url: JPEG } });
  await model.readBill(db, { id: String(draft.id), actor: human, now: NOW, options: { auto_save: true } });
  task = (await model.runnerClaim(db, { now: NOW })).task;
  db.before = s => {
    if (!s.startsWith('UPDATE receiving_payable_bills SET doc_ref = ?, doc_date = ?, period = ?, subtotal')) return;
    Object.assign(db.bills.get(draft.id), { status: 'saved', total: 88, paid_at: '2026-12-15', paid_method: 'cash' }); db.before = null;
  };
  const late = await model.runnerResult(db, { id: String(draft.id), body: { claim: task.claim, analysis: { doc_kind: 'bill', doc_ref: 'L', doc_date: '2026-12-03', total: 5000, lines: [] } }, now: NOW });
  assert.deepEqual([late.total, late.doc_date, late.paid_at], [88, '2026-12-10', '2026-12-15']);
  assert.match(db.sql.filter(s => s.startsWith('UPDATE receiving_payable_bills SET doc_ref = ?, doc_date = ?, period = ?, subtotal')).at(-1), /WHERE id = \? AND paid_at IS NULL$/);
});

test('deleted bills are never paid: restoring a legacy "paid + deleted" row as a draft clears the mark; restored as saved it keeps it', async () => {
  const db = fakeDb();
  const toDraft = await savedBill(db, { ref: 'D-1' });
  Object.assign(db.bills.get(toDraft.id), { status: 'void', status_before_void: 'draft', paid_at: '2026-12-01', paid_method: 'cash' }); // แก้ด้วยมือ/ข้อมูลเก่า
  const back = await model.restoreBill(db, { id: String(toDraft.id), actor: human });
  assert.equal(back.status, 'draft'); assert.ok(!('paid_at' in back));
  assert.equal(db.bills.get(toDraft.id).paid_at, null);
  assert.deepEqual(eventsOf(db, toDraft.id).at(-1).changes, { status: 'draft', paid_cleared: '2026-12-01' });
  const keep = await savedBill(db, { ref: 'D-2' });
  Object.assign(db.bills.get(keep.id), { status: 'void', status_before_void: 'saved', paid_at: '2026-12-01', paid_method: 'cash' });
  const kept = await model.restoreBill(db, { id: String(keep.id), actor: human });
  assert.deepEqual([kept.status, kept.paid_at], ['saved', '2026-12-01']);
  // ยกเลิกจ่ายบนแถวที่ลบ (ทางแก้ข้อมูลแปลก) ทำได้
  const odd = await savedBill(db, { ref: 'D-3' });
  Object.assign(db.bills.get(odd.id), { status: 'void', paid_at: '2026-12-01', paid_method: 'cash' });
  assert.ok(!('paid_at' in await unpay(db, odd)));
});
