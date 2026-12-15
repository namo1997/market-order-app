import './helpers/console-to-stderr.mjs'; // first: code under test logs to stdout, see helper
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import express from 'express';
import { expressRequest } from './helpers/express-request.mjs';
import { bangkokDate, billDateAfterRead, billDateInRange, billFromRead, editsFromBody, payableWarnings, sameRef, summarize, validDate } from '../src/models/payables-logic.js';
import * as model from '../src/models/payables.model.js';
import payablesRoutes, { payablesPin, pinAttempt, resetPinAttemptsForTests, clientKey } from '../src/routes/payables.routes.js';
import { signScopedToken, generateToken } from '../src/utils/jwt.js';
import { authenticate } from '../src/middleware/auth.js';

// เจ้าของ 11 ธ.ค. 2569: "วางบิลอยากให้ทำคล้ายๆ /receiving แต่สามารถเลือกวันที่ย้อนหลังง่ายๆ"
// เลือกแล้ว: บิลทีละใบ · วันที่ = วันที่บนบิล (AI อ่านแล้วเติมให้) ยอดนับเข้าเดือนของวันที่นั้น · เข้าด้วย PIN บัญชี
const source = path => readFile(new URL(path, import.meta.url), 'utf8');
// routes ใช้ pool จริง (ไม่ถูกเรียกในเทสต์นี้) ปิดไว้ไม่ให้ process ค้างเมื่อเครื่องต่อฐานได้
after(async () => { const { default: pool } = await import('../src/config/database.js'); await pool.end().catch(() => {}); });
const NOW = new Date('2026-12-11T05:00:00Z'); // 11 ธ.ค. 2569 12:00 น. กรุงเทพ
const TODAY = '2026-12-11';

test('payables dates: Bangkok today, real calendar dates only, never in the future, back at most 400 days', () => {
  assert.equal(bangkokDate(new Date('2026-11-30T17:30:00Z')), '2026-12-01', '00:30 on 1 Dec in Bangkok');
  assert.equal(validDate('2028-02-29'), true); assert.equal(validDate('2026-02-29'), false); assert.equal(validDate('11/12/2569'), false);
  assert.equal(billDateInRange('2026-12-11', TODAY), true);
  assert.equal(billDateInRange('2026-12-12', TODAY), false, 'tomorrow');
  assert.equal(billDateInRange('2025-11-06', TODAY), true, '400 days back');
  assert.equal(billDateInRange('2025-11-05', TODAY), false, '401 days back');
});

test('payables dates: the date read from the bill wins when sensible; otherwise the picked date stays and says why', () => {
  assert.deepEqual(billDateAfterRead('2026-12-05', '2026-12-09', TODAY), { date: '2026-12-05', source: 'bill' });
  assert.deepEqual(billDateAfterRead(null, '2026-12-09', TODAY), { date: '2026-12-09', source: 'missing' });
  assert.deepEqual(billDateAfterRead('2027-01-05', '2026-12-09', TODAY), { date: '2026-12-09', source: 'ignored' }, 'a future year misread');
  const codes = source => payableWarnings({ doc_ref: 'A1', total: 10, total_source: 'bill', line_sum: 10, doc_kind: 'bill' }, { dateSource: source }).map(w => w.code);
  assert.deepEqual(codes('missing'), ['NO_DATE']); assert.deepEqual(codes('ignored'), ['DATE_ODD']); assert.deepEqual(codes('bill'), []);
});

test('payables read: keeps bill numbers, falls back to rows for the total, warns on statements, duplicates and received bills', () => {
  const bill = billFromRead({ doc_ref: ' INV-0042 ', doc_date: '2026-12-01', total: 2280, doc_kind: 'bill',
    lines: [{ bill_text: 'ทับทิม', quantity_billed: 19, unit_text: 'กก.', unit_price: 120, amount: 2280 }, { bill_text: '', amount: null }] });
  assert.equal(bill.doc_ref, 'INV-0042'); assert.equal(bill.total, 2280); assert.equal(bill.total_source, 'bill'); assert.equal(bill.lines.length, 1);
  const computed = billFromRead({ lines: [{ bill_text: 'ไข่', quantity_billed: 10, unit_price: 115 }, { bill_text: 'ผัก', amount: 45.5 }] });
  assert.equal(computed.total, 1195.5); assert.equal(computed.total_source, 'lines');
  assert.equal(billFromRead({ doc_date: '2026-02-30' }).doc_date, null);
  const codes = (bill, extra) => payableWarnings(bill, extra).map(w => w.code);
  assert.deepEqual(codes({ doc_ref: null, total: 100, total_source: 'bill', line_sum: 100, doc_kind: 'statement' }), ['NOT_A_BILL', 'NO_REF']);
  assert.deepEqual(codes({ doc_ref: 'A1', total: 107, total_source: 'bill', line_sum: 100, vat: 7, doc_kind: 'bill' }), [], 'rows + VAT = total');
  assert.deepEqual(codes({ doc_ref: 'A1', total: null, total_source: 'none', line_sum: null, doc_kind: 'bill' }), ['NO_TOTAL']);
  assert.deepEqual(codes({ doc_ref: 'A1', total: 100, total_source: 'bill', line_sum: 100, doc_kind: 'bill' }, { duplicates: [{ id: 7, doc_date: '2026-12-01', total: 100 }], received: [{ id: 312 }] }), ['DUPLICATE', 'RECEIVED']);
  assert.equal(sameRef('INV 0042', 'inv-0042'), true); assert.equal(sameRef('', ''), false);
});

