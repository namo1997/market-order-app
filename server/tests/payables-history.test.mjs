import './helpers/console-to-stderr.mjs'; // first: code under test logs to stdout, see helper
import test, { after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { expressRequest } from './helpers/express-request.mjs';
import * as model from '../src/models/payables.model.js';
import payablesRoutes, { resetPinAttemptsForTests } from '../src/routes/payables.routes.js';
import { signScopedToken } from '../src/utils/jwt.js';
import pool from '../src/config/database.js';

// เจ้าของ 15 ธ.ค. 2569: บิลที่ลบดูและกู้คืนได้ + ประวัติของแต่ละบิล (ใครทำอะไรเมื่อไร)
// ทุกอย่างใหม่ใช้กติกาบิลทดสอบเดิม: คนทั่วไปไม่เห็นบิลทดสอบ / Claude เขียนบิลจริงได้เมื่อมีเหตุผลเท่านั้น (16 ธ.ค. 2569)
const realQuery = pool.query;
after(async () => { pool.query = realQuery; await pool.end().catch(() => {}); });
const AGENT_TOKEN = 'h'.repeat(20) + 'K'.repeat(20);
const savedAgent = process.env.PAYABLES_AGENT_TOKEN;
afterEach(() => {
  pool.query = realQuery; model.resetPayablesTablesForTests(); resetPinAttemptsForTests();
  if (savedAgent === undefined) delete process.env.PAYABLES_AGENT_TOKEN; else process.env.PAYABLES_AGENT_TOKEN = savedAgent;
});
const NOW = new Date('2026-12-15T05:00:00Z');
const JPEG = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]).toString('base64')}`;
const SHOPS = { 32: 'พิสมัยปลาสด', 7: 'ไทยน้ำทิพย์' };

// ฐานข้อมูลจำลอง: ทำตาม "is_test = 0" ในคำสั่งจริง และเก็บประวัติ/ข้อมูลการลบ
function fakeDb() {
  const bills = new Map(); const images = []; const events = []; const sql = []; let nextId = 1; let clock = Date.UTC(2026, 11, 15, 1, 0);
  const tick = () => new Date(clock += 60000);
  const asRow = b => ({ ...b, doc_date_iso: b.doc_date });
  const db = { bills, images, events, sql, failEvents: false, async query(text, params = []) {
    const s = text.replace(/\s+/g, ' ').trim(); sql.push(s);
    const hides = s.includes('is_test = 0');
    const seen = b => Boolean(b) && !(hides && b.is_test === 1);
    if (s.startsWith('CREATE TABLE') || s.startsWith('SELECT COLUMN_NAME') || s.startsWith('ALTER TABLE')) return [[]];
    // index รูปซ้ำมีอยู่แล้ว (ไม่ให้เทสต์ไปเปิด connection จริงของ pool เพื่อสร้าง index)
    if (s.startsWith('SELECT INDEX_NAME')) return [[{ name: 'idx_payable_image_sha' }]];
    if (s.startsWith('INSERT INTO receiving_payable_agent_log')) return [{}];
    if (s.startsWith('INSERT INTO receiving_payable_bill_events')) {
      if (db.failEvents) throw new Error('events table is gone');
      const [bill_id, actor_name, actor_kind, action, changes_json] = params;
      events.push({ id: events.length + 1, bill_id, actor_name, actor_kind, action, changes_json, created_at: tick() }); return [{ insertId: events.length }];
    }
    if (s.startsWith('SELECT e.id, e.created_at, e.actor_name, e.actor_kind, e.action, e.changes_json FROM receiving_payable_bill_events e JOIN receiving_payable_bills b')) {
      return [events.filter(e => e.bill_id === params[0] && seen(bills.get(e.bill_id))).sort((a, b) => b.id - a.id)];
    }
    if (s.startsWith('SELECT name FROM supplier_masters')) return [SHOPS[params[0]] ? [{ name: SHOPS[params[0]] }] : []];
    if (s.startsWith('SELECT id FROM receiving_payable_bills WHERE line_message_id = ?')) return [[...bills.values()].filter(b => b.line_message_id === params[0])];
    if (s.startsWith('INSERT INTO receiving_payable_bills (supplier_key')) {
      const id = nextId++;
      const line = s.includes('line_message_id)');
      const [supplier_key, supplier_name, period, doc_date] = params;
      bills.set(id, { id, supplier_key, supplier_name, period, status: 'draft', doc_date, total: null, doc_ref: null, note: null, ocr_status: 'none', ocr_attempts: 0,
        created_by_name: line ? params[4] : params[5], source: line ? 'line' : 'app', line_message_id: line ? params[5] : null,
        is_test: s.includes(', is_test)') ? 1 : 0, lines_json: null, warnings_json: null, status_before_void: null, voided_at: null, voided_by_name: null });
      return [{ insertId: id }];
    }
    if (s.startsWith('SELECT is_test FROM receiving_payable_bills WHERE id = ?')) return [[bills.get(params[0])].filter(Boolean).map(b => ({ is_test: b.is_test }))];
    if (s.includes('FROM receiving_payable_bills b WHERE b.id = ?')) { const b = bills.get(Number(params[0])); return [b ? [asRow(b)] : []]; }
    if (s.includes('FROM receiving_payable_bills b WHERE b.ocr_claim = ?')) return [[...bills.values()].filter(b => b.ocr_claim === params[0]).map(asRow)];
    if (s.startsWith('SELECT id, page_no FROM receiving_payable_bill_images')) return [images.filter(i => i.bill_id === params[0])];
    if (s.startsWith('SELECT page_no, mime_type')) return [images.filter(i => i.bill_id === params[0])];
    if (s.startsWith('SELECT COUNT(*) AS pages')) return [[{ pages: images.filter(i => i.bill_id === params[0]).length }]];
    if (s.startsWith('DELETE FROM receiving_payable_bill_images')) return [{}];
    if (s.startsWith('INSERT INTO receiving_payable_bill_images')) { images.push({ id: images.length + 1, bill_id: params[0], page_no: params[1], mime_type: params[2], sha256: params[4] }); return [{}]; }
    if (s.startsWith("UPDATE receiving_payable_bills SET ocr_status = 'queued', read_keep_date")) {
      Object.assign(bills.get(params[2]), { ocr_status: 'queued', read_keep_date: params[0], read_auto_save: params[1], ocr_claim: null, ocr_attempts: 0 }); return [{}];
    }
    if (s.startsWith("UPDATE receiving_payable_bills SET ocr_status = 'reading', ocr_claim = ?")) {
      const next = [...bills.values()].filter(b => b.status !== 'void' && b.ocr_status === 'queued' && seen(b)).sort((a, b) => a.id - b.id)[0];
      if (!next) return [{ affectedRows: 0 }];
      Object.assign(next, { ocr_status: 'reading', ocr_claim: params[0], ocr_attempts: next.ocr_attempts + 1 }); return [{ affectedRows: 1 }];
    }
    if (s.startsWith("UPDATE receiving_payable_bills SET ocr_status = 'pending'")) { bills.get(params[0]).ocr_status = 'pending'; return [{}]; }
    if (s.startsWith("UPDATE receiving_payable_bills SET ocr_status = 'failed'")) { bills.get(params[0]).ocr_status = 'failed'; return [{}]; }
    if (s.startsWith('UPDATE receiving_payable_bills SET ocr_status = ?, ocr_claim = NULL, ocr_error = ?')) { Object.assign(bills.get(params[2]), { ocr_status: params[0], ocr_claim: null, ocr_error: params[1] }); return [{}]; }
    if (s.startsWith('UPDATE receiving_payable_bills SET supplier_key = ?, supplier_name = ?')) { Object.assign(bills.get(params[2]), { supplier_key: params[0], supplier_name: params[1] }); return [{}]; }
    if (s.startsWith('UPDATE receiving_payable_bills SET doc_ref = ?, doc_date = ?, period = ?, subtotal')) {
      Object.assign(bills.get(params.at(-1)), { doc_ref: params[0], doc_date: params[1], period: params[2], total: params[6], total_source: params[7], lines_json: params[10],
        warnings_json: params[11], ocr_status: 'done', status: params[13], ocr_claim: null }); return [{}];
    }
    if (s.startsWith('UPDATE receiving_payable_bills SET doc_ref = ?, doc_date = ?, period = ?, total = ?')) {
      Object.assign(bills.get(params.at(-1)), { doc_ref: params[0], doc_date: params[1], period: params[2], total: params[3], total_source: params[4], note: params[5], status: params[6], warnings_json: params[7] }); return [{}];
    }
    if (s.startsWith("UPDATE receiving_payable_bills SET status = 'void', status_before_void = ?, voided_at = NOW(), voided_by_name = ? WHERE id = ? AND status <> 'void'")) {
      const b = bills.get(params[2]);
      if (!b || b.status === 'void') return [{ affectedRows: 0 }];
      Object.assign(b, { status: 'void', status_before_void: params[0], voided_at: tick(), voided_by_name: params[1] }); return [{ affectedRows: 1 }];
    }
    if (s.startsWith('UPDATE receiving_payable_bills SET status = ?, warnings_json = ?, status_before_void = NULL, voided_at = NULL, voided_by_name = NULL')) {
      assert.match(s, /WHERE id = \? AND status = 'void'$/);
      const b = bills.get(params[2]);
      if (!b || b.status !== 'void') return [{ affectedRows: 0 }];
      Object.assign(b, { status: params[0], warnings_json: params[1], status_before_void: null, voided_at: null, voided_by_name: null });
      if (s.includes("ocr_status = 'queued'")) Object.assign(b, { ocr_status: 'queued', ocr_claim: null, ocr_attempts: 0, ocr_error: null });
      else if (s.includes("ocr_status = 'none'")) Object.assign(b, { ocr_status: 'none', ocr_claim: null });
      return [{ affectedRows: 1 }];
    }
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
    if (s.startsWith('SELECT supplier_key, supplier_name, shop_name_read FROM')) return [[]];
    if (s.startsWith('SELECT supplier_key, name, code, inactive FROM')) return [[]];
    if (s.includes("FROM receiving_payable_bills b WHERE b.status = 'void'")) {
      const late = b => (b.voided_at ? b.voided_at.getTime() : null);
      return [[...bills.values()].filter(b => b.status === 'void' && seen(b))
        .sort((a, b) => (late(a) === null) - (late(b) === null) || (late(b) ?? 0) - (late(a) ?? 0) || b.id - a.id).map(asRow)];
    }
    if (s.includes("FROM receiving_payable_bills b WHERE b.status <> 'void'")) {
      const range = s.includes('b.doc_date BETWEEN') ? params : null;
      return [[...bills.values()].filter(b => b.status !== 'void' && seen(b) && (!range || (b.doc_date >= range[0] && b.doc_date <= range[1]))).sort((a, b) => b.id - a.id).map(asRow)];
    }
    throw new Error(`fake db: unexpected SQL ${s.slice(0, 100)}`);
  } };
  return db;
}
const human = { userId: null, name: 'บัญชี (PIN)', rateKey: 'pin:t' };
const staff = { userId: 41, name: 'แอดมินบัญชี', rateKey: 'user:41' };
const claude = { userId: null, name: model.AGENT_NAME, agent: true, sid: 's1', rateKey: 'agent:s1' };
const create = (db, actor = human, extra = {}) => model.createBill(db, { actor, body: { supplier_key: 'sm:32', doc_date: '2026-12-10', ...extra }, now: NOW });
const update = (db, bill, body, actor = human) => model.updateBill(db, { id: String(bill.id), actor, body, now: NOW });
const savedBill = async (db, ref = 'INV-1', total = 500, actor = human) => { const bill = await create(db, actor); return update(db, bill, { doc_ref: ref, total, status: 'saved' }, actor); };
const photo = (db, bill) => model.uploadPage(db, { id: String(bill.id), actor: human, body: { page_no: 1, image_data_url: JPEG } });
const eventsOf = (db, id) => db.events.filter(e => e.bill_id === id).map(e => ({ ...e, changes: e.changes_json ? JSON.parse(e.changes_json) : null }));
function app() { const server = express(); server.use('/api/payables', payablesRoutes); return server; }
const call = (server, url, { method = 'GET', token, auth } = {}) => expressRequest(server, url, { method, headers: { ...(token ? { 'x-payables-token': token } : {}), ...(auth ? { authorization: auth } : {}) } });
const pinSession = () => signScopedToken({ scope: 'payables', sid: 'pin-sid' }, '1h');
async function agentSession(server) {
  const res = await call(server, '/api/payables/agent/session', { method: 'POST', auth: `Bearer ${AGENT_TOKEN}` });
  assert.equal(res.status, 200);
  return (await res.json()).data.token;
}

test('payables delete: records when, who and the status before; deleting again changes nothing; only deleted bills carry the fields', async () => {
  const db = fakeDb();
  const bill = await savedBill(db);
  assert.ok(!('voided_at' in bill) && !('voided_by_name' in bill), 'answers for live bills are unchanged');
  assert.deepEqual(await model.voidBill(db, { id: String(bill.id), actor: human }), { id: bill.id, status: 'void' });
  const row = db.bills.get(bill.id);
  assert.equal(row.status, 'void'); assert.equal(row.status_before_void, 'saved'); assert.equal(row.voided_by_name, 'บัญชี (PIN)'); assert.ok(row.voided_at instanceof Date);
  const first = row.voided_at;
  assert.deepEqual(await model.voidBill(db, { id: String(bill.id), actor: staff }), { id: bill.id, status: 'void' }, 'deleting twice is harmless');
  assert.equal(row.voided_by_name, 'บัญชี (PIN)'); assert.equal(row.voided_at, first); assert.equal(row.status_before_void, 'saved');
  assert.equal(eventsOf(db, bill.id).filter(e => e.action === 'void').length, 1, 'one delete event');
  const shown = await model.getBill(db, { id: String(bill.id), actor: human });
  assert.equal(shown.voided_by_name, 'บัญชี (PIN)'); assert.equal(shown.voided_at, first);
  const source = String(model.voidBill);
  assert.match(source, /status = 'void', status_before_void = \?, voided_at = NOW\(\), voided_by_name = \? WHERE id = \? AND status <> 'void'/);
});

test('payables deleted list: newest deletion first, old deletions without a time last, test bills only for Claude; mode is checked', async () => {
  const db = fakeDb();
  const a = await savedBill(db, 'A-1'); const b = await create(db); const legacy = await create(db); const live = await create(db);
  const testBill = await model.createBill(db, { actor: claude, body: { supplier_key: 'sm:32', doc_date: '2026-12-10' }, now: NOW });
  // บิลที่ลบก่อนมีคอลัมน์ใหม่: void แต่ไม่มีเวลา/ผู้ลบ
  Object.assign(db.bills.get(legacy.id), { status: 'void' });
  await model.voidBill(db, { id: String(a.id), actor: human });
  await model.voidBill(db, { id: String(b.id), actor: staff });
  await model.voidBill(db, { id: String(testBill.id), actor: claude });
  const list = (await model.listBills(db, { query: { deleted: '1' }, actor: human })).items;
  assert.deepEqual(list.map(item => item.id), [b.id, a.id, legacy.id], 'latest deletion first, legacy rows after the dated ones');
  assert.deepEqual(list.map(item => item.voided_by_name), ['แอดมินบัญชี', 'บัญชี (PIN)', null]);
  assert.ok(list.every(item => item.status === 'void' && !('is_test' in item)));
  assert.match(db.sql.at(-1), /WHERE b\.status = 'void' AND b\.is_test = 0 ORDER BY b\.voided_at IS NULL, b\.voided_at DESC, b\.id DESC LIMIT 500$/);
  const forClaude = (await model.listBills(db, { query: { deleted: '1' }, actor: claude })).items;
  assert.deepEqual(forClaude.map(item => [item.id, item.is_test]), [[testBill.id, true], [b.id, false], [a.id, false], [legacy.id, false]]);
  assert.doesNotMatch(db.sql.at(-1), /is_test/);
  assert.equal(model.DELETED_LIMIT, 500);
  for (const query of [{ deleted: '0' }, { deleted: 'yes' }, { deleted: ['1', '1'] }]) await assert.rejects(model.listBills(db, { query, actor: human }), /รายการไม่ถูกต้อง/, JSON.stringify(query));
  for (const extra of [{ recent: '1' }, { from: '2026-12-01', to: '2026-12-15' }, { date: '2026-12-10' }, { period: '2026-12' }, { supplier_key: 'sm:32' }]) {
    await assert.rejects(model.listBills(db, { query: { deleted: '1', ...extra }, actor: human }), /ใช้ร่วมกับตัวกรองอื่นไม่ได้/, JSON.stringify(extra));
  }
  // รายการปกติไม่มีบิลที่ลบ
  assert.deepEqual((await model.listBills(db, { query: { from: '2026-12-01', to: '2026-12-15' }, actor: human })).items.map(item => item.id), [live.id]);
});

test('payables review fix: every list mode hides test bills with a plain "AND b.is_test = 0" (no derived table); Claude gets no filter', async () => {
  const db = fakeDb();
  for (const query of [{ recent: '1' }, { date: '2026-12-10' }, { period: '2026-12' }, { from: '2026-12-01', to: '2026-12-15' }, { period: '2026-12', supplier_key: 'sm:32' }]) {
    await model.listBills(db, { query, actor: human });
    assert.match(db.sql.at(-1), /FROM receiving_payable_bills b WHERE b\.status <> 'void' AND b\.is_test = 0( AND | ORDER BY)/, JSON.stringify(query));
    assert.doesNotMatch(db.sql.at(-1), /FROM \(SELECT/);
    await model.listBills(db, { query, actor: claude });
    assert.doesNotMatch(db.sql.at(-1), /is_test/);
  }
});

test('payables restore: back to the status before deletion; "saved" that can no longer be saved comes back as a draft; warnings recomputed', async () => {
  const db = fakeDb();
  const saved = await savedBill(db, 'INV-1', 500);
  await model.voidBill(db, { id: String(saved.id), actor: human });
  // ระหว่างที่ใบแรกถูกลบ มีอีกใบเลขที่เดียวกัน → กู้คืนแล้วต้องเตือนว่าซ้ำ
  const twin = await savedBill(db, 'INV-1', 500);
  assert.ok(!twin.warnings.some(w => w.code === 'DUPLICATE'), 'a deleted bill is not a duplicate');
  const back = await model.restoreBill(db, { id: String(saved.id), actor: human });
  assert.equal(back.status, 'saved'); assert.ok(back.warnings.some(w => w.code === 'DUPLICATE'), 'the same warning updateBill would give');
  assert.ok(!('voided_at' in back));
  const row = db.bills.get(saved.id);
  assert.deepEqual([row.status_before_void, row.voided_at, row.voided_by_name], [null, null, null], 'void columns are cleared');
  await assert.rejects(model.restoreBill(db, { id: String(saved.id), actor: human }), error => error.code === 'NOT_DRAFT' && error.statusCode === 409 && /ไม่ได้ถูกลบ/.test(error.message));

  const draft = await create(db);
  await model.voidBill(db, { id: String(draft.id), actor: human });
  assert.equal((await model.restoreBill(db, { id: String(draft.id), actor: human })).status, 'draft');

  // บันทึกแล้วแต่ยอดหาย (ข้อมูลเก่า/แก้ด้วยมือ) / ไม่มีวันที่ / ร้านยังไม่รู้ → กลับเป็นร่าง
  for (const broken of [{ total: null }, { doc_date: null }, { supplier_key: 'none', supplier_name: 'ยังไม่รู้ร้าน' }]) {
    const bill = await savedBill(db, `X-${Object.keys(broken)[0]}`, 90);
    await model.voidBill(db, { id: String(bill.id), actor: human });
    Object.assign(db.bills.get(bill.id), broken);
    const again = await model.restoreBill(db, { id: String(bill.id), actor: human });
    assert.equal(again.status, 'draft', JSON.stringify(broken));
    const event = eventsOf(db, bill.id).at(-1);
    assert.deepEqual([event.action, event.changes.status, event.changes.wanted], ['restore', 'draft', 'saved'], 'history says why it is a draft');
  }
  // ลบก่อนมีคอลัมน์ใหม่ (ไม่รู้สถานะก่อนลบ) → ร่าง แม้บิลจะครบ
  const legacy = await savedBill(db, 'L-1', 10);
  Object.assign(db.bills.get(legacy.id), { status: 'void' });
  assert.equal((await model.restoreBill(db, { id: String(legacy.id), actor: human })).status, 'draft');
  await assert.rejects(model.restoreBill(db, { id: '999', actor: human }), error => error.code === 'NOT_FOUND');
  await assert.rejects(model.restoreBill(db, { id: 'abc', actor: human }), error => error.code === 'NOT_FOUND');
});

test('payables restore and the AI reader: a bill deleted while waiting or being read goes back in the queue (never stuck); without an iMac reader it can be re-read by hand', async () => {
  const db = fakeDb();
  const queued = await create(db); await photo(db, queued);
  await model.readBill(db, { id: String(queued.id), actor: human, now: NOW, options: { keep_date: true, auto_save: true } });
  await model.voidBill(db, { id: String(queued.id), actor: human });
  assert.deepEqual(await model.runnerClaim(db, { now: NOW }), { task: null }, 'the reader skips deleted bills');
  const back = await model.restoreBill(db, { id: String(queued.id), actor: human });
  assert.equal(back.ocr_status, 'queued');
  const { task } = await model.runnerClaim(db, { now: NOW });
  assert.equal(task.bill_id, queued.id, 'the reader picks it up again');
  const done = await model.runnerResult(db, { id: String(queued.id), body: { claim: task.claim, analysis: { doc_kind: 'bill', doc_ref: 'Q-1', doc_date: '2026-12-10', total: 70, lines: [] } }, now: NOW });
  assert.equal(done.status, 'saved', 'the original "save when clean" request still applies');

  // ลบระหว่างตัวอ่านกำลังอ่าน: กู้คืน → เข้าคิวใหม่ ผลของการจองเก่าถูกปฏิเสธ
  const reading = await create(db); await photo(db, reading);
  await model.readBill(db, { id: String(reading.id), actor: human, now: NOW });
  const old = (await model.runnerClaim(db, { now: NOW })).task;
  await model.voidBill(db, { id: String(reading.id), actor: human });
  assert.equal((await model.restoreBill(db, { id: String(reading.id), actor: human })).ocr_status, 'queued');
  await assert.rejects(model.runnerResult(db, { id: String(reading.id), body: { claim: old.claim, analysis: { total: 1 } }, now: NOW }), error => error.code === 'CLAIM_EXPIRED');
  assert.equal(eventsOf(db, reading.id).at(-1).changes.read, 'queued');

  // ตัวอ่านแบบ API (ไม่มีคิว iMac): กลับเป็น 'none' = ปุ่ม "ให้ AI อ่านใหม่" ขึ้น
  const viaApi = await create(db); await photo(db, viaApi);
  await model.readBill(db, { id: String(viaApi.id), actor: human, now: NOW });
  await model.voidBill(db, { id: String(viaApi.id), actor: human });
  const manual = await model.restoreBill(db, { id: String(viaApi.id), actor: human, reader: 'api' });
  assert.equal(manual.ocr_status, 'none');
  // อ่านเสร็จแล้วก่อนลบ: สถานะอ่านไม่เปลี่ยน
  await model.voidBill(db, { id: String(queued.id), actor: human });
  assert.equal((await model.restoreBill(db, { id: String(queued.id), actor: human })).ocr_status, 'done');
});

test('payables history: one event per action with who and what changed; nothing when nothing changed; newest first', async () => {
  const db = fakeDb();
  const bill = await create(db, human);
  await photo(db, bill);
  await model.readBill(db, { id: String(bill.id), actor: human, now: NOW, options: { keep_date: true, auto_save: true } });
  let task = (await model.runnerClaim(db, { now: NOW })).task;
  await model.runnerFail(db, { id: String(bill.id), body: { claim: task.claim, error: 'claude exit 1' } });
  task = (await model.runnerClaim(db, { now: NOW })).task;
  await model.runnerResult(db, { id: String(bill.id), body: { claim: task.claim, analysis: { doc_kind: 'bill', doc_ref: 'R-9', doc_date: '2026-12-10', total: 1200, lines: [{ bill_text: 'ปลา', amount: 1200 }] } }, now: NOW });
  const count = db.events.length;
  await update(db, bill, { note: '' }); // หมายเหตุว่าง → ว่าง
  await update(db, bill, { total: 1200 });
  assert.equal(db.events.length, count, 'no event when nothing really changed');
  await update(db, bill, { total: 1250, note: 'ของขาด 2 ลัง', supplier_key: 'sm:7' }, staff);
  await update(db, bill, { status: 'draft' });
  await model.voidBill(db, { id: String(bill.id), actor: human });
  await model.restoreBill(db, { id: String(bill.id), actor: human });
  const items = (await model.billHistory(db, { id: String(bill.id), actor: human })).items;
  assert.deepEqual(items.map(item => item.action), ['restore', 'void', 'update', 'update', 'ai_result', 'read_failed', 'read_request', 'page', 'create']);
  assert.deepEqual(items.map(item => item.actor_kind), ['pin', 'pin', 'pin', 'user', 'ai', 'ai', 'pin', 'pin', 'pin']);
  const by = action => items.find(item => item.action === action);
  assert.deepEqual(by('create').changes, { source: 'app', shop: 'พิสมัยปลาสด', doc_date: '2026-12-10' });
  assert.deepEqual(by('page').changes, { page_no: 1 });
  assert.deepEqual(by('read_request').changes, { reader: 'imac', keep_date: true, auto_save: true });
  assert.deepEqual(by('read_failed').changes, { error: 'claude exit 1', gave_up: false });
  assert.deepEqual(by('ai_result').changes.set, { doc_ref: 'R-9', doc_date: '2026-12-10', total: 1200 }, 'the date and fields the AI filled in');
  assert.equal(by('ai_result').changes.auto_saved, true);
  assert.ok(!JSON.stringify(by('ai_result').changes).includes('ปลา'), 'no line items in history');
  const staffEdit = items[3];
  assert.equal(staffEdit.actor_name, 'แอดมินบัญชี');
  assert.deepEqual(staffEdit.changes, { total: [1200, 1250], note: [null, 'ของขาด 2 ลัง'], shop: ['พิสมัยปลาสด', 'ไทยน้ำทิพย์'] }, 'only fields that changed');
  assert.deepEqual(items[2].changes, { status: ['saved', 'draft'] });
  assert.deepEqual(by('void').changes, { status: 'draft' });
  assert.deepEqual(by('restore').changes, { status: 'draft' });
  assert.equal(by('restore').actor_name, 'บัญชี (PIN)', 'everyone on the shared PIN is the same actor');
  assert.ok(items[0].created_at instanceof Date);
  assert.match(db.sql.at(-1), /JOIN receiving_payable_bills b ON b\.id = e\.bill_id WHERE e\.bill_id = \? AND b\.is_test = 0 ORDER BY e\.id DESC LIMIT 200$/);
  assert.deepEqual(model.fieldChanges({ total: 10, doc_ref: '' }, { total: '10.00', doc_ref: null }), {}, 'same money and empty vs null are not changes');
});

test('payables history: LINE bills, API reads and a failed history write never break the action', async () => {
  const db = fakeDb();
  const line = await model.createLineBill(db, { sender: { display_name: 'แอน' }, messageId: '5551', image: { mime: 'image/jpeg', buffer: Buffer.from('jpeg') }, now: NOW });
  assert.deepEqual(eventsOf(db, line.id).map(e => [e.action, e.actor_kind, e.actor_name, e.changes]), [['create', 'line', 'LINE · แอน', { source: 'line', queued: true }]]);
  const api = await create(db); await photo(db, api);
  await assert.rejects(model.readBill(db, { id: String(api.id), actor: { ...human, rateKey: 'pin:hist-api' }, now: NOW, reader: 'api', read: async () => { throw new Error('OpenAI down'); } }));
  assert.deepEqual(eventsOf(db, api.id).slice(-2).map(e => [e.action, e.changes]), [['read_request', { reader: 'api', keep_date: false, auto_save: false }], ['read_failed', { error: 'OpenAI down', gave_up: true }]]);
  const warned = []; const warn = console.warn; console.warn = (...args) => warned.push(args.join(' '));
  try {
    db.failEvents = true;
    const bill = await create(db);
    const saved = await update(db, bill, { total: 10, status: 'saved' });
    assert.equal(saved.status, 'saved');
    await model.voidBill(db, { id: String(bill.id), actor: human });
    assert.equal((await model.restoreBill(db, { id: String(bill.id), actor: human })).status, 'saved', 'the user action finished');
  } finally { console.warn = warn; }
  assert.ok(warned.length >= 4 && warned.every(text => text.includes('บันทึกประวัติบิลไม่สำเร็จ')));
});

test('payables history and restore follow test-bill visibility: people never see a test bill, its history or its deletion', async () => {
  const db = fakeDb();
  const t = await model.createBill(db, { actor: claude, body: { supplier_key: 'sm:32', doc_date: '2026-12-10' }, now: NOW });
  await update(db, t, { total: 5 }, claude);
  assert.deepEqual(eventsOf(db, t.id).map(e => [e.action, e.actor_kind, e.actor_name]), [['create', 'agent', 'Claude (ทดสอบ)'], ['update', 'agent', 'Claude (ทดสอบ)']]);
  await assert.rejects(model.billHistory(db, { id: String(t.id), actor: human }), error => error.code === 'NOT_FOUND');
  assert.equal((await model.billHistory(db, { id: String(t.id), actor: claude })).items.length, 2);
  await model.voidBill(db, { id: String(t.id), actor: claude });
  await assert.rejects(model.restoreBill(db, { id: String(t.id), actor: human }), error => error.code === 'NOT_FOUND');
  assert.equal((await model.billHistory(db, { id: String(t.id), actor: claude })).items[0].action, 'void', 'history works for deleted bills');
  const real = await savedBill(db);
  await model.voidBill(db, { id: String(real.id), actor: human });
  assert.equal((await model.billHistory(db, { id: String(real.id), actor: human })).items[0].action, 'void');
  for (const action of [() => model.restoreBill(db, { id: String(real.id), actor: claude }), () => model.voidBill(db, { id: String(real.id), actor: claude })]) {
    await assert.rejects(action(), error => error.code === 'AGENT_REASON_REQUIRED' && error.statusCode === 400);
  }
  assert.equal(db.bills.get(real.id).status, 'void');
  const restored = await model.restoreBill(db, { id: String(t.id), actor: claude });
  assert.equal(restored.status, 'draft'); assert.equal(restored.is_test, true);
});

test('payables routes: restore and history work for PIN users; Claude restores its own test bills, a real bill needs a reason', async () => {
  process.env.PAYABLES_AGENT_TOKEN = AGENT_TOKEN;
  const db = fakeDb(); pool.query = db.query.bind(db);
  const server = app();
  const real = await savedBill(db);
  const live = await create(db);
  await model.voidBill(db, { id: String(real.id), actor: human });
  const pin = pinSession();
  const deleted = await call(server, '/api/payables/bills?deleted=1', { token: pin });
  assert.equal(deleted.status, 200); assert.deepEqual((await deleted.json()).data.items.map(item => item.id), [real.id]);
  assert.equal((await call(server, '/api/payables/bills?deleted=1&recent=1', { token: pin })).status, 422);
  const token = await agentSession(server);
  const refused = await call(server, `/api/payables/bills/${real.id}/restore`, { method: 'POST', token });
  assert.equal(refused.status, 400); assert.equal((await refused.json()).code, 'AGENT_REASON_REQUIRED');
  assert.equal(db.bills.get(real.id).status, 'void', 'the guard stops it before the model');
  assert.equal((await call(server, `/api/payables/bills/${real.id}/history`, { token })).status, 200, 'Claude may read history of real bills');
  const restored = await call(server, `/api/payables/bills/${real.id}/restore`, { method: 'POST', token: pin });
  assert.equal(restored.status, 200); assert.equal((await restored.json()).data.status, 'saved');
  const notDeleted = await call(server, `/api/payables/bills/${live.id}/restore`, { method: 'POST', token: pin });
  assert.equal(notDeleted.status, 409); assert.equal((await notDeleted.json()).code, 'NOT_DRAFT');
  const history = await call(server, `/api/payables/bills/${real.id}/history`, { token: pin });
  assert.equal(history.status, 200);
  assert.deepEqual((await history.json()).data.items.map(item => item.action).slice(0, 2), ['restore', 'void']);
  // บิลทดสอบของ Claude: กู้คืนเองได้ คนทั่วไปได้ 404
  const t = await model.createBill(db, { actor: claude, body: { supplier_key: 'sm:32', doc_date: '2026-12-10' }, now: NOW });
  await model.voidBill(db, { id: String(t.id), actor: claude });
  assert.equal((await call(server, `/api/payables/bills/${t.id}/history`, { token: pin })).status, 404);
  assert.equal((await call(server, `/api/payables/bills/${t.id}/restore`, { method: 'POST', token: pin })).status, 404);
  assert.equal((await call(server, `/api/payables/bills/${t.id}/restore`, { method: 'POST', token })).status, 200);
  assert.equal(db.bills.get(t.id).status, 'draft');
});

test('payables schema: the delete columns are added once to an existing table, and the history table has its (bill_id, id) index', async () => {
  const seen = [];
  const existing = ['read_keep_date', 'read_auto_save', 'ocr_claim', 'ocr_claimed_at', 'ocr_queued_at', 'ocr_attempts', 'ocr_error', 'source', 'line_message_id', 'is_test'];
  const db = { async query(text) { const s = text.replace(/\s+/g, ' ').trim(); seen.push(s); return [s.startsWith('SELECT COLUMN_NAME') ? existing.map(name => ({ name })) : []]; } };
  model.resetPayablesTablesForTests();
  await model.ensurePayablesTables(db);
  // ตารางบันทึกของ Claude มีคอลัมน์เพิ่มของตัวเอง (16 ธ.ค. 2569) ตรวจใน payables-agent-real.test.mjs
  assert.deepEqual(seen.filter(s => s.startsWith('ALTER TABLE receiving_payable_bills')), [
    'ALTER TABLE receiving_payable_bills ADD COLUMN voided_at DATETIME NULL',
    'ALTER TABLE receiving_payable_bills ADD COLUMN voided_by_name VARCHAR(255) NULL',
    'ALTER TABLE receiving_payable_bills ADD COLUMN status_before_void VARCHAR(16) NULL',
    // จ่ายแล้ว/ยังไม่จ่าย (stage ถัดไป 15 ธ.ค. 2569) ต่อท้ายรายการเดียวกัน
    'ALTER TABLE receiving_payable_bills ADD COLUMN paid_at DATE NULL',
    'ALTER TABLE receiving_payable_bills ADD COLUMN paid_method VARCHAR(20) NULL',
    'ALTER TABLE receiving_payable_bills ADD COLUMN paid_note VARCHAR(255) NULL',
    'ALTER TABLE receiving_payable_bills ADD COLUMN paid_by_name VARCHAR(255) NULL',
    'ALTER TABLE receiving_payable_bills ADD COLUMN paid_marked_at DATETIME NULL',
    // ที่ลงของ (16 ธ.ค. 2569) ต่อท้ายรายการเดียวกัน
    'ALTER TABLE receiving_payable_bills ADD COLUMN drop_place VARCHAR(10) NULL',
    'ALTER TABLE receiving_payable_bills ADD COLUMN drop_section VARCHAR(12) NULL',
    // แบ่งหลายที่ (16 ธ.ค. 2569 Stage I) ต่อท้ายรายการเดียวกัน
    'ALTER TABLE receiving_payable_bills ADD COLUMN drop_split_json LONGTEXT NULL',
  ], 'only additive, nullable columns');
  const events = seen.find(s => s.startsWith('CREATE TABLE IF NOT EXISTS receiving_payable_bill_events'));
  assert.match(events, /KEY idx_payable_event_bill \(bill_id, id\)/);
  assert.match(events, /actor_kind VARCHAR\(10\) NOT NULL, action VARCHAR\(30\) NOT NULL, changes_json TEXT NULL/);
  seen.length = 0;
  await model.ensurePayablesTables(db);
  assert.equal(seen.length, 0, 'once per process');
  model.resetPayablesTablesForTests();
});
