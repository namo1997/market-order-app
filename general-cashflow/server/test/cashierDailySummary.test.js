import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildCashierDailySummaries, shortOver, thaiDate } from '../src/domain/cashierDailySummary.js';
import { createCashierDailySummaryHandler } from '../src/cashierDailySummaryRoute.js';

const branches = [{ id: 1, code: 'KK', name: 'สาขาคันคลอง', is_active: 1 }, { id: 2, code: 'SK', name: 'สาขาสันกำแพง', is_active: 1 }];
const raw = (receiptId, code, kind, cashier, pos) => ({ receipt_id: receiptId, channel_code: code, channel_kind: kind, cashier_amount: String(cashier), expected_amount: String(pos) });
const ovLine = (code, label, extra = {}) => ({ channel_code: code, channel_label: label, money_status: 'WAITING_EVIDENCE', source: 'NONE', cashier: null, before: null, variance: null, ...extra });

// Shaped like 13 Dec 2026 (sale day) and 12 Dec (late card/Grab day), fixture amounts.
const fixture = () => ({
  data: {
    branches,
    receipts: [
      { id: 336, branch_code: 'KK', clickhouse_synced_at: '2026-12-13 14:15:18', morning_change_amount: '7000.00' },
      { id: 335, branch_code: 'SK', clickhouse_synced_at: '2026-12-13 13:42:54', morning_change_amount: '3700.00', misc_total: '126.00' }
    ],
    lines: [
      raw(336, 'CASH', 'cash', 35033, 28658.25), raw(336, 'CREDIT_CARD_SCB', 'credit_card', 0, 28047),
      raw(336, 'CREDIT_CARD_KTC', 'credit_card', 28097, 0), raw(336, 'QR_KPLUS', 'qr', 68866.9, 68866.9),
      raw(336, 'GRAB', 'delivery', 11333, 11333), raw(336, 'OTHER_UNKNOWN', 'other', 566, 0),
      raw(335, 'CASH', 'cash', 16565, 11759.5), raw(335, 'CREDIT_CARD_KBANK', 'credit_card', 2429, 2429),
      raw(335, 'QR_KPLUS', 'qr', 53162.8, 54602.8), raw(335, 'GRAB', 'delivery', 11438, 11438), raw(335, 'OTHER_UNKNOWN', 'other', 209, 0)
    ]
  },
  report: {
    rows: [
      { receipt_id: 336, branch_code: 'KK', date: '2026-12-13', status: 'SUBMITTED', cashier_variance_latest: -436.2, lines: [
        ovLine('CREDIT_CARD_KTC', 'บัตรเครดิต KTC', { money_status: 'VARIANCE', source: 'BANK_STATEMENT', cashier: 28097, before: 28097, variance: -3959.47 }),
        ovLine('QR_KPLUS', 'QR K PLUS', { money_status: 'WAITING_RECEIPT', source: 'BANK_SETTLEMENT', cashier: 68866.9, before: 68866.9 })
      ] },
      { receipt_id: 335, branch_code: 'SK', date: '2026-12-13', status: 'SUBMITTED', cashier_variance_latest: -208.3, lines: [
        ovLine('CREDIT_CARD_KBANK', 'บัตรเครดิต KBANK', { cashier: 2429, before: 2429 })
      ] },
      { receipt_id: 320, branch_code: 'KK', date: '2026-12-12', status: 'SUBMITTED', lines: [
        ovLine('CREDIT_CARD_SCB', 'บัตรเครดิต SCB', { money_status: 'RECEIVED', source: 'BANK_SETTLEMENT', cashier: 16988, before: 16988, variance: 0 }),
        ovLine('GRAB', 'GRAB food', { money_status: 'WAITING_RECEIPT', source: 'GRAB_REPORT', cashier: 15707, before: 15707 })
      ] },
      { receipt_id: 321, branch_code: 'SK', date: '2026-12-12', status: 'SUBMITTED', lines: [
        ovLine('GRAB', 'GRAB food', { money_status: 'WAITING_RECEIPT', source: 'GRAB_REPORT', cashier: 9000, before: 9100 })
      ] }
    ]
  }
});

