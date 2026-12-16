import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addDays, buildCashierDailySummaries, cashAsTypedNote, shortOver, thaiDate } from '../src/domain/cashierDailySummary.js';
import { createCashierDailySummaryHandler } from '../src/cashierDailySummaryRoute.js';

const branches = [{ id: 1, code: 'KK', name: 'สาขาคันคลอง', is_active: 1 }, { id: 2, code: 'SK', name: 'สาขาสันกำแพง', is_active: 1 }];
const raw = (receiptId, code, kind, cashier, pos) => ({ receipt_id: receiptId, channel_code: code, channel_kind: kind, cashier_amount: String(cashier), expected_amount: String(pos) });
const ovLine = (code, label, extra = {}) => ({ channel_code: code, channel_label: label, money_status: 'WAITING_EVIDENCE', source: 'NONE', cashier: null, before: null, variance: null, ...extra });
const HINTS = '  แยกตามช่องทางใน POS (อาจกดช่องทางผิด)';
const LATE = (d) => `📅 ${d} (ตรวจซ้ำรอบสอง)`;
// Closing note when the cash figure is the cashier's own count (nobody recounted the drawer).
const CASH_NOTE = (...d) => `ℹ️ เงินสด ${d.join(', ')} ใช้ยอดที่แคชเชียร์นับ ยังไม่ได้ตรวจนับซ้ำ`;

test('a day that matches everywhere says so in one line', () => {
  const data = { branches: [branches[0]], receipts: [{ id: 1, branch_code: 'KK', clickhouse_synced_at: 'x', morning_change_amount: '7000' }],
    lines: [raw(1, 'CASH', 'cash', 17000, 10000)] };
  const report = { rows: [{ receipt_id: 1, branch_code: 'KK', date: '2026-12-13', status: 'SUBMITTED', cashier_variance_latest: 0, lines: [] }] };
  const [kk] = buildCashierDailySummaries({ data, report, today: '2026-12-14' }).messages;
  assert.equal(kk.text, 'สรุปยอดสาขาคันคลอง\n📅 13 ธ.ค.\n• เงินเข้าจริงเทียบ POS ตรง ✓\nตรงครบ ✓');
  assert.equal(kk.attention, false);
});

test('a branch that has not sent yesterday\'s receipt is told so', () => {
  const [kk] = buildCashierDailySummaries({ data: { branches: [branches[0]], receipts: [], lines: [] }, report: { rows: [] }, today: '2026-12-14' }).messages;
  assert.equal(kk.text, 'สรุปยอดสาขาคันคลอง\n📅 13 ธ.ค.\n• ยังไม่ส่งยอด');
  assert.equal(kk.attention, true);
});

test('money words and Thai dates', () => {
  assert.equal(shortOver(-1295.86), 'ขาด 1,295.86');
  assert.equal(shortOver(50), 'เกิน 50.00');
  assert.equal(thaiDate('2026-11-02'), '2 พ.ย.');
});

const run = async (handler, { headers = {}, query = {} } = {}) => {
  const res = { statusCode: 200, body: null, headers: {}, status(code) { this.statusCode = code; return this; }, json(data) { this.body = data; return this; }, set(k, v) { this.headers[k] = v; } };
  let error = null;
  await handler({ headers, query }, res, (e) => { error = e; });
  if (error) throw error;
  return res;
};

test('the summary needs its own token and never touches the database without it', async () => {
  let loads = 0;
  const load = async () => { loads += 1; return { branches: [], channels: [], accounts: [], receipts: [], lines: [], transactions: [] }; };
  assert.equal((await run(createCashierDailySummaryHandler({ pool: {}, token: '', load }))).statusCode, 503);
  assert.equal((await run(createCashierDailySummaryHandler({ pool: {}, token: 'secret-1', load }), { headers: { authorization: 'Bearer wrong-00' } })).statusCode, 401);
  assert.equal((await run(createCashierDailySummaryHandler({ pool: {}, token: 'secret-1', load }), { headers: { authorization: 'Bearer secret-1' }, query: { date: '2026-13-01' } })).statusCode, 400);
  assert.equal(loads, 0);
  const ok = await run(createCashierDailySummaryHandler({ pool: {}, token: 'secret-1', load, today: () => '2026-12-14' }), { headers: { authorization: 'Bearer secret-1' } });
  assert.equal(ok.statusCode, 200);
  assert.equal(ok.body.data.sale_date, '2026-12-13');
  assert.equal(ok.headers['Cache-Control'], 'no-store');
  assert.equal(loads, 1);
});

// ---- Real days from production (read-only), run through the overview builder and the route.
const KINDS = { CASH: 'cash', CREDIT_CARD_SCB: 'credit_card', CREDIT_CARD_KTC: 'credit_card', CREDIT_CARD_KBANK: 'credit_card', QR_KPLUS: 'qr', GRAB: 'delivery', OTHER_UNKNOWN: 'other' };
const LABELS = { CASH: 'เงินสด', CREDIT_CARD_SCB: 'บัตรเครดิต SCB', CREDIT_CARD_KTC: 'บัตรเครดิต KTC', CREDIT_CARD_KBANK: 'บัตรเครดิต KBANK', QR_KPLUS: 'QR K PLUS', GRAB: 'GRAB food', OTHER_UNKNOWN: 'จ่ายหน้าร้าน' };
const CHANNEL_IDS = Object.fromEntries(Object.keys(KINDS).map((code, i) => [code, i + 1]));
const FLOAT = { KK: 7000, SK: 3700 };
const BRANCH = { KK: branches[0], SK: branches[1] };

/**
 * One receipt: `channels` is { CODE: [pos, cashier, source?, evidence?] } as stored on the receipt.
 * source 'GRAB_REPORT' marks a Grab line whose POS amount was overwritten by the Grab daily report;
 * 'BANK_SETTLEMENT' a line matched to a bank/K SHOP settlement report.
 * evidence: { gross, fee } = the report (gross before fee), { received } = bank money in (a number or
 * several transfers), { counted } = cash counted in the drawer (float included, like the cashier figure).
 */
