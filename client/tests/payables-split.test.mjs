import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { DROP_PAIRS, addSplitRow, amountOf, applyLines, canSave, choiceBody, dropDetail, dropLabel, fillRemainder, formBody, formOf, groupByShop, hasPortions, helperLines,
  linesRemainder, multiReady, pairsFor, pickedPairs, portionText, readDropMemory, rememberDrop, removeSplitRow, setSplitRow, splitAddsUp, splitMatches, splitPortion, splitSaveReason,
  splitStatus, splitTag, splitText, startSplit, toSingle, togglePair } from '../src/pages/payables/payables-logic.js';
import { EMPTY_FILTERS, bulkEditOf, bulkEditSummary, bulkSavable, deskDrop, deskTotals, filterRows, historyLine, payTotals, shopSummary, toCsv,
  withPortions } from '../src/pages/payables/payables-desk-logic.js';

// เจ้าของ (16 ธ.ค. 2569): "ปัญหาคือใน 1 บิลสินค้าเก็บหลายที่" → "แบบที่ 1 แบ่งยอดในบิลเดียว"
const read = path => readFile(new URL(path, import.meta.url), 'utf8');
const KK_SK = [{ place: 'kk', section: 'production', amount: 3000 }, { place: 'sk', section: 'front', amount: 1500 }];
const SPLIT_BILL = { id: 1, supplier_key: 'sm:1', supplier_name: 'ร้านหนึ่ง', status: 'saved', doc_date: '2026-12-03', doc_ref: 'A-1', total: 4500, drop_place: null, drop_section: null,
  drop_split: KK_SK, paid_at: '2026-12-05', ocr_status: 'done', warnings: [], source: 'app' };
const form = (rows, total = '4500') => ({ ...formOf({ ...SPLIT_BILL, status: 'draft', paid_at: undefined }), total, drop_split: rows });

test('editor maths: live line in satang (short / over / complete), empty and wrong rows, no total yet', () => {
  assert.deepEqual(splitStatus(form([{ place: 'kk', section: 'production', amount: '3,000' }, { place: 'sk', section: 'front', amount: '1400' }])),
    { state: 'short', sum: 4400, diff: 100, line: 'รวม 4,400.00 / ยอดบิล 4,500.00 · ขาด 100.00' });
  assert.equal(splitStatus(form([{ place: 'kk', section: 'production', amount: '3000' }, { place: 'sk', section: 'front', amount: '1600' }])).line, 'รวม 4,600.00 / ยอดบิล 4,500.00 · เกิน 100.00');
  assert.equal(splitStatus(form([{ place: 'kk', section: 'production', amount: '0.1' }, { place: 'sk', section: 'front', amount: '0.2' }], '0.30')).state, 'ok', '0.1 + 0.2 = 0.30');
  assert.equal(splitStatus(form([{ place: 'kk', section: 'production', amount: '1000.10' }, { place: 'sk', section: 'front', amount: '3499.90' }])).line,
    'รวม 4,500.00 / ยอดบิล 4,500.00 · ครบ');
  assert.match(splitStatus(form([{ place: 'kk', section: 'production', amount: '3000' }, { place: 'sk', section: 'front', amount: '' }])).line, /ยังไม่ใส่ยอด 1 ที่/);
  assert.equal(splitStatus(form([{ place: 'kk', section: 'production', amount: '12o' }, { place: 'sk', section: 'front', amount: '1' }])).state, 'bad');
  assert.equal(splitStatus(form([{ place: 'kk', section: 'production', amount: '0' }, { place: 'sk', section: 'front', amount: '1' }])).state, 'bad', 'zero is not an amount');
  assert.equal(splitStatus(form(KK_SK.map(row => ({ ...row, amount: '1' })), '')).state, 'nototal');
});

