import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { harness } from './receiving-harness.mjs';
import { cleanup, track, open, doc, row, user, btn } from './review-a-port-harness.mjs';
import { numberError } from '../src/pages/receiving/receiving-validation.js';
import { rowDecision, canBulkAccept, countProblem, validCount } from '../src/pages/receiving/review-a.js';
import { errorText, isOrderChanged } from '../src/pages/receiving/receiving-utils.js';
import { qualityUnresolved } from '../src/pages/receiving/image-utils.js';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
afterEach(cleanup);

// start-receiving.js uses extension-less imports (Vite), so bundle it for Node.
const bundled = await build({ entryPoints: [fileURLToPath(new URL('../src/pages/receiving/start-receiving.js', import.meta.url))],
  bundle: true, write: false, format: 'cjs', platform: 'node' });
const module_ = { exports: {} };
new Function('require', 'module', 'exports', bundled.outputFiles[0].text)(createRequire(import.meta.url), module_, module_.exports);
const { startReceiving } = module_.exports;

// Secondary receiving bugs found 2026-12-09 (C1–C5).
const blindDoc = (patch = {}) => doc({ id: 31, client_uuid: 'u-31', counted_complete_at: null, blind: true, ocr: { status: 'locked' },
  lines: [{ id: 1, line_no: 1, product_id: 11, product_name: 'ผักบุ้ง', unit_text: 'กก.', order_item_id: 41 }, { id: 2, line_no: 2, product_id: 12, product_name: 'หอม', unit_text: 'กก.', order_item_id: 42 }], ...patch });
const type = (h, name, value) => h.select(`นับได้ ${name}`, value);
const countInput = (h, id) => h.find(n => n.type === 'input' && n.props.id === id);
const footerStatus = h => h.text(h.find(n => n.props.id === 'count-progress'));

// C1 -----------------------------------------------------------------------------------------
test('C1: a quantity with three decimals is an error on the field, never rounded silently', () => {
  assert.equal(numberError('1.234', 'quantity_received'), 'ทศนิยมได้ 2 ตำแหน่ง');
  assert.equal(numberError('1.2345', 'quantity_billed'), 'ทศนิยมได้ 2 ตำแหน่ง');
  assert.equal(numberError('1.23', 'quantity_received'), '');
  assert.equal(numberError('0.123456', 'unit_price'), '', 'prices keep 6 places');
  assert.equal(validCount('1.234'), false);
  assert.deepEqual(countProblem([{ id: 1, product_name: 'ก' }, { id: 2, product_name: 'ข' }], { 1: '', 2: '1.234' }).id, 'count-2');
  assert.equal(countProblem([{ id: 1 }], { 1: '' }), null, 'empty is "not counted yet", not an error');
  assert.equal(countProblem([{ id: 1 }], { 1: '3.' }), null, 'a trailing dot while typing is not an error');
  assert.equal(rowDecision(row(1, { quantity_received: '1.234' }), doc()).label, 'ทศนิยมได้ 2 ตำแหน่ง');
  assert.equal(rowDecision(row(1, { quantity_received: '' }), doc()).label, 'กรอกจำนวนรับให้ครบ');
});

test('C1: blind count — the field shows the error and the footer points at that row instead of "N left"', async () => {
  const h = await open(blindDoc({ kind: 'manual_receipt' }));
  await type(h, 'ผักบุ้ง', '2'); await type(h, 'หอม', '1.234');
  assert.equal(countInput(h, 'count-2').props['aria-invalid'], true);
  assert.equal((h.text(h.visible()[0]).match(/ทศนิยมได้ 2 ตำแหน่ง/g) || []).length, 2, 'on the field and in the footer');
  assert.equal(footerStatus(h), 'หอม · ทศนิยมได้ 2 ตำแหน่ง');
  assert.doesNotMatch(footerStatus(h), /เหลือ/);
  assert.equal(btn(h, 'ยืนยันการนับ').props.disabled, true);
  await h.click('หอม · ทศนิยมได้ 2 ตำแหน่ง');
  assert.ok(h.focused.includes('count-2'));
  await type(h, 'หอม', '1.23');
  assert.equal(footerStatus(h), 'นับครบทุกสินค้าแล้ว'); assert.equal(btn(h, 'ยืนยันการนับ').props.disabled, false);
});

