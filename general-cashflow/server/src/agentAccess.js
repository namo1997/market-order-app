import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import { createDecisionContext, requireHumanDecision } from './agents/decisionAudit.js';
import { AGENT_ROUTES, AGENT_TOKEN_PREFIX, scopeRank } from './domain/agentPolicy.js';

export { AGENT_ROUTES, AGENT_SCOPES, AGENT_TOKEN_PREFIX, agentPermissions, parseAgentConfig } from './domain/agentPolicy.js';

// Access for an AI agent (Claude on the shop's iMac) that reviews and settles
// cash over/short. Owner's request, 18 Dec 2026:
//  - its own key, never the shared admin PIN;
//  - it reads one structured endpoint and writes only through the existing
//    receipt endpoints (no new tables, no new write logic);
//  - every write carries a reason and is recorded as done by the agent.
//
// The key is a bearer token "cfagent_<random>". Railway keeps only its
// SHA-256 (CASHFLOW_AGENT_TOKEN_SHA256), so a leaked variable is not a key.
// No hash set = the agent is off. The level (CASHFLOW_AGENT_SCOPE) decides
// which of the existing endpoints it may call; optional branch and age limits
// apply to every write.

export const requestPath = (req) => {
  try { return new URL(String(req.originalUrl || req.url || ''), 'http://local').pathname.replace(/\/+$/, '') || '/'; }
  catch { return ''; }
};

/** The route entry an agent request matches, or null. */
export const agentRoute = (method, pathName) =>
  AGENT_ROUTES.find((route) => route.method === String(method || '').toUpperCase() && route.pattern.test(pathName)) || null;

export const isAgentToken = (token) => String(token || '').startsWith(AGENT_TOKEN_PREFIX);
export const bearerToken = (req) => {
  const header = String(req.headers?.authorization || '');
  return header.startsWith('Bearer ') ? header.slice(7).trim() : '';
};
export const isAgentRequest = (req) => isAgentToken(bearerToken(req));

export const hashAgentToken = (token) => crypto.createHash('sha256').update(String(token), 'utf8').digest('hex');

export const matchesAgentToken = (token, hashes) => {
  if (!isAgentToken(token) || String(token).length < AGENT_TOKEN_PREFIX.length + 32) return false;
  const received = Buffer.from(hashAgentToken(token), 'hex');
  // Compare against every hash so timing does not say which one matched.
  let ok = false;
  for (const hash of hashes) {
    const expected = Buffer.from(hash, 'hex');
    if (expected.length === received.length && crypto.timingSafeEqual(received, expected)) ok = true;
  }
  return ok;
};

/**
 * The agent's own user row, so audit_logs/decision_events point at it.
 * users.role is an ENUM without 'agent' and the owner asked for no schema
 * change, so the row is stored as 'auditor' with a random password nobody
 * knows (password/PIN/Google logins cannot reach it: none of them accepts
 * this username). The role on the request is 'agent', and that is what
 * audit_logs.actor_role and decision_events.actor_role record.
 * An existing row that is inactive switches the agent off; a row with that
 * username that is not ours is never taken over.
 */
export const createAgentUserLoader = ({ getPool, settings, ttlMs = 60000, now = () => Date.now() }) => {
  let cached = null;
  return async () => {
    if (cached && now() - cached.at < ttlMs) return cached.user;
    const pool = getPool();
    const select = async () => (await pool.query(
      'SELECT id, username, full_name, role, is_active FROM users WHERE username = ?', [settings.username]))[0][0];
    let row = await select();
    if (!row) {
      const hash = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 10);
      await pool.query(`INSERT INTO users (username, password_hash, full_name, role, is_active)
        VALUES (?, ?, ?, 'auditor', TRUE) ON DUPLICATE KEY UPDATE username = VALUES(username)`,
      [settings.username, hash, settings.fullName]);
      row = await select();
    }
    const user = row && row.is_active && row.role === 'auditor' && row.full_name === settings.fullName ? row : null;
    cached = { at: now(), user };
    return user;
  };
};

const deny = (res, status, message, code) => res.status(status).json({ success: false, message, details: { code } });

/**
 * Express middleware for a request carrying an agent token: checks the key,
 * the route allow-list and the level, then sets req.user. Returns true when
 * it answered the request itself (denied).
 */
