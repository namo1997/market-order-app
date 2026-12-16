import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { catalogShops, deskStateLabel, deskStatus, longRange, DUPLICATE_CODES, EMPTY_FILTERS, INFO_WARNINGS, MAX_RANGE_DAYS, MAX_SHOP_RANGE_DAYS, RANGE_PRESETS, csvName, filterRows, isDuplicate, listQuery, longRangeShop, mergeShops,
  presetRange, rangeError, readView, receivingDoc, rowWarnings, viewToStore, warnCounts, warningBillId } from '../src/pages/payables/payables-desk-logic.js';

// 15 ธ.ค. 2569 รอบ 4: บิลซ้ำ 3 แบบ เปิดบิลอีกใบได้ · ใบรับของยอดไม่ตรง · "ทั้งปีของร้านนี้" (ร้านเดียวย้อนได้ 366 วัน)
const read = path => readFile(new URL(path, import.meta.url), 'utf8');
const today = '2026-12-15';
const row = (id, warnings, extra = {}) => ({ id, supplier_key: 'sm:1', supplier_name: 'น้ำแข็ง', doc_date: '2026-12-02', total: 10, status: 'draft', ocr_status: 'done', warnings, ...extra });

test('payables desk duplicates: every duplicate kind is "บิลซ้ำ" (filter + red mark); a receiving mismatch is a warning, a match stays information', () => {
  assert.deepEqual(DUPLICATE_CODES, ['DUPLICATE', 'SAME_IMAGE', 'SAME_DAY_TOTAL']);
  assert.deepEqual(INFO_WARNINGS, ['NO_REF', 'RECEIVED'], 'same rule as the server autoSaveAllowed');
  const list = [
    row(1, [{ code: 'SAME_IMAGE', bill_id: 7, message: 'รูปเดียวกับบิล #7' }]),
    row(2, [{ code: 'SAME_DAY_TOTAL', bill_id: 8, message: 'อาจซ้ำกับบิล #8' }]),
    row(3, [{ code: 'DUPLICATE', bill_id: 9, message: 'บิลซ้ำ?' }]),
    row(4, [{ code: 'RECEIVED_DIFF', document_id: 5, message: 'ยอดไม่ตรงใบรับ #5' }]),
    row(5, [{ code: 'RECEIVED', document_id: 5, message: 'บิลนี้รับของแล้วในใบรับ #5 ยอดตรงกัน' }]),
    row(6, [{ code: 'SAME_IMAGE', bill_id: 7 }], { ocr_status: 'queued' }),
  ];
  assert.deepEqual(list.filter(isDuplicate).map(r => r.id), [1, 2, 3]);
  assert.deepEqual(filterRows(list, { ...EMPTY_FILTERS, warn: 'dup' }).map(r => r.id), [1, 2, 3]);
  assert.deepEqual(rowWarnings(list[3]).map(w => w.code), ['RECEIVED_DIFF']);
  assert.deepEqual(rowWarnings(list[4]), []);
  assert.deepEqual(warnCounts(list), { any: 4, dup: 3 }, 'a bill the AI is still reading is not counted');
});

test('payables desk duplicates: the other bill id and the receiving document link', () => {
  assert.equal(warningBillId({ code: 'SAME_IMAGE', bill_id: 7 }, 3), 7);
  assert.equal(warningBillId({ code: 'DUPLICATE', bill_id: '12' }, 3), 12);
  for (const bad of [undefined, null, 0, -1, 1.5, 'x', '7; drop', Number.MAX_SAFE_INTEGER + 2]) assert.equal(warningBillId({ bill_id: bad }, 3), null, String(bad));
  assert.equal(warningBillId({ bill_id: 3 }, 3), null, 'never points at itself');
  assert.deepEqual(receivingDoc({ code: 'RECEIVED_DIFF', document_id: 812, doc_date: '2026-12-09', total: 980.5 }),
    { id: 812, href: '/admin/receiving/812', label: 'เปิดใบรับ #812 (9 ธ.ค. 2569 · ยอด 980.50) ในแท็บใหม่' });
  assert.deepEqual(receivingDoc({ code: 'RECEIVED', document_id: 312 }), { id: 312, href: '/admin/receiving/312', label: 'เปิดใบรับ #312 ในแท็บใหม่' }, 'warnings saved before stage 4 only had the id');
  assert.equal(receivingDoc({ code: 'RECEIVED', document_id: '../x' }), null);
  assert.equal(receivingDoc({ code: 'DUPLICATE', document_id: 5 }), null);
});