const day = (id, code, date, { pos, misc = 0, depositReceived = 0, depositApplied = 0, status = 'SUBMITTED', synced = true, channels }) => {
  const lines = [];
  const transactions = [];
  Object.entries(channels).forEach(([channel, [posAmount, cashier, source = 'NONE', evidence = {}]], i) => {
    const lineId = id * 100 + i;
    const line = { id: lineId, receipt_id: id, payment_channel_id: CHANNEL_IDS[channel],
      channel_code: channel, channel_kind: KINDS[channel], channel_label: LABELS[channel], cashier_amount: String(cashier), expected_amount: String(posAmount),
      settlement_source: source, settlement_status: null };
    if (evidence.gross !== undefined) {
      const fee = evidence.fee || 0;
      Object.assign(line, { expected_gross_amount: String(evidence.gross), fee_amount: String(fee), expected_net_amount: String(Math.round((evidence.gross - fee) * 100) / 100) });
    }
    if (evidence.counted !== undefined) Object.assign(line, { statement_amount: String(evidence.counted), manual_checked_without_reference: 1 });
    [].concat(evidence.received ?? []).forEach((amount, n) => transactions.push({ id: lineId * 10 + n, receipt_line_id: lineId, account_id: 1,
      transaction_date: addDays(date, 1 + n), amount: String(amount), match_status: 'matched_auto', raw_payload: { transaction_type: 'CREDIT' }, unique_hash: `tx-${lineId}-${n}` }));
    lines.push(line);
  });
  return {
    receipt: { id, branch_id: BRANCH[code].id, branch_code: code, branch_name: BRANCH[code].name, receipt_date: date, status,
      clickhouse_synced_at: synced ? `${date} 14:00:00` : null, gross_sales_expected: String(pos), morning_change_amount: String(FLOAT[code]), misc_total: String(misc),
      reservation_deposit_received_total: String(depositReceived), reservation_deposit_applied_total: String(depositApplied) },
    lines, transactions
  };
};

const summarize = async (days, today, { deposits = [], onlyBranches = ['KK', 'SK'] } = {}) => {
  const data = { branches: branches.filter((b) => onlyBranches.includes(b.code)), channels: [], accounts: [],
    transactions: days.flatMap((d) => d.transactions), receipts: days.map((d) => d.receipt), lines: days.flatMap((d) => d.lines) };
  let range = null;
  const load = async (_pool, q) => { range = q; return data; };
  const res = await run(createCashierDailySummaryHandler({ pool: {}, token: 'secret-1', load, loadDeposits: async () => deposits, today: () => today }),
    { headers: { authorization: 'Bearer secret-1' } });
  assert.equal(res.statusCode, 200);
  const byBranch = Object.fromEntries(res.body.data.messages.map((m) => [m.branch_code, m]));
  return { ...byBranch, range };
};

// KK 13 Dec: KTC paid 3,959.47 short in its first transfer; Grab report 11,333 overwrote the POS Grab line.
const KK_1213 = () => day(13, 'KK', '2026-12-13', { pos: 136766.1, channels: {
  CASH: [28658.25, 35033], CREDIT_CARD_SCB: [28047, 0],
  CREDIT_CARD_KTC: [0, 28097, 'BANK_SETTLEMENT', { gross: 28097, fee: 449.55, received: 23687.98 }],
  QR_KPLUS: [68866.9, 68866.9, 'BANK_SETTLEMENT', { gross: 68866.9 }],
  GRAB: [11333, 11333, 'GRAB_REPORT', { gross: 11333, fee: 3399.9 }], OTHER_UNKNOWN: [0, 566] } });
// KK 14 Dec: cashier total +20.50; the K SHOP report for QR is 8.00 more than typed; KTC arrived in full.
const KK_1214 = () => day(14, 'KK', '2026-12-14', { pos: 88900.7, channels: {
  CASH: [12139.5, 19145], CREDIT_CARD_SCB: [13651, 0],
  CREDIT_CARD_KTC: [0, 12875, 'BANK_SETTLEMENT', { gross: 12875, fee: 206, received: 12669 }],
  QR_KPLUS: [51998.2, 51990.2, 'BANK_SETTLEMENT', { gross: 51998.2 }],
  GRAB: [11911, 11911, 'GRAB_REPORT', { gross: 11911, fee: 3573.3 }] } });

test('KK 14 Dec: real money decides; the QR report is 8.00 more than typed, and the hints add up to the real total', async () => {
  const { KK } = await summarize([KK_1214()], '2026-12-15', { onlyBranches: ['KK'] });
  // Cash +5.50, QR 0 (report = POS), card -776.00 (SCB/KTC keyed swapped), Grab +799.00 = +28.50.
  assert.equal(KK.text, ['สรุปยอดสาขาคันคลอง', '📅 14 ธ.ค.',
    '• เงินเข้าจริงเทียบ POS เกิน 28.50 (แคชเชียร์ลงไว้ เกิน 20.50)',
    '  - QR K PLUS ตามรายงานมากกว่าที่ลง 8.00',
    HINTS, '  - เงินสด เกิน 5.50', '  - บัตร ขาด 776.00', '  - Grab เกิน 799.00', '  รวมเกิน 804.50, รวมขาด 776.00, สุทธิ เกิน 28.50', CASH_NOTE('14 ธ.ค.')].join('\n'));
  assert.equal(KK.attention, true);
});

