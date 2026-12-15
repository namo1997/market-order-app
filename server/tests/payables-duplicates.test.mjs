import './helpers/console-to-stderr.mjs'; // first: code under test logs to stdout, see helper
import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import * as model from '../src/models/payables.model.js';
import { findReceived, sameImageBills, sameShopBills } from '../src/models/payables-duplicates.js';
import { INFO_ONLY, autoSaveAllowed, payableWarnings, receivedWarnings, sameDayTotal } from '../src/models/payables-logic.js';
import { lineNoticeText } from '../src/models/payables-line-notice.js';

// 15 ธ.ค. 2569 รอบ 4: บิลซ้ำ 3 แบบ (เลขที่เดียวกันรวมร่าง / รูปเดียวกันทุกร้าน / ร้าน+วัน+ยอดเมื่อไม่มีเลขที่) · ใบรับของยอดไม่ตรง
// · ร้านเดียวย้อนได้ 366 วัน · กติกาบิลทดสอบเดิม: บิลจริงไม่ถูกเทียบกับบิลทดสอบ
afterEach(() => { model.resetPayablesTablesForTests(); });
const NOW = new Date('2026-12-15T05:00:00Z');
const jpeg = (seed = 0) => `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0, seed, 0, 0, 0, 0, 0, 0, 0, 0, 0]).toString('base64')}`;
const SHOPS = { 32: 'พิสมัยปลาสด', 7: 'ไทยน้ำทิพย์' };

