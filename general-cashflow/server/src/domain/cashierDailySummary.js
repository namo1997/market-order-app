import { roundMoney } from './money.js';
import { branchSupportsPaymentChannel } from './paymentChannels.js';

// Daily LINE note for each branch's cashiers, sent at 10:30 when staff start.
// Owner's rule (15 Dec 2026): over/short is judged on money that really came
// in, and the TOTAL decides (the POS payment channel may be keyed wrongly, so
// per-group lines are only hints). For yesterday and for the day before
// (card SCB / Grab evidence lands a day late) the note shows:
//  1. the real money total against the POS total, with the cashier's own
//     figure beside it when the two differ,
//  2. each channel whose real money differs from what the cashier typed,
//  3. the per-group hints when the real total is off, and
//  4. channels that still have no evidence (the cashier's figure is used).
// Then card/Grab money from older days that still has no evidence.
// Wording fixes of 16 Dec 2026 (owner read the KK note and the parts did not
// add up): the hints always add up to the headline (a remainder line), cash
// that nobody recounted is named as the cashier's own count, and the second
// day is headed as a recheck, not as "money arrived".
//
// Real money per channel: money in + fee when the money has arrived (counted
// cash included), else the bank/platform daily report, else the cashier's figure.
// KTC sometimes pays one day's cards in two transfers: a short arrival on the
// sale day is still waiting; on the late day it counts.
const SPLIT_PAYMENT_CHANNELS = new Set(['CREDIT_CARD_KTC']);
// Money with a daily bank record or daily platform report. QR/transfer, cash
// and KBank cards are only verifiable monthly or by a manual count.
export const OVERDUE_CHANNELS = new Set(['CREDIT_CARD_SCB', 'CREDIT_CARD_KTC', 'GRAB']);
export const OVERDUE_LOOKBACK_DAYS = 14;
const OVERDUE_MIN_DAYS = 3;
// Cards that only have a monthly statement cannot be checked daily.
const MONTHLY_ONLY_CHANNELS = new Set(['CREDIT_CARD_KBANK']);

// Store payouts (OTHER_UNKNOWN, "จ่ายหน้าร้าน") and misc items ("อื่นๆ") are
// money taken out of the drawer, so they are counted with cash.
const GROUPS = [
  { key: 'cash', label: 'เงินสด' },
  { key: 'transfer', label: 'โอน/QR' },
  { key: 'card', label: 'บัตร' },
  { key: 'delivery', label: 'Grab' }
];
// Per-channel lines are only a hint where to look when the total is off.
export const CHANNEL_HINT_HEADER = '  แยกตามช่องทางใน POS (อาจกดช่องทางผิด)';
// The day before yesterday is looked at again once card money and the Grab
// report have had a day to arrive; what is still missing is listed below it.
export const LATE_DAY_NOTE = 'ตรวจซ้ำรอบสอง';
// Grab is checked against its daily report, not against money in the bank.
export const WAITING_HEADER = '• ยังรอเงินเข้าหรือรายงาน (ใช้ยอดที่ลงไว้ก่อน)';
const THAI_MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];

const present = (n) => n !== null && n !== undefined && n !== '' && Number.isFinite(Number(n));
const cents = (n) => Math.round(Number(n || 0) * 100);
const significant = (n) => present(n) && Math.abs(cents(n)) >= 100; // 1 baht or more
const money = (n) => Math.abs(Number(n)).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const signedMoney = (n) => `${Number(n) < 0 ? '-' : ''}${money(n)}`;
export const shortOver = (n) => `${Number(n) < 0 ? 'ขาด' : 'เกิน'} ${money(n)}`;
export const thaiDate = (iso) => `${Number(iso.slice(8, 10))} ${THAI_MONTHS[Number(iso.slice(5, 7)) - 1]}`;
export const addDays = (iso, days) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);