test('payables edits: only known fields; the date must be real and in range; money non-negative', () => {
  assert.deepEqual(editsFromBody({ doc_ref: ' 77 ', total: 1000, status: 'saved', doc_date: '2026-12-01' }, { today: TODAY }),
    { doc_ref: '77', total: 1000, status: 'saved', doc_date: '2026-12-01' });
  for (const bad of [{ total: -1 }, { total: 'abc' }, { doc_date: '' }, { doc_date: '2026-12-12' }, { status: 'void' }, { supplier_name: 'ร้านอื่น' }, { supplier_key: 'none' }, { period: '2026-11' }, null, []]) {
    assert.throws(() => editsFromBody(bad, { today: TODAY }), error => error.code === 'VALIDATION_FAILED', JSON.stringify(bad));
  }
  // เลือกร้านให้บิลที่ส่งทาง LINE (14 ธ.ค. 69): รหัสร้านในทะเบียนเท่านั้น ชื่อร้านมาจากทะเบียน ไม่รับจากหน้าเว็บ
  assert.deepEqual(editsFromBody({ supplier_key: 'sm:1' }), { supplier_key: 'sm:1' });
});

test('payables month: saved bills per supplier, drafts apart, void never; highest first', () => {
  const result = summarize([
    { supplier_key: 'sm:6', supplier_name: 'ไทยน้ำทิพย์', status: 'saved', total: '4170.00' },
    { supplier_key: 'sm:6', supplier_name: 'ไทยน้ำทิพย์', status: 'saved', total: 830.5 },
    { supplier_key: 'sm:32', supplier_name: 'พิสมัย', status: 'saved', total: 2280 },
    { supplier_key: 'sm:32', supplier_name: 'พิสมัย', status: 'draft', total: 999 },
    { supplier_key: 'sm:8', supplier_name: 'แพปลา', status: 'void', total: 5000 },
  ]);
  assert.equal(result.total, 7280.5); assert.equal(result.bill_count, 3); assert.equal(result.draft_count, 1);
  assert.deepEqual(result.shops.map(shop => [shop.supplier_key, shop.total, shop.bill_count, shop.draft_count]), [['sm:6', 5000.5, 2, 0], ['sm:32', 2280, 1, 1]]);
});