test('KK 15 Dec (the note the owner read on 16 Dec): the hints add up to the headline, cash is named as the cashier\'s count', async () => {
  // POS total 87,779.90 but its own channels add up to 87,780.15: the 0.25 gets its own line.
  // Cash +8.25, QR +30.00 (K SHOP report = typed), card -9.00 (KTC in full), Grab -1.00 (as typed, no report yet), rest +0.25 = +28.50.
  const kk15 = day(1500, 'KK', '2026-12-15', { pos: 87779.9, misc: 1, channels: { CASH: [11686.75, 18694], CREDIT_CARD_SCB: [13519, 0],
    CREDIT_CARD_KTC: [0, 13510, 'BANK_SETTLEMENT', { gross: 13510, fee: 332.2, received: 13177.8 }],
    QR_KPLUS: [50596.4, 50626.4, 'BANK_SETTLEMENT', { gross: 50626.4 }], GRAB: [11978, 11977] } });
  const { KK } = await summarize([kk15], '2026-12-16', { onlyBranches: ['KK'] });
  assert.equal(KK.text, ['สรุปยอดสาขาคันคลอง', '📅 15 ธ.ค.', '• เงินเข้าจริงเทียบ POS เกิน 28.50', HINTS,
    '  - เงินสด (นับรายการอื่นๆ 1.00 แล้ว) เกิน 8.25', '  - โอน/QR เกิน 30.00', '  - บัตร ขาด 9.00', '  - Grab ขาด 1.00', '  - เศษไม่ถึง 1 บาท เกิน 0.25', '  รวมเกิน 38.50, รวมขาด 10.00, สุทธิ เกิน 28.50',
    '• ยังรอเงินเข้าหรือรายงาน (ใช้ยอดที่ลงไว้ก่อน): GRAB food 11,977.00', CASH_NOTE('15 ธ.ค.')].join('\n'));
  assert.equal(KK.text.split('\n').at(-1), cashAsTypedNote(['2026-12-15']));
});

test('counted cash gets no closing note; one counted day of two names only the other', async () => {
  const counted = day(31, 'KK', '2026-12-14', { pos: 10000, channels: { CASH: [10000, 17000, 'NONE', { counted: 17000 }] } });
  const { KK } = await summarize([counted], '2026-12-15', { onlyBranches: ['KK'] });
  assert.equal(KK.text, 'สรุปยอดสาขาคันคลอง\n📅 14 ธ.ค.\n• เงินเข้าจริงเทียบ POS ตรง ✓\nตรงครบ ✓');
  const typed = day(32, 'KK', '2026-12-13', { pos: 10000, channels: { CASH: [10000, 17000] } });
  const { KK: two } = await summarize([counted, typed], '2026-12-15', { onlyBranches: ['KK'] });
  assert.equal(two.text, ['สรุปยอดสาขาคันคลอง', '📅 14 ธ.ค.', '• เงินเข้าจริงเทียบ POS ตรง ✓', LATE('13 ธ.ค.'), '• เงินเข้าจริงเทียบ POS ตรง ✓', 'ตรงครบ ✓', CASH_NOTE('13 ธ.ค.')].join('\n'));
});

test('KK 15 Dec note: 14 Dec as the sale day, 13 Dec with the KTC shortfall counted on the late day', async () => {
  const { KK } = await summarize([KK_1213(), KK_1214()], '2026-12-15', { onlyBranches: ['KK'] });
  // 13 Dec: cashier +129.80, KTC money 3,959.47 short → -3,829.67 = cash -59.25, card -3,909.47, Grab +139.05.
  assert.equal(KK.text, ['สรุปยอดสาขาคันคลอง', '📅 14 ธ.ค.',
    '• เงินเข้าจริงเทียบ POS เกิน 28.50 (แคชเชียร์ลงไว้ เกิน 20.50)',
    '  - QR K PLUS ตามรายงานมากกว่าที่ลง 8.00',
    HINTS, '  - เงินสด เกิน 5.50', '  - บัตร ขาด 776.00', '  - Grab เกิน 799.00', '  รวมเกิน 804.50, รวมขาด 776.00, สุทธิ เกิน 28.50',
    LATE('13 ธ.ค.'),
    '• เงินเข้าจริงเทียบ POS ขาด 3,829.67 (แคชเชียร์ลงไว้ เกิน 129.80)',
    '  - บัตรเครดิต KTC เงินเข้าน้อยกว่าที่ลง 3,959.47',
    HINTS, '  - เงินสด (นับจ่ายหน้าร้าน 566.00 แล้ว) ขาด 59.25', '  - บัตร ขาด 3,909.47', '  - Grab เกิน 139.05', '  รวมเกิน 139.05, รวมขาด 3,968.72, สุทธิ ขาด 3,829.67', CASH_NOTE('14 ธ.ค.', '13 ธ.ค.')].join('\n'));
  assert.equal(KK.attention, true);
});

test('KK 13 Dec as the sale day: KTC short in its first transfer is still waiting, not money short', async () => {
  const { KK } = await summarize([KK_1213()], '2026-12-14', { onlyBranches: ['KK'] });
  // Stored Grab 11,333 is the Grab report's amount; real POS Grab = 136,766.10 − other channels = 11,193.95.
  assert.equal(KK.text, ['สรุปยอดสาขาคันคลอง', '📅 13 ธ.ค.', '• เงินเข้าจริงเทียบ POS เกิน 129.80',
    HINTS, '  - เงินสด (นับจ่ายหน้าร้าน 566.00 แล้ว) ขาด 59.25', '  - บัตร เกิน 50.00', '  - Grab เกิน 139.05', '  รวมเกิน 189.05, รวมขาด 59.25, สุทธิ เกิน 129.80',
    '• บัตรเครดิต KTC เงินเข้าแล้วบางส่วน ยังขาด 3,959.47 (รอดูอีกก้อน)', CASH_NOTE('13 ธ.ค.')].join('\n'));
});

test('a report less than typed lowers the real total (synthetic)', async () => {
  const d = day(30, 'KK', '2026-12-14', { pos: 15000, channels: { CASH: [10000, 17000], QR_KPLUS: [5000, 5000, 'BANK_SETTLEMENT', { gross: 4992 }] } });
  const { KK } = await summarize([d], '2026-12-15', { onlyBranches: ['KK'] });
  assert.equal(KK.text, ['สรุปยอดสาขาคันคลอง', '📅 14 ธ.ค.', '• เงินเข้าจริงเทียบ POS ขาด 8.00 (แคชเชียร์ลงไว้ตรง)',
    '  - QR K PLUS ตามรายงานน้อยกว่าที่ลง 8.00', HINTS, '  - โอน/QR ขาด 8.00', CASH_NOTE('14 ธ.ค.')].join('\n'));
  assert.equal(KK.attention, true);
});

