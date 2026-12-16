import { fetchSupplierConfirmedAliases } from './receiving-documents-alias.js';
import crypto from 'node:crypto';
import { BILL_OCR_JSON_SCHEMA, BILL_OCR_SYSTEM_PROMPT, checkOcrRateLimit, createReceivingError, extractBillWithVision, normalizeOcrPayload,
  parseImageDataUrl } from '../services/receiving-ocr.service.js';
import { MAX_PAYABLE_PAGES, PENDING_SHOP, autoSaveAllowed, payableRef, bangkokDate, billDateAfterRead, billDateInRange, billFromRead, editsFromBody, isPendingShop, matchShop,
  paidLockMessage, paidLockedFields, payFromBody, payableWarnings, periodOfDate, summarize, validDate, validPeriod, MAX_BACK_DAYS, CYCLES, roundOfKey, splitRound,
  dropEditsFromBody, dropMatches, dropNarrow, dropPortion, dropQuery, dropSql, placeSplit, readSplit, splitSaveProblem } from './payables-logic.js';
import { queueLineNotice } from './payables-line-notice.js';
import { findReceived, sameImageBills, sameShopBills } from './payables-duplicates.js';

// วางบิลเจ้าหนี้ (เจ้าของสั่ง 11 ธ.ค. 2569): ร้าน → ถ่ายบิลทีละใบ → AI อ่านยอด/เลขที่/วันที่ → ตรวจ → บันทึก
// ยอดนับเข้าเดือนของวันที่บนบิล (period = เดือนของ doc_date เสมอ). ไม่แตะใบรับของ สต็อก หรือใบสั่ง.
// ตารางเดียวกับ "รวบรวมเจ้าหนี้" (2 พ.ย. 69, ขึ้นแค่ staging) เพื่อไม่ให้มีตารางซ้ำ; สิทธิ์ตรวจที่ middleware (PIN บัญชี/แอดมิน)