const groupOf = (line) => {
  if (line.channel_code === 'CASH' || line.channel_code === 'OTHER_UNKNOWN') return 'cash';
  if (line.channel_code === 'GRAB' || line.channel_kind === 'delivery') return 'delivery';
  if (line.channel_kind === 'credit_card') return 'card';
  return 'transfer';
};

/** Σ cashier_amount of the store-payout lines ("จ่ายหน้าร้าน"), which the overview leaves out. */
export const storePayoutTotal = (rawLines) => roundMoney(rawLines
  .filter((l) => l.channel_code === 'OTHER_UNKNOWN')
  .reduce((sum, l) => sum + cents(l.cashier_amount), 0) / 100);

/**
 * Importing the Grab daily report overwrites the Grab line's POS amount
 * (daily_receipt_lines.expected_amount) with the report's amount, and a later
 * POS re-sync leaves it alone (grabInboxRoute.js, server.js). The overwritten
 * line is marked by its reconciliation's settlement_source = 'GRAB_REPORT'.
 * For that line the real POS amount is POS gross minus the receipt's other
 * supported channels (store payouts are not a POS channel). Returns
 * Map(line -> POS cents) for the lines whose amount had to be rebuilt.
 */
export const posAmountsOf = (receipt, rawLines) => {
  const result = new Map();
  if (!present(receipt.gross_sales_expected)) return result;
  const supported = rawLines.filter((l) => l.channel_code !== 'OTHER_UNKNOWN' && branchSupportsPaymentChannel(receipt.branch_code, l.channel_code));
  const grab = supported.filter((l) => l.channel_code === 'GRAB' && l.settlement_source === 'GRAB_REPORT');
  if (grab.length !== 1) return result;
  const others = supported.filter((l) => l !== grab[0]).reduce((sum, l) => sum + cents(l.expected_amount), 0);
  result.set(grab[0], cents(receipt.gross_sales_expected) - others);
  return result;
};

/**
 * Cashier against POS for one submitted receipt, by payment group, as on the
 * receipt screen: cash includes the morning float, store payouts and misc
 * items. Booking deposits received today were added to their channel's cashier
 * amount, so they are taken back out of that channel's group.
 * `deposits` are this receipt's non-void reservation_deposits with channel_code/channel_kind.
 * `realAdjust` is Map(group key -> cents) of real money minus the cashier's
 * figure, so the groups compare real money against the POS.
 */
export const cashierPosByGroup = (receipt, rawLines, { deposits = [], realAdjust = new Map() } = {}) => {
  if (!receipt.clickhouse_synced_at) return null;
  const totals = new Map(GROUPS.map((g) => [g.key, { cashier: 0, pos: 0, deposit: 0 }]));
  const realPos = posAmountsOf(receipt, rawLines);
  for (const line of rawLines) {
    if (line.channel_code !== 'OTHER_UNKNOWN' && !branchSupportsPaymentChannel(receipt.branch_code, line.channel_code)) continue;
    const bucket = totals.get(groupOf(line));
    bucket.cashier += cents(line.cashier_amount);
    bucket.pos += realPos.get(line) ?? cents(line.expected_amount);
  }
  for (const [key, delta] of realAdjust) totals.get(key).cashier += delta;
  for (const deposit of deposits) {
    if (deposit.status === 'VOID') continue;
    totals.get(groupOf(deposit)).deposit += cents(deposit.amount);
  }
  const payouts = storePayoutTotal(rawLines);
  const misc = roundMoney(Number(receipt.misc_total || 0));
  const cash = totals.get('cash');
  cash.cashier += cents(misc);
  cash.pos += cents(receipt.morning_change_amount);
  const labelOf = (g) => {
    const notes = [];
    if (g.key === 'cash') {
      const counted = [];
      if (cents(payouts) !== 0) counted.push(`จ่ายหน้าร้าน ${signedMoney(payouts)}`);
      if (cents(misc) !== 0) counted.push(`รายการอื่นๆ ${signedMoney(misc)}`);
      if (counted.length) notes.push(`นับ${counted.join(' และ')} แล้ว`);
    }
    const deposit = totals.get(g.key).deposit;
    if (deposit !== 0) notes.push(`หักมัดจำโต๊ะที่รับวันนี้ ${money(deposit / 100)} แล้ว`);
    return notes.length ? `${g.label} (${notes.join(', ')})` : g.label;
  };
  return GROUPS.map((g) => {
    const t = totals.get(g.key);
    return { key: g.key, label: labelOf(g), difference: roundMoney((t.cashier - t.deposit - t.pos) / 100) };
  }).filter((g) => significant(g.difference));
};

