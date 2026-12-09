// ระบบสต็อกเครื่องดื่ม (เจ้าของ 9 ธ.ค. 2569): ตั้งสูตรเมนู POS เครื่องดื่ม 1 เมนู → สินค้า 1 ตัว
// เพื่อให้รอบตัดขายจาก POS (cron sales_sync) ตัดสต็อกจุดขาย (บาร์น้ำ/ร้านกาแฟ) ของแต่ละสาขา
// ข้อมูลจาก scripts/data/beverage-pos-recipes.json: ใช้เฉพาะแถว status "ok" (+ --confirm บาร์โค้ดที่เจ้าของตัดสินแล้ว)
// สูตรที่มีอยู่แล้วและมีวัตถุดิบตัวเดียวจะถูกแก้ให้ตรง; สูตรที่มีหลายวัตถุดิบไม่แตะ (แจ้งเป็น conflict)
// มีผลกับการตัดขายรอบถัดไปเท่านั้น ไม่ย้อนแก้ยอดเก่า
//
// ค่าเริ่มต้นเป็น dry-run ต้องใส่ --apply จึงจะเขียน
//   node scripts/beverage-pos-recipes.mjs [--file scripts/data/beverage-pos-recipes.json] [--confirm DW001,HL0220] [--apply] [--report <path.json>]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import pool from '../src/config/database.js';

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

export const planRecipes = ({ rows, products, recipes, items, confirmedBarcodes = new Set() }) => {
  const productById = new Map(products.map((p) => [Number(p.id), p]));
  const recipeByBarcode = new Map(recipes.map((r) => [String(r.menu_barcode), r]));
  const itemsByRecipe = new Map();
  for (const item of items) {
    const list = itemsByRecipe.get(Number(item.recipe_id)) || [];
    list.push(item);
    itemsByRecipe.set(Number(item.recipe_id), list);
  }
  const plan = [];
  for (const row of rows) {
    const barcode = String(row.barcode || '').trim();
    const quantity = Number(row.quantity);
    if (row.status !== 'ok' && !confirmedBarcodes.has(barcode)) { plan.push({ barcode, action: 'skip_ask', why: row.why }); continue; }
    const product = productById.get(Number(row.product_id));
    if (!barcode || !product || !Number(product.is_active) || !product.unit_id || !(quantity > 0)) {
      plan.push({ barcode, action: 'invalid', product_id: row.product_id, why: 'ไม่มีสินค้า/สินค้าปิด/ไม่มีหน่วย/จำนวนผิด' });
      continue;
    }
    const target = { product_id: Number(product.id), product_name: product.name, unit_id: Number(product.unit_id), quantity };
    const recipe = recipeByBarcode.get(barcode);
    if (!recipe) { plan.push({ barcode, menu: row.menu, action: 'create', ...target }); continue; }
    const current = itemsByRecipe.get(Number(recipe.id)) || [];
    if (current.length > 1) { plan.push({ barcode, action: 'conflict', recipe_id: Number(recipe.id), why: 'สูตรเดิมมีหลายวัตถุดิบ' }); continue; }
    const same = current.length === 1 && Number(current[0].product_id) === target.product_id
      && Number(current[0].unit_id) === target.unit_id && Number(current[0].quantity) === quantity && Number(recipe.is_active) === 1;
    plan.push({ barcode, menu: row.menu, action: same ? 'unchanged' : 'update', recipe_id: Number(recipe.id),
      item_id: current[0] ? Number(current[0].id) : null,
      before: current[0] ? { product_id: Number(current[0].product_id), unit_id: Number(current[0].unit_id), quantity: Number(current[0].quantity), recipe_active: Number(recipe.is_active) } : null,
      ...target });
  }
  return plan;
};

const main = async () => {
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  const rows = data.recipes || [];
  const barcodes = rows.map((r) => String(r.barcode));
  const [products] = await pool.query('SELECT id, name, unit_id, is_active FROM products WHERE id IN (?)', [rows.map((r) => Number(r.product_id))]);
  const [recipes] = await pool.query('SELECT id, menu_barcode, menu_name, is_active FROM menu_recipes WHERE menu_barcode IN (?)', [barcodes]);
  const [items] = recipes.length
    ? await pool.query('SELECT id, recipe_id, product_id, unit_id, quantity FROM menu_recipe_items WHERE recipe_id IN (?)', [recipes.map((r) => r.id)])
    : [[]];
  const plan = planRecipes({ rows, products, recipes, items, confirmedBarcodes: confirmed });
  const count = (action) => plan.filter((p) => p.action === action).length;
  const summary = { mode: apply ? 'APPLY' : 'dry-run', file, create: count('create'), update: count('update'),
    unchanged: count('unchanged'), skip_ask: count('skip_ask'), invalid: count('invalid'), conflict: count('conflict'), plan };
  if (apply && (count('create') || count('update'))) {
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      for (const row of plan) {
        if (row.action === 'create') {
          const [created] = await conn.query(
            'INSERT INTO menu_recipes (menu_barcode, menu_name, menu_unit_name, is_active) VALUES (?, ?, NULL, true)',
            [row.barcode, row.menu]);
          await conn.query('INSERT INTO menu_recipe_items (recipe_id, product_id, unit_id, quantity) VALUES (?, ?, ?, ?)',
            [created.insertId, row.product_id, row.unit_id, row.quantity]);
        } else if (row.action === 'update') {
          await conn.query('UPDATE menu_recipes SET is_active = true WHERE id = ?', [row.recipe_id]);
          if (row.item_id) {
            await conn.query('UPDATE menu_recipe_items SET product_id = ?, unit_id = ?, quantity = ? WHERE id = ? AND recipe_id = ?',
              [row.product_id, row.unit_id, row.quantity, row.item_id, row.recipe_id]);
          } else {
            await conn.query('INSERT INTO menu_recipe_items (recipe_id, product_id, unit_id, quantity) VALUES (?, ?, ?, ?)',
              [row.recipe_id, row.product_id, row.unit_id, row.quantity]);
          }
        }
      }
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
