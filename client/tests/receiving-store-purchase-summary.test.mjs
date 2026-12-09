// สโตร์ซื้อเข้าตามบิลไม่มีใบสั่ง (9 ธ.ค. 2569): สรุปไม่ขึ้น "ไม่ได้อยู่ในใบสั่ง/ไม่ตรงใบสั่ง"
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { lineDiffersFromOrder, purchaseWithoutOrder, signSummaryText } from '../src/pages/receiving/review-a.js';

// Written for receiving linked to orders (phase 2); phase 1 (bill-only) is covered in receiving-bill-only-phase1.test.mjs.
globalThis.__RECEIVING_ORDER_LINKED__ = true;

const stock = { id: 1, product_name: 'Singha', unit_text: 'ขวด', quantity_received: '60', counted_quantity: '60', quantity_ordered: null, stock_purchase: true, review_decision: 'missing_bill' };
const extra = { id: 2, product_name: 'น้ำแข็ง', unit_text: 'ถุง', quantity_received: '2', counted_quantity: '2', quantity_ordered: null };
const ordered = { id: 3, product_name: 'LEO', unit_text: 'ขวด', quantity_received: '12', counted_quantity: '12', quantity_ordered: '12' };

test('store purchase without an order is never an order difference', () => {
  assert.equal(purchaseWithoutOrder(stock), true);
  assert.equal(lineDiffersFromOrder(stock), false);
  assert.equal(lineDiffersFromOrder({ ...stock, review_decision: 'not_received' }), true, 'a real decision still counts');
  assert.equal(purchaseWithoutOrder({ ...stock, quantity_ordered: '24' }), false, 'store PO lines still compare');
  assert.equal(lineDiffersFromOrder(extra), true, 'non-stock extra line still "not in order"');
});

test('sign summary: all store purchases → no order wording', () => {
  assert.equal(signSummaryText({ kind: 'manual_receipt', lines: [stock, { ...stock, id: 9 }] }), 'รับ 2 จาก 2 รายการ · ต้องขอบิล 1 ใบ');
  assert.equal(signSummaryText({ kind: 'manual_receipt', lines: [stock, ordered] }), 'รับ 2 จาก 2 รายการ · ตรงใบสั่งทุกรายการ · ต้องขอบิล 1 ใบ');
  assert.equal(signSummaryText({ kind: 'manual_receipt', lines: [stock, extra] }), 'รับ 2 จาก 2 รายการ · 1 รายการไม่ตรงใบสั่ง · ต้องขอบิล 1 ใบ');
});

test('manual summary hides zero differences and the "not in order" line for store purchases', async () => {
  const src = await readFile(new URL('../src/pages/receiving/ManualReceiptSummary.jsx', import.meta.url), 'utf8');
  assert.match(src, /\{differing \? ` · ต้องตรวจความต่าง \$\{differing\} รายการ` : ''\}/);
  assert.match(src, /\{!purchaseWithoutOrder\(line\) && <p>\{line\.quantity_ordered == null \? 'ไม่ได้อยู่ในใบสั่ง'/);
});