test('KK 7 Dec: total matches by real money while SCB/KTC and cash/QR are swapped in the POS', async () => {
  const kk = day(7, 'KK', '2026-12-07', { pos: 116626.7, channels: { CASH: [22392, 29392], CREDIT_CARD_SCB: [18067, 0],
    CREDIT_CARD_KTC: [0, 19158, 'BANK_SETTLEMENT', { gross: 19158, fee: 306.53, received: 18851.47 }],
    QR_KPLUS: [65558.7, 64467.7, 'BANK_SETTLEMENT', { gross: 64467.7 }], GRAB: [10609, 10609, 'GRAB_REPORT', { gross: 10609, fee: 3182.7 }] } });
  const { KK } = await summarize([kk], '2026-12-08', { onlyBranches: ['KK'] });
  assert.equal(KK.text, ['สรุปยอดสาขาคันคลอง', '📅 7 ธ.ค.', '• เงินเข้าจริงเทียบ POS ตรง ✓', 'ตรงครบ ✓', CASH_NOTE('7 ธ.ค.')].join('\n'));
  assert.equal(KK.attention, false);
});

// A plain cash day to stand in as yesterday when the late day is under test.
const cashDay = (id, date) => day(id, 'KK', date, { pos: 10000, channels: { CASH: [10000, 17000] } });
const scbDay = (evidence) => day(15, 'KK', '2026-12-15', { pos: 15000, channels: { CASH: [10000, 17000],
  CREDIT_CARD_SCB: evidence ? [5000, 5000, 'BANK_SETTLEMENT', evidence] : [5000, 5000] } });

test('card SCB: waiting on the sale day, matched or short two days later', async () => {
  const { KK: sale } = await summarize([scbDay()], '2026-12-16', { onlyBranches: ['KK'] });
  assert.equal(sale.text, ['สรุปยอดสาขาคันคลอง', '📅 15 ธ.ค.', '• เงินเข้าจริงเทียบ POS ตรง ✓',
    '• ยังรอเงินเข้าหรือรายงาน (ใช้ยอดที่ลงไว้ก่อน): บัตรเครดิต SCB 5,000.00', 'ตรงครบ ✓', CASH_NOTE('15 ธ.ค.')].join('\n'));
  assert.equal(sale.attention, false);

  const { KK: matched } = await summarize([scbDay({ gross: 5000, fee: 80, received: 4920 }), cashDay(16, '2026-12-16')], '2026-12-17', { onlyBranches: ['KK'] });
  assert.equal(matched.text, ['สรุปยอดสาขาคันคลอง', '📅 16 ธ.ค.', '• เงินเข้าจริงเทียบ POS ตรง ✓', LATE('15 ธ.ค.'), '• เงินเข้าจริงเทียบ POS ตรง ✓', 'ตรงครบ ✓', CASH_NOTE('16 ธ.ค.', '15 ธ.ค.')].join('\n'));
  assert.equal(matched.attention, false);

  const { KK: short } = await summarize([scbDay({ gross: 5000, fee: 80, received: 4820 }), cashDay(16, '2026-12-16')], '2026-12-17', { onlyBranches: ['KK'] });
  assert.equal(short.text, ['สรุปยอดสาขาคันคลอง', '📅 16 ธ.ค.', '• เงินเข้าจริงเทียบ POS ตรง ✓', LATE('15 ธ.ค.'),
    '• เงินเข้าจริงเทียบ POS ขาด 100.00 (แคชเชียร์ลงไว้ตรง)', '  - บัตรเครดิต SCB เงินเข้าน้อยกว่าที่ลง 100.00', HINTS, '  - บัตร ขาด 100.00', CASH_NOTE('16 ธ.ค.', '15 ธ.ค.')].join('\n'));
  assert.equal(short.attention, true);

  // Still nothing two days later: listed, and the note asks for a look.
  const { KK: still } = await summarize([scbDay(), cashDay(16, '2026-12-16')], '2026-12-17', { onlyBranches: ['KK'] });
  assert.equal(still.text, ['สรุปยอดสาขาคันคลอง', '📅 16 ธ.ค.', '• เงินเข้าจริงเทียบ POS ตรง ✓', LATE('15 ธ.ค.'), '• เงินเข้าจริงเทียบ POS ตรง ✓',
    '• ยังรอเงินเข้าหรือรายงาน (ใช้ยอดที่ลงไว้ก่อน): บัตรเครดิต SCB 5,000.00', CASH_NOTE('16 ธ.ค.', '15 ธ.ค.')].join('\n'));
  assert.equal(still.attention, true);
});

test('KTC paid in two transfers: waiting on the sale day, counted on the late day unless the rest arrived', async () => {
  const ktcDay = (received) => day(14, 'KK', '2026-12-14', { pos: 15000, channels: { CASH: [10000, 17000],
    CREDIT_CARD_KTC: [5000, 5000, 'BANK_SETTLEMENT', { gross: 5000, fee: 80, received }] } });
  const { KK: sale } = await summarize([ktcDay(3920)], '2026-12-15', { onlyBranches: ['KK'] });
  assert.equal(sale.text, ['สรุปยอดสาขาคันคลอง', '📅 14 ธ.ค.', '• เงินเข้าจริงเทียบ POS ตรง ✓',
    '• บัตรเครดิต KTC เงินเข้าแล้วบางส่วน ยังขาด 1,000.00 (รอดูอีกก้อน)', 'ตรงครบ ✓', CASH_NOTE('14 ธ.ค.')].join('\n'));
  assert.equal(sale.attention, false);

  const { KK: late } = await summarize([ktcDay(3920), cashDay(16, '2026-12-15')], '2026-12-16', { onlyBranches: ['KK'] });
  assert.equal(late.text, ['สรุปยอดสาขาคันคลอง', '📅 15 ธ.ค.', '• เงินเข้าจริงเทียบ POS ตรง ✓', LATE('14 ธ.ค.'),
    '• เงินเข้าจริงเทียบ POS ขาด 1,000.00 (แคชเชียร์ลงไว้ตรง)', '  - บัตรเครดิต KTC เงินเข้าน้อยกว่าที่ลง 1,000.00', HINTS, '  - บัตร ขาด 1,000.00', CASH_NOTE('15 ธ.ค.', '14 ธ.ค.')].join('\n'));
  assert.equal(late.attention, true);

  const { KK: both } = await summarize([ktcDay([3920, 1000]), cashDay(16, '2026-12-15')], '2026-12-16', { onlyBranches: ['KK'] });
  assert.equal(both.text, ['สรุปยอดสาขาคันคลอง', '📅 15 ธ.ค.', '• เงินเข้าจริงเทียบ POS ตรง ✓', LATE('14 ธ.ค.'), '• เงินเข้าจริงเทียบ POS ตรง ✓', 'ตรงครบ ✓', CASH_NOTE('15 ธ.ค.', '14 ธ.ค.')].join('\n'));
});