test('C1: "แก้จำนวนหลังเปิดบิล" with three decimals shows the field error and the next-row link names it', async () => {
  const h = await open(doc());
  await h.click('แก้');
  await h.select('แก้จำนวนหลังเปิดบิล ผัก 1', '1.234');
  assert.match(h.text(h.visible()), /ทศนิยมได้ 2 ตำแหน่ง/);
  assert.doesNotMatch(h.text(h.visible()), /กรอกจำนวนรับให้ครบ/);
  assert.match(h.text(h.visible()), /ผัก 1 · ทศนิยมได้ 2 ตำแหน่ง/, 'the review progress points at the row');
  assert.equal(h.calls.length, 0);
});

// C2 -----------------------------------------------------------------------------------------
const group = { supplier_key: 'pg:3', supplier_name: 'ร้านผัก', items: [{ order_item_id: 41, product_id: 11, product_name: 'ผักบุ้ง', quantity_ordered: '2', received_quantity: '0', unit_name: 'กก.' }] };
const memory = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k) }; };
test('C2a: "ไม่มีบิล" on a reused bill draft that already holds scanned pages opens it as is (no kind switch)', async () => {
  const updates = [];
  const scanned = blindDoc({ id: 31, kind: 'bill', images: [{ id: 101, page_no: 1 }], product_group_id: 3, supplier_name_text: 'ร้านผัก', delivery_date: '2026-12-09' });
  const api = { get: async () => scanned, update: async (...args) => { updates.push(args); return scanned; }, create: async () => assert.fail('no new draft') };
  const result = await startReceiving({ api, storage: memory(), group, kind: 'manual_receipt', date: '2026-12-09', user, documents: [{ ...scanned, status: 'draft' }] });
  assert.equal(result.document.kind, 'bill'); assert.deepEqual(updates, []);
  // Without pages the switch stays as before.
  const empty = { ...scanned, images: [] };
  const result2 = await startReceiving({ api: { ...api, get: async () => empty, update: async (id, body) => { updates.push([id, body]); return { ...empty, ...body }; } }, storage: memory(), group, kind: 'manual_receipt', date: '2026-12-09', user, documents: [{ ...empty }] });
  assert.equal(result2.document.kind, 'manual_receipt'); assert.equal(JSON.stringify(updates), JSON.stringify([[31, { kind: 'manual_receipt' }]]));
});

test('C2a: the bill step of a blind bill with pages still offers no-bill inside the receipt', async () => {
  const h = await open(blindDoc({ images: [{ id: 101, page_no: 1 }] }), { update: async (id, body) => { h.calls.push(['update', id, body]); return blindDoc({ kind: 'manual_receipt', images: [{ id: 101, page_no: 1 }] }); } });
  assert.equal(h.find(n => n.props['data-step']).props['data-step'], 'images');
  await h.click('รับแบบไม่มีบิล');
  assert.equal(JSON.stringify(h.calls.filter(call => call[0] === 'update')), JSON.stringify([['update', 31, { kind: 'manual_receipt' }]]));
  assert.equal(h.find(n => n.props['data-step']).props['data-step'], 'count');
});

