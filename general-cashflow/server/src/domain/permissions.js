import { agentPermissions } from './agentPolicy.js';

const ROLE_PERMISSIONS = {
  cashier: new Set(['receipt:read', 'receipt:create', 'receipt:submit', 'attachment:create']),
  auditor: new Set(['report:overview', 'receipt:read', 'receipt:check', 'receipt:correction', 'receipt:note', 'receipt:adjust-closed', 'statement:import', 'attachment:create', 'inbox:read']),
  recorder: new Set(['report:overview', 'receipt:read', 'receipt:note', 'receipt:close', 'receipt:adjust-closed', 'report:read', 'inbox:read']),
  admin: new Set([
    'report:pnl',
    'receipt:read',
    'receipt:create',
    'receipt:submit',
    'receipt:check',
    'receipt:correction',
    'receipt:note',
    'receipt:close',
    'receipt:adjust-closed',
    'statement:import',
    'attachment:create',
    'inbox:read',
    'settings:manage',
    'report:read',
    'report:overview'
  ])
};

export const hasPermission = (role, permission) => Boolean(ROLE_PERMISSIONS[role]?.has(permission));

// The AI agent (role 'agent', set only by agentAccess.js) has no fixed
// permissions: its level (agent_scope) decides, see agentPermissions().
const agentHasPermission = (user, permission) =>
  user?.role === 'agent' && user?.agent === true && agentPermissions(user.agent_scope).has(permission);

export const assertPermission = (user, permission) => {
  if (!hasPermission(user?.role, permission) && !agentHasPermission(user, permission)) {
    const error = new Error('Access denied.');
    error.statusCode = 403;
    throw error;
  }
};
