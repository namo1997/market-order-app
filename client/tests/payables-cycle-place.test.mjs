import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { DROP_MEMORY_SHOPS, deferredNote, dropBody, dropText, formBody, formOf, groupByShop, monthCycleTag, placeSplitLine, placeTable, readDropMemory, rememberDrop, rememberedDrop,
  roundOf } from '../src/pages/payables/payables-logic.js';
import { EMPTY_FILTERS, bulkEditOf, bulkEditStep, bulkEditSummary, filterRows, filterSummary, historyLine, presetRange, presetRound, readView, roundKeyOf, roundNotice, toCsv,
  viewToStore } from '../src/pages/payables/payables-desk-logic.js';

// นักบัญชีขอ (16 ธ.ค. 2569): ร้านวางบิลเดือนละครั้ง · เจ้าของ (16 ธ.ค. 2569): ที่ลงของ คันคลอง/สันกำแพง → ผลิต/หน้าร้าน/ส่วนกลาง
const read = path => readFile(new URL(path, import.meta.url), 'utf8');
const TODAY = '2026-12-16';

test('round labels: monthly tag shows the real last day; round 1 says where monthly bills will count and when they are paid', () => {
  const nov1 = roundOf('2026-11-05'), nov2 = roundOf('2026-11-20');
  assert.equal(nov1.key, '2026-11-1'); assert.equal(nov2.key, '2026-11-2');
  assert.equal(monthCycleTag(nov2), 'วางบิลเดือนละครั้ง · 1–30 พ.ย.');
  assert.equal(monthCycleTag(roundOf('2028-02-20')), 'วางบิลเดือนละครั้ง · 1–29 ก.พ.', 'leap year');
  assert.equal(monthCycleTag(roundOf('2027-02-20')), 'วางบิลเดือนละครั้ง · 1–28 ก.พ.');
  assert.equal(deferredNote(nov1), 'ยังไม่รวมในรอบนี้ จะรวมในรอบ 16–30 พ.ย. 2569 (จ่าย 5 ธ.ค. 2569)');
  assert.equal(deferredNote(roundOf('2026-12-02')), 'ยังไม่รวมในรอบนี้ จะรวมในรอบ 16–31 ธ.ค. 2569 (จ่าย 5 ม.ค. 2570)', 'December → January next year');
});

test('desk presets: "รอบนี้"/"รอบก่อน" load the server round; other presets and typed dates stay plain ranges', () => {
  assert.equal(presetRound('round', TODAY).key, '2026-12-2'); assert.equal(presetRound('prevRound', TODAY).key, '2026-12-1');
  for (const preset of ['month', 'prevMonth', 'week', 'shopYear', 'custom']) assert.equal(presetRound(preset, TODAY), null, preset);
  assert.equal(roundKeyOf('round', presetRange('round', TODAY), TODAY), '2026-12-2');
  assert.equal(roundKeyOf('round', { from: '2026-12-16', to: '2026-12-20' }, TODAY), '', 'range no longer the round = plain');
  assert.equal(roundKeyOf('month', presetRange('month', TODAY), TODAY), '');
  assert.deepEqual(presetRange('round', TODAY), { from: '2026-12-16', to: '2026-12-31' }, 'dates shown are unchanged');
});

test('desk round notice: round 1 tells about monthly shops that are not in the list; round 2 says their 1–15 bills are included', () => {
  const nov1 = roundOf('2026-11-05'), nov2 = roundOf('2026-11-20');
  const first = { items: [], monthly: { shops: [{}, {}], bill_count: 3, draft_count: 1, total: 1234.5, items: [] } };
  assert.equal(roundNotice(first, nov1), 'ร้านวางบิลเดือนละครั้ง 2 ร้าน · 3 บิล ยอด 1,234.50 บาท · ร่าง 1 ไม่อยู่ในรายการนี้ · ยังไม่รวมในรอบนี้ จะรวมในรอบ 16–30 พ.ย. 2569 (จ่าย 5 ธ.ค. 2569)');
  const second = { monthly: null, items: [{ supplier_key: 'sm:1', cycle: 'month', doc_date: '2026-11-03' }, { supplier_key: 'sm:1', cycle: 'month', doc_date: '2026-11-20' },
    { supplier_key: 'sm:3', cycle: 'month', doc_date: '2026-11-02' }, { supplier_key: 'sm:2', cycle: 'half', doc_date: '2026-11-18' }] };
  assert.equal(roundNotice(second, nov2), 'รวมบิลวันที่ 1–15 ของร้านวางบิลเดือนละครั้ง 2 ร้าน (2 บิล) ไว้ในรอบนี้แล้ว');
  assert.equal(roundNotice({ items: [], monthly: { shops: [], bill_count: 0, draft_count: 0, total: 0 } }, nov1), '');
  assert.equal(roundNotice(null, nov1), '');
});

