import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import jwt from 'jsonwebtoken';
import {
  agentReason, agentRoute, createAgentAuthenticator, createAgentUserLoader, createAgentWriteGuard,
  hashAgentToken, isAgentRequest, matchesAgentToken
} from '../src/agentAccess.js';
import { AGENT_ROUTES, agentPermissions, parseAgentConfig } from '../src/domain/agentPolicy.js';
import { assertPermission } from '../src/domain/permissions.js';
import { authenticate } from '../src/auth.js';
import { config } from '../src/config.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const TOKEN = `cfagent_${'a1'.repeat(24)}`;
const HASH = hashAgentToken(TOKEN);
const settings = (extra = {}) => ({ ...parseAgentConfig({ CASHFLOW_AGENT_TOKEN_SHA256: HASH, CASHFLOW_AGENT_SCOPE: 'review' }), ...extra });

const call = async (mw, req) => {
  const res = { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(data) { this.body = data; return this; } };
  let nextCalled = false;
  let error = null;
  await mw(req, res, (e) => { if (e) error = e; else nextCalled = true; });
  if (error) throw error;
  return { res, nextCalled, req };
};
const agentReq = (method, url, extra = {}) => ({ method, originalUrl: url, url, headers: { authorization: `Bearer ${TOKEN}`, ...extra.headers }, ...extra });
const agentUser = { id: 77, username: 'agent_claude', full_name: 'Claude (AI agent)', role: 'auditor', is_active: 1 };

test('agent settings: off without a hash, off (not widened) on any bad value, safe defaults', () => {
  assert.equal(parseAgentConfig({}).enabled, false);
  const ok = parseAgentConfig({ CASHFLOW_AGENT_TOKEN_SHA256: HASH.toUpperCase() });
  assert.deepEqual([ok.enabled, ok.scope, ok.maxAgeDays, ok.branches, ok.username], [true, 'read', 45, [], 'agent_claude']);
  for (const env of [
    { CASHFLOW_AGENT_TOKEN_SHA256: 'abc' },
    { CASHFLOW_AGENT_TOKEN_SHA256: HASH, CASHFLOW_AGENT_SCOPE: 'admin' },
    { CASHFLOW_AGENT_TOKEN_SHA256: HASH, CASHFLOW_AGENT_MAX_AGE_DAYS: '-1' }
  ]) {
    const bad = parseAgentConfig(env);
    assert.equal(bad.enabled, false, JSON.stringify(env));
    assert.ok(bad.problems.length);
    assert.equal(bad.scope === 'admin', false);
  }
  const limited = parseAgentConfig({ CASHFLOW_AGENT_TOKEN_SHA256: `${HASH}, ${'b'.repeat(64)}`, CASHFLOW_AGENT_SCOPE: 'CLOSE', CASHFLOW_AGENT_BRANCHES: 'kk, sk', CASHFLOW_AGENT_MAX_AGE_DAYS: '0' });
  assert.deepEqual([limited.enabled, limited.hashes.length, limited.scope, limited.branches, limited.maxAgeDays], [true, 2, 'close', ['KK', 'SK'], 0]);
});

test('agent key: only the full cfagent_ key whose SHA-256 is configured matches', () => {
  assert.equal(matchesAgentToken(TOKEN, [HASH]), true);
  assert.equal(matchesAgentToken(`${TOKEN}x`, [HASH]), false);
  assert.equal(matchesAgentToken(TOKEN, ['c'.repeat(64)]), false);
  assert.equal(matchesAgentToken('cfagent_short', [hashAgentToken('cfagent_short')]), false);
  assert.equal(matchesAgentToken(TOKEN.replace('cfagent_', 'xx'), [hashAgentToken(TOKEN.replace('cfagent_', 'xx'))]), false);
  assert.equal(isAgentRequest({ headers: { authorization: `Bearer ${TOKEN}` } }), true);
  assert.equal(isAgentRequest({ headers: { authorization: 'Bearer eyJhbGciOi' } }), false);
});