// ฐานข้อมูลจำลองเฉพาะคำสั่งที่ model ใช้
function fakeDb() {
  const bills = new Map(); const images = []; let nextId = 1; const log = [];
  const row = id => { const b = bills.get(Number(id)); return b ? [{ ...b, doc_date_iso: b.doc_date }] : []; };
  const db = { log, bills, images, async query(sql, params = []) {
    const s = sql.replace(/\s+/g, ' ').trim(); log.push(s);
    if (s.startsWith('CREATE TABLE')) return [[]];
    if (s.startsWith('SELECT INDEX_NAME')) return [[{ name: 'idx_payable_image_sha' }]]; // มี index แล้ว (ไม่เปิด connection จริง)
    if (s.startsWith('SELECT name FROM supplier_masters')) return [[{ name: ' พิสมัยปลาสด ' }]];
    if (s.startsWith('INSERT INTO receiving_payable_bills')) {
      const [supplier_key, supplier_name, period, doc_date, created_by, created_by_name] = params;
      const id = nextId++; bills.set(id, { id, supplier_key, supplier_name, period, status: 'draft', doc_date, total: null, ocr_status: 'none', created_by, created_by_name, lines_json: null, warnings_json: null });
      return [{ insertId: id }];
    }
    if (s.includes('FROM receiving_payable_bills b WHERE b.id = ?')) return [row(params[0])];
    if (s.startsWith('SELECT id, page_no FROM receiving_payable_bill_images')) return [images.filter(i => i.bill_id === params[0])];
    if (s.startsWith('SELECT COUNT(*) AS pages FROM receiving_payable_bill_images')) return [[{ pages: images.filter(i => i.bill_id === params[0]).length }]];
    if (s.startsWith("UPDATE receiving_payable_bills SET ocr_status = 'queued', read_keep_date")) { Object.assign(bills.get(params[2]), { ocr_status: 'queued', read_keep_date: params[0], read_auto_save: params[1], ocr_claim: null, ocr_attempts: 0 }); return [{}]; }
    if (s.startsWith("UPDATE receiving_payable_bills SET ocr_status = 'reading', ocr_claim = ?")) {
      const next = [...bills.values()].filter(b => b.status !== 'void' && b.ocr_status === 'queued').sort((a, b) => a.id - b.id)[0];
      if (!next) return [{ affectedRows: 0 }];
      Object.assign(next, { ocr_status: 'reading', ocr_claim: params[0], ocr_attempts: (next.ocr_attempts || 0) + 1 }); return [{ affectedRows: 1 }];
    }
    if (s.includes('FROM receiving_payable_bills b WHERE b.ocr_claim = ?')) return [[...bills.values()].filter(b => b.ocr_claim === params[0]).map(b => ({ ...b, doc_date_iso: b.doc_date }))];
    if (s.startsWith('UPDATE receiving_payable_bills SET ocr_status = ?, ocr_claim = NULL, ocr_error = ?')) { Object.assign(bills.get(params[2]), { ocr_status: params[0], ocr_claim: null, ocr_error: params[1] }); return [{}]; }
    if (s.startsWith("UPDATE receiving_payable_bills SET ocr_status = 'queued', ocr_claim = NULL, ocr_attempts")) { const b = bills.get(params[0]); Object.assign(b, { ocr_status: 'queued', ocr_claim: null, ocr_attempts: Math.max(0, b.ocr_attempts - 1) }); return [{}]; }
    if (s.startsWith("UPDATE receiving_payable_bills SET lines_json = ?, ocr_status = 'done'")) { Object.assign(bills.get(params[2]), { lines_json: params[0], ocr_status: 'done', ocr_claim: null }); return [{}]; }
    if (s.startsWith('SELECT page_no, mime_type')) return [images.filter(i => i.bill_id === params[0])];
    if (s.startsWith("UPDATE receiving_payable_bills SET ocr_status = 'pending'")) { bills.get(params[0]).ocr_status = 'pending'; return [{}]; }
    if (s.startsWith('UPDATE receiving_payable_bills SET doc_ref = ?, doc_date = ?, period = ?, subtotal')) {
      const b = bills.get(params.at(-1)); Object.assign(b, { doc_ref: params[0], doc_date: params[1], period: params[2], total: params[6], total_source: params[7], warnings_json: params[11], ocr_status: 'done', status: params[13], ocr_claim: null }); return [{}];
    }
    if (s.startsWith('UPDATE receiving_payable_bills SET doc_ref = ?, doc_date = ?, period = ?, total = ?')) {
      const b = bills.get(params.at(-1)); Object.assign(b, { doc_ref: params[0], doc_date: params[1], period: params[2], total: params[3], status: params[6], warnings_json: params[7] }); return [{}];
    }
    if (s.startsWith("UPDATE receiving_payable_bills SET status = 'void'")) { Object.assign(bills.get(params[2]), { status: 'void', status_before_void: params[0], voided_by_name: params[1] }); return [{ affectedRows: 1 }]; }
    if (s.includes('FROM receiving_payable_bills b WHERE')) {
      const date = s.includes('b.doc_date = ?') ? params[0] : null;
      return [[...bills.values()].filter(b => b.status !== 'void' && (date ? b.doc_date === date : b.period === params[0])).map(b => ({ ...b, doc_date_iso: b.doc_date }))];
    }
    if (s.startsWith('SELECT supplier_key, supplier_name, status, total, paid_at IS NOT NULL AS paid FROM receiving_payable_bills')) return [[...bills.values()].filter(b => b.period === params[0] && b.status !== 'void')];
    if (s.startsWith('SELECT id, doc_ref,')) return [[]];
    if (s.includes('FROM receiving_documents')) return [[]];
    return [[]];
  } };
  return db;
}
const actor = { userId: null, name: 'บัญชี (PIN)', rateKey: 'pin:test' };

