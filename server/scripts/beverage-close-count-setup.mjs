// ระบบสต็อกเครื่องดื่ม (เจ้าของ 9 ธ.ค. 2569): เตรียมนับปิดร้านที่จุดขายเครื่องดื่ม
//  1) เพิ่มแม่แบบเช็คสต็อก (stock_templates, daily_required) ให้แผนกจุดขายของแต่ละสาขา
//     ตามสินค้าที่เมนู POS ของสาขานั้นตัด (scripts/data/beverage-pos-recipes.json แถว ok + --confirm)
//     ไม่ลบ/ไม่แก้แถวแม่แบบเดิม
//  2) เปิดลงยอดนับอัตโนมัติหลังตัดขายกลางคืน (system_settings stock_close_count_department_ids)
// ค่าเริ่มต้นเป็น dry-run ต้องใส่ --apply จึงจะเขียน
//   node scripts/beverage-close-count-setup.mjs --departments KK:28,SK:27 [--confirm DW001] [--apply] [--report <path.json>]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import pool from '../src/config/database.js';
import { CLOSE_COUNT_DEPARTMENTS_KEY, parseDepartmentIds } from '../src/models/close-count.model.js';

dotenv.config();

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const argValue = (name) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};
const apply = args.includes('--apply');
const file = argValue('--file') || path.join(here, 'data/beverage-pos-recipes.json');
const confirmed = new Set(String(argValue('--confirm') || '').split(',').map((v) => v.trim()).filter(Boolean));
const reportPath = argValue('--report');
const departmentsByBranch = new Map(String(argValue('--departments') || '').split(',').map((part) => part.split(':'))
  .filter(([code, id]) => code && Number(id) > 0).map(([code, id]) => [code.trim(), Number(id)]));

const main = async () => {
  if (!departmentsByBranch.size) throw new Error('ระบุ --departments เช่น KK:28,SK:27');
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  const wanted = new Map();
  for (const row of data.recipes || []) {
    if (row.status !== 'ok' && !confirmed.has(row.barcode)) continue;
    for (const code of String(row.branches || '').split(',').map((v) => v.trim())) {
      const departmentId = departmentsByBranch.get(code);
      if (!departmentId) continue;
      const set = wanted.get(departmentId) || new Set();
      set.add(Number(row.product_id));
      wanted.set(departmentId, set);
    }
  }
  const departmentIds = [...wanted.keys()];
  const [departments] = await pool.query('SELECT d.id, d.name, b.code AS branch_code FROM departments d JOIN branches b ON b.id = d.branch_id WHERE d.id IN (?)', [departmentIds]);
  const [existing] = await pool.query('SELECT department_id, product_id FROM stock_templates WHERE department_id IN (?)', [departmentIds]);
  const [active] = await pool.query('SELECT id, name FROM products WHERE is_active = true AND id IN (?)', [[...new Set([...wanted.values()].flatMap((set) => [...set]))]]);
  const activeIds = new Map(active.map((p) => [Number(p.id), p.name]));
  const have = new Set(existing.map((row) => `${row.department_id}:${row.product_id}`));
  const templatePlan = [];
  for (const [departmentId, products] of wanted) {
    for (const productId of products) {
      if (!activeIds.has(productId) || have.has(`${departmentId}:${productId}`)) continue;
      templatePlan.push({ department_id: departmentId, product_id: productId, product_name: activeIds.get(productId) });
    }
  }
  const [[setting]] = await pool.query('SELECT setting_value FROM system_settings WHERE setting_key = ?', [CLOSE_COUNT_DEPARTMENTS_KEY]).catch(() => [[null]]);
  const currentIds = parseDepartmentIds(setting?.setting_value);
  const nextIds = [...new Set([...currentIds, ...[...departmentsByBranch.values()]])];
  const summary = { mode: apply ? 'APPLY' : 'dry-run', departments, templates_to_add: templatePlan.length, template_plan: templatePlan,
    close_count_departments_before: currentIds, close_count_departments_after: nextIds };
  if (apply) {
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      for (const row of templatePlan) {
        await conn.query(
          `INSERT INTO stock_templates (department_id, product_id, category_id, required_quantity, min_quantity, daily_required)
           VALUES (?, ?, NULL, 0, 0, true)
           ON DUPLICATE KEY UPDATE product_id = product_id`,
          [row.department_id, row.product_id]);
      }
      await conn.query(
        `INSERT INTO system_settings (setting_key, setting_value) VALUES (?, ?)
         ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)`,
        [CLOSE_COUNT_DEPARTMENTS_KEY, nextIds.join(',')]);
      await conn.commit();
    } catch (error) {
      await conn.rollback();
      throw error;
    } finally {
      conn.release();
    }
  }
  const text = JSON.stringify(summary, null, 2);
  if (reportPath) fs.writeFileSync(reportPath, text);
  console.log(text);
};

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  main().then(() => pool.end()).catch((error) => { console.error(error); pool.end(); process.exit(1); });
}
