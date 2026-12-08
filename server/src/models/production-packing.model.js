// จัดของตามใบสั่ง (ครัวกลาง → สาขา): สแกนสติกเกอร์แปรรูปเทียบกับใบส่งสินค้าของสาขาในวันนั้น
// รุ่นแรก: ตรวจหยิบถูก/ครบ + เก็บว่าสติกเกอร์ (ล็อต) ดวงไหนไปสาขาไหน — ยังไม่เปลี่ยนการตัดสต็อก
// (สต็อกครัวกลางยังถูกตัดตอนสาขารับของเหมือนเดิม)
import {
  ensureTransformStickerTables,
  findTransformSticker,
  findWithdrawnSticker,
  getLotAgeDays,
  getStickerMaxAgeDays,
  getStickerStartDate,
  isBeforeStickerStart,
  isDuplicateKeyError
} from './transform-sticker.model.js';
import { getPackSizeMap } from './product-pack-size.model.js';
import { decodeTransformStickerCode } from '../utils/transform-sticker-code.js';

// กลุ่มสินค้าครัวกลางที่หน้าคำสั่งซื้อใช้ (ตรงกับ PRODUCTION_SUPPLIER_ID ใน client OrderHistory.jsx)
export const DEFAULT_PRODUCTION_GROUP_IDS = [8];
// สาขาที่ไม่พิมพ์ใบส่งสินค้า (ตรงกับ HIDDEN_BRANCHES_IN_PRINT)
const HIDDEN_BRANCH_NAMES = new Set(['สาขาส่วนกลาง']);
const normalizeName = (value) => String(value || '').replace(/\s+/g, '').trim();

const round = (value) => Math.round(Number(value || 0) * 1000) / 1000;

// โหลด pool / admin model เมื่อใช้จริง (import ตอนโหลดไฟล์เปิด connection ค้าง ทำให้เทสต์ไม่จบ)
const defaultDb = async () => (await import('../config/database.js')).default;
const defaultGetOrderItems = async (...args) => (await import('./admin.model.js')).getOrderItemsByDate(...args);