test('payables model: a new bill starts on the picked date; the AI date moves it to the bill month; edits move it again', async () => {
  const db = fakeDb();
  await assert.rejects(model.createBill(db, { actor, body: { supplier_key: 'sm:32', doc_date: '2026-12-12' }, now: NOW }), /ไม่เกินวันนี้/);
  const created = await model.createBill(db, { actor, body: { supplier_key: 'sm:32', doc_date: '2026-12-09' }, now: NOW });
  assert.equal(created.doc_date, '2026-12-09'); assert.equal(created.period, '2026-12'); assert.equal(created.supplier_name, 'พิสมัยปลาสด'); assert.equal(created.status, 'draft');
  const today = await model.createBill(db, { actor, body: { supplier_key: 'sm:32' }, now: NOW });
  assert.equal(today.doc_date, TODAY, 'no pick = today');

  db.images.push({ id: 1, bill_id: created.id, page_no: 1, mime_type: 'image/jpeg', size_bytes: 10, image_data: Buffer.from('x') });
  let readInput;
  const read = async input => { readInput = input; return { doc_ref: 'INV-9', doc_date: '2026-11-28', total: 1500, doc_kind: 'bill', lines: [{ bill_text: 'ปลา', amount: 1500 }], model: 'fixture' }; };
  const afterRead = await model.readBill(db, { actor, id: String(created.id), read, now: NOW, reader: 'api' });
  assert.equal(readInput.document.delivery_date, TODAY, 'today anchors the Thai short year');
  assert.equal(readInput.marketOrder, false);
  assert.equal(afterRead.doc_date, '2026-11-28'); assert.equal(afterRead.period, '2026-11', 'counts toward the month printed on the bill');
  assert.equal(afterRead.total, 1500); assert.equal(afterRead.ocr_status, 'done');

  await assert.rejects(model.updateBill(db, { id: String(created.id), body: { total: '', status: 'saved' }, now: NOW }), /ใส่วันที่และยอดรวมก่อนบันทึก/);
  const saved = await model.updateBill(db, { id: String(created.id), body: { doc_date: '2026-12-01', total: 1550, status: 'saved' }, now: NOW });
  assert.equal(saved.period, '2026-12'); assert.equal(saved.status, 'saved'); assert.equal(saved.total, 1550);

  const month = await model.summary(db, { query: { period: '2026-12' }, now: NOW });
  assert.equal(month.total, 1550); assert.equal(month.bill_count, 1); assert.equal(month.draft_count, 1);
  assert.deepEqual((await model.listBills(db, { query: { date: '2026-12-01' } })).items.map(b => b.id), [created.id]);
  await assert.rejects(model.listBills(db, { query: { date: '1/12/69' } }), /วันที่ไม่ถูกต้อง/);
  await model.voidBill(db, { id: String(created.id) });
  assert.equal((await model.summary(db, { query: { period: '2026-12' }, now: NOW })).total, 0);
});

test('payables model: an unreadable date keeps the picked date and says so; never touches receipts or stock', async () => {
  const db = fakeDb();
  const created = await model.createBill(db, { actor, body: { supplier_key: 'sm:32', doc_date: '2026-12-02' }, now: NOW });
  db.images.push({ id: 1, bill_id: created.id, page_no: 1, mime_type: 'image/jpeg', size_bytes: 10, image_data: Buffer.from('x') });
  const read = async () => ({ doc_ref: 'X', doc_date: null, total: 90, doc_kind: 'bill', lines: [] });
  const bill = await model.readBill(db, { actor, id: String(created.id), read, now: NOW, reader: 'api' });
  assert.equal(bill.doc_date, '2026-12-02'); assert.ok(bill.warnings.some(w => w.code === 'NO_DATE'));
  assert.ok(!db.log.some(sql => /^(INSERT|UPDATE|DELETE)\b/.test(sql) && /receiving_documents|inventory|stock|orders/.test(sql)));
  const text = await source('../src/models/payables.model.js');
  assert.doesNotMatch(text, /UPDATE receiving_documents|INSERT INTO inventory|stock_movements|order_items/);
});

test('payables PIN: Production needs PAYABLES_PIN; wrong PINs lock after 5 per device and 30 in all', () => {
  assert.equal(payablesPin({ NODE_ENV: 'production' }), '', 'no default PIN in Production');
  assert.equal(payablesPin({ NODE_ENV: 'production', PAYABLES_PIN: '12' }), '', 'too short');
  assert.equal(payablesPin({ NODE_ENV: 'production', PAYABLES_PIN: ' 4821 ' }), '4821');
  assert.equal(payablesPin({}), '1997', 'local/test default');
  resetPinAttemptsForTests();
  for (let i = 0; i < 5; i += 1) assert.equal(pinAttempt('ip:a', false, 1000), 'wrong');
  assert.equal(pinAttempt('ip:a', true, 1000), 'locked', 'even the right PIN waits');
  assert.equal(pinAttempt('ip:a', true, 1000 + 10 * 60 * 1000), 'ok', 'after 10 minutes');
  resetPinAttemptsForTests();
  for (let i = 0; i < 30; i += 1) pinAttempt(`ip:${i}`, false, 1000);
  assert.equal(pinAttempt('ip:new', true, 1000), 'locked');
  resetPinAttemptsForTests();
  assert.equal(clientKey({ headers: { 'x-forwarded-for': '1.1.1.1, 203.0.113.9' }, ip: '10.0.0.1' }), 'ip:203.0.113.9', 'the proxy-appended address');
  assert.equal(clientKey({ headers: {}, ip: '10.0.0.1' }), 'ip:10.0.0.1');
});

