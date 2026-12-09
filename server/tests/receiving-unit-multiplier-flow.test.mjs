import test from 'node:test';
import assert from 'node:assert/strict';
import { createReceivingHarness, deltaActor as user, makeJpegDataUrl, makePngDataUrl } from './helpers/receiving-fake-db.mjs';
import { normalizeMatchText, setCustomOcrProvider } from '../src/services/receiving-ocr.service.js';
import { confirmIssueCandidates, discrepancies } from '../src/models/receiving-issues-policy.js';
import { receiptValue } from '../src/models/receiving-admin-values.js';
import { exportDocument } from '../src/models/receiving-ap-export-values.js';
import { baseUnitValue, billedBaseQuantity, multiplierScaled, reviewLedger } from '../src/utils/receiving-value.js';
import { mapReceivingLineRow } from '../src/models/receiving-documents-helpers.js';

// Contract "Stock integration B": counts are base units. A bill of 2 packs with alias multiplier 12
// is quantity_billed 2, unit_multiplier 12, quantity_received 24 (SYNTHETIC data, mock OCR only).
const PACK = 'SYNTHETIC PACK';
const bill = () => ({ doc_kind: 'bill', total: 640, confidence: .99, lines: [
  { bill_text: PACK, quantity_billed: 2, unit_text: 'แพ็ก', unit_price: 120, amount: 240, confidence: .99 },
  { bill_text: 'ผักกาดขาว', quantity_billed: 10, unit_text: 'กก.', unit_price: 40, amount: 400, confidence: .99 } ] });

async function receive(counted, decision, { edited = false } = {}) {
  const h = await createReceivingHarness({ testDate: '2026-10-20', prepareCount: false });
  h.state.aliases.push({ id: 1, supplier_key: 'pg:3', bill_text: PACK, normalized_bill_text: normalizeMatchText(PACK),
    unit_text: 'แพ็ก', normalized_unit_text: normalizeMatchText('แพ็ก'), product_id: 7, unit_id: 2, unit_multiplier: 12,
    confirm_count: 2, is_active: 1 });
  const created = await h.invoke('createDocument', { user, body: { client_uuid: `multiplier-${counted}-${edited}`, delivery_date: h.today,
    kind: 'bill', product_group_id: 3, order_item_ids: [50, 51], resume_draft: true } });
  assert.equal(created.statusCode, 201, JSON.stringify(created.body));
  const doc = created.body.data, params = { id: String(doc.id) };
  const pack = doc.lines.find(line => line.order_item_id === 50), plain = doc.lines.find(line => line.order_item_id === 51);
  const count = await h.invoke('saveCount', { user, params, body: { client_uuid: doc.client_uuid, lines: [
    { id: pack.id, counted_quantity: String(counted) }, { id: plain.id, counted_quantity: '10' }] } });
  assert.equal(count.statusCode, 200, JSON.stringify(count.body));
  if (edited) h.state.lines.find(line => line.id === pack.id).is_user_edited = true;
  assert.equal((await h.invoke('uploadImage', { user, params, body: { page_no: 1, image_data_url: makeJpegDataUrl() } })).statusCode, 201);
  setCustomOcrProvider(async () => bill());
  let read;
  try { read = await h.invoke('runOcr', { user, params }); } finally { setCustomOcrProvider(null); }
  assert.equal(read.statusCode, 200, JSON.stringify(read.body));
  const row = id => h.state.lines.find(line => line.id === id);
  const finish = async () => {
    const decided = await h.invoke('updateDocument', { user, params, body: { lines: [
      { id: pack.id, review_decision: decision }, { id: plain.id, review_decision: 'accept' }] } });
    assert.equal(decided.statusCode, 200, JSON.stringify(decided.body));
    assert.equal((await h.invoke('addSignature', { user, params, body: { role: 'receiver', image_data_url: makePngDataUrl() } })).statusCode, 200);
    const confirmed = await h.invoke('confirmDocument', { user, params });
    assert.equal(confirmed.statusCode, 200, JSON.stringify(confirmed.body));
    return { decided, confirmed };
  };
  const stored = () => h.state.lines.filter(line => line.document_id === doc.id);
  const exported = () => exportDocument({ ...h.state.documents.find(d => d.id === doc.id), updated_epoch: null, confirmed_epoch: null,
    voided_epoch: null, receipt_date: h.today }, stored(), []);
  return { h, doc, params, pack, plain, read, row, finish, stored, exported };
}