// ฐานข้อมูลจำลอง: ทำตามเงื่อนไขในคำสั่งจริง (is_test = 0, status <> 'void', เลขที่/วัน+ยอด, sha256)
function fakeDb() {
  const bills = new Map(); const images = []; const sql = []; let nextId = 1;
  const asRow = b => ({ ...b, doc_date_iso: b.doc_date });
  const db = { bills, images, sql, receiving: [], receivingFails: false, indexExists: true, async query(text, params = []) {
    const s = text.replace(/\s+/g, ' ').trim(); sql.push({ s, params });
    const hides = s.includes('is_test = 0');
    const seen = b => Boolean(b) && !(hides && b.is_test === 1);
    if (s.startsWith('CREATE TABLE') || s.startsWith('SELECT COLUMN_NAME') || s.startsWith('ALTER TABLE') || s.startsWith('CREATE INDEX')) return [[]];
    if (s.startsWith('SELECT INDEX_NAME')) return [db.indexExists ? [{ name: 'idx_payable_image_sha' }] : []];
    if (s.startsWith('INSERT INTO receiving_payable_bill_events') || s.startsWith('INSERT INTO receiving_payable_agent_log')) return [{ insertId: 1 }];
    if (s.startsWith('SELECT name FROM supplier_masters')) return [SHOPS[params[0]] ? [{ name: SHOPS[params[0]] }] : []];
    if (s.startsWith('INSERT INTO receiving_payable_bills (supplier_key')) {
      const id = nextId++;
      const [supplier_key, supplier_name, period, doc_date] = params;
      bills.set(id, { id, supplier_key, supplier_name, period, status: 'draft', doc_date, total: null, doc_ref: null, note: null, ocr_status: 'none', ocr_attempts: 0,
        source: 'app', is_test: s.includes(', is_test)') ? 1 : 0, lines_json: null, warnings_json: null, paid_at: null });
      return [{ insertId: id }];
    }
    if (s.startsWith('SELECT is_test FROM receiving_payable_bills WHERE id = ?')) return [[bills.get(params[0])].filter(Boolean).map(b => ({ is_test: b.is_test }))];
    if (s.includes('FROM receiving_payable_bills b WHERE b.id = ?')) { const b = bills.get(Number(params[0])); return [b ? [asRow(b)] : []]; }
    if (s.includes('FROM receiving_payable_bills b WHERE b.ocr_claim = ?')) return [[...bills.values()].filter(b => b.ocr_claim === params[0]).map(asRow)];
    if (s.startsWith('SELECT id, page_no FROM receiving_payable_bill_images')) return [images.filter(i => i.bill_id === params[0])];
    if (s.startsWith('SELECT page_no, mime_type')) return [images.filter(i => i.bill_id === params[0])];
    if (s.startsWith('SELECT COUNT(*) AS pages')) return [[{ pages: images.filter(i => i.bill_id === params[0]).length }]];
    if (s.startsWith('DELETE FROM receiving_payable_bill_images')) return [{}];
    if (s.startsWith('INSERT INTO receiving_payable_bill_images')) { images.push({ bill_id: params[0], page_no: params[1], sha256: params[4] }); return [{}]; }
    if (s.startsWith("UPDATE receiving_payable_bills SET ocr_status = 'queued', read_keep_date")) {
      Object.assign(bills.get(params[2]), { ocr_status: 'queued', read_keep_date: params[0], read_auto_save: params[1], ocr_claim: null }); return [{}];
    }
    if (s.startsWith("UPDATE receiving_payable_bills SET ocr_status = 'reading', ocr_claim = ?")) {
      const next = [...bills.values()].filter(b => b.status !== 'void' && b.ocr_status === 'queued' && seen(b)).sort((a, b) => a.id - b.id)[0];
      if (!next) return [{ affectedRows: 0 }];
      Object.assign(next, { ocr_status: 'reading', ocr_claim: params[0], ocr_attempts: next.ocr_attempts + 1 }); return [{ affectedRows: 1 }];
    }
    if (s.startsWith('UPDATE receiving_payable_bills SET supplier_key = ?, supplier_name = ?')) { Object.assign(bills.get(params[2]), { supplier_key: params[0], supplier_name: params[1] }); return [{ affectedRows: 1 }]; }
    if (s.startsWith('UPDATE receiving_payable_bills SET doc_ref = ?, doc_date = ?, period = ?, subtotal')) {
      Object.assign(bills.get(params.at(-1)), { doc_ref: params[0], doc_date: params[1], period: params[2], total: params[6], total_source: params[7], lines_json: params[10],
        warnings_json: params[11], ocr_status: 'done', status: params[13], ocr_claim: null }); return [{ affectedRows: 1 }];
    }
    if (s.startsWith('UPDATE receiving_payable_bills SET doc_ref = ?, doc_date = ?, period = ?, total = ?')) {
      Object.assign(bills.get(params.at(-1)), { doc_ref: params[0], doc_date: params[1], period: params[2], total: params[3], total_source: params[4], note: params[5], status: params[6], warnings_json: params[7] });
      return [{ affectedRows: 1 }];
    }
    if (s.startsWith("UPDATE receiving_payable_bills SET status = 'void'")) { Object.assign(bills.get(params[2]), { status: 'void', status_before_void: params[0] }); return [{ affectedRows: 1 }]; }
    if (s.startsWith('UPDATE receiving_payable_bills SET status = ?, warnings_json = ?, status_before_void = NULL')) {
      Object.assign(bills.get(params[2]), { status: params[0], warnings_json: params[1], status_before_void: null }); return [{ affectedRows: 1 }];
    }
    if (s.startsWith('SELECT id, doc_ref, status,')) {
      const byRef = s.includes('doc_ref IS NOT NULL OR') || s.includes('(doc_ref IS NOT NULL)');
      const day = s.includes('doc_date = ? AND total = ?') ? params.slice(2, 4) : null;
      return [[...bills.values()].filter(b => b.supplier_key === params[0] && b.id !== params[1] && b.status !== 'void' && seen(b)
        && ((byRef && b.doc_ref) || (day && b.doc_date === day[0] && Number(b.total) === Number(day[1])))).sort((a, b) => a.id - b.id)
        .map(b => ({ id: b.id, doc_ref: b.doc_ref, status: b.status, doc_date: b.doc_date, total: b.total }))];
    }
    if (s.startsWith('SELECT DISTINCT b.id, b.status, b.supplier_name')) {
      const mine = new Set(images.filter(i => i.bill_id === params[0]).map(i => i.sha256));
      const ids = [...new Set(images.filter(i => i.bill_id !== params[0] && mine.has(i.sha256)).map(i => i.bill_id))].sort((a, b) => a - b);
      return [ids.map(id => bills.get(id)).filter(b => b && b.status !== 'void' && seen(b)).slice(0, 3)
        .map(b => ({ id: b.id, status: b.status, supplier_name: b.supplier_name, doc_ref: b.doc_ref, doc_date: b.doc_date, total: b.total }))];
    }
    if (s.includes('FROM receiving_documents')) {
      if (db.receivingFails) throw new Error("Table 'receiving_documents' doesn't exist");
      return [db.receiving.filter(doc => doc.supplier_master_id === params[0] && doc.status === 'confirmed' && doc.doc_ref).sort((a, b) => b.id - a.id)];
    }
    if (s.startsWith('SELECT supplier_key, supplier_name, shop_name_read FROM') || s.startsWith('SELECT supplier_key, name, code, inactive FROM')) return [[]];
    if (s.startsWith('SELECT supplier_key, supplier_name, status, total, paid_at IS NOT NULL AS paid FROM receiving_payable_bills')) {
      const inRange = s.includes('BETWEEN') ? b => b.doc_date >= params[0] && b.doc_date <= params[1] : b => b.period === params[0];
      const shop = s.includes('AND supplier_key = ?') ? params.at(-1) : null;
      return [[...bills.values()].filter(b => b.status !== 'void' && inRange(b) && seen(b) && (!shop || b.supplier_key === shop))
        .map(b => ({ supplier_key: b.supplier_key, supplier_name: b.supplier_name, status: b.status, total: b.total, paid: b.paid_at ? 1 : 0 }))];
    }
    if (s.includes("FROM receiving_payable_bills b WHERE b.status <> 'void'")) {
      const range = s.includes('b.doc_date BETWEEN') ? params.slice(0, 2) : null;
      const shop = s.includes('AND b.supplier_key = ?') ? params.at(-1) : null;
      return [[...bills.values()].filter(b => b.status !== 'void' && seen(b) && (!range || (b.doc_date >= range[0] && b.doc_date <= range[1])) && (!shop || b.supplier_key === shop))
        .sort((a, b) => b.id - a.id).map(asRow)];
    }
    throw new Error(`fake db: unexpected SQL ${s.slice(0, 100)}`);
  } };
  return db;
}
const human = { userId: null, name: 'บัญชี (PIN)', rateKey: 'pin:dup' };
const claude = { userId: null, name: model.AGENT_NAME, agent: true, sid: 's1', rateKey: 'agent:s1' };
const create = (db, { actor = human, shop = 'sm:32', date = '2026-12-10' } = {}) => model.createBill(db, { actor, body: { supplier_key: shop, doc_date: date }, now: NOW });
const update = (db, bill, body, actor = human) => model.updateBill(db, { id: String(bill.id), actor, body, now: NOW });
const photo = (db, bill, seed = 0, actor = human) => model.uploadPage(db, { id: String(bill.id), actor, body: { page_no: 1, image_data_url: jpeg(seed) } });
const codes = bill => bill.warnings.map(w => w.code);
const warning = (bill, code) => bill.warnings.find(w => w.code === code);
// ตัวอ่านบน iMac: เข้าคิว → จอง → ส่งผล (บันทึกเองเมื่อสั่ง auto_save)
async function aiRead(db, bill, analysis, options = { keep_date: true, auto_save: true }) {
  await model.readBill(db, { id: String(bill.id), actor: human, now: NOW, options, reader: 'imac' });
  const { task } = await model.runnerClaim(db, { now: NOW });
  assert.equal(task.bill_id, bill.id);
  return model.runnerResult(db, { id: String(bill.id), body: { claim: task.claim, analysis: { doc_kind: 'bill', lines: [], ...analysis } }, now: NOW });
}

