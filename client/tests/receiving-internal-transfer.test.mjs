// ใบรับเบิกภายใน (9 ธ.ค. 2569): หน้าจอไม่ขึ้นรอบิล/รอราคา/ต้องขอบิล
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { receiptEvidence } from '../src/pages/receiving/receiving-status.js';
import { signSummaryText, receiptDecisionText } from '../src/pages/receiving/review-a.js';

const lines = [{ id: 1, product_name: 'Singha', unit_text: 'ขวด', quantity_received: '24.00', quantity_ordered: '24.00', review_decision: 'missing_bill' }];

test('internal transfer: no bill/price wait on the success screen', () => {
  assert.deepEqual(receiptEvidence({ internal_transfer: true, kind: 'manual_receipt', lines }),
    { waitingBill: false, waitingPrice: false, label: 'เบิกภายใน · ไม่ต้องมีบิล', nextAction: '' });
  const normal = receiptEvidence({ kind: 'manual_receipt', lines });
  assert.equal(normal.waitingBill, true);
  assert.match(normal.label, /รอบิล/);
});

test('internal transfer: summary and line decision never ask accounting for a bill', () => {
  assert.equal(signSummaryText({ internal_transfer: true, kind: 'manual_receipt', lines }), 'รับ 1 จาก 1 รายการ · ตรงใบสั่งทุกรายการ');
  assert.match(signSummaryText({ kind: 'manual_receipt', lines }), /ต้องขอบิล 1 ใบ$/);
  assert.equal(receiptDecisionText(lines[0], { internal: true }), 'รับ 24 ขวด');
  assert.match(receiptDecisionText(lines[0]), /ให้บัญชีขอบิลจากร้าน/);
});

test('internal transfer: summary/admin screens hide bill and price wording', async () => {
  const manual = await readFile(new URL('../src/pages/receiving/ManualReceiptSummary.jsx', import.meta.url), 'utf8');
  assert.match(manual, /doc\.internal_transfer \? 'เบิกภายใน · ไม่ต้องมีบิล'/);
  assert.match(manual, /\{!doc\.internal_transfer && <details className="ra-nobill-details">/);
  const editor = await readFile(new URL('../src/pages/receiving/DocumentEditor.jsx', import.meta.url), 'utf8');
  assert.match(editor, /\{evidence\.nextAction && <p className="ra-accounting-next">/);
  const ledger = await readFile(new URL('../src/pages/admin/receiving/ReceivingLedgerView.jsx', import.meta.url), 'utf8');
  assert.match(ledger, /\{doc\.internal_transfer && <small>เบิกภายใน<\/small>\}/);
});