export const createAgentAuthenticator = ({ settings, loadAgentUser }) => async (req, res, next) => {
  try {
    if (!settings.enabled) return deny(res, 401, 'ช่องทาง agent ปิดอยู่', 'agent_disabled');
    if (!matchesAgentToken(bearerToken(req), settings.hashes)) return deny(res, 401, 'Invalid agent token.', 'agent_token_invalid');
    const route = agentRoute(req.method, requestPath(req));
    if (!route) return deny(res, 403, 'agent ใช้เส้นทางนี้ไม่ได้', 'agent_route_not_allowed');
    if (scopeRank(route.scope) > scopeRank(settings.scope)) {
      return deny(res, 403, `ระดับสิทธิ์ agent ตอนนี้คือ ${settings.scope} ทำรายการนี้ไม่ได้`, 'agent_scope_too_low');
    }
    const user = await loadAgentUser();
    if (!user) return deny(res, 403, 'บัญชี agent ถูกปิดหรือไม่ตรง', 'agent_user_inactive');
    req.user = {
      id: user.id, username: user.username, full_name: user.full_name,
      role: 'agent', agent: true, agent_scope: settings.scope
    };
    return next();
  } catch (error) {
    return next(error);
  }
};

const MAX_REASON = 1000;
/** X-Agent-Reason, URI-encoded (headers cannot carry Thai as-is). */
export const agentReason = (req) => {
  const raw = String(req.headers?.['x-agent-reason'] || '').trim();
  let text = raw;
  try { text = decodeURIComponent(raw); } catch {}
  return text.trim();
};

const bangkokToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(new Date());
const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);

/**
 * Write guard for agent requests (after createAgentAuthenticator): a reason,
 * the branch/age limits, then a decision_events row (reason_code 'agent')
 * through the same requireHumanDecision() that records every person's
 * decision. Runs whatever CASHFLOW_DECISION_REASON_REQUIRED says.
 */
export const createAgentWriteGuard = ({
  getPool, settings, today = bangkokToday, createDecision = createDecisionContext, recordDecision = requireHumanDecision
}) => (actionKey) => async (req, res, next) => {
  try {
    const reason = agentReason(req);
    if (reason.length < 5 || reason.length > MAX_REASON) {
      return deny(res, 422, 'agent ต้องส่งเหตุผลใน X-Agent-Reason (5-1000 ตัวอักษร เข้ารหัสแบบ URI)', 'agent_reason_required');
    }
    const receiptId = Number((requestPath(req).match(/^\/api\/daily-receipts\/(\d+)\//) || [])[1]);
    if (!receiptId) return deny(res, 403, 'agent ใช้เส้นทางนี้ไม่ได้', 'agent_route_not_allowed');
    const [[receipt]] = await getPool().query(
      `SELECT dr.id, dr.receipt_date, dr.status, b.code AS branch_code
       FROM daily_receipts dr JOIN branches b ON b.id = dr.branch_id WHERE dr.id = ?`, [receiptId]);
    if (!receipt) return deny(res, 404, 'ไม่พบเอกสาร', 'receipt_not_found');
    const date = String(receipt.receipt_date).slice(0, 10);
    if (settings.branches.length && !settings.branches.includes(String(receipt.branch_code).toUpperCase())) {
      return deny(res, 403, `agent แก้ได้เฉพาะสาขา ${settings.branches.join(', ')}`, 'agent_branch_not_allowed');
    }
    if (settings.maxAgeDays > 0 && daysBetween(date, today()) > settings.maxAgeDays) {
      return deny(res, 403, `agent แก้ได้เฉพาะเอกสารย้อนหลังไม่เกิน ${settings.maxAgeDays} วัน`, 'agent_receipt_too_old');
    }
    const decision = await createDecision({
      user: req.user,
      actionKey,
      entityType: 'daily_receipt',
      entityId: receiptId,
      pageUrl: null,
      contextSnapshot: {
        source: 'agent', agent_username: req.user.username, agent_scope: settings.scope,
        receipt_date: date, branch_code: receipt.branch_code, status_before: receipt.status
      }
    });
    req.headers['x-decision-id'] = decision.id;
    req.headers['x-decision-reason-code'] = 'agent';
    req.headers['x-decision-reason-text'] = encodeURIComponent(reason);
    req.agentReason = reason;
    return recordDecision(actionKey)(req, res, next);
  } catch (error) {
    return next(error);
  }
};
