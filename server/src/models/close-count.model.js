// นับปิดร้าน (ระบบสต็อกเครื่องดื่ม 9 ธ.ค. 2569)
// แผนกจุดขายที่เปิดไว้ (เช่น บาร์น้ำ, ร้านกาแฟ) นับของจริงตอนปิดร้านด้วยหน้าเช็คสต็อกเดิม (blind ไม่เห็นยอดระบบ)
// หลังรอบตัดขาย POS กลางคืนสำเร็จ ระบบลงยอดนับของวันนั้นและวันก่อนหน้าให้เอง (แบบไม่ลงซ้ำรายการที่ลงแล้ว)
// ยอดนับเป็นยอดสัมบูรณ์ ณ เวลานับ ส่วนต่าง (ของหาย/เกิน) ดูได้จากรายงานส่วนต่างหลังลงยอด
import pool from '../config/database.js';
import { getSetting } from './settings.model.js';
import { applyStockAdjustment } from './inventory.model.js';

export const CLOSE_COUNT_DEPARTMENTS_KEY = 'stock_close_count_department_ids';

export const parseDepartmentIds = (text) => [...new Set(String(text || '')
  .split(',').map((part) => Number(part.trim()))
  .filter((id) => Number.isSafeInteger(id) && id > 0))];

const previousDate = (dateString) => {
  const [y, m, d] = String(dateString).split('-').map(Number);
  const prev = new Date(Date.UTC(y, m - 1, d) - 24 * 60 * 60 * 1000);
  return prev.toISOString().slice(0, 10);
};

export const closeCountDates = (targetDate) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(targetDate || ''))) return [];
  return [previousDate(targetDate), String(targetDate)];
};

export const getCloseCountDepartmentIds = async ({ readSetting = getSetting } = {}) =>
  parseDepartmentIds(await readSetting(CLOSE_COUNT_DEPARTMENTS_KEY, ''));

// ลงยอดนับปิดร้านของ targetDate และวันก่อนหน้า สำหรับแผนกที่เปิดไว้
// allowReapply = false: รายการที่ลงแล้วไม่ลงซ้ำ (แก้ยอดหลังลงแล้วใช้ปุ่มปรับยอดเดิมพร้อม PIN)
// แผนกหนึ่งล้มไม่หยุดแผนกอื่น; คืนสรุปไว้ใส่ log
export const applyCloseCountsAfterSalesSync = async ({
  targetDate,
  userId = null,
  db = pool,
  readSetting = getSetting,
  apply = applyStockAdjustment
} = {}) => {
  const departmentIds = await getCloseCountDepartmentIds({ readSetting });
  const dates = closeCountDates(targetDate);
  const results = [];
  if (!departmentIds.length || !dates.length) return { department_ids: departmentIds, dates, results };
  const [rows] = await db.query(
    `SELECT department_id, DATE_FORMAT(check_date, '%Y-%m-%d') AS check_date, COUNT(*) AS items
     FROM stock_checks
     WHERE department_id IN (?) AND check_date IN (?)
     GROUP BY department_id, check_date
     ORDER BY check_date, department_id`,
    [departmentIds, dates]
  );
  for (const row of rows || []) {
    const departmentId = Number(row.department_id);
    const date = String(row.check_date);
    try {
      const result = await apply(date, departmentId, userId, { allowReapply: false });
      results.push({ department_id: departmentId, date, applied: Number(result?.total_adjustments || 0),
        skipped: Number(result?.skipped_already_applied_count || 0) });
    } catch (error) {
      results.push({ department_id: departmentId, date, error: error?.message || String(error) });
    }
  }
  return { department_ids: departmentIds, dates, results };
};