test('payables routes: PIN gives a scoped token; no token = 401; a normal staff session = 403; the PIN token is not a market session', async () => {
  resetPinAttemptsForTests();
  const app = express(); app.use('/api/payables', payablesRoutes);
  const post = (url, body, headers = {}) => expressRequest(app, url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const wrong = await post('/api/payables/pin', { pin: '0000' });
  assert.equal(wrong.status, 401); assert.equal((await wrong.json()).message, 'PIN ไม่ถูกต้อง');
  const ok = await post('/api/payables/pin', { pin: '1997' });
  assert.equal(ok.status, 200);
  const { token } = (await ok.json()).data;
  assert.ok(token);
  assert.equal((await expressRequest(app, '/api/payables/summary')).status, 401);
  const staff = generateToken({ id: 9, role: 'user', name: 'ครัว' });
  assert.equal((await expressRequest(app, '/api/payables/summary', { headers: { authorization: `Bearer ${staff}` } })).status, 403);
  const forged = signScopedToken({ scope: 'general_purchase', sid: 'x' }, '1h');
  assert.equal((await expressRequest(app, '/api/payables/summary', { headers: { 'x-payables-token': forged } })).status, 401, 'another scope is refused');
  // ตัว token ของ PIN ใช้เรียก API อื่นของระบบสั่งของไม่ได้
  const market = express(); market.get('/x', authenticate, (req, res) => res.json({ ok: true }));
  assert.equal((await expressRequest(market, '/x', { headers: { authorization: `Bearer ${token}` } })).status, 401);
  const server = await source('../src/server.js');
  assert.ok(server.indexOf("app.use('/api/payables', payablesRoutes)") < server.indexOf("app.use(express.json({ limit: '2mb' }))"), 'reads its own 6 MB bill photos');
  resetPinAttemptsForTests();
});

// เจ้าของ 11 ธ.ค. 69 "เลือก 1 ซัพถ่ายรูปได้หลายใบ แต่ต้องระบุวันที่": ระบุวันทีละบิล · ใช้วันที่คนระบุ + เตือนเมื่อบิลเขียนวันอื่น
// · บันทึกเองเมื่ออ่านยอดได้และไม่มีเตือน (ไม่พบเลขที่/รับของแล้ว เป็นแค่ข้อมูล)
test('payables batch read: keeps the date the person gave, warns when the bill says another day, saves itself when clean', async () => {
  const db = fakeDb();
  const opts = { keep_date: true, auto_save: true };
  const photo = id => db.images.push({ id, bill_id: id, page_no: 1, mime_type: 'image/jpeg', size_bytes: 10, image_data: Buffer.from('x') });
  const make = async date => { const b = await model.createBill(db, { actor, body: { supplier_key: 'sm:32', doc_date: date }, now: NOW }); photo(b.id); return b; };

  const clean = await make('2026-12-03');
  const a = await model.readBill(db, { actor: { ...actor, rateKey: 'pin:batch0' }, id: String(clean.id), now: NOW, options: opts, reader: 'api', read: async () => ({ doc_ref: null, doc_date: '2026-12-03', total: 410, doc_kind: 'bill', lines: [] }) });
  assert.equal(a.doc_date, '2026-12-03'); assert.equal(a.status, 'saved', 'total read, only "no number" = saved'); assert.deepEqual(a.warnings.map(w => w.code), ['NO_REF']);

  const other = await make('2026-12-04');
  const b = await model.readBill(db, { actor: { ...actor, rateKey: 'pin:batch1' }, id: String(other.id), now: NOW, options: opts, reader: 'api', read: async () => ({ doc_ref: 'K1', doc_date: '2026-11-20', total: 99, doc_kind: 'bill', lines: [] }) });
  assert.equal(b.doc_date, '2026-12-04', 'the given date stays'); assert.equal(b.period, '2026-12'); assert.equal(b.status, 'draft');
  assert.equal(b.warnings[0].code, 'DATE_DIFFERS'); assert.equal(b.warnings[0].message, 'บิลเขียนวันที่ 20 พ.ย. 2569 แต่ระบุ 4 ธ.ค. 2569');
  assert.equal(b.warnings[0].bill_date, '2026-11-20', 'the printed date travels with the warning (one-tap fix on the page)');

  const noTotal = await make('2026-12-05');
  const c = await model.readBill(db, { actor: { ...actor, rateKey: 'pin:batch2' }, id: String(noTotal.id), now: NOW, options: opts, reader: 'api', read: async () => ({ doc_ref: 'K2', doc_date: null, total: null, doc_kind: 'bill', lines: [] }) });
  assert.equal(c.status, 'draft'); assert.equal(c.doc_date, '2026-12-05'); assert.ok(c.warnings.some(w => w.code === 'NO_TOTAL'));
  assert.ok(!c.warnings.some(w => w.code === 'NO_DATE'), 'a given date is never "missing"');

  const single = await make('2026-12-06');
  const d = await model.readBill(db, { actor: { ...actor, rateKey: 'pin:batch3' }, id: String(single.id), now: NOW, reader: 'api', read: async () => ({ doc_ref: 'K3', doc_date: '2026-12-01', total: 50, doc_kind: 'bill', lines: [] }) });
  assert.equal(d.doc_date, '2026-12-01', 'one bill at a time still follows the bill'); assert.equal(d.status, 'draft', 'and is saved by the person');

  const fixed = await model.updateBill(db, { id: String(other.id), body: { status: 'saved' }, now: NOW });
  assert.ok(fixed.warnings.some(w => w.code === 'DATE_DIFFERS'), 'the warning stays until the date is changed');
  const routes = await source('../src/routes/payables.routes.js');
  assert.match(routes, /options: req\.body \|\| \{\}/);
});

// เจ้าของ 11 ธ.ค. 69 "ให้ใช้ของเครื่อง imac แบบรายเดือน": ขออ่าน = เข้าคิว; ตัวอ่านบน iMac จอง → อ่านด้วย Claude รายเดือน → ส่งผล
test('payables iMac reader: a read request queues; the runner claims, returns the result and the bill follows the same rules', async () => {
  assert.equal(model.payablesReader({}), 'imac', 'the iMac subscription is the default');
  assert.equal(model.payablesReader({ PAYABLES_AI_READER: 'api' }), 'api', 'the paid API only when set');
  const db = fakeDb();
  const make = async date => { const b = await model.createBill(db, { actor, body: { supplier_key: 'sm:32', doc_date: date }, now: NOW }); db.images.push({ id: b.id, bill_id: b.id, page_no: 1, mime_type: 'image/jpeg', size_bytes: 10, image_data: Buffer.from('x') }); return b; };
  const batchBill = await make('2026-12-04');
  let called = false;
  const queued = await model.readBill(db, { actor, id: String(batchBill.id), now: NOW, options: { keep_date: true, auto_save: true }, read: async () => { called = true; } });
  assert.equal(queued.ocr_status, 'queued'); assert.equal(called, false, 'no paid API call');

  const { task } = await model.runnerClaim(db, { now: NOW });
  assert.equal(task.bill_id, batchBill.id); assert.match(task.prompt, /delivery_date \(ใช้อ้างอิงปีเท่านั้น\): 2026-12-11/); assert.match(task.prompt, /ร้านตามที่ผู้ใช้เลือก: พิสมัยปลาสด/);
  // ลองบิลจริง 14 ธ.ค. 69: เลขที่บิลที่พิมพ์ชิดขวาคนละบรรทัดกับป้าย "เลขที่:" ต้องอ่านได้
  assert.ok(task.prompt.includes(model.PAYABLE_REF_HINT)); assert.match(model.PAYABLE_REF_HINT, /บรรทัดบน หรือบรรทัดล่างของป้าย/); assert.match(model.PAYABLE_REF_HINT, /ห้ามใช้ เบอร์โทร/);
  assert.equal(task.schema.type, 'object'); assert.deepEqual(task.pages, [{ page_no: 1, path: `/api/payables/runner/bills/${batchBill.id}/pages/1`, file_extension: '.jpg' }]);
  assert.deepEqual(await model.runnerClaim(db, { now: NOW }), { task: null }, 'one claim per bill');
  await assert.rejects(model.runnerResult(db, { id: String(batchBill.id), body: { claim: 'wrong', analysis: {} }, now: NOW }), error => error.code === 'CLAIM_EXPIRED' && error.statusCode === 409);

  const analysis = { doc_kind: 'bill', doc_ref: 'R-77', doc_date: '2026-12-04', total: 500, supplier_name: 'พิสมัย',
    lines: [{ bill_text: 'ปลาทับทิม', quantity_billed: 2, unit_text: 'กก.', unit_price: 250, amount: 500 }] };
  const done = await model.runnerResult(db, { id: String(batchBill.id), body: { claim: task.claim, analysis, model: 'claude' }, now: NOW });
  assert.equal(done.ocr_status, 'done'); assert.equal(done.total, 500); assert.equal(done.doc_date, '2026-12-04'); assert.equal(done.status, 'saved', 'batch auto-save kept from the request');

  const single = await make('2026-12-11');
  await model.readBill(db, { actor, id: String(single.id), now: NOW });
  const second = (await model.runnerClaim(db, { now: NOW })).task;
  const read = await model.runnerResult(db, { id: String(second.bill_id), body: { claim: second.claim, analysis: { ...analysis, doc_date: '2026-12-02' } }, now: NOW });
  assert.equal(read.doc_date, '2026-12-02', 'one bill at a time follows the bill date'); assert.equal(read.status, 'draft', 'and waits for the person');
});

test('payables iMac reader: failures retry 3 times then "อ่านไม่ได้"; an unavailable agent returns the bill without counting', async () => {
  const db = fakeDb();
  const b = await model.createBill(db, { actor, body: { supplier_key: 'sm:32', doc_date: '2026-12-10' }, now: NOW });
  db.images.push({ id: 1, bill_id: b.id, page_no: 1, mime_type: 'image/png', size_bytes: 10, image_data: Buffer.from('x') });
  await model.readBill(db, { actor, id: String(b.id), now: NOW });
  const released = (await model.runnerClaim(db)).task;
  assert.equal(released.pages[0].file_extension, '.png');
  assert.equal((await model.runnerRelease(db, { id: String(b.id), body: { claim: released.claim } })).ocr_status, 'queued');
  assert.equal(db.bills.get(b.id).ocr_attempts, 0, 'quota/login problems do not count');
  for (const expected of ['queued', 'queued', 'failed']) {
    const task = (await model.runnerClaim(db)).task;
    assert.equal((await model.runnerFail(db, { id: String(b.id), body: { claim: task.claim, error: 'claude exit 1' } })).ocr_status, expected);
  }
  assert.equal((await model.getBill(db, { id: String(b.id) })).ocr_error, 'claude exit 1');
  const saved = await model.createBill(db, { actor, body: { supplier_key: 'sm:32', doc_date: '2026-12-10' }, now: NOW });
  db.images.push({ id: 2, bill_id: saved.id, page_no: 1, mime_type: 'image/jpeg', size_bytes: 10, image_data: Buffer.from('x') });
  await model.readBill(db, { actor, id: String(saved.id), now: NOW });
  await model.updateBill(db, { id: String(saved.id), body: { total: 77, status: 'saved' }, now: NOW });
  const late = (await model.runnerClaim(db)).task;
  const kept = await model.runnerResult(db, { id: String(saved.id), body: { claim: late.claim, analysis: { doc_kind: 'bill', total: 999, lines: [] } }, now: NOW });
  assert.equal(kept.total, 77, 'a late result never overwrites what the person saved'); assert.equal(kept.ocr_status, 'done');
});

test('payables iMac reader routes: runner token only (none set = 503); the runner cannot use the accounting API and vice versa', async () => {
  const { runnerToken } = await import('../src/routes/payables.routes.js');
  assert.equal(runnerToken({ PAYABLES_RUNNER_TOKEN: 'short' }), '', 'at least 24 characters');
  const app = express(); app.use('/api/payables', payablesRoutes);
  const saved = process.env.PAYABLES_RUNNER_TOKEN;
  try {
    delete process.env.PAYABLES_RUNNER_TOKEN;
    assert.equal((await expressRequest(app, '/api/payables/runner/status')).status, 503);
    process.env.PAYABLES_RUNNER_TOKEN = 'r'.repeat(32);
    assert.equal((await expressRequest(app, '/api/payables/runner/status', { headers: { authorization: 'Bearer wrong' } })).status, 401);
    assert.equal((await expressRequest(app, '/api/payables/summary', { headers: { authorization: `Bearer ${'r'.repeat(32)}` } })).status, 401, 'the runner token is not an accounting login');
    const pin = signScopedToken({ scope: 'payables', sid: 'x' }, '1h');
    assert.equal((await expressRequest(app, '/api/payables/runner/status', { headers: { 'x-payables-token': pin } })).status, 401, 'a PIN session cannot drive the runner');
  } finally { if (saved === undefined) delete process.env.PAYABLES_RUNNER_TOKEN; else process.env.PAYABLES_RUNNER_TOKEN = saved; }
  const runner = await source('../scripts/payables-ai-runner.mjs');
  assert.match(runner, /STRIPPED_ENV = \/\^\(ANTHROPIC_\|/, 'never falls back to a paid API key');
  assert.match(runner, /'--allowedTools', 'Read\(\.\/\*\*\)'/, 'the agent reads only the bill folder');
});

// เจ้าของ 11 ธ.ค. 69 "ค้นหาร้านไม่เจอ": เปิดหน้าต่างมาต้องเห็นร้านให้เลือกเลย ไม่ต้องรู้ชื่อก่อน
test('payables suppliers: no text = recent shops then the whole list (no duplicates); text = search', async () => {
  const calls = [];
  const db = { async query(sql, params) {
    calls.push([sql.replace(/\s+/g, ' ').trim(), params]);
    if (sql.includes('FROM receiving_payable_bills')) return [[{ supplier_key: 'sm:22', name: 'แม็คโคร' }]];
    return [[{ supplier_key: 'sm:22', name: 'แม็คโคร', code: 'SUP022' }, { supplier_key: 'sm:3', name: 'Asiamart', code: 'SUP003' }]];
  } };
  const open = await model.searchSuppliers(db, { query: {} });
  assert.deepEqual(open.recent.map(row => row.name), ['แม็คโคร']);
  assert.deepEqual(open.items.map(row => row.supplier_key), ['sm:3'], 'the recent shop is not listed twice');
  assert.match(calls[1][0], /LIMIT 200$/); assert.deepEqual(calls[1][1], ['%%', '%%', '%%', '%%']);
  calls.length = 0;
  const found = await model.searchSuppliers(db, { query: { q: '50%' } });
  assert.equal(found.recent.length, 0); assert.equal(calls.length, 1);
  assert.deepEqual(calls[0][1][0], '%50!%%', 'a typed % is literal'); assert.match(calls[0][0], /LIMIT 30$/);
});

// เจ้าของ 11 ธ.ค. 69 "ให้ค้นเจอด้วย": ร้านที่ปิดใช้ในระบบสั่งของ (เช่น แม็คโคร) ค้นเจอและวางบิลได้ เรียงไว้ท้าย
test('payables suppliers: shops switched off for ordering are still found, last, and can take a bill', async () => {
  const calls = [];
  const db = { async query(sql, params) { calls.push(sql.replace(/\s+/g, ' ')); return [[{ supplier_key: 'sm:22', name: 'แม็คโคร', code: 'SUP022', inactive: 1 }]]; } };
  const found = await model.searchSuppliers(db, { query: { q: 'แม็ค' } });
  assert.deepEqual(found.items, [{ supplier_key: 'sm:22', name: 'แม็คโคร', code: 'SUP022', inactive: true }]);
  assert.doesNotMatch(calls[0], /is_active = true/); assert.match(calls[0], /ORDER BY inactive, legacy, name/);
  const text = await source('../src/models/payables.model.js');
  assert.match(text, /SELECT name FROM supplier_masters WHERE id = \?', \[parsed\.id\]/, 'a bill can start on a switched-off shop');
  assert.match(text, /SELECT name FROM product_groups WHERE id = \? AND COALESCE\(is_internal, 0\) = 0'/, 'internal groups stay out');
});

// เจ้าของ 11 ธ.ค. 69 "วางบิล ต้องมีหน้ารวมด้วย" → แบ่งรอบ 1–15 / 16–สิ้นเดือน ยอดรายร้าน แตะดูบิล พิมพ์ได้
test('payables round summary: totals and bills by bill date between from and to; bad or long ranges refused', async () => {
  const calls = [];
  const db = { async query(sql, params) { calls.push([sql.replace(/\s+/g, ' '), params]);
    return [sql.includes('SELECT supplier_key, supplier_name, status, total') ? [
      { supplier_key: 'sm:22', supplier_name: 'แม็คโคร', status: 'saved', total: 1200 }, { supplier_key: 'sm:22', supplier_name: 'แม็คโคร', status: 'draft', total: null }] : []]; } };
  const round = await model.summary(db, { query: { from: '2026-12-01', to: '2026-12-15' } });
  assert.equal(round.from, '2026-12-01'); assert.equal(round.total, 1200); assert.equal(round.draft_count, 1);
  assert.match(calls[0][0], /doc_date BETWEEN \? AND \?/); assert.deepEqual(calls[0][1], ['2026-12-01', '2026-12-15']);
  await model.listBills(db, { query: { from: '2026-12-16', to: '2026-12-31' } });
  assert.match(calls[1][0], /b\.doc_date BETWEEN \? AND \? ORDER BY b\.doc_date DESC, b\.id DESC LIMIT 2000/);
  // เจ้าของ 14 ธ.ค. 69 "ต้องขึ้นเป็นการ์ดแบบประวัติเลย": หน้าแรก = บิลที่เพิ่งถ่าย ใหม่สุดก่อน ไม่กรองวันที่บนบิล
  await model.listBills(db, { query: { recent: '1' } });
  assert.match(calls[2][0], /WHERE b\.status <> 'void' AND b\.is_test = 0 ORDER BY b\.id DESC LIMIT 30$/);
  assert.equal(calls[2][1], undefined, 'no date filter');
  await assert.rejects(model.listBills(db, { query: { recent: 'all' } }), /รายการไม่ถูกต้อง/);
  for (const bad of [{ from: '2026-12-15', to: '2026-12-01' }, { from: '2026-10-01', to: '2026-12-31' }, { from: '2026-12-01' }, { from: 'x', to: '2026-12-01' }]) {
    await assert.rejects(model.summary(db, { query: bad }), /ช่วงวันที่/, JSON.stringify(bad));
  }
});
