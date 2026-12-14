import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findKtcSettlementGroups, groupKrungthaiKtcSettlements, ktcBatchKey, ktcSettlementNote } from '../src/ktcSettlementGroups.js';

const row = (date, lineId, cashier, bank, extra = {}) => ({
  receipt_date: date, receipt_id: lineId - 4000, receipt_line_id: lineId,
  cashier_amount: String(cashier), matched_amount: String(bank), settlement_batch_key: null, ...extra
});

// Real case, 1–2 Nov 2026: 1,080 swiped at 21:01 on 1 Nov was paid by KTC on 2 Nov.
const nov1 = row('2026-11-01', 4246, '9486.00', '8190.14');
const nov2 = row('2026-11-02', 4262, '0.00', '1052.27');

test('a late swipe paid the next day is grouped with all of the fee on the sale day', () => {
  const [group, ...rest] = findKtcSettlementGroups([nov1, nov2]);
  assert.equal(rest.length, 0);
  assert.equal(group.kind, 'LATE_SWIPE');
  assert.equal(group.batchKey, 'KTC-KK-2026-11-01-2026-11-02');
  assert.equal(group.grossAmount, 9486);
  assert.equal(group.netAmount, 9242.41);
  assert.equal(group.feeAmount, 243.59);
  assert.deepEqual(group.allocations.map((a) => [a.receipt_line_id, a.fee_amount, a.net_amount]), [[4246, 243.59, 9242.41], [4262, 0, 0]]);
  assert.equal(group.alreadyApplied, false);
});

test('two days with sales that KTC paid together are still grouped as before', () => {
  const [group] = findKtcSettlementGroups([row('2026-10-10', 1, 5000, 2000), row('2026-10-11', 2, 5000, 7760)]);
  assert.equal(group.kind, 'COMBINED_PAYMENT');
  assert.equal(group.feeAmount, 240);
  assert.deepEqual(group.allocations.map((a) => a.fee_amount), [120, 120]);
  assert.equal(ktcSettlementNote(group), 'กระทบยอด KTC รวม 2026-10-10 ถึง 2026-10-11: ยอดขาย 10000.00 ค่าธรรมเนียม 240.00 เงินเข้า 9760.00');
});

test('money never moves back to an earlier day or across a gap', () => {
  // The day with no KTC sales comes first: its money cannot belong to the next day.
  assert.deepEqual(findKtcSettlementGroups([row('2026-11-01', 1, 0, 1052.27), row('2026-11-02', 2, 9486, 8190.14)]), []);
  // Days that are not consecutive.
  assert.deepEqual(findKtcSettlementGroups([row('2026-11-01', 1, 9486, 8190.14), row('2026-11-03', 2, 0, 1052.27)]), []);
});

test('a day that already fits on its own, or a combined fee outside 1.5–4%, is left alone', () => {
  // 1 Nov alone would fit (fee 2.6%), so the next day's money is something else.
  assert.deepEqual(findKtcSettlementGroups([row('2026-11-01', 1, 9486, 9242.41), row('2026-11-02', 2, 0, 1052.27)]), []);
  // Extra money on the first day is not a late swipe.
  assert.deepEqual(findKtcSettlementGroups([row('2026-11-01', 1, 9486, 9900), row('2026-11-02', 2, 0, 100)]), []);
  // Combined fee 9.9%.
  assert.deepEqual(findKtcSettlementGroups([row('2026-11-01', 1, 10000, 5000), row('2026-11-02', 2, 0, 4010)]), []);
});

test('a line already in another batch, including a manual one, is never regrouped', () => {
  const manual = { ...nov1, settlement_batch_key: 'KTC-KK-2026-10-31-2026-11-01' };
  assert.deepEqual(findKtcSettlementGroups([manual, nov2]), []);
});

