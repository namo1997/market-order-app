import crypto from 'node:crypto';
import { loadOverviewData } from './receiptsOverview.js';
import { buildReceiptsOverview, overviewToday, parseOverviewQuery } from './domain/receiptsOverview.js';
import { addDays, buildCashierDailySummaries } from './domain/cashierDailySummary.js';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * GET /api/reports/cashier-daily-summary?date=YYYY-MM-DD (default: today in Bangkok).
 * Read-only. Bearer token for the iMac sender that types these notes into each
 * branch's cashier LINE group; it never sends anything itself.
 */
export const createCashierDailySummaryHandler = ({ pool, token, today = overviewToday, load = loadOverviewData }) => async (req, res, next) => {
  try {
    if (!token) return res.status(503).json({ success: false, message: 'ยังไม่ได้ตั้ง CASHFLOW_CASHIER_SUMMARY_TOKEN' });
    const header = String(req.headers.authorization || '');
    const received = Buffer.from(header.startsWith('Bearer ') ? header.slice(7) : '');
    const expected = Buffer.from(token);
    if (received.length !== expected.length || !crypto.timingSafeEqual(received, expected)) {
      return res.status(401).json({ success: false, message: 'Invalid cashier summary token.' });
    }
    const day = req.query.date ? String(req.query.date) : today();
    const parsed = Date.parse(`${day}T00:00:00Z`);
    if (!DATE.test(day) || Number.isNaN(parsed) || new Date(parsed).toISOString().slice(0, 10) !== day) {
      return res.status(400).json({ success: false, message: 'วันที่ไม่ถูกต้อง' });
    }
    const q = parseOverviewQuery({ from: addDays(day, -2), to: addDays(day, -1), page_size: 100 }, day);
    const data = await load(pool, q);
    const report = buildReceiptsOverview(data, q, { today: day });
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, data: buildCashierDailySummaries({ data, report, today: day }) });
  } catch (error) {
    next(error);
  }
};
