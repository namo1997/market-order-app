import assert from 'node:assert/strict';
import { test } from 'node:test';
import { actionsFor, createAgentCashVarianceHandler, parseAgentVarianceQuery } from '../src/agentCashVariance.js';
import { addDays } from '../src/domain/cashierDailySummary.js';

// Same receipt shapes as cashierDailySummary.test.js (real KK days, read-only copies).
const branches = [{ id: 1, code: 'KK', name: 'สาขาคันคลอง', is_active: 1 }, { id: 2, code: 'SK', name: 'สาขาสันกำแพง', is_active: 1 }];
const KINDS = { CASH: 'cash', CREDIT_CARD_SCB: 'credit_card', CREDIT_CARD_KTC: 'credit_card', QR_KPLUS: 'qr', GRAB: 'delivery', OTHER_UNKNOWN: 'other' };
const LABELS = { CASH: 'เงินสด', CREDIT_CARD_SCB: 'บัตรเครดิต SCB', CREDIT_CARD_KTC: 'บัตรเครดิต KTC', QR_KPLUS: 'QR K PLUS', GRAB: 'GRAB food', OTHER_UNKNOWN: 'จ่ายหน้าร้าน' };
const CHANNEL_IDS = Object.fromEntries(Object.keys(KINDS).map((code, i) => [code, i + 1]));
const FLOAT = { KK: 7000, SK: 3700 };
const BRANCH = { KK: branches[0], SK: branches[1] };

const day = (id, code, date, { pos, misc = 0, status = 'SUBMITTED', synced = true, channels }) => {
  const lines = [];
  const transactions = [];
  Object.entries(channels).forEach(([channel, [posAmount, cashier, source = 'NONE', evidence = {}]], i) => {
    const lineId = id * 100 + i;
    const line = { id: lineId, receipt_id: id, payment_channel_id: CHANNEL_IDS[channel], channel_code: channel, channel_kind: KINDS[channel],
      channel_label: LABELS[channel], cashier_amount: String(cashier), expected_amount: String(posAmount), settlement_source: source, settlement_status: null };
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
      reservation_deposit_received_total: '0', reservation_deposit_applied_total: '0' },
    lines, transactions
  };
};

// KK 14 Dec: cashier +20.50; the K SHOP report for QR is 8.00 more than typed → real money +28.50.
const KK_1214 = () => day(14, 'KK', '2026-12-14', { pos: 88900.7, channels: {
  CASH: [12139.5, 19145], CREDIT_CARD_SCB: [13651, 0],
  CREDIT_CARD_KTC: [0, 12875, 'BANK_SETTLEMENT', { gross: 12875, fee: 206, received: 12669 }],
  QR_KPLUS: [51998.2, 51990.2, 'BANK_SETTLEMENT', { gross: 51998.2 }],
  GRAB: [11911, 11911, 'GRAB_REPORT', { gross: 11911, fee: 3573.3 }] } });
// SK: drawer counted 300 short of what was typed.
const SK_1215 = () => day(25, 'SK', '2026-12-15', { pos: 20000, channels: { CASH: [20000, 23700, 'NONE', { counted: 23400 }] } });
const SK_MATCH = () => day(26, 'SK', '2026-12-16', { pos: 10000, channels: { CASH: [10000, 13700] } });
const KK_CLOSED = () => day(27, 'KK', '2026-12-16', { pos: 10000, status: 'CLOSED', channels: { CASH: [10000, 16000] } });
const KK_DRAFT = () => day(28, 'KK', '2026-12-17', { pos: 10000, status: 'DRAFT', channels: { CASH: [10000, 0] } });

const run = async (days, query = {}, { history, user = { role: 'auditor' }, today = '2026-12-18' } = {}) => {
  const data = { branches, channels: [], accounts: [], transactions: days.flatMap((d) => d.transactions),
    receipts: days.map((d) => d.receipt), lines: days.flatMap((d) => d.lines), attachments: [{ id: 501, receipt_id: 25, original_name: 'drawer.jpg', attachment_type: 'other', mime_type: 'image/jpeg' }],
    issues: [{ id: 61, receipt_id: 25, category: 'CASH_COUNT', amount: '-200', note: 'ทอนผิด', status: 'OPEN', created_by_name: 'แคชเชียร์' }], audit: [] };
  const seen = {};
  const handler = createAgentCashVarianceHandler({
    pool: {}, today: () => today,
    load: async (_pool, q) => { seen.q = q; return data; },
    loadDeposits: async () => [],
    loadHistory: async (_pool, ids) => { seen.historyIds = ids; return history || { audit: [], decisions: [] }; }
  });
  const res = { statusCode: 200, body: null, headers: {}, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; }, set(k, v) { this.headers[k] = v; } };
  let error = null;
  await handler({ query, user }, res, (e) => { error = e; });
  if (error) return { error, seen };
  return { res, seen, body: res.body.data };
};

