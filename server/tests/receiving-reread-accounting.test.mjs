import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createReceivingHarness, deltaActor as user, makeJpegDataUrl, makePngDataUrl } from './helpers/receiving-fake-db.mjs';
import * as ocr from '../src/services/receiving-ocr.service.js';
import { exportDocument } from '../src/models/receiving-ap-export-values.js';
import { reviewLedger } from '../src/utils/receiving-value.js';

// Secondary receiving bugs B1-B9 (server). SYNTHETIC data only; the OCR provider is always mocked.
afterEach(() => ocr.setCustomOcrProvider(null));

const codes = body => (body.data.warnings || []).map(w => w.code);
async function orderDoc(uuid, counts = { 50: '10', 51: '4' }) {
  const h = await createReceivingHarness({ testDate: '2026-10-20', prepareCount: false });
  const created = await h.invoke('createDocument', { user, body: { client_uuid: uuid, delivery_date: h.today, kind: 'bill',
    product_group_id: 3, order_item_ids: Object.keys(counts).map(Number), resume_draft: true } });
  assert.equal(created.statusCode, 201, JSON.stringify(created.body));
  const doc = created.body.data, params = { id: String(doc.id) };
  const counted = await h.invoke('saveCount', { user, params, body: { client_uuid: doc.client_uuid,
    lines: doc.lines.map(line => ({ id: line.id, counted_quantity: counts[line.order_item_id] })) } });
  assert.equal(counted.statusCode, 200, JSON.stringify(counted.body));
  let page = 0;
  const read = async (bill) => {
    page += 1; // a new page changes the image hash, so the read is not served from cache
    assert.equal((await h.invoke('uploadImage', { user, params, body: { page_no: page, image_data_url: makeJpegDataUrl(640 + page, 480) } })).statusCode, 201);
    ocr.setCustomOcrProvider(async () => structuredClone(bill));
    try { return await h.invoke('runOcr', { user, params }); } finally { ocr.setCustomOcrProvider(null); ocr.resetOcrRateLimit(); }
  };
  const rows = () => h.state.lines.filter(line => line.document_id === doc.id);
  return { h, doc, params, read, rows, row: id => h.state.lines.find(line => line.id === id) };
}

// ---- B1: re-reading a bill never duplicates unmatched lines ----
const gift = (text, extra = {}) => ({ bill_text: text, quantity_billed: 1, unit_text: 'ชิ้น', unit_price: 20, amount: 20, confidence: .99, ...extra });
const billWith = (...extra) => ({ doc_kind: 'bill', confidence: .99, total: 1660 + extra.reduce((sum, line) => sum + line.amount, 0), lines: [
  { bill_text: 'หมูสามชั้น', quantity_billed: 10, unit_text: 'กก.', unit_price: 150, amount: 1500, confidence: .99 },
  { bill_text: 'ผักกาดขาว', quantity_billed: 4, unit_text: 'กก.', unit_price: 40, amount: 160, confidence: .99 }, ...extra] });

test('B1 a re-read updates unmatched bill lines in place instead of inserting another copy', async () => {
  const { read, rows } = await orderDoc('b1-idempotent');
  const first = await read(billWith(gift('SYNTHETIC GIFT A'), gift('SYNTHETIC GIFT B', { item_code: 'SYN-9' })));
  assert.equal(first.statusCode, 200, JSON.stringify(first.body));
  const unmatched = () => rows().filter(line => !line.order_item_id);
  assert.equal(unmatched().length, 2);
  const ids = unmatched().map(line => line.id).sort();
  const again = await read(billWith(gift('synthetic  gift a', { unit_price: 25, amount: 25 }), gift('SYNTHETIC GIFT B', { item_code: 'syn-9' })));
  assert.equal(again.statusCode, 200, JSON.stringify(again.body));
  assert.deepEqual(unmatched().map(line => line.id).sort(), ids, 'same rows, no copies');
  assert.equal(Number(unmatched().find(line => line.id === ids[0]).amount), 25, 'bill facts refreshed in place');
  assert.equal(rows().length, 4);
  assert.ok(!codes(again.body).includes('SUM_MISMATCH'), 'nothing counted twice');
  // A different printed code is a different line.
  await read(billWith(gift('SYNTHETIC GIFT A'), gift('SYNTHETIC GIFT B', { item_code: 'SYN-10' })));
  assert.equal(unmatched().length, 2, 'the line with the old code disappeared, the new one was added');
  assert.equal(unmatched().filter(line => line.item_code === 'SYN-10').length, 1);
});

