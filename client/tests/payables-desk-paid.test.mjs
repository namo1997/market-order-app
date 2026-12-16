import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { EMPTY_FILTERS, PAID_KEYS, PAY_FILTERS, PAY_METHODS, bulkEditOf, bulkEditReport, bulkEditStep, bulkEditSummary, bulkPayReport, bulkPaySummary, filterRows, filterSummary,
  filtersActive, firstDir, historyLine, isPaid, mergeBill, methodLabel, paidInfo, payBody, payFormOf, payFormProblem, payLabel, payState, payStep, payTotals, readView, shopSummary,
  sortRows, toCsv, unpayReport, viewToStore } from '../src/pages/payables/payables-desk-logic.js';

// เจ้าของ 15 ธ.ค. 2569: "จ่ายแล้ว / ยังไม่จ่าย" ต่อบิล — ทำเครื่องหมายในบัญชีเท่านั้น ระบบไม่ได้จ่ายเงิน
const read = path => readFile(new URL(path, import.meta.url), 'utf8');
const TODAY = '2026-12-15';
const rows = [
  { id: 1, supplier_key: 'sm:1', supplier_name: 'น้ำแข็ง', doc_date: '2026-12-02', total: 210, status: 'saved', ocr_status: 'done', paid_at: '2026-12-14', paid_method: 'transfer', paid_by_name: 'บัญชี (PIN)', paid_marked_at: '2026-12-15T07:05:00.000Z' },
  { id: 2, supplier_key: 'sm:1', supplier_name: 'น้ำแข็ง', doc_date: '2026-12-05', total: 90.5, status: 'saved', ocr_status: 'done' },
  { id: 3, supplier_key: 'sm:2', supplier_name: 'ผัก', doc_date: '2026-12-03', total: 1500, status: 'saved', ocr_status: 'done' },
  { id: 4, supplier_key: 'sm:2', supplier_name: 'ผัก', doc_date: '2026-12-04', total: 40, status: 'draft', ocr_status: 'done' },
  { id: 5, supplier_key: 'sm:3', supplier_name: 'หมู', doc_date: '2026-12-04', total: 300, status: 'saved', ocr_status: 'done', paid_at: '2025-12-30', paid_method: 'cheque', paid_note: 'เช็คเลข 12' },
  { id: 6, supplier_key: 'sm:3', supplier_name: 'หมู', doc_date: '2026-12-06', total: null, status: 'draft', ocr_status: 'queued' },
  { id: 7, supplier_key: 'sm:3', supplier_name: 'หมู', doc_date: '2026-12-01', total: 70, status: 'void', ocr_status: 'done', paid_at: '2026-12-01' },
];

test('paid state and labels: paid / not yet / — for drafts; Thai day, method word, the year only when it differs', () => {
  assert.deepEqual(PAY_METHODS.map(item => item.value), ['transfer', 'cash', 'cheque', 'other'], 'same four as the server');
  assert.deepEqual(rows.map(payState), ['paid', 'unpaid', 'unpaid', 'none', 'paid', 'none', 'none']);
  assert.equal(isPaid(rows[6]), false, 'a deleted bill is never shown as paid');
  assert.equal(isPaid({ status: 'saved', paid_at: 'yesterday' }), false, 'only a real date counts');
  assert.equal(payLabel(rows[0], TODAY), 'จ่ายแล้ว 14 ธ.ค. · โอน');
  assert.equal(payLabel(rows[4], TODAY), 'จ่ายแล้ว 30 ธ.ค. 2568 · เช็ค');
  assert.equal(payLabel(rows[1], TODAY), 'ยังไม่จ่าย');
  assert.equal(payLabel(rows[3], TODAY), '—');
  assert.equal(methodLabel('cash'), 'เงินสด'); assert.equal(methodLabel('other'), 'อื่นๆ'); assert.equal(methodLabel(null), 'ไม่ระบุวิธี'); assert.equal(methodLabel('crypto'), 'crypto');
  assert.equal(paidInfo(rows[0], TODAY), 'จ่ายแล้ว 14 ธ.ค. 2569 · โอน · ทำเครื่องหมายโดย บัญชี (PIN) วันนี้ 14:05');
  assert.equal(paidInfo(rows[4], TODAY), 'จ่ายแล้ว 30 ธ.ค. 2568 · เช็ค · เช็คเลข 12 · ทำเครื่องหมายโดย ไม่ทราบ');
  assert.equal(paidInfo(rows[1], TODAY), '');
});