test('query: 14 days ending today by default, at most 62, branch codes and receipt id validated', () => {
  assert.deepEqual(parseAgentVarianceQuery({}, '2026-12-18'), { from: '2026-12-05', to: '2026-12-18', branches: [], receiptId: null, includeMatched: false, includeClosed: false, includeHistory: true });
  assert.equal(parseAgentVarianceQuery({ days: '62' }, '2026-12-18').from, '2026-10-18');
  assert.deepEqual(parseAgentVarianceQuery({ branch: 'kk, sk', include_closed: '1', include_history: '0' }, '2026-12-18').branches, ['KK', 'SK']);
  for (const bad of [{ days: '63' }, { days: '0' }, { from: '2026-12-10', to: '2026-12-01' }, { from: '2026-02-30' }, { from: '2026-01-01', to: '2026-12-01' }, { branch: 'K K;' }, { receipt_id: 'x' }]) {
    assert.throws(() => parseAgentVarianceQuery(bad, '2026-12-18'), (e) => e.statusCode === 400, JSON.stringify(bad));
  }
});

test('KK 14 Dec: real money +28.50 decides, the cashier figure +20.50 is shown beside it, amounts add up', async () => {
  const { body, seen } = await run([KK_1214()]);
  assert.equal(seen.q.from, '2026-12-05');
  assert.equal(seen.q.to, '2026-12-18');
  assert.equal(body.days.length, 1);
  const kk = body.days[0];
  assert.deepEqual([kk.receipt_id, kk.date, kk.branch_code, kk.status], [14, '2026-12-14', 'KK', 'SUBMITTED']);
  assert.deepEqual([kk.variance.real, kk.variance.cashier, kk.variance.decisive, kk.variance.direction], [28.5, 20.5, 28.5, 'OVER']);
  assert.equal(kk.over_threshold, false);
  assert.equal(kk.amounts.pos_total, 88900.7);
  assert.equal(kk.amounts.should_have, 95900.7);
  assert.equal(kk.amounts.cashier_counted, 95921.2);
  assert.equal(kk.amounts.real_money, 95929.2);
  const qr = kk.lines.find((l) => l.channel_code === 'QR_KPLUS');
  assert.deepEqual([qr.pos_amount, qr.cashier_amount, qr.real_amount, qr.real_basis], [51998.2, 51990.2, 51998.2, 'report']);
  // Hints add up to the real total.
  assert.equal(Math.round(kk.variance.by_group.reduce((s, g) => s + g.difference, 0) * 100), 2850);
  assert.deepEqual(Object.keys(kk.actions), ['report_issue', 'update_cashier_amounts', 'update_statement_amounts', 'check', 'request_correction']);
  assert.equal(kk.actions.check.path, '/api/daily-receipts/14/check');
  assert.deepEqual(body.not_comparable.filter((n) => n.branch_code === 'KK' && n.date === '2026-12-14'), []);
});

test('a drawer 300 short is highlighted (> 100), with the issue, the photo and what is still unexplained', async () => {
  const { body } = await run([SK_1215()], { branch: 'SK' });
  const sk = body.days[0];
  assert.deepEqual([sk.variance.real, sk.variance.cashier, sk.variance.direction, sk.over_threshold], [-300, 0, 'SHORT', true]);
  assert.deepEqual([sk.variance.explained_by_issues, sk.variance.unexplained], [-200, -100]);
  assert.equal(sk.issues[0].note, 'ทอนผิด');
  assert.deepEqual(sk.attachments, [{ id: 501, name: 'drawer.jpg', type: 'other', mime_type: 'image/jpeg', url: '/api/attachments/501/file' }]);
  assert.equal(sk.lines[0].verified_amount, 23400);
  assert.deepEqual(body.summary, { days: 1, over_threshold: 1, short_total: -300, over_total: 0, not_comparable: body.not_comparable.length });
});

