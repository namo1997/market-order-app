import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { LIST_LIMIT, MAX_RANGE_DAYS, draftOk, filterSummary, uploadNote, bulkSavable, csvName, deskStatus, deskTotals, filterRows, presetRange, rangeError, shopOptions, shopSummary, sortRows, toCsv,
  EMPTY_FILTERS, VIEW_KEY, appendNotes, bulkEditOf, bulkEditProblem, bulkEditReport, bulkEditStep, bulkEditSummary, filtersActive, firstDir, isDuplicate, pickedTotal, readView,
  rowWarnings, sentCsv, sentFull, sentLabel, sentMs, viewToStore, warnCounts, warningText } from '../src/pages/payables/payables-desk-logic.js';
import { NOTE_MAX } from '../src/pages/payables/payables-logic.js';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');
const rows = [
  { id: 1, supplier_key: 'sm:1', supplier_name: 'น้ำแข็ง', doc_date: '2026-12-02', doc_ref: 'A-1', total: 210, status: 'saved', ocr_status: 'done', source: 'app', note: null },
  { id: 2, supplier_key: 'sm:1', supplier_name: 'น้ำแข็ง', doc_date: '2026-12-05', doc_ref: null, total: null, status: 'draft', ocr_status: 'queued', source: 'app', note: null },
  { id: 3, supplier_key: 'sm:2', supplier_name: 'ผัก', doc_date: '2026-12-03', doc_ref: 'V-9', total: '1500.5', status: 'draft', ocr_status: 'done', source: 'line', note: 'ยอดไม่ตรงบิล' },
  { id: 4, supplier_key: 'none', supplier_name: 'ยังไม่รู้ร้าน', doc_date: '2026-12-04', doc_ref: null, total: 99, status: 'draft', ocr_status: 'done', source: 'line', note: null },
  { id: 5, supplier_key: 'sm:2', supplier_name: 'ผัก', doc_date: '2026-12-01', doc_ref: 'V-1', total: 40, status: 'void', ocr_status: 'done', source: 'app', note: null },
];

test('payables desk: date range presets follow pay rounds and months, and stay within the server 62-day limit', () => {
  assert.deepEqual(presetRange('round', '2026-12-15'), { from: '2026-12-01', to: '2026-12-15' });
  assert.deepEqual(presetRange('round', '2026-12-16'), { from: '2026-12-16', to: '2026-12-31' });
  assert.deepEqual(presetRange('prevRound', '2026-12-10'), { from: '2026-11-16', to: '2026-11-30' });
  assert.deepEqual(presetRange('month', '2027-02-10'), { from: '2027-02-01', to: '2027-02-28' });
  assert.deepEqual(presetRange('prevMonth', '2027-01-05'), { from: '2026-12-01', to: '2026-12-31' });
  assert.deepEqual(presetRange('week', '2026-12-15'), { from: '2026-12-09', to: '2026-12-15' });
  assert.equal(MAX_RANGE_DAYS, 62);
  assert.equal(rangeError('2026-10-01', '2026-12-02'), '');
  assert.match(rangeError('2026-10-01', '2026-12-03'), /62 วัน/);
  assert.match(rangeError('2026-12-05', '2026-12-01'), /ไม่หลัง/);
  assert.match(rangeError('', '2026-12-01'), /เลือกวันที่/);
});

test('payables desk: filter, search, sort, totals and per-shop summary', () => {
  assert.deepEqual(filterRows(rows).map(row => row.id), [1, 2, 3, 4], 'deleted bills never show');
  assert.deepEqual(filterRows(rows, { status: 'check' }).map(row => row.id), [3, 4]);
  assert.deepEqual(filterRows(rows, { status: 'reading' }).map(row => row.id), [2]);
  assert.deepEqual(filterRows(rows, { source: 'line' }).map(row => row.id), [3, 4]);
  assert.deepEqual(filterRows(rows, { shop: 'sm:1' }).map(row => row.id), [1, 2]);
  assert.deepEqual(filterRows(rows, { q: 'ไม่ตรง' }).map(row => row.id), [3], 'search reads the note');
  assert.deepEqual(filterRows(rows, { q: '1500.50' }).map(row => row.id), [3], 'search reads the total');
  assert.deepEqual(filterRows(rows, { q: 'a-1 น้ำแข็ง' }).map(row => row.id), [1], 'every word must match');
  assert.deepEqual(sortRows(filterRows(rows)).map(row => row.id), [2, 4, 3, 1], 'newest bill date first by default');
  assert.deepEqual(sortRows(filterRows(rows), { key: 'total', dir: 'desc' }).map(row => row.id), [3, 1, 4, 2], 'no total goes last');
  assert.deepEqual(sortRows(filterRows(rows), { key: 'total', dir: 'asc' }).map(row => row.id), [4, 1, 3, 2], 'no total goes last both ways');
  assert.deepEqual(deskTotals(rows), { count: 4, saved: 1, savedTotal: 210, check: 2, reading: 1, draftTotal: 1599.5, noTotal: 1 });
  const shops = shopSummary(rows);
  assert.deepEqual(shops.map(shop => [shop.supplier_key, shop.count, shop.savedTotal, shop.drafts, shop.draftTotal]),
    [['sm:1', 2, 210, 1, 0], ['sm:2', 1, 0, 1, 1500.5], ['none', 1, 0, 1, 99]]);
  assert.deepEqual([shops[0].from, shops[0].to], ['2026-12-02', '2026-12-05']);
  assert.deepEqual(shopOptions(rows).map(shop => shop.key), ['sm:1', 'sm:2', 'none'].sort((a, b) => ({ 'sm:1': 'น้ำแข็ง', 'sm:2': 'ผัก', none: 'ยังไม่รู้ร้าน' })[a].localeCompare(({ 'sm:1': 'น้ำแข็ง', 'sm:2': 'ผัก', none: 'ยังไม่รู้ร้าน' })[b], 'th')));
  assert.equal(deskStatus(rows[1]), 'reading');
});