let ready = null;
export function ensurePayablesTables(db) {
  ready ||= createTables(db).catch(error => { ready = null; throw error; });
  return ready;
}
export const resetPayablesTablesForTests = () => { ready = null; };
// คอลัมน์คิว AI บน iMac (เจ้าของ 11 ธ.ค. 69 "ให้ใช้ของเครื่อง imac แบบรายเดือน"): ตารางเก่าบน staging ไม่มี → เติมให้
const QUEUE_COLUMNS = {
  read_keep_date: 'TINYINT NOT NULL DEFAULT 0',
  read_auto_save: 'TINYINT NOT NULL DEFAULT 0',
  ocr_claim: 'VARCHAR(40) NULL',
  ocr_claimed_at: 'DATETIME NULL',
  ocr_queued_at: 'DATETIME NULL',
  ocr_attempts: 'INT NOT NULL DEFAULT 0',
  ocr_error: 'VARCHAR(255) NULL',
  // ช่องทาง LINE OA (14 ธ.ค. 69): source = app | line; line_message_id กันบิลซ้ำเมื่อ LINE ส่ง webhook ซ้ำ
  source: "VARCHAR(10) NOT NULL DEFAULT 'app'",
  line_message_id: 'VARCHAR(40) NULL UNIQUE',
  // บิลทดสอบของ Claude (เจ้าของสั่ง 15 ธ.ค. 2569): 1 = สร้างจาก session ของ Claude เท่านั้น คน/ตัวอ่าน iMac/LINE ไม่เห็น
  is_test: 'TINYINT(1) NOT NULL DEFAULT 0',
  // ลบแล้วกู้คืนได้ (15 ธ.ค. 2569): ลบเมื่อไร ใครลบ สถานะก่อนลบ — บิลที่ลบก่อนมีคอลัมน์เหล่านี้เป็น NULL (ยังเห็นในรายการที่ลบ กู้คืนเป็นร่าง)
  voided_at: 'DATETIME NULL',
  voided_by_name: 'VARCHAR(255) NULL',
  status_before_void: 'VARCHAR(16) NULL',
  // จ่ายแล้ว / ยังไม่จ่าย (15 ธ.ค. 2569): เครื่องหมายในบัญชีเท่านั้น (ระบบไม่ได้จ่ายเงินเอง) · paid_at = วันที่ร้านจ่าย · NULL = ยังไม่จ่าย
  paid_at: 'DATE NULL',
  paid_method: 'VARCHAR(20) NULL',
  paid_note: 'VARCHAR(255) NULL',
  paid_by_name: 'VARCHAR(255) NULL',
  paid_marked_at: 'DATETIME NULL',
  // ที่ลงของ (เจ้าของ 16 ธ.ค. 2569): kk = คันคลอง, sk = สันกำแพง · ส่วน: production = ผลิต, front = หน้าร้าน, central = ส่วนกลาง
  // NULL = ยังไม่ระบุ (บิลเก่า บิล LINE) — ไม่เดา ไม่เติมย้อนหลัง · รายการตายตัวของวางบิล ไม่ผูกกับตาราง branches/departments
  drop_place: 'VARCHAR(10) NULL',
  drop_section: 'VARCHAR(12) NULL',
  // แบ่งหลายที่ (เจ้าของ 16 ธ.ค. 2569 "ใน 1 บิลสินค้าเก็บหลายที่"): JSON [{ place, section, amount }] 2–6 แถว · NULL = ไม่แบ่ง
  // บิลที่แบ่งมี drop_place/drop_section เป็น NULL เสมอ · ยอดรวมทุกแถวต้องเท่ายอดบิลก่อนบันทึก (payables-logic.js splitSaveProblem)
  drop_split_json: 'LONGTEXT NULL',
};
// บันทึกของ Claude (16 ธ.ค. 2569 Claude แก้บิลจริงได้): real_bill = 1 เมื่อคำขอเขียนชี้บิลจริง · reason = เหตุผลที่ส่งมา (header X-Payables-Agent-Reason)
const AGENT_LOG_COLUMNS = {
  real_bill: 'TINYINT(1) NOT NULL DEFAULT 0',
  reason: 'VARCHAR(200) NULL',
};
async function createTables(db) {
  await db.query(`CREATE TABLE IF NOT EXISTS receiving_payable_bills (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    supplier_key VARCHAR(40) NOT NULL,
    supplier_name VARCHAR(255) NOT NULL,
    period CHAR(7) NOT NULL,
    status VARCHAR(16) NOT NULL DEFAULT 'draft',
    doc_ref VARCHAR(100) NULL,
    doc_date DATE NULL,
    subtotal DECIMAL(12,2) NULL,
    discount DECIMAL(12,2) NULL,
    vat DECIMAL(12,2) NULL,
    total DECIMAL(12,2) NULL,
    total_source VARCHAR(10) NULL,
    shop_name_read VARCHAR(255) NULL,
    doc_kind VARCHAR(30) NULL,
    lines_json LONGTEXT NULL,
    warnings_json LONGTEXT NULL,
    ocr_status VARCHAR(16) NOT NULL DEFAULT 'none',
    ocr_model VARCHAR(80) NULL,
    note VARCHAR(500) NULL,
    created_by INT NULL,
    created_by_name VARCHAR(255) NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
${Object.entries(QUEUE_COLUMNS).map(([name, type]) => `    ${name} ${type},`).join('\n')}
    KEY idx_payable_period (period, status),
    KEY idx_payable_queue (ocr_status, ocr_queued_at),
    KEY idx_payable_supplier (supplier_key, period),
    KEY idx_payable_ref (supplier_key, doc_ref)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  await db.query(`CREATE TABLE IF NOT EXISTS receiving_payable_bill_images (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    bill_id BIGINT UNSIGNED NOT NULL,
    page_no INT NOT NULL,
    mime_type VARCHAR(50) NOT NULL,
    size_bytes INT NOT NULL,
    sha256 CHAR(64) NOT NULL,
    image_data MEDIUMBLOB NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_payable_page (bill_id, page_no),
    KEY idx_payable_image_sha (sha256)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  await ensureImageShaIndex(db);
  const [columns] = await db.query(`SELECT COLUMN_NAME AS name FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'receiving_payable_bills'`);
  const have = new Set(columns.map(column => column.name));
  for (const [name, type] of Object.entries(QUEUE_COLUMNS)) {
    if (!have.has(name)) await db.query(`ALTER TABLE receiving_payable_bills ADD COLUMN ${name} ${type}`);
  }
  // คนที่ส่งบิลทาง LINE OA ได้: line_user_id = userId ของ OA, login_user_id = userId จาก LINE Login เดียวกับ HRMS (ผูกครั้งเดียวด้วย PIN บัญชี)
  await db.query(`CREATE TABLE IF NOT EXISTS receiving_payable_line_users (
    line_user_id VARCHAR(64) NOT NULL PRIMARY KEY,
    login_user_id VARCHAR(64) NOT NULL,
    display_name VARCHAR(255) NULL,
    status VARCHAR(16) NOT NULL DEFAULT 'active',
    linked_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  // nonce ของ account link (ใช้ครั้งเดียว อายุ 10 นาที)
  await db.query(`CREATE TABLE IF NOT EXISTS receiving_payable_line_links (
    nonce VARCHAR(64) NOT NULL PRIMARY KEY,
    login_user_id VARCHAR(64) NOT NULL,
    display_name VARCHAR(255) NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    used_at DATETIME NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  // บันทึกการเข้าของ Claude (เจ้าของสั่ง 15 ธ.ค. 2569 "บันทึกว่าเป็น Claude ที่เข้ามา แต่ผู้ใช้ต้องไม่เห็น"): ไม่มีหน้าให้ผู้ใช้ดู
  // ไม่เก็บ token, ค่าใน query หรือ body — เก็บแค่ทาง ชื่อ query ที่อนุญาต ผลตอบ และเลขบิล
  await db.query(`CREATE TABLE IF NOT EXISTS receiving_payable_agent_log (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    sid VARCHAR(40) NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    method VARCHAR(8) NOT NULL,
    path VARCHAR(200) NOT NULL,
    query_summary VARCHAR(200) NULL,
    status_code SMALLINT NULL,
    bill_id BIGINT UNSIGNED NULL,
    action VARCHAR(60) NOT NULL,
${Object.entries(AGENT_LOG_COLUMNS).map(([name, type]) => `    ${name} ${type},`).join('\n')}
    KEY idx_agent_log_sid (sid, id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  // ตารางเก่า (สร้างก่อน 16 ธ.ค. 2569): เติมคอลัมน์ทีหลัง แบบเดียวกับคอลัมน์ของบิล
  const [logColumns] = await db.query(`SELECT COLUMN_NAME AS name FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'receiving_payable_agent_log'`);
  const haveLog = new Set(logColumns.map(column => column.name));
  for (const [name, type] of Object.entries(AGENT_LOG_COLUMNS)) {
    if (!haveLog.has(name)) await db.query(`ALTER TABLE receiving_payable_agent_log ADD COLUMN ${name} ${type}`);
  }
  // ประวัติของแต่ละบิล (15 ธ.ค. 2569): ใครทำอะไรเมื่อไร · changes_json เก็บแค่ช่องที่เปลี่ยน (ไม่มีรูป ไม่มีรายการในบิล)
  // ทุกคนที่เข้าด้วย PIN บัญชีเป็นคนเดียวกัน "บัญชี (PIN)" (PIN ใช้ร่วมกัน แยกคนไม่ได้)
  await db.query(`CREATE TABLE IF NOT EXISTS receiving_payable_bill_events (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    bill_id BIGINT UNSIGNED NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    actor_name VARCHAR(255) NULL,
    actor_kind VARCHAR(10) NOT NULL,
    action VARCHAR(30) NOT NULL,
    changes_json TEXT NULL,
    KEY idx_payable_event_bill (bill_id, id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  // รอบวางบิลของร้าน (16 ธ.ค. 2569): ร้านละแถว เฉพาะร้านที่มีคนตั้ง (ไม่มีแถว = 'half' เดือนละ 2 รอบ) · ตารางใหม่ ไม่แตะตารางเดิม
  await db.query(`CREATE TABLE IF NOT EXISTS receiving_payable_supplier_cycles (
    supplier_key VARCHAR(40) NOT NULL PRIMARY KEY,
    cycle VARCHAR(8) NOT NULL DEFAULT 'half',
    updated_by_name VARCHAR(255) NULL,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
}

// index ของ sha256 (หา "รูปเดียวกัน" 15 ธ.ค. 2569) สำหรับตารางที่มีอยู่แล้ว: ตรวจก่อนแล้วสร้างครั้งเดียว
// InnoDB สร้าง secondary index แบบ online (INPLACE, LOCK=NONE) อ่าน/เขียนต่อได้ ไม่สร้างตารางใหม่ ไม่ยุ่งกับรูป (MEDIUMBLOB เก็บแยกหน้า)
// ต้องรอ metadata lock สั้นๆ ตอนเริ่ม/จบ: ใช้ connection แยกที่ตั้ง lock_wait_timeout 5 วินาที รอไม่ได้ = ข้ามไป (หาแบบไม่มี index ได้ แค่ช้ากว่า)
// แล้วลองใหม่ตอนเซิร์ฟเวอร์เริ่มครั้งหน้า · พลาดแล้วไม่ทำให้หน้าวางบิลใช้ไม่ได้
async function ensureImageShaIndex(db) {
  let conn = null;
  try {
    const [found] = await db.query(`SELECT INDEX_NAME AS name FROM INFORMATION_SCHEMA.STATISTICS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'receiving_payable_bill_images' AND INDEX_NAME = 'idx_payable_image_sha' LIMIT 1`);
    if (found.length) return;
    conn = typeof db.getConnection === 'function' ? await db.getConnection() : null;
    if (conn) await conn.query('SET SESSION lock_wait_timeout = 5');
    await (conn || db).query('CREATE INDEX idx_payable_image_sha ON receiving_payable_bill_images (sha256) ALGORITHM=INPLACE LOCK=NONE');
  } catch (error) {
    console.warn(`[payables] skipped idx_payable_image_sha: ${error?.code || error?.message || error}`);
  } finally {
    if (conn) {
      // คืน connection เข้า pool ด้วยค่าเดิม (ค่า session ติดไปกับ connection)
      try { await conn.query('SET SESSION lock_wait_timeout = DEFAULT'); conn.release(); } catch { conn.destroy?.(); }
    }
  }
}

const fail = (message, code = 'VALIDATION_FAILED') => { throw createReceivingError(code, message); };
const validation = fn => { try { return fn(); } catch (error) { if (error.code === 'VALIDATION_FAILED') fail(error.message); throw error; } };
const positiveId = value => {
  const textValue = typeof value === 'number' ? String(value) : value;
  if (typeof textValue !== 'string' || !/^[1-9]\d{0,15}$/.test(textValue)) fail('ไม่พบบิล', 'NOT_FOUND');
  return Number(textValue);
};
const parseKey = value => {
  const match = typeof value === 'string' ? /^(sm|pg):([1-9]\d{0,9})$/.exec(value) : null;
  if (!match) fail('รหัสร้านไม่ถูกต้อง');
  return { key: value, master: match[1] === 'sm', id: Number(match[2]) };
};
const json = (value, fallback) => { try { return value ? JSON.parse(value) : fallback; } catch { return fallback; } };
const num = value => value === null || value === undefined ? null : Number(value);
// DATE อ่านเป็นข้อความจาก SQL เสมอ ไม่ขึ้นกับ timezone ของเครื่อง
const SELECT_BILL = `SELECT b.*, DATE_FORMAT(b.doc_date, '%Y-%m-%d') AS doc_date_iso, DATE_FORMAT(b.paid_at, '%Y-%m-%d') AS paid_at_iso FROM receiving_payable_bills b`;

// ---- Claude เข้าทดสอบ (เจ้าของสั่ง 15 ธ.ค. 2569): อ่านได้ทุกบิล · สร้างบิลได้เฉพาะบิลทดสอบ (is_test = 1) ไม่มีทางสร้างบิลจริงหรือเปลี่ยน is_test
// บิลทดสอบไม่มีให้ใครเห็นนอกจาก session ของ Claude: ไม่มี actor (ตัวอ่าน iMac, LINE) = ไม่ใช่ Claude = มองไม่เห็น
// แก้บิลจริงได้ (เจ้าของสั่ง 16 ธ.ค. 2569 "ทางเข้าของผมสำหรับเทสต์ สามารถแก้ไขได้ด้วยแต่มี log บันทึก"): ทุกอย่างที่คนใช้ PIN ทำได้กับบิล
// (แก้ช่อง บันทึก/ย้ายกลับเป็นร่าง ลบ/กู้คืน จ่าย/ยกเลิกจ่าย แนบรูป) ด้วยกติกาเดียวกับคน แต่ต้องมีเหตุผล (actor.reason) และประวัติบิลต้องเขียนได้
// ไม่ได้: ขอให้ AI อ่านบิลจริง · แก้บิลจริงที่รอ AI อ่านอยู่ · กู้คืนแล้วส่งเข้าคิว AI — ไม่ให้งานของ Claude ไปเข้าคิว iMac หรือทำให้มีข้อความ LINE
export const AGENT_NAME = 'Claude (ทดสอบ)';
export const AGENT_READ_ONLY_MESSAGE = 'ทางนี้ Claude ใช้ไม่ได้';
export const AGENT_NO_READ_MESSAGE = 'Claude ส่งบิลจริงให้ AI อ่านใหม่ไม่ได้ ให้ผู้ใช้กดเอง';
export const AGENT_REASON_MESSAGE = 'แก้บิลจริงต้องบอกเหตุผล (header X-Payables-Agent-Reason)';
export const AGENT_NO_PAGE_REPLACE_MESSAGE = 'Claude แทนรูปหน้าเดิมของบิลจริงไม่ได้ (รูปเดิมจะหาย) เพิ่มเป็นหน้าใหม่ได้';
export const AGENT_REASON_MIN = 3;
export const AGENT_REASON_MAX = 200;
const isAgent = actor => actor?.agent === true;
const isTest = row => Number(row?.is_test) === 1;
// เหตุผลของ Claude: ตัดอักขระควบคุม/ช่องว่างซ้ำ แล้วต้องยาว 3–200 ตัว (นับตาม code point แบบ VARCHAR ของ MySQL) · ไม่ผ่าน = null
export function cleanAgentReason(value) {
  if (typeof value !== 'string') return null;
  const text = value.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028\u2029\ufeff]/g, ' ').replace(/\s+/g, ' ').trim();
  const length = [...text].length;
  return length >= AGENT_REASON_MIN && length <= AGENT_REASON_MAX ? text : null;
}
// วันที่จ่ายอ่านเป็นข้อความจาก SQL เสมอ (เหมือน doc_date) ไม่เคยเป็น Date ของ JS
const isPaid = row => typeof row?.paid_at_iso === 'string' && row.paid_at_iso !== '';
// ต่อท้าย WHERE: คนทั่วไปไม่เห็นบิลทดสอบ
const hideTest = (actor, column = 'is_test') => (isAgent(actor) ? '' : ` AND ${column} = 0`);
// ด่านเขียนชั้น model (ซ้ำกับด่านของ route เผื่อทางใหม่ลืมผ่านด่าน): Claude กับบิลจริงต้องมีเหตุผล และบิลต้องไม่รอ AI อ่านอยู่
// (ผล AI ที่มาทีหลังจะทับที่ Claude แก้ หรือ Claude บันทึกแล้วทำให้คนที่ส่งทาง LINE ไม่ได้รับคำตอบ) — บิลที่ลบแล้วไม่ติดข้อนี้ (กู้คืนไม่ส่งเข้าคิว)
const AGENT_WAIT_READ = ['queued', 'reading'];
function writable(row, actor) {
  if (!isAgent(actor) || isTest(row)) return row;
  if (!cleanAgentReason(actor.reason)) throw createReceivingError('AGENT_REASON_REQUIRED', AGENT_REASON_MESSAGE, 400);
  if (row.status !== 'void' && AGENT_WAIT_READ.includes(row.ocr_status)) {
    throw createReceivingError('AGENT_BILL_READING', 'บิลนี้รอ AI อ่านอยู่ Claude แก้ไม่ได้จนกว่าจะอ่านเสร็จ', 409);
  }
  return row;
}
// ด่านในชั้น route ใช้ถามก่อนให้ Claude เขียน: 'test' | 'real' | null (ไม่มีบิลนี้ หรือเลขไม่ถูกต้อง)
export async function billKind(db, id) {
  if (typeof id !== 'string' || !/^[1-9]\d{0,15}$/.test(id)) return null;
  const [rows] = await db.query('SELECT is_test FROM receiving_payable_bills WHERE id = ?', [Number(id)]);
  return rows.length ? (isTest(rows[0]) ? 'test' : 'real') : null;
}
export const isTestBill = async (db, id) => (await billKind(db, id)) === 'test';

const view = (row, images = [], actor = null) => ({
  id: Number(row.id), supplier_key: row.supplier_key, supplier_name: row.supplier_name, period: row.period, status: row.status,
  doc_ref: row.doc_ref || null, doc_date: row.doc_date_iso || null, total: num(row.total),
  total_source: row.total_source || null, shop_name_read: row.shop_name_read || null, doc_kind: row.doc_kind || null,
  lines: json(row.lines_json, []), warnings: json(row.warnings_json, []), ocr_status: row.ocr_status, ocr_error: row.ocr_error || null, note: row.note || null,
  created_by_name: row.created_by_name || null, created_at: row.created_at, updated_at: row.updated_at, source: row.source || 'app',
  // บิลแบ่งหลายที่: drop_place/drop_section เป็น null และ drop_split มีแถว · บิลอื่น drop_split = null
  ...(readSplit(row) ? { drop_place: null, drop_section: null, drop_split: readSplit(row) } : { drop_place: row.drop_place || null, drop_section: row.drop_section || null, drop_split: null }),
  pages: images.map(image => ({ id: Number(image.id), page_no: Number(image.page_no) })),
  // ช่องนี้มีเฉพาะคำตอบของ Claude (คำตอบของคนทั่วไปเหมือนเดิมทุกตัวอักษร)
  ...(isAgent(actor) ? { is_test: isTest(row) } : {}),
  // บิลที่ลบแล้วเท่านั้น (บิลอื่นคำตอบเหมือนเดิม)
  ...(row.status === 'void' ? { voided_at: row.voided_at || null, voided_by_name: row.voided_by_name || null } : {}),
  // บิลที่ทำเครื่องหมายจ่ายแล้วเท่านั้น (บิลอื่นคำตอบเหมือนเดิมทุกตัวอักษร — ไม่มีช่อง paid_* = ยังไม่จ่าย)
  ...(isPaid(row) ? { paid_at: row.paid_at_iso, paid_method: row.paid_method || null, paid_note: row.paid_note || null, paid_by_name: row.paid_by_name || null,
    paid_marked_at: row.paid_marked_at || null } : {}),
});

// ---- ประวัติบิล: เขียนไม่สำเร็จ = เตือนใน log เท่านั้น ไม่ทำให้งานของผู้ใช้พังหรือย้อนกลับ (แบบเดียวกับ queueLineNotice)
// ยกเว้น Claude แก้บิลจริง (มี reason): เหตุผลเก็บใน changes.agent_reason และเขียนไม่ได้ = โยน error ให้ route ย้อน transaction ทั้งคำขอ
// actor_kind: pin | user | agent | ai | line | system
export const EVENT_KINDS = ['pin', 'user', 'agent', 'ai', 'line', 'system'];
export const actorOf = actor => (isAgent(actor) ? { kind: 'agent', name: AGENT_NAME, ...(cleanAgentReason(actor.reason) ? { reason: cleanAgentReason(actor.reason) } : {}) }
  : actor?.userId ? { kind: 'user', name: actor.name || null }
    : actor ? { kind: 'pin', name: actor.name || 'บัญชี (PIN)' } : { kind: 'system', name: null });
const AI_ACTOR = { kind: 'ai', name: 'AI' };
const EVENT_TEXT_MAX = 4000;
export async function recordEvent(db, billId, who, action, changes = null) {
  const reason = who?.kind === 'agent' ? cleanAgentReason(who.reason) : null;
  try {
    const body = { ...(changes && typeof changes === 'object' ? changes : {}), ...(reason ? { agent_reason: reason } : {}) };
    let text = Object.keys(body).length ? JSON.stringify(body) : null;
    if (text && text.length > EVENT_TEXT_MAX) text = JSON.stringify({ truncated: true, ...(reason ? { agent_reason: reason } : {}) });
    const kind = EVENT_KINDS.includes(who?.kind) ? who.kind : 'system';
    await db.query('INSERT INTO receiving_payable_bill_events (bill_id, actor_name, actor_kind, action, changes_json) VALUES (?, ?, ?, ?, ?)',
      [Number(billId), who?.name ? String(who.name).slice(0, 255) : null, kind, String(action).slice(0, 30), text]);
    return true;
  } catch (error) {
    console.warn('[payables] บันทึกประวัติบิลไม่สำเร็จ', billId, action, error?.code || error?.message || error);
    if (reason) throw createReceivingError('AGENT_EVENT_FAILED', 'บันทึกประวัติบิลไม่สำเร็จ จึงยังไม่ได้แก้บิลนี้ ลองใหม่อีกครั้ง', 500);
    return false;
  }
}

// บิลทดสอบ + คนที่ไม่ใช่ Claude (รวมตัวอ่าน iMac ที่ไม่มี actor) = "ไม่พบบิล" แบบเดียวกับบิลที่ไม่มีอยู่
async function loadRow(db, id, actor = null, lock = false) {
  const [rows] = await db.query(`${SELECT_BILL} WHERE b.id = ?${lock ? ' FOR UPDATE' : ''}`, [id]);
  if (!rows.length || (isTest(rows[0]) && !isAgent(actor))) fail('ไม่พบบิล', 'NOT_FOUND');
  return rows[0];
}
async function pagesOf(db, id) {
  const [rows] = await db.query('SELECT id, page_no FROM receiving_payable_bill_images WHERE bill_id = ? ORDER BY page_no', [id]);
  return rows;
}
export async function getBill(db, { id, actor = null }) {
  const billId = positiveId(id);
  return view(await loadRow(db, billId, actor), await pagesOf(db, billId), actor);
}

const chosenDate = (value, today) => {
  if (value === undefined || value === null || value === '') return today;
  if (!validDate(value)) fail('วันที่บิลไม่ถูกต้อง');
  if (!billDateInRange(value, today)) fail(`วันที่บิลต้องไม่เกินวันนี้ และย้อนได้ไม่เกิน ${MAX_BACK_DAYS} วัน`);
  return value;
};

async function supplierName(db, parsed) {
  const [rows] = parsed.master
    // ร้านที่ปิดใช้ในระบบสั่งของยังวางบิลได้ (เจ้าของ 11 ธ.ค. 69 "ให้ค้นเจอด้วย" เช่น แม็คโคร)
    ? await db.query('SELECT name FROM supplier_masters WHERE id = ?', [parsed.id])
    : await db.query('SELECT name FROM product_groups WHERE id = ? AND COALESCE(is_internal, 0) = 0', [parsed.id]);
  if (!rows.length) fail('ไม่พบร้านนี้ในทะเบียน', 'NOT_FOUND');
  return String(rows[0].name).trim();
}

// เริ่มบิลใหม่ของร้าน โดยวันที่ = วันที่เลือกบนหน้าแรก (AI อ่านวันที่บนบิลแล้วจะแทนให้)
export async function createBill(db, { actor, body = {}, now = new Date() }) {
  const parsed = parseKey(body?.supplier_key);
  const date = chosenDate(body?.doc_date, bangkokDate(now));
  const drop = validation(() => dropEditsFromBody(body && typeof body === 'object' ? body : {}));
  const name = await supplierName(db, parsed);
  // Claude สร้าง = บิลทดสอบเสมอ ชื่อผู้สร้างตายตัว (คำสั่งของคนทั่วไปเหมือนเดิม)
  const agent = isAgent(actor);
  const split = drop.drop_split || null;
  const [result] = await db.query(`INSERT INTO receiving_payable_bills (supplier_key, supplier_name, period, status, doc_date, created_by, created_by_name, drop_place, drop_section, drop_split_json${agent ? ', is_test' : ''})
    VALUES (?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?${agent ? ', 1' : ''})`, [parsed.key, name, periodOfDate(date), date, actor.userId, agent ? AGENT_NAME : actor.name, drop.drop_place || null, drop.drop_section || null,
    split ? JSON.stringify(split) : null]);
  await recordEvent(db, result.insertId, actorOf(actor), 'create', { source: 'app', shop: name, doc_date: date,
    ...(drop.drop_place ? { drop_place: drop.drop_place, drop_section: drop.drop_section } : {}), ...(split ? { drop_split: split } : {}) });
  return getBill(db, { id: String(result.insertId), actor });
}

export async function uploadPage(db, { id, body = {}, actor = null }) {
  const billId = positiveId(id);
  const row = writable(await loadRow(db, billId, actor), actor);
  if (row.status === 'void') fail('บิลนี้ถูกลบแล้ว', 'NOT_DRAFT');
  const pageNo = Number(body?.page_no);
  if (!Number.isInteger(pageNo) || pageNo < 1 || pageNo > MAX_PAYABLE_PAGES) fail(`หน้าบิลต้องอยู่ระหว่าง 1–${MAX_PAYABLE_PAGES}`);
  const image = parseImageDataUrl(body?.image_data_url);
  const insert = () => db.query('INSERT INTO receiving_payable_bill_images (bill_id, page_no, mime_type, size_bytes, sha256, image_data) VALUES (?, ?, ?, ?, ?, ?)',
    [billId, pageNo, image.mimeType, image.sizeBytes, image.sha256, image.buffer]);
  if (isAgent(actor) && !isTest(row)) {
    // Claude กับบิลจริง (16 ธ.ค. 2569): เพิ่มหน้าใหม่ได้ แทนหน้าเดิมไม่ได้ (รูปเดิมจะหายถาวร ประวัติเอาคืนไม่ได้)
    // ไม่ลบก่อนใส่ และพึ่ง UNIQUE (bill_id, page_no): สองคำขอพร้อมกันใส่หน้าเดียวกันได้แค่คำขอเดียว อีกคำขอได้รหัสเดียวกัน
    const [have] = await db.query('SELECT id FROM receiving_payable_bill_images WHERE bill_id = ? AND page_no = ?', [billId, pageNo]);
    if (have.length) throw createReceivingError('AGENT_NO_PAGE_REPLACE', AGENT_NO_PAGE_REPLACE_MESSAGE, 409);
    try { await insert(); } catch (error) {
      if (error?.code === 'ER_DUP_ENTRY') throw createReceivingError('AGENT_NO_PAGE_REPLACE', AGENT_NO_PAGE_REPLACE_MESSAGE, 409);
      throw error;
    }
  } else {
    await db.query('DELETE FROM receiving_payable_bill_images WHERE bill_id = ? AND page_no = ?', [billId, pageNo]);
    await insert();
  }
  await recordEvent(db, billId, actorOf(actor), 'page', { page_no: pageNo });
  return { page_no: pageNo, pages: (await pagesOf(db, billId)).length };
}

// เตือนที่ต้องค้นฐาน (บิลซ้ำ 3 แบบ ใบรับของ) ดู payables-duplicates.js · date = วันที่ที่บิลจะถูกเก็บจริง (ตอนอ่านผล AI อาจไม่ใช่วันที่ที่ AI อ่าน)
const warningsFor = async (db, row, bill, dateSource, keptDate = null, date = bill.doc_date) => {
  const shop = await sameShopBills(db, row, { doc_ref: bill.doc_ref, doc_date: date, total: bill.total });
  return payableWarnings(bill, { dateSource, keptDate, date, noShop: isPendingShop(row.supplier_key), duplicates: shop.number, sameDay: shop.sameDay,
    sameImage: await sameImageBills(db, row), received: await findReceived(db, row, bill.doc_ref) });
};

// บิลจาก LINE ที่ยังไม่รู้ร้าน: เทียบชื่อร้านที่ AI อ่านกับบิลที่บันทึกแล้ว (ระบบจำ) และทะเบียนร้าน (รวมร้านที่ปิดใช้)
async function resolveShop(db, readName) {
  if (!readName) return null;
  const [learned] = await db.query(`SELECT supplier_key, supplier_name, shop_name_read FROM receiving_payable_bills
    WHERE status = 'saved' AND supplier_key <> ? AND shop_name_read IS NOT NULL AND is_test = 0 ORDER BY id DESC LIMIT 500`, [PENDING_SHOP.key]);
  return matchShop(readName, { learned, catalog: await catalog(db, '', 1000) });
}
// บิลที่ทำเครื่องหมายจ่ายแล้วเปลี่ยนร้านไม่ได้ (กันคนทำเครื่องหมายจ่ายพร้อมกันกับคนเปลี่ยนร้าน) · คืนจำนวนแถวที่เปลี่ยน
async function setShop(db, billId, shop) {
  const [result] = await db.query('UPDATE receiving_payable_bills SET supplier_key = ?, supplier_name = ? WHERE id = ? AND paid_at IS NULL', [shop.supplier_key, shop.name, billId]);
  return result?.affectedRows;
}

// ผลอ่านบิล (จาก API หรือจากตัวอ่านบน iMac) → ช่องในบิล วันที่ เตือน และบันทึกเอง
// keepDate = ใช้วันที่ที่คนระบุ (ถ่ายหลายบิล) บิลเขียนวันอื่น = เตือน; autoSave = มียอดและไม่มีเตือนให้บันทึกเลย
// บิลที่คนกดบันทึกไปแล้วก่อนผลมาถึง: เก็บแค่รายการ ไม่ทับยอด/วันที่ที่คนบันทึก
async function applyRead(db, row, result, { keepDate, autoSave, now }) {
  const billId = Number(row.id);
  const bill = billFromRead(result);
  const model = String(result?.model || '').slice(0, 80) || null;
  // บิลที่ทำเครื่องหมายจ่ายแล้วเป็น "บันทึกแล้ว" เสมอ (จ่ายได้เฉพาะบิลบันทึกแล้ว ย้ายกลับเป็นร่างไม่ได้) จึงเข้าทางนี้: ยอด/ร้าน/วันที่ไม่เปลี่ยน
  const linesOnly = async () => {
    await db.query(`UPDATE receiving_payable_bills SET lines_json = ?, ocr_status = 'done', ocr_model = ?, ocr_claim = NULL WHERE id = ?`, [JSON.stringify(bill.lines), model, billId]);
    await recordEvent(db, billId, AI_ACTOR, 'ai_result', { lines_only: true, model });
    return getBill(db, { id: String(billId) });
  };
  if (row.status === 'saved' || isPaid(row)) return linesOnly();
  let matchedShop = null;
  if (isPendingShop(row.supplier_key)) {
    const shop = await resolveShop(db, bill.shop_name_read);
    if (shop) { await setShop(db, billId, shop); row = { ...row, supplier_key: shop.supplier_key, supplier_name: shop.name }; matchedShop = shop.name; }
  }
  const today = bangkokDate(now);
  const kept = row.doc_date_iso || today;
  const picked = keepDate ? { date: kept, source: 'kept' } : billDateAfterRead(bill.doc_date, kept, today);
  // แบ่งหลายที่ที่ยังไม่ใส่ยอด/รวมไม่เท่ายอดที่ AI อ่าน = คำเตือน SPLIT_PENDING / SPLIT_SUM → ไม่บันทึกเอง
  const warnings = await warningsFor(db, row, { ...bill, drop_split: readSplit(row) }, picked.source, keepDate ? kept : null, picked.date);
  const status = autoSave && row.status === 'draft' && autoSaveAllowed(bill, warnings) ? 'saved' : row.status;
  // AND paid_at IS NULL: ถ้าระหว่างอ่านมีคนบันทึกแล้วทำเครื่องหมายจ่าย ผลอ่านต้องไม่ทับยอด/วันที่ → เก็บแค่รายการ
  const [written] = await db.query(`UPDATE receiving_payable_bills SET doc_ref = ?, doc_date = ?, period = ?, subtotal = ?, discount = ?, vat = ?, total = ?, total_source = ?,
    shop_name_read = ?, doc_kind = ?, lines_json = ?, warnings_json = ?, ocr_status = 'done', ocr_model = ?, status = ?, ocr_claim = NULL, ocr_error = NULL WHERE id = ? AND paid_at IS NULL`,
  [bill.doc_ref, picked.date, periodOfDate(picked.date), bill.subtotal, bill.discount, bill.vat, bill.total, bill.total_source, bill.shop_name_read, bill.doc_kind,
    JSON.stringify(bill.lines), JSON.stringify(warnings), model, status, billId]);
  if (written?.affectedRows === 0) return linesOnly();
  // ช่องที่ AI ใส่ให้ (เฉพาะที่อ่านได้) + บันทึกเองหรือไม่ — ไม่เก็บรายการในบิล
  const set = Object.fromEntries([['doc_ref', bill.doc_ref], ['doc_date', picked.date], ['total', bill.total], ['shop', matchedShop]].filter(([, value]) => value !== null && value !== undefined));
  await recordEvent(db, billId, AI_ACTOR, 'ai_result', { set, auto_saved: status === 'saved' && row.status !== 'saved', warnings: warnings.map(warning => warning.code), model });
  const saved = await getBill(db, { id: String(billId) });
  // บิลที่มาทาง LINE: ใส่คิวให้ iMac พิมพ์ผลตอบในแชท (ไม่ใช้ push)
  if (row.source === 'line' && !isTest(row)) await queueLineNotice(db, saved, { lineMessageId: row.line_message_id });
  return saved;
}
const readFlags = options => ({ keepDate: options?.keep_date === true, autoSave: options?.auto_save === true });
async function readableRow(db, billId, actor) {
  const row = await loadRow(db, billId, actor);
  // Claude ขอให้ AI อ่านบิลจริงไม่ได้: เข้าคิว iMac, อาจบันทึกเอง และอาจทำให้มีข้อความตอบทาง LINE — ให้คนกดเอง
  if (isAgent(actor) && !isTest(row)) throw createReceivingError('AGENT_NO_READ_REQUEST', AGENT_NO_READ_MESSAGE, 403);
  // บิลทดสอบไม่เข้าคิว iMac และไม่เรียก API (ไม่ให้กินโควตา/ไม่ให้ตัวอ่านเห็น) — ลองต่อด้วยการกรอกยอดเอง
  if (isTest(row)) throw createReceivingError('AGENT_TEST_NO_READ', 'บิลทดสอบส่งให้ AI อ่านไม่ได้ (ไม่เข้าคิว iMac) กรอกยอดเองในฟอร์มแทน', 409);
  if (row.status === 'void') fail('บิลนี้ถูกลบแล้ว', 'NOT_DRAFT');
  const [[{ pages }]] = await db.query('SELECT COUNT(*) AS pages FROM receiving_payable_bill_images WHERE bill_id = ?', [billId]);
  if (!Number(pages)) fail('ถ่ายรูปบิลก่อน');
  return row;
}

// ใครอ่านบิล: 'imac' (ค่าเริ่มต้น) = เข้าคิวให้ตัวอ่านบน iMac ใช้ Claude แบบรายเดือน; 'api' = เรียก OpenAI API ทันที (เผื่อย้อนกลับ)
export const payablesReader = (env = process.env) => (String(env.PAYABLES_AI_READER || '').trim().toLowerCase() === 'api' ? 'api' : 'imac');

// ขออ่านบิล: แบบ iMac = เข้าคิวแล้วตอบทันที (ocr_status 'queued'); แบบ API = อ่านเลย
export async function readBill(db, { actor, id, read = extractBillWithVision, now = new Date(), options = {}, reader = payablesReader() }) {
  const billId = positiveId(id);
  const row = await readableRow(db, billId, actor);
  const flags = readFlags(options);
  if (reader === 'imac') {
    await db.query(`UPDATE receiving_payable_bills SET ocr_status = 'queued', read_keep_date = ?, read_auto_save = ?, ocr_claim = NULL, ocr_claimed_at = NULL,
      ocr_queued_at = NOW(), ocr_attempts = 0, ocr_error = NULL WHERE id = ?`, [flags.keepDate ? 1 : 0, flags.autoSave ? 1 : 0, billId]);
    await recordEvent(db, billId, actorOf(actor), 'read_request', { reader: 'imac', keep_date: flags.keepDate, auto_save: flags.autoSave });
    return getBill(db, { id: String(billId), actor });
  }
  const [images] = await db.query('SELECT page_no, mime_type, size_bytes, image_data FROM receiving_payable_bill_images WHERE bill_id = ? ORDER BY page_no', [billId]);
  const rateKey = `payable:${actor.rateKey}`;
  checkOcrRateLimit(rateKey, { dryRun: true });
  checkOcrRateLimit(rateKey);
  await db.query(`UPDATE receiving_payable_bills SET ocr_status = 'pending' WHERE id = ?`, [billId]);
  await recordEvent(db, billId, actorOf(actor), 'read_request', { reader: 'api', keep_date: flags.keepDate, auto_save: flags.autoSave });
  const today = bangkokDate(now);
  let result;
  try {
    let knownAliases = [];
    try { knownAliases = await fetchSupplierConfirmedAliases(db, row.supplier_key, 50); } catch { /* ใช้เป็นตัวช่วยเท่านั้น */ }
    // delivery_date = วันนี้ ใช้อ้างอิงปีของวันที่บนบิล (พ.ศ. 2 หลัก) ตามตัวอ่านบิลรับสินค้า
    result = await read({ images, document: { supplier_name_text: row.supplier_name, delivery_date: today }, knownAliases, marketOrder: false });
  } catch (error) {
    await db.query(`UPDATE receiving_payable_bills SET ocr_status = 'failed' WHERE id = ?`, [billId]);
    await recordEvent(db, billId, AI_ACTOR, 'read_failed', { error: String(error?.message || error || '').slice(0, 120) || null, gave_up: true });
    throw error;
  }
  return applyRead(db, row, result, { ...flags, now });
}

// ---- ตัวอ่านบน iMac (scripts/payables-ai-runner.mjs) ใช้ Claude Code ที่ล็อกอินแบบรายเดือน
const CLAIM_STALE_MINUTES = 15;
const MAX_ATTEMPTS = 3;
export async function runnerStatus(db) {
  const [rows] = await db.query(`SELECT ocr_status, COUNT(*) AS n FROM receiving_payable_bills WHERE status <> 'void' AND is_test = 0 AND ocr_status IN ('queued', 'reading') GROUP BY ocr_status`);
  const count = name => Number(rows.find(row => row.ocr_status === name)?.n || 0);
  return { queued: count('queued'), reading: count('reading') };
}
// เลขที่บิล (ลองบิลจริง 14 ธ.ค. 69: ใบเสร็จ POS ของแพปลาภูเก็ตพิมพ์เลขชิดขวาบรรทัดบนป้าย "เลขที่:" → AI ตอบ null ทั้ง 2 ใบ)
// เพิ่มเฉพาะคำสั่งของวางบิลเจ้าหนี้ ไม่แตะคำสั่งกลางของหน้ารับสินค้า
export const PAYABLE_REF_HINT = `กติกาเพิ่มสำหรับ doc_ref (เลขที่บิล):
- ใบเสร็จจากเครื่อง POS / ใบเสร็จม้วน มักพิมพ์ป้ายชิดซ้าย (เช่น "เลขที่:", "เลขที่ใบเสร็จ", "No.", "Receipt No.", "Bill No.", "INV") แต่ตัวเลขชิดขวา และตัวเลขอาจอยู่บรรทัดเดียวกัน บรรทัดบน หรือบรรทัดล่างของป้ายก็ได้ ให้จับคู่ป้ายกับตัวเลขชิดขวาที่อยู่ใกล้ที่สุดในหัวบิล แล้วใส่ตัวเลขนั้นเป็น doc_ref ตามที่พิมพ์ (รวมเลข 0 นำหน้า)
- ห้ามใช้ เบอร์โทร เลขผู้เสียภาษี รหัสไปรษณีย์ วันที่ เวลา เลขโต๊ะ หรือจำนวนเงิน เป็น doc_ref
- ถ้าหัวบิลไม่มีป้ายเลขที่และไม่มีเลขเอกสารจริง ให้ doc_ref = null`;
// จองบิลที่รอนานสุด 1 ใบ (จองค้างเกิน 15 นาที = ตัวอ่านหลุด จองใหม่ได้) แล้วส่งคำสั่ง+schema+หน้าบิลให้ตัวอ่าน
export async function runnerClaim(db, { now = new Date() } = {}) {
  const claim = crypto.randomUUID();
  const [result] = await db.query(`UPDATE receiving_payable_bills SET ocr_status = 'reading', ocr_claim = ?, ocr_claimed_at = NOW(), ocr_attempts = ocr_attempts + 1
    WHERE status <> 'void' AND is_test = 0 AND (ocr_status = 'queued' OR (ocr_status = 'reading' AND ocr_claimed_at < NOW() - INTERVAL ${CLAIM_STALE_MINUTES} MINUTE))
    ORDER BY ocr_queued_at, id LIMIT 1`, [claim]);
  if (!result.affectedRows) return { task: null };
  const [rows] = await db.query(`${SELECT_BILL} WHERE b.ocr_claim = ? LIMIT 1`, [claim]);
  if (!rows.length) return { task: null };
  const row = rows[0];
  const [pages] = await db.query('SELECT page_no, mime_type FROM receiving_payable_bill_images WHERE bill_id = ? ORDER BY page_no', [row.id]);
  const today = bangkokDate(now);
  const prompt = `${BILL_OCR_SYSTEM_PROMPT.trim()}\n\n${PAYABLE_REF_HINT}\n\nอ่านบิลทั้งหมด ${pages.length} หน้า และส่งคืนเฉพาะ JSON ตามโครงสร้างที่กำหนด`
    + `\ndelivery_date (ใช้อ้างอิงปีเท่านั้น): ${today}\n`
    + (isPendingShop(row.supplier_key) ? 'ร้าน: ผู้ใช้ไม่ได้เลือก (ส่งมาทาง LINE) ให้อ่านชื่อร้าน/ผู้ขายจากหัวบิลใส่ supplier_name ตามที่พิมพ์' : `ร้านตามที่ผู้ใช้เลือก: ${row.supplier_name}`);
  return { task: {
    bill_id: Number(row.id), claim, supplier_name: row.supplier_name, prompt, schema: BILL_OCR_JSON_SCHEMA.schema,
    pages: pages.map(page => ({ page_no: Number(page.page_no), path: `/api/payables/runner/bills/${Number(row.id)}/pages/${Number(page.page_no)}`,
      file_extension: page.mime_type === 'image/png' ? '.png' : page.mime_type === 'image/webp' ? '.webp' : '.jpg' })),
  } };
}
async function claimedRow(db, id, claim) {
  const billId = positiveId(id);
  const row = await loadRow(db, billId);
  if (typeof claim !== 'string' || !claim || row.ocr_claim !== claim || row.ocr_status !== 'reading') throw createReceivingError('CLAIM_EXPIRED', 'การจองหมดอายุ', 409);
  return row;
}
export async function runnerResult(db, { id, body = {}, now = new Date() }) {
  const row = await claimedRow(db, id, body?.claim);
  if (!body?.analysis || typeof body.analysis !== 'object' || Array.isArray(body.analysis)) fail('ไม่มีผลอ่านบิล');
  const model = `imac:${String(body.model || 'claude').slice(0, 60)}`;
  const result = normalizeOcrPayload(body.analysis, model, { marketOrder: false, deliveryDate: bangkokDate(now) });
  // เลขที่ตัวเลขล้วนที่ตัวกรองกลางตัดทิ้ง (เช่น 06052210) เอากลับมาจากผลอ่านเดิม ถ้าไม่ใช่รูปแบบเบอร์โทร/เลขภาษี
  if (!result.doc_ref) result.doc_ref = payableRef(body.analysis.doc_ref);
  return applyRead(db, row, result, { keepDate: Number(row.read_keep_date) === 1, autoSave: Number(row.read_auto_save) === 1, now });
}
// อ่านไม่สำเร็จ: ลองใหม่ได้ 3 ครั้ง แล้วขึ้น "อ่านไม่ได้" ให้คนกรอกเอง
export async function runnerFail(db, { id, body = {} }) {
  const row = await claimedRow(db, id, body?.claim);
  const giveUp = Number(row.ocr_attempts) >= MAX_ATTEMPTS;
  await db.query(`UPDATE receiving_payable_bills SET ocr_status = ?, ocr_claim = NULL, ocr_error = ? WHERE id = ?`,
    [giveUp ? 'failed' : 'queued', String(body?.error || '').slice(0, 255) || null, Number(row.id)]);
  await recordEvent(db, row.id, AI_ACTOR, 'read_failed', { error: String(body?.error || '').slice(0, 120) || null, gave_up: giveUp });
  if (giveUp && row.source === 'line') await queueLineNotice(db, { id: Number(row.id), source: 'line', ocr_status: 'failed' }, { lineMessageId: row.line_message_id });
  return { id: Number(row.id), ocr_status: giveUp ? 'failed' : 'queued' };
}
// ตัวอ่านใช้ไม่ได้ทั้งรอบ (โควตาหมด/ไม่ได้ล็อกอิน): คืนเข้าคิวโดยไม่นับครั้ง
export async function runnerRelease(db, { id, body = {} }) {
  const row = await claimedRow(db, id, body?.claim);
  await db.query(`UPDATE receiving_payable_bills SET ocr_status = 'queued', ocr_claim = NULL, ocr_attempts = GREATEST(ocr_attempts - 1, 0) WHERE id = ?`, [Number(row.id)]);
  return { id: Number(row.id), ocr_status: 'queued' };
}

// บันทึกได้เมื่อมีร้านจริง วันที่ และยอดรวม และ (ถ้าแบ่งหลายที่) ยอดทุกที่ครบและรวมเท่ายอดบิล — ใช้ทุกทางที่ทำให้บิลเป็น "บันทึกแล้ว" (แก้ กู้คืน)
// คืน null = บันทึกได้ · { code, message } = บันทึกไม่ได้ (แบ่งหลายที่ไม่ครบ/ไม่เท่า = SPLIT_SUM)
const saveProblem = (row, next) => {
  if (isPendingShop(row.supplier_key)) return { code: 'VALIDATION_FAILED', message: 'เลือกร้านก่อนบันทึก' };
  if (!next.doc_date || next.total === null || next.total === undefined) return { code: 'VALIDATION_FAILED', message: 'ใส่วันที่และยอดรวมก่อนบันทึก' };
  const split = splitSaveProblem(next.drop_split, next.total);
  return split ? { code: 'SPLIT_SUM', message: split } : null;
};
const failSave = problem => { throw createReceivingError(problem.code, problem.message, 422); };
// คำเตือนใหม่ของบิลหลังแก้/กู้คืน: เตือนเรื่องวันที่จากตอนอ่านคงไว้ จนกว่าคนจะแก้วันที่เอง + ซ้ำ/รับของแล้ว/ไม่รู้ร้าน คิดใหม่จากข้อมูลตอนนี้
async function rewarn(db, row, next, { totalEdited = false, dateEdited = false } = {}) {
  const lines = next.lines || [];
  const bill = { ...next, total_source: totalEdited ? 'bill' : next.total_source, vat: num(row.vat), discount: num(row.discount),
    line_sum: lines.some(line => line.amount !== null) ? Math.round(lines.reduce((sum, line) => sum + (Number(line.amount) || 0), 0) * 100) / 100 : null };
  const kept = dateEdited ? [] : (next.warnings || []).filter(warning => ['NO_DATE', 'DATE_ODD', 'DATE_DIFFERS'].includes(warning.code));
  return { bill, warnings: [...kept, ...await warningsFor(db, row, bill, null)] };
}
// ช่องที่เปลี่ยนจริง: { ช่อง: [ก่อน, หลัง] } (ไม่มีช่องไหนเปลี่ยน = {})
const EVENT_FIELDS = ['doc_ref', 'doc_date', 'total', 'note', 'status', 'shop', 'drop_place', 'drop_section', 'drop_split'];
const plain = value => (value === undefined || value === '' ? null : value);
export function fieldChanges(before, after) {
  const out = {};
  for (const field of EVENT_FIELDS) {
    const a = plain(before[field]), b = plain(after[field]);
    const same = a === b || (field === 'total' && a !== null && b !== null && Number(a) === Number(b))
      || (field === 'drop_split' && JSON.stringify(a) === JSON.stringify(b)); // แถวเรียงลำดับเดียวกันเสมอ ({ place, section, amount })
    if (!same) out[field] = [a, b];
  }
  return out;
}

// แก้/บันทึกจากฟอร์มตรวจ: เปลี่ยนวันที่ = ย้ายเดือนที่นับยอดตามไปด้วย; บันทึกต้องมีวันที่และยอดรวม
export async function updateBill(db, { id, body, now = new Date(), actor = null }) {
  const billId = positiveId(id);
  let row = writable(await loadRow(db, billId, actor), actor);
  if (row.status === 'void') fail('บิลนี้ถูกลบแล้ว', 'NOT_DRAFT');
  const before = { ...view(row), shop: row.supplier_name };
  const edits = validation(() => editsFromBody(body, { today: bangkokDate(now) }));
  // จ่ายแล้ว: ยอด ร้าน วันที่บนบิล และสถานะล็อก (ส่งค่าเดิมซ้ำได้) · ยังไม่จ่ายแต่จะแก้ช่องเหล่านี้: เขียนเฉพาะถ้ายังไม่มีใครทำเครื่องหมายจ่ายระหว่างนั้น
  const lockedFields = paidLockedFields({ ...view(row) }, edits);
  if (isPaid(row) && lockedFields.length) paidLocked(lockedFields);
  const guard = lockedFields.length ? ' AND paid_at IS NULL' : '';
  // เลือกร้าน (บิลจาก LINE ที่ AI จับคู่ร้านไม่ได้ หรือเปลี่ยนร้าน): ต้องเป็นร้านในทะเบียน
  if (edits.supplier_key && edits.supplier_key !== row.supplier_key) {
    const name = await supplierName(db, parseKey(edits.supplier_key));
    if (await setShop(db, billId, { supplier_key: edits.supplier_key, name }) === 0) paidLocked(lockedFields);
    row = { ...row, supplier_key: edits.supplier_key, supplier_name: name };
  }
  delete edits.supplier_key;
  const next = { ...view(row), ...edits };
  const problem = next.status === 'saved' ? saveProblem(row, next) : null;
  if (problem) failSave(problem);
  const { bill, warnings } = await rewarn(db, row, next, { totalEdited: 'total' in edits, dateEdited: 'doc_date' in edits });
  // ที่ลงของไม่ล็อกตามเครื่องหมายจ่าย (เป็นการจัดกลุ่ม ไม่ใช่เงิน) — guard มีเฉพาะเมื่อแก้ยอด/ร้าน/วันที่/สถานะ
  // แบ่งหลายที่ก็ไม่ล็อกตามเครื่องหมายจ่าย (จัดใหม่ได้ แต่ saveProblem บังคับให้รวมเท่ายอดที่ล็อกไว้)
  const split = readSplit(bill);
  const [written] = await db.query(`UPDATE receiving_payable_bills SET doc_ref = ?, doc_date = ?, period = ?, total = ?, total_source = ?, note = ?, status = ?, warnings_json = ?, drop_place = ?, drop_section = ?, drop_split_json = ? WHERE id = ?${guard}`,
    [bill.doc_ref, bill.doc_date, bill.doc_date ? periodOfDate(bill.doc_date) : row.period, bill.total, bill.total_source, bill.note, bill.status, JSON.stringify(warnings),
      split ? null : bill.drop_place || null, split ? null : bill.drop_section || null, split ? JSON.stringify(split) : null, billId]);
  if (written?.affectedRows === 0) paidLocked(lockedFields);
  const changes = fieldChanges(before, { ...bill, drop_split: split, shop: row.supplier_name });
  // Claude แก้บิลจริง: ลงประวัติทุกครั้ง แม้ไม่มีช่องไหนเปลี่ยน (คำเตือนของบิลถูกคิดใหม่และเขียนทับแล้ว)
  // และเก็บที่มาของยอด (total_source) ก่อน→หลังด้วย ให้ย้อนได้ครบทุกช่องที่ Claude เปลี่ยน (ร้านเก็บเป็นชื่อ + รหัสร้าน)
  const who = actorOf(actor);
  if (who.reason) {
    if ((row.total_source || null) !== (bill.total_source || null)) changes.total_source = [row.total_source || null, bill.total_source || null];
    if (changes.shop) changes.supplier_key = [before.supplier_key, row.supplier_key];
  }
  if (Object.keys(changes).length || who.reason) await recordEvent(db, billId, who, 'update', changes);
  return getBill(db, { id: String(billId), actor });
}

// ลบ = ซ่อน (status 'void') เก็บว่าใครลบ เมื่อไร และสถานะก่อนลบ ไว้กู้คืน · ลบซ้ำไม่ทับของเดิม
export async function voidBill(db, { id, actor = null }) {
  const billId = positiveId(id);
  const row = writable(await loadRow(db, billId, actor), actor);
  if (row.status === 'void') return { id: billId, status: 'void' };
  // จ่ายแล้วลบไม่ได้ (บิลที่ลบไม่มีวันเป็น "จ่ายแล้ว") — AND paid_at IS NULL กันคนทำเครื่องหมายจ่ายพร้อมกัน
  if (isPaid(row)) throw createReceivingError('PAID_LOCKED', 'บิลนี้ทำเครื่องหมายจ่ายแล้ว ลบไม่ได้ ยกเลิกจ่ายก่อนแล้วค่อยลบ', 409);
  const who = actorOf(actor);
  const [result] = await db.query(`UPDATE receiving_payable_bills SET status = 'void', status_before_void = ?, voided_at = NOW(), voided_by_name = ? WHERE id = ? AND status <> 'void' AND paid_at IS NULL`,
    [String(row.status).slice(0, 16), who.name, billId]);
  if (result?.affectedRows === 0) {
    const now = await loadRow(db, billId, actor);
    if (now.status === 'void') return { id: billId, status: 'void' };
    throw createReceivingError('PAID_LOCKED', 'บิลนี้ทำเครื่องหมายจ่ายแล้ว ลบไม่ได้ ยกเลิกจ่ายก่อนแล้วค่อยลบ', 409);
  }
  await recordEvent(db, billId, who, 'void', { status: row.status });
  return { id: billId, status: 'void' };
}

// กู้คืนบิลที่ลบ: กลับเป็นสถานะก่อนลบ (ไม่รู้ = ร่าง) · จะกลับเป็น "บันทึกแล้ว" แต่ตอนนี้บันทึกไม่ได้ (ไม่รู้ร้าน/ไม่มีวันที่/ไม่มียอด) = กลับเป็นร่าง
// คิว AI: บิลที่ลบระหว่างรออ่าน/กำลังอ่าน (ตัวอ่านข้ามบิลที่ลบ จึงค้างสถานะนั้นไว้) → เข้าคิวใหม่ (ขออ่านไว้แล้วแต่ยังไม่ได้ผล)
// ถ้าระบบใช้ตัวอ่านแบบ API หรือเป็นบิลทดสอบ (ไม่มีตัวอ่านมารับ) → 'none' ให้กด "ให้ AI อ่านใหม่" เอง · ผลของการจองเก่าที่ส่งมาทีหลังถูกปฏิเสธ (จองหมดอายุ)
// Claude กู้คืนบิลจริง (16 ธ.ค. 2569): ไม่ส่งเข้าคิว AI (= 'none' และประวัติบอก read_skipped: 'agent') ให้คนกด "ให้ AI อ่านใหม่" เอง
const READ_WAITING = ['queued', 'reading', 'pending'];
export async function restoreBill(db, { id, actor = null, reader = payablesReader() }) {
  const billId = positiveId(id);
  const row = writable(await loadRow(db, billId, actor), actor);
  if (row.status !== 'void') fail('บิลนี้ไม่ได้ถูกลบ กู้คืนไม่ได้', 'NOT_DRAFT');
  const wanted = ['draft', 'saved'].includes(row.status_before_void) ? row.status_before_void : 'draft';
  const current = { ...view(row), status: wanted };
  const status = wanted === 'saved' && saveProblem(row, current) ? 'draft' : wanted;
  const { warnings } = await rewarn(db, row, { ...current, status });
  const waiting = READ_WAITING.includes(row.ocr_status);
  const agentSkip = waiting && reader === 'imac' && !isTest(row) && isAgent(actor);
  const requeue = waiting && reader === 'imac' && !isTest(row) && !agentSkip;
  const queue = requeue ? ", ocr_status = 'queued', ocr_claim = NULL, ocr_claimed_at = NULL, ocr_queued_at = NOW(), ocr_attempts = 0, ocr_error = NULL"
    : waiting ? ", ocr_status = 'none', ocr_claim = NULL, ocr_claimed_at = NULL" : '';
  // บิลที่ลบไม่มีวันมีเครื่องหมายจ่าย (ลบบิลที่จ่ายแล้วไม่ได้) — ข้อมูลเก่า/แก้ด้วยมือที่หลุดมา: กลับเป็นร่าง = ล้างเครื่องหมาย (ร่างที่ "จ่ายแล้ว" มีไม่ได้)
  const clearPaid = isPaid(row) && status !== 'saved';
  const unpay = clearPaid ? ', paid_at = NULL, paid_method = NULL, paid_note = NULL, paid_by_name = NULL, paid_marked_at = NULL' : '';
  const [result] = await db.query(`UPDATE receiving_payable_bills SET status = ?, warnings_json = ?, status_before_void = NULL, voided_at = NULL, voided_by_name = NULL${queue}${unpay}
    WHERE id = ? AND status = 'void'`, [status, JSON.stringify(warnings), billId]);
  if (!Number(result?.affectedRows)) fail('บิลนี้ไม่ได้ถูกลบ กู้คืนไม่ได้', 'NOT_DRAFT');
  await recordEvent(db, billId, actorOf(actor), 'restore', { status, ...(status !== wanted ? { wanted } : {}), ...(waiting ? { read: requeue ? 'queued' : 'none' } : {}), ...(agentSkip ? { read_skipped: 'agent' } : {}),
    ...(clearPaid ? { paid_cleared: row.paid_at_iso } : {}) });
  return getBill(db, { id: String(billId), actor });
}

// ---- จ่ายแล้ว / ยังไม่จ่าย (เจ้าของ 15 ธ.ค. 2569): "ทำเครื่องหมายจ่ายแล้ว" เป็นแค่บันทึกในบัญชี ระบบไม่ได้โอนหรือจ่ายเงิน
// ทำได้เฉพาะบิลที่บันทึกแล้วและไม่ถูกลบ · ทำซ้ำ = แก้รายละเอียดการจ่าย (บันทึกว่าแก้อะไร) · ยกเลิกจ่ายได้เสมอ
const paidLocked = fields => { throw createReceivingError('PAID_LOCKED', paidLockMessage(fields.length ? fields : ['ยอดรวม ร้าน วันที่บนบิล']), 409); };
const payOf = row => (isPaid(row) ? { paid_at: row.paid_at_iso, method: row.paid_method || null, note: row.paid_note || null } : null);
export async function payBill(db, { id, body, now = new Date(), actor = null }) {
  const billId = positiveId(id);
  const row = writable(await loadRow(db, billId, actor), actor);
  if (row.status === 'void') fail('บิลนี้ถูกลบแล้ว', 'NOT_DRAFT');
  if (row.status !== 'saved') throw createReceivingError('NOT_SAVED', 'บันทึกบิลก่อน แล้วค่อยทำเครื่องหมายจ่ายแล้ว', 409);
  const pay = validation(() => payFromBody(body, { today: bangkokDate(now) }));
  const before = payOf(row);
  const changed = before ? Object.fromEntries(['paid_at', 'method', 'note'].filter(key => before[key] !== pay[key]).map(key => [key, [before[key], pay[key]]])) : null;
  if (changed && !Object.keys(changed).length) return getBill(db, { id: String(billId), actor }); // เหมือนเดิมทุกช่อง: ไม่เขียน ไม่ลงประวัติ
  const who = actorOf(actor);
  const [result] = await db.query(`UPDATE receiving_payable_bills SET paid_at = ?, paid_method = ?, paid_note = ?, paid_by_name = ?, paid_marked_at = NOW()
    WHERE id = ? AND status = 'saved'`, [pay.paid_at, pay.method, pay.note, who.name, billId]);
  if (result?.affectedRows === 0) throw createReceivingError('NOT_SAVED', 'บิลนี้ถูกย้ายเป็นร่างหรือถูกลบไปแล้ว โหลดใหม่แล้วลองอีกครั้ง', 409);
  await recordEvent(db, billId, who, 'pay', changed ? { paid_at: pay.paid_at, method: pay.method, changed } : { paid_at: pay.paid_at, method: pay.method, ...(pay.note ? { note: pay.note } : {}) });
  return getBill(db, { id: String(billId), actor });
}
export async function unpayBill(db, { id, actor = null }) {
  const billId = positiveId(id);
  const row = writable(await loadRow(db, billId, actor), actor);
  if (!isPaid(row)) throw createReceivingError('NOT_PAID', 'บิลนี้ยังไม่ได้ทำเครื่องหมายจ่าย ไม่มีอะไรต้องยกเลิก', 409);
  const [result] = await db.query(`UPDATE receiving_payable_bills SET paid_at = NULL, paid_method = NULL, paid_note = NULL, paid_by_name = NULL, paid_marked_at = NULL
    WHERE id = ? AND paid_at IS NOT NULL`, [billId]);
  if (result?.affectedRows === 0) throw createReceivingError('NOT_PAID', 'บิลนี้ยังไม่ได้ทำเครื่องหมายจ่าย ไม่มีอะไรต้องยกเลิก', 409);
  // หมายเหตุการจ่ายเดิมเก็บไว้ด้วย (ยกเลิกจ่ายล้างช่องนี้ ประวัติต้องเอาคืนได้)
  await recordEvent(db, billId, actorOf(actor), 'unpay', { paid_at: row.paid_at_iso, method: row.paid_method || null, ...(row.paid_note ? { note: row.paid_note } : {}) });
  return getBill(db, { id: String(billId), actor });
}

const periodOf = (value, now) => {
  if (value === undefined || value === null || value === '') return bangkokDate(now).slice(0, 7);
  if (!validPeriod(value)) fail('เดือนไม่ถูกต้อง');
  return value;
};

// ช่วงวันของหน้ารวม (เจ้าของ 11 ธ.ค. 69 แบ่งรอบ 1–15 / 16–สิ้นเดือน): from–to ตามวันที่บนบิล ไม่เกิน 62 วัน
// ช่วงวันที่ (หน้ารวม): ทุกร้านไม่เกิน 62 วัน · ร้านเดียว (supplier_key) ย้อนได้ถึง 366 วัน (15 ธ.ค. 2569 "ทั้งปีของร้านนี้")
// ร้านเดียวทั้งปีมีราว 1–3 บิลต่อวัน ยังไม่ถึงเพดานรายการ 2000
export const MAX_RANGE_DAYS = 62;
export const MAX_SHOP_RANGE_DAYS = 366;
const shopFilter = query => (query.supplier_key === undefined || query.supplier_key === '' ? null : parseKey(query.supplier_key).key);
const rangeOf = query => {
  if (query.from === undefined && query.to === undefined) return null;
  if (!validDate(query.from) || !validDate(query.to) || query.from > query.to) fail('ช่วงวันที่ไม่ถูกต้อง');
  const days = (Date.parse(`${query.to}T00:00:00Z`) - Date.parse(`${query.from}T00:00:00Z`)) / 86400000;
  if (days > MAX_RANGE_DAYS && !shopFilter(query)) fail(`ช่วงวันที่ยาวเกิน ${MAX_RANGE_DAYS} วัน (เลือกร้านเดียวดูได้ถึง ${MAX_SHOP_RANGE_DAYS} วัน)`);
  if (days > MAX_SHOP_RANGE_DAYS) fail(`ช่วงวันที่ยาวเกิน ${MAX_SHOP_RANGE_DAYS} วัน`);
  return [query.from, query.to];
};
// ตัวกรองที่ลงของ (16 ธ.ค. 2569): SQL ดึงชุดที่ใหญ่กว่า (บิลแบ่งหลายที่ทุกใบ, payables-logic.js dropSql) แล้วตัดสินใน JS ด้วย dropNarrow ชุดเดียวกันทุกหน้า
// ภายใต้ตัวกรอง เงินของบิลแบ่งหลายที่ = เฉพาะส่วนของแถวที่ตรง (บิลนับ 1 ใบ จ่าย/ยังไม่จ่ายตามบิล) · คำตอบมี by_place (ยอดแยกที่ × ส่วน)
const SUMMARY_COLUMNS = 'supplier_key, supplier_name, status, total, paid_at IS NOT NULL AS paid, drop_place, drop_section, drop_split_json';
const narrowRows = (rows, drop) => rows.map(row => dropNarrow(row, drop)).filter(Boolean);
export async function summary(db, { query = {}, now = new Date(), actor = null }) {
  const range = rangeOf(query);
  const shop = shopFilter(query);
  const drop = validation(() => dropQuery(query));
  const extra = dropSql(drop);
  const byShop = shop ? ' AND supplier_key = ?' : '';
  const shown = drop.drop_place || drop.drop_section ? drop : {};
  if (range) {
    const [rows] = await db.query(`SELECT ${SUMMARY_COLUMNS} FROM receiving_payable_bills WHERE doc_date BETWEEN ? AND ? AND status <> 'void'${hideTest(actor)}${byShop}${extra.sql}`,
      [...range, ...(shop ? [shop] : []), ...extra.params]);
    const matched = narrowRows(rows, drop);
    return { from: range[0], to: range[1], ...(shop ? { supplier_key: shop } : {}), ...shown, ...summarize(matched), by_place: placeSplit(matched) };
  }
  const period = periodOf(query.period, now);
  const [rows] = await db.query(`SELECT ${SUMMARY_COLUMNS} FROM receiving_payable_bills WHERE period = ? AND status <> 'void'${hideTest(actor)}${byShop}${extra.sql}`,
    [period, ...(shop ? [shop] : []), ...extra.params]);
  const matched = narrowRows(rows, drop);
  return { period, ...(shop ? { supplier_key: shop } : {}), ...shown, ...summarize(matched), by_place: placeSplit(matched) };
}

// บิลของวันที่เลือก / ช่วงวัน (หน้ารวม) ตามวันที่บนบิล หรือของร้านในเดือน
export const RECENT_LIMIT = 30;
export const DELETED_LIMIT = 500;
// ภายใต้ตัวกรองที่ลงของ: ทุกรายการมี drop_amount = ส่วนของที่ที่กรอง (บิลที่ไม่แบ่ง = ยอดบิล) · ไม่กรอง = รายการเหมือนเดิมทุกตัวอักษร
const withPortion = (rows, filter, actor, shape) => rows.map(row => (filter.drop_place || filter.drop_section ? { ...shape(row), drop_amount: dropPortion(row, filter) } : shape(row)));
const OTHER_LIST_KEYS = ['recent', 'date', 'from', 'to', 'period', 'supplier_key', 'drop_place', 'drop_section'];
export async function listBills(db, { query = {}, actor = null }) {
  // ที่ลบแล้ว (15 ธ.ค. 2569): ลบล่าสุดก่อน · บิลที่ลบก่อนมีบันทึกเวลาลบ ไว้ท้าย · ใช้ร่วมกับแบบอื่นไม่ได้ (ไม่กรองวัน/ร้าน)
  if (query.deleted !== undefined) {
    if (String(query.deleted) !== '1') fail('รายการไม่ถูกต้อง');
    if (OTHER_LIST_KEYS.some(key => query[key] !== undefined)) fail('รายการที่ลบแล้วใช้ร่วมกับตัวกรองอื่นไม่ได้');
    const [rows] = await db.query(`${SELECT_BILL} WHERE b.status = 'void'${hideTest(actor, 'b.is_test')}
      ORDER BY b.voided_at IS NULL, b.voided_at DESC, b.id DESC LIMIT ${DELETED_LIMIT}`);
    return { items: rows.map(row => view(row, [], actor)) };
  }
  // ล่าสุด (เจ้าของ 14 ธ.ค. 69 "ต้องขึ้นเป็นการ์ดแบบประวัติเลย"): บิลที่เพิ่งถ่าย ใหม่สุดก่อน ไม่ว่าวันที่บนบิลเป็นวันไหน
  if (query.recent !== undefined) {
    if (String(query.recent) !== '1') fail('รายการไม่ถูกต้อง');
    const [rows] = await db.query(`${SELECT_BILL} WHERE b.status <> 'void'${hideTest(actor, 'b.is_test')} ORDER BY b.id DESC LIMIT ${RECENT_LIMIT}`);
    return { items: rows.map(row => view(row, [], actor)) };
  }
  const params = [];
  // คนทั่วไปไม่เห็นบิลทดสอบ (ต่อท้ายเงื่อนไขแรก แบบเดียวกันทุกแบบรายการ)
  let where = `b.status <> 'void'${hideTest(actor, 'b.is_test')}`;
  const range = rangeOf(query);
  if (range) {
    where += ' AND b.doc_date BETWEEN ? AND ?'; params.push(...range);
  } else if (query.date !== undefined) {
    if (!validDate(query.date)) fail('วันที่ไม่ถูกต้อง');
    where += ' AND b.doc_date = ?'; params.push(query.date);
  } else {
    if (!validPeriod(query.period)) fail('เดือนไม่ถูกต้อง');
    where += ' AND b.period = ?'; params.push(query.period);
  }
  const shop = shopFilter(query);
  if (shop) { where += ' AND b.supplier_key = ?'; params.push(shop); }
  const filter = validation(() => dropQuery(query));
  const drop = dropSql(filter, 'b.');
  where += drop.sql; params.push(...drop.params);
  // เพดานใช้กับชุดที่ดึงจากฐาน (บิลที่ตรง + บิลแบ่งหลายที่) แล้วค่อยตัดใน JS — ไม่มีบิลที่ตรงหลุดเพราะบิลที่ไม่ตรง (ไม่ตรงมีแค่บิลแบ่งหลายที่)
  const [rows] = await db.query(`${SELECT_BILL} WHERE ${where} ORDER BY b.doc_date DESC, b.id DESC LIMIT ${range ? 2000 : 500}`, params);
  return { items: withPortion(rows.filter(row => dropMatches(row, filter)), filter, actor, row => view(row, [], actor)) };
}

// ---- รอบวางบิลของร้าน (นักบัญชีขอ 16 ธ.ค. 2569 ผ่านเจ้าของ: ร้านวางบิลเดือนละครั้ง เช่น 1–30 พ.ย. แต่ระบบตัดเป็น 1–15 / 16–30)
// ตั้งได้เฉพาะร้านจริงในทะเบียน (sm:/pg:) · ร้านที่ไม่ได้ตั้ง และบิลที่ยังไม่รู้ร้าน = 'half' · Claude ตั้งไม่ได้ (ไม่ใช่งานของบิล)
const cycleView = row => ({ supplier_key: row.supplier_key, cycle: CYCLES.includes(row.cycle) ? row.cycle : 'half', updated_by_name: row.updated_by_name || null, updated_at: row.updated_at || null });
// อ่านอย่างเดียว · ชื่อ/รหัสร้านมาด้วย (16 ธ.ค. 2569 หน้าตั้งค่าร้าน): ร้านเดือนละครั้งที่ไม่อยู่ใน 200 ร้านแรกของ GET /suppliers ก็ขึ้นชื่อได้
// คำสั่งเดียว (ตารางรอบเล็ก) · ชื่อจากสองตารางคนละ collation จึงคืนแยกคอลัมน์แล้วเลือกใน JS ไม่ COALESCE ใน SQL · ร้านที่หายจากทะเบียน = supplier_name null
export async function listCycles(db) {
  const [rows] = await db.query(`SELECT c.supplier_key, c.cycle, c.updated_by_name, c.updated_at, sm.name AS sm_name, sm.code AS sm_code, pg.name AS pg_name, pg.code AS pg_code
    FROM receiving_payable_supplier_cycles c
    LEFT JOIN supplier_masters sm ON c.supplier_key LIKE 'sm:%' AND sm.id = CAST(SUBSTRING(c.supplier_key, 4) AS UNSIGNED)
    LEFT JOIN product_groups pg ON c.supplier_key LIKE 'pg:%' AND pg.id = CAST(SUBSTRING(c.supplier_key, 4) AS UNSIGNED) AND COALESCE(pg.is_internal, 0) = 0
    ORDER BY c.supplier_key`);
  const text = value => (value === null || value === undefined ? '' : String(value).trim());
  return { items: rows.map(row => ({ ...cycleView(row), supplier_name: text(row.sm_name) || text(row.pg_name) || null, code: text(row.sm_code) || text(row.pg_code) || null })) };
}
export async function setCycle(db, { key, body = {}, actor = null }) {
  if (isAgent(actor)) throw createReceivingError('AGENT_READ_ONLY', AGENT_READ_ONLY_MESSAGE, 403); // ด่านซ้ำ (route ปฏิเสธก่อนแล้ว)
  const parsed = parseKey(key);
  const cycle = body && typeof body === 'object' && !Array.isArray(body) ? body.cycle : undefined;
  if (!CYCLES.includes(cycle)) fail('รอบวางบิลต้องเป็น half (เดือนละ 2 รอบ) หรือ month (เดือนละครั้ง)');
  await supplierName(db, parsed); // ต้องเป็นร้านในทะเบียน (ไม่มี = 404)
  // upsert: กดซ้ำ/สองเครื่องพร้อมกัน = แถวเดียว ค่าสุดท้ายชนะ · เก็บ 'half' เป็นแถวด้วย (รู้ว่าใครเปลี่ยนกลับเมื่อไร)
  await db.query(`INSERT INTO receiving_payable_supplier_cycles (supplier_key, cycle, updated_by_name) VALUES (?, ?, ?)
    ON DUPLICATE KEY UPDATE cycle = VALUES(cycle), updated_by_name = VALUES(updated_by_name), updated_at = CURRENT_TIMESTAMP`, [parsed.key, cycle, actorOf(actor).name]);
  const [rows] = await db.query('SELECT supplier_key, cycle, updated_by_name, updated_at FROM receiving_payable_supplier_cycles WHERE supplier_key = ?', [parsed.key]);
  return cycleView(rows[0] || { supplier_key: parsed.key, cycle });
}
// รอบจ่ายตามรอบวางบิลของแต่ละร้าน: อ่านครั้งเดียว (ต่อตารางรอบของร้าน) แล้วแยกในหน้าเดียวกัน → ยอด จำนวนบิล ร่าง และรายการมาจากแถวชุดเดียว
// หน้ามือถือ หน้าคอม และใบพิมพ์ใช้คำตอบนี้ จึงไม่มีทางได้ยอดไม่ตรงกัน · บิลทดสอบซ่อนจากคนเหมือนเดิม · บิลที่ลบไม่นับ
// รอบไม่เกิน 31 วัน (ไม่มีเพดานรายการ เหมือน /summary แบบช่วงวัน)
const withCycle = (row, actor) => ({ ...view(row, [], actor), cycle: isMonthlyRow(row) ? 'month' : 'half' });
const isMonthlyRow = row => row.cycle === 'month' && !isPendingShop(row.supplier_key);
const summaryRow = row => ({ supplier_key: row.supplier_key, supplier_name: row.supplier_name, status: row.status, total: row.total, paid: isPaid(row),
  drop_place: row.drop_place || null, drop_section: row.drop_section || null, drop_split: readSplit(row) });
const shopsWithCycle = (sum, rows) => {
  const monthly = new Set(rows.filter(isMonthlyRow).map(row => row.supplier_key));
  return { ...sum, shops: sum.shops.map(shop => ({ ...shop, cycle: monthly.has(shop.supplier_key) ? 'month' : 'half' })) };
};
export async function roundView(db, { query = {}, actor = null }) {
  const round = roundOfKey(query.round);
  if (!round) fail('รอบไม่ถูกต้อง (เช่น 2026-11-1 = 1–15 พ.ย., 2026-11-2 = 16–30 พ.ย.)');
  const shop = shopFilter(query);
  const drop = validation(() => dropQuery(query));
  // doc_date อ่านเป็นข้อความ (ไม่ขึ้นกับ timezone) · COLLATE ฝั่งบิล: ต่อตารางได้แม้ตารางบิลเก่าใช้ collation อื่น
  const [rows] = await db.query(`SELECT b.*, DATE_FORMAT(b.doc_date, '%Y-%m-%d') AS doc_date_iso, DATE_FORMAT(b.paid_at, '%Y-%m-%d') AS paid_at_iso, c.cycle AS cycle
    FROM receiving_payable_bills b LEFT JOIN receiving_payable_supplier_cycles c ON c.supplier_key = b.supplier_key COLLATE utf8mb4_unicode_ci
    WHERE b.status <> 'void' AND b.doc_date BETWEEN ? AND ?${hideTest(actor, 'b.is_test')}${shop ? ' AND b.supplier_key = ?' : ''} ORDER BY b.doc_date DESC, b.id DESC`,
  shop ? [round.scan_from, round.scan_to, shop] : [round.scan_from, round.scan_to]);
  // ที่ลงของ: กรองหลังแยกรอบ (แถวชุดเดียวกัน) — ยอดแยกที่ลงของ (by_place) คิดจากรอบทั้งหมดก่อนกรอง ให้เห็นว่าทั้งรอบแบ่งเป็นที่ไหนเท่าไร
  const { counted: all, deferred: allDeferred } = splitRound(rows.map(row => ({ ...row, doc_date: row.doc_date_iso })), round);
  const counted = all.filter(row => dropMatches(row, drop)), deferred = allDeferred.filter(row => dropMatches(row, drop));
  // ยอดภายใต้ตัวกรอง = ส่วนของที่ที่กรอง (dropNarrow) · by_place = ทั้งรอบก่อนกรอง (บิลแบ่งหลายที่ลงทุกช่องที่แตะ)
  const portionSum = rows => summarize(narrowRows(rows.map(summaryRow), drop));
  const { scan_from: _from, scan_to: _to, ...info } = round;
  return { round: round.key, ...info, ...(shop ? { supplier_key: shop } : {}), ...drop,
    totals: { ...shopsWithCycle(portionSum(counted), counted), by_place: placeSplit(all.map(summaryRow)) }, items: withPortion(counted, drop, actor, row => withCycle(row, actor)),
    // รอบ 1–15 เท่านั้น: ร้านเดือนละครั้ง ยอดสะสม 1–15 (ยังไม่รวมในรอบนี้) จะนับในรอบ 16–สิ้นเดือนของเดือนเดียวกัน
    monthly: round.half === 1 ? { counts_in: `${round.month}-2`, from: round.from, to: round.to, ...shopsWithCycle(portionSum(deferred), deferred),
      items: withPortion(deferred, drop, actor, row => withCycle(row, actor)) } : null };
}

// ประวัติของบิล ใหม่สุดก่อน: เห็นได้เท่าที่เห็นบิล (บิลทดสอบ = Claude เท่านั้น) รวมบิลที่ลบแล้ว
export const HISTORY_LIMIT = 200;
export async function billHistory(db, { id, actor = null }) {
  const billId = positiveId(id);
  await loadRow(db, billId, actor);
  const [rows] = await db.query(`SELECT e.id, e.created_at, e.actor_name, e.actor_kind, e.action, e.changes_json FROM receiving_payable_bill_events e
    JOIN receiving_payable_bills b ON b.id = e.bill_id WHERE e.bill_id = ?${hideTest(actor, 'b.is_test')} ORDER BY e.id DESC LIMIT ${HISTORY_LIMIT}`, [billId]);
  return { items: rows.map(row => ({ id: Number(row.id), created_at: row.created_at, actor_name: row.actor_name || null, actor_kind: row.actor_kind,
    action: row.action, changes: json(row.changes_json, null) })) };
}

// ร้านสำหรับเลือก: ไม่พิมพ์ = ร้านที่วางบิลล่าสุด + รายชื่อร้านทั้งหมด (เปิดมาก็เลือกได้เลย); พิมพ์ = ค้นทะเบียนซัพ + กลุ่มสินค้าเดิม
// (ไม่รวมกลุ่มภายใน สโตร์/ครัว). ร้านที่ปิดใช้ในระบบสั่งของก็เลือกได้ (inactive) เรียงไว้ท้าย — เจ้าของ 11 ธ.ค. 69
async function catalog(db, q, limit) {
  const like = `%${q.replace(/[!%_]/g, c => `!${c}`)}%`;
  // COLLATION: supplier_masters เป็น utf8mb4_0900_ai_ci ใน Production ส่วน product_groups เป็น utf8mb4_unicode_ci
  const [rows] = await db.query(`SELECT supplier_key, name, code, inactive FROM (
    SELECT CONCAT('sm:', sm.id) AS supplier_key, TRIM(sm.name) COLLATE utf8mb4_unicode_ci AS name, sm.code COLLATE utf8mb4_unicode_ci AS code, 0 AS legacy,
      IF(sm.is_active, 0, 1) AS inactive
    FROM supplier_masters sm WHERE (sm.name LIKE ? ESCAPE '!' OR sm.code LIKE ? ESCAPE '!')
    UNION ALL
    SELECT CONCAT('pg:', pg.id), TRIM(pg.name), pg.code, 1, IF(pg.is_active, 0, 1) FROM product_groups pg
    WHERE COALESCE(pg.is_internal, 0) = 0 AND (pg.name LIKE ? ESCAPE '!' OR pg.code LIKE ? ESCAPE '!')
      AND NOT EXISTS (SELECT 1 FROM supplier_masters sm WHERE TRIM(sm.name) COLLATE utf8mb4_unicode_ci = TRIM(pg.name))
  ) suppliers ORDER BY inactive, legacy, name, supplier_key LIMIT ${limit}`, [like, like, like, like]);
  return rows.map(row => ({ supplier_key: row.supplier_key, name: row.name, code: row.code || null, inactive: Number(row.inactive) === 1 }));
}
export async function searchSuppliers(db, { query = {} }) {
  const q = typeof query.q === 'string' ? query.q.trim() : '';
  if (q.length > 100) fail('คำค้นร้านยาวเกินกำหนด');
  if (q) return { recent: [], items: await catalog(db, q, 30) };
  const [recent] = await db.query(`SELECT supplier_key, supplier_name AS name, MAX(id) AS last_id FROM receiving_payable_bills
    WHERE status <> 'void' AND is_test = 0 AND supplier_key <> '${PENDING_SHOP.key}' GROUP BY supplier_key, supplier_name ORDER BY last_id DESC LIMIT 8`);
  const recentKeys = new Set(recent.map(row => row.supplier_key));
  return { recent: recent.map(row => ({ supplier_key: row.supplier_key, name: row.name, code: null })),
    items: (await catalog(db, '', 200)).filter(row => !recentKeys.has(row.supplier_key)) };
}

// ---- ช่องทาง LINE OA (เจ้าของ 14 ธ.ค. 69 "อีก 1 ช่องทาง"): คนที่ผูกแล้วส่งรูปเข้า OA "ตอบได้แหละ" → 1 รูป = 1 บิล
// ยังไม่รู้ร้าน → เข้าคิวตัวอ่าน iMac ทันที (วันที่ตามบิล, บันทึกเองเมื่อจับคู่ร้านได้และไม่มีเตือน) แล้วขึ้นการ์ดในหน้าวางบิลเหมือนบิลที่ถ่ายจากหน้า
export const LINE_IMAGE_MAX_BYTES = 10 * 1024 * 1024;
const LINE_IMAGE_MIMES = ['image/jpeg', 'image/png', 'image/webp'];
export async function lineSender(db, lineUserId) {
  const [rows] = await db.query(`SELECT line_user_id, login_user_id, display_name FROM receiving_payable_line_users WHERE line_user_id = ? AND status = 'active'`, [String(lineUserId || '')]);
  return rows[0] || null;
}
export async function createLineBill(db, { sender, messageId, image, now = new Date() }) {
  const mime = String(image?.mime || '').split(';')[0].trim().toLowerCase();
  if (!LINE_IMAGE_MIMES.includes(mime)) fail('รองรับเฉพาะรูปภาพ');
  const buffer = image?.buffer;
  if (!buffer?.length) fail('รูปว่าง');
  if (buffer.length > LINE_IMAGE_MAX_BYTES) fail('รูปใหญ่เกิน 10 MB');
  const ref = String(messageId || '').slice(0, 40);
  if (!/^\d{1,40}$/.test(ref)) fail('เลขข้อความ LINE ไม่ถูกต้อง');
  const [existing] = await db.query('SELECT id FROM receiving_payable_bills WHERE line_message_id = ?', [ref]);
  if (existing.length) return { id: Number(existing[0].id), duplicate: true };
  const today = bangkokDate(now);
  const by = `LINE · ${String(sender?.display_name || '').trim() || 'ไม่ทราบชื่อ'}`.slice(0, 255);
  let billId;
  try {
    const [result] = await db.query(`INSERT INTO receiving_payable_bills (supplier_key, supplier_name, period, status, doc_date, created_by_name, source, line_message_id)
      VALUES (?, ?, ?, 'draft', ?, ?, 'line', ?)`, [PENDING_SHOP.key, PENDING_SHOP.name, periodOfDate(today), today, by, ref]);
    billId = Number(result.insertId);
  } catch (error) {
    if (error?.code !== 'ER_DUP_ENTRY') throw error;
    const [again] = await db.query('SELECT id FROM receiving_payable_bills WHERE line_message_id = ?', [ref]);
    return { id: Number(again[0]?.id), duplicate: true };
  }
  await db.query('INSERT INTO receiving_payable_bill_images (bill_id, page_no, mime_type, size_bytes, sha256, image_data) VALUES (?, ?, ?, ?, ?, ?)',
    [billId, 1, mime, buffer.length, crypto.createHash('sha256').update(buffer).digest('hex'), buffer]);
  // เข้าคิวหลังมีรูปแล้วเท่านั้น (ตัวอ่านจะไม่เจอบิลที่ยังไม่มีหน้า)
  await db.query(`UPDATE receiving_payable_bills SET ocr_status = 'queued', read_keep_date = ?, read_auto_save = ?, ocr_claim = NULL, ocr_claimed_at = NULL,
      ocr_queued_at = NOW(), ocr_attempts = 0, ocr_error = NULL WHERE id = ?`, [0, 1, billId]);
  await recordEvent(db, billId, { kind: 'line', name: by }, 'create', { source: 'line', queued: true });
  return { id: billId, duplicate: false };
}
// account link: หน้า /payables/line-link (PIN บัญชี → LINE Login เดียวกับ HRMS) สร้าง nonce → LINE ส่ง accountLink กลับมาที่ webhook พร้อม nonce
export async function createLineLinkNonce(db, { loginUserId, displayName }) {
  const nonce = crypto.randomBytes(32).toString('base64url');
  await db.query('INSERT INTO receiving_payable_line_links (nonce, login_user_id, display_name) VALUES (?, ?, ?)',
    [nonce, String(loginUserId).slice(0, 64), String(displayName || '').slice(0, 255) || null]);
  return nonce;
}
export async function finishLineLink(db, { lineUserId, nonce }) {
  if (typeof nonce !== 'string' || !/^[A-Za-z0-9_-]{20,64}$/.test(nonce) || !lineUserId) return null;
  const [rows] = await db.query(`SELECT login_user_id, display_name FROM receiving_payable_line_links
    WHERE nonce = ? AND used_at IS NULL AND created_at > NOW() - INTERVAL 10 MINUTE`, [nonce]);
  if (!rows.length) return null;
  const [used] = await db.query('UPDATE receiving_payable_line_links SET used_at = NOW() WHERE nonce = ? AND used_at IS NULL', [nonce]);
  if (!used.affectedRows) return null;
  await db.query(`INSERT INTO receiving_payable_line_users (line_user_id, login_user_id, display_name, status) VALUES (?, ?, ?, 'active')
    ON DUPLICATE KEY UPDATE login_user_id = VALUES(login_user_id), display_name = VALUES(display_name), status = 'active'`,
  [String(lineUserId).slice(0, 64), rows[0].login_user_id, rows[0].display_name]);
  return { display_name: rows[0].display_name || null };
}

// รูปของบิลทดสอบ: คนทั่วไปและตัวอ่าน iMac ได้ "ไม่พบหน้าบิล" (ต่อตารางด้วยเลขบิลตัวเลข ไม่มีเรื่อง collation)
export async function pageImage(db, { id, page, actor = null }) {
  const billId = positiveId(id);
  const pageNo = Number(page);
  if (!Number.isInteger(pageNo) || pageNo < 1 || pageNo > MAX_PAYABLE_PAGES) fail('ไม่พบหน้าบิล', 'NOT_FOUND');
  const [rows] = await db.query(`SELECT i.mime_type, i.image_data FROM receiving_payable_bill_images i JOIN receiving_payable_bills b ON b.id = i.bill_id
    WHERE i.bill_id = ? AND i.page_no = ?${hideTest(actor, 'b.is_test')}`, [billId, pageNo]);
  if (!rows.length) fail('ไม่พบหน้าบิล', 'NOT_FOUND');
  return { mime: rows[0].mime_type, data: rows[0].image_data };
}

// ---- บันทึกการเข้าของ Claude: พังก็ไม่ทำให้คำขอพัง (เขียนหลังตอบไปแล้ว) และไม่มีทางให้ session อื่นอ่าน
export async function logAgentAccess(db, entry) {
  try {
    await ensurePayablesTables(db);
    const billId = /^[1-9]\d{0,15}$/.test(String(entry?.bill_id ?? '')) ? Number(entry.bill_id) : null;
    const status = Number.isInteger(entry?.status_code) ? entry.status_code : null;
    await db.query(`INSERT INTO receiving_payable_agent_log (sid, method, path, query_summary, status_code, bill_id, action, real_bill, reason) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [entry?.sid ? String(entry.sid).slice(0, 40) : null, String(entry?.method || '').slice(0, 8), String(entry?.path || '').slice(0, 200),
        entry?.query_summary ? String(entry.query_summary).slice(0, 200) : null, status, billId, String(entry?.action || '').slice(0, 60),
        entry?.real_bill === 1 ? 1 : 0, cleanAgentReason(entry?.reason)]);
    return true;
  } catch (error) {
    console.warn('[payables agent] บันทึกการเข้าไม่สำเร็จ', error?.code || error?.message || error);
    return false;
  }
}
// ตัวกรอง: writes=1 เฉพาะคำขอเขียน (ไม่ใช่ GET/HEAD/OPTIONS) · real=1 เฉพาะคำขอที่ชี้บิลจริง (ตั้งเฉพาะคำขอเขียน) · ไม่ส่ง/0 = ไม่กรอง
const logFlag = (value, name) => {
  if (value === undefined || value === '' || value === '0') return false;
  if (value === '1') return true;
  return fail(`ตัวกรอง ${name} ใช้ได้แค่ 1 หรือ 0`);
};
export async function agentLog(db, { limit, writes, real } = {}) {
  const take = Math.min(Math.max(Number.parseInt(limit, 10) || 100, 1), 500);
  const where = [logFlag(writes, 'writes') ? "method NOT IN ('GET', 'HEAD', 'OPTIONS')" : '', logFlag(real, 'real') ? 'real_bill = 1' : ''].filter(Boolean);
  const [rows] = await db.query(`SELECT id, sid, created_at, method, path, query_summary, status_code, bill_id, action, real_bill, reason FROM receiving_payable_agent_log${
    where.length ? ` WHERE ${where.join(' AND ')}` : ''} ORDER BY id DESC LIMIT ${take}`);
  return { items: rows.map(row => ({ id: Number(row.id), sid: row.sid || null, created_at: row.created_at, method: row.method, path: row.path,
    query_summary: row.query_summary || null, status_code: row.status_code === null ? null : Number(row.status_code), bill_id: row.bill_id === null ? null : Number(row.bill_id), action: row.action,
    real_bill: Number(row.real_bill) === 1, reason: row.reason || null })) };
}