test('B1 counted or human-edited copies are never touched; only untouched stale copies are removed', async () => {
  const { read, rows, row } = await orderDoc('b1-protected');
  await read(billWith(gift('SYNTHETIC EDITED'), gift('SYNTHETIC COUNTED'), gift('SYNTHETIC STALE')));
  const find = text => rows().find(line => line.bill_text === text);
  const edited = find('SYNTHETIC EDITED'), counted = find('SYNTHETIC COUNTED'), stale = find('SYNTHETIC STALE');
  Object.assign(edited, { is_user_edited: true, match_source: 'manual', product_id: 11, quantity_received: 2, amount: 40 });
  Object.assign(counted, { counted_quantity: 3, quantity_received: 3 });
  const snapshot = structuredClone({ edited: row(edited.id), counted: row(counted.id) });
  // Next bill: EDITED/COUNTED still printed (one with new figures), STALE gone.
  const again = await read(billWith(gift('SYNTHETIC EDITED', { amount: 99, unit_price: 99 }), gift('SYNTHETIC COUNTED', { amount: 77, unit_price: 77 })));
  assert.equal(again.statusCode, 200, JSON.stringify(again.body));
  assert.deepEqual(row(edited.id), snapshot.edited, 'user-edited row unchanged, and not duplicated');
  assert.deepEqual(row(counted.id), snapshot.counted, 'counted row unchanged, and not duplicated');
  assert.equal(row(stale.id), undefined, 'never-counted, never-edited copy no longer on the bill is removed');
  assert.equal(rows().filter(line => !line.order_item_id).length, 2);
  // Off the bill entirely: counted/edited rows still stay, counts untouched.
  await read(billWith());
  assert.ok(row(edited.id) && row(counted.id));
  assert.equal(Number(row(counted.id).counted_quantity), 3); assert.equal(Number(row(counted.id).quantity_received), 3);
  assert.equal(Number(row(edited.id).quantity_received), 2);
  // Order rows keep their blind counts throughout.
  assert.deepEqual(rows().filter(line => line.order_item_id).map(line => Number(line.counted_quantity)).sort((a, b) => a - b), [4, 10]);
});

// ---- B6: a new read replaces stale header facts ----
test('B6 a new read replaces the header wholesale (null stays null) unless a person edited it', async () => {
  const { h, doc, params, read } = await orderDoc('b6-header');
  await read({ ...billWith(), doc_ref: 'SYN-OLD', subtotal: 1660, discount: 10, vat: 7, total: 1657 });
  const stored = () => h.state.documents.find(d => d.id === doc.id);
  assert.equal(stored().doc_ref, 'SYN-OLD');
  await read({ ...billWith(), doc_ref: null, subtotal: null, discount: null, vat: null, total: 1660 });
  assert.deepEqual([stored().doc_ref, stored().subtotal, stored().discount, stored().vat, Number(stored().total)], [null, null, null, null, 1660]);
  const edited = await h.invoke('updateDocument', { user, params, body: { doc_ref: 'SYN-TYPED', vat: '5.00' } });
  assert.equal(edited.statusCode, 200, JSON.stringify(edited.body));
  await read({ ...billWith(), doc_ref: 'SYN-NEW', vat: null, total: 1660 });
  assert.equal(stored().doc_ref, 'SYN-TYPED', 'manual header edit survives a re-read');
  assert.equal(Number(stored().vat), 5);
});

// ---- B7: attempts count only answered reads; rate limit rejects before the claim ----
test('B7 provider timeouts do not use up attempts; answered reads do', async () => {
  const { h, doc, params } = await orderDoc('b7-attempts');
  const stored = () => h.state.documents.find(d => d.id === doc.id);
  assert.equal((await h.invoke('uploadImage', { user, params, body: { page_no: 1, image_data_url: makeJpegDataUrl() } })).statusCode, 201);
  ocr.setCustomOcrProvider(async () => { throw ocr.createReceivingError('OCR_UNAVAILABLE', 'SYNTHETIC timeout'); });
  for (let i = 0; i < 12; i++) {
    const failed = await h.invoke('runOcr', { user, params });
    assert.equal(failed.statusCode, 503, JSON.stringify(failed.body));
    ocr.resetOcrRateLimit();
  }
  assert.equal(stored().ocr_attempt_count || 0, 0, '12 timeouts are not 12 attempts');
  assert.equal(stored().ocr_status, 'failed');
  ocr.setCustomOcrProvider(async () => billWith());
  assert.equal((await h.invoke('runOcr', { user, params })).statusCode, 200, 'the document can still be read');
  assert.equal(stored().ocr_attempt_count, 1);
});

