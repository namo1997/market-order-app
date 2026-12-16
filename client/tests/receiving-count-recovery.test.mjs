import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { harness } from './receiving-harness.mjs';
import { cleanup, track, fakeFile, chooseFile, deferred, clock, historyBrowser } from './review-a-port-harness.mjs';
import { mergeCountDocument, countLinesDiffer, saveCountProgress, restoreCountProgress, clearCountProgress, countKey } from '../src/pages/receiving/count-progress.js';
import { createWebBack } from '../src/pages/receiving/web-back-guard.js';
import { bangkokDate } from '../src/pages/receiving/receiving-utils.js';
afterEach(cleanup);

// Flaky network on kitchen phones (2026-12-09): a lost early-read or count response must not strand the
// blind count, and typed counts must survive a reload, a killed WebView, an expired session and web Back.
const user = { id: 12, name: 'ผู้รับ', role: 'user', branch_id: 1, department_id: 10 };
const line = (id, patch = {}) => ({ id, line_no: id, product_id: 10 + id, product_name: `สินค้า ${id}`, unit_text: 'กก.', unit_id: 2, order_item_id: null, ...patch });
const billRow = id => ({ id, line_no: id, product_id: null, product_name: null, unit_text: 'ถุง', unit_id: null, order_item_id: null, bill_name: 'ของในบิล' });
const blindDoc = (patch = {}) => ({ id: 31, client_uuid: 'u-31', status: 'draft', kind: 'bill', scope: 'department', branch_id: 1, department_id: 10,
  supplier_master_id: 4, supplier_name_text: 'ร้านผัก', delivery_date: '2026-12-09', counted_complete_at: null, blind: true, images: [], warnings: [],
  ocr: { status: 'locked' }, early_read: null, has_receiver_signature: false, lines: [line(1), line(2)], ...patch });
const clone = value => JSON.parse(JSON.stringify(value));
const lost = () => ({ request: {} });
const history = [{ id: 7, name: 'ขาหมูบด', unit_id: 2, unit_name: 'กิโลกรัม' }];

// Fake server with the real count rules: every server row must be counted, the saved count reveals the bill.
function server(initial = blindDoc()) {
  const s = { doc: initial, calls: [], down: new Set(), ocr: null, afterCountOcr: 'done', saved: null };
  const step = name => { s.calls.push(name); if (s.down.has(name)) throw lost(); };
  s.api = {
    supplierProducts: async () => history,
    expected: async () => [], list: async () => [s.doc],
    get: async () => { step('get'); return clone(s.doc); },
    uploadImage: async (id, pageNo) => { s.doc = { ...s.doc, images: [...s.doc.images, { id: 100 + pageNo, page_no: pageNo }] }; return { image_id: 100 + pageNo }; },
    ocr: async () => { step('ocr'); return s.ocr ? s.ocr() : clone(s.doc); },
    count: async (id, body) => {
      step(body.check_only ? 'check' : 'count');
      // Real server: the preflight of an already counted receipt fails on rows sent without an id.
      if (s.doc.counted_complete_at && body.check_only && body.lines.some(row => !row.id)) throw { response: { status: 500, data: {} } };
      const local = body.lines.filter(row => !row.id);
      if (!s.doc.counted_complete_at && (body.lines.length - local.length !== s.doc.lines.length || !s.doc.lines.every(row => body.lines.some(input => input.id === row.id))
        || local.some(row => s.doc.lines.some(old => old.product_id === row.product_id)))) throw { response: { status: 422, data: { code: 'VALIDATION_FAILED' } } };
      if (body.check_only) return { count_warnings: [] };
      if (!s.doc.counted_complete_at) {
        s.saved = clone(body);
        const rows = [...s.doc.lines, ...local.map((row, index) => line(90 + index, { product_id: row.product_id, product_name: `เพิ่ม ${row.product_id}` }))];
        s.doc = { ...s.doc, blind: false, early_read: undefined, counted_complete_at: '2026-12-09T01:00:00Z', ocr: { status: s.afterCountOcr },
          lines: rows.map(row => { const input = body.lines.find(item => item.id === row.id) || local.find(item => item.product_id === row.product_id);
            return { ...row, product_name: row.product_name || row.bill_name, bill_text: row.bill_name || '', counted_quantity: input.counted_quantity, quantity_received: input.counted_quantity,
              quantity_billed: null, unit_price: null, amount: null, remember_alias: false, match: { source: 'manual', confidence: 1 } }; }) };
      }
      if (s.down.has('count-response')) throw lost();
      return clone(s.doc);
    },
  };
  return s;
}
const mount = async (s, props = {}, runtime = {}, browser = {}) => track(await harness('DocumentEditor',
  { initialDocument: clone(s.doc), user, onBack() {}, onChanged() {}, ...props }, s.api, {}, browser, runtime));
