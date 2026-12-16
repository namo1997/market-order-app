import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { BACK_DELETED, BACK_KEPT, BACK_LABEL, MONEY_HINT, amountProblem, backFailed, backPlan, canSave, dropChanged, dropProblem, formBody, formOf, formProblem, groupByShop,
  moneyError, paidRow, parseMoney, restoreDrop, roundPay, shopPayText, splitBody, splitSaveReason, splitStatus } from '../src/pages/payables/payables-logic.js';
import { EMPTY_FILTERS, bulkEditOf, bulkEditProblem, bulkSavable, bulkSaveSkip, bulkSaveSkips, bulkSkipText, draftOk, filterRows, moneyOk, payTotals, withPortions } from '../src/pages/payables/payables-desk-logic.js';

// ชุดแก้ UX/UI ชุดแรก 6 ข้อ (16 ธ.ค. 2569) — ข้อมูลตัวอย่างเป็นร้านสมมุติ
const read = path => readFile(new URL(path, import.meta.url), 'utf8');
const PHONE = '../src/pages/payables/Payables.jsx';
const DESK = '../src/pages/payables/PayablesDesk.jsx';
const KK_SK = [{ place: 'kk', section: 'production', amount: 3000 }, { place: 'sk', section: 'front', amount: 1500 }];
const bill = extra => ({ id: 1, supplier_key: 'sm:1', supplier_name: 'ร้านสมมุติ', status: 'draft', doc_date: '2026-12-10', doc_ref: 'T-1', total: 100, ocr_status: 'done',
  warnings: [], source: 'app', drop_place: null, drop_section: null, drop_split: null, ...extra });

// ---- ข้อ 6 (H04): ยอดผิดรูปแบบ
test('H04 parseMoney: plain digits or correctly placed thousands commas, dot decimal up to 2 places; ฿ / บาท / spaces stripped; anything else NaN', () => {
  for (const [text, value] of [['1250', 1250], ['1,250', 1250], ['1,250.50', 1250.5], ['1,234,567.8', 1234567.8], ['0.5', 0.5], ['  1,000  ', 1000], ['฿1,250.5', 1250.5],
    ['฿ 99', 99], ['1,234.50 บาท', 1234.5], ['1234บาท', 1234], ['007', 7],
    ['1250.', 1250], ['1,250.', 1250], ['1234.', 1234], ['1,250. บาท', 1250]]) assert.equal(parseMoney(text), value, text);
  for (const text of ['', '   ', null, undefined]) assert.equal(parseMoney(text), null, String(text));
  // เดิม: ลบจุลภาค/ช่องว่างทิ้งแล้วรับเป็นยอดอื่นเงียบๆ ("1.234,50" → 1.2345 → 1.23, "12,34" → 1234, "1 234" → 1234)
  for (const text of ['1.234,50', '12,34', '10,00', '1,2345', '1 234', '1.2.3', '.5', '.', '1250.567', '1234.567', '125,50', '1 250', '1..', '1,250..', '-5', 'abc', '12o', '1e3', '+5', '1,,000', ',100', '100,']) {
    assert.ok(Number.isNaN(parseMoney(text)), text);
  }
  assert.equal(moneyError('1.234,50'), MONEY_HINT); assert.equal(moneyError('1250.'), ''); assert.equal(moneyError('1,250.'), ''); assert.equal(moneyError('1,234.50'), ''); assert.equal(moneyError(''), '');
  assert.match(MONEY_HINT, /1,250\.50/);
  // ค่าจาก server ผ่าน formOf (toFixed(2) ไม่มีจุลภาค) ยังอ่านได้ทุกค่า
  for (const total of [0.1, 99999999.99, 1234.5, '4500.00', 70]) assert.equal(parseMoney(formOf(bill({ total })).total), Math.round(Number(total) * 100) / 100);
});