test('closed and matching days are left out unless asked; drafts and days without a receipt are listed as not comparable', async () => {
  const days = [KK_1214(), SK_MATCH(), KK_CLOSED(), KK_DRAFT()];
  const { body } = await run(days);
  assert.deepEqual(body.days.map((d) => d.receipt_id), [14]);
  assert.ok(body.not_comparable.some((n) => n.receipt_id === 28 && n.reason === 'ยังไม่ส่งยอด'));
  assert.ok(body.not_comparable.some((n) => n.branch_code === 'SK' && n.date === '2026-12-18' && n.reason === 'ไม่มีเอกสาร'));
  const all = (await run(days, { include_matched: '1', include_closed: '1' })).body;
  assert.deepEqual(all.days.map((d) => d.receipt_id).sort(), [14, 26, 27]);
  assert.deepEqual(all.days.find((d) => d.receipt_id === 27).actions, {});
  assert.equal(all.days.find((d) => d.receipt_id === 26).variance.direction, 'MATCH');
  // One receipt by id, whatever its state.
  const one = (await run(days, { receipt_id: '27' })).body;
  assert.deepEqual(one.days.map((d) => d.receipt_id), [27]);
});

test('branch filter, and an unknown branch is an error', async () => {
  const { body } = await run([KK_1214(), SK_1215()], { branch: 'KK' });
  assert.deepEqual(body.days.map((d) => d.branch_code), ['KK']);
  const bad = await run([KK_1214()], { branch: 'ZZ' });
  assert.equal(bad.error.statusCode, 400);
});

test('history: audit entries and decisions with their reasons, marked when the agent did them', async () => {
  const history = {
    audit: [
      { id: 1, receipt_id: 25, action: 'auditor_update_statement_amounts', actor_role: 'agent', actor_username: 'agent_claude', actor_name: 'Claude (AI agent)',
        before_payload: '{"lines":[{"id":2500,"statement_amount":null}]}', after_payload: { lines: [{ id: 2500, statement_amount: '23400.00' }] }, note: null, created_at: '2026-12-18 10:00:00' },
      { id: 2, receipt_id: 14, action: 'submit', actor_role: 'cashier', actor_name: 'แคชเชียร์', before_payload: null, after_payload: null, note: null, created_at: '2026-12-15 01:00:00' }
    ],
    decisions: [
      { id: 'd1', entity_id: '25', route: '/api/daily-receipts/25/statement-amounts', method: 'PUT', action_key: 'receipt.statement_amounts.update',
        actor_role: 'agent', actor_name: 'Claude (AI agent)', reason_code: 'agent', reason_text: 'นับเงินในลิ้นชักจากรูป', status: 'completed', committed_at: '2026-12-18 10:00:00' },
      { id: 'd2', entity_id: null, route: '/api/daily-receipts/14/check', method: 'PUT', action_key: 'receipt.check',
        actor_role: 'auditor', actor_name: 'ผู้ตรวจ', reason_code: 'human_observed_action', reason_text: null, status: 'failed', committed_at: '2026-12-16 10:00:00' }
    ]
  };
  const { body, seen } = await run([KK_1214(), SK_1215()], {}, { history });
  assert.deepEqual(seen.historyIds.sort(), [14, 25]);
  const sk = body.days.find((d) => d.receipt_id === 25);
  assert.deepEqual(sk.history[0], { at: '2026-12-18 10:00:00', action: 'auditor_update_statement_amounts', actor: 'Claude (AI agent)', actor_role: 'agent', by_agent: true,
    note: null, before: { lines: [{ id: 2500, statement_amount: null }] }, after: { lines: [{ id: 2500, statement_amount: '23400.00' }] } });
  assert.deepEqual([sk.decisions.length, sk.decisions[0].reason_text, sk.decisions[0].by_agent], [1, 'นับเงินในลิ้นชักจากรูป', true]);
  const kk = body.days.find((d) => d.receipt_id === 14);
  assert.deepEqual([kk.history.length, kk.decisions.length, kk.decisions[0].by_agent], [1, 1, false]);
  const without = await run([KK_1214()], { include_history: '0' });
  assert.equal(without.seen.historyIds, undefined);
  assert.equal(without.body.days[0].history, undefined);
});

test('actions follow the receipt status, like the routes themselves', () => {
  assert.deepEqual(Object.keys(actionsFor('CHECKED_VARIANCE', 3)), ['report_issue', 'update_cashier_amounts', 'update_statement_amounts', 'check', 'request_correction', 'close']);
  assert.deepEqual(Object.keys(actionsFor('NEEDS_CORRECTION', 3)), ['report_issue', 'update_cashier_amounts', 'update_statement_amounts']);
  assert.deepEqual(actionsFor('CLOSED', 3), {});
  assert.deepEqual(actionsFor('DRAFT', 3), {});
});

test('the agent sees its own level in the answer; no-store', async () => {
  const { res, body } = await run([KK_1214()], {}, { user: { role: 'agent', agent: true, username: 'agent_claude', agent_scope: 'review' } });
  assert.equal(res.headers['Cache-Control'], 'no-store');
  assert.deepEqual(body.viewer, { agent: true, username: 'agent_claude', scope: 'review' });
});