const text = h => h.text(h.visible());
const stepOf = h => h.all().find(n => n.props['data-step']).props['data-step'];
const count = h => Object.fromEntries(h.visible().filter(n => n.type === 'input' && /^count--?\d+$/.test(n.props.id || '')).map(n => [n.props.id.slice(6), n.props.value]));
const type = async (h, name, value) => h.select(`นับได้ ${name}`, value);
const confirmLabel = 'ยืนยันการนับและเทียบบิล';
// Bill step -> one page -> blind count; the early read starts with the upload.
const toCount = async h => { await chooseFile(h); await h.click('ไปนับของจริง'); await h.settle(); assert.equal(stepOf(h), 'count'); };
const finishRead = s => { s.doc = { ...s.doc, early_read: 'done', lines: [...s.doc.lines, billRow(3)] }; };

test('bug 4: a lost early-read response is checked with the server; the finished read is merged, typed counts and added products stay, the count confirms', async () => {
  const s = server(); const read = deferred(); s.ocr = () => read.promise;
  const h = await mount(s); await toCount(h);
  assert.match(text(h), /กำลังอ่านรายการจากบิล…/);
  await type(h, 'สินค้า 1', '4'); await type(h, 'สินค้า 2', '0.5');
  await h.click('เพิ่มสินค้าที่มาส่ง'); await h.click('ขาหมูบดกิโลกรัม'); await type(h, 'ขาหมูบด', '3');
  finishRead(s); read.reject(lost()); await h.settle();
  assert.doesNotMatch(text(h), /อ่านบิลไม่สำเร็จ/, 'the read did not fail, only its response was lost');
  assert.match(text(h), /อ่านบิลแล้ว · ใส่ชื่อสินค้าให้/);
  assert.deepEqual(count(h), { 1: '4', 2: '0.5', 3: '', '-1': '3' }, 'typed counts stay; the bill row arrives empty');
  assert.match(text(h), /ของในบิล/); assert.match(text(h), /เหลือ 1 รายการที่ต้องนับ/);
  await type(h, 'ของในบิล', '2'); await h.click(confirmLabel); await h.click('ถูกต้อง ยืนยันการนับ');
  assert.deepEqual(s.saved.lines.map(row => [row.id ?? `p${row.product_id}`, row.counted_quantity]), [[1, '4'], [2, '0.5'], [3, '2'], ['p7', '3']]);
  assert.equal(stepOf(h), 'compare'); assert.equal(s.calls.filter(name => name === 'check').length, 1, 'no failed attempt on the way');
});

test('bug 4: when the server cannot be reached either, the failure shows; the count is reconciled before it is sent and no count is lost', async () => {
  const s = server(); const read = deferred(); s.ocr = () => read.promise;
  const h = await mount(s); await toCount(h);
  await type(h, 'สินค้า 1', '4'); await type(h, 'สินค้า 2', '1');
  finishRead(s); s.down.add('get'); read.reject(lost()); await h.settle();
  assert.match(text(h), /อ่านบิลไม่สำเร็จ · เพิ่มสินค้าเองได้/);
  s.down.delete('get'); s.calls.length = 0;
  await h.click(confirmLabel);
  assert.deepEqual(s.calls, ['get'], 'the server is asked first; a count that cannot pass is not sent');
  assert.deepEqual(count(h), { 1: '4', 2: '1', 3: '' }); assert.match(text(h), /รายการอัปเดตตามบิล · นับให้ครบแล้วยืนยันอีกครั้ง/);
  assert.equal(h.all().some(n => n.type === 'dialog'), false); assert.doesNotMatch(text(h), /ข้อมูลยังไม่ถูกต้อง/);
  await type(h, 'ของในบิล', '0'); await h.click(confirmLabel); await h.click('ถูกต้อง ยืนยันการนับ');
  assert.equal(s.saved.lines.length, 3); assert.equal(stepOf(h), 'compare');
});