test('phone and desk show the same round: both read GET /round, and the shop groups add up to the server total', async () => {
  const phone = await read('../src/pages/payables/Payables.jsx');
  const desk = await read('../src/pages/payables/PayablesDesk.jsx');
  assert.match(phone, /payablesAPI\.round\(round\.key, place === 'all' \? \{\} : \{ drop_place: place \}\)/);
  assert.match(phone, /baht\(totals\.total\)/, 'hero and print use the server total');
  assert.doesNotMatch(phone, /payablesAPI\.summary\(/, 'no second source for the round total');
  assert.match(desk, /const round = roundKey && !longShop \? await payablesAPI\.round\(roundKey\) : null;/);
  assert.match(desk, /const items = round \? round\.items : /);
  // ร้านในรอบ (หน้ามือถือ) รวมกันได้ยอดของ server เสมอ เพราะมาจากรายการชุดเดียวกัน
  const items = [{ id: 1, supplier_key: 'sm:1', supplier_name: 'ก', status: 'saved', total: 100, cycle: 'month', doc_date: '2026-11-03' },
    { id: 2, supplier_key: 'sm:1', supplier_name: 'ก', status: 'saved', total: '200.25', cycle: 'month', doc_date: '2026-11-20' },
    { id: 3, supplier_key: 'sm:2', supplier_name: 'ข', status: 'draft', total: 9, cycle: 'half', doc_date: '2026-11-18' }];
  const groups = groupByShop(items);
  assert.equal(groups.reduce((sum, shop) => sum + shop.total, 0), 300.25);
  assert.equal(groups.reduce((sum, shop) => sum + shop.saved.length, 0), 2);
  assert.equal(groups.reduce((sum, shop) => sum + shop.drafts.length, 0), 1);
  const api = await read('../src/api/payables.js');
  assert.match(api, /round: \(key, params = \{\}\) => data\(apiClient\.get\(`\$\{base\}\/round`, config\(\{ params: \{ round: key, \.\.\.params \} \}\)\)\)/);
  assert.match(api, /setCycle: \(supplierKey, cycle\) => data\(apiClient\.put\(`\$\{base\}\/suppliers\/\$\{encodeURIComponent\(supplierKey\)\}\/cycle`, \{ cycle \}/);
});

test('phone bundle stays apart from the desk: the phone page and shared logic never import desk logic', async () => {
  const phone = await read('../src/pages/payables/Payables.jsx');
  const logic = await read('../src/pages/payables/payables-logic.js');
  assert.doesNotMatch(phone, /payables-desk-logic|payables-agent-logic/);
  assert.doesNotMatch(logic, /^import /m, 'shared phone logic has no imports');
});

test('remembered place: this shop first, then the last one used on this device, then nothing; junk ignored; capped', () => {
  assert.deepEqual(readDropMemory(null), { last: null, shops: {} });
  assert.deepEqual(readDropMemory('{bad'), { last: null, shops: {} });
  assert.deepEqual(readDropMemory(JSON.stringify({ last: { place: 'xx', section: 'front' }, shops: { 'sm:1': { place: 'kk', section: 'front' }, none: { place: 'kk', section: 'front' }, 'sm:2': { place: 'kk' } } })),
    { last: null, shops: { 'sm:1': { place: 'kk', section: 'front' } } });
  let memory = readDropMemory(null);
  assert.equal(rememberedDrop(memory, 'sm:1'), null, 'first time: nothing chosen for you');
  memory = rememberDrop(memory, 'sm:1', { place: 'kk', section: 'production' });
  memory = rememberDrop(memory, 'sm:2', { place: 'sk', section: 'front' });
  assert.deepEqual(rememberedDrop(memory, 'sm:1'), { place: 'kk', section: 'production' }, 'this shop');
  assert.deepEqual(rememberedDrop(memory, 'sm:9'), { place: 'sk', section: 'front' }, 'another shop: last used');
  assert.equal(rememberDrop(memory, 'sm:1', { place: 'kk', section: '' }), memory, 'half a choice is not remembered');
  let many = readDropMemory(null);
  for (let i = 1; i <= DROP_MEMORY_SHOPS + 5; i += 1) many = rememberDrop(many, `sm:${i}`, { place: 'kk', section: 'front' });
  assert.equal(Object.keys(many.shops).length, DROP_MEMORY_SHOPS); assert.equal(many.shops['sm:1'], undefined, 'oldest drops off first');
  assert.ok(many.shops[`sm:${DROP_MEMORY_SHOPS + 5}`]);
});

test('place text and form: both steps or nothing is sent; not specified never blocks saving', () => {
  assert.equal(dropText({ drop_place: 'kk', drop_section: 'production' }), 'คันคลอง · ผลิต');
  assert.equal(dropText({ drop_place: 'sk', drop_section: 'central' }), 'สันกำแพง · ส่วนกลาง');
  assert.equal(dropText({}), ''); assert.equal(dropText({ drop_place: 'kk' }), '');
  assert.deepEqual(dropBody({ place: 'kk', section: 'front' }), { drop_place: 'kk', drop_section: 'front' }); assert.deepEqual(dropBody({ place: 'kk', section: '' }), {});
  const form = formOf({ doc_ref: '7', doc_date: '2026-12-10', total: 10, supplier_key: 'sm:1', supplier_name: 'ก', drop_place: 'sk', drop_section: 'front' });
  assert.deepEqual([form.drop_place, form.drop_section], ['sk', 'front']);
  assert.deepEqual(formBody(form, 'saved'), { doc_ref: '7', doc_date: '2026-12-10', total: 10, status: 'saved', note: '', supplier_key: 'sm:1', drop_place: 'sk', drop_section: 'front' });
  assert.equal('drop_place' in formBody({ ...form, drop_section: '' }, 'saved'), false, 'half a choice is not sent');
});

test('round print helpers: split line by place (empty places hidden) and a place × section table', () => {
  const cell = (total, bills = 1) => ({ total, bill_count: bills, draft_count: 0 });
  const byPlace = { kk: { ...cell(150, 2), sections: { production: cell(100), front: cell(50), central: cell(0, 0), none: cell(0, 0) } },
    sk: { ...cell(0, 0), sections: { production: cell(0, 0), front: cell(0, 0), central: cell(0, 0), none: cell(0, 0) } }, none: { ...cell(70), sections: { none: cell(70) } } };
  assert.equal(placeSplitLine(byPlace), 'คันคลอง 150.00 · ยังไม่ระบุ 70.00');
  assert.equal(placeSplitLine(null), '');
  assert.deepEqual(placeTable(byPlace).map(row => [row.label, ...row.cells, row.total]), [['คันคลอง', 100, 50, 0, 0, 150], ['สันกำแพง', 0, 0, 0, 0, 0], ['ยังไม่ระบุ', null, null, null, 70, 70]]);
});

test('desk filters: place then section; totals follow the filtered rows; the view remembers it; CSV has two place columns', () => {
  const rows = [{ id: 1, status: 'saved', total: 10, supplier_key: 'sm:1', supplier_name: 'ก', drop_place: 'kk', drop_section: 'production', doc_date: '2026-12-01' },
    { id: 2, status: 'saved', total: 20, supplier_key: 'sm:1', supplier_name: 'ก', drop_place: 'kk', drop_section: 'front', doc_date: '2026-12-02' },
    { id: 3, status: 'saved', total: 30, supplier_key: 'sm:2', supplier_name: 'ข', drop_place: 'sk', drop_section: 'front', doc_date: '2026-12-03' },
    { id: 4, status: 'draft', total: null, supplier_key: 'none', supplier_name: 'รอระบุร้าน', drop_place: null, drop_section: null, doc_date: '2026-12-04', source: 'line' }];
  const pick = filters => filterRows(rows, { ...EMPTY_FILTERS, ...filters }).map(row => row.id);
  assert.deepEqual(pick({}), [1, 2, 3, 4]);
  assert.deepEqual(pick({ place: 'kk' }), [1, 2]); assert.deepEqual(pick({ place: 'kk', section: 'front' }), [2]);
  assert.deepEqual(pick({ place: 'none' }), [4]); assert.deepEqual(pick({ place: 'none', section: 'front' }), [4], 'no section under "not specified"');
  assert.deepEqual(pick({ place: 'all', section: 'front' }), [1, 2, 3, 4], 'section needs a place');
  assert.equal(filterSummary({ ...EMPTY_FILTERS, place: 'sk', section: 'central' }), 'สันกำแพง · ส่วนกลาง');
  const stored = viewToStore({ preset: 'round', range: presetRange('round', TODAY), filters: { ...EMPTY_FILTERS, place: 'kk', section: 'production' }, sort: { key: 'doc_date', dir: 'desc' }, view: 'bills' });
  assert.deepEqual(readView(stored, TODAY).filters, { ...EMPTY_FILTERS, place: 'kk', section: 'production' });
  assert.deepEqual(readView(JSON.stringify({ filters: { place: 'none', section: 'front' } }), TODAY).filters, { ...EMPTY_FILTERS, place: 'none', section: 'all' });
  assert.deepEqual(readView(JSON.stringify({ filters: { place: 'cm', section: 'x' } }), TODAY).filters, EMPTY_FILTERS);
  const csv = toCsv(rows).split('\r\n');
  // Stage I (16 ธ.ค. 69): ต่อท้ายคอลัมน์ "แบ่งหลายที่" (บิลไม่แบ่ง = ว่าง)
  assert.match(csv[0], /,ที่ลงของ,ส่วน,แบ่งหลายที่$/);
  assert.match(csv[1], /,คันคลอง,ผลิต,$/); assert.match(csv[4], /,,,$/);
});

test('desk bulk edit: place for many bills (both steps), also on paid bills; same place = skipped', () => {
  const edit = bulkEditOf({ drop: { place: 'sk', section: 'central' } });
  assert.deepEqual(edit.drop, { place: 'sk', section: 'central' });
  assert.equal(bulkEditOf({ drop: { place: 'sk', section: '' } }).drop, null);
  assert.deepEqual(bulkEditStep({ id: 1, status: 'saved', paid_at: '2026-12-10', drop_place: null }, edit), { body: { drop_place: 'sk', drop_section: 'central' } }, 'not locked by the paid mark');
  assert.deepEqual(bulkEditStep({ id: 2, status: 'draft', drop_place: 'sk', drop_section: 'central' }, edit), { skip: 'same' });
  assert.match(bulkEditSummary(edit, [{ id: 1, status: 'saved' }]).text, /ตั้งที่ลงของเป็น สันกำแพง · ส่วนกลาง ใน 1 ใบ/);
});

test('history: place changes read as one line; creation shows the place', () => {
  assert.equal(historyLine({ action: 'update', actor_kind: 'pin', changes: { drop_place: [null, 'kk'], drop_section: [null, 'front'] } }, TODAY).what, 'แก้ที่ลงของ ยังไม่ระบุ → คันคลอง · หน้าร้าน');
  assert.equal(historyLine({ action: 'update', actor_kind: 'pin', changes: { drop_place: ['kk', 'sk'], drop_section: ['front', 'central'] } }, TODAY).what, 'แก้ที่ลงของ คันคลอง · หน้าร้าน → สันกำแพง · ส่วนกลาง');
  assert.equal(historyLine({ action: 'update', actor_kind: 'pin', changes: { drop_section: ['front', 'production'] } }, TODAY).what, 'แก้ส่วน หน้าร้าน → ผลิต');
  assert.equal(historyLine({ action: 'create', actor_kind: 'pin', changes: { source: 'app', shop: 'ก', doc_date: '2026-12-10', drop_place: 'kk', drop_section: 'production' } }, TODAY).what,
    'สร้างบิล · ก · 10 ธ.ค. 2569 · คันคลอง · ผลิต');
});
