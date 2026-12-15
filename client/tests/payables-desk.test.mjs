import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { LIST_LIMIT, MAX_RANGE_DAYS, draftOk, filterSummary, uploadNote, bulkSavable, csvName, deskStatus, deskTotals, filterRows, presetRange, rangeError, shopOptions, shopSummary, sortRows, toCsv } from '../src/pages/payables/payables-desk-logic.js';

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
  assert.ok(csv.startsWith('\uFEFFวันที่บนบิล,ร้าน,เลขที่บิล,ยอดรวม,สถานะ,ช่องทาง,หมายเหตุ,รหัสบิล\r\n'));
  assert.match(csv, /2026-12-03,ผัก,V-9,1500\.50,ต้องตรวจ,LINE,ยอดไม่ตรงบิล,3\r\n/);
  assert.match(toCsv([{ ...rows[0], note: 'ขาด "2" ลัง, ทอน' }]), /"ขาด ""2"" ลัง, ทอน"/, 'quotes and commas are escaped');
  assert.equal(csvName('2026-12-01', '2026-12-15'), 'วางบิลเจ้าหนี้_2026-12-01_2026-12-15.csv');
});

test('payables desk page: route, PIN, table, edit panel, bulk actions, upload, export, and a link from the phone page', async () => {
  const app = await read('../src/App.jsx');
  assert.match(app, /const PayablesDesk = lazyNamed\(\(\) => import\('\.\/pages\/payables\/PayablesDesk'\), 'PayablesDesk'\);/);
  assert.match(app, /<Route path="\/payables\/desk" element=\{<PayablesDesk \/>\} \/>/);
  const page = await read('../src/pages/payables/PayablesDesk.jsx');
  assert.match(page, /payablesAPI\.bills\(\{ from: range\.from, to: range\.to \}\)/, 'one request per date range, filters run in the page');
  assert.match(page, /if \(needsPin\(failure\)\) \{ payablesSession\.clear\(\); setAuthed\(false\); return; \}/);
  assert.match(page, /<DeskPin onDone=/);
  for (const label of ['วันที่บนบิล', 'ร้าน', 'เลขที่บิล', 'ยอดรวม', 'สถานะ']) assert.match(page, new RegExp(`<SortHead label="${label}"`));
  assert.match(page, /const saved = await payablesAPI\.update\(id, formBody\(form, status\)\);/);
  assert.match(page, /disabled=\{busy \|\| !canSave\(form\)\} onClick=\{\(\) => save\('saved'\)\}/);
  assert.match(page, /confirmDelete \? 'กดอีกครั้งเพื่อลบ' : 'ลบบิล'/, 'delete asks twice');
  assert.match(page, /const savable = pickedRows\.filter\(bulkSavable\);/);
  assert.match(page, /changed\(await payablesAPI\.update\(row\.id, \{ status: 'saved' \}\)\)/);
  assert.match(page, /confirmBulk \? `กดอีกครั้งเพื่อลบ \$\{pickedRows\.length\} ใบ` : 'ลบที่เลือก'/, 'bulk delete asks twice');
  assert.match(page, /payablesAPI\.read\(created\.id, \{ keep_date: true, auto_save: true \}\)/, 'uploaded files use the date picked on the computer');
  assert.match(page, /<input type="file" accept="image\/\*" multiple/);
  assert.match(page, /new Blob\(\[toCsv\(filtered\)\]/);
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
  assert.match(page, /disabled=\{busy \|\| !draftOk\(form\) \|\| !dirty && bill\.status !== 'saved'\}/);
  assert.match(page, /if \(seq === loadSeq\.current\) \{ setRows\(items\); setError\(''\); \}/, 'a slow answer for an old date range never replaces the new one');
  assert.match(page, /if \(rangeError\(range\.from, range\.to\)\) \{ setRows\(null\); return; \}/, 'a bad range does not keep showing the old table');
  assert.match(page, /catch \(second\) \{ if \(needsPin\(second\)\) throw second; unread \+= 1; \}/);
  assert.match(page, /onDone\(uploadNote\(sent, unread\), true\)/);
  assert.match(page, /rows\.length >= LIST_LIMIT && <Toast status="error">/);
  assert.match(page, /className="pbd-print-head"/);
  assert.match(page, /view === 'bills' && pickedRows\.length > 0 &&/);
  const css = await read('../src/pages/payables/payables-desk.css');
  assert.match(css, /\.solao \.pbd-print-head \{ display: none; \}/);
  assert.match(css, /\.solao \.pbd-print-head \{ display: block;/);
});
