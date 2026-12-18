// Pure settings and levels for the AI agent's access (no imports, so
// config.js and permissions.js can use it without an import cycle).
// The middleware lives in ../agentAccess.js.

export const AGENT_TOKEN_PREFIX = 'cfagent_';
export const AGENT_SCOPES = ['read', 'report', 'review', 'close'];
export const scopeRank = (scope) => AGENT_SCOPES.indexOf(scope);

// Permissions of each level, cumulative. Checked by the routes' own
// requirePermission() exactly as for a person.
const SCOPE_PERMISSIONS = {
  read: ['receipt:read'],
  report: ['attachment:create'],
  review: ['receipt:check', 'receipt:correction'],
  close: ['receipt:close']
};
export const agentPermissions = (scope) => new Set(AGENT_SCOPES
  .filter((s) => scopeRank(s) >= 0 && scopeRank(s) <= scopeRank(scope))
  .flatMap((s) => SCOPE_PERMISSIONS[s]));

// Every route the agent may call, with the lowest level that allows it.
// Anything else answers 403 even when a permission would allow it.
export const AGENT_ROUTES = [
  { method: 'GET', pattern: /^\/api\/agent\/cash-variance$/, scope: 'read' },
  { method: 'GET', pattern: /^\/api\/agent\/whoami$/, scope: 'read' },
  { method: 'GET', pattern: /^\/api\/daily-receipts\/\d+$/, scope: 'read' },
  { method: 'GET', pattern: /^\/api\/attachments\/\d+\/file$/, scope: 'read' },
  { method: 'POST', pattern: /^\/api\/daily-receipts\/\d+\/issues$/, scope: 'report' },
  { method: 'PUT', pattern: /^\/api\/daily-receipts\/\d+\/(?:cashier-amounts|statement-amounts|check|request-correction)$/, scope: 'review' },
  { method: 'PUT', pattern: /^\/api\/daily-receipts\/\d+\/close$/, scope: 'close' }
];

const sha256Hex = /^[0-9a-f]{64}$/;
const csv = (value) => String(value || '').split(',').map((entry) => entry.trim()).filter(Boolean);

/** Agent settings from the environment. Invalid values switch the agent off rather than widen it. */
export const parseAgentConfig = (env = process.env) => {
  const hashes = csv(env.CASHFLOW_AGENT_TOKEN_SHA256).map((h) => h.toLowerCase());
  const scope = String(env.CASHFLOW_AGENT_SCOPE || 'read').trim().toLowerCase();
  const maxAge = env.CASHFLOW_AGENT_MAX_AGE_DAYS === undefined || env.CASHFLOW_AGENT_MAX_AGE_DAYS === ''
    ? 45 : Number(env.CASHFLOW_AGENT_MAX_AGE_DAYS);
  const problems = [];
  if (hashes.some((h) => !sha256Hex.test(h))) problems.push('CASHFLOW_AGENT_TOKEN_SHA256 must be 64 hex characters');
  if (!AGENT_SCOPES.includes(scope)) problems.push(`CASHFLOW_AGENT_SCOPE must be one of ${AGENT_SCOPES.join(', ')}`);
  if (!Number.isSafeInteger(maxAge) || maxAge < 0 || maxAge > 366) problems.push('CASHFLOW_AGENT_MAX_AGE_DAYS must be 0-366 (0 = no limit)');
  return {
    enabled: hashes.length > 0 && problems.length === 0,
    hashes: problems.length ? [] : hashes,
    scope: AGENT_SCOPES.includes(scope) ? scope : 'read',
    branches: csv(env.CASHFLOW_AGENT_BRANCHES).map((b) => b.toUpperCase()),
    maxAgeDays: Number.isSafeInteger(maxAge) ? maxAge : 45,
    username: String(env.CASHFLOW_AGENT_USERNAME || 'agent_claude').trim() || 'agent_claude',
    fullName: String(env.CASHFLOW_AGENT_FULL_NAME || 'Claude (AI agent)').trim() || 'Claude (AI agent)',
    problems
  };
};