test('fill the remainder: total minus the other rows (satang), VAT/discount absorbed; nothing left or bad input = unchanged', () => {
  const start = form([{ place: 'kk', section: 'production', amount: '3,000.10' }, { place: 'sk', section: 'front', amount: '' }]);
  assert.equal(fillRemainder(start, 1).drop_split[1].amount, '1499.90');
  assert.equal(splitStatus(fillRemainder(start, 1)).state, 'ok');
  const full = form([{ place: 'kk', section: 'production', amount: '4500' }, { place: 'sk', section: 'front', amount: '' }]);
  assert.equal(fillRemainder(full, 1), full, 'nothing left');
  const bad = form([{ place: 'kk', section: 'production', amount: 'abc' }, { place: 'sk', section: 'front', amount: '' }]);
  assert.equal(fillRemainder(bad, 1), bad);
  assert.equal(fillRemainder(form(start.drop_split, ''), 1).drop_split[1].amount, '', 'no bill total yet');
});

test('rows: start from the single place, add up to six without repeats, remove down to one = back to one place, back to single keeps the first pair', () => {
  const single = { ...formOf({ ...SPLIT_BILL, drop_split: null, drop_place: 'sk', drop_section: 'central' }) };
  const started = startSplit(single);
  assert.deepEqual(started.drop_split.map(row => [row.place, row.section, row.amount]), [['sk', 'central', ''], ['kk', 'production', '']]);
  assert.deepEqual([started.drop_place, started.drop_section], ['', '']);
  let many = started;
  for (let i = 0; i < 10; i += 1) many = addSplitRow(many);
  assert.equal(many.drop_split.length, 6); assert.equal(new Set(many.drop_split.map(row => `${row.place}:${row.section}`)).size, 6);
  assert.deepEqual(pairsFor(started.drop_split, 0).map(pair => pair.label), DROP_PAIRS.filter(pair => !(pair.place === 'kk' && pair.section === 'production')).map(pair => pair.label));
  const back = removeSplitRow(started, 0);
  assert.deepEqual([back.drop_split, back.drop_place, back.drop_section], [null, 'kk', 'production'], 'one row left = one place');
  assert.deepEqual([toSingle(started).drop_split, toSingle(started).drop_place, toSingle(started).drop_section], [null, 'sk', 'central']);
  assert.equal(setSplitRow(started, 1, { amount: '9' }).drop_split[1].amount, '9');
});

test('save is blocked with the reason while the split is incomplete or unequal; total and split go in the same request', () => {
  const short = form([{ place: 'kk', section: 'production', amount: '3000' }, { place: 'sk', section: 'front', amount: '1400' }]);
  assert.equal(canSave(short), false); assert.equal(splitSaveReason(short), 'แบ่งหลายที่รวม 4,400.00 ไม่เท่ายอดบิล 4,500.00 (ขาด 100.00)');
  assert.equal(splitSaveReason(form([{ place: 'kk', section: 'production', amount: '3000' }, { place: 'sk', section: 'front', amount: '' }])), 'แบ่งหลายที่: ใส่ยอดให้ครบทุกที่ก่อนบันทึก');
  const ok = form([{ place: 'kk', section: 'production', amount: '3,000' }, { place: 'sk', section: 'front', amount: '1500.00' }]);
  assert.equal(canSave(ok), true); assert.equal(splitSaveReason(ok), '');
  const body = formBody(ok, 'saved');
  assert.equal(body.total, 4500); assert.deepEqual(body.drop_split, KK_SK); assert.ok(!('drop_place' in body), 'no single place with a split');
  assert.deepEqual(formBody(short, 'draft').drop_split, [KK_SK[0], { ...KK_SK[1], amount: 1400 }], 'drafts keep what was typed');
  assert.deepEqual(formBody(form([{ place: 'kk', section: 'production', amount: '' }, { place: 'sk', section: 'front', amount: 'x' }]), 'draft').drop_split.map(row => row.amount), [null, null]);
  // บิลที่แบ่งอยู่: กลับเป็นที่เดียว = ส่งที่เดียว (server ล้างการแบ่ง) · ล้างทั้งหมด = drop_split null · บิลไม่เคยแบ่ง = เหมือนเดิม
  const opened = formOf(SPLIT_BILL);
  assert.deepEqual(opened.drop_split, [{ place: 'kk', section: 'production', amount: '3000.00' }, { place: 'sk', section: 'front', amount: '1500.00' }]);
  assert.equal(opened.had_split, true);
  const single = formBody(toSingle(opened), 'saved');
  assert.deepEqual([single.drop_place, single.drop_section, 'drop_split' in single], ['kk', 'production', false]);
  assert.equal(formBody({ ...opened, drop_split: null, drop_place: '', drop_section: '' }, 'saved').drop_split, null);
  const plain = formBody(formOf({ ...SPLIT_BILL, drop_split: null, drop_place: 'kk', drop_section: 'front' }), 'saved');
  assert.deepEqual([plain.drop_place, 'drop_split' in plain], ['kk', false], 'one-place bill: body as before');
});

