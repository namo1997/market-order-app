import test from 'node:test';
import assert from 'node:assert/strict';
import { rowDecision, receiptDecisionText, billUnitText } from '../src/pages/receiving/review-a.js';

// Bill 2 แพ็ค ×12 = 24 base units. Counts are always base units.
const line = (patch = {}) => ({ id: 1, line_no: 1, product_id: 7, product_name: 'น้ำกระป๋อง', bill_text: 'น้ำ CAN325', order_item_id: 41,
  unit_text: 'กระป๋อง', ordered_unit: 'กระป๋อง', unit_multiplier: 12, counted_quantity: '24', quantity_received: '24', quantity_billed: '2',
  quantity_ordered: '24', unit_price: '120', ordered_price: '120', amount: '240', match: { source: 'alias', confidence: 1 }, ...patch });
const doc = { kind: 'bill', ocr: { status: 'done' } };

test('pack line: a count equal to billed x multiplier is not "over"', () => {
  assert.equal(rowDecision(line(), doc).kind, 'accept');
});
test('pack line: short and over are measured in base units', () => {
  const short = rowDecision(line({ counted_quantity: '18', quantity_received: '18' }), doc);
  assert.equal(short.kind, 'short');
  assert.match(short.action, /ขาด 6 กระป๋อง/);
  assert.equal(rowDecision(line({ counted_quantity: '30', quantity_received: '30', quantity_ordered: '30' }), doc).kind, 'over');
  assert.match(receiptDecisionText(line({ quantity_received: '18', review_decision: 'short' })), /ขาด 6 กระป๋อง/);
});
test('multiplier 1 or missing behaves as before', () => {
  for (const unit_multiplier of [1, undefined, null]) {
    assert.equal(rowDecision(line({ unit_multiplier, quantity_billed: '24' }), doc).kind, 'accept');
    assert.equal(rowDecision(line({ unit_multiplier }), doc).kind, 'over');
    assert.equal(billUnitText(line({ unit_multiplier })), 'กระป๋อง');
  }
});
test('bill cell shows the base-unit equivalent of a pack line', () => {
  assert.equal(billUnitText(line()), '×12 = 24 กระป๋อง');
  assert.equal(billUnitText(line({ quantity_billed: null })), 'กระป๋อง');
});
