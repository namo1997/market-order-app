import { deriveKtcSettlementComparison } from './domain/bankInbox.js';
import { roundMoney } from './domain/money.js';

// Kanklong KTC money sometimes belongs to two consecutive sale days:
// - COMBINED_PAYMENT: both days have KTC sales, neither day's money fits alone
//   (KTC paid them together or split them across the two transfers);
// - LATE_SWIPE: a card swiped after the KTC machine's cut-off (about 21:00) is
//   counted and paid by KTC on the next day, which has no KTC sales of its own.
// Each bank row stays on the day it arrived; the batch fields carry the combined
// sale, fee and net, with the fee allocated by each day's cashier sales.
const MIN_FEE_RATE = 0.015;
const MAX_FEE_RATE = 0.04;

const day = (value) => String(value || '').slice(0, 10);
const cents = (value) => Math.round(Number(value || 0) * 100);
const dayGap = (first, second) => (Date.parse(`${day(second)}T00:00:00Z`) - Date.parse(`${day(first)}T00:00:00Z`)) / 86400000;
export const ktcBatchKey = (firstDate, secondDate) => `KTC-KK-${day(firstDate)}-${day(secondDate)}`;

const allocate = (row, feeAmount) => ({
  receipt_line_id: row.receipt_line_id,
  receipt_id: row.receipt_id,
  receipt_date: day(row.receipt_date),
  bank_amount: roundMoney(row.matched_amount),
  fee_amount: feeAmount,
  net_amount: roundMoney(Number(row.cashier_amount) - feeAmount)
});

const storedMatches = (row, group, allocation) => row.settlement_batch_key === group.batchKey
  && cents(row.settlement_batch_gross_amount) === cents(group.grossAmount)
  && cents(row.settlement_batch_fee_amount) === cents(group.feeAmount)
  && cents(row.settlement_batch_net_amount) === cents(group.netAmount)
  && cents(row.settlement_batch_allocated_fee_amount) === cents(allocation.fee_amount)
  && cents(row.settlement_batch_allocated_net_amount) === cents(allocation.net_amount);

/**
 * Decide which consecutive KTC lines settle together. Rows must be one branch's
 * open KTC lines with bank money, ordered by receipt date. Never regroups a line
 * that already belongs to a different batch, including a manual one.
 */
export const findKtcSettlementGroups = (rows = []) => {
  const groups = [];
  const used = new Set();
  for (let index = 0; index < rows.length - 1; index += 1) {
    const first = rows[index];
    const second = rows[index + 1];
    if (used.has(first.receipt_line_id) || used.has(second.receipt_line_id)) continue;
    if (dayGap(first.receipt_date, second.receipt_date) !== 1) continue;
    const firstCashier = roundMoney(first.cashier_amount);
    const secondCashier = roundMoney(second.cashier_amount);
    const firstBank = roundMoney(first.matched_amount);
    const secondBank = roundMoney(second.matched_amount);
    // Money moves forward in time only: the first day must have sales of its own.
    if (!(firstCashier > 0) || !(firstBank > 0) || !(secondBank > 0) || !(secondCashier >= 0)) continue;
    const batchKey = ktcBatchKey(first.receipt_date, second.receipt_date);
    if ([first, second].some((row) => row.settlement_batch_key && row.settlement_batch_key !== batchKey)) continue;

    const firstComparison = deriveKtcSettlementComparison({ cashierAmount: firstCashier, bankAmount: firstBank });
    const secondComparison = deriveKtcSettlementComparison({ cashierAmount: secondCashier, bankAmount: secondBank });
    if (firstComparison.canInferFee || secondComparison.canInferFee) continue;
    const kind = secondCashier === 0 ? 'LATE_SWIPE' : 'COMBINED_PAYMENT';
    // A late swipe leaves the first day short; extra money on the first day is something else.
    if (kind === 'LATE_SWIPE' && !(firstBank < firstCashier)) continue;

    const grossAmount = roundMoney(firstCashier + secondCashier);
    const netAmount = roundMoney(firstBank + secondBank);
    const combined = deriveKtcSettlementComparison({ cashierAmount: grossAmount, bankAmount: netAmount });
    const feeRate = grossAmount > 0 ? combined.feeAmount / grossAmount : 0;
    if (!combined.canInferFee || feeRate < MIN_FEE_RATE || feeRate > MAX_FEE_RATE) continue;

    const firstFee = roundMoney(combined.feeAmount * firstCashier / grossAmount);
    const group = {
      kind, batchKey, grossAmount, netAmount, feeAmount: combined.feeAmount,
      startDate: day(first.receipt_date), endDate: day(second.receipt_date),
      allocations: [allocate(first, firstFee), allocate(second, roundMoney(combined.feeAmount - firstFee))]
    };
    group.alreadyApplied = storedMatches(first, group, group.allocations[0]) && storedMatches(second, group, group.allocations[1]);
    groups.push(group);
    used.add(first.receipt_line_id);
    used.add(second.receipt_line_id);
  }
  return groups;
};