const hasReport = (line) => Boolean(line.source) && !['NONE', 'MANUAL'].includes(line.source);

/**
 * Whether a waiting line has no daily evidence at all (for the overdue list):
 * not a Grab line with its daily report, not a line whose report differs from
 * the cashier, not a monthly-only card.
 */
const withoutDailyEvidence = (line) => {
  if (line.money_status === 'NO_ACTIVITY' || MONTHLY_ONLY_CHANNELS.has(line.channel_code)) return false;
  if (line.money_status === 'VARIANCE' && significant(line.variance)) return false;
  if (hasReport(line) && present(line.before) && present(line.cashier) && significant(line.cashier - line.before)) return false;
  if (line.money_status === 'RECEIVED') return false;
  // Grab money is only on the monthly bank statement; its daily report is the daily check.
  if (line.source === 'GRAB_REPORT' && present(line.before)) return false;
  return true;
};

/**
 * Real money of one overview line, in cents, against the cashier's figure.
 * basis: 'money' (arrived or counted), 'report' (bank/platform daily report),
 * 'partial' (KTC short on the sale day, a second transfer may follow),
 * 'waiting' (no evidence yet) or 'none' (nothing to wait for).
 */
const realMoneyOf = (line, { saleDay }) => {
  const cashier = cents(line.cashier);
  if (present(line.received) && present(line.expected)) {
    if (saleDay && SPLIT_PAYMENT_CHANNELS.has(line.channel_code) && line.money_status === 'VARIANCE' && Number(line.variance) < 0 && significant(line.variance)) {
      return { line, cashier, real: cashier, basis: 'partial' };
    }
    // Money in + fee = the gross that really came in.
    return { line, cashier, real: cents(present(line.before) ? line.before : line.cashier) + cents(line.variance), basis: 'money' };
  }
  if (hasReport(line) && present(line.before)) return { line, cashier, real: cents(line.before), basis: 'report' };
  // Counted cash is real money; cash not yet counted is taken as typed.
  const nothingToWait = line.channel_code === 'CASH' || line.money_status === 'NO_ACTIVITY' || Math.abs(cashier) < 100;
  return { line, cashier, real: cashier, basis: nothingToWait ? 'none' : 'waiting' };
};

/**
 * Lines of one day's section (yesterday, or the day before with late
 * evidence) for a submitted receipt. Returns { lines, attention }.
 */
/**
 * Real money against the POS for one submitted receipt, in cents: the
 * cashier's total (as on the receipt screen) and the real-money total, with
 * each line's real money and the per-group hints. null when it cannot be
 * compared yet (no POS sync, or the overview has no cashier variance).
 * Shared by the LINE note and the agent's cash-variance read.
 */
export const realMoneyTotals = ({ data, row, receipt, saleDay }) => {
  if (!receipt) return null;
  const rawLines = (data.lines || []).filter((l) => l.receipt_id === receipt.id);
  const deposits = (data.deposits || []).filter((d) => d.receipt_id === receipt.id && d.status !== 'VOID');
  const items = (row.lines || []).map((l) => realMoneyOf(l, { saleDay }));
  const realAdjust = new Map();
  for (const item of items) {
    const delta = item.real - item.cashier;
    if (delta === 0) continue;
    // The overview line has no channel_kind; take it from the receipt line.
    const rawLine = rawLines.find((l) => l.id !== undefined && l.id === item.line.id) || rawLines.find((l) => l.channel_code === item.line.channel_code);
    const key = groupOf({ ...item.line, channel_kind: rawLine?.channel_kind });
    realAdjust.set(key, (realAdjust.get(key) || 0) + delta);
  }
  const byGroup = cashierPosByGroup(receipt, rawLines, { deposits, realAdjust });
  // The overview leaves store payouts out of its variance; the receipt
  // screen (the number staff know) counts them.
  const cashierTotal = present(row.cashier_variance_latest)
    ? cents(row.cashier_variance_latest) + cents(storePayoutTotal(rawLines)) : null;
  if (byGroup === null || cashierTotal === null) return null;
  const realTotal = cashierTotal + items.reduce((sum, i) => sum + i.real - i.cashier, 0);
  return { rawLines, deposits, items, byGroup, cashierTotal, realTotal };
};