test('H04 malformed amounts block save and draft (total and every split row), with a message; draft never sends a bad split row as null', () => {
  const good = formOf(bill({ total: 100 }));
  assert.equal(canSave(good), true); assert.equal(draftOk(good), true);
  const badTotal = { ...good, total: '1.234,50' };
  assert.equal(canSave(badTotal), false); assert.equal(draftOk(badTotal), false); assert.equal(moneyOk(badTotal.total), false);
  assert.match(amountProblem(badTotal), /^ยอดรวม: พิมพ์ยอดเป็นตัวเลข/); assert.match(formProblem(badTotal), /ยอดรวม/);
  const split = { ...formOf(bill({ total: 4500, drop_split: KK_SK })), drop_split: [{ place: 'kk', section: 'production', amount: '3,000' }, { place: 'sk', section: 'front', amount: '1.500,00' }] };
  assert.equal(splitStatus(split).state, 'bad'); assert.match(splitStatus(split).line, /เช่น 1,250\.50/);
  assert.equal(canSave(split), false);
  assert.equal(draftOk(split), false, 'เดิม: เก็บร่างได้ และแถวผิดรูปถูกส่งเป็น null ทับยอดเดิม');
  assert.match(amountProblem(split), /^ยอดของแต่ละที่/);
  assert.deepEqual(splitBody(split.drop_split).map(row => row.amount), [3000, null], 'splitBody ยังส่ง null ได้ จึงต้องกันที่ draftOk/canSave');
  // ว่างไว้ (ยังไม่ใส่) ยังเก็บร่างได้เหมือนเดิม
  const empty = { ...split, drop_split: [{ place: 'kk', section: 'production', amount: '3,000' }, { place: 'sk', section: 'front', amount: '' }] };
  assert.equal(draftOk(empty), true); assert.equal(canSave(empty), false); assert.match(splitSaveReason(empty), /ใส่ยอดให้ครบ/);
});

