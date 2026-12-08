import {
  decodeTransformStickerCode,
  getQuantityPerSticker,
  getStickerCopies
} from '../utils/transform-sticker-code.js';
import { ensureProductPackSizeTable, getPackSize } from './product-pack-size.model.js';
import { isDateKey, toBangkokDateKey } from '../utils/bangkok-date.js';

// ค้นสติกเกอร์แปรรูปจากรหัสที่สแกน: เฉพาะแถวรับเข้าจากการแปรรูป (reference_type=production_transform, quantity>0)
// โหลด pool เมื่อใช้จริง (import ตอนโหลดไฟล์จะเปิด connection ค้างและทำให้เทสต์ไม่จบ)
const defaultDb = async () => (await import('../config/database.js')).default;

// อายุล็อตสูงสุด (วัน) ก่อนต้องยืนยัน "ล็อตเก่า" ตอนจัดของ — เจ้าของยังไม่ได้กำหนดตัวเลขจริง (1 ธ.ค. 2026)
// ตั้งทับได้ด้วย env TRANSFORM_STICKER_MAX_AGE_DAYS
export const DEFAULT_TRANSFORM_STICKER_MAX_AGE_DAYS = 7;
export const getStickerMaxAgeDays = (env = process.env) => {
  const raw = env?.TRANSFORM_STICKER_MAX_AGE_DAYS;
  const value = Number(raw);
  return raw !== undefined && raw !== '' && Number.isFinite(value) && value >= 0
    ? value
    : DEFAULT_TRANSFORM_STICKER_MAX_AGE_DAYS;
};

// อายุล็อตเป็นวัน (วันไทย) นับจากวันผลิตถึงวันอ้างอิง (วันจัดของ/วันนี้); ไม่รู้วันผลิต = null
export const getLotAgeDays = (producedAt, referenceDate = new Date()) => {
  if (!producedAt) return null;
  const produced = toBangkokDateKey(producedAt);
  const reference = isDateKey(referenceDate) ? String(referenceDate).trim() : toBangkokDateKey(referenceDate);
  if (!produced || !reference) return null;
  const days = Math.round((Date.parse(`${reference}T00:00:00Z`) - Date.parse(`${produced}T00:00:00Z`)) / 86_400_000);
  return Math.max(0, days);
};

// วันเริ่มใช้สติกเกอร์ (วันไทย): ล็อตที่ผลิตก่อนวันนี้ยิงจัดของ/เบิกไม่ได้ ให้นับมือแทน
// เจ้าของสั่ง 8 ธ.ค. 2026: เริ่มนับจากของที่ผลิตตั้งแต่ 8 ธ.ค. (เริ่มยิงออก 9 ธ.ค.)
// ตั้งทับได้ด้วย env TRANSFORM_STICKER_START_DATE=YYYY-MM-DD; ค่า none = ไม่ตัดล็อตเก่า
export const DEFAULT_TRANSFORM_STICKER_START_DATE = '2026-12-08';
export const getStickerStartDate = (env = process.env) => {
  const raw = String(env?.TRANSFORM_STICKER_START_DATE ?? '').trim();
  if (raw.toLowerCase() === 'none') return null;
  return isDateKey(raw) ? raw : DEFAULT_TRANSFORM_STICKER_START_DATE;
};
// ไม่รู้วันผลิต = ไม่ตัด (เหมือนอายุล็อต)
export const isBeforeStickerStart = (producedAt, startDate = getStickerStartDate()) => {
  if (!startDate || !producedAt) return false;
  const produced = toBangkokDateKey(producedAt);
  return Boolean(produced) && produced < startDate;
};

const isDuplicateKey = (error) => error?.code === 'ER_DUP_ENTRY' || error?.errno === 1062;
export const isDuplicateKeyError = isDuplicateKey;
const round3 = (value) => Math.round(Number(value || 0) * 1000) / 1000;