const daySection = ({ data, row, receipt, saleDay }) => {
  if (!receipt) return { lines: ['• ยังเทียบ POS ไม่ได้'], attention: true, cashAsTyped: false };
  const rawLines = (data.lines || []).filter((l) => l.receipt_id === receipt.id);
  const deposits = (data.deposits || []).filter((d) => d.receipt_id === receipt.id && d.status !== 'VOID');
  const items = (row.lines || []).map((l) => realMoneyOf(l, { saleDay }));
  const realAdjust = new Map();
  for (const item of items) {
    const delta = item.real - item.cashier;
    if (delta === 0) continue;
    // The overview line has no channel_kind; take it from the receipt line.
    const rawLine = rawLines.find((l) => l.id !== undefined && l.id === item.line.id) || rawLines.find((l) => l.channel_code === item.line.channel_code);
    const key = groupOf({ ...item.line, channel_kind: rawLine?.channel_kind });
    realAdjust.set(key, (realAdjust.get(key) || 0) + delta);
  }
  const byGroup = cashierPosByGroup(receipt, rawLines, { deposits, realAdjust });
  // The overview leaves store payouts out of its variance; the receipt
  // screen (the number staff know) counts them.
  const cashierTotal = present(row.cashier_variance_latest)
    ? cents(row.cashier_variance_latest) + cents(storePayoutTotal(rawLines)) : null;
  if (byGroup === null || cashierTotal === null) return { lines: ['• ยังเทียบ POS ไม่ได้'], attention: true, cashAsTyped: false };

  const lines = [];
  let attention = false;
  const realTotal = cashierTotal + items.reduce((sum, i) => sum + i.real - i.cashier, 0);
  let headline = Math.abs(realTotal) < 100 ? '• เงินเข้าจริงเทียบ POS ตรง ✓' : `• เงินเข้าจริงเทียบ POS ${shortOver(realTotal / 100)}`;
  if (Math.abs(cashierTotal - realTotal) >= 100) {
    headline += Math.abs(cashierTotal) < 100 ? ' (แคชเชียร์ลงไว้ตรง)' : ` (แคชเชียร์ลงไว้ ${shortOver(cashierTotal / 100)})`;
  }
  lines.push(headline);
  if (Math.abs(realTotal) >= 100) attention = true;

  for (const item of items) {
    const delta = item.real - item.cashier;
    if (Math.abs(delta) < 100) continue;
    // Cash never goes through the bank day to day: its real money is the count.
    const word = item.basis === 'report' ? 'ตามรายงาน' : item.line.channel_code === 'CASH' ? 'นับได้' : 'เงินเข้า';
    lines.push(`  - ${item.line.channel_label} ${word}${delta < 0 ? 'น้อยกว่า' : 'มากกว่า'}ที่ลง ${money(delta / 100)}`);
    attention = true;
  }

  if (Math.abs(realTotal) >= 100) {
    const hints = byGroup.map((group) => `  - ${group.label} ${shortOver(group.difference)}`);
    // Deposits whose channel is unknown here, and deposits used today
    // (no channel is recorded for a use), are shown on their own.
    const itemized = deposits.reduce((sum, d) => sum + cents(d.amount), 0);
    const unplaced = (cents(row.reservation_deposit_received || 0) - itemized) / 100;
    let shown = byGroup.reduce((sum, group) => sum + cents(group.difference), 0);
    const depositParts = [];
    if (significant(unplaced)) {
      hints.push(`  - หักมัดจำโต๊ะที่รับวันนี้ ${money(unplaced)}`);
      depositParts.push(`หักมัดจำ ${money(unplaced)}`);
      shown -= cents(unplaced);
    }
    if (significant(row.reservation_deposit_applied)) {
      hints.push(`  - บวกมัดจำโต๊ะที่ใช้วันนี้ ${money(row.reservation_deposit_applied)}`);
      depositParts.push(`บวกมัดจำ ${money(row.reservation_deposit_applied)}`);
      shown += cents(row.reservation_deposit_applied);
    }
    // What the lines above leave out, so they always add up to the headline:
    // groups off by less than 1 baht, and a POS total that is not the sum of
    // its own channels (KK 15 Dec 2026: 0.25).
    const rest = realTotal - shown;
    if (rest !== 0) hints.push(`  - ${Math.abs(rest) < 100 ? 'เศษไม่ถึง 1 บาท' : 'ส่วนที่แยกช่องทางไม่ได้'} ${shortOver(rest / 100)}`);
    // Owner, 16 Dec 2026: "รวมขาด รวมเกิน เท่าไร ต้องสรุปด้วย". With two lines or
    // more, close with all the overs, all the shorts and what is left (the
    // headline). Deposit lines are adjustments, not over/short, so they are named.
    if (hints.length >= 2) {
      const parts = [...byGroup.map((group) => cents(group.difference)), rest];
      const over = parts.filter((n) => n > 0).reduce((sum, n) => sum + n, 0);
      const short = parts.filter((n) => n < 0).reduce((sum, n) => sum + n, 0);
      hints.push(`  ${[`รวมเกิน ${money(over / 100)}`, `รวมขาด ${money(short / 100)}`, ...depositParts, `สุทธิ ${shortOver(realTotal / 100)}`].join(', ')}`);
    }
    if (hints.length) lines.push(CHANNEL_HINT_HEADER, ...hints);
  }

  // Two days later a monthly-only card is still not expected; the rest should be in.
  const waiting = items.filter((i) => i.basis === 'waiting' && (saleDay || !MONTHLY_ONLY_CHANNELS.has(i.line.channel_code)));
  if (waiting.length) {
    const listed = waiting.map((i) => `${i.line.channel_label} ${money(i.cashier / 100)}${MONTHLY_ONLY_CHANNELS.has(i.line.channel_code) ? ' (ธนาคารส่งรายเดือน)' : ''}`);
    lines.push(`${WAITING_HEADER}: ${listed.join(', ')}`);
    // At 10:30 yesterday's money is often not in yet; two days later it should be.
    if (!saleDay) attention = true;
  }
  for (const item of items.filter((i) => i.basis === 'partial')) {
    lines.push(`• ${item.line.channel_label} เงินเข้าแล้วบางส่วน ยังขาด ${money(item.line.variance)} (รอดูอีกก้อน)`);
  }
  // Cash nobody recounted is the cashier's own count, not checked money.
  const cashAsTyped = items.some((i) => i.line.channel_code === 'CASH' && i.basis === 'none' && Math.abs(i.cashier) >= 100);
  return { lines, attention, cashAsTyped };
};