test('payables duplicates: the same bill number is caught against saved bills AND drafts, says which, and carries the other bill id', async () => {
  const db = fakeDb();
  const draft = await update(db, await create(db), { doc_ref: 'INV-55', total: 300 });
  const saved = await update(db, await create(db, { date: '2026-12-01' }), { doc_ref: 'INV-77', total: 120.5, status: 'saved' });
  const another = await update(db, await create(db), { doc_ref: 'inv 55', total: 999 });
  const dup = warning(another, 'DUPLICATE');
  assert.equal(dup.bill_id, draft.id, 'the draft counts (before: saved bills only)');
  assert.match(dup.message, new RegExp(`บิล #${draft.id} ที่ยังเป็นร่าง`));
  const later = await update(db, await create(db), { doc_ref: 'INV77', total: 1 });
  const dup2 = warning(later, 'DUPLICATE');
  assert.equal(dup2.bill_id, saved.id);
  assert.match(dup2.message, new RegExp(`บิล #${saved.id} ที่บันทึกแล้ว \\(1 ธ\\.ค\\. 2569\\) ยอด 120\\.50`));
  // ไม่ซ้ำ: เลขอื่น / ร้านอื่น / ใบที่ลบแล้ว
  assert.ok(!codes(await update(db, await create(db), { doc_ref: 'INV-56', total: 300 })).includes('DUPLICATE'));
  assert.ok(!codes(await update(db, await create(db, { shop: 'sm:7' }), { doc_ref: 'INV-55', total: 300 })).includes('DUPLICATE'), 'another shop');
  await model.voidBill(db, { id: String(saved.id), actor: human });
  assert.ok(!codes(await update(db, later, { note: 'x' })).includes('DUPLICATE'), 'a deleted bill is not a duplicate (recomputed on edit)');
});