// SK 14 Dec (sale day) and 13 Dec (late day). KBank cards only have a monthly statement.
const SK_1214 = () => day(214, 'SK', '2026-12-14', { pos: 51023.1, misc: 112, channels: { CASH: [8291, 13444], CREDIT_CARD_KBANK: [7420, 7420],
  QR_KPLUS: [28826.1, 27261.1, 'BANK_SETTLEMENT', { gross: 27261.1 }], GRAB: [6486, 6486, 'GRAB_REPORT', { gross: 6486, fee: 1945.8 }] } });
const SK_1213 = (grabReport) => day(213, 'SK', '2026-12-13', { pos: 80229.1, misc: 126, channels: { CASH: [11759.5, 16565], CREDIT_CARD_KBANK: [2429, 2429],
  QR_KPLUS: [54602.8, 53162.8, 'BANK_SETTLEMENT', { gross: 53162.8 }], GRAB: [grabReport, 11438, 'GRAB_REPORT', { gross: grabReport, fee: 3400 }], OTHER_UNKNOWN: [0, 209] } });

test('SK: KBank card waits for the monthly statement on the sale day and is not listed on the late day', async () => {
  const { SK } = await summarize([SK_1214(), SK_1213(11438)], '2026-12-15', { onlyBranches: ['SK'] });
  assert.equal(SK.text, ['สรุปยอดสาขาสันกำแพง', '📅 14 ธ.ค.', '• เงินเข้าจริงเทียบ POS ตรง ✓',
    '• ยังรอเงินเข้าหรือรายงาน (ใช้ยอดที่ลงไว้ก่อน): บัตรเครดิต KBANK 7,420.00 (ธนาคารส่งรายเดือน)',
    LATE('13 ธ.ค.'), '• เงินเข้าจริงเทียบ POS ตรง ✓', 'ตรงครบ ✓', CASH_NOTE('14 ธ.ค.', '13 ธ.ค.')].join('\n'));
  assert.equal(SK.attention, false);
});

test('SK: a Grab daily report 100.00 below what was typed shows on the late day', async () => {
  const { SK } = await summarize([SK_1214(), SK_1213(11338)], '2026-12-15', { onlyBranches: ['SK'] });
  // Cashier +0.70; Grab report -100.00 → -99.30 = cash +1,440.50, QR -1,440.00, Grab -99.80 (real POS Grab 11,437.80).
  assert.equal(SK.text, ['สรุปยอดสาขาสันกำแพง', '📅 14 ธ.ค.', '• เงินเข้าจริงเทียบ POS ตรง ✓',
    '• ยังรอเงินเข้าหรือรายงาน (ใช้ยอดที่ลงไว้ก่อน): บัตรเครดิต KBANK 7,420.00 (ธนาคารส่งรายเดือน)',
    LATE('13 ธ.ค.'), '• เงินเข้าจริงเทียบ POS ขาด 99.30 (แคชเชียร์ลงไว้ตรง)', '  - GRAB food ตามรายงานน้อยกว่าที่ลง 100.00',
    HINTS, '  - เงินสด (นับจ่ายหน้าร้าน 209.00 และรายการอื่นๆ 126.00 แล้ว) เกิน 1,440.50', '  - โอน/QR ขาด 1,440.00', '  - Grab ขาด 99.80', '  รวมเกิน 1,440.50, รวมขาด 1,539.80, สุทธิ ขาด 99.30', CASH_NOTE('14 ธ.ค.', '13 ธ.ค.')].join('\n'));
  assert.equal(SK.attention, true);
});

test('counted cash is real money: a drawer 300.00 short of what was typed', async () => {
  const d = day(31, 'KK', '2026-12-14', { pos: 10000, channels: { CASH: [10000, 17000, 'NONE', { counted: 16700 }] } });
  const { KK } = await summarize([d], '2026-12-15', { onlyBranches: ['KK'] });
  assert.equal(KK.text, ['สรุปยอดสาขาคันคลอง', '📅 14 ธ.ค.', '• เงินเข้าจริงเทียบ POS ขาด 300.00 (แคชเชียร์ลงไว้ตรง)',
    '  - เงินสด นับได้น้อยกว่าที่ลง 300.00', HINTS, '  - เงินสด ขาด 300.00'].join('\n'));
  assert.equal(KK.attention, true);
});

const KK_0913 = day(9, 'KK', '2026-12-09', { pos: 94239.8, channels: { CASH: [13905, 20572], CREDIT_CARD_SCB: [10290, 10290], QR_KPLUS: [60597.8, 60597.8], GRAB: [9447, 9447], OTHER_UNKNOWN: [0, 334] } });
const SK_0913 = day(19, 'SK', '2026-12-09', { pos: 46034.8, misc: 863.25, channels: { CASH: [8688.5, 11527], CREDIT_CARD_KBANK: [5702, 5702], QR_KPLUS: [23742.4, 23742.4], GRAB: [7902, 7902] } });