test('line helper: pick a row per line, rows get the sums; un-picking empties the row; the remainder (VAT) is shown for "fill the remainder"', () => {
  const lines = [{ line_no: 1, bill_text: 'แป้ง', amount: 1000 }, { line_no: 2, bill_text: 'น้ำตาล', amount: 1800.5 }, { line_no: 3, bill_text: 'ไข่', amount: 1400 },
    { line_no: 4, bill_text: 'หมายเหตุ', amount: null }];
  assert.equal(helperLines(lines).length, 3);
  const start = form([{ place: 'kk', section: 'production', amount: '' }, { place: 'sk', section: 'front', amount: '' }], '4500');
  const picked = applyLines(start, lines, { 1: 'kk:production', 2: 'kk:production', 3: 'sk:front' });
  assert.deepEqual(picked.drop_split.map(row => row.amount), ['2800.50', '1400.00']);
  assert.equal(linesRemainder(lines, '4500'), 299.5, 'VAT/discount the lines do not cover');
  assert.equal(splitStatus(fillRemainder(picked, 1)).state, 'ok', 'remainder absorbed by one row');
  const unpicked = applyLines(picked, lines, { 1: 'kk:production', 2: 'kk:production' }, ['sk:front']);
  assert.deepEqual(unpicked.drop_split.map(row => row.amount), ['2800.50', '']);
  assert.equal(linesRemainder(lines, ''), null);
});

test('phone dialog "หลายที่": tick two or more pairs → created as a split with empty amounts; not remembered as the default', () => {
  let picked = [];
  picked = togglePair(picked, DROP_PAIRS[0]); assert.equal(multiReady(picked), false);
  picked = togglePair(picked, DROP_PAIRS[4]); assert.equal(multiReady(picked), true);
  assert.deepEqual(pickedPairs(picked).map(pair => pair.label), ['คันคลอง–ผลิต', 'สันกำแพง–หน้าร้าน']);
  assert.deepEqual(choiceBody({ split: pickedPairs(picked) }), { drop_split: [{ place: 'kk', section: 'production', amount: null }, { place: 'sk', section: 'front', amount: null }] });
  assert.deepEqual(choiceBody({ place: 'kk', section: 'front' }), { drop_place: 'kk', drop_section: 'front' }, 'one place: as before');
  assert.deepEqual(choiceBody(null), {});
  assert.deepEqual(togglePair(picked, DROP_PAIRS[0]), ['sk:front']);
  const memory = readDropMemory(JSON.stringify({ last: { place: 'kk', section: 'front' } }));
  assert.equal(rememberDrop(memory, 'sm:1', { split: pickedPairs(picked) }), memory, 'a split is never stored as the device default');
});