test('pay filter, sort, totals and the per-shop view (who is owed the most first)', () => {
  assert.deepEqual(PAY_FILTERS.map(item => item.value), ['all', 'unpaid', 'paid']);
  assert.deepEqual(filterRows(rows, { pay: 'unpaid' }).map(row => row.id), [2, 3], 'unpaid = saved and not paid (drafts are not "owed" yet)');
  assert.deepEqual(filterRows(rows, { pay: 'paid' }).map(row => row.id), [1, 5]);
  assert.deepEqual(filterRows(rows, { ...EMPTY_FILTERS }).map(row => row.id), [1, 2, 3, 4, 5, 6]);
  assert.equal(EMPTY_FILTERS.pay, 'all');
  assert.equal(filtersActive({ ...EMPTY_FILTERS, pay: 'unpaid' }), true, '"clear filters" shows up for it and resets it');
  assert.equal(filterSummary({ pay: 'unpaid' }), 'ยังไม่จ่าย', 'printed header');
  assert.equal(filterSummary({ shop: 'sm:2', pay: 'paid' }, [{ key: 'sm:2', name: 'ผัก' }]), 'ร้าน ผัก · จ่ายแล้ว');
  assert.equal(firstDir('pay'), 'asc');
  const live = filterRows(rows);
  assert.deepEqual(sortRows(live, { key: 'pay', dir: 'asc' }).map(row => row.id), [3, 2, 5, 1, 6, 4], 'unpaid first, then paid by pay date; drafts last');
  assert.deepEqual(sortRows(live, { key: 'pay', dir: 'desc' }).map(row => row.id), [1, 5, 3, 2, 6, 4], 'drafts stay last both ways');
  assert.deepEqual(payTotals(rows), { paid: 2, paidTotal: 510, unpaid: 2, unpaidTotal: 1590.5 }, 'deleted and drafts do not count');
  assert.deepEqual(payTotals([{ status: 'saved', total: null }, { status: 'saved', total: '0.105' }, { status: 'saved', total: '0.2' }]), { paid: 0, paidTotal: 0, unpaid: 3, unpaidTotal: 0.31 });
  const shops = shopSummary(rows);
  assert.deepEqual(shops.map(shop => [shop.supplier_key, shop.savedTotal, shop.paidTotal, shop.unpaidTotal, shop.paid, shop.unpaid, shop.drafts]),
    [['sm:2', 1500, 0, 1500, 0, 1, 1], ['sm:1', 300.5, 210, 90.5, 1, 1, 0], ['sm:3', 300, 300, 0, 1, 0, 1]], 'most owed first even when another shop has more saved');
});

test('remembered view keeps the pay filter and checks it on read-back', () => {
  const stored = viewToStore({ preset: 'round', range: {}, filters: { ...EMPTY_FILTERS, pay: 'unpaid' }, sort: { key: 'pay', dir: 'asc' }, view: 'bills' });
  const back = readView(stored, TODAY);
  assert.equal(back.filters.pay, 'unpaid');
  assert.deepEqual(back.sort, { key: 'pay', dir: 'asc' }, 'the pay column sort is remembered too');
  for (const odd of ['owed', 'ALL', 1, null, { $ne: 1 }]) assert.equal(readView(JSON.stringify({ filters: { pay: odd } }), TODAY).filters.pay, 'all', JSON.stringify(odd));
});