test('payables desk long range: one real shop may look back 366 days; all shops / unknown shop stay at 62; the request carries supplier_key only when long', () => {
  assert.equal(MAX_RANGE_DAYS, 62); assert.equal(MAX_SHOP_RANGE_DAYS, 366);
  const year = presetRange('shopYear', today);
  assert.deepEqual(year, { from: '2025-12-16', to: '2026-12-15' }, '365 days up to today');
  assert.match(rangeError(year.from, year.to), /62 วัน \(เลือกร้านเดียวดูได้ถึง 366 วัน\)/);
  assert.match(rangeError(year.from, year.to, 'none'), /62 วัน/, 'the "no shop yet" filter is not one shop');
  assert.equal(rangeError(year.from, year.to, 'sm:4'), '');
  assert.equal(rangeError('2025-12-14', '2026-12-15', 'pg:2'), '', '366 days');
  assert.match(rangeError('2025-12-13', '2026-12-15', 'sm:4'), /366 วัน/);
  assert.equal(longRangeShop(year, 'sm:4'), 'sm:4');
  assert.equal(longRangeShop(year, ''), '');
  assert.equal(longRangeShop({ from: '2026-12-01', to: '2026-12-15' }, 'sm:4'), '', 'a normal range loads every shop (switching shops needs no reload)');
  assert.equal(longRangeShop({ from: '2025-12-01', to: '2026-12-15' }, 'sm:4'), '', 'too long even for one shop');
  assert.deepEqual(listQuery({ from: '2026-12-01', to: '2026-12-15' }), { from: '2026-12-01', to: '2026-12-15' });
  assert.deepEqual(listQuery(year, 'sm:4'), { ...year, supplier_key: 'sm:4' });
  assert.ok(RANGE_PRESETS.find(item => item.value === 'shopYear')?.needsShop);
  assert.deepEqual(mergeShops([{ key: 'sm:2', name: 'ผัก' }], [{ key: 'sm:1', name: 'น้ำแข็ง' }, { key: 'sm:2', name: 'ผัก' }]), [{ key: 'sm:1', name: 'น้ำแข็ง' }, { key: 'sm:2', name: 'ผัก' }]);
  assert.equal(csvName('2025-12-16', '2026-12-15', 'พิสมัย/ปลา สด'), 'วางบิลเจ้าหนี้_2025-12-16_2026-12-15_พิสมัย-ปลา-สด.csv');
  assert.equal(csvName('2026-12-01', '2026-12-15'), 'วางบิลเจ้าหนี้_2026-12-01_2026-12-15.csv');
});

