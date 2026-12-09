// สโตร์ต้นทางของสินค้า (ระบบสต็อกเครื่องดื่ม 9 ธ.ค. 2569)
//
// กลุ่มสินค้าแบบสโตร์ (เช่น "เครื่องดื่ม(คันคลอง)") มีแผนกต้นทางใน product_group_withdraw_sources
// แผนกนั้นคือที่เก็บสต็อกของสินค้าในกลุ่ม: ซัพมาส่งที่นี่ แล้วสาขาสั่งเบิกจากที่นี่
// สินค้าตัวเดียวผูกได้หลายกลุ่ม (product_group_links) เพื่อให้รายการชุดเดียวใช้ได้ทุกสาขา
// แต่ละสโตร์จึงรับซื้อเข้าได้เฉพาะสินค้าที่ผูกกับกลุ่มที่ตัวเองเป็นต้นทาง

const defaultDb = async () => (await import('../config/database.js')).default;

const positiveId = (value) => {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
};

// SQL fragment: สินค้า ${productAlias} อยู่ในกลุ่มที่แผนก (placeholder ?) เป็นสโตร์ต้นทาง
// ใช้ทั้งกลุ่มหลักของสินค้าและกลุ่มที่ผูกเพิ่ม ต้องส่ง departmentId 2 ครั้งตามลำดับ placeholder
export const stockSourceProductSql = (productAlias = 'p') => `(EXISTS (
    SELECT 1 FROM product_group_withdraw_sources stock_ws
    JOIN product_groups stock_pg ON stock_pg.id = stock_ws.product_group_id AND stock_pg.is_active = true
    WHERE stock_ws.product_group_id = ${productAlias}.product_group_id AND stock_ws.source_department_id = ?)
  OR EXISTS (
    SELECT 1 FROM product_group_links stock_gl
    JOIN product_group_withdraw_sources stock_ws ON stock_ws.product_group_id = stock_gl.product_group_id
    JOIN product_groups stock_pg ON stock_pg.id = stock_gl.product_group_id AND stock_pg.is_active = true
    WHERE stock_gl.product_id = ${productAlias}.id AND stock_ws.source_department_id = ?))`;

// คืน Set ของ product_id ที่แผนกนี้เป็นสโตร์ต้นทาง (เฉพาะสินค้าที่ส่งมา)
export const fetchStockedProductIds = async (db, departmentId, productIds = []) => {
  const department = positiveId(departmentId);
  const ids = [...new Set(productIds.map(positiveId).filter(Boolean))];
  if (!department || ids.length === 0) return new Set();
  const [rows] = await db.query(
    `SELECT p.id FROM products p
     WHERE p.id IN (${ids.map(() => '?').join(',')}) AND ${stockSourceProductSql('p')}`,
    [...ids, department, department]
  );
  return new Set((rows || []).map((row) => Number(row.id)));
};

// กลุ่มที่ใช้บันทึกการรับซื้อเข้าของแผนกนี้: กลุ่มของสินค้าที่แผนกนี้เป็นต้นทาง
// เลือกกลุ่มหลักของสินค้าก่อน แล้วจึงกลุ่มที่ผูกเพิ่ม (กลุ่มเลขน้อยก่อน) ไม่พบคืน null
export const resolveStockGroupForDepartment = async (db, { productId, departmentId }) => {
  const product = positiveId(productId);
  const department = positiveId(departmentId);
  if (!product || !department) return null;
  const [rows] = await db.query(
    `SELECT ws.product_group_id
     FROM product_group_withdraw_sources ws
     JOIN product_groups pg ON pg.id = ws.product_group_id AND pg.is_active = true
     JOIN products p ON p.id = ?
     LEFT JOIN product_group_links gl ON gl.product_id = p.id AND gl.product_group_id = ws.product_group_id
     WHERE ws.source_department_id = ?
       AND (ws.product_group_id = p.product_group_id OR gl.product_id IS NOT NULL)
     ORDER BY (ws.product_group_id = p.product_group_id) DESC, COALESCE(gl.is_primary, 0) DESC, ws.product_group_id
     LIMIT 1`,
    [product, department]
  );
  return rows?.[0] ? Number(rows[0].product_group_id) : null;
};