test('payables duplicates: same supplier + same bill date + same total = "อาจซ้ำ" only when one of the two has no bill number', async () => {
  const db = fakeDb();
  const handwritten = await update(db, await create(db), { total: 450 });
  const copy = await update(db, await create(db), { total: '450.00' });
  const maybe = warning(copy, 'SAME_DAY_TOTAL');
  assert.equal(maybe.bill_id, handwritten.id); assert.match(maybe.message, new RegExp(`^อาจซ้ำกับบิล #${handwritten.id} ที่ยังเป็นร่าง: ร้าน วันที่ และยอด 450\\.00 เท่ากัน`));
  const numbered = await update(db, await create(db), { doc_ref: 'A-1', total: 450 });
  assert.deepEqual(numbered.warnings.filter(w => w.code === 'SAME_DAY_TOTAL').map(w => w.bill_id), [handwritten.id, copy.id], 'this one has a number, the others do not');
  // ไม่ใช่: มีเลขที่ทั้งคู่ (คนละเลข) / ยอดต่าง 0.01 / วันอื่น / ร้านอื่น
  const both = await update(db, await create(db), { doc_ref: 'A-2', total: 450 });
  assert.ok(!both.warnings.some(w => w.code === 'SAME_DAY_TOTAL' && w.bill_id === numbered.id), 'two different numbers = two bills');
  assert.ok(!codes(await update(db, await create(db), { total: 450.01 })).includes('SAME_DAY_TOTAL'));
  assert.ok(!codes(await update(db, await create(db, { date: '2026-12-11' }), { total: 450 })).includes('SAME_DAY_TOTAL'));
  assert.ok(!codes(await update(db, await create(db, { shop: 'sm:7' }), { total: 450 })).includes('SAME_DAY_TOTAL'));
  // ไม่มียอด = ไม่เทียบ (ไม่ส่ง total = NULL ไปเทียบ)
  const empty = await create(db);
  assert.ok(!codes(await update(db, empty, { note: 'ยังไม่มียอด' })).includes('SAME_DAY_TOTAL'));
  // ใบเดียวกันที่เลขที่ตรงกันขึ้นแค่ "บิลซ้ำ" ไม่ขึ้นสองข้อ
  const twin = await update(db, await create(db), { doc_ref: 'A-1', total: 450 });
  assert.deepEqual(twin.warnings.filter(w => w.bill_id === numbered.id).map(w => w.code), ['DUPLICATE']);
});

test('payables duplicates: the same photo is caught across shops, including bills whose shop is still unknown; deleted bills never count', async () => {
  const db = fakeDb();
  const first = await update(db, await create(db), { doc_ref: 'P-1', total: 80, status: 'saved' });
  await photo(db, first, 1);
  // บิลจาก LINE ที่ยังไม่รู้ร้าน (ตั้งในฐานตรงๆ แบบที่ createLineBill สร้าง)
  db.bills.set(50, { id: 50, supplier_key: 'none', supplier_name: 'ยังไม่รู้ร้าน', period: '2026-12', status: 'draft', doc_date: '2026-12-10', total: null, doc_ref: null,
    ocr_status: 'none', ocr_attempts: 0, source: 'line', is_test: 0, warnings_json: null });
  db.images.push({ bill_id: 50, page_no: 1, sha256: db.images[0].sha256 });
  const other = await create(db, { shop: 'sm:7' });
  await photo(db, other, 1);
  const checked = await update(db, other, { total: 80 });
  const same = checked.warnings.filter(w => w.code === 'SAME_IMAGE');
  assert.deepEqual(same.map(w => w.bill_id), [first.id, 50], 'any shop, unknown shop included');
  assert.match(same[0].message, new RegExp(`^รูปเดียวกับบิล #${first.id} พิสมัยปลาสด ที่บันทึกแล้ว \\(10 ธ\\.ค\\. 2569\\) ยอด 80\\.00`));
  // รูปอื่น = ไม่เตือน
  const fresh = await create(db, { shop: 'sm:7' }); await photo(db, fresh, 2);
  assert.ok(!codes(await update(db, fresh, { total: 80 })).includes('SAME_IMAGE'));
  // ใบที่รูปซ้ำและเลขที่ซ้ำด้วย = ขึ้นข้อเดียว (รูปเดียวกัน)
  const again = await create(db); await photo(db, again, 1);
  assert.deepEqual((await update(db, again, { doc_ref: 'P-1', total: 80 })).warnings.filter(w => w.bill_id === first.id).map(w => w.code), ['SAME_IMAGE']);
  await model.voidBill(db, { id: String(first.id), actor: human });
  assert.deepEqual((await update(db, checked, { note: 'ตรวจแล้ว' })).warnings.filter(w => w.code === 'SAME_IMAGE').map(w => w.bill_id), [again.id, 50], 'the deleted one is gone');
});