test('levels are cumulative and map onto the routes\' existing permissions', () => {
  assert.deepEqual([...agentPermissions('read')], ['receipt:read']);
  assert.deepEqual([...agentPermissions('report')], ['receipt:read', 'attachment:create']);
  assert.deepEqual([...agentPermissions('review')].sort(), ['attachment:create', 'receipt:check', 'receipt:correction', 'receipt:read']);
  assert.ok(agentPermissions('close').has('receipt:close'));
  assert.equal(agentPermissions('nonsense').size, 0);
  const agent = (scope) => ({ role: 'agent', agent: true, agent_scope: scope });
  assert.doesNotThrow(() => assertPermission(agent('review'), 'receipt:check'));
  assert.throws(() => assertPermission(agent('report'), 'receipt:check'), /Access denied/);
  assert.throws(() => assertPermission(agent('review'), 'receipt:close'), /Access denied/);
  assert.throws(() => assertPermission(agent('close'), 'settings:manage'), /Access denied/);
  assert.throws(() => assertPermission({ role: 'agent', agent_scope: 'close' }, 'receipt:read'), /Access denied/);
  // People keep exactly their old permissions.
  assert.doesNotThrow(() => assertPermission({ role: 'auditor' }, 'receipt:check'));
  assert.throws(() => assertPermission({ role: 'auditor' }, 'receipt:close'), /Access denied/);
});

test('route allow-list: only the variance read, receipt/attachment reads and the six existing receipt writes', () => {
  const allowed = [
    ['GET', '/api/agent/cash-variance', 'read'], ['GET', '/api/daily-receipts/12', 'read'], ['GET', '/api/attachments/5/file', 'read'],
    ['POST', '/api/daily-receipts/12/issues', 'report'],
    ['PUT', '/api/daily-receipts/12/cashier-amounts', 'review'], ['PUT', '/api/daily-receipts/12/statement-amounts', 'review'],
    ['PUT', '/api/daily-receipts/12/check', 'review'], ['PUT', '/api/daily-receipts/12/request-correction', 'review'],
    ['PUT', '/api/daily-receipts/12/close', 'close']
  ];
  for (const [method, url, scope] of allowed) assert.equal(agentRoute(method, url)?.scope, scope, `${method} ${url}`);
  for (const [method, url] of [
    ['GET', '/api/reports/receipts-overview'], ['PUT', '/api/daily-receipts/12/submit'], ['PUT', '/api/receipt-issues/3/status'],
    ['POST', '/api/daily-receipts/12/post-close-adjustments'], ['PUT', '/api/settings/cashiers/x'], ['DELETE', '/api/daily-receipts/12/misc-items/1'],
    ['GET', '/api/pnl/report'], ['POST', '/api/decision-contexts'], ['PUT', '/api/reconciliations/9/manual-check'], ['PUT', '/api/daily-receipts/12/check/extra']
  ]) assert.equal(agentRoute(method, url), null, `${method} ${url}`);
  assert.equal(AGENT_ROUTES.length, 7);
});

test('agent sign-in: key, route, level and an active agent row are all required', async () => {
  const load = async () => agentUser;
  const auth = (s = settings()) => createAgentAuthenticator({ settings: s, loadAgentUser: load });
  assert.equal((await call(auth(parseAgentConfig({})), agentReq('GET', '/api/agent/cash-variance'))).res.statusCode, 401);
  assert.equal((await call(auth(), { ...agentReq('GET', '/api/agent/cash-variance'), headers: { authorization: `Bearer cfagent_${'z'.repeat(40)}` } })).res.statusCode, 401);
  const notAllowed = await call(auth(), agentReq('PUT', '/api/daily-receipts/3/submit'));
  assert.deepEqual([notAllowed.res.statusCode, notAllowed.res.body.details.code, notAllowed.nextCalled], [403, 'agent_route_not_allowed', false]);
  const tooLow = await call(auth(), agentReq('PUT', '/api/daily-receipts/3/close'));
  assert.deepEqual([tooLow.res.statusCode, tooLow.res.body.details.code], [403, 'agent_scope_too_low']);
  const inactive = await call(createAgentAuthenticator({ settings: settings(), loadAgentUser: async () => null }), agentReq('GET', '/api/agent/cash-variance'));
  assert.equal(inactive.res.statusCode, 403);
  const ok = await call(auth(), agentReq('PUT', '/api/daily-receipts/3/check?x=1'));
  assert.equal(ok.nextCalled, true);
  assert.deepEqual(ok.req.user, { id: 77, username: 'agent_claude', full_name: 'Claude (AI agent)', role: 'agent', agent: true, agent_scope: 'review' });
});

