import dotenv from 'dotenv';

// Standalone service: reads only table-booking/server/.env (never the market-order app env).
dotenv.config();

const num = (value, fallback) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
};

export const config = {
  port: num(process.env.PORT || process.env.BOOKING_PORT, 8300),
  host: process.env.BOOKING_HOST || '0.0.0.0',
  // memory = in-process store for tests/local preview only; mysql = Production.
  store: process.env.BOOKING_STORE || (process.env.BOOKING_DB_HOST ? 'mysql' : 'memory'),
  serveClient: process.env.SERVE_CLIENT === 'true',
  // Owner decision 11 Dec 2026 (test site): no PIN — anyone with the link can open the
  // staff and settings pages. Turn off before real use (the queue shows customer phones).
  openAccess: process.env.BOOKING_OPEN_ACCESS === 'true',
  tokenSecret: process.env.BOOKING_TOKEN_SECRET || '',
  tokenHours: num(process.env.BOOKING_TOKEN_HOURS, 14),
  adminPin: process.env.BOOKING_ADMIN_PIN || '',
  staffPins: {
    KK: process.env.BOOKING_STAFF_PIN_KK || '',
    SK: process.env.BOOKING_STAFF_PIN_SK || ''
  },
  db: {
    host: process.env.BOOKING_DB_HOST || 'localhost',
    port: num(process.env.BOOKING_DB_PORT, 3306),
    user: process.env.BOOKING_DB_USER || 'root',
    password: process.env.BOOKING_DB_PASSWORD ?? '',
    database: process.env.BOOKING_DB_NAME || 'table_booking_db',
    connectionLimit: num(process.env.BOOKING_DB_CONNECTION_LIMIT, 5)
  },
  clickhouse: {
    host: process.env.CLICKHOUSE_HOST || '',
    port: num(process.env.CLICKHOUSE_PORT, 8443),
    user: process.env.CLICKHOUSE_USER || '',
    password: process.env.CLICKHOUSE_PASSWORD || '',
    secure: process.env.CLICKHOUSE_SECURE !== 'false',
    shopId: process.env.CLICKHOUSE_SHOP_ID || ''
  },
  posPollSeconds: num(process.env.BOOKING_POS_POLL_SECONDS, 60)
};

export const posConfigured = () => Boolean(
  config.clickhouse.host && config.clickhouse.user && config.clickhouse.password && config.clickhouse.shopId
);