test('B7 a rate-limited request changes nothing; a rejected claim gives its quota back', async () => {
  const { h, doc, params } = await orderDoc('b7-rate');
  const stored = () => h.state.documents.find(d => d.id === doc.id);
  assert.equal((await h.invoke('uploadImage', { user, params, body: { page_no: 1, image_data_url: makeJpegDataUrl() } })).statusCode, 201);
  // A second document of the same user, read at the same moment with one quota slot left.
  const other = await h.invoke('createDocument', { user, body: { client_uuid: 'b7-rate-other', delivery_date: h.today, kind: 'bill', product_group_id: 3 } });
  const otherParams = { id: String(other.body.data.id) };
  assert.equal((await h.invoke('saveCount', { user, params: otherParams, body: { client_uuid: other.body.data.client_uuid,
    lines: [{ product_id: 7, counted_quantity: '1', unit_text: 'กก.' }] } })).statusCode, 200);
  assert.equal((await h.invoke('uploadImage', { user, params: otherParams, body: { page_no: 1, image_data_url: makeJpegDataUrl() } })).statusCode, 201);
  let calls = 0;
  ocr.setCustomOcrProvider(async () => { calls++; return billWith(); });
  ocr.resetOcrRateLimit();
  for (let i = 1; i < ocr.OCR_RATE_LIMIT_PER_MINUTE; i++) ocr.checkOcrRateLimit(`user:${user.id}`);
  const before = structuredClone(h.state.documents);
  const results = await Promise.all([h.invoke('runOcr', { user, params }), h.invoke('runOcr', { user, params: otherParams })]);
  assert.deepEqual(results.map(r => r.statusCode).sort(), [200, 429]);
  assert.equal(calls, 1);
  const limitedIndex = results.findIndex(r => r.statusCode === 429);
  const limitedId = Number([params, otherParams][limitedIndex].id);
  assert.equal(results[limitedIndex].body.code, 'RATE_LIMITED');
  assert.deepEqual(h.state.documents.find(d => d.id === limitedId), before.find(d => d.id === limitedId), 'no pending claim, no attempt');
  ocr.resetOcrRateLimit();
  Object.assign(stored(), { ocr_status: 'pending', ocr_last_requested_at: new Date().toISOString() });
  assert.equal((await h.invoke('runOcr', { user, params })).statusCode, 409);
  assert.equal(ocr.getOcrRateBucketCount(), 0, 'a request that read nothing does not use quota');
});

// ---- B8: counted lines on a no-order note are context, not a market order ----
test('B8 a price-less delivery note without order lines keeps its quantities and confidence', async () => {
  const h = await createReceivingHarness({ testDate: '2026-10-20', prepareCount: false });
  const created = await h.invoke('createDocument', { user, body: { client_uuid: 'b8-note', delivery_date: h.today, kind: 'bill', product_group_id: 3 } });
  assert.equal(created.statusCode, 201, JSON.stringify(created.body));
  const params = { id: String(created.body.data.id) };
  const counted = await h.invoke('saveCount', { user, params, body: { client_uuid: created.body.data.client_uuid,
    lines: [{ product_id: 7, counted_quantity: '3', unit_text: 'กก.' }] } });
  assert.equal(counted.statusCode, 200, JSON.stringify(counted.body));
  assert.equal((await h.invoke('uploadImage', { user, params, body: { page_no: 1, image_data_url: makeJpegDataUrl() } })).statusCode, 201);
  let seen;
  ocr.setCustomOcrProvider(async ({ expectedItems }) => { seen = expectedItems; return { doc_kind: 'bill', confidence: .95,
    lines: [{ bill_text: 'หมูสามชั้น', quantity_billed: 3, unit_text: 'กก.', unit_price: null, amount: null, confidence: .95 }] }; });
  const result = await h.invoke('runOcr', { user, params });
  assert.equal(result.statusCode, 200, JSON.stringify(result.body));
  assert.equal(seen.length, 1, 'the counted line is still sent as reading context');
  const line = result.body.data.lines.find(row => row.product_id === 7);
  assert.equal(line.quantity_billed, '3', 'not zeroed as a missing market price');
  assert.ok(!result.body.data.ocr.warnings.includes('LOW_CONFIDENCE'));
  assert.ok(!codes(result.body).includes('LOW_CONFIDENCE'));
});