test('payables duplicates: real bills are never compared with test bills; a test bill still sees real ones', async () => {
  const db = fakeDb();
  const real = await update(db, await create(db), { doc_ref: 'T-1', total: 200 });
  await photo(db, real, 9);
  const testBill = await update(db, await create(db, { actor: claude }), { doc_ref: 'T-1', total: 200 }, claude);
  await photo(db, testBill, 9, claude);
  const fromTest = await update(db, testBill, { note: 'ลอง' }, claude);
  assert.deepEqual(fromTest.warnings.filter(w => ['DUPLICATE', 'SAME_IMAGE'].includes(w.code)).map(w => [w.code, w.bill_id]), [['SAME_IMAGE', real.id]]);
  const fromReal = await update(db, real, { note: 'จริง' });
  assert.ok(!fromReal.warnings.some(w => w.bill_id === testBill.id), 'no warning points at a test bill');
  const dupSql = db.sql.filter(q => q.s.startsWith('SELECT id, doc_ref, status,') || q.s.startsWith('SELECT DISTINCT b.id'));
  assert.ok(dupSql.some(q => / AND is_test = 0 ORDER BY id$/.test(q.s)) && dupSql.some(q => / AND b\.is_test = 0 ORDER BY b\.id LIMIT 3$/.test(q.s)), 'both lookups hide test bills for real bills');
  // บิลทดสอบที่วันที่+ยอดเท่าบิลจริง (ไม่มีเลขที่)
  const realNoRef = await update(db, await create(db, { date: '2026-12-09' }), { total: 70 });
  const testNoRef = await update(db, await create(db, { actor: claude, date: '2026-12-09' }), { total: 70 }, claude);
  assert.equal(warning(testNoRef, 'SAME_DAY_TOTAL').bill_id, realNoRef.id);
  assert.ok(!codes(await update(db, realNoRef, { note: 'x' })).includes('SAME_DAY_TOTAL'));
});

test('payables auto-save: every duplicate kind and a receiving-total mismatch keep the bill a draft; bill number missing / received stay information only', async () => {
  assert.deepEqual([...INFO_ONLY], ['NO_REF', 'RECEIVED']);
  for (const code of ['DUPLICATE', 'SAME_IMAGE', 'SAME_DAY_TOTAL', 'RECEIVED_DIFF']) assert.equal(autoSaveAllowed({ total: 10 }, [{ code }]), false, code);
  assert.equal(autoSaveAllowed({ total: 10 }, [{ code: 'NO_REF' }, { code: 'RECEIVED' }]), true);

  const db = fakeDb();
  const earlier = await update(db, await create(db), { total: 640, status: 'saved' });
  const batch = await create(db); await photo(db, batch, 3);
  const read = await aiRead(db, batch, { doc_ref: null, doc_date: '2026-12-10', total: 640 });
  assert.equal(read.status, 'draft', 'possible duplicate (same day + total, no number) waits for a person');
  assert.equal(warning(read, 'SAME_DAY_TOTAL').bill_id, earlier.id);
  // วันที่ที่ใช้เทียบ = วันที่ที่บิลจะถูกเก็บ (keep_date) ไม่ใช่วันที่ที่ AI อ่าน
  const kept = await create(db, { date: '2026-12-10' }); await photo(db, kept, 4);
  const keptRead = await aiRead(db, kept, { doc_ref: null, doc_date: '2026-12-08', total: 640 });
  assert.equal(keptRead.doc_date, '2026-12-10'); assert.ok(codes(keptRead).includes('SAME_DAY_TOTAL'));
  const clean = await create(db, { date: '2026-12-11' }); await photo(db, clean, 5);
  assert.equal((await aiRead(db, clean, { doc_ref: null, doc_date: '2026-12-11', total: 640 })).status, 'saved', 'nothing similar = saved as before (NO_REF is information)');
  const samePhoto = await create(db, { shop: 'sm:7' }); await photo(db, samePhoto, 5);
  const photoRead = await aiRead(db, samePhoto, { doc_ref: 'Z-1', doc_date: '2026-12-11', total: 1 });
  assert.equal(photoRead.status, 'draft'); assert.equal(warning(photoRead, 'SAME_IMAGE').bill_id, clean.id);
});