test('C2b: a pre-count no-bill draft switches back to a bill with one tap, keeps typed counts and opens the scanner', async () => {
  let scans = 0;
  const manual = blindDoc({ kind: 'manual_receipt' });
  const h = track(await harness('DocumentEditor', { initialDocument: manual, user, onBack() {}, onChanged() {} }, {
    update: async (id, body) => { h.calls.push(['update', id, body]); return { ...manual, kind: 'bill' }; },
  }, {}, {}, {}, async () => { scans++; return null; }));
  await type(h, 'ผักบุ้ง', '3');
  await h.click('มีบิล · สแกนบิล');
  assert.equal(JSON.stringify(h.calls.filter(call => call[0] === 'update')), JSON.stringify([['update', 31, { kind: 'bill' }]]));
  assert.equal(h.find(n => n.props['data-step']).props['data-step'], 'images');
  assert.equal(scans, 1, 'the scanner opened without another tap');
  assert.ok(h.find(n => n.type === 'button' && h.text(n) === 'รับแบบไม่มีบิล'), 'cancelled scan keeps the way back to no-bill');
  // Not offered once counted or on a bill.
  const counted = track(await open(doc({ kind: 'manual_receipt' })));
  assert.equal(counted.all().some(n => n.type === 'button' && counted.text(n) === 'มีบิล · สแกนบิล'), false);
});

test('C2b: typed counts survive the switch back to a bill', async () => {
  const manual = blindDoc({ kind: 'manual_receipt', images: [{ id: 101, page_no: 1 }] });
  const h = await open(manual, { update: async () => ({ ...manual, kind: 'bill' }) });
  await type(h, 'ผักบุ้ง', '3');
  await h.click('มีบิล · สแกนบิล');
  await h.click('ไปนับของจริง');
  assert.equal(h.find(n => n.props['data-step']).props['data-step'], 'count');
  assert.equal(countInput(h, 'count-1').props.value, '3');
});

// C3 -----------------------------------------------------------------------------------------
const pixels = (width, height, value) => {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) { const i = (y * width + x) * 4; data[i] = data[i + 1] = data[i + 2] = value(x, y); data[i + 3] = 255; }
  return { data, width, height };
};
const dark = () => pixels(600, 800, (x, y) => x % 20 < 3 && y % 24 < 12 ? 5 : 45);
const jpeg = () => new Blob([new Uint8Array([255, 216, 255])], { type: 'image/jpeg' });
const darkRuntime = { document: { documentElement: { dataset: {} }, getElementById: () => null,
  createElement: () => ({ getContext: () => ({ fillRect() {}, drawImage() {}, getImageData: dark, putImageData() {} }), toBlob: done => done(jpeg()) }) },
createImageBitmap: async () => ({ width: 600, height: 800, close() {} }) };

test('C3: scan-first does not upload an unclear page until staff retake or accept it; the blind sheet shows only the photo', async () => {
  assert.equal(qualityUnresolved([{ quality: { warnings: ['dark'] } }]), true);
  assert.equal(qualityUnresolved([{ quality: { warnings: ['dark'] }, qualityAccepted: true }, { quality: { warnings: [] } }]), false);
  const fresh = blindDoc({ images: [] });
  const h = track(await harness('DocumentEditor', { initialDocument: fresh, user, onBack() {}, onChanged() {}, scanFirst: true }, {
    uploadImage: async (...args) => { h.calls.push(['upload', ...args]); return { image_id: 9 }; },
    get: async () => ({ ...fresh, images: [{ id: 9, page_no: 1 }] }),
    ocr: async () => ({ ...fresh, images: [{ id: 9, page_no: 1 }], early_read: 'done' }),
  }, {}, {}, darkRuntime, async () => jpeg()));
  await h.settle();
  assert.equal(h.calls.filter(call => call[0] === 'upload').length, 0, 'nothing uploaded while the page is unclear');
  const sheet = h.all().find(n => n.type === 'dialog');
  assert.ok(sheet, 'the quality sheet shows in the blind bill step');
  assert.match(h.text(sheet), /แสงน้อย/); assert.ok(h.all(sheet).some(n => n.type === 'img'));
  assert.doesNotMatch(h.text(sheet), /\d+(\.\d+)? (กก|บาท)/, 'no bill quantities or prices');
  await h.click('ใช้ภาพนี้');
  assert.equal(h.calls.filter(call => call[0] === 'upload').length, 1, 'accepted page uploads at once');
  assert.equal(h.find(n => n.props['data-step']).props['data-step'], 'count');
});