test('CSV: payment status, date and method appended at the end', () => {
  const csv = toCsv([rows[0], rows[1], rows[3]]).split('\r\n');
  // Stage I (16 ธ.ค. 69): ต่อท้ายคอลัมน์ "แบ่งหลายที่" อีก 1 คอลัมน์
  assert.match(csv[0], /,ส่งโดย,ส่งเมื่อ,การจ่าย,วันที่จ่าย,วิธีจ่าย,ที่ลงของ,ส่วน,แบ่งหลายที่$/);
  assert.match(csv[1], /^2026-12-02,น้ำแข็ง,,210\.00,บันทึกแล้ว,แอป,,1,,,,จ่ายแล้ว,2026-12-14,โอน,,,$/, 'no place = empty place columns at the end (16 Dec 2026)');
  assert.match(csv[2], /,2,,,,ยังไม่จ่าย,,,,,$/);
  assert.match(csv[3], /,4,,,,,,,,,$/, 'drafts: empty');
});

test('pay form: today by default, the same limits as the server, note only when typed', () => {
  assert.deepEqual(payFormOf(TODAY), { paid_at: TODAY, method: 'transfer', note: '' });
  assert.equal(payFormProblem(payFormOf(TODAY), TODAY), '');
  assert.match(payFormProblem({ ...payFormOf(TODAY), paid_at: '2026-12-16' }, TODAY), /ไม่เกินวันนี้/);
  assert.match(payFormProblem({ ...payFormOf(TODAY), paid_at: '2025-11-09' }, TODAY), /400 วัน/);
  assert.match(payFormProblem({ ...payFormOf(TODAY), paid_at: '' }, TODAY), /วันที่จ่าย/);
  assert.match(payFormProblem({ ...payFormOf(TODAY), method: 'card' }, TODAY), /วิธีจ่าย/);
  assert.match(payFormProblem({ ...payFormOf(TODAY), note: 'x'.repeat(256) }, TODAY), /255/);
  assert.deepEqual(payBody({ paid_at: TODAY, method: 'cash', note: '  ' }), { paid_at: TODAY, method: 'cash' });
  assert.deepEqual(payBody({ paid_at: TODAY, method: 'cash', note: ' งวด 2 ' }), { paid_at: TODAY, method: 'cash', note: 'งวด 2' });
});

test('bulk mark paid: says how many, the baht total and each skip reason; report is honest; cancel report', () => {
  assert.deepEqual(rows.map(payStep), ['paid', '', '', 'draft', 'paid', 'reading', 'gone']);
  const plan = bulkPaySummary(rows, { paid_at: '2026-12-15', method: 'cash' });
  assert.deepEqual([plan.send, plan.total, plan.draft, plan.paid, plan.reading, plan.gone], [2, 1590.5, 1, 2, 1, 1]);
  assert.equal(plan.text, 'จะทำเครื่องหมายจ่ายแล้ว 2 ใบ รวม 1,590.50 บาท · จ่ายวันที่ 15 ธ.ค. 2569 · เงินสด · ข้าม 1 ใบที่ยังไม่บันทึก · 2 ใบที่จ่ายแล้ว · 1 ใบที่ AI กำลังอ่าน · 1 ใบที่ถูกลบไปแล้ว');
  assert.equal(bulkPaySummary([rows[1]], payFormOf(TODAY)).text, 'จะทำเครื่องหมายจ่ายแล้ว 1 ใบ รวม 90.50 บาท · จ่ายวันที่ 15 ธ.ค. 2569 · โอน');
  assert.match(bulkPaySummary([{ ...rows[1], total: null }], payFormOf(TODAY)).text, /รวม 0\.00 บาท \(ไม่มียอด 1 ใบ\)/);
  const none = bulkPaySummary([rows[0], rows[3]], payFormOf(TODAY));
  assert.equal(none.send, 0); assert.match(none.idle, /ไม่มีใบที่ทำเครื่องหมายได้ \(1 ใบที่ยังไม่บันทึก · 1 ใบที่จ่ายแล้ว\)/);
  assert.equal(bulkPayReport({ ok: 3 }), 'ทำเครื่องหมายจ่ายแล้ว 3 ใบ');
  assert.equal(bulkPayReport({ ok: 1, draft: 1, paid: 2, reading: 1, gone: 1, failed: 2, left: 3 }),
    'ทำเครื่องหมายจ่ายแล้ว 1 ใบ · ข้าม 1 ใบที่ยังไม่บันทึก · 2 ใบที่จ่ายแล้ว · 1 ใบที่ AI กำลังอ่าน · 1 ใบที่ถูกลบไปแล้ว · ไม่สำเร็จ 2 ใบ · ยังไม่ได้ทำ 3 ใบ (ต้องใส่ PIN ใหม่)');
  assert.equal(unpayReport({ ok: 2 }), 'ยกเลิกจ่ายแล้ว 2 ใบ');
  assert.equal(unpayReport({ ok: 0, failed: 1, left: 2 }), 'ยกเลิกจ่ายแล้ว 0 ใบ · ไม่สำเร็จ 1 ใบ · ยังไม่ได้ทำ 2 ใบ (ต้องใส่ PIN ใหม่)');
});

