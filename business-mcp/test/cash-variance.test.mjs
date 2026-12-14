import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {loadConfig} from '../src/config.mjs';
import {createService} from '../src/service.mjs';
import {dailyCashVariance, summarize} from '../src/cash-variance.mjs';

const line = (channel_code, group, values) => ({channel_code, group, pos_amount: '0.00', cashier_amount: '0.00', actual_amount: null, fee_amount: null, adjustment_amount: '0.00', settlement_status: 'READY_FOR_STATEMENT', bank_received_dates: [], ...values});
// Real shape of a Cash Flow receipt (KK 2 Nov 2026 style): cash verified, card and Grab with fees, QR, empty channels, store payout.
const confirmedRow = {
  receipt_id: 253, business_date: '2026-11-02', branch_code: 'KK', status: 'CHECKED_VARIANCE',
  pos_amount: '81692.00', morning_change_amount: '7000.00', misc_amount: '0.00', deposits_received: '0.00', deposits_applied: '0.00', post_close_adjustment_total: '0.00',
  cashier_variance: '0.50', actual_reconciled_variance: null,
  lines: [
    line('CASH', 'cash', {pos_amount: '10649.25', cashier_amount: '16928.00', actual_amount: '16928.00', fee_amount: '0.00'}),
    line('CREDIT_CARD_SCB', 'card', {pos_amount: '6877.00', cashier_amount: '6727.00', actual_amount: '6540.58', fee_amount: '186.42', bank_received_dates: ['2026-11-03']}),
    line('CREDIT_CARD_KTC', 'card', {actual_amount: '0.00', fee_amount: '0.00'}),
    line('QR_KPLUS', 'transfer', {pos_amount: '54823.60', cashier_amount: '54545.50', actual_amount: '54545.50', fee_amount: '0.00'}),
    line('PROMPTPAY', 'transfer', {}),
    line('GRAB', 'delivery', {pos_amount: '9492.00', cashier_amount: '9492.00', actual_amount: '6850.26', fee_amount: '2641.74'}),
    line('QR_KRUNGSRI', 'transfer', {}),
    line('OTHER_UNKNOWN', 'other', {cashier_amount: '1000.00'})
  ]
};

test('confirmed day compares money received with POS, counting empty channels as zero and store payouts as recorded', () => {
  const day = dailyCashVariance(confirmedRow, '2026-11-02');
  assert.equal(day.status, 'CONFIRMED_BY_MONEY');
  // 16928 + (6540.58+186.42) + 0 + 54545.50 + (6850.26+2641.74) + 1000 = 88692.50; POS 81692 + float 7000 = 88692
  assert.equal(day.accounted_total, '88692.50');
  assert.equal(day.expected_total, '88692.00');
  assert.equal(day.actual_vs_pos_variance, '0.50');
  assert.equal(day.exceeds_100_thb, false);
  assert.equal(day.pending_amount, '0.00');
  assert.equal(day.channels.find(c => c.channel_code === 'PROMPTPAY').basis, 'NO_ACTIVITY');
  assert.equal(day.channels.find(c => c.channel_code === 'OTHER_UNKNOWN').basis, 'STORE_PAYOUT_AS_RECORDED');
  assert.equal(day.channels.find(c => c.channel_code === 'GRAB').accounted_amount, '9492.00');
});

test('money-based variance follows actual money, not what the cashier wrote', () => {
  const row = structuredClone(confirmedRow);
  row.lines[0].actual_amount = '16728.00'; // cash counted 200 less than the cashier wrote
  const day = dailyCashVariance(row, '2026-11-02');
  assert.equal(day.cashier_variance, '0.50');
  assert.equal(day.actual_vs_pos_variance, '-199.50');
  assert.equal(day.exceeds_100_thb, true);
});