test('payables desk: bulk save only takes bills that are complete; CSV opens in Excel with Thai', () => {
  assert.deepEqual(rows.filter(bulkSavable).map(row => row.id), [3], 'saved, reading, no-shop (LINE) and deleted bills are skipped');
  const csv = toCsv(filterRows(rows));
  // 15 ธ.ค. 69 (จ่ายแล้ว/ยังไม่จ่าย): ต่อท้าย 3 คอลัมน์ การจ่าย/วันที่จ่าย/วิธีจ่าย — คอลัมน์เดิมอยู่ที่เดิม
  assert.ok(csv.startsWith('\uFEFFวันที่บนบิล,ร้าน,เลขที่บิล,ยอดรวม,สถานะ,ช่องทาง,หมายเหตุ,รหัสบิล,คำเตือน,ส่งโดย,ส่งเมื่อ,การจ่าย,วันที่จ่าย,วิธีจ่าย,ที่ลงของ,ส่วน,แบ่งหลายที่\r\n'), 'new columns go at the end so old column positions stay');
  assert.match(csv, /2026-12-03,ผัก,V-9,1500\.50,ต้องตรวจ,LINE,ยอดไม่ตรงบิล,3,,,,,,,,,\r\n/, 'a draft has empty payment columns');
  assert.match(toCsv([{ ...rows[0], note: 'ขาด "2" ลัง, ทอน' }]), /"ขาด ""2"" ลัง, ทอน"/, 'quotes and commas are escaped');
  assert.equal(csvName('2026-12-01', '2026-12-15'), 'วางบิลเจ้าหนี้_2026-12-01_2026-12-15.csv');
});