/**
 * Card/Grab money from sale dates before the late day that still has no
 * evidence after 3 days or more. Grab money itself is only on the monthly
 * statement, so for Grab the daily report is what is overdue.
 */
const overdueItems = ({ rows, branchCode, today, lateDate }) => {
  const oldest = addDays(today, -OVERDUE_LOOKBACK_DAYS);
  const items = [];
  for (const row of rows) {
    if (row.branch_code !== branchCode || !row.receipt_id || row.status === 'DRAFT') continue;
    if (!row.date || row.date >= lateDate || row.date < oldest) continue;
    for (const line of row.lines || []) {
      if (!OVERDUE_CHANNELS.has(line.channel_code)) continue;
      if (!['WAITING_RECEIPT', 'WAITING_EVIDENCE'].includes(line.money_status)) continue;
      const waited = present(line.waiting_days) ? Number(line.waiting_days) : Math.floor((Date.parse(today) - Date.parse(row.date)) / 86400000);
      if (waited < OVERDUE_MIN_DAYS) continue;
      if (!withoutDailyEvidence(line)) continue; // e.g. Grab with its daily report
      const amount = present(line.cashier) ? line.cashier : line.expected;
      if (!significant(amount)) continue;
      items.push({ date: row.date, label: line.channel_label, amount: roundMoney(amount) });
    }
  }
  return items.sort((a, b) => a.date.localeCompare(b.date) || a.label.localeCompare(b.label));
};

