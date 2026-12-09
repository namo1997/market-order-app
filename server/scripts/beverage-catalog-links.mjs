// ระบบสต็อกเครื่องดื่ม (เจ้าของ 9 ธ.ค. 2569): รายการเครื่องดื่มชุดเดียวทุกสาขา
// ผูกสินค้าเครื่องดื่มทุกตัวเข้ากับกลุ่มสโตร์ทุกกลุ่มที่ระบุ (ไม่เป็นกลุ่มหลัก) เพื่อให้
//   - บาร์/ร้านกาแฟของแต่ละสาขาเห็นสินค้าชุดเดียวกันในหน้าสั่งของ และเบิกจากสโตร์ของสาขาตัวเอง
//   - สโตร์แต่ละสาขารับซื้อเข้าสินค้าตัวเดียวกันได้ (ดู server/src/models/stock-source.model.js)
// ไม่ลบลิงก์ ไม่เปลี่ยนกลุ่มหลัก ไม่แตะยอด/ประวัติ; รันซ้ำได้ (ข้ามลิงก์ที่มีแล้ว)
// สินค้าที่ปิดไว้ (is_active = 0) ไม่ถูกผูก และสินค้าที่ระบุใน --skip ไม่ถูกผูก
//
// --retire เก่า:ใหม่ (เจ้าของ 9 ธ.ค. 2569: โซจู 610 และ Jinro is back 742 = จินโรออริจินัล 806):
//   ปิดสินค้าเก่า (is_active = 0) ไม่ลบประวัติ ย้ายแม่แบบเช็คสต็อกไปสินค้าใหม่ (แผนกที่ยังไม่มี)
//   และลิงก์ซัพไปสินค้าใหม่ (ซัพที่สินค้าใหม่ยังไม่มี) — ปฏิเสธถ้าสินค้าเก่ามียอดคงเหลือหรือใบสั่งค้างรับหรือสูตรเมนู
//
// ค่าเริ่มต้นเป็น dry-run (อ่านอย่างเดียว) ต้องใส่ --apply จึงจะเขียน
//   node scripts/beverage-catalog-links.mjs --groups 13,14 [--retire 610:806,742:806] [--skip 610] [--apply] [--report <path.json>]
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
export const parseRetire = (text) => String(text || '').split(',').map((pair) => pair.split(':').map((v) => Number(v.trim())))
  .filter(([from, to]) => Number.isSafeInteger(from) && from > 0 && Number.isSafeInteger(to) && to > 0 && from !== to)
  .map(([from, to]) => ({ from, to }));
const retire = parseRetire(argValue('--retire'));