test('OCR stores the alias multiplier on the counted row without touching the count, and the line API returns it', async () => {
  const { read, row, pack, plain } = await receive(24, 'over_order');
  const packRow = row(pack.id);
  assert.equal(packRow.unit_multiplier, 12, 'multiplier from the matcher is persisted on the update path');
  assert.equal(Number(packRow.quantity_billed), 2); assert.equal(Number(packRow.unit_price), 120); assert.equal(Number(packRow.amount), 240);
  assert.equal(Number(packRow.counted_quantity), 24, 'blind count untouched'); assert.equal(Number(packRow.quantity_received), 24);
  assert.equal(packRow.match_source, 'alias');
  assert.equal(row(plain.id).unit_multiplier, 1, 'a base-unit bill line keeps multiplier 1');
  const api = id => read.body.data.lines.find(line => line.id === id);
  assert.equal(api(pack.id).unit_multiplier, 12); assert.equal(api(pack.id).quantity_billed, '2'); assert.equal(api(pack.id).quantity_received, '24');
  assert.equal(api(plain.id).unit_multiplier, 1);
  assert.equal(mapReceivingLineRow({ id: 1, line_no: 1 }).unit_multiplier, 1, 'legacy rows without the column default to 1');
  assert.equal(mapReceivingLineRow({ id: 1, line_no: 1, unit_multiplier: '0.5000' }).unit_multiplier, 0.5);
});

test('OCR never rewrites a user-edited row, and a re-read without the pack line resets the multiplier with the bill facts', async () => {
  const kept = await receive(24, 'over_order', { edited: true });
  const untouched = kept.row(kept.pack.id);
  assert.equal(untouched.unit_multiplier, 1); assert.equal(untouched.quantity_billed ?? null, null); assert.equal(Number(untouched.counted_quantity), 24);

  const { h, params, pack, row } = await receive(24, 'over_order');
  assert.equal(row(pack.id).unit_multiplier, 12);
  assert.equal((await h.invoke('uploadImage', { user, params, body: { page_no: 2, image_data_url: makeJpegDataUrl(800, 600) } })).statusCode, 201);
  setCustomOcrProvider(async () => ({ ...bill(), total: 400, lines: bill().lines.slice(1) }));
  try { assert.equal((await h.invoke('runOcr', { user, params })).statusCode, 200); } finally { setCustomOcrProvider(null); }
  assert.equal(row(pack.id).unit_multiplier, 1); assert.equal(row(pack.id).quantity_billed, null);
  assert.equal(Number(row(pack.id).counted_quantity), 24); assert.equal(Number(row(pack.id).quantity_received), 24);
});

test('2 packs x 12 counted 24: no over/short issue, ledger and AP export equal the bill, stock +24 in base units', async () => {
  const { h, doc, pack, row, finish, stored, exported } = await receive(24, 'over_order');
  await finish();
  assert.equal(row(pack.id).unit_multiplier, 12, 'PUT keeps the stored multiplier');
  assert.equal(Number(row(pack.id).base_unit_price), 10, 'PUT derives the base price from the stored multiplier');
  const audit = h.state.audits.find(a => a.action === 'confirm' && a.document_id === doc.id);
  assert.deepEqual(audit.details.issue_candidates, [], 'no automatic over +22');
  assert.deepEqual(discrepancies(stored()), []);
  assert.equal(Number(h.state.orderItems.find(i => i.id === 50).received_quantity), 24);
  assert.equal(Number(h.state.inventoryBalances.get('7:10').quantity), 5 + 24);
  assert.deepEqual(receiptValue({ ...h.state.documents[0], lines: stored() }),
    { received_known: '640.00', received_net: '640.00', pending_price_count: 0 });
  const ledger = reviewLedger({ total: 640, lines: stored() });
  assert.deepEqual(ledger.adjustments, []); assert.equal(ledger.bill, 64000n);
  const ap = exported();
  assert.equal(ap.received_value_satang, 64000, 'AP export equals the bill amount');
  assert.deepEqual(ap.lines.map(line => [line.quantity_received, line.unit_price_satang, line.amount_satang]),
    [['24.00', 1000, 24000], ['10.00', 4000, 40000]]);
  assert.equal(h.state.aliases.find(a => a.bill_text === PACK).unit_multiplier, 12);
});