test('agent row: created once as an unusable auditor login, never takes over or revives another row', async () => {
  const queries = [];
  let row = null;
  const pool = { query: async (sql, params) => {
    queries.push(sql.trim().split(/\s+/)[0]);
    if (sql.startsWith('SELECT')) return [[row].filter(Boolean)];
    row = { id: 9, username: params[0], full_name: params[2], role: 'auditor', is_active: 1 };
    return [{}];
  } };
  let clock = 0;
  const s = settings();
  const loader = createAgentUserLoader({ getPool: () => pool, settings: s, now: () => clock });
  assert.equal((await loader()).id, 9);
  assert.deepEqual(queries, ['SELECT', 'INSERT', 'SELECT']);
  await loader();
  assert.equal(queries.length, 3, 'cached');
  for (const other of [{ ...row, is_active: 0 }, { ...row, role: 'admin' }, { ...row, full_name: 'Someone else' }]) {
    clock += 120000;
    row = other;
    assert.equal(await loader(), null);
  }
});

const guardPool = (receipt) => ({ query: async () => [[receipt].filter(Boolean)] });
const guardReq = (url, reason, method = 'PUT') => ({
  method, originalUrl: url, body: { lines: [] }, headers: reason === undefined ? {} : { 'x-agent-reason': encodeURIComponent(reason) },
  user: { id: 77, username: 'agent_claude', role: 'agent', agent: true, agent_scope: 'review' }
});

test('agent writes: a reason is required and recorded as an agent decision on that receipt', async () => {
  const created = [];
  const recorded = [];
  const guard = createAgentWriteGuard({
    getPool: () => guardPool({ id: 12, receipt_date: '2026-12-16', status: 'SUBMITTED', branch_code: 'KK' }),
    settings: settings(), today: () => '2026-12-18',
    createDecision: async (input) => { created.push(input); return { id: 'dec-1' }; },
    recordDecision: (actionKey) => (req, _res, next) => { recorded.push({ actionKey, headers: { ...req.headers } }); next(); }
  });
  for (const reason of [undefined, '', 'abc', 'x'.repeat(1001)]) {
    const r = await call(guard('receipt.check'), guardReq('/api/daily-receipts/12/check', reason));
    assert.deepEqual([r.res.statusCode, r.res.body.details.code, r.nextCalled], [422, 'agent_reason_required', false]);
  }
  assert.equal(created.length, 0);
  const ok = await call(guard('receipt.check'), guardReq('/api/daily-receipts/12/check', 'ยอด QR ตรงกับรายงาน K SHOP'));
  assert.equal(ok.nextCalled, true);
  assert.equal(created[0].entityId, 12);
  assert.equal(created[0].entityType, 'daily_receipt');
  assert.equal(created[0].user.role, 'agent');
  assert.deepEqual(created[0].contextSnapshot, { source: 'agent', agent_username: 'agent_claude', agent_scope: 'review', receipt_date: '2026-12-16', branch_code: 'KK', status_before: 'SUBMITTED' });
  assert.equal(recorded[0].actionKey, 'receipt.check');
  assert.equal(recorded[0].headers['x-decision-id'], 'dec-1');
  assert.equal(recorded[0].headers['x-decision-reason-code'], 'agent');
  assert.equal(decodeURIComponent(recorded[0].headers['x-decision-reason-text']), 'ยอด QR ตรงกับรายงาน K SHOP');
  assert.equal(agentReason({ headers: { 'x-agent-reason': '%E0%B8%' } }), '%E0%B8%');
});