test('matches the Cash Flow formula when the source can compute it', () => {
  const row = structuredClone(confirmedRow);
  row.lines = row.lines.filter(l => !['PROMPTPAY', 'QR_KRUNGSRI', 'OTHER_UNKNOWN'].includes(l.channel_code));
  row.misc_amount = '-1000.00';
  row.actual_reconciled_variance = '-1999.50'; // (87692.50 - 1000) - 88692
  assert.equal(dailyCashVariance(row, '2026-11-02').actual_vs_pos_variance, row.actual_reconciled_variance);
});

test('missing money evidence stays unknown and lists what is pending', () => {
  const row = structuredClone(confirmedRow);
  row.lines[0].actual_amount = null; // cash not verified yet
  row.lines[5].actual_amount = null; row.lines[5].fee_amount = '2641.74'; // Grab not received
  const day = dailyCashVariance(row, '2026-11-02');
  assert.equal(day.status, 'WAITING_MONEY_EVIDENCE');
  assert.equal(day.actual_vs_pos_variance, null);
  assert.equal(day.exceeds_100_thb, null);
  assert.equal(day.pending_amount, '26420.00');
  assert.deepEqual(day.pending_channels.map(p => [p.channel_code, p.basis, p.amount]), [['CASH', 'CASH_NOT_VERIFIED', '16928.00'], ['GRAB', 'MONEY_NOT_RECEIVED_OR_NOT_MATCHED', '9492.00']]);
});

test('bank money with unknown fee is not guessed', () => {
  const row = structuredClone(confirmedRow);
  row.lines[1].fee_amount = null;
  const day = dailyCashVariance(row, '2026-11-02');
  assert.equal(day.actual_vs_pos_variance, null);
  assert.equal(day.pending_channels[0].basis, 'FEE_UNKNOWN');
});

test('missing receipt and unsynced POS are explicit', () => {
  assert.equal(dailyCashVariance(undefined, '2026-11-03').status, 'NO_RECEIPT');
  assert.equal(dailyCashVariance({receipt_id: null, status: 'MISSING'}, '2026-11-03').status, 'NO_RECEIPT');
  assert.equal(dailyCashVariance({...confirmedRow, pos_amount: null}, '2026-11-02').status, 'POS_NOT_SYNCED');
});

test('summary totals only money-confirmed days', () => {
  const s = summarize([
    {date: 'a', status: 'CONFIRMED_BY_MONEY', actual_vs_pos_variance: '174.90', exceeds_100_thb: true},
    {date: 'b', status: 'CONFIRMED_BY_MONEY', actual_vs_pos_variance: '-103.30', exceeds_100_thb: true},
    {date: 'c', status: 'CONFIRMED_BY_MONEY', actual_vs_pos_variance: '2.00', exceeds_100_thb: false},
    {date: 'd', status: 'WAITING_MONEY_EVIDENCE', actual_vs_pos_variance: null, pending_amount: '1000.50'},
    {date: 'e', status: 'NO_RECEIPT', actual_vs_pos_variance: null},
    {date: 'f', status: 'UNAVAILABLE', actual_vs_pos_variance: null, pending_amount: null}
  ]);
  assert.equal(s.days_confirmed_by_money, 3);
  assert.equal(s.confirmed_over_total, '176.90');
  assert.equal(s.confirmed_short_total, '-103.30');
  assert.equal(s.confirmed_net_variance, '73.60');
  assert.deepEqual(s.confirmed_days_over_100.map(d => d.date), ['a', 'b']);
  assert.equal(s.pending_amount_total, '1000.50');
  assert.equal(s.days_waiting_money_evidence, 1);
  assert.equal(s.days_without_receipt, 1);
  assert.equal(s.days_unavailable, 1);
});

const token = 'b'.repeat(48);
const config = loadConfig({
  BUSINESS_MCP_CLIENTS_JSON: JSON.stringify([{name: 'owner', token_sha256: createHash('sha256').update(token).digest('hex'), branches: ['KK', 'SK'], min_date: '2026-01-01', max_date: '2026-12-31'}, {name: 'kk', token_sha256: createHash('sha256').update('c'.repeat(48)).digest('hex'), branches: ['KK'], min_date: '2026-01-01', max_date: '2026-12-31'}]),
  BUSINESS_BRANCH_MAP_JSON: JSON.stringify([{code: 'KK', market_order_id: 1, hrms_id: 'BR02', cashflow_code: 'KK', line_source_id: 'G_KK'}, {code: 'SK', market_order_id: 3, hrms_id: 'BR03', cashflow_code: 'SK', line_source_id: 'G_SK'}])
});

