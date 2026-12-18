import dotenv from 'dotenv';
import { parseAgentConfig } from './domain/agentPolicy.js';

// Standalone app: only ever reads its own general-cashflow/server/.env.
// Must never fall back to the market-order app's env vars or config.
dotenv.config();

const splitList = (value = '') => String(value)
  .split(',')
  .map((entry) => entry.trim().toLowerCase())
  .filter(Boolean);

const adminUsername = process.env.CASHFLOW_ADMIN_USERNAME || 'admin';
const isProduction = process.env.NODE_ENV === 'production';
const jwtSecret = process.env.CASHFLOW_JWT_SECRET || (isProduction ? '' : 'cashflow-local-secret');
if (isProduction && (jwtSecret.length < 32 || jwtSecret === 'cashflow-local-secret')) {
  throw new Error('Production requires CASHFLOW_JWT_SECRET with at least 32 characters.');
}


export const config = {
  pnl: {
    baseUrl: String(process.env.PNL_LINE_BILL_BASE_URL || '').trim(),
    token: process.env.PNL_LINE_BILL_EXPORT_TOKEN || '',
    branchMap: process.env.PNL_LINE_GROUP_BRANCH_MAP || '{}',
    hrmsBaseUrl: String(process.env.PNL_HRMS_BASE_URL || '').trim(),
    hrmsToken: process.env.PNL_HRMS_READ_TOKEN || '',
    hrmsBranchMap: process.env.PNL_HRMS_BRANCH_MAP || '{}'
  },
  // Railway (and most PaaS hosts) inject PORT and require binding to it —
  // takes priority over the local-dev CASHFLOW_PORT override.
  port: Number(process.env.PORT || process.env.CASHFLOW_PORT || 8100),
  host: process.env.CASHFLOW_HOST || '0.0.0.0',
  corsOrigin: String(
    process.env.CASHFLOW_CORS_ORIGIN || 'http://localhost:5178,http://127.0.0.1:5178'
  )
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),
  db: {
    host: process.env.CASHFLOW_DB_HOST || 'localhost',
    port: Number(process.env.CASHFLOW_DB_PORT || 3306),
    user: process.env.CASHFLOW_DB_USER || 'root',
    password: process.env.CASHFLOW_DB_PASSWORD ?? '',
    database: process.env.CASHFLOW_DB_NAME || 'general_cashflow_db',
    connectionLimit: Number(process.env.CASHFLOW_DB_CONNECTION_LIMIT || 10)
  },
  jwt: {
    secret: jwtSecret,
    expiresIn: process.env.CASHFLOW_JWT_EXPIRES_IN || '12h'
  },
  googleLogin: {
    clientId: String(process.env.CASHFLOW_GOOGLE_CLIENT_ID || '').trim(),
    allowedEmails: splitList(process.env.CASHFLOW_GOOGLE_ALLOWED_EMAILS),
    appUsername: String(process.env.CASHFLOW_GOOGLE_APP_USERNAME || adminUsername).trim()
  },
  sheetsExportToken: process.env.CASHFLOW_SHEETS_EXPORT_TOKEN || '',
  accountingExportToken: process.env.CASHFLOW_ACCOUNTING_EXPORT_TOKEN || '',
  // Shared secret for the Google Apps Script that forwards bank-report ZIP files.
  // Keep it separate from browser login tokens because the script is unattended.
  gmailInboxToken: process.env.CASHFLOW_GMAIL_INBOX_TOKEN || '',
  // SCB Business Anywhere ZIP reports are encrypted with the registered document number.
  // Set only as a Railway secret; never send this value from Gmail or the browser.
  scbBusinessAnywhereZipPassword: process.env.CASHFLOW_SCB_ZIP_PASSWORD || '',
  // Krungthai Business historical-statement ZIP exports can use a separate password.
  // Leave blank when the bank export is not encrypted.
  krungthaiBusinessZipPassword: process.env.CASHFLOW_KRUNGTHAI_ZIP_PASSWORD || '',
  // KTC e-Tax Invoice PDFs open with the company's 13-digit tax ID. Railway secret only.
  ktcEtaxPdfPassword: String(process.env.CASHFLOW_KTC_ETAX_PASSWORD || '').trim(),
  // Read-only token for the iMac that types the 10:30 cashier note into each branch's LINE group.
  cashierSummaryToken: String(process.env.CASHFLOW_CASHIER_SUMMARY_TOKEN || '').trim(),
  // The AI agent that reviews cash over/short (agentAccess.js). Off unless
  // CASHFLOW_AGENT_TOKEN_SHA256 holds the SHA-256 of its cfagent_ key.
  agent: parseAgentConfig(process.env),
  seed: {
    adminUsername,
    adminPassword: process.env.CASHFLOW_ADMIN_PASSWORD || (isProduction ? '' : 'admin12345'),
    adminPin: String(process.env.CASHFLOW_ADMIN_PIN || '').trim(),
    demoUsers: String(process.env.CASHFLOW_SEED_DEMO_USERS || (isProduction ? 'false' : 'true')) === 'true',
    cashierPin: String(process.env.CASHFLOW_CASHIER_PIN || '').trim()
  },
  // Read-only POS analytics source (see README). Kept as its own explicit
  // CASHFLOW_-prefixed copy so this app never depends on the market-order
  // app's env vars, even though both happen to read the same POS backend.
  clickhouse: {
    host: process.env.CASHFLOW_CLICKHOUSE_HOST,
    port: process.env.CASHFLOW_CLICKHOUSE_PORT || '8123',
    user: process.env.CASHFLOW_CLICKHOUSE_USER,
    password: process.env.CASHFLOW_CLICKHOUSE_PASSWORD,
    database: process.env.CASHFLOW_CLICKHOUSE_DATABASE || 'dedebi',
    secure: String(process.env.CASHFLOW_CLICKHOUSE_SECURE || 'false') === 'true',
    shopId: process.env.CASHFLOW_CLICKHOUSE_SHOP_ID || '2OJMVIo1Qi81NqYos3oDPoASziy'
  },
  uploadDir: process.env.CASHFLOW_UPLOAD_DIR || 'uploads',
  decisionReasonRequired: String(process.env.CASHFLOW_DECISION_REASON_REQUIRED ?? '1').trim() !== '0'
};

export const RECEIPT_STATUSES = new Set([
  'DRAFT',
  'SUBMITTED',
  'CHECKED_OK',
  'CHECKED_VARIANCE',
  'NEEDS_CORRECTION',
  'CLOSED'
]);

export const USER_ROLES = new Set(['cashier', 'auditor', 'recorder', 'admin']);