test('payables receiving: totals compared with the receiving document (same net payable on both); mismatch needs a person, missing totals never warn', async () => {
  const bill = { doc_ref: 'R-1', doc_date: '2026-12-10', total: 1000 };
  const doc = { id: 812, doc_date: '2026-12-09', total: 1000 };
  assert.deepEqual(receivedWarnings(bill, [doc]), [{ code: 'RECEIVED', document_id: 812, doc_date: '2026-12-09', total: 1000, total_match: true, message: 'บิลนี้รับของแล้วในใบรับ #812 (9 ธ.ค. 2569) ยอดตรงกัน' }]);
  assert.deepEqual(receivedWarnings(bill, [{ ...doc, total: 980.5 }]), [{ code: 'RECEIVED_DIFF', document_id: 812, doc_date: '2026-12-09', total: 980.5, bill_total: 1000,
    message: 'ยอดไม่ตรงใบรับ #812 (9 ธ.ค. 2569): ใบรับ 980.50 บิลนี้ 1,000.00' }]);
  assert.equal(receivedWarnings(bill, [{ ...doc, total: 1000.004 }])[0].code, 'RECEIVED', 'less than 0.01 = equal');
  assert.equal(receivedWarnings(bill, [{ ...doc, total: 999.99 }])[0].code, 'RECEIVED_DIFF', '0.01 = different');
  // ไม่เทียบยอด: ใบรับไม่มียอด / บิลไม่มียอด / ใบรับห่างเกิน 31 วัน (เลขที่วนใหม่) — ยังบอกว่ามีใบรับเลขนี้
  assert.deepEqual(receivedWarnings(bill, [{ ...doc, total: null }]).map(w => [w.code, w.message]), [['RECEIVED', 'บิลนี้รับของแล้วในใบรับ #812 (9 ธ.ค. 2569)']]);
  assert.equal(receivedWarnings({ ...bill, total: null }, [{ ...doc, total: 5 }])[0].code, 'RECEIVED');
  assert.match(receivedWarnings(bill, [{ ...doc, doc_date: '2026-10-01', total: 5 }])[0].message, /ยอดในใบรับ 5\.00$/);
  assert.equal(receivedWarnings(bill, [{ ...doc, doc_date: '2026-10-01', total: 5 }])[0].code, 'RECEIVED');
  // มีใบรับที่ยอดตรง (เช่นอีกสาขา) = ใบที่ไม่ตรงเป็นแค่ข้อมูล
  assert.deepEqual(receivedWarnings(bill, [{ ...doc, id: 900, total: 1 }, doc]).map(w => w.code), ['RECEIVED', 'RECEIVED']);
  // payableWarnings ใช้วันที่ที่จะเก็บจริง (date) เทียบกับใบรับ
  assert.equal(payableWarnings({ ...bill, doc_date: '2026-01-01', total_source: 'bill', doc_kind: 'bill' }, { received: [{ ...doc, total: 1 }], date: '2026-12-10' }).at(-1).code, 'RECEIVED_DIFF');

  const db = fakeDb();
  db.receiving.push({ id: 812, supplier_master_id: 32, status: 'confirmed', doc_ref: 'R 1', doc_date: null, delivery_date: '2026-12-09', total: '980.50' },
    { id: 813, supplier_master_id: 32, status: 'draft', doc_ref: 'R-1', doc_date: '2026-12-09', delivery_date: '2026-12-09', total: '1000.00' });
  const b = await create(db); await photo(db, b, 6);
  const read = await aiRead(db, b, { doc_ref: 'R-1', doc_date: '2026-12-10', total: 1000 });
  assert.equal(read.status, 'draft', 'a receiving mismatch is not saved by itself');
  assert.deepEqual(warning(read, 'RECEIVED_DIFF'), { code: 'RECEIVED_DIFF', document_id: 812, doc_date: '2026-12-09', total: 980.5, bill_total: 1000,
    message: 'ยอดไม่ตรงใบรับ #812 (9 ธ.ค. 2569): ใบรับ 980.50 บิลนี้ 1,000.00' }, 'delivery date stands in for a missing bill date; drafts never count');
  const fixed = await update(db, read, { total: 980.5, status: 'saved' });
  assert.deepEqual(codes(fixed), ['RECEIVED']); assert.equal(fixed.status, 'saved');
  // ค้นใบรับไม่ได้ = ไม่มีเตือน การบันทึกไม่พัง
  db.receivingFails = true;
  const still = await update(db, fixed, { note: 'ตรวจแล้ว' });
  assert.equal(still.status, 'saved'); assert.deepEqual(codes(still), []);
  assert.deepEqual(await findReceived(db, { supplier_key: 'sm:32' }, 'R-1'), []);
  assert.deepEqual(await findReceived(fakeDb(), { supplier_key: 'none' }, 'R-1'), [], 'unknown shop: no lookup');
});