export const ktcSettlementNote = (group, invoices = null) => {
  let note = `กระทบยอด KTC รวม ${group.startDate} ถึง ${group.endDate}: ยอดขาย ${group.grossAmount.toFixed(2)} ค่าธรรมเนียม ${group.feeAmount.toFixed(2)} เงินเข้า ${group.netAmount.toFixed(2)}`;
  if (group.kind === 'LATE_SWIPE') note += ` (บิลที่รูดหลังเครื่อง KTC ตัดยอดของ ${group.startDate} ถูกนับและโอนเป็นวันถัดไป)`;
  if (invoices?.confirmed) note += ` ยืนยันด้วยใบกำกับภาษี KTC ${invoices.count} ใบ รวม ${invoices.total.toFixed(2)}`;
  return note;
};

// KTC's own fee invoices for the two days. They confirm the batch; they are not required.
const invoiceTotals = async (connection, group) => {
  const lineIds = group.allocations.map((allocation) => allocation.receipt_line_id);
  const [rows] = await connection.query(
    `SELECT COUNT(*) AS count, COALESCE(SUM(bit.amount), 0) AS total
     FROM bank_inbox_transactions bit
     JOIN bank_inbox_imports bi ON bi.id = bit.inbox_import_id
     WHERE bi.provider = 'KTC_ETAX' AND bit.receipt_line_id IN (?, ?)
       AND JSON_UNQUOTE(JSON_EXTRACT(bit.raw_payload, '$.kind')) = 'MDR'`,
    lineIds
  );
  const count = Number(rows[0]?.count || 0);
  const total = roundMoney(rows[0]?.total || 0);
  return { count, total, confirmed: count > 0 && cents(total) === cents(group.feeAmount) };
};

/** Find and save KTC settlement batches for Kanklong's open receipts. */
export const groupKrungthaiKtcSettlements = async ({ pool, logAudit }) => {
  const connection = await pool.getConnection();
  try {
    const [rows] = await connection.query(
      `SELECT dr.receipt_date, dr.id AS receipt_id, drl.id AS receipt_line_id, drl.cashier_amount,
              rlr.matched_amount, rlr.settlement_batch_key, rlr.settlement_batch_gross_amount,
              rlr.settlement_batch_fee_amount, rlr.settlement_batch_net_amount,
              rlr.settlement_batch_allocated_fee_amount, rlr.settlement_batch_allocated_net_amount
       FROM daily_receipts dr
       JOIN branches b ON b.id = dr.branch_id AND b.code = 'KK'
       JOIN daily_receipt_lines drl ON drl.receipt_id = dr.id
       JOIN payment_channels pc ON pc.id = drl.payment_channel_id AND pc.code = 'CREDIT_CARD_KTC'
       JOIN receipt_line_reconciliations rlr ON rlr.receipt_line_id = drl.id
       WHERE dr.status <> 'CLOSED' AND drl.cashier_amount >= 0 AND rlr.matched_amount > 0
       ORDER BY dr.receipt_date ASC`
    );
    const groups = findKtcSettlementGroups(rows).filter((group) => !group.alreadyApplied);
    if (groups.length === 0) return { groupedCount: 0, lateSwipeCount: 0 };

    await connection.beginTransaction();
    for (const group of groups) {
      const invoices = await invoiceTotals(connection, group);
      const note = ktcSettlementNote(group, invoices);
      for (const allocation of group.allocations) {
        await connection.query(
          `UPDATE receipt_line_reconciliations
           SET settlement_source = 'BANK_SETTLEMENT', settlement_status = 'MATCHED_MANUAL',
               cashier_reference_variance_amount = 0, settlement_variance_amount = 0,
               settlement_batch_key = ?, settlement_batch_start_date = ?, settlement_batch_end_date = ?,
               settlement_batch_gross_amount = ?, settlement_batch_fee_amount = ?,
               settlement_batch_net_amount = ?, settlement_batch_variance_amount = 0,
               settlement_batch_allocated_fee_amount = ?, settlement_batch_allocated_net_amount = ?,
               exception_category = 'OTHER', exception_note = ?
           WHERE receipt_line_id = ?`,
          [group.batchKey, group.startDate, group.endDate, group.grossAmount, group.feeAmount, group.netAmount,
            allocation.fee_amount, allocation.net_amount, note, allocation.receipt_line_id]
        );
        await connection.query(
          'UPDATE daily_receipt_lines SET variance_amount = 0, variance_reason = ? WHERE id = ?',
          [note, allocation.receipt_line_id]
        );
        await logAudit({
          connection,
          entityType: 'daily_receipt',
          entityId: allocation.receipt_id,
          action: 'group_krungthai_ktc_settlement',
          afterPayload: {
            batch_key: group.batchKey,
            kind: group.kind,
            batch_gross_amount: group.grossAmount,
            batch_fee_amount: group.feeAmount,
            batch_net_amount: group.netAmount,
            bank_amount_for_date: allocation.bank_amount,
            allocated_fee_amount: allocation.fee_amount,
            allocated_net_amount: allocation.net_amount,
            ktc_tax_invoices: invoices
          },
          note
        });
      }
    }
    await connection.commit();
    return { groupedCount: groups.length, lateSwipeCount: groups.filter((group) => group.kind === 'LATE_SWIPE').length };
  } catch (error) {
    await connection.rollback().catch(() => {});
    throw error;
  } finally {
    connection.release();
  }
};