// ตารางใหม่ (additive, สร้างเองตอนเรียกครั้งแรก เหมือน production_packing_*):
// - transform_sticker_batches: จำแพ็ค/จำนวนดวงตอนบันทึกแปรรูป ไม่ให้สติกเกอร์ที่พิมพ์แล้วเปลี่ยนค่าเมื่อแก้ "บรรจุแพ็คละ"
// - production_transform_requests: รหัสกันซ้ำต่อการกดบันทึก (เน็ตหลุดแล้วกดซ้ำได้ผลเดิม ไม่รับเข้าซ้ำ)
// - withdraw_sticker_uses: ดวงที่เบิกไปแล้ว (ดวงหนึ่งออกได้ทางเดียว: เบิก หรือ จัดส่งสาขา)
// ต้องเรียกก่อนเปิด transaction (DDL ใน MySQL commit transaction ให้เอง)
let tablesEnsured = null;
export const ensureTransformStickerTables = async (db) => {
  if (!tablesEnsured) {
    tablesEnsured = (async () => {
      await ensureProductPackSizeTable(db);
      await db.query(`
        CREATE TABLE IF NOT EXISTS transform_sticker_batches (
          transaction_id INT PRIMARY KEY,
          product_id INT NOT NULL,
          pack_size DECIMAL(12,3) NULL,
          pack_unit_label VARCHAR(30) NULL,
          batch_quantity DECIMAL(12,3) NOT NULL,
          copies INT NOT NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);
      await db.query(`
        CREATE TABLE IF NOT EXISTS production_transform_requests (
          request_key VARCHAR(64) PRIMARY KEY,
          fingerprint VARCHAR(255) NOT NULL,
          created_by INT NULL,
          result_json MEDIUMTEXT NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);
      await db.query(`
        CREATE TABLE IF NOT EXISTS withdraw_sticker_uses (
          sticker_code VARCHAR(20) PRIMARY KEY,
          transaction_id INT NOT NULL,
          withdrawal_id INT NOT NULL,
          product_id INT NOT NULL,
          quantity DECIMAL(12,3) NOT NULL,
          created_by INT NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          INDEX idx_withdraw_sticker_tx (transaction_id),
          INDEX idx_withdraw_sticker_withdrawal (withdrawal_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);
      // ล็อตตั้งแต่วันเริ่มที่บันทึกก่อนโค้ดชุดนี้ขึ้น: จำแพ็คตอนนี้ไว้ (พลาดก็ไม่ให้ระบบล่ม ใช้แพ็คปัจจุบันต่อ)
      try {
        await backfillStickerSnapshots(db);
      } catch (error) {
        console.error('[sticker] backfill snapshot failed:', error?.message || error);
      }
    })().catch((error) => {
      tablesEnsured = null;
      throw error;
    });
  }
  return tablesEnsured;
};

// เติม snapshot ให้ล็อตที่ผลิตตั้งแต่วันเริ่มแต่ยังไม่มี (บันทึกด้วยโค้ดรุ่นก่อน) — INSERT IGNORE ทำซ้ำได้
export const backfillStickerSnapshots = async (db, { startDate = getStickerStartDate() } = {}) => {
  if (!startDate) return 0;
  // เผื่อ 1 วันสำหรับเขตเวลา แล้วคัดด้วยวันไทยอีกชั้น
  const since = new Date(Date.parse(`${startDate}T00:00:00Z`) - 86_400_000);
  const [rows] = await db.query(
    `SELECT it.id, it.product_id, it.quantity, it.created_at
       FROM inventory_transactions it
       LEFT JOIN transform_sticker_batches tsb ON tsb.transaction_id = it.id
      WHERE it.reference_type = 'production_transform'
        AND it.quantity > 0
        AND it.created_at >= ?
        AND tsb.transaction_id IS NULL`,
    [since]
  );
  let added = 0;
  for (const row of rows || []) {
    if (isBeforeStickerStart(row.created_at, startDate)) continue;
    const pack = await getPackSize(row.product_id, { db });
    const packSize = Number(pack?.pack_size) > 0 ? Number(pack.pack_size) : 0;
    await db.query(
      `INSERT IGNORE INTO transform_sticker_batches
         (transaction_id, product_id, pack_size, pack_unit_label, batch_quantity, copies)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [Number(row.id), Number(row.product_id), packSize || null, packSize ? (pack.pack_unit_label || 'ถุง') : null,
        Number(row.quantity), getStickerCopies(Number(row.quantity), packSize)]
    );
    added += 1;
  }
  return added;
};

export const findTransformSticker = async (code, { db } = {}) => {
  const decoded = decodeTransformStickerCode(code);
  if (!decoded) return { status: 'invalid' };
  db = db || await defaultDb();
  await ensureTransformStickerTables(db);

  const [rows] = await db.query(
    `SELECT it.id, it.reference_id, it.product_id, it.department_id, it.quantity, it.created_at,
            p.name AS product_name, p.code AS product_code,
            u.name AS unit_name, u.abbreviation AS unit_abbr,
            d.name AS department_name,
            tsb.transaction_id AS snapshot_transaction_id,
            tsb.pack_size AS snapshot_pack_size,
            tsb.pack_unit_label AS snapshot_pack_unit_label
       FROM inventory_transactions it
       JOIN products p ON p.id = it.product_id
       LEFT JOIN units u ON u.id = p.unit_id
       LEFT JOIN departments d ON d.id = it.department_id
       LEFT JOIN transform_sticker_batches tsb ON tsb.transaction_id = it.id
      WHERE it.id = ?
        AND it.reference_type = 'production_transform'
        AND it.quantity > 0
      LIMIT 1`,
    [decoded.transactionId]
  );
  const row = rows?.[0];
  if (!row) return { status: 'not_found', ...decoded };

  const quantity = Number(row.quantity);
  // มี snapshot = ใช้แพ็คตอนบันทึกแปรรูป (สติกเกอร์ที่พิมพ์แล้วไม่เปลี่ยนค่าเมื่อแก้ "บรรจุแพ็คละ")
  // แถวเก่าก่อนมี snapshot = แพ็คตามค่าที่ตั้งตอนนี้ (พฤติกรรมเดิม)
  const hasSnapshot = row.snapshot_transaction_id !== undefined && row.snapshot_transaction_id !== null;
  let packSize = 0;
  let packUnitLabel = null;
  if (hasSnapshot) {
    packSize = Number(row.snapshot_pack_size) > 0 ? Number(row.snapshot_pack_size) : 0;
    packUnitLabel = packSize > 0 ? (row.snapshot_pack_unit_label || 'ถุง') : null;
  } else {
    const pack = await getPackSize(row.product_id, { db });
    packSize = pack?.pack_size || 0;
    packUnitLabel = pack?.pack_unit_label || null;
  }
  const copies = getStickerCopies(quantity, packSize);
  return {
    status: 'ok',
    sticker: {
      code: decoded.code,
      transaction_id: Number(row.id),
      sequence: decoded.sequence,
      copies,
      // ลำดับเกินจำนวนดวงของล็อตตอนนี้ (เช่น แก้ล็อต 10 → 6 แล้วยิงดวงที่ 7–10) = ใช้ไม่ได้
      sequence_valid: decoded.sequence <= copies,
      quantity_per_sticker: getQuantityPerSticker(quantity, packSize, decoded.sequence),
      pack_size: packSize || null,
      pack_unit_label: packUnitLabel,
      snapshot: hasSnapshot,
      batch_quantity: quantity,
      reference_id: row.reference_id,
      produced_at: row.created_at,
      product_id: Number(row.product_id),
      product_name: row.product_name,
      product_code: row.product_code,
      unit_name: row.unit_name,
      unit_abbr: row.unit_abbr,
      department_id: Number(row.department_id),
      department_name: row.department_name
    }
  };
};

// ---------- snapshot ตอนบันทึกแปรรูป ----------

// เรียกใน transaction ของการแปรรูป หลัง insert แถวรับเข้า
export const saveStickerSnapshot = async (connection, { transactionId, productId, quantity }) => {
  const pack = await getPackSize(productId, { db: connection });
  const packSize = Number(pack?.pack_size) > 0 ? Number(pack.pack_size) : 0;
  const packUnitLabel = packSize ? (pack.pack_unit_label || 'ถุง') : null;
  const copies = getStickerCopies(quantity, packSize);
  await connection.query(
    `INSERT INTO transform_sticker_batches
       (transaction_id, product_id, pack_size, pack_unit_label, batch_quantity, copies)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [Number(transactionId), Number(productId), packSize || null, packUnitLabel, Number(quantity), copies]
  );
  return { pack_size: packSize || null, pack_unit_label: packUnitLabel, copies };
};

// แพ็คที่ใช้คิดสติกเกอร์ของล็อตนี้: snapshot ก่อน ไม่มีค่อยใช้ค่าปัจจุบัน
export const getStickerPackSize = async (db, { transactionId, productId }) => {
  const [rows] = await db.query(
    'SELECT pack_size FROM transform_sticker_batches WHERE transaction_id = ? LIMIT 1',
    [Number(transactionId)]
  );
  if (rows?.[0]) return Number(rows[0].pack_size) > 0 ? Number(rows[0].pack_size) : 0;
  const pack = await getPackSize(productId, { db });
  return Number(pack?.pack_size) > 0 ? Number(pack.pack_size) : 0;
};

// ---------- รหัสกันซ้ำของการบันทึกแปรรูป ----------

const REQUEST_KEY_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;
export const isValidTransformRequestKey = (value) => REQUEST_KEY_PATTERN.test(String(value ?? ''));

export const buildTransformFingerprint = ({ departmentId, outputProductId, outputQuantity, transformDate }) =>
  [Number(departmentId), Number(outputProductId), round3(outputQuantity), String(transformDate || '')].join('|');

export const readTransformRequest = async (db, requestKey) => {
  const [rows] = await db.query(
    'SELECT request_key, fingerprint, created_by, result_json FROM production_transform_requests WHERE request_key = ? LIMIT 1',
    [String(requestKey)]
  );
  return rows?.[0] || null;
};

const requestError = (message, statusCode, code) => Object.assign(new Error(message), { statusCode, code });

// ผลของคำขอเดิม: คืนผลเดิม (replayed) ถ้ารายการตรงกัน; รหัสเดียวกันแต่รายการต่าง = 409
export const replayTransformRequest = (row, fingerprint) => {
  if (!row) return null;
  if (row.fingerprint !== fingerprint) {
    throw requestError('รหัสกันซ้ำนี้ใช้กับรายการอื่นแล้ว', 409, 'TRANSFORM_REQUEST_MISMATCH');
  }
  if (!row.result_json) return null;
  const result = typeof row.result_json === 'string' ? JSON.parse(row.result_json) : row.result_json;
  return { ...result, replayed: true };
};

// จองรหัสใน transaction ก่อนเขียนอะไร: ถ้าคำขอเดิมกำลังบันทึก InnoDB จะรอจนคำขอนั้นจบ แล้วได้ duplicate
export const claimTransformRequest = async (connection, { requestKey, fingerprint, userId }) => {
  try {
    await connection.query(
      'INSERT INTO production_transform_requests (request_key, fingerprint, created_by) VALUES (?, ?, ?)',
      [String(requestKey), fingerprint, userId || null]
    );
  } catch (error) {
    if (isDuplicateKey(error)) {
      throw requestError('บันทึกรายการนี้ไปแล้ว', 409, 'TRANSFORM_REQUEST_DUPLICATE');
    }
    throw error;
  }
};

export const saveTransformRequestResult = async (connection, requestKey, result) => {
  await connection.query(
    'UPDATE production_transform_requests SET result_json = ? WHERE request_key = ?',
    [JSON.stringify(result), String(requestKey)]
  );
};

// ---------- การใช้สติกเกอร์ (เบิก) ----------

export const findWithdrawnSticker = async (db, code) => {
  const [rows] = await db.query(
    `SELECT wsu.sticker_code, wsu.withdrawal_id, wsu.created_at
       FROM withdraw_sticker_uses wsu
      WHERE wsu.sticker_code = ?
      LIMIT 1`,
    [String(code)]
  );
  const row = rows?.[0];
  if (!row) return null;
  // มีแถวเบิก = ตารางใบเบิกมีแล้ว (ไม่ join ตอนไม่มี เผื่อฐานใหม่ที่ยังไม่เคยเบิก)
  const [withdrawals] = await db.query(
    'SELECT withdrawal_number FROM inventory_withdrawals WHERE id = ? LIMIT 1',
    [Number(row.withdrawal_id)]
  );
  return {
    withdrawal_id: Number(row.withdrawal_id),
    withdrawal_number: withdrawals?.[0]?.withdrawal_number || null,
    withdrawn_at: row.created_at || null
  };
};