test('payables duplicate lookups: SQL shape (no NULL comparisons, deleted bills out, small limits) and nothing to look up = no query', async () => {
  const db = fakeDb();
  assert.deepEqual(await sameShopBills(db, { id: 1, supplier_key: 'sm:32', is_test: 0 }, { doc_ref: null, doc_date: '2026-12-10', total: null }), { number: [], sameDay: [] });
  assert.deepEqual(await sameShopBills(db, { id: 1, supplier_key: 'none', is_test: 0 }, { doc_ref: 'A', doc_date: '2026-12-10', total: 5 }), { number: [], sameDay: [] });
  assert.equal(db.sql.length, 0, 'no query without a number or a date + total, or without a shop');
  await sameShopBills(db, { id: 1, supplier_key: 'sm:32', is_test: 0 }, { doc_ref: 'A', doc_date: '2026-12-10', total: '5.005' });
  assert.match(db.sql[0].s, /^SELECT id, doc_ref, status, DATE_FORMAT\(doc_date, '%Y-%m-%d'\) AS doc_date, total FROM receiving_payable_bills WHERE supplier_key = \? AND id <> \? AND status <> 'void' AND \(doc_ref IS NOT NULL OR \(doc_date = \? AND total = \?\)\) AND is_test = 0 ORDER BY id$/);
  assert.deepEqual(db.sql[0].params, ['sm:32', 1, '2026-12-10', 5.01]);
  await sameImageBills(db, { id: 4, is_test: 1 });
  assert.match(db.sql[1].s, /JOIN receiving_payable_bill_images theirs ON theirs\.sha256 = mine\.sha256 AND theirs\.bill_id <> mine\.bill_id .* WHERE mine\.bill_id = \? AND b\.status <> 'void' ORDER BY b\.id LIMIT 3$/);
});

test('payables image index: created once on an existing table (online, short lock wait on its own connection); a failure never breaks the module', async () => {
  const db = fakeDb(); db.indexExists = false;
  await model.ensurePayablesTables(db);
  assert.ok(db.sql.some(q => q.s.startsWith('CREATE TABLE IF NOT EXISTS receiving_payable_bill_images') && q.s.includes('KEY idx_payable_image_sha (sha256)')), 'fresh tables get it in CREATE TABLE');
  assert.deepEqual(db.sql.filter(q => q.s.startsWith('CREATE INDEX')).map(q => q.s), ['CREATE INDEX idx_payable_image_sha ON receiving_payable_bill_images (sha256) ALGORITHM=INPLACE LOCK=NONE']);
  model.resetPayablesTablesForTests();
  const has = fakeDb();
  await model.ensurePayablesTables(has);
  assert.equal(has.sql.filter(q => q.s.startsWith('CREATE INDEX')).length, 0, 'already there = nothing to do');
  // connection แยก: ตั้ง lock_wait_timeout 5 วินาที แล้วคืนค่าเดิมก่อนคืน pool
  model.resetPayablesTablesForTests();
  const conn = { log: [], released: false, async query(text) { this.log.push(text); if (text.startsWith('CREATE INDEX')) throw Object.assign(new Error('lock'), { code: 'ER_LOCK_WAIT_TIMEOUT' }); return [[]]; }, release() { this.released = true; } };
  const pooled = fakeDb(); pooled.indexExists = false; pooled.getConnection = async () => conn;
  await model.ensurePayablesTables(pooled);
  assert.deepEqual(conn.log, ['SET SESSION lock_wait_timeout = 5', 'CREATE INDEX idx_payable_image_sha ON receiving_payable_bill_images (sha256) ALGORITHM=INPLACE LOCK=NONE', 'SET SESSION lock_wait_timeout = DEFAULT']);
  assert.equal(conn.released, true);
  assert.ok(await model.getBill(pooled, { id: String((await create(pooled)).id) }), 'the module still works');
});