test('H04 wiring: phone and desk show the format under the total; split rows are marked invalid; draft button uses draftOk', async () => {
  const [phone, desk, editor] = await Promise.all([read(PHONE), read(DESK), read('../src/pages/payables/payables-split.jsx')]);
  assert.match(phone, /className="pb-amount"[^>]*aria-invalid=\{moneyError\(form\.total\) \? true : undefined\}/);
  assert.match(phone, /\{moneyError\(form\.total\) && <small id="pb-amount-error" className="pb-field-error" role="alert">/);
  assert.match(desk, /className="pbd-money"[^>]*aria-invalid=\{moneyError\(form\.total\) \? true : undefined\}/);
  assert.match(desk, /\{moneyError\(form\.total\) && <small className="pbd-field-error" role="alert">/);
  assert.match(desk, /disabled=\{busy \|\| paid \|\| !draftOk\(form\)/);
  assert.match(editor, /aria-invalid=\{moneyError\(row\.amount\) \? true : undefined\}/);
});

// ---- ข้อ 5 (H07): เลือกที่แล้วไม่เลือกส่วน
test('H07 place without section: cannot save or keep a draft, with a reason; only the half-choice blocks', () => {
  const had = formOf(bill({ drop_place: 'kk', drop_section: 'front' }));
  assert.equal(had.had_place, 'kk'); assert.equal(had.had_section, 'front');
  const half = { ...had, drop_place: 'sk', drop_section: '' };
  assert.equal(dropProblem(half), 'เลือกส่วนของสันกำแพงก่อน');
  assert.equal(canSave(half), false, 'เดิม: บันทึกได้ และ server เก็บค่าเก่า (คันคลอง · หน้าร้าน) เงียบๆ');
  assert.equal(draftOk(half), false); assert.equal(formProblem(half), 'เลือกส่วนของสันกำแพงก่อน');
  assert.equal(dropProblem({ ...had, drop_place: '', drop_section: 'front' }), 'เลือกที่ลงของก่อน');
  for (const ok of [had, { ...had, drop_place: 'sk', drop_section: 'central' }, { ...had, drop_place: '', drop_section: '' }, formOf(bill({ drop_split: KK_SK, total: 4500 }))]) {
    assert.equal(dropProblem(ok), '');
  }
  assert.equal(formOf(bill({ drop_split: KK_SK })).had_place, '', 'บิลแบ่งหลายที่ไม่มี "ที่เดียวเดิม"');
  assert.equal(formOf(bill({ drop_place: 'kk', drop_section: null })).had_place, '', 'ค่าเดิมครึ่งๆ (ข้อมูลเสีย) ไม่ถือเป็นที่เดิม');
});

test('H07 way back: tap the place again = none; changed → restore the original; intentional none on a bill that had a place really clears it', async () => {
  const had = formOf(bill({ drop_place: 'kk', drop_section: 'front' }));
  assert.equal(dropChanged(had), false);
  const moved = { ...had, drop_place: 'sk', drop_section: '' };
  assert.equal(dropChanged(moved), true);
  assert.deepEqual([restoreDrop(moved).drop_place, restoreDrop(moved).drop_section, restoreDrop(moved).drop_split], ['kk', 'front', null]);
  // ตั้งใจเปลี่ยนเป็นไม่ระบุ = null/null (server: ล้างที่เดียว ไม่แตะแบ่งหลายที่) · ไม่ส่ง drop_split (ไม่ล้างการแบ่งของใครที่เพิ่งแบ่งไว้)
  const none = formBody({ ...had, drop_place: '', drop_section: '' }, 'saved');
  assert.equal(none.drop_place, null); assert.equal(none.drop_section, null); assert.equal('drop_split' in none, false);
  // บิลที่ไม่เคยมีที่ ยังไม่ระบุ = ไม่ส่งเลย (เหมือนเดิม) · ตั้งที่ใหม่ = ส่งคู่
  const fresh = formBody(formOf(bill()), 'saved');
  assert.equal('drop_place' in fresh, false); assert.equal('drop_section' in fresh, false);
  assert.deepEqual([formBody({ ...had, drop_place: 'sk', drop_section: 'central' }, 'saved').drop_place, formBody({ ...had, drop_place: 'sk', drop_section: 'central' }, 'saved').drop_section], ['sk', 'central']);
  // บิลแบ่งหลายที่ → ไม่ระบุ: ล้างการแบ่ง (เหมือนเดิม) ไม่ส่ง null/null
  const unsplit = formBody({ ...formOf(bill({ drop_split: KK_SK, total: 4500 })), drop_split: null, drop_place: '', drop_section: '' }, 'saved');
  assert.equal(unsplit.drop_split, null); assert.equal('drop_place' in unsplit, false);
  const [phone, desk] = await Promise.all([read(PHONE), read(DESK)]);
  for (const page of [phone, desk]) {
    assert.match(page, /onChange\(place === item\.value \? \{ place: '', section: '' \} : \{ place: item\.value, section: '' \}\)/, 'tap again = none');
    assert.match(page, /dropChanged\(form\) && <button/); assert.match(page, /restoreDrop\(current\)/);
  }
  assert.match(phone, /\{formProblem\(form\) && <span className="pb-save-reason" role="status">\{formProblem\(form\)\}<\/span>\}/);
  assert.match(desk, /dropProblem\(form\) \|\| amountProblem\(form\)/);
});

test('H07 desk bulk edit: a place without its section stops the whole edit (was silently dropped)', () => {
  const half = bulkEditOf({ date: '2026-12-03', drop: { place: 'sk', section: '' } });
  assert.equal(half.drop, null); assert.equal(half.drop_half, 'sk');
  assert.match(bulkEditProblem(half, '2026-12-15'), /เลือกส่วนของสันกำแพงก่อน/);
  assert.equal(bulkEditProblem(bulkEditOf({ date: '2026-12-03', drop: { place: 'sk', section: 'front' } }), '2026-12-15'), '');
  assert.equal(bulkEditProblem(bulkEditOf({ date: '2026-12-03', drop: { place: '', section: '' } }), '2026-12-15'), '', 'tapped back to none = no place change');
  assert.deepEqual(bulkEditOf({}), { doc_date: '', shop: null, notes: [], drop: null });
});

// ---- ข้อ 4 (H03): บันทึกหลายใบข้ามใบที่มีคำเตือน
test('H03 bulk save skips every warned row (all duplicate kinds, receipt mismatch, unknown codes); info-only warnings still save', () => {
  const ready = bill({ id: 10 });
  assert.equal(bulkSavable(ready), true);
  for (const code of ['DUPLICATE', 'SAME_IMAGE', 'SAME_DAY_TOTAL', 'RECEIVED_DIFF', 'DATE_DIFFERS', 'SPLIT_SUM', 'SOMETHING_NEW']) {
    const row = bill({ id: 11, warnings: [{ code, message: 'สมมุติ' }] });
    assert.equal(bulkSavable(row), false, code); assert.equal(bulkSaveSkip(row), 'warn', code);
  }
  for (const code of ['NO_REF', 'RECEIVED']) assert.equal(bulkSavable(bill({ warnings: [{ code }] })), true, `${code} is info only`);
  assert.equal(bulkSavable(bill({ warnings: [{ code: 'NO_SHOP' }] })), true, 'NO_SHOP on a bill that already has a shop is stale');
  const rows = [ready, bill({ id: 12, warnings: [{ code: 'DUPLICATE' }] }), bill({ id: 13, total: null }), bill({ id: 14, supplier_key: 'none' }), bill({ id: 15, status: 'saved' }),
    bill({ id: 16, ocr_status: 'queued' }), bill({ id: 17, status: 'void' }), bill({ id: 18, total: 4500, drop_split: [{ ...KK_SK[0] }, { ...KK_SK[1], amount: null }] })];
  assert.deepEqual(rows.filter(bulkSavable).map(row => row.id), [10]);
  assert.deepEqual(bulkSaveSkips(rows), { warn: 1, missing: 3, saved: 2, reading: 1 });
  assert.equal(bulkSkipText(bulkSaveSkips(rows)), 'ข้าม 1 ใบที่มีคำเตือน (เปิดดูทีละใบ) · 3 ใบที่ยังไม่มียอด/ร้าน/วันที่ · 1 ใบที่ AI ยังอ่าน · 2 ใบที่บันทึกอยู่แล้ว');
  assert.equal(bulkSkipText(bulkSaveSkips(rows), { saved: false }), 'ข้าม 1 ใบที่มีคำเตือน (เปิดดูทีละใบ) · 3 ใบที่ยังไม่มียอด/ร้าน/วันที่ · 1 ใบที่ AI ยังอ่าน');
  assert.equal(bulkSkipText(bulkSaveSkips([ready])), '');
});

test('H03 wiring: the button counts only what will be saved, the skip note shows before clicking, the result separates reasons', async () => {
  const desk = await read(DESK);
  assert.match(desk, /const savable = pickedRows\.filter\(bulkSavable\);/);
  assert.match(desk, />บันทึก \{savable\.length\} ใบ<\/button>\n\s+\{skipNote && <span className="pbd-muted pbd-skip-note" role="status">\{skipNote\}<\/span>\}/);
  assert.match(desk, /const skipNote = bulkSkipText\(bulkSaveSkips\(pickedRows\), \{ saved: false \}\);/);
  assert.match(desk, /const skipped = action === 'save' \? bulkSkipText\(bulkSaveSkips\(pickedRows\)\) : '';/);
  assert.doesNotMatch(desk, /ข้าม \$\{skipped\} ใบที่ยังไม่มียอด\/ร้าน\/วันที่ หรือบันทึกอยู่แล้ว/, 'one lumped reason is gone');
});

// ---- ข้อ 2 (H05): ย้อนกลับไม่ลบบิลที่ยังรอ AI
test('H05 back plan: queued/reading fresh bill is kept; read-but-unsaved fresh bill is deleted; anything else only closes', () => {
  for (const ocr of ['queued', 'reading', 'pending']) assert.equal(backPlan(bill({ id: 7, ocr_status: ocr }), 7), 'keep', ocr);
  for (const ocr of ['done', 'failed', 'none']) assert.equal(backPlan(bill({ id: 7, ocr_status: ocr }), 7), 'delete', ocr);
  assert.equal(backPlan(bill({ id: 7, ocr_status: 'queued' }), 8), 'close', 'opened from the list or a batch');
  assert.equal(backPlan(bill({ id: 7, ocr_status: 'done' }), null), 'close');
  assert.equal(backPlan(bill({ id: 7, status: 'saved' }), 7), 'close');
  assert.equal(backPlan(null, 7), 'close');
  assert.match(BACK_LABEL.keep, /เก็บบิลไว้/); assert.match(BACK_LABEL.delete, /ลบ/); assert.doesNotMatch(BACK_LABEL.close, /ลบ|ยกเลิก/);
  assert.match(BACK_KEPT, /ล่าสุด/); assert.equal(BACK_DELETED, 'ยกเลิกบิลแล้ว');
  assert.equal(backFailed('เชื่อมต่อไม่ได้'), 'ยกเลิกไม่สำเร็จ บิลยังอยู่ในรายการ (เชื่อมต่อไม่ได้)');
});

test('H05 wiring: delete waits for the server before "ยกเลิกบิลแล้ว"; failure says the bill is still there; hardware Back uses the same path', async () => {
  const phone = await read(PHONE);
  assert.match(phone, /if \(plan === 'keep'\) setDone\(BACK_KEPT\);/);
  assert.match(phone, /payablesAPI\.remove\(target\.id\)\.then\(\(\) => setDone\(BACK_DELETED\), failure => \{ if \(needsPin\(failure\)\) fail\(failure\); else setError\(backFailed\(message\(failure\)\)\); \}\)/);
  assert.doesNotMatch(phone, /\.catch\(\(\) => \{\}\); setDone\('ยกเลิกบิลแล้ว'\)/, 'no success message before the delete finishes');
  assert.match(phone, /bill \? cancelBill :/, 'phone Back key → cancelBill');
  assert.match(phone, /const removeCard = id =>/); assert.match(phone, /setFreshId\(created\.id\);/);
  assert.equal((phone.match(/setFreshId\(/g) || []).length, 3, 'set on create, cleared on save and on back');
});

// ---- ข้อ 3 (H01): หน้ารอบจ่ายแยกจ่ายแล้ว / ยังต้องจ่าย
test('H01 round numbers: big number = still owed; secondary line only when something is paid; all paid says so', () => {
  const none = roundPay({ total: 600, bill_count: 3, paid_total: 0, unpaid_total: 600, paid_count: 0, unpaid_count: 3 });
  assert.equal(none.owed, 600); assert.equal(none.state, 'none'); assert.equal(none.note, '', 'nothing paid = no extra line');
  const some = roundPay({ total: 5240, bill_count: 4, paid_total: 4740, unpaid_total: 500, paid_count: 3, unpaid_count: 1 });
  assert.equal(some.owed, 500); assert.equal(some.note, 'บันทึกแล้ว 5,240.00 · จ่ายแล้ว 4,740.00 (3 บิล)');
  const all = roundPay({ total: 1500, bill_count: 1, paid_total: 1500, unpaid_total: 0, paid_count: 1, unpaid_count: 0 });
  assert.equal(all.state, 'all'); assert.equal(all.owed, 0); assert.match(all.note, /^จ่ายครบแล้วทั้ง 1 บิล/);
  assert.equal(roundPay({ total: 0, bill_count: 0, paid_total: 0, unpaid_total: 0, paid_count: 0 }).state, 'empty');
  assert.equal(roundPay({ total: 70, bill_count: 1 }).owed, 70, 'old server without unpaid_total: treat as unpaid');
  assert.equal(roundPay(null).owed, 0);
});

test('H01 per shop and per bill: paid + still owed = shop total in satang, also with split portions under a place filter; same rule as the desk', () => {
  const rows = [
    bill({ id: 1, status: 'saved', total: 4500, drop_split: KK_SK, paid_at: '2026-12-15' }),
    bill({ id: 2, status: 'saved', total: 0.1, drop_place: 'sk', drop_section: 'front', paid_at: '2026-12-15' }),
    bill({ id: 3, status: 'saved', total: 0.2, drop_place: 'sk', drop_section: 'central' }),
    bill({ id: 4, status: 'saved', total: 200, supplier_key: 'sm:2', supplier_name: 'ร้านสมมุติ 2', drop_place: 'kk', drop_section: 'front' }),
    bill({ id: 5, status: 'draft', total: 999 }),
  ];
  const shops = groupByShop(rows);
  const one = shops.find(shop => shop.supplier_key === 'sm:1');
  assert.equal(one.total, 4500.3); assert.equal(one.paid_total, 4500.1); assert.equal(one.unpaid_total, 0.2);
  assert.equal(Math.round(one.paid_total * 100) + Math.round(one.unpaid_total * 100), Math.round(one.total * 100));
  assert.equal(shopPayText(one), 'ค้าง 0.20'); assert.equal(shopPayText(shops.find(shop => shop.supplier_key === 'sm:2')), '', 'nothing paid = no extra words');
  assert.equal(shopPayText({ paid_count: 2, unpaid_total: 0 }), 'จ่ายครบแล้ว');
  // ตัวกรองสันกำแพง: server ส่ง drop_amount (ส่วนของที่นี้) → ใช้ส่วน ไม่ใช่ยอดบิล
  const sk = groupByShop(withPortions(filterRows(rows, { ...EMPTY_FILTERS, place: 'sk' }), { ...EMPTY_FILTERS, place: 'sk' }));
  const skOne = sk.find(shop => shop.supplier_key === 'sm:1');
  assert.equal(skOne.total, 1500.3); assert.equal(skOne.paid_total, 1500.1); assert.equal(skOne.unpaid_total, 0.2);
  // หน้าคอม (การ์ดค้างจ่าย) ได้ตัวเลขเดียวกันจากข้อมูลชุดเดียวกัน
  const pays = payTotals(withPortions(filterRows(rows, { ...EMPTY_FILTERS, place: 'sk' }), { ...EMPTY_FILTERS, place: 'sk' }));
  assert.equal(pays.paidTotal, skOne.paid_total); assert.equal(pays.unpaidTotal, skOne.unpaid_total);
  assert.equal(paidRow(rows[0]), true); assert.equal(paidRow(rows[2]), false); assert.equal(paidRow({ ...rows[0], status: 'void' }), false);
});

test('H01 wiring: hero shows still owed; paid bills carry the word "จ่ายแล้ว"; monthly block and the printout show paid / still owed', async () => {
  const phone = await read(PHONE);
  assert.match(phone, /<strong className="pb-round-amount">\{state \? baht\(pay\.owed\) : '…'\}<small>บาท · ยังต้องจ่าย/);
  assert.match(phone, /\{state && pay\.note && <span className="pb-round-paid"/);
  assert.match(phone, /\{paidRow\(row\) && <b className="pb-paid-tag">จ่ายแล้ว · <\/b>\}/, 'a word, not colour alone');
  assert.match(phone, /monthPay\.state === 'some' && ` · จ่ายแล้ว \$\{baht\(monthPay\.paid\)\}/);
  assert.match(phone, /ยอดรวม \{baht\(totals\.total\)\} บาท · จ่ายแล้ว \{baht\(pay\.paid\)\} บาท \(\{pay\.paidCount\} บิล\) · <b>ยังต้องจ่าย \{baht\(pay\.owed\)\} บาท<\/b>/);
  assert.match(phone, /<td>\{paidRow\(row\) \? 'จ่ายแล้ว' : 'ยังไม่จ่าย'\}<\/td>/);
  assert.equal((phone.match(/<th className="pb-num">ยังต้องจ่าย<\/th>/g) || []).length, 2, 'shop table and monthly table');
});

// ---- ข้อ 1 (H11): พิมพ์จากหน้าคอมไม่ว่าง
test('H11 desk print: the desk root is a print-document; non-report parts are hidden; totals print once; light colours stay last', async () => {
  const [desk, deskCss, index] = await Promise.all([read(DESK), read('../src/pages/payables/payables-desk.css'), read('../src/index.css')]);
  assert.match(desk, /<div className="solao pbd print-document" lang="th"/);
  assert.match(index, /\.print-document,\n\s+\.print-document \* \{\n\s+visibility: visible !important;/, 'global print rule shows only .print-document');
  const print = deskCss.slice(deskCss.indexOf('uxfix1 (16 ธ.ค. 2569): พิมพ์หน้าคอม'));
  assert.match(print, /\.solao \.pbd-dialog, \.solao \.pbd-agent, \.solao \.pbd-agent-reason, \.solao \.pbd-leave, \.solao \.pbd-skip-note/);
  assert.match(print, /\.solao \.pbd-table tfoot \{ display: table-row-group; \}/);
  assert.match(print, /\.solao \.pbd-table thead \.pbd-sort \{ display: contents; \}/);
  assert.match(deskCss, /\.solao \.pbd-top \.pbd-row, \.solao \.pbd-filters, \.solao \.pbd-listbar, \.solao \.pbd-panel, \.solao \.pbd-keys, \.solao \.pbd-check/, 'buttons, filters, panel, checkboxes still hidden');
  assert.match(desk, /<tfoot><tr><td className="pbd-check" \/><td colSpan=\{3\}>รวม/, 'the total row lines up with the printed columns');
  const last = deskCss.slice(deskCss.lastIndexOf('@media print'));
  assert.match(last, /\.solao\.pbd \{ --sg-bg: #f7f5f0 !important;/, 'dark theme prints black on white');
});

test('uxfix1b round hero: the per-place line under the "still owed" number says it is saved totals', async () => {
  const src = await read(PHONE);
  assert.match(src, /<span className="pb-round-split">บันทึกแล้ว: \{split\}<\/span>/);
  assert.doesNotMatch(src, /<span className="pb-round-split">\{split\}<\/span>/);
});

test('uxfix1b desk print is denser but readable: one-row summary, shop column gets the room, notes wrap, no print text under 10px, light colours stay last', async () => {
  const css = await read('../src/pages/payables/payables-desk.css');
  const blocks = css.split('@media print').slice(1);
  const dense = blocks.find(block => block.includes('uxfix1b'));
  assert.ok(dense, 'มีชุดพิมพ์แน่นขึ้น');
  assert.match(dense, /\.pbd-stats \{ grid-template-columns: repeat\(5, minmax\(0, 1fr\)\)/);
  assert.match(dense, /\.pbd-table th, \.solao \.pbd-table td \{ width: 1%;[^}]*white-space: nowrap/);
  assert.match(dense, /:nth-child\(3\),\s*\n\s*\.solao \.pbd-table:not\(:has\(\.pbd-check\)\) :is\(thead th, tbody td\):nth-child\(1\) \{ width: auto; white-space: normal; \}/);
  assert.match(dense, /td\.pbd-note \{[^}]*white-space: normal/);
  for (const [, size] of dense.matchAll(/font-size: (\d+(?:\.\d+)?)px/g)) assert.ok(Number(size) >= 10, `font-size ${size}px`);
  assert.match(blocks.at(-1), /--sg-bg: #f7f5f0 !important/, 'ชุดสีสว่างยังเป็นชุดพิมพ์สุดท้าย');
  assert.ok(css.indexOf('uxfix1b') > css.indexOf('.pbd-table thead .pbd-sort { display: contents; }'));
});