test('bug 4: back online after an unreachable check asks the server again without a tap', async () => {
  const s = server(); const read = deferred(); s.ocr = () => read.promise;
  const props = { initialDocument: clone(s.doc), user, onBack() {}, onChanged() {}, online: true };
  const h = track(await harness('DocumentEditor', props, s.api)); await toCount(h);
  await type(h, 'สินค้า 1', '4');
  finishRead(s); s.down.add('get'); read.reject(lost()); await h.settle();
  props.online = false; await h.settle(); assert.match(text(h), /อ่านบิลไม่สำเร็จ/);
  s.down.delete('get'); props.online = true; await h.settle();
  assert.match(text(h), /อ่านบิลแล้ว/); assert.deepEqual(count(h), { 1: '4', 2: '', 3: '' });
});

test('bug 4: a read the server is still doing keeps polling after the lost response; a read the server marked failed shows the failure', async () => {
  const time = clock(); const s = server(); const read = deferred(); s.ocr = () => read.promise;
  const h = await mount(s, {}, time.runtime); await toCount(h);
  await type(h, 'สินค้า 1', '4');
  s.doc = { ...s.doc, early_read: 'pending' }; read.reject(lost()); await h.settle();
  assert.match(text(h), /กำลังอ่านรายการจากบิล…/); assert.equal(h.find(n => n.type === 'button' && h.text(n) === confirmLabel).props.disabled, true);
  await time.tick(3000); await h.settle(); assert.match(text(h), /กำลังอ่านรายการจากบิล…/);
  finishRead(s); await time.tick(3000); await h.settle();
  assert.match(text(h), /อ่านบิลแล้ว/); assert.deepEqual(count(h), { 1: '4', 2: '', 3: '' });

  const failed = server(); failed.ocr = async () => { failed.doc = { ...failed.doc, early_read: 'failed' }; throw { response: { status: 503, data: { code: 'OCR_UNAVAILABLE' } } }; };
  const g = await mount(failed); await toCount(g);
  assert.match(text(g), /อ่านบิลไม่สำเร็จ · เพิ่มสินค้าเองได้ ระบบจะอ่านอีกครั้งหลังนับ/);
});

test('bug 4: the promise is kept — a failed early read is tried once more after the count, and only once', async () => {
  const s = server(); let reads = 0; s.afterCountOcr = 'failed';
  s.ocr = async () => { reads++; if (reads === 1) { s.doc = { ...s.doc, early_read: 'failed' }; throw { response: { status: 503, data: { code: 'OCR_UNAVAILABLE' } } }; }
    s.doc = { ...s.doc, ocr: { status: 'done' } }; return clone(s.doc); };
  const h = await mount(s); await toCount(h);
  await type(h, 'สินค้า 1', '4'); await type(h, 'สินค้า 2', '1');
  await h.click(confirmLabel); await h.click('ถูกต้อง ยืนยันการนับ'); await h.settle();
  assert.equal(stepOf(h), 'compare'); assert.equal(reads, 2, 'read again after the count');
  await h.settle(); assert.equal(reads, 2);
  // A counted receipt opened later with a failed read is not read again on its own.
  const again = server({ ...clone(s.doc), ocr: { status: 'failed' } }); let later = 0; again.ocr = async () => { later++; return clone(again.doc); };
  await mount(again); assert.equal(later, 0);
});

test('bug 4: server rows that changed behind the page are merged when the count is rejected, instead of failing every time', async () => {
  const s = server(blindDoc({ images: [{ id: 101, page_no: 1 }] }));
  const h = await mount(s, { scanFirst: true }); assert.equal(stepOf(h), 'count');
  await type(h, 'สินค้า 1', '4'); await type(h, 'สินค้า 2', '1');
  finishRead(s);
  await h.click(confirmLabel);
  assert.deepEqual(s.calls, ['check', 'get']); assert.doesNotMatch(text(h), /ข้อมูลยังไม่ถูกต้อง/);
  assert.deepEqual(count(h), { 1: '4', 2: '1', 3: '' }); assert.match(text(h), /เหลือ 1 รายการที่ต้องนับ/);
});