test('store payouts count toward the total and the cash line, as on the receipt screen (KK/SK 9 Dec)', async () => {
  const { KK, SK } = await summarize([KK_0913, SK_0913], '2026-12-10');
  assert.equal(KK.text, ['สรุปยอดสาขาคันคลอง', '📅 9 ธ.ค.', '• เงินเข้าจริงเทียบ POS เกิน 1.00', HINTS, '  - เงินสด (นับจ่ายหน้าร้าน 334.00 แล้ว) เกิน 1.00',
    '• ยังรอเงินเข้าหรือรายงาน (ใช้ยอดที่ลงไว้ก่อน): บัตรเครดิต SCB 10,290.00, QR K PLUS 60,597.80, GRAB food 9,447.00', CASH_NOTE('9 ธ.ค.')].join('\n'));
  assert.equal(SK.text, ['สรุปยอดสาขาสันกำแพง', '📅 9 ธ.ค.', '• เงินเข้าจริงเทียบ POS เกิน 1.85', HINTS, '  - เงินสด (นับรายการอื่นๆ 863.25 แล้ว) เกิน 1.75', '  - เศษไม่ถึง 1 บาท เกิน 0.10', '  รวมเกิน 1.85, รวมขาด 0.00, สุทธิ เกิน 1.85',
    '• ยังรอเงินเข้าหรือรายงาน (ใช้ยอดที่ลงไว้ก่อน): บัตรเครดิต KBANK 5,702.00 (ธนาคารส่งรายเดือน), QR K PLUS 23,742.40, GRAB food 7,902.00', CASH_NOTE('9 ธ.ค.')].join('\n'));
});

test('a Grab line without the Grab report keeps its stored POS amount and is waiting', async () => {
  // The Grab line was not overwritten: 11,911 is taken as the POS amount, even though the stored
  // channels then do not add up to POS gross.
  const kk = day(14, 'KK', '2026-12-14', { pos: 88900.7, channels: { CASH: [12139.5, 19145], CREDIT_CARD_SCB: [13651, 0],
    CREDIT_CARD_KTC: [0, 12875, 'BANK_SETTLEMENT', { gross: 12875, fee: 206, received: 12669 }], QR_KPLUS: [51998.2, 51990.2], GRAB: [11911, 11911] } });
  const { KK } = await summarize([kk], '2026-12-15', { onlyBranches: ['KK'] });
  assert.equal(KK.text, ['สรุปยอดสาขาคันคลอง', '📅 14 ธ.ค.', '• เงินเข้าจริงเทียบ POS เกิน 20.50', HINTS,
    '  - เงินสด เกิน 5.50', '  - โอน/QR ขาด 8.00', '  - บัตร ขาด 776.00', '  - ส่วนที่แยกช่องทางไม่ได้ เกิน 799.00', '  รวมเกิน 804.50, รวมขาด 784.00, สุทธิ เกิน 20.50',
    '• ยังรอเงินเข้าหรือรายงาน (ใช้ยอดที่ลงไว้ก่อน): QR K PLUS 51,990.20, GRAB food 11,911.00', CASH_NOTE('14 ธ.ค.')].join('\n'));
});

test('SK 11 and 13 Dec: payouts and misc items are netted into cash; Grab against the real POS amount', async () => {
  // Stored Grab 8,859 is the Grab report's amount; real POS Grab 8,959.
  const sk11 = day(211, 'SK', '2026-12-11', { pos: 71201.45, misc: 7361.5, channels: { CASH: [20576, 16698], CREDIT_CARD_KBANK: [18595.65, 18595.65], QR_KPLUS: [23070.8, 23070.8],
    GRAB: [8859, 8859, 'GRAB_REPORT', { gross: 8859, fee: 2657.7 }], OTHER_UNKNOWN: [0, 293] } });
  const { SK } = await summarize([sk11], '2026-12-12', { onlyBranches: ['SK'] });
  assert.equal(SK.text, ['สรุปยอดสาขาสันกำแพง', '📅 11 ธ.ค.', '• เงินเข้าจริงเทียบ POS ขาด 23.50', HINTS,
    '  - เงินสด (นับจ่ายหน้าร้าน 293.00 และรายการอื่นๆ 7,361.50 แล้ว) เกิน 76.50', '  - Grab ขาด 100.00', '  รวมเกิน 76.50, รวมขาด 100.00, สุทธิ ขาด 23.50',
    '• ยังรอเงินเข้าหรือรายงาน (ใช้ยอดที่ลงไว้ก่อน): บัตรเครดิต KBANK 18,595.65 (ธนาคารส่งรายเดือน), QR K PLUS 23,070.80', CASH_NOTE('11 ธ.ค.')].join('\n'));

  const sk13 = day(213, 'SK', '2026-12-13', { pos: 80229.1, misc: 126, channels: { CASH: [11759.5, 16565], CREDIT_CARD_KBANK: [2429, 2429], QR_KPLUS: [54602.8, 53162.8], GRAB: [11438, 11438], OTHER_UNKNOWN: [0, 209] } });
  const { SK: sk } = await summarize([sk13], '2026-12-14', { onlyBranches: ['SK'] });
  // +0.70 overall is under 1 baht: cash over / QR short is a channel keyed wrongly in the POS.
  assert.equal(sk.text, ['สรุปยอดสาขาสันกำแพง', '📅 13 ธ.ค.', '• เงินเข้าจริงเทียบ POS ตรง ✓',
    '• ยังรอเงินเข้าหรือรายงาน (ใช้ยอดที่ลงไว้ก่อน): บัตรเครดิต KBANK 2,429.00 (ธนาคารส่งรายเดือน), QR K PLUS 53,162.80, GRAB food 11,438.00', 'ตรงครบ ✓', CASH_NOTE('13 ธ.ค.')].join('\n'));
  assert.equal(sk.attention, false);
});