test('one read per day serves every branch, one at a time, retrying when Cash Flow is busy', async () => {
  const calls = [];
  let active = 0, busy = 1;
  const readers = {readCashflow: async (_config, day, cursor) => {
    calls.push([day, cursor]);
    active++; assert.equal(active, 1); await new Promise(r => setTimeout(r, 1)); active--;
    if (day === '2026-11-02' && busy-- > 0) throw new Error('Upstream HTTP 429');
    const kk = {...structuredClone(confirmedRow), business_date: day};
    const sk = {...structuredClone(confirmedRow), receipt_id: 999, branch_code: 'SK', business_date: day};
    sk.lines[0].actual_amount = null;
    return {source: 'GENERAL_CASHFLOW', day, rows: [kk, sk], pagination: {complete: false, next_cursor: '50'}};
  }};
  const service = createService(config, config.clients[0], readers);
  const slept = [];
  const result = await service.cashVariance({from: '2026-11-01', to: '2026-11-03'});
  assert.deepEqual(calls.map(c => c[1]), ['0', '0', '0', '0']);
  assert.deepEqual(calls.map(c => c[0]), ['2026-11-01', '2026-11-02', '2026-11-02', '2026-11-03']);
  assert.equal(result.basis, 'ACTUAL_MONEY_VS_POS');
  assert.equal(result.status, 'PARTIAL');
  const [kk, sk] = result.branches;
  assert.equal(kk.status, 'OK');
  assert.equal(kk.summary.days_confirmed_by_money, 3);
  assert.equal(kk.summary.confirmed_net_variance, '1.50');
  assert.equal(kk.days[0].channels, undefined); // compact for confirmed small days
  assert.equal(sk.status, 'PARTIAL');
  assert.equal(sk.summary.days_waiting_money_evidence, 3);
  assert.equal(sk.days[0].channels, undefined);
  assert.equal(sk.days[0].pending_channels[0].channel_code, 'CASH');
  const full = await createService(config, config.clients[0], {readCashflow: async (_c, day) => ({source: 'GENERAL_CASHFLOW', day, rows: [{...structuredClone(confirmedRow), business_date: day}], pagination: {complete: true, next_cursor: null}})}).cashVariance({branches: ['KK'], from: '2026-11-01', to: '2026-11-01', include_channels: true});
  assert.equal(full.branches[0].days[0].channels.length, 8);
  void slept;
});

test('a day that cannot be read is marked unavailable, never zero', async () => {
  const readers = {readCashflow: async () => { throw new Error('Upstream HTTP 500 https://secret.example/x'); }};
  const service = createService(config, config.clients[0], readers);
  const result = await service.cashVariance({branches: ['KK'], from: '2026-11-01', to: '2026-11-01'});
  assert.equal(result.branches[0].days[0].status, 'UNAVAILABLE');
  assert.equal(result.branches[0].days[0].actual_vs_pos_variance, null);
  assert.equal(JSON.stringify(result).includes('secret.example'), false);
  assert.equal(result.branches[0].summary.days_unavailable, 1);
});

test('branch and date scope are enforced', async () => {
  const readers = {readCashflow: async () => { throw new Error('should not read'); }};
  const kkOnly = createService(config, config.clients[1], readers);
  await assert.rejects(kkOnly.cashVariance({branches: ['SK'], from: '2026-11-01', to: '2026-11-01'}), /outside/);
  await assert.rejects(kkOnly.cashVariance({branches: ['KK'], from: '2025-11-01', to: '2025-11-01'}), /Date outside/);
  await assert.rejects(kkOnly.cashVariance({branches: ['KK'], from: '2026-10-01', to: '2026-11-30'}), /0-31 days/);
});