test('bug 4: a saved count whose response was lost is detected on the retry and the receipt continues (rows added by hand included)', async () => {
  const s = server(blindDoc({ images: [{ id: 101, page_no: 1 }] }));
  const h = await mount(s, { scanFirst: true });
  await type(h, 'สินค้า 1', '4'); await type(h, 'สินค้า 2', '1');
  await h.click('เพิ่มสินค้าที่มาส่ง'); await h.click('ขาหมูบดกิโลกรัม'); await type(h, 'ขาหมูบด', '3');
  await h.click(confirmLabel);
  s.down.add('count-response'); s.down.add('get');
  await h.click('ถูกต้อง ยืนยันการนับ');
  assert.ok(s.doc.counted_complete_at, 'the server saved it'); assert.equal(stepOf(h), 'count'); assert.match(h.text(h.all()), /ยังไม่ทราบผลการส่ง/);
  await h.click('กลับไปแก้');
  assert.deepEqual(count(h), { 1: '4', 2: '1', '-1': '3' }, 'nothing typed is lost while the result is unknown');
  s.down.clear(); s.calls.length = 0;
  await h.click(confirmLabel); await h.settle();
  assert.deepEqual(s.calls.slice(0, 2), ['check', 'get'], 'the failed preflight is answered by asking the server');
  assert.equal(stepOf(h), 'compare', 'continues from the saved count'); assert.doesNotMatch(h.text(h.all()), /ยังไม่ทราบผลการส่ง/);
  assert.equal(h.events.get('beforeunload')?.size || 0, 0, 'nothing is left unsaved');
});

test('bug 4: "โหลดเอกสารล่าสุด" during the count keeps typed counts and added products, without asking', async () => {
  const s = server(blindDoc({ images: [{ id: 101, page_no: 1 }] }));
  const h = await mount(s, { scanFirst: true });
  await type(h, 'สินค้า 1', '4');
  await h.click('เพิ่มสินค้าที่มาส่ง'); await h.click('ขาหมูบดกิโลกรัม'); await type(h, 'ขาหมูบด', '3');
  // The bill read lists a new row and the product that was added by hand.
  s.doc = { ...s.doc, early_read: 'done', lines: [...s.doc.lines, billRow(3), line(4, { product_id: 7, product_name: 'ขาหมูบด' })] };
  await h.click('โหลดเอกสารล่าสุด');
  assert.equal(h.all().some(n => n.type === 'dialog'), false, 'no discard question: nothing is discarded');
  assert.equal(stepOf(h), 'count');
  assert.deepEqual(count(h), { 1: '4', 2: '', 3: '', 4: '3' }, 'the hand-added product keeps its count on the bill row');
});

const memory = () => { const map = new Map(); return { map, getItem: key => map.get(key) ?? null, setItem: (key, value) => map.set(key, value), removeItem: key => map.delete(key) }; };

test('bug 5: typed counts and added products are kept on the device, restored silently on reopening, and removed once the count is saved', async () => {
  const storage = memory(); const s = server(blindDoc({ images: [{ id: 101, page_no: 1 }], lines: [line(1), line(2), billRow(3)] }));
  const first = await mount(s, { scanFirst: true }, {}, { localStorage: storage });
  await type(first, 'สินค้า 1', '4'); await type(first, 'ของในบิล', '0');
  await first.click('เพิ่มสินค้าที่มาส่ง'); await first.click('ขาหมูบดกิโลกรัม'); await type(first, 'ขาหมูบด', '3');
  const stored = [...storage.map.values()].join('');
  assert.match(stored, /"1":"4"/); assert.doesNotMatch(stored, /ของในบิล|bill_name|bill_text/, 'nothing from the bill is stored');
  first.unmount(); // WebView killed / 401 redirect: no goodbye

  const again = await mount(s, {}, {}, { localStorage: storage }); // opened from the documents list
  assert.equal(stepOf(again), 'count', 'straight back to the count');
  assert.deepEqual(count(again), { 1: '4', 2: '', 3: '0', '-1': '3' });
  assert.match(text(again), /จำนวนที่นับค้างไว้ยังอยู่/); assert.equal(again.all().some(n => n.type === 'dialog'), false, 'no dialog');
  assert.equal(again.events.get('beforeunload').size, 1, 'restored counts are unsent work');
  await type(again, 'สินค้า 2', '1'); await again.click(confirmLabel); await again.click('ถูกต้อง ยืนยันการนับ'); await again.settle();
  assert.equal(stepOf(again), 'compare'); assert.equal(storage.map.size, 0, 'cleared after the count is saved');
});