test('the 10:30 note shows yesterday against the POS by group and money that arrived short', () => {
  const { data, report } = fixture();
  const result = buildCashierDailySummaries({ data, report, today: '2026-12-14' });
  assert.equal(result.sale_date, '2026-12-13');
  assert.equal(result.late_date, '2026-12-12');
  const kk = result.messages.find((m) => m.branch_code === 'KK');
  assert.equal(kk.text, [
    'สรุปยอดสาขาคันคลอง',
    '📅 13 ธ.ค.',
    // Receipt-screen number: the overview's -436.20 plus the 566.00 paid out of the drawer.
    '• รวมเทียบ POS เกิน 129.80',
    '  - เงินสด (นับจ่ายหน้าร้าน 566.00 แล้ว) ขาด 59.25',
    '  - บัตร เกิน 50.00',
    // KTC may pay the rest of the day in a second transfer later on.
    '• บัตรเครดิต KTC เงินเข้าแล้วบางส่วน ยังขาด 3,959.47 (รอดูอีกก้อน)',
    '📅 12 ธ.ค. (บัตร SCB/Grab ที่เงินเข้าช้า)',
    '• บัตรเครดิต SCB ✓',
    '• GRAB food ✓ ตรงรายงาน'
  ].join('\n'));
  assert.equal(kk.attention, true);
});

test('a QR shortfall against the POS and a Grab report mismatch are both pointed out', () => {
  const { data, report } = fixture();
  const sk = buildCashierDailySummaries({ data, report, today: '2026-12-14' }).messages.find((m) => m.branch_code === 'SK');
  assert.match(sk.text, /• รวมเทียบ POS ตรง\n/);
  assert.match(sk.text, /  - เงินสด \(นับจ่ายหน้าร้าน 209.00 และรายการอื่นๆ 126.00 แล้ว\) เกิน 1,440.50/);
  assert.doesNotMatch(sk.text, /ไม่ระบุช่องทาง/);
  assert.match(sk.text, /  - โอน\/QR ขาด 1,440.00/);
  assert.match(sk.text, /• GRAB food ต่างจากรายงาน ขาด 100.00/);
  // A monthly-only card is not reported daily.
  assert.doesNotMatch(sk.text, /KBANK/);
});