test('bulk edit: a paid bill cannot get a new date or shop (skipped with its own reason); adding a note still works', () => {
  const both = bulkEditOf({ date: '2026-12-03', shop: { supplier_key: 'sm:9', name: 'ใหม่' }, phrases: ['ของไม่ครบ'] });
  assert.deepEqual(bulkEditStep(rows[0], both), { skip: 'paid' }, 'no half edits: the whole bill is skipped');
  assert.deepEqual(bulkEditStep(rows[0], bulkEditOf({ phrases: ['ของไม่ครบ'] })), { body: { note: 'ของไม่ครบ' } });
  assert.deepEqual(bulkEditStep(rows[0], bulkEditOf({ date: '2026-12-02', phrases: ['ของไม่ครบ'] })), { body: { note: 'ของไม่ครบ' } }, 'the same date is not a change');
  assert.deepEqual(bulkEditStep(rows[1], both).body, { doc_date: '2026-12-03', supplier_key: 'sm:9', note: 'ของไม่ครบ' });
  const plan = bulkEditSummary(both, [rows[0], rows[1], rows[4]]);
  assert.equal(plan.paid, 2); assert.equal(plan.send, 1);
  assert.match(plan.text, /ใน 1 ใบ \(ข้าม 2 ใบที่จ่ายแล้ว \(เปลี่ยนวันที่\/ร้านไม่ได้ ยกเลิกจ่ายก่อน\)/);
  assert.equal(bulkEditReport({ ok: 1, paid: 2 }), 'แก้แล้ว 1 ใบ · ข้าม 2 ใบที่จ่ายแล้ว (ยกเลิกจ่ายก่อนจึงเปลี่ยนวันที่/ร้านได้)');
});

test('a fresh bill answer replaces the paid fields of the row (cancelled pay never lingers in the table)', () => {
  const merged = mergeBill(rows[0], { id: 1, status: 'saved', total: 210, note: 'x' });
  for (const key of PAID_KEYS) assert.ok(!(key in merged), key);
  assert.equal(merged.note, 'x'); assert.equal(merged.supplier_name, 'น้ำแข็ง', 'other row fields kept');
  assert.equal(mergeBill(rows[1], { id: 2, paid_at: '2026-12-15', paid_method: 'cash' }).paid_at, '2026-12-15');
});

test('history: pay / edit pay / unpay / restore that cleared a stray mark read as short Thai lines', () => {
  const line = (action, changes) => historyLine({ id: 1, created_at: '2026-12-15T07:05:00.000Z', actor_kind: 'pin', actor_name: 'บัญชี (PIN)', action, changes }, TODAY).what;
  assert.equal(line('pay', { paid_at: '2026-12-14', method: 'transfer' }), 'ทำเครื่องหมายจ่ายแล้ว · 14 ธ.ค. 2569 · โอน');
  assert.equal(line('pay', { paid_at: '2026-12-14', method: 'cash', note: 'งวดแรก' }), 'ทำเครื่องหมายจ่ายแล้ว · 14 ธ.ค. 2569 · เงินสด · งวดแรก');
  assert.equal(line('pay', { paid_at: '2026-12-15', method: 'cash', changed: { paid_at: ['2026-12-14', '2026-12-15'], method: ['transfer', 'cash'], note: [null, 'x'] } }),
    'แก้การจ่าย · วันที่จ่าย 14 ธ.ค. 2569 → 15 ธ.ค. 2569 · วิธีจ่าย โอน → เงินสด · หมายเหตุการจ่าย — → x');
  assert.equal(line('pay', null), 'ทำเครื่องหมายจ่ายแล้ว');
  assert.equal(line('unpay', { paid_at: '2026-12-14', method: 'cheque' }), 'ยกเลิกจ่าย (เดิมจ่าย 14 ธ.ค. 2569 · เช็ค)');
  assert.equal(line('unpay', null), 'ยกเลิกจ่าย');
  assert.equal(line('restore', { status: 'draft', paid_cleared: '2026-12-01' }), 'กู้คืน กลับเป็นร่าง · ล้างเครื่องหมายจ่าย');
});

test('page wiring: pay column, filter, stats, shop view, bulk pay/unpay, panel lock and controls, API, CSS', async () => {
  const page = await read('../src/pages/payables/PayablesDesk.jsx');
  const api = await read('../src/api/payables.js');
  assert.match(api, /pay: \(id, body\) => written\(apiClient\.post\(`\$\{bill\(id\)\}\/pay`, body, writeConfig\(\)\)\)/);
  assert.match(api, /unpay: id => written\(apiClient\.delete\(`\$\{bill\(id\)\}\/pay`, writeConfig\(\)\)\)/);
  assert.match(page, /<SortHead label="การจ่าย" field="pay" sort=\{sort\} onSort=\{onSort\} \/>/, 'sortable, and not hidden while the panel is open');
  assert.match(page, /<td className="pbd-date"><PayTag row=\{row\} today=\{today\} \/><\/td>/);
  assert.match(page, /PAY_FILTERS\.map\(item => <option key=\{item\.value\} value=\{item\.value\}>\{item\.label\}<\/option>\)/);
  assert.match(page, /setFilters\(\{ \.\.\.filters, pay: event\.target\.value \}\)/);
  assert.match(page, /<span>ค้างจ่าย<\/span><strong>\{baht\(pays\.unpaidTotal\)\}<\/strong>/, 'stats show what is still owed');
  assert.match(page, /จ่ายแล้ว \{baht\(pays\.paidTotal\)\}/);
  assert.match(page, /const pays = useMemo\(\(\) => payTotals\(filtered\), \[filtered\]\);/, 'for the bills in view');
  assert.match(page, /<th className="pbd-num">ค้างจ่าย ▼<\/th>/);
  assert.match(page, /colSpan=\{8\} className="pbd-empty">ยังไม่มีบิล/);
  // หลายใบ
  assert.match(page, /title="บันทึกว่าร้านจ่ายบิลที่เลือกแล้ว \(ระบบไม่ได้โอนเงินให้\)">ทำเครื่องหมายจ่ายแล้ว<\/button>/);
  assert.match(page, /<BulkPayBox rows=\{pickedRows\} today=\{today\} busy=\{bulkBusy\} onRun=\{bulkPay\}/);
  assert.match(page, /confirming \? `กดอีกครั้งเพื่อทำเครื่องหมาย \$\{plan\.send\} ใบ`/, 'two-step confirm');
  assert.match(page, /if \(activeId && dirtyRef\.current && targets\.some\(row => row\.id === activeId\)\) \{ setError\('บิลที่เปิดอยู่ยังไม่ได้บันทึก บันทึกหรือทิ้งที่แก้ก่อน แล้วค่อยทำเครื่องหมายจ่าย'\); return; \}/);
  assert.match(page, /const fresh = await payablesAPI\.get\(row\.id\);\n\s+const skip = payStep\(fresh\);/, 'one at a time from the latest copy');
  assert.match(page, /changed\(await payablesAPI\.pay\(row\.id, payBody\(form\)\)\);/);
  assert.match(page, /setError\(`ทำเครื่องหมายจ่ายไม่สำเร็จ \$\{failed\.length\} ใบ: \$\{failed\.join\(' · '\)\}`\)/, 'failures name the bill');
  assert.equal((page.match(/if \(needsPin\(failure\)\) \{ left = targets\.length - index; targets\.slice\(index\)\.forEach\(item => retry\.add\(item\.id\)\); fail\(failure\); break; \}/g) || []).length, 3,
    'bulk edit, bulk pay and bulk unpay stop on 401/403 through fail and keep the rest selected');
  assert.match(page, /setDone\(bulkPayReport\(\{ \.\.\.tally, failed: failed\.length, left \}\)\);/);
  assert.match(page, /confirmUnpay \? `กดอีกครั้งเพื่อยกเลิกจ่าย \$\{pickedPaid\.length\} ใบ` : `ยกเลิกจ่าย \$\{pickedPaid\.length\} ใบ`/);
  assert.match(page, /changed\(await payablesAPI\.unpay\(row\.id\)\)/);
  assert.equal((page.match(/setPanelRev\(current => current \+ 1\)/g) || []).length, 3, 'the open panel reloads after bulk edit / pay / unpay');
  assert.match(page, /const tally = \{ ok: 0, reading: 0, same: 0, full: 0, paid: 0, gone: 0 \};/, 'bulk edit counts paid skips');
  assert.match(page, /row\.id === bill\.id \? mergeBill\(row, bill\) : row/);
  assert.match(page, /const targets = action === 'save' \? savable : pickedRows\.filter\(row => !isPaid\(row\)\);/, 'bulk delete skips paid bills');
  assert.match(page, /ข้าม \$\{paidSkipped\} ใบที่จ่ายแล้ว \(ยกเลิกจ่ายก่อนจึงลบได้\)/);
  // แผงขวา
  assert.match(page, /const next = await payablesAPI\.pay\(id, payBody\(payForm\)\);\n\s+setBill\(next\);/, 'marking paid keeps typed edits (form untouched)');
  assert.match(page, /disabled=\{busy \|\| dirty \|\| Boolean\(payProblem\)\} onClick=\{markPaid\}/, 'not while there are unsaved edits');
  assert.match(page, /confirmUnpay \? 'กดอีกครั้งเพื่อยกเลิกจ่าย' : 'ยกเลิกจ่าย'/);
  assert.match(page, /\{paid \? <strong className="pbd-readonly">\{bill\.supplier_name\}<\/strong>/);
  assert.match(page, /value=\{form\.doc_date \|\| ''\} readOnly=\{paid\}/);
  assert.match(page, /value=\{form\.total\} readOnly=\{paid\}/);
  assert.match(page, /จ่ายแล้ว: ร้าน วันที่บนบิล และยอดรวมแก้ไม่ได้ ถ้าต้องแก้ ให้ยกเลิกจ่ายก่อน/);
  assert.match(page, /disabled=\{busy \|\| paid\} title=\{paid \? 'จ่ายแล้วลบไม่ได้ ยกเลิกจ่ายก่อน' : undefined\} onClick=\{remove\}/);
  assert.match(page, /disabled=\{busy \|\| paid \|\| !draftOk\(form\)/);
  assert.doesNotMatch(page, /ชำระเงิน|จ่ายเงินให้|โอนเงินให้ร้าน/, 'wording never sounds like the system pays');
  const css = await read('../src/pages/payables/payables-desk.css');
  assert.match(css, /\.solao\.pbd \.pbd-payfields input, \.solao\.pbd \.pbd-payfields select \{ width: auto; \}/, 'inline controls are not full width');
  assert.match(css, /\.solao \.pbd-pay\[data-pay='paid'\] \{ color: var\(--sg-ok\);/);
  assert.match(css, /@media print \{[\s\S]*\.solao \.pbd-bulkpay, \.solao \.pbd-paybox \{ display: none !important; \}/, 'controls do not print');
  assert.doesNotMatch(css, /pbd-pay[^\n]*pbd-col-sent|\[data-panel\] \.pbd-pay/, 'the pay column itself prints and stays beside the panel');
  for (const [name, text] of [['PayablesDesk.jsx', page], ['payables-desk-logic.js', await read('../src/pages/payables/payables-desk-logic.js')]]) {
    assert.doesNotMatch(text, /\uFEFF/u, `${name}: no literal BOM`);
    assert.doesNotMatch(text, /[\u00A0\u2000-\u200B\u2028\u2029\u202F\u205F\u3000]/u, `${name}: no irregular whitespace`);
  }
  // หน้ามือถือไม่เปลี่ยน
  assert.doesNotMatch(await read('../src/pages/payables/Payables.jsx'), /paid_at|payablesAPI\.pay/);
});