test('2 packs x 12 counted 18: short by 6 base units valued at the base price in issue, ledger and AP export', async () => {
  const { h, doc, pack, finish, stored, exported } = await receive(18, 'short');
  await finish();
  const audit = h.state.audits.find(a => a.action === 'confirm' && a.document_id === doc.id);
  assert.equal(audit.details.issue_candidates.length, 1);
  const issue = audit.details.issue_candidates[0];
  assert.deepEqual([issue.line_id, issue.type, issue.quantity, issue.amount], [pack.id, 'shortage', '6.00', '60.00']);
  assert.match(issue.note, /ในบิล 2 .*×12 = 24/);
  assert.deepEqual(discrepancies(stored()).map(d => [d.type, d.quantity, d.amount]), [['shortage', '6.00', '60.00']]);
  assert.equal(Number(h.state.orderItems.find(i => i.id === 50).received_quantity), 18);
  assert.equal(Number(h.state.inventoryBalances.get('7:10').quantity), 5 + 18);
  assert.deepEqual(receiptValue({ ...h.state.documents[0], lines: stored() }),
    { received_known: '580.00', received_net: '580.00', pending_price_count: 0 });
  const ledger = reviewLedger({ total: 640, lines: stored() });
  assert.deepEqual(ledger.adjustments.map(a => [a.id, a.amount, a.reason]), [[pack.id, -6000n, 'หักขาดจากบิล']]);
  const ap = exported();
  assert.equal(ap.received_value_satang, 58000);
  assert.deepEqual(ap.lines.map(line => line.amount_satang), [18000, 40000]);
  assert.equal(h.state.aliases.find(a => a.bill_text === PACK).unit_multiplier, 12, 'a short count must not relearn the pack size as 9');
});

test('over_order needs the count to equal the bill in base units', async () => {
  const short = await receive(18, 'over_order');
  const res = await short.h.invoke('updateDocument', { user, params: short.params, body: { lines: [{ id: short.pack.id, review_decision: 'over_order' }] } });
  assert.equal(res.statusCode, 422, '18 base units is not the billed 2 x 12');
});

test('base-unit helpers: multiplier 1 is identical to the old arithmetic; rounding happens once in integers', () => {
  const line = (extra = {}) => ({ id: 1, product_name: 'SYNTHETIC', quantity_billed: '2', quantity_received: '24', unit_price: '120', amount: '240', ...extra });
  for (const one of [undefined, null, '', 1, '1.0000', 'x', 0, -3]) {
    assert.equal(multiplierScaled({ unit_multiplier: one }), 10000n);
    assert.deepEqual(discrepancies([line({ unit_multiplier: one })]).map(d => [d.type, d.quantity, d.amount]), [['over', '22.00', '2640.00']]);
    assert.equal(reviewLedger({ lines: [line({ unit_multiplier: one })] }).received, 288000n);
  }
  for (const [quantity, price] of [[1n, 5000n], [2n, 5000n], [30n, 1000100n], [1234n, 333333n]]) {
    assert.equal(baseUnitValue(quantity, price), (quantity * price + 500000n) / 1000000n);
  }
  assert.deepEqual(discrepancies([line({ unit_multiplier: '12.0000' })]), []);
  assert.equal(reviewLedger({ lines: [line({ unit_multiplier: 12 })] }).received, 24000n);
  // 100 baht per pack of 3: three base units are worth exactly the pack, never 99.99 or 100.02.
  const third = line({ quantity_billed: '1', quantity_received: '3', unit_price: '100', amount: '100', unit_multiplier: '3' });
  assert.equal(reviewLedger({ lines: [third] }).received, 10000n); assert.deepEqual(discrepancies([third]), []);
  assert.deepEqual(discrepancies([{ ...third, quantity_received: '2' }]).map(d => [d.type, d.quantity, d.amount]), [['shortage', '1.00', '33.33']]);
  assert.equal(billedBaseQuantity({ quantity_billed: '1.5', unit_multiplier: '0.5' }), 75n);
  assert.equal(billedBaseQuantity({ quantity_billed: null, unit_multiplier: 12 }), null);
  // Legacy receipts compare the outstanding order balance (already base units) and value it at the base price.
  const legacy = confirmIssueCandidates([{ id: 9, order_item_id: 50, product_name: 'SYNTHETIC', quantity_billed: '2', quantity_received: '18',
    unit_price: '120', unit_multiplier: '12' }], new Map([[50, { quantity: '24', received_quantity: '0' }]]));
  assert.deepEqual(legacy.map(d => [d.type, d.quantity, d.amount]), [['shortage', '6.00', '60.00']]);
});