test('a day that matches everywhere says so in one line', () => {
  const data = { branches: [branches[0]], receipts: [{ id: 1, branch_code: 'KK', clickhouse_synced_at: 'x', morning_change_amount: '7000' }],
    lines: [raw(1, 'CASH', 'cash', 17000, 10000), raw(1, 'QR_KPLUS', 'qr', 5000, 5000)] };
  const report = { rows: [{ receipt_id: 1, branch_code: 'KK', date: '2026-12-13', status: 'SUBMITTED', cashier_variance_latest: 0, lines: [] }] };
  const [kk] = buildCashierDailySummaries({ data, report, today: '2026-12-14' }).messages;
  assert.equal(kk.text, 'สรุปยอดสาขาคันคลอง\n📅 13 ธ.ค.\n• แคชเชียร์ตรง POS ✓\nตรงครบ ✓');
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

/** One receipt: `channels` is { CODE: [pos, cashier] } as recorded on the receipt screen. */
const day = (id, code, date, { pos, misc = 0, depositReceived = 0, depositApplied = 0, channels }) => ({
  receipt: { id, branch_id: BRANCH[code].id, branch_code: code, branch_name: BRANCH[code].name, receipt_date: date, status: 'SUBMITTED',
    clickhouse_synced_at: `${date} 14:00:00`, gross_sales_expected: String(pos), morning_change_amount: String(FLOAT[code]), misc_total: String(misc),
    reservation_deposit_received_total: String(depositReceived), reservation_deposit_applied_total: String(depositApplied) },
  lines: Object.entries(channels).map(([channel, [posAmount, cashier]], i) => ({ id: id * 100 + i, receipt_id: id, payment_channel_id: CHANNEL_IDS[channel],
    channel_code: channel, channel_kind: KINDS[channel], channel_label: LABELS[channel], cashier_amount: String(cashier), expected_amount: String(posAmount),
    settlement_source: 'NONE', settlement_status: null }))
});

const summarize = async (days, today, { deposits = [], onlyBranches = ['KK', 'SK'] } = {}) => {
  const data = { branches: branches.filter((b) => onlyBranches.includes(b.code)), channels: [], accounts: [], transactions: [],
    receipts: days.map((d) => d.receipt), lines: days.flatMap((d) => d.lines) };
  let range = null;
  const load = async (_pool, q) => { range = q; return data; };
  const res = await run(createCashierDailySummaryHandler({ pool: {}, token: 'secret-1', load, loadDeposits: async () => deposits, today: () => today }),
    { headers: { authorization: 'Bearer secret-1' } });
  assert.equal(res.statusCode, 200);
  const byBranch = Object.fromEntries(res.body.data.messages.map((m) => [m.branch_code, m]));
  return { ...byBranch, range };
};

const KK_0913 = day(9, 'KK', '2026-12-09', { pos: 94239.8, channels: { CASH: [13905, 20572], CREDIT_CARD_SCB: [10290, 10290], QR_KPLUS: [60597.8, 60597.8], GRAB: [9447, 9447], OTHER_UNKNOWN: [0, 334] } });
const SK_0913 = day(19, 'SK', '2026-12-09', { pos: 46034.8, misc: 863.25, channels: { CASH: [8688.5, 11527], CREDIT_CARD_KBANK: [5702, 5702], QR_KPLUS: [23742.4, 23742.4], GRAB: [7902, 7902] } });

test('store payouts count toward the total and the cash line, as on the receipt screen (KK/SK 9 Dec)', async () => {
  const { KK, SK } = await summarize([KK_0913, SK_0913], '2026-12-10');
  assert.equal(KK.text, ['สรุปยอดสาขาคันคลอง', '📅 9 ธ.ค.', '• รวมเทียบ POS เกิน 1.00', '  - เงินสด (นับจ่ายหน้าร้าน 334.00 แล้ว) เกิน 1.00'].join('\n'));
  assert.equal(SK.text, ['สรุปยอดสาขาสันกำแพง', '📅 9 ธ.ค.', '• รวมเทียบ POS เกิน 1.85', '  - เงินสด (นับรายการอื่นๆ 863.25 แล้ว) เกิน 1.75'].join('\n'));
});

test('KK 13 Dec: total with the 566.00 payout and the card swap between SCB and KTC', async () => {
  const kk = day(13, 'KK', '2026-12-13', { pos: 136766.1, channels: { CASH: [28658.25, 35033], CREDIT_CARD_SCB: [28047, 0], CREDIT_CARD_KTC: [0, 28097], QR_KPLUS: [68866.9, 68866.9], GRAB: [11333, 11333], OTHER_UNKNOWN: [0, 566] } });
  const { KK } = await summarize([kk], '2026-12-14', { onlyBranches: ['KK'] });
  // Groups do not add up to the total on this day: POS per channel is 139.05 short of POS gross (known, out of scope).
  assert.equal(KK.text, ['สรุปยอดสาขาคันคลอง', '📅 13 ธ.ค.', '• รวมเทียบ POS เกิน 129.80', '  - เงินสด (นับจ่ายหน้าร้าน 566.00 แล้ว) ขาด 59.25', '  - บัตร เกิน 50.00'].join('\n'));
});

test('SK 11 and 13 Dec: payouts and misc items are netted into cash', async () => {
  const sk11 = day(211, 'SK', '2026-12-11', { pos: 71201.45, misc: 7361.5, channels: { CASH: [20576, 16698], CREDIT_CARD_KBANK: [18595.65, 18595.65], QR_KPLUS: [23070.8, 23070.8], GRAB: [8859, 8859], OTHER_UNKNOWN: [0, 293] } });
  const { SK } = await summarize([sk11], '2026-12-12', { onlyBranches: ['SK'] });
  assert.equal(SK.text, ['สรุปยอดสาขาสันกำแพง', '📅 11 ธ.ค.', '• รวมเทียบ POS ขาด 23.50', '  - เงินสด (นับจ่ายหน้าร้าน 293.00 และรายการอื่นๆ 7,361.50 แล้ว) เกิน 76.50'].join('\n'));

  const sk13 = day(213, 'SK', '2026-12-13', { pos: 80229.1, misc: 126, channels: { CASH: [11759.5, 16565], CREDIT_CARD_KBANK: [2429, 2429], QR_KPLUS: [54602.8, 53162.8], GRAB: [11438, 11438], OTHER_UNKNOWN: [0, 209] } });
  const { SK: sk } = await summarize([sk13], '2026-12-14', { onlyBranches: ['SK'] });
  // +0.70 overall is under 1 baht.
  assert.equal(sk.text, ['สรุปยอดสาขาสันกำแพง', '📅 13 ธ.ค.', '• รวมเทียบ POS ตรง', '  - เงินสด (นับจ่ายหน้าร้าน 209.00 และรายการอื่นๆ 126.00 แล้ว) เกิน 1,440.50', '  - โอน/QR ขาด 1,440.00'].join('\n'));
});

const KK_1211 = () => day(11, 'KK', '2026-12-11', { pos: 99539.4, depositReceived: 8405, channels: { CASH: [23484, 30447], CREDIT_CARD_SCB: [11126, 8679], CREDIT_CARD_KTC: [0, 2447], QR_KPLUS: [56504.4, 64909.4], GRAB: [8440, 8440] } });

test('KK 11 Dec: a table deposit received by QR is taken out of the QR group, not shown as QR over', async () => {
  const deposits = [{ id: 1, receipt_id: 11, amount: '8405.00', status: 'OPEN', channel_code: 'QR_KPLUS', channel_kind: 'qr' },
    { id: 2, receipt_id: 11, amount: '999.00', status: 'VOID', channel_code: 'CASH', channel_kind: 'cash' }];
  const { KK } = await summarize([KK_1211()], '2026-12-12', { deposits, onlyBranches: ['KK'] });
  assert.equal(KK.text, ['สรุปยอดสาขาคันคลอง', '📅 11 ธ.ค.', '• รวมเทียบ POS ขาด 22.00', '  - เงินสด ขาด 37.00'].join('\n'));
});

test('a deposit whose channel is not known, and a deposit used today, get their own reconciling lines', async () => {
  // Without per-deposit rows the QR over stays, with a line that explains it.
  const { KK } = await summarize([KK_1211()], '2026-12-12', { onlyBranches: ['KK'] });
  assert.equal(KK.text, ['สรุปยอดสาขาคันคลอง', '📅 11 ธ.ค.', '• รวมเทียบ POS ขาด 22.00', '  - เงินสด ขาด 37.00', '  - โอน/QR เกิน 8,405.00', '  - หักมัดจำโต๊ะที่รับวันนี้ 8,405.00'].join('\n'));

  // Used today: the guest paid 2,000 less than the POS bill; no channel is recorded for a use.
  const used = day(12, 'KK', '2026-12-12', { pos: 30000, depositApplied: 2000, channels: { CASH: [10000, 17000], QR_KPLUS: [20000, 18000] } });
  const { KK: kk } = await summarize([used], '2026-12-13', { onlyBranches: ['KK'] });
  assert.equal(kk.text, ['สรุปยอดสาขาคันคลอง', '📅 12 ธ.ค.', '• รวมเทียบ POS ตรง', '  - โอน/QR ขาด 2,000.00', '  - บวกมัดจำโต๊ะที่ใช้วันนี้ 2,000.00'].join('\n'));
});

test('a deposit received in cash is named on the cash line', async () => {
  const d = day(14, 'KK', '2026-12-14', { pos: 10000, depositReceived: 500, channels: { CASH: [10000, 17480], OTHER_UNKNOWN: [0, 20] } });
  const deposits = [{ id: 3, receipt_id: 14, amount: '500.00', status: 'APPLIED', channel_code: 'CASH', channel_kind: 'cash' }];
  const { KK } = await summarize([d], '2026-12-15', { deposits, onlyBranches: ['KK'] });
  assert.equal(KK.text, 'สรุปยอดสาขาคันคลอง\n📅 14 ธ.ค.\n• แคชเชียร์ตรง POS ✓\nตรงครบ ✓');
  const short = day(14, 'KK', '2026-12-14', { pos: 10000, depositReceived: 500, channels: { CASH: [10000, 17400], OTHER_UNKNOWN: [0, 20] } });
  const { KK: kk } = await summarize([short], '2026-12-15', { deposits, onlyBranches: ['KK'] });
  assert.match(kk.text, /  - เงินสด \(นับจ่ายหน้าร้าน 20.00 แล้ว, หักมัดจำโต๊ะที่รับวันนี้ 500.00 แล้ว\) ขาด 80.00/);
});

test('card money from 10 Dec that never arrived is listed on 15 Dec; QR and cash waiting are not', async () => {
  const kk10 = day(10, 'KK', '2026-12-10', { pos: 52773, channels: { CASH: [10000, 17000], CREDIT_CARD_SCB: [21773, 21773], QR_KPLUS: [21000, 21000] } });
  const kk14 = day(15, 'KK', '2026-12-14', { pos: 10000, channels: { CASH: [10000, 17000] } });
  const { KK, range } = await summarize([kk10, kk14], '2026-12-15', { onlyBranches: ['KK'] });
  assert.equal(range.from, '2026-12-01');
  assert.equal(range.to, '2026-12-14');
  assert.equal(KK.text, ['สรุปยอดสาขาคันคลอง', '📅 14 ธ.ค.', '• แคชเชียร์ตรง POS ✓', '⏳ เงินที่ยังไม่เข้าเกิน 3 วัน', '• 10 ธ.ค. บัตรเครดิต SCB 21,773.00'].join('\n'));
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
  assert.equal(kk.text, ['สรุปยอดสาขาคันคลอง', '📅 14 ธ.ค.', '• แคชเชียร์ตรง POS ✓', '⏳ เงินที่ยังไม่เข้าเกิน 3 วัน',
    '• 10 ธ.ค. GRAB food 1,000.00', '• 10 ธ.ค. บัตรเครดิต KTC 1,000.00'].join('\n'));
  assert.equal(kk.attention, true);
});

test('"ยังไม่มีหลักฐาน" two days later is not followed by "ตรงครบ ✓"', () => {
  const data = { branches: [branches[0]], receipts: [{ id: 1, branch_code: 'KK', clickhouse_synced_at: 'x', morning_change_amount: '7000' }],
    lines: [raw(1, 'CASH', 'cash', 7000, 0)] };
  const report = { rows: [
    { receipt_id: 1, branch_code: 'KK', date: '2026-12-13', status: 'SUBMITTED', cashier_variance_latest: 0, lines: [] },
    { receipt_id: 2, branch_code: 'KK', date: '2026-12-12', status: 'SUBMITTED', lines: [ovLine('CREDIT_CARD_SCB', 'บัตรเครดิต SCB', { cashier: 500, before: 500, waiting_days: 2 })] }
  ] };
  const [kk] = buildCashierDailySummaries({ data, report, today: '2026-12-14' }).messages;
  assert.equal(kk.text, ['สรุปยอดสาขาคันคลอง', '📅 13 ธ.ค.', '• แคชเชียร์ตรง POS ✓', '📅 12 ธ.ค. (บัตร SCB/Grab ที่เงินเข้าช้า)', '• บัตรเครดิต SCB ยังไม่มีหลักฐาน'].join('\n'));
  assert.equal(kk.attention, true);
});

test('KTC paid in two lumps: partial on the sale day, then only mentioned two days later if still off', () => {
  const data = { branches: [branches[0]], receipts: [{ id: 1, branch_code: 'KK', clickhouse_synced_at: 'x', morning_change_amount: '7000' }],
    lines: [raw(1, 'CASH', 'cash', 7000, 0)] };
  const ktc = (extra) => ovLine('CREDIT_CARD_KTC', 'บัตรเครดิต KTC', { source: 'BANK_STATEMENT', cashier: 28097, before: 28097, ...extra });
  const note = (saleKtc, lateKtc) => buildCashierDailySummaries({ data, today: '2026-12-15', report: { rows: [
    { receipt_id: 1, branch_code: 'KK', date: '2026-12-14', status: 'SUBMITTED', cashier_variance_latest: 0, lines: [saleKtc] },
    { receipt_id: 2, branch_code: 'KK', date: '2026-12-13', status: 'SUBMITTED', lines: [lateKtc] }
  ] } }).messages[0];

  // Second lump arrived: nothing about KTC on the late day.
  const fine = note(ktc({ money_status: 'VARIANCE', variance: -3959.47 }), ktc({ money_status: 'RECEIVED', variance: 0 }));
  assert.equal(fine.text, ['สรุปยอดสาขาคันคลอง', '📅 14 ธ.ค.', '• แคชเชียร์ตรง POS ✓', '• บัตรเครดิต KTC เงินเข้าแล้วบางส่วน ยังขาด 3,959.47 (รอดูอีกก้อน)'].join('\n'));

  // Still short two days later, and a surplus on the sale day keeps its plain wording.
  const still = note(ktc({ money_status: 'VARIANCE', variance: 120 }), ktc({ money_status: 'VARIANCE', variance: -3959.47 }));
  assert.equal(still.text, ['สรุปยอดสาขาคันคลอง', '📅 14 ธ.ค.', '• แคชเชียร์ตรง POS ✓', '• บัตรเครดิต KTC เงินเข้าเกิน 120.00',
    '📅 13 ธ.ค. (บัตร SCB/KTC/Grab ที่เงินเข้าช้า)', '• บัตรเครดิต KTC เงินเข้าขาด 3,959.47'].join('\n'));
  assert.equal(still.attention, true);
});
