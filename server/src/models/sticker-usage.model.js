// การใช้สติกเกอร์แปรรูปข้ามหน้า: เบิก ↔ จัดส่งสาขา ↔ แก้จำนวนแปรรูป
// ดวงหนึ่งออกได้ทางเดียว (เบิก หรือ จัดส่งสาขา) และแก้ล็อตให้น้อยกว่าดวงที่ใช้ไปแล้วไม่ได้
import {
  ensureTransformStickerTables,
  findTransformSticker,
  findWithdrawnSticker,
  getLotAgeDays,
  getStickerMaxAgeDays,
  getStickerPackSize,
  getStickerStartDate,
  isBeforeStickerStart,
  isDuplicateKeyError
} from './transform-sticker.model.js';
import { ensureProductionPackingTables, findPackedSticker } from './production-packing.model.js';
import { decodeTransformStickerCode, getStickerCopies } from '../utils/transform-sticker-code.js';

const defaultDb = async () => (await import('../config/database.js')).default;
const round3 = (value) => Math.round(Number(value || 0) * 1000) / 1000;
const EPS = 0.0005;

// เรียกก่อนเปิด transaction
export const ensureStickerUsageTables = async (db) => {
  await ensureProductionPackingTables(db);
  await ensureTransformStickerTables(db);
};

const httpError = (message, statusCode, code) => Object.assign(new Error(message), { statusCode, code });
const formatCode = (code) => String(code || '').replace(/(\d{4})(?=\d)/g, '$1 ');

// GET /api/withdraw/sticker/:code
// status: ok / invalid / not_found / beyond_batch / before_start / withdrawn / packed
// ok มี age_days, max_age_days, old_lot (หน้าเบิกแค่แสดง ไม่บล็อก)
export const lookupStickerForWithdraw = async (code, {
  db, findSticker = findTransformSticker, now = new Date(), maxAgeDays = getStickerMaxAgeDays(),
  startDate = getStickerStartDate()
} = {}) => {
  db = db || await defaultDb();
  await ensureStickerUsageTables(db);
  const found = await findSticker(code, { db });
  if (found.status !== 'ok') return { status: found.status === 'invalid' ? 'invalid' : 'not_found' };
  const sticker = found.sticker;
  if (sticker.sequence_valid === false) return { status: 'beyond_batch', sticker };
  if (isBeforeStickerStart(sticker.produced_at, startDate)) return { status: 'before_start', sticker, start_date: startDate };
  const withdrawn = await findWithdrawnSticker(db, sticker.code);
  if (withdrawn) return { status: 'withdrawn', sticker, withdrawal: withdrawn };
  const packed = await findPackedSticker(db, sticker.code);
  if (packed) return { status: 'packed', sticker, packed_to: packed.branch_name, packed_to_branch_id: packed.branch_id, packed_date: packed.pack_date };
  const ageDays = getLotAgeDays(sticker.produced_at, now);
  return {
    status: 'ok',
    sticker: { ...sticker, age_days: ageDays, max_age_days: maxAgeDays, old_lot: ageDays !== null && ageDays > maxAgeDays }
  };
};

export const WITHDRAW_STICKER_MESSAGES = {
  beyond_batch: 'ดวงนี้เกินจำนวนของล็อต (ล็อตถูกแก้จำนวน)',
  before_start: 'ล็อตก่อนเริ่มใช้สติกเกอร์ ใส่จำนวนเอง',
  withdrawn: 'ดวงนี้เบิกไปแล้ว',
  packed: 'ดวงนี้จัดส่งสาขาแล้ว'
};

export const describeWithdrawStickerProblem = (result) => {
  const base = WITHDRAW_STICKER_MESSAGES[result.status];
  if (!base) return null;
  if (result.status === 'withdrawn' && result.withdrawal?.withdrawal_number) return `${base} (${result.withdrawal.withdrawal_number})`;
  if (result.status === 'packed' && result.packed_to) return `${base} (${result.packed_to})`;
  return base;
};