test('payables desk page: route, PIN, table, edit panel, bulk actions, upload, export, and a link from the phone page', async () => {
  const app = await read('../src/App.jsx');
  assert.match(app, /const PayablesDesk = lazyNamed\(\(\) => import\('\.\/pages\/payables\/PayablesDesk'\), 'PayablesDesk'\);/);
  assert.match(app, /<Route path="\/payables\/desk" element=\{<PayablesDesk \/>\} \/>/);
  const page = await read('../src/pages/payables/PayablesDesk.jsx');
  // 15 ธ.ค. 2569 รอบ 4: คำขอสร้างจาก listQuery (ช่วงปกติยังเป็น { from, to } ทุกร้าน ดู payables-desk-dup.test.mjs) · ช่วงยาวของร้านเดียวใส่ supplier_key
  assert.match(page, /payablesAPI\.bills\(listQuery\(range, longShop\)\)/, 'one request per date range (per shop only for a long range), filters run in the page');
  assert.match(page, /if \(needsPin\(failure\)\) \{ payablesSession\.clear\(\); setAuthed\(false\); return; \}/);
  assert.match(page, /<DeskPin onDone=/);
  for (const label of ['วันที่บนบิล', 'ร้าน', 'เลขที่บิล', 'ยอดรวม', 'สถานะ']) assert.match(page, new RegExp(`<SortHead label="${label}"`));
  assert.match(page, /const saved = await payablesAPI\.update\(id, formBody\(form, status\)\);/);
  assert.match(page, /disabled=\{busy \|\| !canSave\(form\)\} onClick=\{\(\) => save\('saved'\)\}/);
  assert.match(page, /confirmDelete \? 'กดอีกครั้งเพื่อลบ' : 'ลบบิล'/, 'delete asks twice');
  assert.match(page, /const savable = pickedRows\.filter\(bulkSavable\);/);
  assert.match(page, /changed\(await payablesAPI\.update\(row\.id, \{ status: 'saved' \}\)\)/);
  assert.match(page, /confirmBulk \? `กดอีกครั้งเพื่อลบ \$\{pickedRows\.length - pickedPaid\.length\} ใบ\$\{pickedPaid\.length \? ` \(ข้าม \$\{pickedPaid\.length\} ใบที่จ่ายแล้ว\)` : ''\}` : 'ลบที่เลือก'/, 'bulk delete asks twice (paid bills are skipped, 15 Dec 2026)');
  assert.match(page, /payablesAPI\.read\(created\.id, \{ keep_date: true, auto_save: true \}\)/, 'uploaded files use the date picked on the computer');
  assert.match(page, /<input type="file" accept="image\/\*" multiple/);
  assert.match(page, /new Blob\(\[toCsv\(filtered, \{ portion: filters\.place !== 'all' && filters\.place !== 'none' \}\)\]/); // Stage I: คอลัมน์ส่วนเมื่อกรองที่ลงของ
  assert.match(page, /window\.print\(\)/);
  assert.match(page, /\['ArrowDown', 'ArrowUp', 'j', 'k'\]/);
  assert.match(page, /<a className="pbd-btn" href="\/payables">แบบมือถือ<\/a>/);
  const phone = await read('../src/pages/payables/Payables.jsx');
  assert.match(phone, /<a className="pb-desk-link" href="\/payables\/desk">แบบคอม<\/a>/);
  const css = await read('../src/pages/payables/payables.css');
  assert.match(css, /\.solao \.pb-desk-link \{ display: none; \}/, 'the computer link is hidden on phones');
  const deskCss = await read('../src/pages/payables/payables-desk.css');
  assert.match(deskCss, /@media print/);
  assert.match(deskCss, /\.solao\.pbd \.pbd-filters select, \.solao\.pbd \.pbd-inline input \{ width: auto; \}/, 'filters sit on one line on a computer');
  assert.match(page, /const \[open, setOpen\] = useState\(autoFocus\);/, 'the add-bill box lists shops right away');
});

test('payables desk review (15 Dec 2026): typed edits are never lost silently, and messages say what really happened', async () => {
  assert.equal(draftOk({ doc_date: '2026-12-01', total: '' }), true, 'a draft may have no total yet');
  assert.equal(draftOk({ doc_date: '2026-12-01', total: '1,234.50' }), true);
  assert.equal(draftOk({ doc_date: '2026-12-01', total: '12o' }), false, 'a mistyped total must not be sent: the server would store it as no total');
  assert.equal(draftOk({ doc_date: '', total: '10' }), false);
  assert.equal(uploadNote(3), 'ส่งแล้ว 3 บิล · AI กำลังอ่าน');
  assert.match(uploadNote(3, 1), /1 ใบยังไม่ได้เข้าคิวอ่าน/);
  assert.equal(LIST_LIMIT, 2000, 'same cap as listBills on the server');
  assert.equal(filterSummary({ status: 'check', source: 'line', shop: 'sm:2', q: ' ปลา ' }, [{ key: 'sm:2', name: 'ผัก' }]), 'ร้าน ผัก · ต้องตรวจ · LINE · ค้น "ปลา"');
  assert.equal(filterSummary({}), '');
  const page = await read('../src/pages/payables/PayablesDesk.jsx');
  assert.match(page, /if \(activeRef\.current && dirtyRef\.current\) \{ setLeave\(\{ to: id \}\); return; \}/, 'switching or closing a bill with unsaved edits asks first');
  assert.match(page, /useEffect\(\(\) => \{ onDirty\(dirty\); return \(\) => onDirty\(false\); \}, \[dirty, onDirty\]\);/);
  assert.match(page, /onClick=\{onStay\}>แก้ต่อ<\/button>/);
  assert.match(page, /onClick=\{onDiscard\}>ทิ้งที่แก้<\/button>/);
  assert.match(page, /window\.addEventListener\('beforeunload', warn\)/, 'closing the tab with unsaved edits warns');
  assert.doesNotMatch(page, /onClick=\{\(\) => setActiveId\(row\.id\)\}/, 'rows open through the guard');
  assert.match(page, /if \(event\.key === 'Escape' && open\) \{ event\.stopPropagation\(\); setOpen\(false\); \}/, 'Esc in the shop list closes only the list');
  assert.match(page, /disabled=\{busy \|\| paid \|\| !draftOk\(form\) \|\| !dirty && bill\.status !== 'saved'\}/, 'a paid bill cannot move back to draft (15 Dec 2026)');
  assert.match(page, /if \(seq === loadSeq\.current\) \{ setRows\(items\); setRoundData\(round\); setError\(''\); \}/, 'a slow answer for an old date range never replaces the new one');
  assert.match(page, /if \(rangeError\(range\.from, range\.to, longShop\)\) \{ setRows\(null\); return; \}/, 'a bad range does not keep showing the old table (long ranges need one shop, 15 Dec 2026 stage 4)');
  assert.match(page, /catch \(second\) \{ if \(needsPin\(second\)\) throw second; unread \+= 1; \}/);
  assert.match(page, /onDone\(uploadNote\(sent, unread\), true\)/);
  assert.match(page, /rows\.length >= LIST_LIMIT && <Toast status="error">/);
  assert.match(page, /className="pbd-print-head"/);
  assert.match(page, /view === 'bills' && pickedRows\.length > 0 &&/);
  const css = await read('../src/pages/payables/payables-desk.css');
  assert.match(css, /\.solao \.pbd-print-head \{ display: none; \}/);
  assert.match(css, /\.solao \.pbd-print-head \{ display: block;/);
});

const warned = [
  { id: 11, supplier_key: 'sm:1', supplier_name: 'น้ำแข็ง', doc_date: '2026-12-02', total: 100, status: 'saved', ocr_status: 'done', note: null,
    warnings: [{ code: 'DUPLICATE', bill_id: 9, message: 'บิลซ้ำ? เลขที่เดียวกันวางแล้ว' }, { code: 'NO_REF', message: 'ไม่พบเลขที่บิล' }],
    created_by_name: 'แอน', created_at: '2026-12-15T07:05:00.000Z' },
  { id: 12, supplier_key: 'sm:2', supplier_name: 'ผัก', doc_date: '2026-12-03', total: null, status: 'draft', ocr_status: 'done', note: 'ของไม่ครบ',
    warnings: [{ code: 'NO_TOTAL', message: 'อ่านยอดรวมไม่ได้ กรอกยอดเอง' }, { code: 'RECEIVED', message: 'บิลนี้รับของแล้วในใบรับ #5' }, { code: 'NO_SHOP', message: 'ยังไม่รู้ร้าน' }],
    created_by_name: 'LINE · บี', created_at: '2026-12-02 01:00:00' },
  { id: 13, supplier_key: 'none', supplier_name: 'รอระบุร้าน', doc_date: '2026-12-04', total: 50, status: 'draft', ocr_status: 'done', note: null,
    warnings: [{ code: 'NO_SHOP', message: 'ยังไม่รู้ร้าน เลือกร้าน' }], created_by_name: null, created_at: null },
  { id: 14, supplier_key: 'sm:1', supplier_name: 'น้ำแข็ง', doc_date: '2026-12-05', total: null, status: 'draft', ocr_status: 'queued', note: null,
    warnings: [{ code: 'DUPLICATE', message: 'เก่า' }], created_by_name: 'แอน', created_at: '2025-12-28T10:40:00Z' },
  { id: 15, supplier_key: 'sm:3', supplier_name: 'หมู', doc_date: '2026-12-05', total: 20, status: 'draft', ocr_status: 'done', note: null,
    warnings: [{ code: 'NO_REF', message: 'ไม่พบเลขที่บิล' }, { code: 'RECEIVED', message: 'รับแล้ว' }], created_by_name: 'ต้น', created_at: '2026-12-10T00:00:00Z' },
];

test('payables desk extras (15 Dec 2026): warning marks follow the server rule, and the warning filters', () => {
  assert.deepEqual(rowWarnings(warned[0]).map(w => w.code), ['DUPLICATE'], 'NO_REF is information only (same as server autoSaveAllowed)');
  assert.deepEqual(rowWarnings(warned[1]).map(w => w.code), ['NO_TOTAL'], 'RECEIVED is information only; a stale NO_SHOP on a bill with a real shop is hidden');
  assert.deepEqual(rowWarnings(warned[2]).map(w => w.code), ['NO_SHOP'], 'a LINE bill still waiting for a shop is marked');
  assert.deepEqual(rowWarnings(warned[3]), [], 'bills the AI is still reading are not marked: the reader replaces the warnings');
  assert.deepEqual(rowWarnings(warned[4]), []);
  assert.deepEqual(rowWarnings({ id: 1, status: 'draft', ocr_status: 'done', warnings: 'x' }), [], 'bad data is ignored');
  assert.deepEqual(rowWarnings({ id: 1, status: 'draft', ocr_status: 'done', warnings: [{ code: 'SOMETHING_NEW', message: 'ใหม่' }] }).length, 1, 'unknown codes are shown');
  assert.equal(isDuplicate(warned[0]), true);
  assert.equal(isDuplicate(warned[3]), false);
  assert.equal(warningText(warned[1]), 'อ่านยอดรวมไม่ได้ กรอกยอดเอง');
  assert.deepEqual(filterRows(warned, { warn: 'any' }).map(row => row.id), [11, 12, 13]);
  assert.deepEqual(filterRows(warned, { warn: 'dup' }).map(row => row.id), [11]);
  assert.deepEqual(warnCounts(warned), { any: 3, dup: 1 });
  assert.equal(filterSummary({ warn: 'dup' }), 'บิลซ้ำ');
  assert.equal(filtersActive(EMPTY_FILTERS), false);
  assert.equal(filtersActive({ ...EMPTY_FILTERS, warn: 'any' }), true);
  const csv = toCsv([warned[0], warned[1]]);
  assert.match(csv, /,11,บิลซ้ำ\? เลขที่เดียวกันวางแล้ว,แอน,2026-12-15 14:05,ยังไม่จ่าย,,,,,\r\n/, 'CSV has the warning, who sent it, and Bangkok time');
  assert.match(csv, /,12,อ่านยอดรวมไม่ได้ กรอกยอดเอง,LINE · บี,2026-12-02 08:00,,,,,,\r\n/);
});

test('payables desk extras: sent time is shown in Bangkok time and sorts like the other columns', () => {
  assert.equal(sentMs('2026-12-15T07:05:00.000Z'), Date.UTC(2026, 11, 15, 7, 5));
  assert.equal(sentMs('2026-12-15 07:05:00'), Date.UTC(2026, 11, 15, 7, 5), 'no zone = UTC (how this store keeps timestamps)');
  assert.equal(sentMs('2026-12-15T14:05:00+07:00'), Date.UTC(2026, 11, 15, 7, 5));
  assert.equal(sentMs(new Date(Date.UTC(2026, 11, 15))), Date.UTC(2026, 11, 15));
  for (const bad of [null, undefined, '', 'เมื่อวาน', '2026-12-15', 12345]) assert.equal(sentMs(bad), null);
  assert.equal(sentLabel('2026-12-15T07:05:00.000Z', '2026-12-15'), 'วันนี้ 14:05');
  assert.equal(sentLabel('2026-12-14T17:30:00.000Z', '2026-12-15'), 'วันนี้ 00:30', 'after midnight in Bangkok is already today');
  assert.equal(sentLabel('2026-12-02 01:00:00', '2026-12-15'), '2 ธ.ค. 08:00');
  assert.equal(sentLabel('2025-12-28T10:40:00Z', '2026-12-15'), '28 ธ.ค. 2568 17:40', 'another year shows the year');
  assert.equal(sentLabel(null, '2026-12-15'), '');
  assert.equal(sentFull('2026-12-15T07:05:00Z'), '15 ธ.ค. 2569 14:05 น.');
  assert.equal(sentCsv('2026-12-15T17:05:00Z'), '2026-12-16 00:05');
  assert.deepEqual(sortRows(warned, { key: 'created_at', dir: 'desc' }).map(row => row.id), [11, 15, 12, 14, 13], 'no time goes last');
  assert.deepEqual(sortRows(warned, { key: 'created_at', dir: 'asc' }).map(row => row.id), [14, 12, 15, 11, 13]);
  assert.deepEqual(sortRows(warned, { key: 'created_by_name', dir: 'asc' }).map(row => row.id).at(-1), 13, 'no sender goes last');
  assert.equal(firstDir('created_by_name'), 'asc');
  assert.equal(firstDir('created_at'), 'desc');
  assert.equal(firstDir('supplier_name'), 'asc');
});

test('payables desk extras: sum of the selected bills', () => {
  assert.deepEqual(pickedTotal(warned), { total: 170, counted: 3, missing: 2 });
  assert.deepEqual(pickedTotal([{ total: '10.105' }, { total: '0.2' }, { total: 'x' }, { total: 5, status: 'void' }]), { total: 10.31, counted: 2, missing: 1 });
  assert.deepEqual(pickedTotal([]), { total: 0, counted: 0, missing: 0 });
});

test('payables desk extras: bulk edit sends only what was chosen, appends notes, and skips bills being read', () => {
  assert.equal(appendNotes('ของไม่ครบ', ['รอใบลดหนี้']), 'ของไม่ครบ · รอใบลดหนี้');
  assert.equal(appendNotes('ของไม่ครบ', ['ของไม่ครบ']), 'ของไม่ครบ', 'a phrase already there is not added twice');
  assert.equal(appendNotes(null, ['  ราคา   ไม่ตรง ', '']), 'ราคา ไม่ตรง');
  assert.equal(appendNotes('ก', ['ข · ค']), 'ก · ข · ค');
  assert.equal(appendNotes('x'.repeat(NOTE_MAX - 3), ['ยาวไป']), null, 'never cuts the old note to make room');
  assert.equal(appendNotes('x'.repeat(NOTE_MAX - 5), ['ab']), `${'x'.repeat(NOTE_MAX - 5)} · ab`, 'exactly NOTE_MAX fits');

  const none = bulkEditOf({});
  assert.deepEqual(none, { doc_date: '', shop: null, notes: [], drop: null });
  assert.match(bulkEditProblem(none, '2026-12-15'), /อย่างน้อย 1/);
  assert.match(bulkEditProblem(bulkEditOf({ date: '2026-12-16' }), '2026-12-15'), /ไม่เกินวันนี้/);
  assert.equal(bulkEditOf({ shop: { supplier_key: 'none', name: 'รอระบุร้าน' } }).shop, null, 'cannot move bills back to "no shop"');
  const edit = bulkEditOf({ date: '2026-12-03', shop: { supplier_key: 'sm:2', name: 'ผัก' }, phrases: ['ของไม่ครบ'], text: 'โทรถามแล้ว' });
  assert.equal(bulkEditProblem(edit, '2026-12-15'), '');
  assert.deepEqual(bulkEditStep(warned[0], edit), { body: { doc_date: '2026-12-03', supplier_key: 'sm:2', note: 'ของไม่ครบ · โทรถามแล้ว' } });
  assert.deepEqual(bulkEditStep(warned[1], edit), { body: { note: 'ของไม่ครบ · โทรถามแล้ว' } }, 'only what differs is sent');
  assert.deepEqual(bulkEditStep(warned[3], edit), { skip: 'reading' });
  assert.deepEqual(bulkEditStep({ ...warned[0], status: 'void' }, edit), { skip: 'gone' });
  assert.deepEqual(bulkEditStep({ ...warned[1], note: 'ของไม่ครบ · โทรถามแล้ว' }, edit), { skip: 'same' });
  assert.deepEqual(bulkEditStep({ ...warned[1], note: 'x'.repeat(NOTE_MAX) }, edit), { skip: 'full' });
  const dateOnly = bulkEditStep(warned[2], bulkEditOf({ date: '2026-12-01' }));
  assert.deepEqual(dateOnly, { body: { doc_date: '2026-12-01' } });
  for (const row of warned) {
    const step = bulkEditStep(row, edit);
    if (step.body) assert.ok(!('total' in step.body) && !('status' in step.body), 'total and status are never sent');
  }

  const summary = bulkEditSummary(edit, warned);
  assert.equal(summary.send, 4);
  assert.equal(summary.reading, 1);
  assert.match(summary.text, /^จะเปลี่ยนวันที่บนบิลเป็น 3 ธ.ค. 2569 · เปลี่ยนร้านเป็น ผัก · เพิ่มหมายเหตุ "ของไม่ครบ · โทรถามแล้ว" ใน 4 ใบ/);
  assert.match(summary.text, /ข้าม 1 ใบที่ AI กำลังอ่าน/);
  assert.match(summary.text, /บิลที่บันทึกแล้ว 1 ใบจะย้ายไปนับยอดตามวันที่ใหม่/);
  const noteOnly = bulkEditOf({ phrases: ['ของไม่ครบ'] });
  const already = bulkEditSummary(noteOnly, [{ ...warned[1], note: 'ของไม่ครบ' }, warned[0]]);
  assert.equal(already.send, 1, 'the confirm step counts only bills that will really change');
  assert.equal(already.same, 1);
  assert.match(already.text, /^จะเพิ่มหมายเหตุ "ของไม่ครบ" ใน 1 ใบ \(1 ใบเป็นแบบนั้นอยู่แล้ว\)/);
  assert.match(bulkEditSummary(noteOnly, [{ ...warned[1], note: 'ของไม่ครบ' }]).idle, /ไม่มีใบไหนต้องแก้/);
  assert.match(bulkEditSummary(noteOnly, [warned[3]]).idle, /AI กำลังอ่าน/);
  assert.equal(bulkEditReport({ ok: 3 }), 'แก้แล้ว 3 ใบ');
  assert.equal(bulkEditReport({ ok: 2, reading: 1, same: 1, full: 1, gone: 1, failed: 2, left: 3 }),
    'แก้แล้ว 2 ใบ · 1 ใบเป็นแบบนั้นอยู่แล้ว · ข้าม 1 ใบที่ AI กำลังอ่าน · ข้าม 1 ใบที่หมายเหตุเต็ม (500 ตัวอักษร) · ข้าม 1 ใบที่ถูกลบไปแล้ว · ไม่สำเร็จ 2 ใบ · ยังไม่ได้ทำ 3 ใบ (ต้องใส่ PIN ใหม่)');
});

test('payables desk extras: the view is remembered, presets by name, and anything odd falls back to defaults', () => {
  const today = '2026-12-20';
  const defaults = readView(null, today);
  assert.deepEqual(defaults, { preset: 'round', range: { from: '2026-12-16', to: '2026-12-31' }, filters: { ...EMPTY_FILTERS }, sort: { key: 'doc_date', dir: 'desc' }, view: 'bills' });
  for (const junk of ['', '{', '[]', 'null', '42', '"x"', JSON.stringify({ preset: 'yesterday', filters: 'x', sort: [], view: 'grid' })]) assert.deepEqual(readView(junk, today), defaults, junk);
  const stored = viewToStore({ preset: 'round', range: { from: '2026-12-01', to: '2026-12-15' }, filters: { status: 'check', source: 'line', shop: 'sm:2', q: 'ลับ', warn: 'dup' }, sort: { key: 'created_at', dir: 'asc' }, view: 'shops' });
  assert.ok(!stored.includes('2026-12-01'), 'a preset stores its name, not its dates');
  assert.ok(!stored.includes('ลับ'), 'search text is not stored');
  const back = readView(stored, today);
  assert.deepEqual(back.range, { from: '2026-12-16', to: '2026-12-31' }, '"this round" is always the current round');
  assert.deepEqual(back.filters, { status: 'check', source: 'line', shop: 'sm:2', q: '', warn: 'dup', pay: 'all', place: 'all', section: 'all' }, 'a view stored before the pay filter existed reads back as "all"');
  assert.deepEqual(back.sort, { key: 'created_at', dir: 'asc' });
  assert.equal(back.view, 'shops');
  const custom = readView(viewToStore({ preset: 'custom', range: { from: '2026-11-03', to: '2026-11-20' }, filters: EMPTY_FILTERS, sort: { key: 'total', dir: 'desc' }, view: 'bills' }), today);
  assert.deepEqual([custom.preset, custom.range], ['custom', { from: '2026-11-03', to: '2026-11-20' }]);
  assert.equal(viewToStore({ preset: 'custom', range: { from: '2026-11-03', to: '' }, filters: EMPTY_FILTERS, sort: {}, view: 'bills' }), null, 'a half-typed range is not stored');
  assert.equal(readView(JSON.stringify({ preset: 'custom', range: { from: '2026-01-01', to: '2026-12-01' } }), today).preset, 'round', 'a range longer than the server allows falls back');
  const odd = readView(JSON.stringify({ preset: 'week', filters: { status: 'nope', source: 'fax', shop: "sm:1' OR 1", warn: 'all-the-things' }, sort: { key: '__proto__', dir: 'up' }, view: 'shops' }), today);
  assert.deepEqual(odd.filters, { ...EMPTY_FILTERS });
  assert.deepEqual(odd.sort, { key: 'doc_date', dir: 'desc' });
  assert.deepEqual(odd.range, presetRange('week', today));
  assert.equal(readView(JSON.stringify({ filters: { shop: 'none' } }), today).filters.shop, 'none', 'the "no shop yet" filter is kept');
  assert.equal(VIEW_KEY, 'payables_desk_view_v1');
});

test('payables desk extras page wiring: marks, filter, picked sum, bulk edit, sender columns, remembered view', async () => {
  const page = await read('../src/pages/payables/PayablesDesk.jsx');
  assert.match(page, /<WarnMark row=\{row\} \/>/);
  assert.match(page, /role="img" title=\{text\} aria-label=\{`คำเตือน \$\{count\} ข้อ: \$\{text\}`\}/, 'the warning text is readable by hover and screen readers');
  assert.match(page, /WARN_FILTERS\.map\(item => <option/);
  assert.match(page, /setFilters\(\{ \.\.\.EMPTY_FILTERS \}\)/, 'clearing filters clears the warning filter too');
  assert.match(page, /รวม \{baht\(pickedSum\.total\)\} บาท\{pickedSum\.missing \? ` · ไม่มียอด \$\{pickedSum\.missing\} ใบ/);
  assert.match(page, /if \(!confirming\) \{ setArmed\(key\); return; \}/, 'bulk edit asks twice');
  assert.match(page, /confirming \? `กดอีกครั้งเพื่อแก้ \$\{plan\.send\} ใบ`/);
  assert.match(page, /<ShopSearch onPick=\{setShop\} \/>/, 'bulk edit reuses the shop search');
  assert.match(page, /NOTE_SHORTCUTS\.map\(phrase => <button key=\{phrase\} type="button" className="pbd-chip" aria-pressed=\{phrases\.includes\(phrase\)\}/);
  assert.match(page, /const fresh = await payablesAPI\.get\(row\.id\);\n\s+const step = bulkEditStep\(fresh, edit\);/, 'one bill at a time, from its latest copy');
  assert.match(page, /changed\(await payablesAPI\.update\(row\.id, step\.body\)\);/, 'only the chosen fields are sent and rows merge back through changed');
  assert.match(page, /if \(deskStatus\(row\) === 'reading'\) \{ tally\.reading \+= 1; continue; \}/);
  assert.match(page, /if \(needsPin\(failure\)\) \{ left = targets\.length - index; .*fail\(failure\); break; \}/);
  assert.match(page, /setError\(`แก้ไม่สำเร็จ \$\{failed\.length\} ใบ: \$\{failed\.join\(' · '\)\}`\)/, 'failures say which bill and why');
  assert.match(page, /if \(activeId && dirtyRef\.current && targets\.some\(row => row\.id === activeId\)\)/, 'bulk edit never overwrites a bill with unsaved edits in the panel');
  assert.match(page, /key=\{`\$\{activeId\}:\$\{panelRev\}`\}/, 'the open bill reloads after a bulk edit');
  assert.match(page, /<SortHead label="ส่งโดย" field="created_by_name" sort=\{sort\} onSort=\{onSort\} className="pbd-col-sent" \/>/);
  assert.match(page, /<SortHead label="ส่งเมื่อ" field="created_at" sort=\{sort\} onSort=\{onSort\} className="pbd-col-sent" \/>/);
  assert.match(page, /sentLabel\(row\.created_at, today\)/);
  assert.match(page, /colSpan=\{10\} className="pbd-empty"/, '10 columns since the pay column (15 Dec 2026)');
  assert.match(page, /readView\(window\.localStorage\.getItem\(VIEW_KEY\), today\); \} catch \{ return readView\(null, today\); \}/, 'reading storage never breaks the page');
  assert.match(page, /try \{ window\.localStorage\.setItem\(VIEW_KEY, text\); \} catch/);
  assert.doesNotMatch(page, /localStorage\.setItem\([^)]*(token|rows)/i, 'no bill data or PIN token in storage');
  const css = await read('../src/pages/payables/payables-desk.css');
  assert.match(css, /\.solao\.pbd\[data-panel\] \.pbd-col-sent \{ display: none; \}/, 'sender columns step aside while the edit panel is open');
  assert.match(css, /@media print \{[\s\S]*\.solao \.pbd-bulkedit, \.solao \.pbd-col-sent \{ display: none !important; \}/, 'bulk edit box and sender columns do not print');
  assert.match(css, /\.solao\.pbd \.pbd-bulkedit input\[type=date\] \{ width: auto; \}/);
});

// เจ้าของ 15 ธ.ค. 2569 "ทำทางเข้าระบบที่เป็น Claude โดยตรง ไว้ใช้ทดสอบ ... แต่ผู้ใช้ต้องไม่เห็น": ป้ายขึ้นเฉพาะ session ของ Claude ไม่มีทางเข้าบนหน้าเว็บ
test('payables desk Claude test mode: badge and test-bill tag only when the server says agent; no visible way in for people', async () => {
  const page = await read('../src/pages/payables/PayablesDesk.jsx');
  const api = await read('../src/api/payables.js');
  assert.match(api, /whoami: \(\) => data\(apiClient\.get\(`\$\{base\}\/whoami`, config\(\)\)\)/, 'whoami sends the same session header as every call');
  assert.match(page, /payablesAPI\.whoami\(\)\.then\(me => \{ if \(alive\) setWho\(\{ token, agent: me\?\.agent === true \}\); \}\)\.catch\(\(\) => \{ if \(alive\) setWho\(\{ token, agent: false \}\); \}\)/, 'only an explicit agent:true shows the badge; errors hide it');
  assert.match(page, /const agent = authed && who\.agent && who\.token === payablesSession\.get\(\);/, 'logging out or a new PIN session hides the badge at once');
  assert.match(page, /\{agent && <span className="pbd-agent" role="status">โหมดทดสอบ · Claude<\/span>\}/);
  assert.match(page, /\{row\.is_test === true && <span className="pbd-src pbd-test">ทดสอบ<\/span>\}/);
  // ไม่มีปุ่ม ลิงก์ หรือหน้าให้คนเข้าเป็น Claude: session ใส่ใน sessionStorage จากนอกหน้าเว็บเท่านั้น
  const app = await read('../src/App.jsx');
  for (const [name, text] of [['PayablesDesk.jsx', page], ['api/payables.js', api], ['App.jsx', app], ['Payables.jsx', await read('../src/pages/payables/Payables.jsx')]]) {
    assert.doesNotMatch(text, /agent\/session|agent\/log|PAYABLES_AGENT/, `${name} has no way in`);
  }
  assert.doesNotMatch(app, /path="[^"]*(agent|claude)[^"]*"/i, 'no route for it');
  assert.doesNotMatch(await read('../src/pages/payables/Payables.jsx'), /whoami|โหมดทดสอบ/, 'the phone page is unchanged');
  const css = await read('../src/pages/payables/payables-desk.css');
  assert.match(css, /\.solao \.pbd-agent \{/); assert.match(css, /\.solao \.pbd-test \{/);
});

// เจ้าของ 15 ธ.ค. 2569: บิลที่ลบดูและกู้คืนได้ + ประวัติของแต่ละบิล
test('payables desk deleted bills: when/who labels (old deletions have neither), restore messages say what each bill came back as', async () => {
  const { DELETED_LIMIT, deletedBy, deletedWhen, restoreNote, restoreReport } = await import('../src/pages/payables/payables-desk-logic.js');
  assert.equal(DELETED_LIMIT, 500, 'same cap as the server');
  assert.equal(deletedWhen({ voided_at: '2026-12-15T07:05:00.000Z' }, '2026-12-15'), 'วันนี้ 14:05', 'Bangkok time');
  assert.equal(deletedWhen({ voided_at: null }, '2026-12-15'), 'ไม่มีบันทึกเวลา', 'deleted before this was recorded');
  assert.equal(deletedBy({ voided_by_name: 'บัญชี (PIN)' }), 'บัญชี (PIN)');
  assert.equal(deletedBy({}), 'ไม่ทราบ');
  assert.equal(restoreNote({ id: 3, supplier_name: 'ผัก', status: 'saved' }), 'กู้คืนแล้ว · ผัก กลับเป็นบันทึกแล้ว');
  assert.equal(restoreNote({ id: 3, status: 'draft' }), 'กู้คืนแล้ว · บิล #3 กลับเป็นร่าง');
  assert.equal(restoreReport({ saved: 2, draft: 1 }), 'กู้คืนแล้ว 3 ใบ (บันทึกแล้ว 2 · ร่าง 1)');
  assert.equal(restoreReport({ draft: 1, failed: 2, left: 3 }), 'กู้คืนแล้ว 1 ใบ (ร่าง 1) · ไม่สำเร็จ 2 ใบ · ยังไม่ได้ทำ 3 ใบ (ต้องใส่ PIN ใหม่)');
  assert.equal(restoreReport({ failed: 1 }), 'กู้คืนแล้ว 0 ใบ · ไม่สำเร็จ 1 ใบ', 'honest when nothing came back');
  // หน้า "ที่ลบ" ไม่ถูกจำเป็นมุมมอง: เปิดใหม่กลับไปมุมมองก่อนหน้า
  const base = { preset: 'round', range: { from: '2026-12-01', to: '2026-12-15' }, filters: EMPTY_FILTERS, sort: { key: 'doc_date', dir: 'desc' } };
  assert.equal(viewToStore({ ...base, view: 'deleted' }), null);
  assert.equal(readView(JSON.stringify({ view: 'deleted' }), '2026-12-15').view, 'bills');
  assert.equal(readView(viewToStore({ ...base, view: 'shops' }), '2026-12-15').view, 'shops');
});

test('payables desk history: one short Thai line per event in Bangkok time; unknown actions and fields still read sensibly', async () => {
  const { historyLine } = await import('../src/pages/payables/payables-desk-logic.js');
  const today = '2026-12-15';
  const line = (action, changes, extra = {}) => historyLine({ id: 1, created_at: '2026-12-15T07:05:00.000Z', actor_kind: 'pin', actor_name: 'บัญชี (PIN)', action, changes, ...extra }, today);
  assert.deepEqual(line('void', { status: 'saved' }), { when: 'วันนี้ 14:05', full: '15 ธ.ค. 2569 14:05 น.', who: 'บัญชี (PIN)', what: 'ลบบิล' });
  assert.equal(line('update', { total: [1200, 1250] }).what, 'แก้ยอดรวม 1,200.00 → 1,250.00');
  assert.equal(line('update', { doc_date: ['2026-12-09', '2026-12-10'], doc_ref: [null, 'R-9'] }).what, 'แก้วันที่บนบิล 9 ธ.ค. 2569 → 10 ธ.ค. 2569 · แก้เลขที่บิล — → R-9');
  assert.equal(line('update', { status: ['draft', 'saved'], shop: ['ก', 'ข'] }).what, 'บันทึกบิล · แก้ร้าน ก → ข');
  assert.equal(line('update', { status: ['saved', 'draft'] }).what, 'ย้ายกลับเป็นร่าง');
  assert.equal(line('update', { note: [null, 'x'.repeat(80)] }).what, `แก้หมายเหตุ — → ${'x'.repeat(39)}…`, 'long notes are shortened');
  assert.equal(line('update', { colour: ['red', 'blue'] }).what, 'แก้colour red → blue', 'an unknown field still shows');
  assert.equal(line('update', null).what, 'แก้บิล');
  assert.equal(line('create', { source: 'app', shop: 'พิสมัย', doc_date: '2026-12-10' }).what, 'สร้างบิล · พิสมัย · 10 ธ.ค. 2569');
  assert.equal(line('create', { source: 'line' }, { actor_kind: 'line', actor_name: 'LINE · แอน' }).who, 'LINE · แอน');
  assert.equal(line('page', { page_no: 2 }).what, 'แนบรูปหน้า 2');
  assert.equal(line('read_request', { auto_save: true }).what, 'ขอให้ AI อ่าน (ครบแล้วบันทึกเอง)');
  const ai = line('ai_result', { set: { total: 1200, doc_ref: 'R-9' }, auto_saved: true }, { actor_kind: 'ai', actor_name: 'AI' });
  assert.equal(ai.who, 'AI'); assert.equal(ai.what, 'AI อ่านเสร็จ บันทึกอัตโนมัติ · ยอด 1,200.00 · เลขที่ R-9');
  assert.equal(line('ai_result', { set: {}, auto_saved: false }).what, 'AI อ่านเสร็จ · อ่านยอดไม่ได้');
  assert.equal(line('ai_result', { lines_only: true }).what, 'AI อ่านเสร็จ (บิลบันทึกไปแล้ว เก็บแค่รายการ)');
  assert.equal(line('read_failed', { gave_up: false }).what, 'AI อ่านไม่สำเร็จ จะลองใหม่');
  assert.equal(line('read_failed', { gave_up: true }).what, 'AI อ่านไม่ได้ ต้องกรอกเอง');
  assert.equal(line('restore', { status: 'saved' }).what, 'กู้คืน กลับเป็นบันทึกแล้ว');
  assert.equal(line('restore', { status: 'draft', wanted: 'saved', read: 'queued' }).what, 'กู้คืน กลับเป็นร่าง (ข้อมูลไม่ครบ บันทึกไม่ได้) · เข้าคิว AI อ่านใหม่');
  assert.equal(line('restore', { status: 'draft', read: 'none' }).what, 'กู้คืน กลับเป็นร่าง · กด "ให้ AI อ่านใหม่" ได้');
  assert.equal(line('merge', null).what, 'ทำรายการ (merge)', 'an unknown action still shows');
  const odd = historyLine({ id: 9, created_at: null, actor_kind: 'robot', actor_name: '', action: undefined, changes: 'x' }, today);
  assert.deepEqual(odd, { when: '—', full: '', who: 'ไม่ทราบ', what: 'ทำรายการ' });
  assert.equal(historyLine({ actor_kind: 'pin', action: 'void' }, today).who, 'บัญชี (PIN)');
  assert.equal(historyLine({ actor_kind: 'system', action: 'void' }, today).who, 'ระบบ');
});

test('payables desk deleted view and history wiring: own API calls, filters hidden, one restore at a time, 401/403 go through fail, nothing extra prints', async () => {
  const page = await read('../src/pages/payables/PayablesDesk.jsx');
  const api = await read('../src/api/payables.js');
  assert.match(api, /deleted: \(\) => data\(apiClient\.get\(`\$\{base\}\/bills`, config\(\{ params: \{ deleted: 1 \} \}\)\)\)/);
  assert.match(api, /restore: id => written\(apiClient\.post\(`\$\{bill\(id\)\}\/restore`, \{\}, writeConfig\(\)\)\)/, 'a write (16 ธ.ค. 2569: carries the agent reason header in Claude mode)');
  assert.match(api, /history: id => data\(apiClient\.get\(`\$\{bill\(id\)\}\/history`, config\(\)\)\)/);
  assert.match(page, /aria-pressed=\{view === 'deleted'\} onClick=\{\(\) => setView\('deleted'\)\}>ที่ลบ<\/button>/);
  assert.match(page, /\{view !== 'deleted' && <section className="pbd-filters"/, 'date range and filters do not apply to deleted bills: hidden');
  assert.match(page, /\{view !== 'deleted' && <section className="pbd-stats"/);
  assert.match(page, /disabled=\{!filtered\.length \|\| view === 'deleted'\} onClick=\{exportCsv\}/);
  assert.match(page, /view === 'deleted' \? <DeletedView today=\{today\} onFail=\{fail\} onDone=\{setDone\} onRestored=\{load\} \/>/, 'after a restore the normal list reloads');
  assert.match(page, /for \(const \[index, row\] of targets\.entries\(\)\) \{\n\s+let bill;\n\s+try \{\n\s+bill = await payablesAPI\.restore\(row\.id\);/, 'one request at a time');
  assert.match(page, /if \(needsPin\(failure\)\) \{ tally\.left = targets\.length - index; .*onFail\(failure\); break; \}/);
  assert.match(page, /setError\(`กู้คืนไม่สำเร็จ \$\{failed\.length\} ใบ: \$\{failed\.join\(' · '\)\}`\)/);
  assert.match(page, /onDone\(targets\.length === 1 && last \? restoreNote\(last\) : restoreReport\(/, 'the toast says what each bill came back as');
  assert.match(page, /setRows\(current => current && current\.filter\(item => item\.id !== row\.id\)\);/);
  assert.match(page, />กู้คืนที่เลือก<\/button>/);
  assert.match(page, /setDone\('ลบบิลแล้ว · กู้คืนได้ที่ "ที่ลบ"'\)/, 'after a delete, say where to get it back');
  assert.match(page, /action === 'remove' && ok \? ' · กู้คืนได้ที่ "ที่ลบ"' : ''/);
  assert.match(page, /<details className="pbd-history" onToggle=\{toggleHistory\}>/);
  assert.match(page, /if \(open\) loadHistory\(\);/, 'history loads when opened');
  assert.match(page, /historyLine\(event, today\)/);
  assert.match(page, /if \(needsPin\(failure\)\) onFail\(failure\); else setHistoryError\(message\(failure\)\);/, 'PIN expiry goes through fail; other errors show in the section');
  // ของเดิมยังอยู่
  assert.match(page, /confirmDelete \? 'กดอีกครั้งเพื่อลบ' : 'ลบบิล'/);
  assert.match(page, /if \(view !== 'bills' \|\| !filtered\.length/, 'arrow keys still only move through bills');
  const css = await read('../src/pages/payables/payables-desk.css');
  assert.match(css, /@media print \{[\s\S]*\.solao \.pbd-noprint, \.solao \.pbd-history \{ display: none !important; \}/);
  assert.match(css, /\.solao \.pbd-deleted \.pbd-table tbody tr \{ cursor: default; \}/);
  for (const [name, text] of [['PayablesDesk.jsx', page], ['payables-desk-logic.js', await read('../src/pages/payables/payables-desk-logic.js')]]) {
    assert.doesNotMatch(text, /\uFEFF/u, `${name}: no literal BOM`);
    assert.doesNotMatch(text, /[\u00A0\u2000-\u200B\u2028\u2029\u202F\u205F\u3000]/u, `${name}: no irregular whitespace`);
  }
});
