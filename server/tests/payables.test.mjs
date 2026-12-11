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
  for (const bad of [{ total: -1 }, { total: 'abc' }, { doc_date: '' }, { doc_date: '2026-12-12' }, { status: 'void' }, { supplier_key: 'sm:1' }, { period: '2026-11' }, null, []]) {
    assert.throws(() => editsFromBody(bad, { today: TODAY }), error => error.code === 'VALIDATION_FAILED', JSON.stringify(bad));
  }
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
    if (s.startsWith('SELECT name FROM supplier_masters')) return [[{ name: ' พิสมัยปลาสด ' }]];
    if (s.startsWith('INSERT INTO receiving_payable_bills')) {
      const [supplier_key, supplier_name, period, doc_date, created_by, created_by_name] = params;
      const id = nextId++; bills.set(id, { id, supplier_key, supplier_name, period, status: 'draft', doc_date, total: null, ocr_status: 'none', created_by, created_by_name, lines_json: null, warnings_json: null });
      return [{ insertId: id }];
    }
    if (s.includes('FROM receiving_payable_bills b WHERE b.id = ?')) return [row(params[0])];
    if (s.startsWith('SELECT id, page_no FROM receiving_payable_bill_images')) return [images.filter(i => i.bill_id === params[0])];
    if (s.startsWith('SELECT page_no, mime_type')) return [images.filter(i => i.bill_id === params[0])];
    if (s.startsWith("UPDATE receiving_payable_bills SET ocr_status = 'pending'")) { bills.get(params[0]).ocr_status = 'pending'; return [{}]; }
    if (s.startsWith('UPDATE receiving_payable_bills SET doc_ref = ?, doc_date = ?, period = ?, subtotal')) {
      const b = bills.get(params.at(-1)); Object.assign(b, { doc_ref: params[0], doc_date: params[1], period: params[2], total: params[6], total_source: params[7], warnings_json: params[11], ocr_status: 'done', status: params[13] }); return [{}];
    }
    if (s.startsWith('UPDATE receiving_payable_bills SET doc_ref = ?, doc_date = ?, period = ?, total = ?')) {
      const b = bills.get(params.at(-1)); Object.assign(b, { doc_ref: params[0], doc_date: params[1], period: params[2], total: params[3], status: params[6], warnings_json: params[7] }); return [{}];
    }
    if (s.startsWith("UPDATE receiving_payable_bills SET status = 'void'")) { bills.get(params[0]).status = 'void'; return [{}]; }
    if (s.includes('FROM receiving_payable_bills b WHERE')) {
      const date = s.includes('b.doc_date = ?') ? params[0] : null;
      return [[...bills.values()].filter(b => b.status !== 'void' && (date ? b.doc_date === date : b.period === params[0])).map(b => ({ ...b, doc_date_iso: b.doc_date }))];
    }
    if (s.startsWith('SELECT supplier_key, supplier_name, status, total FROM receiving_payable_bills')) return [[...bills.values()].filter(b => b.period === params[0] && b.status !== 'void')];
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
  const afterRead = await model.readBill(db, { actor, id: String(created.id), read, now: NOW });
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
  const bill = await model.readBill(db, { actor, id: String(created.id), read, now: NOW });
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
  const a = await model.readBill(db, { actor: { ...actor, rateKey: 'pin:batch0' }, id: String(clean.id), now: NOW, options: opts, read: async () => ({ doc_ref: null, doc_date: '2026-12-03', total: 410, doc_kind: 'bill', lines: [] }) });
  assert.equal(a.doc_date, '2026-12-03'); assert.equal(a.status, 'saved', 'total read, only "no number" = saved'); assert.deepEqual(a.warnings.map(w => w.code), ['NO_REF']);

  const other = await make('2026-12-04');
  const b = await model.readBill(db, { actor: { ...actor, rateKey: 'pin:batch1' }, id: String(other.id), now: NOW, options: opts, read: async () => ({ doc_ref: 'K1', doc_date: '2026-11-20', total: 99, doc_kind: 'bill', lines: [] }) });
  assert.equal(b.doc_date, '2026-12-04', 'the given date stays'); assert.equal(b.period, '2026-12'); assert.equal(b.status, 'draft');
  assert.equal(b.warnings[0].code, 'DATE_DIFFERS'); assert.equal(b.warnings[0].message, 'บิลเขียนวันที่ 20 พ.ย. 2569 แต่ระบุ 4 ธ.ค. 2569');

  const noTotal = await make('2026-12-05');
  const c = await model.readBill(db, { actor: { ...actor, rateKey: 'pin:batch2' }, id: String(noTotal.id), now: NOW, options: opts, read: async () => ({ doc_ref: 'K2', doc_date: null, total: null, doc_kind: 'bill', lines: [] }) });
  assert.equal(c.status, 'draft'); assert.equal(c.doc_date, '2026-12-05'); assert.ok(c.warnings.some(w => w.code === 'NO_TOTAL'));
  assert.ok(!c.warnings.some(w => w.code === 'NO_DATE'), 'a given date is never "missing"');

  const single = await make('2026-12-06');
  const d = await model.readBill(db, { actor: { ...actor, rateKey: 'pin:batch3' }, id: String(single.id), now: NOW, read: async () => ({ doc_ref: 'K3', doc_date: '2026-12-01', total: 50, doc_kind: 'bill', lines: [] }) });
  assert.equal(d.doc_date, '2026-12-01', 'one bill at a time still follows the bill'); assert.equal(d.status, 'draft', 'and is saved by the person');

  const fixed = await model.updateBill(db, { id: String(other.id), body: { status: 'saved' }, now: NOW });
  assert.ok(fixed.warnings.some(w => w.code === 'DATE_DIFFERS'), 'the warning stays until the date is changed');
  const routes = await source('../src/routes/payables.routes.js');
  assert.match(routes, /options: req\.body \|\| \{\}/);
});