// ---- B9: duplicate bill under the shop's twin key, and bills without a total ----
test('B9 duplicate bill: twin sm/pg keys are one shop; no total matches doc_ref within the window', async () => {
  const h = await createReceivingHarness();
  const actor = { id: 12, name: 'UserA', role: 'user', branch_id: 1, department_id: 10 };
  const make = async (uuid, supplier) => {
    const created = await h.invoke('createDocument', { user: actor, body: { client_uuid: uuid, delivery_date: h.today, kind: 'bill', ...supplier } });
    assert.equal(created.statusCode, 201, JSON.stringify(created.body));
    return String(created.body.data.id);
  };
  const edit = (id, body) => h.invoke('updateDocument', { user: actor, params: { id }, body });
  const first = await make('b9-first', { product_group_id: 3 });
  assert.equal((await edit(first, { doc_ref: 'SYN-DUP-1', total: '500.00' })).statusCode, 200);
  const second = await make('b9-second', { supplier_master_id: 8 });
  const unrelated = await edit(second, { doc_ref: 'SYN-DUP-1', total: '500.00' });
  assert.equal(unrelated.statusCode, 200, JSON.stringify(unrelated.body));
  assert.ok(!codes(unrelated.body).includes('DUPLICATE_BILL'), 'not twins: different shops');
  h.state.twinPairs = [{ master_id: 8, group_id: 3 }];
  const twin = await edit(second, { doc_ref: 'SYN-DUP-1', total: '500.00' });
  assert.ok(codes(twin.body).includes('DUPLICATE_BILL'), 'sm:8 and its twin pg:3 are one shop');
  assert.equal(twin.statusCode, 200, 'still only a warning');
  // No total on the bill: doc_ref + shop within the window.
  const noTotal = await edit(second, { doc_ref: 'SYN-DUP-1', total: null });
  assert.equal(noTotal.statusCode, 200, JSON.stringify(noTotal.body));
  assert.ok(codes(noTotal.body).includes('DUPLICATE_BILL'), 'null total matches on doc_ref + shop');
  h.state.documents.find(d => d.id === Number(first)).delivery_date = '2026-01-01';
  assert.ok(!codes((await edit(second, { doc_ref: 'SYN-DUP-1' })).body).includes('DUPLICATE_BILL'), 'outside the date window');
});

// ---- B2: AP export value equals the ledger's received value for every line kind ----
const LINE_KINDS = {
  priced: { bill: { quantity_billed: '10', unit_price: '150', amount: '1500' }, counted: '10' },
  'amount-only short': { bill: { quantity_billed: '10', unit_price: null, amount: '1000' }, counted: '8', expected: 80000 },
  'amount-only exact': { bill: { quantity_billed: '10', unit_price: null, amount: '1000' }, counted: '10', expected: 100000 },
  'pack x12': { bill: { quantity_billed: '2', unit_price: '120', amount: '240', unit_multiplier: 12 }, counted: '24', expected: 24000 },
  'over-receipt': { bill: { quantity_billed: '5', unit_price: '100', amount: '500' }, counted: '10', expected: 100000 }
};
for (const [kind, { bill, counted, expected }] of Object.entries(LINE_KINDS)) {
  test(`B2 AP export equals the review ledger through the PUT path: ${kind}`, async () => {
    const { h, doc, params, rows } = await orderDoc(`b2-${kind}`, { 50: counted, 51: '4' });
    const [pork, cabbage] = [50, 51].map(id => rows().find(line => line.order_item_id === id));
    const saved = await h.invoke('updateDocument', { user, params, body: { lines: [{ id: pork.id, bill_text: 'หมูสามชั้น', ...bill },
      { id: cabbage.id, bill_text: 'ผักกาดขาว', quantity_billed: '4', unit_price: '40', amount: '160' }] } });
    assert.equal(saved.statusCode, 200, JSON.stringify(saved.body));
    const stored = rows();
    const ap = exportDocument({ ...h.state.documents.find(d => d.id === doc.id), updated_epoch: null, confirmed_epoch: null,
      voided_epoch: null, receipt_date: h.today }, stored, []);
    const ledger = reviewLedger({ lines: stored });
    const porkExport = ap.lines.find(line => line.line_id === pork.id).amount_satang;
    assert.equal(ap.received_value_satang, Number(ledger.received), 'AP export == ledger received value');
    if (expected !== undefined) assert.equal(porkExport, expected);
  });
}

test('B2 base price comes from the bill and the stored multiplier only', () => {
  assert.equal(ocr.computeBaseUnitPrice({ amount: 1000, quantityBilled: 10, quantityReceived: 8 }), 100, 'amount-only short');
  assert.equal(ocr.computeBaseUnitPrice({ unitPrice: 100, amount: 500, quantityBilled: 5, quantityReceived: 10 }), 100, 'no pack guess');
  assert.equal(ocr.computeBaseUnitPrice({ unitPrice: 120, quantityBilled: 2, quantityReceived: 24, unitMultiplier: 12 }), 10);
  assert.equal(ocr.computeBaseUnitPrice({ amount: 240, quantityBilled: 2, quantityReceived: 20, unitMultiplier: 12 }), 10);
  assert.equal(ocr.computeBaseUnitPrice({ amount: 100, quantityBilled: null, quantityReceived: 5 }), null, 'no bill quantity: price pending');
});