test('bug 5: stored counts never reach another receipt, a counted receipt or a row that no longer exists', async () => {
  const storage = memory(); const doc = blindDoc();
  saveCountProgress(user, doc, { 1: '4', 2: '1' }, storage);
  const other = restoreCountProgress(user, blindDoc({ id: 32, client_uuid: 'u-32' }), storage);
  assert.equal(other.restored, false); assert.deepEqual(other.counts, { 1: '', 2: '' });
  assert.equal(restoreCountProgress({ ...user, id: 13 }, doc, storage).restored, false, 'another user');
  assert.equal(restoreCountProgress(user, { ...doc, department_id: 11 }, storage).restored, false, 'another department');
  const shrunk = restoreCountProgress(user, blindDoc({ lines: [line(2), line(5)] }), storage);
  assert.deepEqual(shrunk.counts, { 2: '1', 5: '' });
  // Same number, different receipt (e.g. another server): dropped, not restored.
  assert.equal(restoreCountProgress(user, blindDoc({ client_uuid: 'someone-else' }), storage).restored, false);
  assert.equal(storage.map.size, 0);
  saveCountProgress(user, doc, { 1: '4' }, storage);
  const counted = restoreCountProgress(user, { ...doc, counted_complete_at: '2026-12-09T01:00:00Z' }, storage);
  assert.equal(counted.restored, false); assert.equal(storage.map.size, 0, 'a counted receipt drops its entry');
  // Broken or blocked storage never breaks the count.
  const broken = { getItem() { throw Error('blocked'); }, setItem() { throw Error('blocked'); }, removeItem() { throw Error('blocked'); } };
  saveCountProgress(user, doc, { 1: '4' }, broken); assert.equal(restoreCountProgress(user, doc, broken).restored, false);
  storage.map.set(countKey(user, doc), '{not json'); assert.equal(restoreCountProgress(user, doc, storage).restored, false);
});

test('bug 5: storage holds a few recent receipts only and an added product returns with its count', () => {
  // Clock relative to the real time: clearCountProgress below has no clock parameter and expires entries by Date.now(),
  // so receipt 11 (saved at now + 4 days) must be "just now" or it expires with the rest (a fixed date broke this on 16 Dec 2026).
  const storage = memory(); const now = Date.now() - 4 * 24 * 60 * 60 * 1000;
  for (let id = 1; id <= 10; id++) saveCountProgress(user, blindDoc({ id, client_uuid: `u-${id}` }), { 1: String(id) }, storage, now + id);
  const all = JSON.parse([...storage.map.values()][0]);
  assert.deepEqual(Object.keys(all).map(Number), [3, 4, 5, 6, 7, 8, 9, 10]);
  saveCountProgress(user, blindDoc({ id: 11, client_uuid: 'u-11' }), { 1: '1' }, storage, now + 4 * 24 * 60 * 60 * 1000);
  assert.deepEqual(Object.keys(JSON.parse([...storage.map.values()][0])), ['11'], 'old entries expire');
  const withLocal = blindDoc({ lines: [line(1), { id: -1, product_id: 7, product_name: 'ขาหมูบด', unit_id: 2, unit_text: 'กิโลกรัม' }] });
  saveCountProgress(user, withLocal, { 1: '', '-1': '3' }, storage, now);
  const back = restoreCountProgress(user, blindDoc({ lines: [line(1)] }), storage);
  assert.equal(back.restored, true); assert.equal(back.nextLocalId, -2);
  assert.deepEqual(back.doc.lines.map(row => [row.id, row.product_id]), [[1, 11], [-1, 7]]); assert.deepEqual(back.counts, { 1: '', '-1': '3' });
  // The bill read listed that product meanwhile: the count lands on the server row, no duplicate row.
  const twin = restoreCountProgress(user, blindDoc({ lines: [line(1), line(4, { product_id: 7 })] }), storage);
  assert.deepEqual(twin.doc.lines.map(row => row.id), [1, 4]); assert.deepEqual(twin.counts, { 1: '', 4: '3' });
  clearCountProgress(user, withLocal, storage); assert.deepEqual(Object.keys(JSON.parse([...storage.map.values()][0])), ['11']);
});