test('labels: tag "หลายที่ (2)", rows with amounts, portion under a place filter, totals by portion', () => {
  assert.equal(splitTag(SPLIT_BILL), 'หลายที่ (2)'); assert.equal(dropLabel(SPLIT_BILL), 'หลายที่ (2)'); assert.equal(deskDrop(SPLIT_BILL), 'หลายที่ (2)');
  assert.equal(splitText(KK_SK), 'คันคลอง–ผลิต 3,000.00 / สันกำแพง–หน้าร้าน 1,500.00');
  assert.equal(dropDetail(SPLIT_BILL), 'หลายที่ (2): คันคลอง–ผลิต 3,000.00 / สันกำแพง–หน้าร้าน 1,500.00');
  assert.equal(splitText([{ place: 'kk', section: 'front', amount: null }]), 'คันคลอง–หน้าร้าน ยังไม่ใส่ยอด');
  assert.equal(dropLabel({ drop_place: 'kk', drop_section: 'front' }), 'คันคลอง · หน้าร้าน');
  const portion = { ...SPLIT_BILL, drop_amount: 3000 };
  assert.equal(portionText(portion), 'ส่วนของที่นี้ 3,000.00 จากบิล 4,500.00');
  assert.equal(portionText({ ...SPLIT_BILL, total: null, drop_amount: null }), 'ส่วนของที่นี้ ยังไม่ใส่ยอด', 'draft without a total: no empty "from bill"'); assert.equal(portionText(SPLIT_BILL), '', 'no filter = no portion line');
  assert.equal(portionText({ id: 2, total: 50, drop_place: 'kk', drop_section: 'front', drop_amount: 50 }), '', 'one-place bills show their total as before');
  assert.equal(amountOf(portion), 3000); assert.equal(amountOf(SPLIT_BILL), 4500);
  assert.equal(hasPortions([portion]), true); assert.equal(hasPortions([SPLIT_BILL]), false);
  const shops = groupByShop([portion, { ...SPLIT_BILL, id: 2, total: 200, drop_split: null, drop_place: 'kk', drop_section: 'front', drop_amount: 200 }]);
  assert.equal(shops[0].total, 3200, 'round shop totals use the portion');
});

test('desk filters: same-row rule, "none" never matches a split, portions in totals, per shop and unpaid; no place filter = as before', () => {
  const rows = [SPLIT_BILL, { ...SPLIT_BILL, id: 2, total: 200, drop_split: null, drop_place: 'kk', drop_section: 'front', paid_at: undefined },
    { ...SPLIT_BILL, id: 3, total: 70, drop_split: null, paid_at: undefined }];
  const ids = filters => filterRows(rows, { ...EMPTY_FILTERS, ...filters }).map(row => row.id);
  assert.deepEqual(ids({ place: 'kk' }), [1, 2]); assert.deepEqual(ids({ place: 'sk' }), [1]);
  assert.deepEqual(ids({ place: 'kk', section: 'front' }), [2], 'kk is production in the split: not the same row');
  assert.deepEqual(ids({ place: 'sk', section: 'front' }), [1]); assert.deepEqual(ids({ place: 'none' }), [3]);
  assert.deepEqual(ids({ place: 'kk', section: 'none' }), []);
  assert.equal(splitMatches(rows[1], 'kk'), null, 'not split: the old rule decides');
  assert.equal(splitPortion(SPLIT_BILL, 'sk', 'front'), 1500); assert.equal(splitPortion(SPLIT_BILL, 'kk', 'front'), null);
  const kk = withPortions(filterRows(rows, { ...EMPTY_FILTERS, place: 'kk' }), { place: 'kk', section: 'all' });
  assert.deepEqual(kk.map(row => row.drop_amount), [3000, 200]);
  assert.equal(deskTotals(kk).savedTotal, 3200);
  assert.deepEqual([payTotals(kk).paidTotal, payTotals(kk).unpaidTotal], [3000, 200], 'paid follows the bill, money is the portion');
  assert.equal(shopSummary(kk)[0].savedTotal, 3200);
  const all = withPortions(filterRows(rows, EMPTY_FILTERS), { place: 'all', section: 'all' });
  assert.ok(all.every(row => !('drop_amount' in row))); assert.equal(deskTotals(all).savedTotal, 4770);
});