// ---------------- ขนาดบรรจุตอนซื้อ (ลัง/แพ็ค) ----------------
// แยกจาก product_pack_sizes ของสติกเกอร์ฝ่ายผลิต: ที่นี่คือ "1 ลัง = N หน่วยฐาน" ใช้ตอนนับรับของ
// สต็อกยังเก็บเป็นหน่วยฐานของสินค้าเสมอ (เช่น ขวด/กระป๋อง)

let packTableReady = null;
export const ensurePurchasePackTable = async (db) => {
  if (!packTableReady) {
    packTableReady = db.query(`
      CREATE TABLE IF NOT EXISTS product_purchase_packs (
        product_id INT PRIMARY KEY,
        pack_size DECIMAL(12,3) NOT NULL,
        pack_unit_label VARCHAR(30) NOT NULL DEFAULT 'ลัง',
        updated_by INT NULL,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `).catch((error) => {
      packTableReady = null;
      throw error;
    });
  }
  return packTableReady;
};

const toPack = (row) => ({
  pack_size: Number(row.pack_size),
  pack_unit_label: row.pack_unit_label || 'ลัง'
});

export const getPurchasePackMap = async (db, productIds = []) => {
  const ids = [...new Set(productIds.map(positiveId).filter(Boolean))];
  if (ids.length === 0) return new Map();
  await ensurePurchasePackTable(db);
  const [rows] = await db.query(
    `SELECT product_id, pack_size, pack_unit_label FROM product_purchase_packs
     WHERE product_id IN (${ids.map(() => '?').join(',')})`,
    ids
  );
  return new Map((rows || []).map((row) => [Number(row.product_id), toPack(row)]));
};

export const validatePurchasePack = ({ packSize, packUnitLabel } = {}) => {
  if (packSize === null || packSize === undefined || packSize === '' || Number(packSize) === 0) {
    return { ok: true, pack: null };
  }
  const size = Number(packSize);
  if (!Number.isFinite(size) || size <= 1 || size > 10000 || Math.round(size * 1000) !== size * 1000) {
    return { ok: false, message: 'จำนวนต่อลังต้องมากกว่า 1 และไม่เกิน 10000' };
  }
  const label = String(packUnitLabel ?? 'ลัง').trim().slice(0, 30);
  if (!label) return { ok: false, message: 'กรุณาระบุชื่อหน่วยบรรจุ เช่น ลัง หรือ แพ็ค' };
  return { ok: true, pack: { pack_size: size, pack_unit_label: label } };
};

export const listPurchasePacks = async ({ db } = {}) => {
  db = db || await defaultDb();
  await ensurePurchasePackTable(db);
  const [rows] = await db.query(
    'SELECT product_id, pack_size, pack_unit_label FROM product_purchase_packs ORDER BY product_id'
  );
  return (rows || []).map((row) => ({ product_id: Number(row.product_id), ...toPack(row) }));
};

// pack ว่าง/0 = เลิกใช้ลังของสินค้านี้
export const savePurchasePack = async ({ productId, packSize, packUnitLabel, userId, db } = {}) => {
  db = db || await defaultDb();
  const id = positiveId(productId);
  if (!id) return { status: 'invalid', message: 'สินค้าไม่ถูกต้อง' };
  const checked = validatePurchasePack({ packSize, packUnitLabel });
  if (!checked.ok) return { status: 'invalid', message: checked.message };
  await ensurePurchasePackTable(db);
  const [products] = await db.query('SELECT id FROM products WHERE id = ? LIMIT 1', [id]);
  if (!products?.length) return { status: 'not_found', message: 'ไม่พบสินค้า' };
  if (!checked.pack) {
    await db.query('DELETE FROM product_purchase_packs WHERE product_id = ?', [id]);
    return { status: 'ok', pack: null };
  }
  await db.query(
    `INSERT INTO product_purchase_packs (product_id, pack_size, pack_unit_label, updated_by)
     VALUES (?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE pack_size = VALUES(pack_size), pack_unit_label = VALUES(pack_unit_label),
       updated_by = VALUES(updated_by)`,
    [id, checked.pack.pack_size, checked.pack.pack_unit_label, positiveId(userId)]
  );
  return { status: 'ok', pack: { product_id: id, ...checked.pack } };
};