test('bug 5: discarding on purpose removes the stored counts (leave dialog and the shell Back action)', async () => {
  const storage = memory(); const s = server(blindDoc({ images: [{ id: 101, page_no: 1 }] })); let left = 0;
  const h = await mount(s, { scanFirst: true, onBack: () => left++ }, {}, { localStorage: storage });
  await type(h, 'สินค้า 1', '4'); assert.equal(storage.map.size, 1);
  await h.click('กลับคิว'); await h.click('ออกโดยไม่บันทึก');
  assert.equal(left, 1); assert.equal(storage.map.size, 0);

  let registration = null;
  const g = await mount(s, { scanFirst: true, onBackActionChange: next => { if (next) registration = next; } }, {}, { localStorage: storage });
  await type(g, 'สินค้า 1', '4'); assert.equal(storage.map.size, 1);
  registration.back(); await g.settle(); // the shell asked before calling this
  assert.equal(storage.map.size, 0);
});

// Found on staging 2026-12-09: a no-bill receipt leaves the page from the Back action, and the page
// unmounts before the save effect runs — the stored counts must already be gone when it leaves.
test('bug 5: Back-discard on a no-bill count clears the stored counts before the page leaves', async () => {
  const storage = memory(); const s = server(blindDoc({ kind: 'manual_receipt' })); let registration = null, sizeAtLeave = null;
  const h = await mount(s, { onBack: () => { sizeAtLeave = storage.map.size; }, onBackActionChange: next => { if (next) registration = next; } }, {}, { localStorage: storage });
  await type(h, 'สินค้า 1', '4'); assert.equal(storage.map.size, 1);
  registration.back();
  assert.equal(sizeAtLeave, 0);
});

test('merge rules: counts follow row ids, vanished rows lose their count, a hand-added product joins the bill row once', () => {
  const current = { ...blindDoc(), lines: [line(1), line(2), { id: -1, product_id: 7, product_name: 'ขาหมูบด' }, { id: -2, product_id: 8, product_name: 'อื่น' }] };
  const fresh = blindDoc({ lines: [line(2), billRow(3), line(4, { product_id: 7 })] });
  assert.equal(countLinesDiffer(current, fresh), true); assert.equal(countLinesDiffer(blindDoc(), blindDoc()), false);
  assert.equal(countLinesDiffer({ ...blindDoc(), lines: [line(1), line(2), { id: -1, product_id: 8 }] }, blindDoc()), false, 'a hand-added row alone is not a server change');
  const merged = mergeCountDocument(current, fresh, { 1: '9', 2: '1', '-1': '3', '-2': '5' });
  assert.deepEqual(merged.doc.lines.map(row => row.id), [2, 3, 4, -2]);
  assert.deepEqual(merged.counts, { 2: '1', 3: '', 4: '3', '-2': '5' });
  assert.deepEqual(mergeCountDocument(current, fresh, { 4: '6', '-1': '3' }).counts, { 2: '', 3: '', 4: '6', '-2': '' }, 'a count already on the bill row wins');
  assert.equal(JSON.stringify(merged.doc).includes('quantity_billed'), false);
});