test('payables desk long range: the remembered view is checked on the way back', () => {
  const base = { range: {}, sort: { key: 'doc_date', dir: 'desc' }, view: 'bills' };
  const shopYear = readView(viewToStore({ ...base, preset: 'shopYear', filters: { ...EMPTY_FILTERS, shop: 'sm:4' } }), today);
  assert.equal(shopYear.preset, 'shopYear'); assert.deepEqual(shopYear.range, presetRange('shopYear', today)); assert.equal(shopYear.filters.shop, 'sm:4');
  assert.equal(viewToStore({ ...base, preset: 'shopYear', filters: { ...EMPTY_FILTERS, shop: '' } }), null, 'shop cleared while on the year = not stored (the page shows the error)');
  assert.equal(readView(JSON.stringify({ preset: 'shopYear', filters: { shop: '' } }), today).preset, 'round');
  assert.equal(readView(JSON.stringify({ preset: 'shopYear', filters: { shop: 'none' } }), today).preset, 'round');
  assert.equal(readView(JSON.stringify({ preset: 'shopYear', filters: { shop: "sm:1' OR 1" } }), today).preset, 'round');
  const custom = { preset: 'custom', range: { from: '2026-01-01', to: '2026-12-01' } };
  assert.equal(readView(JSON.stringify({ ...custom, filters: { shop: 'pg:9' } }), today).preset, 'custom', 'a long custom range with one shop reads back');
  assert.deepEqual(readView(JSON.stringify({ ...custom, filters: { shop: 'pg:9' } }), today).range, custom.range);
  assert.equal(readView(JSON.stringify(custom), today).preset, 'round', 'without a shop it falls back');
  assert.equal(viewToStore({ ...base, ...custom, filters: { ...EMPTY_FILTERS } }), null);
  assert.ok(viewToStore({ ...base, ...custom, filters: { ...EMPTY_FILTERS, shop: 'pg:9' } }));
});