// ---- B3: short codes and bare row numbers are not item codes ----
test('B3 a usable item code has 3+ characters and is not a 1-3 digit row number', () => {
  for (const bad of ['1', '12', '123', '001', 7, 42, 'A', 'AB', ' 9 9 ']) assert.equal(ocr.normalizeItemCode(bad), null, JSON.stringify(bad));
  for (const [good, expected] of [['E-1', 'E-1'], ['A12', 'A12'], ['1234', '1234'], [5002, '5002'], ['12A', '12A']]) {
    assert.equal(ocr.normalizeItemCode(good), expected, JSON.stringify(good));
  }
});

test('B3 an old short-code alias in the database no longer forces a match over the text alias', () => {
  const alias = (extra) => ({ supplier_key: 'pg:3', unit_text: '', normalized_unit_text: '', unit_multiplier: 1, confirm_count: 3, is_active: 1, ...extra });
  const aliases = [alias({ id: 1, bill_text: 'x', normalized_bill_text: '#code:12', item_code: '12', product_id: 8 }),
    alias({ id: 2, bill_text: 'หมูสามชั้น', normalized_bill_text: ocr.normalizeMatchText('หมูสามชั้น'), product_id: 7 })];
  const [line] = ocr.matchOcrLinesToCatalog({ ocrLines: [{ line_no: 1, bill_text: 'หมูสามชั้น', item_code: '12', quantity_billed: 1, unit_price: 150, amount: 150, confidence: .99 }],
    aliases, products: [{ id: 7, name: 'หมูสามชั้น', unit_id: 2 }, { id: 8, name: 'ผักกาดขาว', unit_id: 2 }], units: [], supplierKey: 'pg:3' });
  assert.equal(line.product_id, 7, 'text alias wins; the short code is ignored');
  assert.ok(!('item_code' in line));
});

test('B3 confirming a line with a short code learns no code alias', async () => {
  const h = await createReceivingHarness();
  const actor = { id: 12, name: 'A', role: 'user', branch_id: 1, department_id: 10 };
  for (const [uuid, code] of [['b3-1', '12'], ['b3-2', '7'], ['b3-3', '001']]) {
    const created = await h.invoke('createDocument', { user: actor, body: { client_uuid: uuid, delivery_date: h.today, kind: 'bill', product_group_id: 3 } });
    const id = String(created.body.data.id);
    await h.invoke('updateDocument', { user: actor, params: { id }, body: { lines: [{ line_no: 1, bill_text: 'สินค้า', remember_alias: true,
      unit_text: 'กก.', product_id: 7, quantity_received: '1', unit_price: '10.00' }] } });
    for (const row of h.state.lines.filter(l => l.document_id === Number(id))) row.item_code = code;
    await h.invoke('addSignature', { user: actor, params: { id }, body: { role: 'receiver', image_data_url: makePngDataUrl() } });
    assert.equal((await h.invoke('confirmDocument', { user: actor, params: { id } })).statusCode, 200);
  }
  assert.equal(h.state.aliases.filter(a => a.item_code || String(a.normalized_bill_text).startsWith('#code:')).length, 0);
  assert.ok(h.state.aliases.length > 0, 'the text alias is still learned');
});

// ---- B5: printed discount rows fold into a zero header discount ----
test('B5 discount rows fill a null or zero header discount; a different non-zero header is kept and warned', () => {
  const lines = [{ bill_text: 'หมู', quantity_billed: 1, unit_price: 100, amount: 100 }, { bill_text: 'ส่วนลด', quantity_billed: 1, unit_price: -10, amount: -10 }];
  for (const discount of [null, 0]) {
    const read = ocr.normalizeOcrPayload({ doc_kind: 'bill', subtotal: 100, discount, vat: 0, total: 90, lines });
    assert.equal(read.discount, 10, `header discount ${discount}`);
    assert.equal(read.lines.length, 1);
    assert.ok(!read.warnings.includes('BILL_TOTAL_MISMATCH'));
  }
  const kept = ocr.normalizeOcrPayload({ doc_kind: 'bill', subtotal: 100, discount: 5, vat: 0, total: 90, lines });
  assert.equal(kept.discount, 5, 'a non-zero header is never replaced');
  assert.ok(kept.warnings.includes('BILL_TOTAL_MISMATCH'));
});
