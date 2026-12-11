// ยกเลิกรายการแปรรูป: คืนวัตถุดิบที่ตัดไป + เอาสินค้าที่ผลิตออก ในครั้งเดียว
// - ลบแถว ledger ของ reference_id นั้นทั้งชุด แล้ว reflow ยอดทุกสินค้าที่แตะ (รายงานผลิต/สูตร/สติกเกอร์จะไม่เห็นรายการนี้อีก)
// - เก็บสำเนาแถวเดิมทั้งหมดไว้ใน production_transform_cancellations (ใคร/เมื่อไร/อะไร) กู้คืนได้
// - ห้ามยกเลิกถ้าสติกเกอร์ของล็อตนี้ถูกยิงจัดของแล้ว (production_packing_scans.transaction_id)
// ลำดับล็อกตามมาตรฐาน INV-03: inventory_balance ก่อน แล้วค่อยแถว ledger
import { lockBalanceRow } from './inventory-balance-lock.js';

// โหลด pool/inventory.model เมื่อใช้จริง (import ตอนโหลดไฟล์จะเปิด connection ค้างและทำให้เทสต์ไม่จบ)
const defaultPool = async () => (await import('../config/database.js')).default;
const recalculateLedgerForPairs = async (...args) =>
  (await import('./inventory.model.js')).recalculateLedgerForPairs(...args);

const fail = (statusCode, message, code) => {
  const error = new Error(message);
  error.statusCode = statusCode;
  if (code) error.code = code;
  return error;
};

const isMissingTable = (error) => error?.code === 'ER_NO_SUCH_TABLE' || error?.errno === 1146;

