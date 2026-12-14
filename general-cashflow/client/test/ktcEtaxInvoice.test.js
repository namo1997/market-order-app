import assert from 'node:assert/strict';
import test from 'node:test';
import { ktcEtaxInvoiceCheck } from '../src/ktcEtaxInvoice.js';

test('a single day compares its KTC invoice with the line fee', () => {
  const line = { ktc_etax_invoice: { grand_total: 31.22, batch_total: null } };
  assert.deepEqual(ktcEtaxInvoiceCheck(line, 31.22), { label: 'ใบกำกับภาษี', total: 31.22, matches: true });
  assert.equal(ktcEtaxInvoiceCheck(line, 30).matches, false);
});

test('a late-swipe batch compares both days\' invoices with the batch fee', () => {
  const first = { settlement_batch_key: 'KTC-KK-2026-11-01-2026-11-02', settlement_batch_fee_amount: '243.59',
    ktc_etax_invoice: { grand_total: 215.86, batch_total: 243.59 } };
  const second = { settlement_batch_key: 'KTC-KK-2026-11-01-2026-11-02', settlement_batch_fee_amount: '243.59',
    ktc_etax_invoice: { grand_total: 27.73, batch_total: 243.59 } };
  assert.deepEqual(ktcEtaxInvoiceCheck(first, 243.59), { label: 'ใบกำกับภาษีรอบรวม', total: 243.59, matches: true });
  assert.deepEqual(ktcEtaxInvoiceCheck(second, 0), { label: 'ใบกำกับภาษีรอบรวม', total: 243.59, matches: true });
});

test('nothing is shown without an invoice', () => {
  assert.equal(ktcEtaxInvoiceCheck({}, 10), null);
  assert.equal(ktcEtaxInvoiceCheck({ ktc_etax_invoice: { grand_total: null, batch_total: null } }, 10), null);
});
