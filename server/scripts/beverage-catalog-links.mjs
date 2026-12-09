// ระบบสต็อกเครื่องดื่ม (เจ้าของ 9 ธ.ค. 2569): รายการเครื่องดื่มชุดเดียวทุกสาขา
// ผูกสินค้าเครื่องดื่มทุกตัวเข้ากับกลุ่มสโตร์ทุกกลุ่มที่ระบุ (ไม่เป็นกลุ่มหลัก) เพื่อให้
//   - บาร์/ร้านกาแฟของแต่ละสาขาเห็นสินค้าชุดเดียวกันในหน้าสั่งของ และเบิกจากสโตร์ของสาขาตัวเอง
//   - สโตร์แต่ละสาขารับซื้อเข้าสินค้าตัวเดียวกันได้ (ดู server/src/models/stock-source.model.js)
// ไม่ลบลิงก์ ไม่เปลี่ยนกลุ่มหลัก ไม่แตะยอด/ประวัติ; รันซ้ำได้ (ข้ามลิงก์ที่มีแล้ว)
// สินค้าที่ปิดไว้ (is_active = 0) ไม่ถูกผูก และสินค้าที่ระบุใน --skip ไม่ถูกผูก
//
// ค่าเริ่มต้นเป็น dry-run (อ่านอย่างเดียว) ต้องใส่ --apply จึงจะเขียน
//   node scripts/beverage-catalog-links.mjs --groups 13,14 [--skip 610,742] [--apply] [--report <path.json>]
import fs from 'node:fs';
import dotenv from 'dotenv';
import pool from '../src/config/database.js';

dotenv.config();

const args = process.argv.slice(2);
const argValue = (name) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};
const idList = (text) => String(text || '').split(',').map((v) => Number(v.trim())).filter((v) => Number.isSafeInteger(v) && v > 0);
const apply = args.includes('--apply');
const groups = idList(argValue('--groups'));
const skip = new Set(idList(argValue('--skip')));
const reportPath = argValue('--report');

export const planCatalogLinks = ({ products, links, groupIds, skipIds = new Set() }) => {
  const have = new Set(links.map((link) => `${link.product_id}:${link.product_group_id}`));
  const plan = [];
  for (const product of products) {
    if (!Number(product.is_active) || skipIds.has(Number(product.id))) continue;
    for (const groupId of groupIds) {
      if (Number(product.product_group_id) === groupId) continue;
      if (have.has(`${product.id}:${groupId}`)) continue;
      plan.push({ product_id: Number(product.id), product_name: product.name, product_group_id: groupId });
    }
  }
  return plan;
};

const main = async () => {
  if (groups.length < 2) throw new Error('ระบุ --groups อย่างน้อย 2 กลุ่ม เช่น --groups 13,14');
  const [groupRows] = await pool.query(
    `SELECT pg.id, pg.name, pg.is_active, ws.source_department_id
     FROM product_groups pg LEFT JOIN product_group_withdraw_sources ws ON ws.product_group_id = pg.id
     WHERE pg.id IN (?)`, [groups]);
  if (groupRows.length !== groups.length || groupRows.some((g) => !Number(g.is_active) || !g.source_department_id)) {
    throw new Error(`ทุกกลุ่มต้อง active และมีแผนกต้นทาง: ${JSON.stringify(groupRows)}`);
  }
  const [products] = await pool.query(
    `SELECT DISTINCT p.id, p.name, p.product_group_id, p.is_active FROM products p
     LEFT JOIN product_group_links gl ON gl.product_id = p.id
     WHERE p.product_group_id IN (?) OR gl.product_group_id IN (?)
     ORDER BY p.id`, [groups, groups]);
  const [links] = await pool.query(
    'SELECT product_id, product_group_id FROM product_group_links WHERE product_id IN (?)',
    [products.length ? products.map((p) => p.id) : [0]]);
  const plan = planCatalogLinks({ products, links, groupIds: groups, skipIds: skip });
  const summary = {
    mode: apply ? 'APPLY' : 'dry-run', groups: groupRows, products: products.length,
    inactive_skipped: products.filter((p) => !Number(p.is_active)).map((p) => `${p.id} ${p.name}`),
    skipped_by_flag: [...skip], links_to_add: plan.length, plan
  };
  if (apply && plan.length) {
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      for (const row of plan) {
        await conn.query(
          `INSERT INTO product_group_links (product_id, product_group_id, is_primary)
           SELECT ?, ?, 0 FROM DUAL
           WHERE NOT EXISTS (SELECT 1 FROM product_group_links WHERE product_id = ? AND product_group_id = ?)`,
          [row.product_id, row.product_group_id, row.product_id, row.product_group_id]);
      }
      await conn.commit();
    } catch (error) {
      await conn.rollback();
      throw error;
    } finally {
      conn.release();
    }
    const [[after]] = await pool.query(
      'SELECT COUNT(*) AS n FROM product_group_links WHERE product_id IN (?) AND product_group_id IN (?)',
      [products.map((p) => p.id), groups]);
    summary.links_after = Number(after.n);
  }
  const text = JSON.stringify(summary, null, 2);
  if (reportPath) fs.writeFileSync(reportPath, text);
  console.log(text);
};

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  main().then(() => pool.end()).catch((error) => { console.error(error); pool.end(); process.exit(1); });
}