let cancellationTableEnsured = false;
export const ensureCancellationTable = async (db) => {
  if (cancellationTableEnsured) return;
  await db.query(`
    CREATE TABLE IF NOT EXISTS production_transform_cancellations (
      id INT PRIMARY KEY AUTO_INCREMENT,
      reference_id VARCHAR(100) NOT NULL,
      output_transaction_id INT NOT NULL,
      department_id INT NOT NULL,
      output_product_id INT NOT NULL,
      output_quantity DECIMAL(10,2) NOT NULL,
      produced_at TIMESTAMP NULL,
      produced_by INT NULL,
      rows_snapshot LONGTEXT NOT NULL,
      cancelled_by INT NULL,
      cancelled_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_ptc_output_tx (output_transaction_id),
      INDEX idx_ptc_dept_produced (department_id, produced_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  cancellationTableEnsured = true;
};

export const resetCancellationTableCacheForTest = () => {
  cancellationTableEnsured = false;
};

const ROW_COLUMNS = `it.id, it.reference_id, it.product_id, it.department_id, it.transaction_type,
  it.quantity, it.balance_before, it.balance_after, it.reference_type, it.notes,
  it.created_by, it.created_at`;

// อ่านชุดแถวของรายการแปรรูปจากเลขแถวรับเข้า (แถวที่หน้าประวัติแสดง) พร้อมตรวจสิทธิ์/สภาพ
const loadTransformGroup = async (db, { transactionId, userDepartmentId, isAdmin, forUpdate = false }) => {
  const normalizedId = Number(transactionId);
  if (!Number.isInteger(normalizedId) || normalizedId <= 0) {
    throw fail(400, 'เลขรายการไม่ถูกต้อง');
  }

  const [targetRows] = await db.query(
    `SELECT ${ROW_COLUMNS} FROM inventory_transactions it WHERE it.id = ? LIMIT 1`,
    [normalizedId]
  );
  const target = targetRows?.[0];
  if (!target) {
    const [cancelled] = await db.query(
      'SELECT id FROM production_transform_cancellations WHERE output_transaction_id = ? LIMIT 1',
      [normalizedId]
    ).catch((error) => (isMissingTable(error) ? [[]] : Promise.reject(error)));
    if (cancelled?.length) throw fail(409, 'รายการนี้ถูกยกเลิกไปแล้ว', 'ALREADY_CANCELLED');
    throw fail(404, 'ไม่พบรายการแปรรูปนี้');
  }
  if (
    target.reference_type !== 'production_transform' ||
    target.transaction_type !== 'receive' ||
    !(Number(target.quantity) > 0)
  ) {
    throw fail(400, 'ยกเลิกได้เฉพาะรายการรับเข้าจากการแปรรูป');
  }

  const deptId = Number(userDepartmentId);
  if (!isAdmin && Number.isFinite(deptId) && deptId !== Number(target.department_id)) {
    throw fail(403, 'ไม่สามารถยกเลิกรายการของแผนกอื่นได้');
  }

  const [groupRows] = await db.query(
    `SELECT ${ROW_COLUMNS}
       FROM inventory_transactions it
      WHERE it.reference_type = 'production_transform'
        AND it.reference_id = ?
        AND it.department_id = ?
      ORDER BY it.id ASC${forUpdate ? '\n      FOR UPDATE' : ''}`,
    [target.reference_id, target.department_id]
  );
  const rows = groupRows || [];

  // reference_id = PRD-<เวลา ms> ถ้าชนกันจะมีสินค้าผลิตได้มากกว่า 1 ตัวในชุด แยกไม่ได้ว่าวัตถุดิบเป็นของตัวไหน
  const outputs = rows.filter((row) => Number(row.quantity) > 0);
  if (outputs.length !== 1 || Number(outputs[0].id) !== normalizedId) {
    throw fail(409, 'รายการนี้ผูกกับการแปรรูปอื่น ยกเลิกเองไม่ได้ กรุณาแจ้งแอดมิน', 'AMBIGUOUS_REFERENCE');
  }

  return { target, rows, ingredients: rows.filter((row) => Number(row.quantity) < 0) };
};

const countPackingScans = async (db, transactionId) => {
  try {
    const [rows] = await db.query(
      'SELECT COUNT(*) AS total FROM production_packing_scans WHERE transaction_id = ?',
      [transactionId]
    );
    return Number(rows?.[0]?.total || 0);
  } catch (error) {
    if (isMissingTable(error)) return 0;
    throw error;
  }
};

const describeProducts = async (db, productIds) => {
  if (productIds.length === 0) return new Map();
  const [rows] = await db.query(
    `SELECT p.id, p.name, p.code, COALESCE(u.abbreviation, u.name, '') AS unit_label
       FROM products p
       LEFT JOIN units u ON u.id = p.unit_id
      WHERE p.id IN (${productIds.map(() => '?').join(', ')})`,
    productIds
  );
  return new Map((rows || []).map((row) => [Number(row.id), row]));
};

const buildSummary = (group, products, packedScans) => {
  const describe = (row) => {
    const product = products.get(Number(row.product_id)) || {};
    return {
      product_id: Number(row.product_id),
      product_name: product.name || `#${row.product_id}`,
      product_code: product.code || null,
      unit_label: product.unit_label || '',
      quantity: Math.abs(Number(row.quantity))
    };
  };
  return {
    transaction_id: Number(group.target.id),
    reference_id: group.target.reference_id,
    department_id: Number(group.target.department_id),
    produced_at: group.target.created_at,
    output: describe(group.target),
    ingredients: group.ingredients.map(describe),
    packed_scans: packedScans,
    can_cancel: packedScans === 0
  };
};

// พรีวิวก่อนยกเลิก: จะเอาอะไรออก/คืนอะไร และยกเลิกได้ไหม
export const previewProductionTransformCancel = async ({ transactionId, userDepartmentId, isAdmin = false, db } = {}) => {
  db = db || await defaultPool();
  const group = await loadTransformGroup(db, { transactionId, userDepartmentId, isAdmin });
  const packedScans = await countPackingScans(db, Number(group.target.id));
  const products = await describeProducts(db, [...new Set(group.rows.map((row) => Number(row.product_id)))]);
  return buildSummary(group, products, packedScans);
};

