// ระบบสต็อกเครื่องดื่ม: ตั้งค่าเริ่มต้นขนาดลังตอนรับ (product_purchase_packs) และต้นทุนต่อหน่วย (products.default_price)
// จาก scripts/data/beverage-defaults.json — ใช้เฉพาะแถว status "ok" (+ --confirm id ที่เจ้าของยืนยันแล้ว)
// ราคา: ตั้งเฉพาะสินค้าที่ราคาเดิมเป็น 0/ว่าง; ราคาที่มีอยู่แล้วแสดงในแผนแต่ไม่เปลี่ยน เว้นใส่ --overwrite-prices
// ขนาดลัง: ตั้งเฉพาะสินค้าที่ยังไม่มีขนาดลัง; ที่ตั้งไว้แล้ว (เช่นแอดมินตั้งเอง) ไม่ทับ เว้นใส่ --overwrite-packs
// ค่าเริ่มต้นเป็น dry-run ต้องใส่ --apply จึงจะเขียน
//   node scripts/beverage-defaults.mjs [--confirm 612,598] [--overwrite-prices] [--overwrite-packs] [--apply] [--report <path.json>]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import pool from '../src/config/database.js';
import { ensurePurchasePackTable, validatePurchasePack } from '../src/models/stock-source.model.js';

dotenv.config();

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const argValue = (name) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};
const apply = args.includes('--apply');
const overwritePrices = args.includes('--overwrite-prices');
const overwritePacks = args.includes('--overwrite-packs');
const file = argValue('--file') || path.join(here, 'data/beverage-defaults.json');
const confirmed = new Set(String(argValue('--confirm') || '').split(',').map((v) => Number(v.trim())).filter((v) => v > 0));
const reportPath = argValue('--report');

const money = (value) => (value == null ? null : Math.round(Number(value) * 100) / 100);

export const planDefaults = ({ rows, products, packs }) => {
  const productById = new Map(products.map((p) => [Number(p.id), p]));
  const packById = new Map(packs.map((p) => [Number(p.product_id), p]));
  const plan = [];
  for (const row of rows) {
    const id = Number(row.id);
    if (row.status !== 'ok' && !confirmed.has(id)) { plan.push({ id, name: row.name, action: 'skip_ask', why: row.why }); continue; }
    const product = productById.get(id);
    if (!product || !Number(product.is_active)) { plan.push({ id, name: row.name, action: 'invalid', why: 'ไม่มีสินค้าหรือปิดอยู่' }); continue; }
    const current = packById.get(id);
    let pack = 'unchanged';
    if (row.pack != null) {
      const checked = validatePurchasePack({ packSize: row.pack, packUnitLabel: row.label || 'ลัง' });
      if (!checked.ok) pack = `invalid: ${checked.message}`;
      else if (!current) pack = 'set';
      else if (Number(current.pack_size) === checked.pack.pack_size && current.pack_unit_label === checked.pack.pack_unit_label) pack = 'same';
      else pack = overwritePacks ? 'overwrite' : 'keep_existing';
    }
    const before = money(product.default_price) || 0;
    let price = 'unchanged';
    if (row.price != null) {
      if (before === money(row.price)) price = 'same';
      else if (!before) price = 'set';
      else price = overwritePrices ? 'overwrite' : 'keep_existing';
    }
    plan.push({ id, name: product.name, action: 'apply', pack, pack_to: row.pack == null ? null : `${row.label || 'ลัง'} ${row.pack}`,
      pack_before: current ? `${current.pack_unit_label} ${Number(current.pack_size)}` : null,
      price, price_before: before, price_to: money(row.price) });
  }
  return plan;
};

const main = async () => {
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  const rows = data.products || [];
  // dry-run อ่านอย่างเดียวจริง: ไม่สร้างตาราง ถ้ายังไม่มีตาราง (ยังไม่ deploy) ถือว่ายังไม่มีขนาดลัง
  if (apply) await ensurePurchasePackTable(pool);
  const ids = rows.map((r) => Number(r.id));
  const [products] = await pool.query('SELECT id, name, is_active, default_price FROM products WHERE id IN (?)', [ids]);
  const [packs] = await pool.query('SELECT product_id, pack_size, pack_unit_label FROM product_purchase_packs WHERE product_id IN (?)', [ids])
    .catch((error) => { if (!apply && error?.code === 'ER_NO_SUCH_TABLE') return [[]]; throw error; });
  const plan = planDefaults({ rows, products, packs });
  const count = (key, value) => plan.filter((p) => p[key] === value).length;
  const summary = { mode: apply ? 'APPLY' : 'dry-run', file,
    packs_set: count('pack', 'set') + count('pack', 'overwrite'), packs_kept: count('pack', 'keep_existing'),
    prices_set: count('price', 'set') + count('price', 'overwrite'), prices_kept: count('price', 'keep_existing'),
    skip_ask: count('action', 'skip_ask'), invalid: count('action', 'invalid'), plan };
  if (apply) {
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      for (const row of plan) {
        if (row.action !== 'apply') continue;
        const source = rows.find((r) => Number(r.id) === row.id);
        if (row.pack === 'set' || row.pack === 'overwrite') {
          await conn.query(
            `INSERT INTO product_purchase_packs (product_id, pack_size, pack_unit_label, updated_by) VALUES (?, ?, ?, NULL)
             ON DUPLICATE KEY UPDATE pack_size = VALUES(pack_size), pack_unit_label = VALUES(pack_unit_label)`,
            [row.id, Number(source.pack), source.label || 'ลัง']);
        }
        if (row.price === 'set' || row.price === 'overwrite') {
          await conn.query('UPDATE products SET default_price = ? WHERE id = ?', [money(source.price), row.id]);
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