/** Closing note: on these dates the cash figure is the cashier's own count. */
export const cashAsTypedNote = (dates) => `ℹ️ เงินสด ${dates.map(thaiDate).join(', ')} ใช้ยอดที่แคชเชียร์นับ ยังไม่ได้ตรวจนับซ้ำ`;

/**
 * Build one message per active branch for the 10:30 send on `today`.
 * `data` is loadOverviewData() (plus optional `deposits`: non-void
 * reservation_deposits with receipt_id/amount/channel_code/channel_kind);
 * `report` is buildReceiptsOverview() over today-14..today-1.
 */
export const buildCashierDailySummaries = ({ data, report, today }) => {
  const saleDate = addDays(today, -1);
  const lateDate = addDays(today, -2);
  const rows = report.rows || [];
  const messages = [];
  for (const branch of (data.branches || []).filter((b) => Number(b.is_active) === 1 || b.is_active === true)) {
    const lines = [`สรุปยอด${branch.name}`];
    const saleRow = rows.find((r) => r.branch_code === branch.code && r.date === saleDate && r.receipt_id);
    const saleReceipt = saleRow && (data.receipts || []).find((r) => r.id === saleRow.receipt_id);
    let attention = false;
    const cashAsTypedDates = [];

    lines.push(`📅 ${thaiDate(saleDate)}`);
    if (!saleRow || !saleReceipt || saleRow.status === 'DRAFT') {
      lines.push('• ยังไม่ส่งยอด');
      attention = true;
    } else {
      const section = daySection({ data, row: saleRow, receipt: saleReceipt, saleDay: true });
      lines.push(...section.lines);
      if (section.attention) attention = true;
      if (section.cashAsTyped) cashAsTypedDates.push(saleDate);
    }

    const lateRow = rows.find((r) => r.branch_code === branch.code && r.date === lateDate && r.receipt_id);
    if (lateRow && lateRow.status !== 'DRAFT') {
      const lateReceipt = (data.receipts || []).find((r) => r.id === lateRow.receipt_id);
      lines.push(`📅 ${thaiDate(lateDate)} (${LATE_DAY_NOTE})`);
      const section = daySection({ data, row: lateRow, receipt: lateReceipt, saleDay: false });
      lines.push(...section.lines);
      if (section.attention) attention = true;
      if (section.cashAsTyped) cashAsTypedDates.push(lateDate);
    }

    const overdue = overdueItems({ rows, branchCode: branch.code, today, lateDate });
    if (overdue.length) {
      lines.push(`⏳ เงินที่ยังไม่เข้าเกิน ${OVERDUE_MIN_DAYS} วัน`);
      for (const item of overdue) lines.push(`• ${thaiDate(item.date)} ${item.label} ${money(item.amount)}`);
      attention = true;
    }
    if (!attention) lines.push('ตรงครบ ✓');
    if (cashAsTypedDates.length) lines.push(cashAsTypedNote(cashAsTypedDates));
    messages.push({ branch_code: branch.code, branch_name: branch.name, sale_date: saleDate, late_date: lateDate, attention, text: lines.join('\n') });
  }
  return { today, sale_date: saleDate, late_date: lateDate, messages };
};