// รายการสินค้าที่เก็บในสโตร์ (มีกลุ่มที่มีแผนกต้นทาง) พร้อมขนาดลังปัจจุบัน สำหรับหน้าตั้งค่า
// groupId ว่าง = ทุกกลุ่มสโตร์
export const listStockedProductsWithPacks = async ({ groupId = null, db } = {}) => {
  db = db || await defaultDb();
  await ensurePurchasePackTable(db);
  const group = positiveId(groupId);
  const [groups] = await db.query(
    `SELECT pg.id, pg.name, d.name AS source_department_name
     FROM product_group_withdraw_sources ws
     JOIN product_groups pg ON pg.id = ws.product_group_id AND pg.is_active = true
     JOIN departments d ON d.id = ws.source_department_id
     ORDER BY pg.name, pg.id`
  );
  const [rows] = await db.query(
    `SELECT p.id, p.name, u.name AS unit_name, pp.pack_size, pp.pack_unit_label,
       GROUP_CONCAT(DISTINCT sg.name ORDER BY sg.name SEPARATOR ', ') AS group_names
     FROM products p
     LEFT JOIN units u ON u.id = p.unit_id
     LEFT JOIN product_purchase_packs pp ON pp.product_id = p.id
     JOIN (
       SELECT p2.id AS product_id, ws.product_group_id FROM products p2
       JOIN product_group_withdraw_sources ws ON ws.product_group_id = p2.product_group_id
       UNION
       SELECT gl.product_id, ws.product_group_id FROM product_group_links gl
       JOIN product_group_withdraw_sources ws ON ws.product_group_id = gl.product_group_id
     ) stocked ON stocked.product_id = p.id
     JOIN product_groups sg ON sg.id = stocked.product_group_id AND sg.is_active = true
     WHERE p.is_active = true ${group ? 'AND stocked.product_group_id = ?' : ''}
     GROUP BY p.id, p.name, u.name, pp.pack_size, pp.pack_unit_label
     ORDER BY p.name, p.id`,
    group ? [group] : []
  );
  return {
    groups: (groups || []).map((row) => ({ id: Number(row.id), name: row.name, source_department_name: row.source_department_name })),
    products: (rows || []).map((row) => ({
      product_id: Number(row.id),
      name: row.name,
      unit_name: row.unit_name || '',
      group_names: row.group_names || '',
      pack: row.pack_size == null ? null : toPack(row)
    }))
  };
};

// ---------------- ใบรับเบิกภายใน (2026-12-09) ----------------
// ใบรับของกลุ่มสินค้าภายใน (product_groups.is_internal) ที่แผนกผู้รับไม่ใช่สโตร์ต้นทางของกลุ่ม
// = ย้ายของจากสโตร์/ครัวผลิตของเราเอง ไม่มีบิลซัพ ไม่เป็นเจ้าหนี้ จึงไม่ขอบิลและไม่รอราคาให้บัญชี
// (สโตร์รับกลุ่มของตัวเองจากซัพ = ซื้อเข้า ยังเป็นใบรับปกติ)
export const internalTransferDocSql = (alias = 'rd') => `EXISTS (
    SELECT 1 FROM product_groups itg
    JOIN product_group_withdraw_sources itws ON itws.product_group_id = itg.id
    WHERE itg.id = ${alias}.product_group_id AND COALESCE(itg.is_internal, 0) = 1
      AND itws.source_department_id <> COALESCE(${alias}.department_id, 0))`;

// คืน true/false; อ่านไม่ได้ (ตารางเก่า/ทดสอบ) = false เพื่อคงพฤติกรรมเดิม (ใบรับปกติ)
export const isInternalTransferDocument = async (db, documentId) => {
  const id = positiveId(documentId);
  if (!id) return false;
  try {
    const [rows] = await db.query(
      `SELECT ${internalTransferDocSql('rd')} AS internal_transfer FROM receiving_documents rd WHERE rd.id = ?`, [id]);
    return Boolean(Number(rows?.[0]?.internal_transfer));
  } catch (error) {
    console.error('[receiving] internal transfer check failed', error?.message || error);
    return false;
  }
};