test('a batch saved with the same values is reported as already applied', () => {
  const stored = (r, fee, net) => ({ ...r, settlement_batch_key: ktcBatchKey('2026-11-01', '2026-11-02'),
    settlement_batch_gross_amount: '9486.00', settlement_batch_fee_amount: '243.59', settlement_batch_net_amount: '9242.41',
    settlement_batch_allocated_fee_amount: fee, settlement_batch_allocated_net_amount: net });
  const [group] = findKtcSettlementGroups([stored(nov1, '243.59', '9242.41'), stored(nov2, '0.00', '0.00')]);
  assert.equal(group.alreadyApplied, true);
});

const fakePool = ({ rows, invoices = { count: 0, total: '0.00' } }) => {
  const calls = [];
  const connection = {
    async query(sql, params = []) {
      calls.push([sql.replace(/\s+/g, ' ').trim(), params]);
      if (sql.includes('FROM daily_receipts dr')) return [rows];
      if (sql.includes("bi.provider = 'KTC_ETAX'")) return [[invoices]];
      return [{ affectedRows: 1 }];
    },
    async beginTransaction() { calls.push(['begin']); },
    async commit() { calls.push(['commit']); },
    async rollback() { calls.push(['rollback']); },
    release() { calls.push(['release']); }
  };
  return { pool: { getConnection: async () => connection }, calls };
};

test('saves the late-swipe batch on both days and notes the confirming KTC tax invoices', async () => {
  const fake = fakePool({ rows: [nov1, nov2], invoices: { count: 2, total: '243.59' } });
  const audits = [];
  const result = await groupKrungthaiKtcSettlements({ pool: fake.pool, logAudit: async (entry) => { audits.push(entry); } });
  assert.deepEqual(result, { groupedCount: 1, lateSwipeCount: 1 });
  const updates = fake.calls.filter(([sql]) => sql.startsWith('UPDATE receipt_line_reconciliations'));
  assert.deepEqual(updates.map(([, p]) => [p.at(-1), p[6], p[7]]), [[4246, 243.59, 9242.41], [4262, 0, 0]]);
  const note = updates[0][1][8];
  assert.match(note, /^กระทบยอด KTC รวม 2026-11-01 ถึง 2026-11-02: ยอดขาย 9486.00 ค่าธรรมเนียม 243.59 เงินเข้า 9242.41/);
  assert.match(note, /หลังเครื่อง KTC ตัดยอด/);
  assert.match(note, /ยืนยันด้วยใบกำกับภาษี KTC 2 ใบ รวม 243.59/);
  assert.equal(audits.length, 2);
  assert.equal(audits[0].action, 'group_krungthai_ktc_settlement');
  assert.equal(audits[0].afterPayload.kind, 'LATE_SWIPE');
  assert.ok(fake.calls.some(([sql]) => sql === 'commit'));
  // Bank rows are not moved between days.
  assert.equal(fake.calls.some(([sql]) => sql.includes('statement_transactions')), false);
});

test('invoices that do not add up to the fee are not claimed as confirmation', async () => {
  const fake = fakePool({ rows: [nov1, nov2], invoices: { count: 1, total: '215.86' } });
  await groupKrungthaiKtcSettlements({ pool: fake.pool, logAudit: async () => {} });
  const note = fake.calls.find(([sql]) => sql.startsWith('UPDATE receipt_line_reconciliations'))[1][8];
  assert.doesNotMatch(note, /ยืนยันด้วยใบกำกับภาษี/);
});

test('nothing is written when every batch is already saved', async () => {
  const stored = (r, fee, net) => ({ ...r, settlement_batch_key: 'KTC-KK-2026-11-01-2026-11-02',
    settlement_batch_gross_amount: '9486.00', settlement_batch_fee_amount: '243.59', settlement_batch_net_amount: '9242.41',
    settlement_batch_allocated_fee_amount: fee, settlement_batch_allocated_net_amount: net });
  const fake = fakePool({ rows: [stored(nov1, '243.59', '9242.41'), stored(nov2, '0.00', '0.00')] });
  const result = await groupKrungthaiKtcSettlements({ pool: fake.pool, logAudit: async () => { throw new Error('no audit expected'); } });
  assert.deepEqual(result, { groupedCount: 0, lateSwipeCount: 0 });
  assert.equal(fake.calls.some(([sql]) => sql === 'begin' || sql.startsWith('UPDATE')), false);
});