// KK 11 Dec with the K SHOP report equal to what was typed for QR (deposit included) and SCB/KTC matched.
// Grab has no daily report here (its stored channels do not add up to POS gross, so a report would
// switch on the Grab POS rebuild): it is waiting.
const KK_1211 = () => day(11, 'KK', '2026-12-11', { pos: 99539.4, depositReceived: 8405, channels: { CASH: [23484, 30447],
  CREDIT_CARD_SCB: [11126, 8679, 'BANK_SETTLEMENT', { gross: 8679, fee: 138.86, received: 8540.14 }],
  CREDIT_CARD_KTC: [0, 2447, 'BANK_SETTLEMENT', { gross: 2447, fee: 39.15, received: 2407.85 }],
  QR_KPLUS: [56504.4, 64909.4, 'BANK_SETTLEMENT', { gross: 64909.4 }], GRAB: [8440, 8440] } });
const GRAB_WAITING_1211 = '• ยังรอเงินเข้าหรือรายงาน (ใช้ยอดที่ลงไว้ก่อน): GRAB food 8,440.00';

test('KK 11 Dec: a table deposit received by QR is taken out of the QR group, not shown as QR over', async () => {
  const deposits = [{ id: 1, receipt_id: 11, amount: '8405.00', status: 'OPEN', channel_code: 'QR_KPLUS', channel_kind: 'qr' },
    { id: 2, receipt_id: 11, amount: '999.00', status: 'VOID', channel_code: 'CASH', channel_kind: 'cash' }];
  const { KK } = await summarize([KK_1211()], '2026-12-12', { deposits, onlyBranches: ['KK'] });
  assert.equal(KK.text, ['สรุปยอดสาขาคันคลอง', '📅 11 ธ.ค.', '• เงินเข้าจริงเทียบ POS ขาด 22.00', HINTS, '  - เงินสด ขาด 37.00', '  - ส่วนที่แยกช่องทางไม่ได้ เกิน 15.00', '  รวมเกิน 15.00, รวมขาด 37.00, สุทธิ ขาด 22.00', GRAB_WAITING_1211, CASH_NOTE('11 ธ.ค.')].join('\n'));
});

test('a deposit whose channel is not known, and a deposit used today, get their own reconciling lines', async () => {
  // Without per-deposit rows the QR over stays, with a line that explains it.
  const { KK } = await summarize([KK_1211()], '2026-12-12', { onlyBranches: ['KK'] });
  assert.equal(KK.text, ['สรุปยอดสาขาคันคลอง', '📅 11 ธ.ค.', '• เงินเข้าจริงเทียบ POS ขาด 22.00', HINTS, '  - เงินสด ขาด 37.00', '  - โอน/QR เกิน 8,405.00', '  - หักมัดจำโต๊ะที่รับวันนี้ 8,405.00', '  - ส่วนที่แยกช่องทางไม่ได้ เกิน 15.00', '  รวมเกิน 8,420.00, รวมขาด 37.00, หักมัดจำ 8,405.00, สุทธิ ขาด 22.00', GRAB_WAITING_1211, CASH_NOTE('11 ธ.ค.')].join('\n'));

  // Used today: the guest paid 2,000 less than the POS bill; no channel is recorded for a use.
  // The total already allows for it, so the day matches and no lines are shown.
  const used = day(12, 'KK', '2026-12-12', { pos: 30000, depositApplied: 2000, channels: { CASH: [10000, 17000], QR_KPLUS: [20000, 18000, 'BANK_SETTLEMENT', { gross: 18000 }] } });
  const { KK: kk } = await summarize([used], '2026-12-13', { onlyBranches: ['KK'] });
  assert.equal(kk.text, ['สรุปยอดสาขาคันคลอง', '📅 12 ธ.ค.', '• เงินเข้าจริงเทียบ POS ตรง ✓', 'ตรงครบ ✓', CASH_NOTE('12 ธ.ค.')].join('\n'));
  // Counted cash 300 short as well: the used deposit gets its own line under the hint header.
  const usedShort = day(12, 'KK', '2026-12-12', { pos: 30000, depositApplied: 2000, channels: { CASH: [10000, 17000, 'NONE', { counted: 16700 }], QR_KPLUS: [20000, 18000, 'BANK_SETTLEMENT', { gross: 18000 }] } });
  const { KK: kk2 } = await summarize([usedShort], '2026-12-13', { onlyBranches: ['KK'] });
  assert.equal(kk2.text, ['สรุปยอดสาขาคันคลอง', '📅 12 ธ.ค.', '• เงินเข้าจริงเทียบ POS ขาด 300.00 (แคชเชียร์ลงไว้ตรง)', '  - เงินสด นับได้น้อยกว่าที่ลง 300.00', HINTS,
    '  - เงินสด ขาด 300.00', '  - โอน/QR ขาด 2,000.00', '  - บวกมัดจำโต๊ะที่ใช้วันนี้ 2,000.00', '  รวมเกิน 0.00, รวมขาด 2,300.00, บวกมัดจำ 2,000.00, สุทธิ ขาด 300.00'].join('\n'));
});

test('a deposit received in cash is named on the cash line', async () => {
  const d = day(14, 'KK', '2026-12-14', { pos: 10000, depositReceived: 500, channels: { CASH: [10000, 17480], OTHER_UNKNOWN: [0, 20] } });
  const deposits = [{ id: 3, receipt_id: 14, amount: '500.00', status: 'APPLIED', channel_code: 'CASH', channel_kind: 'cash' }];
  const { KK } = await summarize([d], '2026-12-15', { deposits, onlyBranches: ['KK'] });
  assert.equal(KK.text, 'สรุปยอดสาขาคันคลอง\n📅 14 ธ.ค.\n• เงินเข้าจริงเทียบ POS ตรง ✓\nตรงครบ ✓\n' + CASH_NOTE('14 ธ.ค.'));
  const short = day(14, 'KK', '2026-12-14', { pos: 10000, depositReceived: 500, channels: { CASH: [10000, 17400], OTHER_UNKNOWN: [0, 20] } });
  const { KK: kk } = await summarize([short], '2026-12-15', { deposits, onlyBranches: ['KK'] });
  assert.match(kk.text, /แยกตามช่องทางใน POS \(อาจกดช่องทางผิด\)\n  - เงินสด \(นับจ่ายหน้าร้าน 20.00 แล้ว, หักมัดจำโต๊ะที่รับวันนี้ 500.00 แล้ว\) ขาด 80.00/);
});