test('payables desk page wiring (stage 4): open the other bill through the guard, deleted bills read-only, long range reloads per shop', async () => {
  const page = await read('../src/pages/payables/PayablesDesk.jsx');
  assert.match(page, /onClick=\{\(\) => onOpenBill\(other\)\}>เปิดบิล #\{other\}<\/button>/);
  assert.match(page, /onStay=\{\(\) => setLeave\(null\)\} onOpenBill=\{openBill\} \/>/, 'the panel opens other bills with the unsaved-edit guard');
  assert.match(page, /<a className="pbd-link" href=\{doc\.href\} target="_blank" rel="noopener noreferrer"/);
  assert.match(page, /const gone = bill\?\.status === 'void';/);
  assert.match(page, /\{!gone && <div className="pbd-row pbd-panel-actions">/, 'no save/delete on a deleted bill');
  assert.match(page, /\{!gone && <div className="pbd-form">/);
  assert.match(page, /const badRange = rangeError\(range\.from, range\.to, filters\.shop\);/);
  assert.match(page, /const longShop = longRangeShop\(range, filters\.shop\);/);
  assert.match(page, /\}, \[range, roundKey, longShop, fail\]\);/, 'switching shop during a long range reloads');
  assert.match(page, /const rows = loadedKey === queryKey \? loadedRows : null;/, 'rows of another range or shop are never shown');
  assert.match(page, /if \(seq === loadSeq\.current\) \{ setLoadedKey\(/, 'the load-order guard covers the key too');
  assert.match(page, /disabled=\{item\.needsShop && !SHOP_KEY_RE\.test\(filters\.shop\)\}/);
  assert.match(page, /rows === null \? <p className=\{badRange \? 'pbd-range-error' : 'pbd-muted'\} role=\{badRange \? 'alert' : undefined\}>\{badRange \|\| 'กำลังโหลด…'\}<\/p>/);
  const css = await read('../src/pages/payables/payables-desk.css');
  assert.match(css, /\.solao \.pbd-gone \{/);
  for (const file of ['../src/pages/payables/PayablesDesk.jsx', '../src/pages/payables/payables-desk-logic.js']) {
    assert.doesNotMatch(await read(file), /[\uFEFF\u00A0\u2028\u2029]/, `${file} has no BOM or irregular whitespace`);
  }
});

// รอบ 5 (15 ธ.ค. 2569 ตรวจหน้าคอมกับหลังบ้านจำลอง): ตัวเลือกร้านตอนช่วงยาว · บิลที่ลบขึ้น "ลบแล้ว" · ลิงก์ใบรับไม่พูดซ้ำ
test('payables desk stage 5: long-range shop choices come from the shop register; a deleted bill is "ลบแล้ว"', () => {
  assert.equal(longRange(presetRange('shopYear', today)), true);
  assert.equal(longRange({ from: '2026-10-01', to: '2026-12-02' }), false, '62 days is a normal range');
  assert.equal(longRange({ from: '2026-10-01', to: '2026-12-03' }), true, 'long even without a shop (the error state still needs every shop)');
  for (const bad of [null, {}, { from: '2026-12-05', to: '2026-12-01' }, { from: 'x', to: '2026-12-01' }]) assert.equal(longRange(bad), false, JSON.stringify(bad));
  assert.deepEqual(catalogShops({ recent: [{ supplier_key: 'sm:2', name: ' ข ' }], items: [{ supplier_key: 'pg:9', name: 'ก' }, { supplier_key: 'none', name: 'ยังไม่รู้ร้าน' },
    { supplier_key: "sm:1' OR 1", name: 'x' }, { supplier_key: 'sm:3', name: '' }, null] }), [{ key: 'sm:2', name: 'ข' }, { key: 'pg:9', name: 'ก' }]);
  assert.deepEqual(catalogShops(null), []); assert.deepEqual(catalogShops({ items: 'x' }), []);
  assert.deepEqual(mergeShops(mergeShops(catalogShops({ items: [{ supplier_key: 'sm:2', name: 'ข' }] }), [{ key: 'sm:7', name: 'ร้านเคยเห็น' }]), []).map(shop => shop.key), ['sm:2', 'sm:7'],
    'the register and the shops seen are merged (the dropdown stays usable if the register fails)');
  const gone = { id: 20, status: 'void', ocr_status: 'done', supplier_key: 'sm:1' };
  assert.equal(deskStatus(gone), 'void');
  assert.equal(deskStateLabel(gone, () => 'ยังไม่บันทึก'), 'ลบแล้ว');
  assert.equal(deskStateLabel({ status: 'draft' }, () => 'ยังไม่บันทึก'), 'ยังไม่บันทึก');
  assert.equal(deskStatus({ status: 'saved', ocr_status: 'done' }), 'saved');
});

test('payables desk stage 5 wiring: shop register in long ranges, deleted-bill chip, short receiving link', async () => {
  const page = await read('../src/pages/payables/PayablesDesk.jsx');
  assert.match(page, /const longMode = longRange\(range\);/);
  assert.match(page, /if \(!authed \|\| !longMode \|\| catalog !== null\) return undefined;/, 'the register loads once, only when a long range is shown');
  assert.match(page, /payablesAPI\.suppliers\(''\)\.then\(result => \{ if \(alive\) setCatalog\(catalogShops\(result\)\); \}\)/);
  assert.match(page, /if \(needsPin\(failure\)\) \{ fail\(failure\); return; \} setCatalog\(\[\]\);/, '401/403 go through fail; other failures keep the shops seen');
  assert.match(page, /longMode \? mergeShops\(mergeShops\(catalog \|\| \[\], knownShops\), shopOptions\(rows \|\| \[\]\)\) : shopOptions\(rows \|\| \[\]\)/, 'normal ranges keep the shops of the loaded rows');
  assert.match(page, /<option value="">\{longMode \? 'ทุกร้าน \(ดูได้ไม่เกิน 62 วัน\)' : `ทุกร้าน \(\$\{shopList\.length\}\)`\}<\/option>/);
  assert.match(page, /\{deskStateLabel\(row, billState\)\}<\/span>/);
  assert.match(page, /aria-label=\{doc\.label\}/);
  assert.match(page, />เปิดใบรับ ↗<\/a>/);
  assert.doesNotMatch(page, /\{doc\.label\} ↗/, 'the link does not repeat the warning text');
  const css = await read('../src/pages/payables/payables-desk.css');
  assert.match(css, /\.solao \.pbd-tag\[data-status='void'\] \{/);
});
