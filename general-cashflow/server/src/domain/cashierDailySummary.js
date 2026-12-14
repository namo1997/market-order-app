import { roundMoney } from './money.js';
import { branchSupportsPaymentChannel } from './paymentChannels.js';

// Daily LINE note for each branch's cashiers, sent at 10:30 when staff start.
// It answers "where should we look for missing money?":
//  1. yesterday's cashier amounts against the POS, by payment group, and
//  2. money that has actually arrived (bank or platform report) against what
//     should have arrived. Card SCB and Grab evidence lands a day later, so
//     those are reported for the day before yesterday.
export const LATE_EVIDENCE_CHANNELS = new Set(['CREDIT_CARD_SCB', 'GRAB']);
// Cards that only have a monthly statement cannot be checked daily.
const MONTHLY_ONLY_CHANNELS = new Set(['CREDIT_CARD_KBANK']);

const GROUPS = [
  { key: 'cash', label: 'เงินสด' },
  { key: 'transfer', label: 'โอน/QR' },
  { key: 'card', label: 'บัตร' },
  { key: 'delivery', label: 'Grab' },
  { key: 'other', label: 'อื่นๆ (ไม่ระบุช่องทาง)' }
];
const THAI_MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];

const present = (n) => n !== null && n !== undefined && n !== '' && Number.isFinite(Number(n));
const cents = (n) => Math.round(Number(n || 0) * 100);
const significant = (n) => present(n) && Math.abs(cents(n)) >= 100; // 1 baht or more
const money = (n) => Math.abs(Number(n)).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const shortOver = (n) => `${Number(n) < 0 ? 'ขาด' : 'เกิน'} ${money(n)}`;
export const thaiDate = (iso) => `${Number(iso.slice(8, 10))} ${THAI_MONTHS[Number(iso.slice(5, 7)) - 1]}`;
export const addDays = (iso, days) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);

const groupOf = (line) => {
  if (line.channel_code === 'CASH') return 'cash';
  if (line.channel_code === 'OTHER_UNKNOWN') return 'other';
  if (line.channel_code === 'GRAB' || line.channel_kind === 'delivery') return 'delivery';
  if (line.channel_kind === 'credit_card') return 'card';
  return 'transfer';
};

/** Cashier against POS for one submitted receipt, by payment group (cash includes the morning float). */
export const cashierPosByGroup = (receipt, rawLines) => {
  if (!receipt.clickhouse_synced_at) return null;
  const totals = new Map(GROUPS.map((g) => [g.key, { cashier: 0, pos: 0 }]));
  for (const line of rawLines) {
    if (line.channel_code !== 'OTHER_UNKNOWN' && !branchSupportsPaymentChannel(receipt.branch_code, line.channel_code)) continue;
    const bucket = totals.get(groupOf(line));
    bucket.cashier += cents(line.cashier_amount);
    bucket.pos += cents(line.expected_amount);
  }
  totals.get('cash').pos += cents(receipt.morning_change_amount);
  return GROUPS.map((g) => ({ key: g.key, label: g.label, difference: roundMoney((totals.get(g.key).cashier - totals.get(g.key).pos) / 100) }))
    .filter((g) => significant(g.difference));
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

/**
 * Build one message per active branch for the 10:30 send on `today`.
 * `data` is loadOverviewData(); `report` is buildReceiptsOverview() over today-2..today-1.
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
      const byGroup = cashierPosByGroup(saleReceipt, (data.lines || []).filter((l) => l.receipt_id === saleReceipt.id));
      const total = saleRow.cashier_variance_latest;
      if (byGroup === null || !present(total)) {
        lines.push('• ยังเทียบ POS ไม่ได้');
        attention = true;
      } else if (!significant(total) && byGroup.length === 0) {
        lines.push('• แคชเชียร์ตรง POS ✓');
      } else {
        lines.push(`• รวมเทียบ POS ${significant(total) ? shortOver(total) : 'ตรง'}`);
        for (const group of byGroup) lines.push(`  - ${group.label} ${shortOver(group.difference)}`);
        attention = true;
      }
      const evidence = (saleRow.lines || [])
        .filter((l) => !LATE_EVIDENCE_CHANNELS.has(l.channel_code))
        .map(evidenceLine).filter(Boolean);
      const problems = evidence.filter((e) => e.ok === false);
      for (const item of problems) lines.push(`• ${item.label} ${item.text}`);
      if (problems.length) attention = true;
    }

    const lateRow = rows.find((r) => r.branch_code === branch.code && r.date === lateDate && r.receipt_id);
    const late = (lateRow?.lines || []).filter((l) => LATE_EVIDENCE_CHANNELS.has(l.channel_code)).map(evidenceLine).filter(Boolean);
    if (late.length) {
      lines.push(`📅 ${thaiDate(lateDate)} (บัตร SCB/Grab ที่เงินเข้าช้า)`);
      for (const item of late) lines.push(`• ${item.label} ${item.text}`);
      if (late.some((item) => item.ok === false)) attention = true;
    }
    if (!attention) lines.push('ตรงครบ ✓');
    messages.push({ branch_code: branch.code, branch_name: branch.name, sale_date: saleDate, late_date: lateDate, attention, text: lines.join('\n') });
  }
  return { today, sale_date: saleDate, late_date: lateDate, messages };
};