test('a draft or a receipt the POS has not synced is not compared', async () => {
  const draft = day(40, 'KK', '2026-12-14', { pos: 10000, status: 'DRAFT', channels: { CASH: [10000, 17000] } });
  const { KK } = await summarize([draft], '2026-12-15', { onlyBranches: ['KK'] });
  assert.equal(KK.text, 'สรุปยอดสาขาคันคลอง\n📅 14 ธ.ค.\n• ยังไม่ส่งยอด');
  assert.equal(KK.attention, true);

  // A draft on the late day gets no section at all.
  const lateDraft = day(41, 'KK', '2026-12-13', { pos: 10000, status: 'DRAFT', channels: { CASH: [10000, 17000] } });
  const { KK: kk } = await summarize([lateDraft, cashDay(42, '2026-12-14')], '2026-12-15', { onlyBranches: ['KK'] });
  assert.equal(kk.text, 'สรุปยอดสาขาคันคลอง\n📅 14 ธ.ค.\n• เงินเข้าจริงเทียบ POS ตรง ✓\nตรงครบ ✓\n' + CASH_NOTE('14 ธ.ค.'));

  const unsynced = (id, date) => day(id, 'KK', date, { pos: 10000, synced: false, channels: { CASH: [10000, 17000] } });
  const { KK: sale } = await summarize([unsynced(43, '2026-12-14')], '2026-12-15', { onlyBranches: ['KK'] });
  assert.equal(sale.text, 'สรุปยอดสาขาคันคลอง\n📅 14 ธ.ค.\n• ยังเทียบ POS ไม่ได้');
  assert.equal(sale.attention, true);
  const { KK: late } = await summarize([unsynced(44, '2026-12-13'), cashDay(45, '2026-12-14')], '2026-12-15', { onlyBranches: ['KK'] });
  assert.equal(late.text, ['สรุปยอดสาขาคันคลอง', '📅 14 ธ.ค.', '• เงินเข้าจริงเทียบ POS ตรง ✓', LATE('13 ธ.ค.'), '• ยังเทียบ POS ไม่ได้', CASH_NOTE('14 ธ.ค.')].join('\n'));
  assert.equal(late.attention, true);
});

test('card money from 10 Dec that never arrived is listed on 15 Dec; QR and cash waiting are not', async () => {
  const kk10 = day(10, 'KK', '2026-12-10', { pos: 52773, channels: { CASH: [10000, 17000], CREDIT_CARD_SCB: [21773, 21773], QR_KPLUS: [21000, 21000] } });
  const kk14 = day(15, 'KK', '2026-12-14', { pos: 10000, channels: { CASH: [10000, 17000] } });
  const { KK, range } = await summarize([kk10, kk14], '2026-12-15', { onlyBranches: ['KK'] });
  assert.equal(range.from, '2026-12-01');
  assert.equal(range.to, '2026-12-14');
  assert.equal(KK.text, ['สรุปยอดสาขาคันคลอง', '📅 14 ธ.ค.', '• เงินเข้าจริงเทียบ POS ตรง ✓', '⏳ เงินที่ยังไม่เข้าเกิน 3 วัน', '• 10 ธ.ค. บัตรเครดิต SCB 21,773.00', CASH_NOTE('14 ธ.ค.')].join('\n'));
  assert.equal(KK.attention, true);
});

test('overdue list: only SCB/KTC cards and Grab without its daily report, 3+ days old, within 14 days', () => {
  const data = { branches: [branches[0]], receipts: [{ id: 1, branch_code: 'KK', clickhouse_synced_at: 'x', morning_change_amount: '7000' }],
    lines: [raw(1, 'CASH', 'cash', 7000, 0)] };
  const waiting = (code, label, extra = {}) => ovLine(code, label, { cashier: 1000, before: 1000, waiting_days: 5, ...extra });
  const report = { rows: [
    { receipt_id: 1, branch_code: 'KK', date: '2026-12-14', status: 'SUBMITTED', cashier_variance_latest: 0, lines: [] },
    { receipt_id: 2, branch_code: 'KK', date: '2026-12-10', status: 'SUBMITTED', lines: [
      waiting('CREDIT_CARD_KTC', 'บัตรเครดิต KTC', { money_status: 'WAITING_RECEIPT', source: 'BANK_STATEMENT' }),
      waiting('GRAB', 'GRAB food'),
      waiting('QR_KPLUS', 'QR K PLUS', { money_status: 'WAITING_RECEIPT' }),
      waiting('CASH', 'เงินสด'),
      waiting('CREDIT_CARD_KBANK', 'บัตรเครดิต KBANK')
    ] },
    { receipt_id: 3, branch_code: 'KK', date: '2026-12-11', status: 'SUBMITTED', lines: [
      waiting('GRAB', 'GRAB food', { money_status: 'WAITING_RECEIPT', source: 'GRAB_REPORT' }), // report arrived; money is monthly
      waiting('CREDIT_CARD_SCB', 'บัตรเครดิต SCB', { money_status: 'RECEIVED', variance: 0 })
    ] },
    { receipt_id: 4, branch_code: 'KK', date: '2026-11-30', status: 'SUBMITTED', lines: [waiting('CREDIT_CARD_SCB', 'บัตรเครดิต SCB', { waiting_days: 15 })] }, // beyond 14 days
    { receipt_id: 5, branch_code: 'SK', date: '2026-12-10', status: 'SUBMITTED', lines: [waiting('GRAB', 'GRAB food')] } // other branch
  ] };
  const [kk] = buildCashierDailySummaries({ data, report, today: '2026-12-15' }).messages;
  assert.equal(kk.text, ['สรุปยอดสาขาคันคลอง', '📅 14 ธ.ค.', '• เงินเข้าจริงเทียบ POS ตรง ✓', '⏳ เงินที่ยังไม่เข้าเกิน 3 วัน',
    '• 10 ธ.ค. GRAB food 1,000.00', '• 10 ธ.ค. บัตรเครดิต KTC 1,000.00'].join('\n'));
  assert.equal(kk.attention, true);
});