// อ่านอย่างเดียว: ตรวจว่าปิดสินค้าเก่าได้ปลอดภัย และวางแผนย้ายแม่แบบ/ลิงก์ซัพ
const planRetire = async (db, pairs) => {
  const plan = [];
  for (const { from, to } of pairs) {
    const [[oldP]] = await db.query('SELECT id, name, is_active FROM products WHERE id = ?', [from]);
    const [[newP]] = await db.query('SELECT id, name, is_active FROM products WHERE id = ?', [to]);
    const problems = [];
    if (!oldP) problems.push('ไม่พบสินค้าเก่า');
    if (!newP || !Number(newP.is_active)) problems.push('สินค้าใหม่ไม่มีหรือปิดอยู่');
    const [[bal]] = await db.query('SELECT COUNT(*) AS n FROM inventory_balance WHERE product_id = ? AND quantity <> 0', [from]);
    if (Number(bal.n)) problems.push(`ยังมียอดคงเหลือ ${bal.n} แผนก`);
    const [[open]] = await db.query(
      `SELECT COUNT(*) AS n FROM order_items oi JOIN orders o ON o.id = oi.order_id
       WHERE oi.product_id = ? AND o.status IN ('submitted', 'confirmed') AND COALESCE(oi.is_received, 0) = 0`, [from]);
    if (Number(open.n)) problems.push(`มีใบสั่งค้างรับ ${open.n} รายการ`);
    const [[recipes]] = await db.query('SELECT COUNT(*) AS n FROM menu_recipe_items WHERE product_id = ?', [from]);
    if (Number(recipes.n)) problems.push(`ยังมีสูตรเมนู ${recipes.n} รายการ`);
    const [templates] = await db.query(
      `SELECT t.department_id, t.category_id, t.daily_required FROM stock_templates t
       WHERE t.product_id = ? AND NOT EXISTS (SELECT 1 FROM stock_templates n WHERE n.product_id = ? AND n.department_id = t.department_id)`,
      [from, to]);
    const [masters] = await db.query(
      `SELECT l.supplier_master_id FROM product_supplier_master_links l
       WHERE l.product_id = ? AND NOT EXISTS (SELECT 1 FROM product_supplier_master_links n WHERE n.product_id = ? AND n.supplier_master_id = l.supplier_master_id)`,
      [from, to]);
    plan.push({ from, from_name: oldP?.name, from_active: Number(oldP?.is_active || 0), to, to_name: newP?.name, problems,
      templates_to_move: templates, supplier_links_to_copy: masters.map((m) => Number(m.supplier_master_id)) });
  }
  return plan;
};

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
  const retirePlan = await planRetire(pool, retire);
  if (retirePlan.some((row) => row.problems.length)) {
    console.log(JSON.stringify({ mode: 'refused', retire: retirePlan }, null, 2));
    throw new Error('ปิดสินค้าเก่าไม่ได้ ดู problems');
  }
  const retiringIds = new Set(retire.map((row) => row.from));
  const [products] = await pool.query(
    `SELECT DISTINCT p.id, p.name, p.product_group_id, p.is_active FROM products p
     LEFT JOIN product_group_links gl ON gl.product_id = p.id
     WHERE p.product_group_id IN (?) OR gl.product_group_id IN (?)
     ORDER BY p.id`, [groups, groups]);
  const [links] = await pool.query(
    'SELECT product_id, product_group_id FROM product_group_links WHERE product_id IN (?)',
    [products.length ? products.map((p) => p.id) : [0]]);
  const plan = planCatalogLinks({ products, links, groupIds: groups, skipIds: new Set([...skip, ...retiringIds]) });
  const summary = {
    mode: apply ? 'APPLY' : 'dry-run', groups: groupRows, products: products.length,
    inactive_skipped: products.filter((p) => !Number(p.is_active)).map((p) => `${p.id} ${p.name}`),
    skipped_by_flag: [...skip], retire: retirePlan, links_to_add: plan.length, plan
  };
  if (apply && (plan.length || retirePlan.length)) {
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      for (const row of retirePlan) {
        for (const t of row.templates_to_move) {
          await conn.query(
            `INSERT INTO stock_templates (department_id, product_id, category_id, required_quantity, min_quantity, daily_required)
             VALUES (?, ?, ?, 0, 0, ?) ON DUPLICATE KEY UPDATE product_id = product_id`,
            [t.department_id, row.to, t.category_id, t.daily_required ? 1 : 0]);
        }
        for (const masterId of row.supplier_links_to_copy) {
          await conn.query(
            `INSERT INTO product_supplier_master_links (product_id, supplier_master_id, is_primary)
             SELECT ?, ?, NOT EXISTS (SELECT 1 FROM product_supplier_master_links x WHERE x.product_id = ? AND x.is_primary = 1) FROM DUAL
             WHERE NOT EXISTS (SELECT 1 FROM product_supplier_master_links y WHERE y.product_id = ? AND y.supplier_master_id = ?)`,
            [row.to, masterId, row.to, row.to, masterId]);
          await conn.query('UPDATE products SET supplier_master_id = ? WHERE id = ? AND supplier_master_id IS NULL', [masterId, row.to]);
        }
        await conn.query('UPDATE products SET is_active = false WHERE id = ?', [row.from]);
      }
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