// ตรวจรหัสดวงของใบเบิก: เรียกเป็นคำสั่งแรกหลัง beginTransaction (ก่อนอ่านอะไร) เพื่อให้ snapshot ของ
// REPEATABLE READ เกิดหลังได้ล็อกแถวล็อต (เห็นการจัดของ/เบิกที่ commit ก่อนหน้า)
// ล็อกแถวล็อตเหมือนหน้าจัดของ จึงยิงดวงเดียวกันพร้อมกันสองทางไม่ได้
export const prepareWithdrawStickers = async (connection, {
  stickerCodes, productIds, findSticker = findTransformSticker, startDate = getStickerStartDate()
}) => {
  const codes = [...new Set((Array.isArray(stickerCodes) ? stickerCodes : [])
    .map((value) => String(value ?? '').replace(/\D/g, ''))
    .filter(Boolean))];
  if (codes.length === 0) return [];
  if (codes.length > 1000) throw httpError('สติกเกอร์มากเกินไปในใบเดียว', 400, 'STICKER_TOO_MANY');
  const decoded = codes.map((code) => {
    const value = decodeTransformStickerCode(code);
    if (!value) throw httpError(`รหัสสติกเกอร์ไม่ถูกต้อง ${formatCode(code)}`, 400, 'STICKER_INVALID');
    return value;
  });
  const allowedProducts = new Set((productIds || []).map(Number));
  for (const id of [...new Set(decoded.map((value) => value.transactionId))].sort((a, b) => a - b)) {
    await connection.query('SELECT id FROM inventory_transactions WHERE id = ? FOR UPDATE', [id]);
  }
  const recorded = [];
  for (const { code } of decoded) {
    const found = await findSticker(code, { db: connection });
    if (found.status !== 'ok') throw httpError(`ไม่พบสติกเกอร์ ${formatCode(code)}`, 400, 'STICKER_NOT_FOUND');
    const sticker = found.sticker;
    if (sticker.sequence_valid === false) {
      throw httpError(`${WITHDRAW_STICKER_MESSAGES.beyond_batch}: ${formatCode(code)}`, 409, 'STICKER_BEYOND_BATCH');
    }
    if (isBeforeStickerStart(sticker.produced_at, startDate)) {
      throw httpError(`${WITHDRAW_STICKER_MESSAGES.before_start}: ${formatCode(code)}`, 409, 'STICKER_BEFORE_START');
    }
    if (!allowedProducts.has(Number(sticker.product_id))) {
      throw httpError(`สติกเกอร์ ${formatCode(code)} ไม่ตรงกับรายการเบิก`, 400, 'STICKER_PRODUCT_MISMATCH');
    }
    const withdrawn = await findWithdrawnSticker(connection, code);
    if (withdrawn) {
      throw httpError(`${describeWithdrawStickerProblem({ status: 'withdrawn', withdrawal: withdrawn })}: ${formatCode(code)}`, 409, 'STICKER_WITHDRAWN');
    }
    const packed = await findPackedSticker(connection, code);
    if (packed) {
      throw httpError(`${describeWithdrawStickerProblem({ status: 'packed', packed_to: packed.branch_name })}: ${formatCode(code)}`, 409, 'STICKER_PACKED');
    }
    const quantity = Number(sticker.quantity_per_sticker) > 0 ? Number(sticker.quantity_per_sticker) : 1;
    recorded.push({ code, transaction_id: sticker.transaction_id, product_id: sticker.product_id, quantity });
  }
  return recorded;
};

// บันทึกดวงที่ตรวจแล้วกับใบเบิก (หลัง insert หัวใบ)
export const insertWithdrawStickers = async (connection, { withdrawalId, prepared, createdBy }) => {
  for (const { code, transaction_id: transactionId, product_id: productId, quantity } of prepared) {
    try {
      await connection.query(
        `INSERT INTO withdraw_sticker_uses (sticker_code, transaction_id, withdrawal_id, product_id, quantity, created_by)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [code, transactionId, Number(withdrawalId), productId, quantity, createdBy || null]
      );
    } catch (error) {
      if (isDuplicateKeyError(error)) throw httpError(`${WITHDRAW_STICKER_MESSAGES.withdrawn}: ${formatCode(code)}`, 409, 'STICKER_WITHDRAWN');
      throw error;
    }
  }
  return prepared.map(({ code, product_id: productId, quantity }) => ({ code, product_id: productId, quantity }));
};

// ตรวจ + บันทึกในครั้งเดียว (ใช้เมื่อมี withdrawalId แล้ว)
export const recordWithdrawStickers = async (connection, { withdrawalId, stickerCodes, productIds, createdBy, findSticker }) => {
  const prepared = await prepareWithdrawStickers(connection, { stickerCodes, productIds, findSticker });
  return insertWithdrawStickers(connection, { withdrawalId, prepared, createdBy });
};

// แก้จำนวนแปรรูป: ห้ามน้อยกว่าที่ดวงที่ใช้แล้ว (จัดส่งสาขา/เบิก) รวมกัน หรือทำให้ดวงที่ใช้แล้วกลายเป็นดวงเกินล็อต
// คืน null = แก้ได้; คืน object = แก้ไม่ได้ (เรียกใน transaction ที่ล็อกแถวล็อตแล้ว)
export const checkTransformQuantityEdit = async (connection, { transactionId, productId, newQuantity }) => {
  const [rows] = await connection.query(
    `SELECT sticker_code, quantity FROM production_packing_scans WHERE transaction_id = ? AND sticker_code IS NOT NULL
     UNION ALL
     SELECT sticker_code, quantity FROM withdraw_sticker_uses WHERE transaction_id = ?`,
    [Number(transactionId), Number(transactionId)]
  );
  const used = (rows || []).filter((row) => row.sticker_code);
  if (used.length === 0) return null;
  const usedQuantity = round3(used.reduce((sum, row) => sum + Number(row.quantity || 0), 0));
  const maxSequence = Math.max(...used.map((row) => decodeTransformStickerCode(row.sticker_code)?.sequence || 0));
  const packSize = await getStickerPackSize(connection, { transactionId, productId });
  const copies = getStickerCopies(newQuantity, packSize);
  if (Number(newQuantity) + EPS < usedQuantity || copies < maxSequence) {
    return { used_count: used.length, used_quantity: usedQuantity, max_sequence: maxSequence, copies_after: copies };
  }
  return null;
};

export const describeTransformEditBlock = (block) =>
  `แก้จำนวนไม่ได้: สติกเกอร์ล็อตนี้ใช้แล้ว ${block.used_count} ดวง (รวม ${block.used_quantity}, ถึงดวงที่ ${block.max_sequence})`;