// C4 -----------------------------------------------------------------------------------------
test('C4: a follow-up delivery above what is still outstanding is over the order, not "ตรง"', () => {
  const followup = row(1, { quantity_ordered: '10', previously_received_quantity: '6', quantity_received: '6', counted_quantity: '6', quantity_billed: '6' });
  const decision = rowDecision(followup, doc({ lines: [followup] }));
  assert.equal(decision.kind, 'over_order'); assert.equal(decision.label, 'ตรงบิล · เกินใบสั่ง');
  assert.equal(canBulkAccept(followup, doc({ lines: [followup] })), false, 'not part of "ยืนยันทั้งหมดที่ตรง"');
  const exact = { ...followup, quantity_received: '4', counted_quantity: '4', quantity_billed: '4' };
  assert.equal(rowDecision(exact, doc({ lines: [exact] })).kind, 'accept', 'exactly the outstanding quantity matches');
  const over = { ...followup, previously_received_quantity: '12', quantity_received: '1', counted_quantity: '1', quantity_billed: '1' };
  assert.equal(rowDecision(over, doc({ lines: [over] })).kind, 'over_order', 'nothing outstanding: any delivery is over');
  const first = { ...followup, previously_received_quantity: undefined };
  assert.equal(rowDecision(first, doc({ lines: [first] })).kind, 'accept', 'a first delivery still compares with the full order');
  const priced = { ...followup, unit_price: '11' };
  assert.equal(rowDecision(priced, doc({ lines: [priced] })).label, 'ตรง · ราคาไม่ตรง · เกินใบสั่ง');
});

// C5 -----------------------------------------------------------------------------------------
test('C5: RECEIVING_ORDER_CHANGED at confirm shows the server message and reloads the receipt with current figures', async () => {
  const message = 'ใบสั่งนี้มีการรับของจากใบอื่นหลังนับ · โหลดใบใหม่แล้วตรวจอีกครั้ง';
  const failure = { response: { status: 409, data: { code: 'RECEIVING_ORDER_CHANGED', message } } };
  assert.equal(isOrderChanged(failure), true); assert.equal(errorText(failure), message);
  assert.equal(errorText({ response: { status: 409, data: { code: 'RECEIVING_ORDER_CHANGED' } } }), message, 'fallback wording');
  assert.equal(isOrderChanged({ response: { status: 409, data: { code: 'NOT_DRAFT' } } }), false);
  const signedDoc = doc({ lines: [row(1, { review_decision: 'accept' })], has_receiver_signature: true });
  const fresh = doc({ lines: [row(1, { review_decision: 'accept', previously_received_quantity: '1' })], has_receiver_signature: false });
  let gets = 0;
  const h = await open(signedDoc, { confirm: async () => { throw failure; }, get: async () => { gets++; return fresh; } });
  await h.click('ดูสรุปก่อนเซ็น'); await h.click('ไปเซ็นรับของ');
  await h.click('ยืนยันรับสินค้า');
  assert.equal(gets, 1, 'the receipt is reloaded');
  assert.match(h.text(h.visible()), new RegExp(message));
  assert.doesNotMatch(h.text(h.visible()), /ยังไม่ทราบผล|ส่งข้อมูลไม่สำเร็จ|สถานะเอกสารเปลี่ยนแล้ว/);
  assert.equal(h.find(n => n.props['data-step']).props['data-step'], 'summary', 'staff check the current figures before signing again');
});

test('C5: a reload that fails after RECEIVING_ORDER_CHANGED still shows the message and nothing is marked unknown', async () => {
  const failure = { response: { status: 409, data: { code: 'RECEIVING_ORDER_CHANGED', message: 'เปลี่ยนแล้ว' } } };
  const h = await open(doc({ lines: [row(1, { review_decision: 'accept' })], has_receiver_signature: true }), { confirm: async () => { throw failure; }, get: async () => { throw { request: {} }; } });
  await h.click('ดูสรุปก่อนเซ็น'); await h.click('ไปเซ็นรับของ'); await h.click('ยืนยันรับสินค้า');
  assert.match(h.text(h.visible()), /เปลี่ยนแล้ว/); assert.doesNotMatch(h.text(h.visible()), /ยังไม่ทราบผล/);
});
