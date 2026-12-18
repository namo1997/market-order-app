import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {loadConfig} from '../src/config.mjs';
import {createService} from '../src/service.mjs';
import {readMarketSummary} from '../src/readers.mjs';

const token = 'b'.repeat(48);
const config = loadConfig({
  MARKET_ORDER_BASE_URL: 'https://market.example',
  BUSINESS_MCP_CLIENTS_JSON: JSON.stringify([{name: 'owner', token_sha256: createHash('sha256').update(token).digest('hex'), branches: ['KK', 'SK'], min_date: '2026-01-01', max_date: '2026-12-31', allow_person_details: false, employee_ids: []}]),
  BUSINESS_BRANCH_MAP_JSON: JSON.stringify([{code: 'KK', market_order_id: 1, hrms_id: 'BR02', cashflow_code: 'KK', line_source_id: 'G_KK'}, {code: 'SK', market_order_id: 3, hrms_id: 'BR03', cashflow_code: 'SK', line_source_id: 'G_SK'}])
});
const client = config.clients[0];
const kk = config.branches.find(b => b.code === 'KK');
const reply = body => ({ok: true, status: 200, headers: {get: () => null}, text: async () => JSON.stringify(body)});

test('summary reader asks Market Order for view=summary and keeps the overview shape', async () => {
  const urls = [];
  const fetchImpl = async target => { urls.push(new URL(target)); return reply({success: true, data: {view: 'summary', start: '2026-12-01', end: '2026-12-17', branch_id: 1, summary: {bill_count: 10, total_revenue: 2500, menu_count: 4}}}); };
  const result = await readMarketSummary(config, kk, '2026-12-01', '2026-12-17', fetchImpl);
  assert.equal(urls.length, 1);
  assert.equal(urls[0].pathname, '/api/public/reports/sales');
  assert.equal(urls[0].searchParams.get('view'), 'summary');
  assert.equal(urls[0].searchParams.get('branch_id'), '1');
  assert.equal(urls[0].searchParams.get('start'), '2026-12-01');
  assert.equal(urls[0].searchParams.get('end'), '2026-12-17');
  assert.deepEqual(result.summary, {bill_count: 10, revenue_thb: 2500, menu_count: 4});
  assert.deepEqual(result.period, {kind: 'SALE_DATE', from: '2026-12-01', to: '2026-12-17'});
  assert.equal(result.detail, undefined);
});

test('summary reader still works against an older Market Order that returns the full report', async () => {
  const full = {success: true, data: {start: '2026-12-01', end: '2026-12-17', branch_id: 1, summary: {bill_count: 10, total_revenue: 2500, menu_count: 4}, items: [], daily: []}};
  const result = await readMarketSummary(config, kk, '2026-12-01', '2026-12-17', async () => reply(full));
  assert.deepEqual(result.summary, {bill_count: 10, revenue_thb: 2500, menu_count: 4});
});

test('summary reader rejects wrong branch, wrong period, missing summary and keeps null as unknown', async () => {
  const base = {success: true, data: {view: 'summary', start: '2026-12-01', end: '2026-12-17', branch_id: 1, summary: {bill_count: null, total_revenue: undefined, menu_count: 2}}};
  const read = body => readMarketSummary(config, kk, '2026-12-01', '2026-12-17', async () => reply(body));
  assert.deepEqual((await read(base)).summary, {bill_count: null, revenue_thb: null, menu_count: 2});
  await assert.rejects(read({...base, data: {...base.data, branch_id: 3}}), /branch mismatch/);
  await assert.rejects(read({...base, data: {...base.data, end: '2026-12-16'}}), /period mismatch/);
  await assert.rejects(read({success: true, data: {branch_id: 1}}), /Unexpected/);
  await assert.rejects(read({success: false}), /Unexpected/);
});

test('overview uses the summary reader, not the full sales report, and reads sources together', async () => {
  const calls = [];
  let inFlight = 0, maxInFlight = 0;
  const track = async (name, value) => { calls.push(name); inFlight++; maxInFlight = Math.max(maxInFlight, inFlight); await new Promise(r => setTimeout(r, 5)); inFlight--; return value; };
  const readers = {
    readMarket: async () => { throw new Error('full report must not be read by overview'); },
    readMarketSummary: (cfg, branch, from, to) => track(`market:${branch.code}`, {period: {kind: 'SALE_DATE', from, to}, basis: 'AS_REPORTED', summary: {bill_count: 5, revenue_thb: 500, menu_count: 3}, freshness: null, limitations: []}),
    callHrms: (cfg, branch) => track(`hrms:${branch.code}`, {year: 2026, generated_at: 'x', employee_status: [{status: 'ACTIVE', count: 4}], leave_requests_by_status: [], attendance_needs_review_last_7_days: 0}),
    readLineRounds: (cfg, branch) => track(`line:${branch.code}`, {data: [], pagination: {next_offset: null}}),
    readCashflow: () => track('cashflow', {source: 'GENERAL_CASHFLOW', day: '2026-10-05', rows: [], pagination: {complete: true, next_cursor: null}, coverage: {}, generated_at: 'x'})
  };
  const result = await createService(config, client, readers).overview({branches: ['KK', 'SK'], from: '2026-10-01', to: '2026-10-05'});
  assert.equal(result.status, 'OK');
  assert.equal(calls.filter(c => c === 'cashflow').length, 1, 'still one Cash Flow read');
  assert.ok(calls.includes('market:KK') && calls.includes('market:SK'));
  assert.equal(maxInFlight, 7, 'Cash Flow runs alongside the six branch reads');
  const market = result.sources.filter(s => s.source === 'MARKET_ORDER_CLICKHOUSE');
  assert.deepEqual(market.map(s => s.summary.revenue_thb), [500, 500]);
});