test('desk bulk: saving skips splits that do not add up; setting one place says it replaces the split on N bills', () => {
  assert.equal(bulkSavable({ ...SPLIT_BILL, status: 'draft', paid_at: undefined }), true);
  assert.equal(bulkSavable({ ...SPLIT_BILL, status: 'draft', paid_at: undefined, total: 4600 }), false);
  assert.equal(bulkSavable({ ...SPLIT_BILL, status: 'draft', paid_at: undefined, drop_split: [KK_SK[0], { ...KK_SK[1], amount: null }] }), false);
  assert.equal(splitAddsUp({ total: '4500.00', drop_split: [{ ...KK_SK[0], amount: 3000.1 }, { ...KK_SK[1], amount: 1499.9 }] }), true);
  const rows = [SPLIT_BILL, { ...SPLIT_BILL, id: 2, drop_split: null, drop_place: 'kk', drop_section: 'front' }];
  const plan = bulkEditSummary(bulkEditOf({ drop: { place: 'sk', section: 'central' } }), rows);
  assert.equal(plan.send, 2); assert.equal(plan.replaced, 1);
  assert.match(plan.text, /แทนการแบ่งหลายที่เดิมใน 1 ใบ/);
  assert.doesNotMatch(bulkEditSummary(bulkEditOf({ drop: { place: 'sk', section: 'central' } }), [rows[1]]).text, /แบ่งหลายที่/);
});

test('CSV: one row per bill, place "หลายที่" for split bills, a split-text column, and a portion column only under a place filter', () => {
  const rows = [SPLIT_BILL, { ...SPLIT_BILL, id: 2, total: 200, drop_split: null, drop_place: 'kk', drop_section: 'front' }];
  const csv = toCsv(rows).split('\r\n');
  assert.match(csv[0], /,ที่ลงของ,ส่วน,แบ่งหลายที่$/); assert.equal(csv.length, 4, 'header + 2 rows + trailing');
  assert.match(csv[1], /,หลายที่,,"คันคลอง–ผลิต 3,000\.00 \/ สันกำแพง–หน้าร้าน 1,500\.00"$/);
  assert.match(csv[2], /,คันคลอง,หน้าร้าน,$/);
  const filtered = toCsv(withPortions(rows, { place: 'kk', section: 'all' }), { portion: true }).split('\r\n');
  assert.match(filtered[0], /,แบ่งหลายที่,ส่วนของที่ที่กรอง$/);
  assert.match(filtered[1], /,3000\.00$/); assert.match(filtered[2], /,200\.00$/);
  assert.match(filtered[1], /^2026-12-03,ร้านหนึ่ง,A-1,4500\.00,/, 'the bill total column stays the full total');
});

