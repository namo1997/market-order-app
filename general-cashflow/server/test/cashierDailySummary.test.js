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
      { id: 335, branch_code: 'SK', clickhouse_synced_at: '2026-12-13 13:42:54', morning_change_amount: '3700.00' }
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
    '• รวมเทียบ POS ขาด 436.20',
    '  - เงินสด ขาด 625.25',
    '  - บัตร เกิน 50.00',
    '  - อื่นๆ (ไม่ระบุช่องทาง) เกิน 566.00',
    '• บัตรเครดิต KTC เงินเข้าขาด 3,959.47',
    '📅 12 ธ.ค. (บัตร SCB/Grab ที่เงินเข้าช้า)',
    '• บัตรเครดิต SCB ✓',
    '• GRAB food ✓ ตรงรายงาน'
  ].join('\n'));
  assert.equal(kk.attention, true);
});

test('a QR shortfall against the POS and a Grab report mismatch are both pointed out', () => {
  const { data, report } = fixture();
  const sk = buildCashierDailySummaries({ data, report, today: '2026-12-14' }).messages.find((m) => m.branch_code === 'SK');
  assert.match(sk.text, /  - เงินสด เกิน 1,105.50/);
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