// Web route /receiving (no APK shell): the browser Back button.
const webServer = () => {
  const today = bangkokDate();
  const s = server(blindDoc({ delivery_date: today, images: [{ id: 101, page_no: 1 }] }));
  s.api.expected = async () => [{ supplier_key: 'sm:4', supplier_name: 'ร้านผัก', items: [{ order_item_id: 42, product_id: 11, product_name: 'สินค้า 1', quantity_ordered: '2', received_quantity: '0', unit_name: 'กก.' }] }];
  return s;
};

test('bug 5: web Back during an unsaved count goes through the leave guard instead of leaving the page', async () => {
  const browser = historyBrowser(); const s = webServer();
  const h = track(await harness('ReceivingWeb', {}, s.api, { user: { ...user } }, browser));
  assert.equal(browser.history.state.solaoReceivingBack, undefined, 'the clean queue holds no entry: Back leaves as before');
  await h.click('สแกนบิล ร้านผัก'); await h.settle(); assert.equal(stepOf(h), 'count');
  assert.equal(browser.history.state.solaoReceivingBack, true);
  await type(h, 'สินค้า 1', '4');
  browser.history.back(); await h.settle();
  assert.equal(stepOf(h), 'count', 'still on the count'); assert.deepEqual(count(h), {}, 'the prompt is the active sheet');
  const prompt = h.all().filter(n => n.type === 'dialog').at(-1);
  assert.match(h.text(prompt), /ยังมีข้อมูลค้าง/); assert.match(prompt.props.className, /rc-back-dismiss/);
  assert.equal(browser.history.state.solaoReceivingBack, true, 'the next Back is caught as well');
  await h.click('อยู่ต่อ'); assert.deepEqual(count(h), { 1: '4', 2: '' }, 'staying keeps the count');
  browser.history.back(); await h.settle(); await h.click('ทิ้งและออก'); await h.settle();
  assert.equal(stepOf(h), 'images', 'same destination as Android Back'); assert.equal(h.all().some(n => n.type === 'dialog'), false);
  // Nothing unsaved now: Back walks out to the queue without a prompt and releases the entry.
  browser.history.back(); await h.settle();
  assert.match(text(h), /รอรับ/); assert.equal(h.all().some(n => n.type === 'dialog'), false);
  assert.equal(browser.history.state.solaoReceivingBack, undefined);
});

test('web Back guard: holds one entry only while wanted, ignores sheets closing above it, and never traps a clean page', async () => {
  const browser = historyBrowser(); let backs = 0;
  const guard = createWebBack(browser, () => backs++);
  const tick = () => new Promise(resolve => setImmediate(resolve));
  browser.history.back(); assert.equal(backs, 0, 'not wanted: not ours');
  guard.want(false); guard.want(true); guard.want(false); guard.want(true); await tick();
  assert.equal(browser.history.state.solaoReceivingBack, true);
  // A sheet pushes its own entry (copying the state) and closes with Back: not a page Back.
  browser.history.pushState({ ...browser.history.state, solaoBillViewer: 'sheet' }, ''); browser.history.back();
  assert.equal(backs, 0);
  browser.history.back(); assert.equal(backs, 1); assert.equal(browser.history.state.solaoReceivingBack, true, 're-armed');
  guard.want(false); await tick(); assert.equal(browser.history.state.solaoReceivingBack, undefined); assert.equal(backs, 1, 'releasing the entry is not a Back press');
  guard.want(true); await tick(); guard.dispose(); browser.history.back(); assert.equal(backs, 1);
  assert.doesNotThrow(() => createWebBack({ addEventListener() {}, removeEventListener() {} }, () => {}).want(true));
});

test('web route is the guarded page and App keeps a single /receiving route', async () => {
  const { readFile } = await import('node:fs/promises');
  const app = await readFile(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.match(app, /<Route path="\/receiving" element=\{<ProtectedRoute><ReceivingWeb \/><\/ProtectedRoute>\} \/>/);
  assert.equal((app.match(/path="\/receiving"/g) || []).length, 1);
  const web = await readFile(new URL('../src/pages/receiving/ReceivingWeb.jsx', import.meta.url), 'utf8');
  assert.match(web, /<Receiving onDirtyChange=\{onDirtyChange\} onBackActionChange=\{onBackActionChange\} \/>/);
  assert.match(web, /createLeaveGuard/);
});