test('history reads like a sentence for every split change', () => {
  const line = changes => historyLine({ action: 'update', actor_kind: 'pin', changes, created_at: '2026-12-16T03:00:00Z' }, '2026-12-16').what;
  assert.equal(line({ drop_split: [null, KK_SK] }), 'แบ่งที่ลงของ: คันคลอง–ผลิต 3,000.00 / สันกำแพง–หน้าร้าน 1,500.00');
  assert.equal(line({ drop_split: [KK_SK, [KK_SK[0], { ...KK_SK[1], amount: 1600 }]] }),
    'แก้แบ่งที่ลงของ: คันคลอง–ผลิต 3,000.00 / สันกำแพง–หน้าร้าน 1,500.00 → คันคลอง–ผลิต 3,000.00 / สันกำแพง–หน้าร้าน 1,600.00');
  assert.equal(line({ drop_place: [null, 'sk'], drop_section: [null, 'central'], drop_split: [KK_SK, null] }),
    'แก้ที่ลงของ แบ่งหลายที่ คันคลอง–ผลิต 3,000.00 / สันกำแพง–หน้าร้าน 1,500.00 → สันกำแพง · ส่วนกลาง');
  assert.equal(line({ drop_place: ['sk', null], drop_section: ['central', null], drop_split: [null, KK_SK] }),
    'แก้ที่ลงของ สันกำแพง · ส่วนกลาง → แบ่งหลายที่ คันคลอง–ผลิต 3,000.00 / สันกำแพง–หน้าร้าน 1,500.00');
  assert.equal(line({ drop_split: [KK_SK, null] }), 'แก้ที่ลงของ แบ่งหลายที่ คันคลอง–ผลิต 3,000.00 / สันกำแพง–หน้าร้าน 1,500.00 → ยังไม่ระบุ');
  assert.equal(line({ total: [4500, 4600], drop_split: [KK_SK, [KK_SK[0], { ...KK_SK[1], amount: 1600 }]] }).startsWith('แก้ยอดรวม 4,500.00 → 4,600.00 · แก้แบ่งที่ลงของ'), true);
  assert.equal(line({ drop_place: ['kk', 'sk'], drop_section: ['front', 'front'] }), 'แก้ที่ลงของ คันคลอง · หน้าร้าน → สันกำแพง · หน้าร้าน', 'one-place history unchanged');
  const made = historyLine({ action: 'create', actor_kind: 'pin', changes: { source: 'app', shop: 'ร้านหนึ่ง', doc_date: '2026-12-10', drop_split: KK_SK.map(row => ({ ...row, amount: null })) } }, '2026-12-16');
  assert.equal(made.what, 'สร้างบิล · ร้านหนึ่ง · 10 ธ.ค. 2569 · แบ่งที่ลงของ: คันคลอง–ผลิต ยังไม่ใส่ยอด / สันกำแพง–หน้าร้าน ยังไม่ใส่ยอด');
});

test('wiring: phone form and desk panel share one editor; the editor only uses shared logic; the dialog offers "หลายที่"; filtered totals are labelled', async () => {
  const [phone, desk, editor, css] = await Promise.all([read('../src/pages/payables/Payables.jsx'), read('../src/pages/payables/PayablesDesk.jsx'),
    read('../src/pages/payables/payables-split.jsx'), read('../src/pages/payables/payables.css')]);
  assert.match(editor, /from '\.\/payables-logic'/); assert.doesNotMatch(editor, /payables-desk-logic|payables-agent-logic/, 'the phone bundle never pulls desk logic');
  assert.doesNotMatch(phone, /payables-desk-logic/);
  for (const page of [phone, desk]) {
    assert.match(page, /import \{ SplitEditor \} from '\.\/payables-split'/);
    assert.match(page, /<SplitEditor form=\{form\} lines=\{bill\.lines\}/);
    assert.match(page, /startSplit\(current\)/);
    // uxfix1 (16 ธ.ค. 69): มือถือแสดง formProblem(form) (= ที่ลงของครึ่งๆ / ยอดผิดรูปแบบ / splitSaveReason) — หน้าคอมยังเรียก splitSaveReason ตรงๆ
    assert.match(page, /splitSaveReason\(form\)|formProblem\(form\)/, 'the reason save is blocked is shown');
  }
  assert.match(editor, /เติมยอดที่เหลือ/); assert.match(editor, /กลับเป็นที่เดียว/); assert.match(editor, /aria-live="polite"/);
  assert.match(phone, /pickedPairs\(ask\.picked\)/); assert.match(phone, /if \(drop && !multi\) saveDropMemory/, '"หลายที่" is not remembered');
  assert.match(phone, /portionText\(row\)/); assert.match(phone, /PORTION_NOTE/);
  assert.match(desk, /withPortions\(filterRows\(rows \|\| \[\], filters\), filters\)/); assert.match(desk, /PORTION_NOTE/);
  assert.match(css, /@media \(max-width: 480px\)[\s\S]*\.pb-split-row/, 'rows fold at phone width');
  assert.doesNotMatch(css.slice(css.indexOf('แบ่งหลายที่ (16 ธ.ค. 2569)')), /#[0-9a-f]{3,6}\b/i, 'theme colours only (light and dark)');
});