let tablesEnsured = null;
export const ensureProductionPackingTables = async (db) => {
  if (!tablesEnsured) {
    tablesEnsured = (async () => {
      await db.query(`
        CREATE TABLE IF NOT EXISTS production_packing_scans (
          id INT PRIMARY KEY AUTO_INCREMENT,
          pack_date DATE NOT NULL,
          branch_id INT NOT NULL,
          product_id INT NOT NULL,
          quantity DECIMAL(12,3) NOT NULL,
          source VARCHAR(10) NOT NULL DEFAULT 'scan',
          sticker_code VARCHAR(20) NULL,
          transaction_id INT NULL,
          created_by INT NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          UNIQUE KEY uq_packing_sticker (sticker_code),
          INDEX idx_packing_date_branch (pack_date, branch_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);
      await db.query(`
        CREATE TABLE IF NOT EXISTS production_packing_status (
          pack_date DATE NOT NULL,
          branch_id INT NOT NULL,
          packed_by INT NULL,
          packed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY (pack_date, branch_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);
      // ยอดที่เกินใบสั่งของรายการนี้ (ยืนยัน "ส่งเกิน" แล้ว) — คอลัมน์เพิ่ม 1 ธ.ค. 2026 สำหรับตารางที่มีอยู่แล้วบน Production
      const [overColumn] = await db.query("SHOW COLUMNS FROM production_packing_scans LIKE 'over_quantity'");
      if (!overColumn?.length) {
        await db.query('ALTER TABLE production_packing_scans ADD COLUMN over_quantity DECIMAL(12,3) NOT NULL DEFAULT 0');
      }
      // ลบรายการจัดของ = ย้ายมาเก็บที่นี่ (ใคร/เมื่อไร/ดวงไหน) แทนการลบทิ้ง; reason: remove | move
      await db.query(`
        CREATE TABLE IF NOT EXISTS production_packing_removed (
          id INT PRIMARY KEY AUTO_INCREMENT,
          scan_id INT NOT NULL,
          pack_date DATE NOT NULL,
          branch_id INT NOT NULL,
          product_id INT NOT NULL,
          quantity DECIMAL(12,3) NOT NULL,
          source VARCHAR(10) NOT NULL,
          sticker_code VARCHAR(20) NULL,
          transaction_id INT NULL,
          over_quantity DECIMAL(12,3) NOT NULL DEFAULT 0,
          created_by INT NULL,
          created_at TIMESTAMP NULL,
          reason VARCHAR(10) NOT NULL DEFAULT 'remove',
          moved_to_branch_id INT NULL,
          removed_by INT NULL,
          removed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          INDEX idx_packing_removed_date_branch (pack_date, branch_id),
          INDEX idx_packing_removed_sticker (sticker_code)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);
      await ensureTransformStickerTables(db);
    })().catch((error) => {
      tablesEnsured = null;
      throw error;
    });
  }
  return tablesEnsured;
};

export const isValidPackDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(String(value || ''));

// รวมรายการสั่งต่อ (สาขา, สินค้า) แบบเดียวกับใบส่งสินค้า
export const buildBranchLines = (orderItems = []) => {
  const branches = new Map();
  for (const item of orderItems) {
    if (HIDDEN_BRANCH_NAMES.has(normalizeName(item.branch_name))) continue;
    const branchId = Number(item.branch_id);
    const productId = Number(item.product_id);
    if (!Number.isFinite(branchId) || !Number.isFinite(productId)) continue;
    if (!branches.has(branchId)) {
      branches.set(branchId, { branch_id: branchId, branch_name: item.branch_name, lines: new Map() });
    }
    const lines = branches.get(branchId).lines;
    const line = lines.get(productId) || {
      product_id: productId,
      product_name: item.product_name,
      product_code: item.product_code,
      unit: item.unit_abbr || item.unit_name || '',
      ordered: 0,
      departments: new Set()
    };
    line.ordered = round(line.ordered + Number(item.quantity || 0));
    if (item.department_name) line.departments.add(item.department_name);
    lines.set(productId, line);
  }
  return [...branches.values()].map((branch) => ({
    branch_id: branch.branch_id,
    branch_name: branch.branch_name,
    lines: [...branch.lines.values()]
      .map((line) => ({ ...line, departments: [...line.departments] }))
      .sort((a, b) => String(a.product_name).localeCompare(String(b.product_name), 'th'))
  }));
};

// ใบสั่งของวันนั้นดึงด้วย query หนัก (~0.13 วิ ในเครื่อง) — จำไว้สั้น ๆ ไม่ต้องดึงทุกครั้งที่กด/สแกน
// ใบสั่งที่สาขาแก้ระหว่างจัดของจะเห็นภายใน LINES_CACHE_MS
export const LINES_CACHE_MS = 15_000;
const linesCache = new Map(); // getOrderItems → Map(key → { at, promise })

export const clearPackingLinesCache = () => linesCache.clear();

export const loadPackingOrderLines = async ({ date, groupIds, getOrderItems = defaultGetOrderItems, now = Date.now() }) => {
  // ไม่มีกลุ่ม = ไม่มีสิทธิ์เห็นใบสั่งใด ๆ (ห้ามส่ง [] เพราะ getOrderItemsByDate จะคืนทุกกลุ่ม)
  if (!Array.isArray(groupIds) || groupIds.length === 0) return [];
  const key = `${date}|${[...groupIds].map(Number).sort((a, b) => a - b).join(',')}`;
  let byKey = linesCache.get(getOrderItems);
  if (!byKey) {
    byKey = new Map();
    linesCache.set(getOrderItems, byKey);
  }
  const cached = byKey.get(key);
  if (cached && now - cached.at < LINES_CACHE_MS) return cached.promise;
  const promise = getOrderItems(date, [], groupIds).then(buildBranchLines);
  byKey.set(key, { at: now, promise });
  promise.catch(() => byKey.delete(key));
  return promise;
};

const loadPacked = async (db, date, branchId = null) => {
  const params = [date];
  let branchFilter = '';
  if (branchId !== null) {
    branchFilter = 'AND branch_id = ?';
    params.push(branchId);
  }
  const [rows] = await db.query(
    `SELECT id, branch_id, product_id, quantity, source, sticker_code, over_quantity, created_at
       FROM production_packing_scans
      WHERE pack_date = ? ${branchFilter}
      ORDER BY id`,
    params
  );
  return rows || [];
};

const loadStatuses = async (db, date) => {
  const [rows] = await db.query(
    'SELECT branch_id, packed_by, packed_at FROM production_packing_status WHERE pack_date = ?',
    [date]
  );
  return new Map((rows || []).map((row) => [Number(row.branch_id), row]));
};

const attachPacked = (branch, packedRows, status) => {
  const byProduct = new Map();
  // ยอดที่ "กดเอง" (ไม่ได้ยิงสติกเกอร์) ต่อสินค้า: ให้หัวหน้าเห็นว่าบรรทัดไหนไม่ได้ผ่านการยิง
  const manualByProduct = new Map();
  for (const row of packedRows) {
    if (Number(row.branch_id) !== branch.branch_id) continue;
    const key = Number(row.product_id);
    byProduct.set(key, round((byProduct.get(key) || 0) + Number(row.quantity || 0)));
    if (!row.sticker_code) manualByProduct.set(key, round((manualByProduct.get(key) || 0) + Number(row.quantity || 0)));
  }
  const manualOf = (productId) => Math.max(0, manualByProduct.get(productId) || 0);
  const lines = branch.lines.map((line) => ({ ...line, packed: byProduct.get(line.product_id) || 0, manual: manualOf(line.product_id) }));
  // สแกนสินค้าที่ไม่อยู่ในใบสั่งไม่ได้ จึงไม่มีบรรทัดเกิน; แต่ถ้าใบสั่งถูกแก้ทีหลัง ให้เห็นของที่จัดไปแล้ว
  for (const [productId, packed] of byProduct) {
    if (!lines.some((line) => line.product_id === productId) && packed > 0) {
      lines.push({ product_id: productId, product_name: `สินค้า #${productId}`, unit: '', ordered: 0, packed, manual: manualOf(productId), departments: [], removed: true });
    }
  }
  const orderedTotal = round(lines.reduce((sum, line) => sum + line.ordered, 0));
  const packedTotal = round(lines.reduce((sum, line) => sum + Math.min(line.packed, line.ordered), 0));
  const missingLines = lines.filter((line) => line.ordered > 0 && line.packed < line.ordered - 0.0005).length;
  return {
    branch_id: branch.branch_id,
    branch_name: branch.branch_name,
    lines: lines.map((line) => ({ ...line, over: round(Math.max(0, line.packed - line.ordered)) })),
    ordered_total: orderedTotal,
    packed_total: packedTotal,
    complete_lines: lines.filter((line) => line.ordered > 0 && line.packed >= line.ordered).length,
    line_count: lines.filter((line) => line.ordered > 0).length,
    over_lines: lines.filter((line) => line.packed > line.ordered + 0.0005).length,
    manual_lines: lines.filter((line) => line.manual > 0.0005).length,
    packed_at: status?.packed_at || null,
    // กด "จัดเสร็จ" แล้วแต่ใบสั่งเปลี่ยน/ยังขาด → ให้หน้ารวมขึ้น "มีของเพิ่ม" แทน "จัดเสร็จ"
    needs_more: Boolean(status?.packed_at) && missingLines > 0
  };
};

export const getPackingOverview = async ({ date, groupIds, db, getOrderItems = defaultGetOrderItems }) => {
  db = db || await defaultDb();
  await ensureProductionPackingTables(db);
  const [branches, packed, statuses] = await Promise.all([
    loadPackingOrderLines({ date, groupIds, getOrderItems }),
    loadPacked(db, date),
    loadStatuses(db, date)
  ]);
  return branches
    .map((branch) => attachPacked(branch, packed, statuses.get(branch.branch_id)))
    .sort((a, b) => String(a.branch_name).localeCompare(String(b.branch_name), 'th'));
};

export const getBranchPacking = async ({ date, branchId, groupIds, db, getOrderItems = defaultGetOrderItems }) => {
  db = db || await defaultDb();
  await ensureProductionPackingTables(db);
  const branches = await loadPackingOrderLines({ date, groupIds, getOrderItems });
  const branch = branches.find((row) => row.branch_id === Number(branchId));
  if (!branch) return null;
  const [packed, statuses, packs] = await Promise.all([
    loadPacked(db, date, branch.branch_id),
    loadStatuses(db, date),
    getPackSizeMap(branch.lines.map((line) => line.product_id), { db })
  ]);
  const result = attachPacked(branch, packed, statuses.get(branch.branch_id));
  // แพ็ค: ให้หน้าจัดของบอกจำนวนถุง เช่น 10/15 ตัว · 2/3 ถุง
  result.lines = result.lines.map((line) => {
    const pack = packs.get(line.product_id);
    return pack ? { ...line, pack_size: pack.pack_size, pack_unit_label: pack.pack_unit_label } : line;
  });
  const names = new Map(result.lines.map((line) => [line.product_id, line]));
  result.entries = packed
    .slice()
    .reverse()
    .map((row) => ({
      id: Number(row.id),
      product_id: Number(row.product_id),
      product_name: names.get(Number(row.product_id))?.product_name || '',
      unit: names.get(Number(row.product_id))?.unit || '',
      quantity: Number(row.quantity),
      source: row.source,
      sticker_code: row.sticker_code,
      over_quantity: Number(row.over_quantity || 0),
      created_at: row.created_at
    }));
  return result;
};


const EPS = 0.0005;

// ---------- ล็อกกันสองเครื่องทำพร้อมกัน ----------
// ลำดับล็อกคงที่ทุกเส้นทาง: แถวล็อตแปรรูป (inventory_transactions) → สาขา (branches, เรียง id)
// แก้จำนวนแปรรูปและบันทึกใบเบิกล็อกแถวล็อตเดียวกัน จึงไม่ชนกับการยิงดวงเดียวกันพร้อมกัน
export const withPackingLocks = async (db, { transactionIds = [], branchIds = [] }, work) => {
  if (typeof db?.getConnection !== 'function') throw new Error('packing needs a pooled connection');
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    for (const id of [...new Set(transactionIds.map(Number))].filter((v) => v > 0).sort((a, b) => a - b)) {
      await connection.query('SELECT id FROM inventory_transactions WHERE id = ? FOR UPDATE', [id]);
    }
    for (const id of [...new Set(branchIds.map(Number))].filter((v) => v > 0).sort((a, b) => a - b)) {
      await connection.query('SELECT id FROM branches WHERE id = ? FOR UPDATE', [id]);
    }
    const result = await work(connection);
    await connection.commit();
    return result;
  } catch (error) {
    try { await connection.rollback(); } catch { /* ignore */ }
    throw error;
  } finally {
    connection.release?.();
  }
};

const isBranchPacked = async (db, date, branchId) => {
  const [rows] = await db.query(
    'SELECT branch_id, packed_at FROM production_packing_status WHERE pack_date = ? AND branch_id = ? LIMIT 1',
    [date, Number(branchId)]
  );
  return Boolean(rows?.[0]);
};

const sumLinePacked = async (db, date, branchId, productId) => {
  const rows = await loadPacked(db, date, Number(branchId));
  let packed = 0;
  let stickers = 0;
  for (const row of rows) {
    if (Number(row.product_id) !== Number(productId)) continue;
    packed += Number(row.quantity || 0);
    if (row.sticker_code) stickers += Number(row.quantity || 0);
  }
  return { packed: round(packed), sticker_quantity: round(stickers) };
};

// ดวงนี้จัดไปสาขาไหนแล้ว (ดวงหนึ่งจัดได้สาขาเดียว)
export const findPackedSticker = async (db, code) => {
  const [rows] = await db.query(
    `SELECT s.id, s.pack_date, s.branch_id, s.product_id, s.quantity, b.name AS branch_name
       FROM production_packing_scans s
       LEFT JOIN branches b ON b.id = s.branch_id
      WHERE s.sticker_code = ?
      LIMIT 1`,
    [String(code)]
  );
  const row = rows?.[0];
  return row
    ? {
      entry_id: Number(row.id),
      pack_date: row.pack_date,
      branch_id: Number(row.branch_id),
      branch_name: row.branch_name || null,
      product_id: Number(row.product_id),
      quantity: Number(row.quantity)
    }
    : null;
};

// ยอดเกินที่รายการนี้ทำให้เกิด (บันทึกไว้กับแถว)
const overAdded = (packedBefore, packedAfter, ordered) =>
  round(Math.max(0, Math.max(0, packedAfter - ordered) - Math.max(0, packedBefore - ordered)));

const archiveEntry = async (connection, row, { reason, userId, movedToBranchId = null }) => {
  await connection.query(
    `INSERT INTO production_packing_removed
       (scan_id, pack_date, branch_id, product_id, quantity, source, sticker_code, transaction_id,
        over_quantity, created_by, created_at, reason, moved_to_branch_id, removed_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      Number(row.id), row.pack_date, Number(row.branch_id), Number(row.product_id), Number(row.quantity),
      row.source || 'scan', row.sticker_code || null, row.transaction_id ?? null, Number(row.over_quantity || 0),
      row.created_by ?? null, row.created_at ?? null, reason, movedToBranchId, userId || null
    ]
  );
  await connection.query('DELETE FROM production_packing_scans WHERE id = ?', [Number(row.id)]);
};

// สาขาที่สั่งสินค้านี้ในวันนั้น (ให้จอบอกว่าดวงนี้ควรไปสาขาไหน)
const branchesOrdering = async (db, date, branches, productId) => {
  const ordering = branches
    .map((branch) => ({ branch, line: branch.lines.find((row) => row.product_id === Number(productId)) }))
    .filter((entry) => entry.line && entry.line.ordered > 0);
  if (ordering.length === 0) return [];
  const [rows] = await db.query(
    `SELECT branch_id, SUM(quantity) AS packed
       FROM production_packing_scans
      WHERE pack_date = ? AND product_id = ?
      GROUP BY branch_id`,
    [date, Number(productId)]
  );
  const packedBy = new Map((rows || []).map((row) => [Number(row.branch_id), round(row.packed)]));
  return ordering
    .map(({ branch, line }) => ({
      branch_id: branch.branch_id,
      branch_name: branch.branch_name,
      ordered: line.ordered,
      packed: packedBy.get(branch.branch_id) || 0
    }))
    .sort((a, b) => String(a.branch_name).localeCompare(String(b.branch_name), 'th'));
};

// สแกนสติกเกอร์ 1 ดวงเข้าสาขา
// status: ok / invalid / not_found / beyond_batch / before_start / withdrawn / duplicate / not_in_order / branch_packed / old_lot / over
// allowOver = ยืนยัน "ส่งเกิน", allowOld = ยืนยัน "ล็อตเก่า", move = ย้ายดวงจากสาขาอื่นมาสาขานี้ในคำขอเดียว
export const scanStickerForBranch = async ({
  date, branchId, code, userId, groupIds, db,
  allowOver = false, allowOld = false, move = false,
  getOrderItems = defaultGetOrderItems,
  findSticker = findTransformSticker,
  maxAgeDays = getStickerMaxAgeDays(),
  startDate = getStickerStartDate()
}) => {
  db = db || await defaultDb();
  await ensureProductionPackingTables(db);
  const decoded = decodeTransformStickerCode(code);
  if (!decoded) return { status: 'invalid' };

  const branches = await loadPackingOrderLines({ date, groupIds, getOrderItems });
  const branch = branches.find((row) => row.branch_id === Number(branchId));

  // ย้ายดวง: อ่านสาขาที่ถือดวงก่อน เพื่อล็อกทั้งสองสาขาตามลำดับ แล้วตรวจซ้ำในล็อก
  const holderBefore = move ? await findPackedSticker(db, decoded.code) : null;
  const lockBranches = [Number(branchId)];
  if (holderBefore && holderBefore.branch_id !== Number(branchId)) lockBranches.push(holderBefore.branch_id);

  return withPackingLocks(db, { transactionIds: [decoded.transactionId], branchIds: lockBranches }, async (conn) => {
    const found = await findSticker(decoded.code, { db: conn });
    if (found.status === 'invalid') return { status: 'invalid' };
    if (found.status !== 'ok') return { status: 'not_found' };
    const sticker = found.sticker;
    if (sticker.sequence_valid === false) {
      return { status: 'beyond_batch', sticker, copies: sticker.copies ?? null };
    }
    // ล็อตก่อนวันเริ่มใช้สติกเกอร์: ยิงไม่ได้ ให้นับมือ (กดเอง)
    if (isBeforeStickerStart(sticker.produced_at, startDate)) {
      return { status: 'before_start', sticker, start_date: startDate };
    }

    const withdrawn = await findWithdrawnSticker(conn, sticker.code);
    if (withdrawn) return { status: 'withdrawn', sticker, withdrawal: withdrawn };

    const holder = await findPackedSticker(conn, sticker.code);
    const moving = Boolean(move && holder && holder.branch_id !== Number(branchId));
    if (holder && !moving) {
      return {
        status: 'duplicate',
        sticker,
        packed_to: holder.branch_name,
        packed_to_branch_id: holder.branch_id,
        packed_date: holder.pack_date,
        entry_id: holder.entry_id,
        same_branch: holder.branch_id === Number(branchId)
      };
    }
    if (moving && holder.branch_id !== holderBefore?.branch_id) {
      // ดวงถูกย้ายไปที่อื่นระหว่างทาง: ให้ยิงใหม่
      return { status: 'duplicate', sticker, packed_to: holder.branch_name, packed_to_branch_id: holder.branch_id, packed_date: holder.pack_date, entry_id: holder.entry_id, same_branch: false };
    }

    const line = branch?.lines.find((row) => row.product_id === sticker.product_id);
    if (!line) {
      return { status: 'not_in_order', sticker, ordered_by: await branchesOrdering(conn, date, branches, sticker.product_id) };
    }

    if (await isBranchPacked(conn, date, branch.branch_id)) {
      return { status: 'branch_packed', sticker, branch_id: branch.branch_id, branch_name: branch.branch_name };
    }
    if (moving && await isBranchPacked(conn, holder.pack_date, holder.branch_id)) {
      return { status: 'branch_packed', sticker, branch_id: holder.branch_id, branch_name: holder.branch_name };
    }

    const ageDays = getLotAgeDays(sticker.produced_at, date);
    if (!allowOld && ageDays !== null && ageDays > maxAgeDays) {
      return { status: 'old_lot', sticker, age_days: ageDays, max_age_days: maxAgeDays };
    }

    const { packed, sticker_quantity: stickerQuantity } = await sumLinePacked(conn, date, branch.branch_id, line.product_id);
    const manual = round(Math.max(0, packed - stickerQuantity));
    const quantity = Number(sticker.quantity_per_sticker) > 0 ? Number(sticker.quantity_per_sticker) : 1;
    const after = round(packed + quantity);
    if (!allowOver && after > line.ordered + EPS) {
      return { status: 'over', sticker, quantity, over_by: round(after - line.ordered), line: { ...line, packed } };
    }

    if (moving) {
      const [holderRows] = await conn.query('SELECT * FROM production_packing_scans WHERE id = ? LIMIT 1', [holder.entry_id]);
      if (holderRows?.[0]) {
        await archiveEntry(conn, holderRows[0], { reason: 'move', userId, movedToBranchId: branch.branch_id });
      }
    }

    const overQuantity = overAdded(packed, after, line.ordered);
    let inserted;
    try {
      [inserted] = await conn.query(
        `INSERT INTO production_packing_scans
           (pack_date, branch_id, product_id, quantity, source, sticker_code, transaction_id, created_by, over_quantity)
         VALUES (?, ?, ?, ?, 'scan', ?, ?, ?, ?)`,
        [date, branch.branch_id, line.product_id, quantity, sticker.code, sticker.transaction_id, userId || null, overQuantity]
      );
    } catch (error) {
      if (isDuplicateKeyError(error)) return { status: 'duplicate', sticker, packed_to: null };
      throw error;
    }
    return {
      status: 'ok',
      // รายการที่เพิ่งบันทึก: หน้าจัดของใช้ปุ่ม "ยกเลิก" ลบรายการนี้ (DELETE .../entries/:id)
      entry_id: Number(inserted?.insertId) || null,
      sticker,
      quantity,
      over_quantity: overQuantity,
      age_days: ageDays,
      moved_from: moving ? { branch_id: holder.branch_id, branch_name: holder.branch_name, pack_date: holder.pack_date } : null,
      line: { ...line, packed: after, manual }
    };
  });
};

// กดเอง (ของไม่มีสติกเกอร์ เช่น ชั่งกิโล)
// - delta: เพิ่ม/ลด (ทศนิยมได้) หรือ quantity: ตั้งยอดจัดรวมของบรรทัดเป็นค่านี้ (ทศนิยมได้)
// - เกินที่สั่งต้องส่ง allowOver (status over) เหมือนสแกน; ห้ามติดลบ; ตั้งยอดต่ำกว่าที่ยิงสติกเกอร์ไว้ไม่ได้
// status: ok / invalid / not_in_order / branch_packed / below_zero / below_stickers / over
export const adjustPackedManually = async ({
  date, branchId, productId, delta, quantity, userId, groupIds, db,
  allowOver = false,
  getOrderItems = defaultGetOrderItems
}) => {
  db = db || await defaultDb();
  await ensureProductionPackingTables(db);
  const hasTarget = quantity !== undefined && quantity !== null && String(quantity).trim() !== '';
  const target = hasTarget ? round(Number(quantity)) : null;
  const requested = hasTarget ? null : round(Number(delta));
  if (hasTarget ? (!Number.isFinite(Number(quantity)) || target < 0) : (!Number.isFinite(Number(delta)) || requested === 0)) {
    return { status: 'invalid' };
  }
  const branches = await loadPackingOrderLines({ date, groupIds, getOrderItems });
  const branch = branches.find((row) => row.branch_id === Number(branchId));
  const line = branch?.lines.find((row) => row.product_id === Number(productId));
  if (!line) return { status: 'not_in_order' };

  return withPackingLocks(db, { branchIds: [branch.branch_id] }, async (conn) => {
    if (await isBranchPacked(conn, date, branch.branch_id)) {
      return { status: 'branch_packed', branch_id: branch.branch_id, branch_name: branch.branch_name, line };
    }
    const { packed, sticker_quantity: stickerQuantity } = await sumLinePacked(conn, date, branch.branch_id, line.product_id);
    const change = hasTarget ? round(target - packed) : requested;
    if (hasTarget && target < stickerQuantity - EPS) {
      return { status: 'below_stickers', sticker_quantity: stickerQuantity, line: { ...line, packed } };
    }
    if (change === 0) return { status: 'ok', unchanged: true, line: { ...line, packed } };
    const after = round(packed + change);
    if (after < -EPS) return { status: 'below_zero', line: { ...line, packed } };
    if (!allowOver && change > 0 && after > line.ordered + EPS) {
      return { status: 'over', over_by: round(after - line.ordered), requested: change, line: { ...line, packed } };
    }
    const overQuantity = overAdded(packed, after, line.ordered);
    const [inserted] = await conn.query(
      `INSERT INTO production_packing_scans
         (pack_date, branch_id, product_id, quantity, source, created_by, over_quantity)
       VALUES (?, ?, ?, ?, 'manual', ?, ?)`,
      [date, branch.branch_id, line.product_id, change, userId || null, overQuantity]
    );
    return { status: 'ok', entry_id: Number(inserted?.insertId) || null, change, over_quantity: overQuantity, line: { ...line, packed: after, manual: round(Math.max(0, after - stickerQuantity)) } };
  });
};

// สินค้าอยู่ในกลุ่มที่ผู้ใช้ดูแลไหม: อยู่ในใบสั่ง (ตามกลุ่ม) ของวันนั้น หรือผูกกลุ่มไว้ตรง ๆ
const productInScope = async (db, { date, productId, groupIds, getOrderItems }) => {
  if (!Array.isArray(groupIds) || groupIds.length === 0) return false;
  const branches = await loadPackingOrderLines({ date, groupIds, getOrderItems });
  if (branches.some((branch) => branch.lines.some((line) => line.product_id === Number(productId)))) return true;
  const ids = groupIds.map(Number).filter(Number.isFinite);
  const [rows] = await db.query(
    `SELECT p.id
       FROM products p
       LEFT JOIN product_group_links pgl ON pgl.product_id = p.id
      WHERE p.id = ?
        AND (p.product_group_id IN (${ids.map(() => '?').join(',')}) OR pgl.product_group_id IN (${ids.map(() => '?').join(',')}))
      LIMIT 1`,
    [Number(productId), ...ids, ...ids]
  );
  return Boolean(rows?.[0]);
};

// ลบรายการจัดของ: ตรวจกลุ่มสินค้าของผู้ใช้ และเก็บประวัติไว้ใน production_packing_removed
// status: ok / not_found / forbidden / branch_packed
export const removePackingEntry = async ({
  id, date, branchId, userId, groupIds, db,
  getOrderItems = defaultGetOrderItems
}) => {
  db = db || await defaultDb();
  await ensureProductionPackingTables(db);
  const [rows] = await db.query(
    'SELECT * FROM production_packing_scans WHERE id = ? AND pack_date = ? AND branch_id = ? LIMIT 1',
    [Number(id), date, Number(branchId)]
  );
  const entry = rows?.[0];
  if (!entry) return { status: 'not_found' };
  if (!await productInScope(db, { date, productId: entry.product_id, groupIds, getOrderItems })) {
    return { status: 'forbidden' };
  }
  return withPackingLocks(db, { branchIds: [Number(branchId)] }, async (conn) => {
    const [lockedRows] = await conn.query(
      'SELECT * FROM production_packing_scans WHERE id = ? AND pack_date = ? AND branch_id = ? LIMIT 1',
      [Number(id), date, Number(branchId)]
    );
    const row = lockedRows?.[0];
    if (!row) return { status: 'not_found' };
    if (await isBranchPacked(conn, date, branchId)) return { status: 'branch_packed' };
    await archiveEntry(conn, row, { reason: 'remove', userId });
    return { status: 'ok', removed: { id: Number(row.id), product_id: Number(row.product_id), quantity: Number(row.quantity), sticker_code: row.sticker_code || null } };
  });
};

// "จัดเสร็จ" / เปิดแก้อีกครั้ง (packed=false) — ระหว่างจัดเสร็จ สแกน/กด/ลบ ได้ status branch_packed
// ใช้ล็อกสาขาเดียวกับสแกน/กดเอง/ลบ (withPackingLocks): ปิดสาขารอให้รายการที่กำลังบันทึกจบก่อน
// ไม่งั้นดวงที่ตรวจ "ยังไม่ปิด" ไปแล้วจะถูกบันทึกหลังปิดสาขา
export const setBranchPacked = async ({ date, branchId, packed, userId, db }) => {
  db = db || await defaultDb();
  await ensureProductionPackingTables(db);
  return withPackingLocks(db, { branchIds: [Number(branchId)] }, async (conn) => {
    if (packed) {
      await conn.query(
        `INSERT INTO production_packing_status (pack_date, branch_id, packed_by)
         VALUES (?, ?, ?)
         ON DUPLICATE KEY UPDATE packed_by = VALUES(packed_by), packed_at = CURRENT_TIMESTAMP`,
        [date, Number(branchId), userId || null]
      );
    } else {
      await conn.query('DELETE FROM production_packing_status WHERE pack_date = ? AND branch_id = ?', [date, Number(branchId)]);
    }
    return true;
  });
};