test('payables long range: one shop may look back 366 days (list + summary); all shops stay at 62; limits unchanged', async () => {
  const db = fakeDb();
  const a = await update(db, await create(db, { date: '2026-01-05' }), { total: 100, status: 'saved' });
  await update(db, await create(db, { date: '2026-12-10' }), { total: 50 });
  await update(db, await create(db, { shop: 'sm:7', date: '2026-06-01' }), { total: 7 });
  const year = { from: '2025-12-15', to: '2026-12-15' }; // 365 วัน
  await assert.rejects(model.listBills(db, { query: year }), /62 วัน \(เลือกร้านเดียวดูได้ถึง 366 วัน\)/);
  await assert.rejects(model.summary(db, { query: year }), /62 วัน/);
  await assert.rejects(model.listBills(db, { query: { ...year, supplier_key: 'none' } }), /รหัสร้านไม่ถูกต้อง/, 'unknown shop is not a shop');
  await assert.rejects(model.listBills(db, { query: { from: '2025-12-14', to: '2026-12-16', supplier_key: 'sm:32' } }), /ยาวเกิน 366 วัน/);
  await assert.rejects(model.listBills(db, { query: { from: '2025-12-15', to: '2026-12-15', supplier_key: 'sm:32x' } }), /รหัสร้านไม่ถูกต้อง/);
  const list = await model.listBills(db, { query: { ...year, supplier_key: 'sm:32' } });
  assert.deepEqual(list.items.map(b => b.doc_date), ['2026-12-10', '2026-01-05']);
  assert.match(db.sql.at(-1).s, /b\.doc_date BETWEEN \? AND \? AND b\.supplier_key = \? ORDER BY b\.doc_date DESC, b\.id DESC LIMIT 2000$/);
  assert.ok(await model.listBills(db, { query: { from: '2025-12-14', to: '2026-12-15', supplier_key: 'sm:32' } }), '366 days is allowed');
  const sum = await model.summary(db, { query: { ...year, supplier_key: 'sm:32' } });
  assert.equal(sum.supplier_key, 'sm:32'); assert.equal(sum.total, 100); assert.equal(sum.bill_count, 1); assert.equal(sum.draft_count, 1);
  assert.match(db.sql.at(-1).s, /status <> 'void' AND is_test = 0 AND supplier_key = \?$/);
  // 62 วันทุกร้านยังใช้ได้เหมือนเดิม และ summary แบบเดือนกรองร้านได้
  assert.equal((await model.listBills(db, { query: { from: '2026-10-15', to: '2026-12-15' } })).items.length, 1);
  assert.equal((await model.summary(db, { query: { period: '2026-01', supplier_key: 'sm:32' } })).total, 100);
  assert.equal(a.status, 'saved');
});

test('payables duplicates: helper rules', () => {
  // ข้อความตอบใน LINE บอกเหตุที่ยังไม่บันทึก
  const base = { id: 1, supplier_key: 'sm:1', supplier_name: 'แพปลา', doc_date: '2026-12-14', total: 10, status: 'draft', ocr_status: 'done' };
  assert.equal(lineNoticeText({ ...base, warnings: [{ code: 'SAME_IMAGE' }] }), '⚠ แพปลา · 14 ธ.ค. · 10.00 · รูปซ้ำ');
  assert.equal(lineNoticeText({ ...base, warnings: [{ code: 'NO_REF' }, { code: 'SAME_DAY_TOTAL' }] }), '⚠ แพปลา · 14 ธ.ค. · 10.00 · อาจซ้ำ');
  assert.equal(lineNoticeText({ ...base, warnings: [{ code: 'RECEIVED_DIFF' }] }), '⚠ แพปลา · 14 ธ.ค. · 10.00 · ยอดไม่ตรงใบรับ');
  assert.equal(sameDayTotal({ doc_ref: null, doc_date: '2026-12-10', total: 5 }, { doc_ref: 'X', doc_date: '2026-12-10', total: '5.00' }), true);
  assert.equal(sameDayTotal({ doc_ref: 'Y', doc_date: '2026-12-10', total: 5 }, { doc_ref: 'X', doc_date: '2026-12-10', total: 5 }), false);
  assert.equal(sameDayTotal({ doc_ref: null, doc_date: null, total: 5 }, { doc_ref: null, doc_date: null, total: 5 }), false);
  assert.equal(sameDayTotal({ doc_ref: null, doc_date: '2026-12-10', total: null }, { doc_ref: null, doc_date: '2026-12-10', total: null }), false);
  // ใบอื่นใบเดียวขึ้นข้อเดียว: รูป > เลขที่ > วัน/ยอด
  const other = { id: 3, status: 'saved', doc_date: '2026-12-10', total: 5 };
  const list = payableWarnings({ doc_ref: 'A', total: 5, total_source: 'bill', doc_kind: 'bill' }, { sameImage: [other], duplicates: [other], sameDay: [{ ...other, id: 4 }] });
  assert.deepEqual(list.map(w => [w.code, w.bill_id]), [['SAME_IMAGE', 3], ['SAME_DAY_TOTAL', 4]]);
});