test('agent writes: branch and age limits, and a missing receipt', async () => {
  const run = (receipt, extra, url = '/api/daily-receipts/12/check') => call(createAgentWriteGuard({
    getPool: () => guardPool(receipt), settings: settings(extra), today: () => '2026-12-18',
    createDecision: async () => ({ id: 'd' }), recordDecision: () => (_req, _res, next) => next()
  })('receipt.check'), guardReq(url, 'เหตุผลที่ยาวพอ'));
  const kk = { id: 12, receipt_date: '2026-12-16', status: 'SUBMITTED', branch_code: 'KK' };
  assert.equal((await run(kk, { branches: ['SK'] })).res.body.details.code, 'agent_branch_not_allowed');
  assert.equal((await run(kk, { branches: ['KK'] })).nextCalled, true);
  assert.equal((await run({ ...kk, receipt_date: '2026-11-01' }, {})).res.body.details.code, 'agent_receipt_too_old');
  assert.equal((await run({ ...kk, receipt_date: '2026-11-03' }, {})).nextCalled, true, '45 days back is allowed');
  assert.equal((await run({ ...kk, receipt_date: '2025-01-01' }, { maxAgeDays: 0 })).nextCalled, true, '0 = no age limit');
  assert.equal((await run(null, {})).res.statusCode, 404);
  assert.equal((await run(kk, {}, '/api/reconciliations/1/manual-check')).res.statusCode, 403);
});

test('login tokens cannot claim to be the agent; an agent key is checked as an agent key', async () => {
  const forged = jwt.sign({ id: 1, username: 'x', role: 'agent', agent: true, agent_scope: 'close' }, config.jwt.secret);
  const viaJwt = await call(authenticate, { method: 'GET', path: '/api/daily-receipts/1', originalUrl: '/api/daily-receipts/1', query: {}, headers: { authorization: `Bearer ${forged}` } });
  assert.deepEqual([viaJwt.res.statusCode, viaJwt.nextCalled], [401, false]);
  const person = jwt.sign({ id: 2, username: 'auditor', role: 'auditor' }, config.jwt.secret);
  const ok = await call(authenticate, { method: 'GET', path: '/api/x', originalUrl: '/api/x', query: {}, headers: { authorization: `Bearer ${person}` } });
  assert.deepEqual([ok.nextCalled, ok.req.user.role], [true, 'auditor']);
  // No hash configured in tests: the agent channel is off.
  const off = await call(authenticate, agentReq('GET', '/api/agent/cash-variance', { path: '/api/agent/cash-variance', query: {} }));
  assert.deepEqual([off.res.statusCode, off.res.body.details.code], [401, 'agent_disabled']);
});

test('server: agent writes take the agent guard before the human decision switch; the read route is wired', () => {
  const source = fs.readFileSync(path.resolve(here, '../src/server.js'), 'utf8');
  const block = source.slice(source.indexOf("app.use('/api', (req, res, next) => {"), source.indexOf("app.use('/api', (req, res, next) => {") + 600);
  assert.ok(block.indexOf('isAgentRequest(req)') > 0);
  assert.ok(block.indexOf('isAgentRequest(req)') < block.indexOf('config.decisionReasonRequired'));
  assert.match(source, /app\.get\('\/api\/agent\/cash-variance', authenticate, allowAgentOrOverview, createAgentCashVarianceHandler/);
  // The guard is mounted before every receipt write route.
  assert.ok(source.indexOf("app.use('/api', (req, res, next) => {") < source.indexOf("app.put('/api/daily-receipts/:id/check'"));
  assert.ok(source.indexOf("app.use('/api', (req, res, next) => {") < source.indexOf("app.post('/api/daily-receipts/:id/issues'"));
});