export const cancelProductionTransform = async ({
  transactionId,
  userId = null,
  userDepartmentId = null,
  isAdmin = false,
  db,
  recalculatePairs = recalculateLedgerForPairs
} = {}) => {
  const pool = db || await defaultPool();
  await ensureCancellationTable(pool);

  const connection = typeof pool.getConnection === 'function' ? await pool.getConnection() : pool;
  try {
    await connection.beginTransaction();

    // อ่านชุดแถวก่อน (ไม่ล็อก) เพื่อรู้ว่าต้องล็อกยอดคงเหลือคู่ไหน แล้วล็อก balance ตามลำดับคงที่
    const preview = await loadTransformGroup(connection, { transactionId, userDepartmentId, isAdmin });
    const departmentId = Number(preview.target.department_id);
    const productIds = [...new Set(preview.rows.map((row) => Number(row.product_id)))].sort((a, b) => a - b);
    for (const productId of productIds) {
      await lockBalanceRow(connection, productId, departmentId);
    }

    // ล็อกแถว ledger แล้วตรวจซ้ำว่าชุดไม่เปลี่ยนระหว่างนั้น (กันกดยกเลิกพร้อมกันสองเครื่อง)
    const group = await loadTransformGroup(connection, { transactionId, userDepartmentId, isAdmin, forUpdate: true });
    const sameIds = group.rows.map((row) => Number(row.id)).join(',') === preview.rows.map((row) => Number(row.id)).join(',');
    if (!sameIds) throw fail(409, 'รายการนี้เพิ่งถูกแก้ไข กรุณาลองใหม่', 'CHANGED');

    const packedScans = await countPackingScans(connection, Number(group.target.id));
    if (packedScans > 0) {
      throw fail(409, `สติกเกอร์ล็อตนี้ถูกยิงจัดของไปแล้ว ${packedScans} ดวง ยกเลิกไม่ได้`, 'ALREADY_PACKED');
    }

    const products = await describeProducts(connection, productIds);
    const summary = buildSummary(group, products, packedScans);

    await connection.query(
      `INSERT INTO production_transform_cancellations
        (reference_id, output_transaction_id, department_id, output_product_id, output_quantity,
         produced_at, produced_by, rows_snapshot, cancelled_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        group.target.reference_id,
        Number(group.target.id),
        departmentId,
        Number(group.target.product_id),
        Number(group.target.quantity),
        group.target.created_at || null,
        group.target.created_by || null,
        JSON.stringify(group.rows),
        userId || null
      ]
    );

    const ids = group.rows.map((row) => Number(row.id));
    await connection.query(
      `DELETE FROM inventory_transactions WHERE id IN (${ids.map(() => '?').join(', ')})`,
      ids
    );

    const balances = await recalculatePairs(
      connection,
      productIds.map((productId) => ({ productId, departmentId }))
    );

    await connection.commit();

    const balanceOf = (productId) => {
      const value = balances?.get?.(`${productId}|${departmentId}`)?.quantity;
      return value === undefined ? null : Number(value);
    };
    return {
      ...summary,
      can_cancel: true,
      output: { ...summary.output, balance_after: balanceOf(summary.output.product_id) },
      ingredients: summary.ingredients.map((row) => ({ ...row, balance_after: balanceOf(row.product_id) }))
    };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    if (connection !== pool && typeof connection.release === 'function') connection.release();
  }
};

// รายการที่ถูกยกเลิกในวันผลิตที่เลือก (แสดงจาง ๆ ในหน้าประวัติ ให้รู้ว่าหายไปเพราะอะไร)
export const listProductionTransformCancellations = async ({ departmentId, startUtc, endUtcExclusive, db } = {}) => {
  db = db || await defaultPool();
  const params = [];
  let where = '1 = 1';
  if (Number.isFinite(Number(departmentId)) && departmentId !== null && departmentId !== undefined) {
    where += ' AND c.department_id = ?';
    params.push(Number(departmentId));
  }
  if (startUtc) {
    where += ' AND c.produced_at >= ?';
    params.push(startUtc);
  }
  if (endUtcExclusive) {
    where += ' AND c.produced_at < ?';
    params.push(endUtcExclusive);
  }
  try {
    const [rows] = await db.query(
      `SELECT c.id, c.reference_id, c.output_transaction_id, c.department_id, c.output_product_id,
              c.output_quantity, c.produced_at, c.cancelled_at,
              p.name AS product_name, p.code AS product_code,
              COALESCE(u.abbreviation, u.name, '') AS unit_label,
              cu.name AS cancelled_by_name
         FROM production_transform_cancellations c
         LEFT JOIN products p ON p.id = c.output_product_id
         LEFT JOIN units u ON u.id = p.unit_id
         LEFT JOIN users cu ON cu.id = c.cancelled_by
        WHERE ${where}
        ORDER BY c.cancelled_at DESC, c.id DESC
        LIMIT 100`,
      params
    );
    return rows || [];
  } catch (error) {
    if (isMissingTable(error)) return [];
    throw error;
  }
};
