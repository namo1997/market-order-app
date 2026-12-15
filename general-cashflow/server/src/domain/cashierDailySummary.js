import { roundMoney } from './money.js';
import { branchSupportsPaymentChannel } from './paymentChannels.js';

// Daily LINE note for each branch's cashiers, sent at 10:30 when staff start.
// It answers "where should we look for missing money?":
//  1. yesterday's cashier total against the POS total (the total decides; the
//     POS payment channel may be keyed wrongly, so the per-group lines are only
//     hints shown when the total is off), and
//  2. money that has actually arrived (bank or platform report) against what
//     should have arrived. Card SCB and Grab evidence lands a day later, so
//     those are reported for the day before yesterday.
//  3. card/Grab money from older days that still has no evidence.
export const LATE_EVIDENCE_CHANNELS = new Set(['CREDIT_CARD_SCB', 'GRAB']);
// KTC sometimes pays one day's cards in two transfers: a short arrival on the
// sale day is followed up on the late day, and only if it is still off.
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
 */
export const cashierPosByGroup = (receipt, rawLines, { deposits = [] } = {}) => {
  if (!receipt.clickhouse_synced_at) return null;
  const totals = new Map(GROUPS.map((g) => [g.key, { cashier: 0, pos: 0, deposit: 0 }]));
  const realPos = posAmountsOf(receipt, rawLines);
  for (const line of rawLines) {
    if (line.channel_code !== 'OTHER_UNKNOWN' && !branchSupportsPaymentChannel(receipt.branch_code, line.channel_code)) continue;
    const bucket = totals.get(groupOf(line));
    bucket.cashier += cents(line.cashier_amount);
    bucket.pos += realPos.get(line) ?? cents(line.expected_amount);
  }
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

const evidenceLine = (line) => {
  if (line.money_status === 'NO_ACTIVITY') return null;
  if (MONTHLY_ONLY_CHANNELS.has(line.channel_code)) return null;
  if (line.money_status === 'VARIANCE' && significant(line.variance)) {
    return { label: line.channel_label, text: `เงินเข้า${shortOver(line.variance)}`, ok: false };
  }
  const hasReport = line.source && !['NONE', 'MANUAL'].includes(line.source);
  if (hasReport && present(line.before) && present(line.cashier) && significant(line.cashier - line.before)) {
    return { label: line.channel_label, text: `ต่างจากรายงาน ${shortOver(roundMoney(line.cashier - line.before))}`, ok: false };
  }
  if (line.money_status === 'RECEIVED') return { label: line.channel_label, text: '✓', ok: true };
  // Grab money is only on the monthly bank statement; its daily report is the daily check.
  if (line.source === 'GRAB_REPORT' && present(line.before)) return { label: line.channel_label, text: '✓ ตรงรายงาน', ok: true };
  return { label: line.channel_label, text: 'ยังไม่มีหลักฐาน', ok: null };
};

// KTC money that arrived short on the sale day may still have a second lump coming.
const saleDayEvidenceLine = (line) => {
  const item = evidenceLine(line);
  if (item && SPLIT_PAYMENT_CHANNELS.has(line.channel_code) && line.money_status === 'VARIANCE' && Number(line.variance) < 0 && item.text.startsWith('เงินเข้า')) {
    return { ...item, text: `เงินเข้าแล้วบางส่วน ยังขาด ${money(line.variance)} (รอดูอีกก้อน)` };
  }
  return item;
};

// On the late day KTC is only mentioned if its money is still off.
const lateKtcLine = (line) => {
  if (!SPLIT_PAYMENT_CHANNELS.has(line.channel_code)) return null;
  if (line.money_status !== 'VARIANCE' || !significant(line.variance)) return null;
  return { label: line.channel_label, text: `เงินเข้า${shortOver(line.variance)}`, ok: false };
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
      if (evidenceLine(line)?.ok !== null) continue; // e.g. Grab with its daily report
      const amount = present(line.cashier) ? line.cashier : line.expected;
      if (!significant(amount)) continue;
      items.push({ date: row.date, label: line.channel_label, amount: roundMoney(amount) });
    }
  }
  return items.sort((a, b) => a.date.localeCompare(b.date) || a.label.localeCompare(b.label));
};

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

    lines.push(`📅 ${thaiDate(saleDate)}`);
    if (!saleRow || !saleReceipt || saleRow.status === 'DRAFT') {
      lines.push('• ยังไม่ส่งยอด');
      attention = true;
    } else {
      const rawLines = (data.lines || []).filter((l) => l.receipt_id === saleReceipt.id);
      const deposits = (data.deposits || []).filter((d) => d.receipt_id === saleReceipt.id && d.status !== 'VOID');
      const byGroup = cashierPosByGroup(saleReceipt, rawLines, { deposits });
      // The overview leaves store payouts out of its variance; the receipt
      // screen (the number staff know) counts them.
      const total = present(saleRow.cashier_variance_latest)
        ? roundMoney(Number(saleRow.cashier_variance_latest) + storePayoutTotal(rawLines)) : null;
      if (byGroup === null || total === null) {
        lines.push('• ยังเทียบ POS ไม่ได้');
        attention = true;
      } else if (!significant(total)) {
        // Owner's rule (15 Dec): the total decides. Staff may key the payment
        // channel wrongly in the POS, so channel differences alone are not
        // money short/over.
        lines.push('• แคชเชียร์ตรง POS ✓');
      } else {
        lines.push(`• รวมเทียบ POS ${shortOver(total)}`);
        const hints = byGroup.map((group) => `  - ${group.label} ${shortOver(group.difference)}`);
        // Deposits whose channel is unknown here, and deposits used today
        // (no channel is recorded for a use), are shown on their own.
        const itemized = deposits.reduce((sum, d) => sum + cents(d.amount), 0);
        const unplaced = (cents(saleRow.reservation_deposit_received || 0) - itemized) / 100;
        if (significant(unplaced)) hints.push(`  - หักมัดจำโต๊ะที่รับวันนี้ ${money(unplaced)}`);
        if (significant(saleRow.reservation_deposit_applied)) hints.push(`  - บวกมัดจำโต๊ะที่ใช้วันนี้ ${money(saleRow.reservation_deposit_applied)}`);
        if (hints.length) lines.push(CHANNEL_HINT_HEADER, ...hints);
        attention = true;
      }
      const evidence = (saleRow.lines || [])
        .filter((l) => !LATE_EVIDENCE_CHANNELS.has(l.channel_code))
        .map(saleDayEvidenceLine).filter(Boolean);
      const problems = evidence.filter((e) => e.ok === false);
      for (const item of problems) lines.push(`• ${item.label} ${item.text}`);
      if (problems.length) attention = true;
    }

    const lateRow = rows.find((r) => r.branch_code === branch.code && r.date === lateDate && r.receipt_id);
    const late = (lateRow?.lines || []).map((l) => LATE_EVIDENCE_CHANNELS.has(l.channel_code) ? evidenceLine(l) : lateKtcLine(l)).filter(Boolean);
    if (late.length) {
      const ktc = (lateRow.lines || []).some((l) => SPLIT_PAYMENT_CHANNELS.has(l.channel_code) && lateKtcLine(l));
      lines.push(`📅 ${thaiDate(lateDate)} (บัตร SCB/${ktc ? 'KTC/' : ''}Grab ที่เงินเข้าช้า)`);
      for (const item of late) lines.push(`• ${item.label} ${item.text}`);
      // "ยังไม่มีหลักฐาน" two days later needs looking at too.
      if (late.some((item) => item.ok !== true)) attention = true;
    }

    const overdue = overdueItems({ rows, branchCode: branch.code, today, lateDate });
    if (overdue.length) {
      lines.push(`⏳ เงินที่ยังไม่เข้าเกิน ${OVERDUE_MIN_DAYS} วัน`);
      for (const item of overdue) lines.push(`• ${thaiDate(item.date)} ${item.label} ${money(item.amount)}`);
      attention = true;
    }
    if (!attention) lines.push('ตรงครบ ✓');
    messages.push({ branch_code: branch.code, branch_name: branch.name, sale_date: saleDate, late_date: lateDate, attention, text: lines.join('\n') });
  }
  return { today, sale_date: saleDate, late_date: lateDate, messages };
};
