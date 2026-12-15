// ผลอ่านบิลที่ส่งมาทาง LINE OA "การบัญชี" → คิว → iMac พิมพ์ตอบในแชท 1:1 ผ่านหน้าแชท chat.line.biz (เจ้าของสั่ง 14 ธ.ค. 69)
// - ห้าม push/broadcast (OA แพ็กเกจฟรี 300 ข้อความ/เดือน) ส่วน reply ใช้ได้แค่คำตอบรับทันที "รับบิลแล้ว ✓"
// - ข้อความสั้นบรรทัดเดียว (เจ้าของ: "ใส่ชื่อซัพพลายเออร์สั้นๆ และวันที่รับสินค้ากำกับ"): ✓ = บันทึกเองแล้ว, ⚠ = ต้องตรวจในหน้าวางบิล
// - iMac ปิด/หลุดล็อกอิน = ค้างในคิวรอส่ง ไม่หายเงียบ; iMac ใช้ token เดียวกับตัวอ่านบิล (/api/payables/runner/*)
// - iMac หาห้องแชทเองจากเลขข้อความรูปบิล (line_message_id) เพราะ id ห้องในหน้าแชทเป็นคนละชุดกับ userId ของ Messaging API
import crypto from 'node:crypto';
import { isPendingShop } from './payables-logic.js';

const MONTH = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const CLAIM_MINUTES = 10;
export const NOTICE_MAX_ATTEMPTS = 5;

// "บจก.จันทิราฟู้ดแอนด์ซัพพลาย จำกัด (แพปลาภูเก็ต)" → "แพปลาภูเก็ต"; ไม่มีวงเล็บ = ตัดคำนิติบุคคลออก; ยาวเกิน = ตัด
export function shortShopName(name, max = 30) {
  const raw = String(name || '').replace(/\s+/g, ' ').trim();
  const inBrackets = raw.match(/\(([^()]+)\)\s*$/)?.[1]?.trim();
  let short = inBrackets && !/^(มหาชน|มหาชัน)$/.test(inBrackets) ? inBrackets : raw
    .replace(/\((มหาชน|มหาชัน)\)/g, ' ')
    .replace(/^(บริษัท|บจก\.?|หจก\.?|ห้างหุ้นส่วนจำกัด|ห้างหุ้นส่วน|ร้าน)\s*/u, '')
    .replace(/\s*(จำกัด|จก\.)\s*$/u, '');
  short = short.split('|')[0].replace(/\s+/g, ' ').trim() || raw;
  return short.length > max ? `${short.slice(0, max - 1)}…` : short;
}

export const shortThaiDate = iso => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  return m ? `${Number(m[3])} ${MONTH[Number(m[2]) - 1]}` : '';
};
const money = value => (value === null || value === undefined || value === '' || !Number.isFinite(Number(value)) ? ''
  : Number(value).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));

// เหตุผลสั้นที่สุดอันแรกที่ทำให้ "ต้องตรวจ" (NO_SHOP แสดงเป็นชื่อร้าน "ไม่รู้ร้าน" แทน)
const REASONS = [['DUPLICATE', 'ซ้ำ'], ['SAME_IMAGE', 'รูปซ้ำ'], ['SAME_DAY_TOTAL', 'อาจซ้ำ'], ['RECEIVED_DIFF', 'ยอดไม่ตรงใบรับ'], ['NO_TOTAL', 'ไม่เห็นยอด'], ['SUM_MISMATCH', 'ยอดไม่ตรง'], ['TOTAL_FROM_LINES', 'ยอดจากรายการ'],
  ['NOT_A_BILL', 'ไม่ใช่บิล'], ['DATE_ODD', 'วันที่แปลก'], ['NO_DATE', 'ไม่เห็นวันที่'], ['DATE_DIFFERS', 'วันที่ต่าง']];

/** บิลที่อ่านแล้ว (view ของ getBill) → ข้อความบรรทัดเดียว */
export function lineNoticeText(bill) {
  if (!bill || bill.ocr_status === 'failed') return '✕ อ่านไม่ได้ · ตรวจในหน้าวางบิล';
  const saved = bill.status === 'saved';
  const shop = isPendingShop(bill.supplier_key) ? 'ไม่รู้ร้าน' : shortShopName(bill.supplier_name);
  const codes = new Set((Array.isArray(bill.warnings) ? bill.warnings : []).map(w => w?.code));
  const reason = saved ? '' : REASONS.find(([code]) => codes.has(code))?.[1] || '';
  return [saved ? '✓' : '⚠', [shop, shortThaiDate(bill.doc_date), money(bill.total), reason].filter(Boolean).join(' · ')].join(' ');
}

async function ensureTable(db) {
  await db.query(`CREATE TABLE IF NOT EXISTS receiving_payable_line_notices (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    bill_id BIGINT UNSIGNED NOT NULL UNIQUE,
    line_message_id VARCHAR(40) NOT NULL,
    text VARCHAR(500) NOT NULL,
    status VARCHAR(12) NOT NULL DEFAULT 'pending',
    claim VARCHAR(40) NULL,
    claimed_at DATETIME NULL,
    attempts INT NOT NULL DEFAULT 0,
    error VARCHAR(300) NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    sent_at DATETIME NULL,
    INDEX idx_status (status, id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
}
let ready = null;
const table = db => { ready ??= ensureTable(db).catch(error => { ready = null; throw error; }); return ready; };
export const resetLineNoticeTableForTests = () => { ready = null; };

/** ใส่คิวหลังอ่านเสร็จ (เฉพาะบิลที่มาทาง LINE) ใบละครั้งเดียว — พังก็ไม่ทำให้การอ่านบิลพัง */
// บิลทดสอบของ Claude (15 ธ.ค. 69) ไม่มีวันมาทาง LINE แต่กันไว้อีกชั้น: ไม่แจ้งอะไรออกไปหาคน
export async function queueLineNotice(db, bill, { lineMessageId } = {}) {
  if (!bill || bill.source !== 'line' || Number(bill.is_test) === 1 || !/^\d{1,40}$/.test(String(lineMessageId || ''))) return false;
  try {
    await table(db);
    const [result] = await db.query('INSERT IGNORE INTO receiving_payable_line_notices (bill_id, line_message_id, text) VALUES (?, ?, ?)',
      [Number(bill.id), String(lineMessageId), lineNoticeText(bill).slice(0, 500)]);
    return Number(result?.affectedRows || 0) > 0;
  } catch (error) {
    console.warn('[payables LINE] ใส่คิวแจ้งผลไม่สำเร็จ', bill.id, error?.message || error);
    return false;
  }
}

/** iMac รับคิว: ที่รอส่ง + ที่รับไปแล้วเกิน 10 นาทีไม่รายงาน (iMac ค้าง) */
export async function claimLineNotices(db, { limit = 5 } = {}) {
  await table(db);
  const claim = crypto.randomUUID();
  const take = Math.min(Math.max(Number(limit) || 5, 1), 20);
  await db.query(`UPDATE receiving_payable_line_notices SET status = 'claimed', claim = ?, claimed_at = NOW(), attempts = attempts + 1
    WHERE status = 'pending' OR (status = 'claimed' AND claimed_at < NOW() - INTERVAL ${CLAIM_MINUTES} MINUTE) ORDER BY id LIMIT ${take}`, [claim]);
  const [rows] = await db.query('SELECT id, bill_id, line_message_id, text, attempts FROM receiving_payable_line_notices WHERE claim = ? ORDER BY id', [claim]);
  return { claim, notices: rows.map(row => ({ id: Number(row.id), bill_id: Number(row.bill_id), line_message_id: String(row.line_message_id), text: row.text, attempts: Number(row.attempts) })) };
}

/** iMac รายงานผล: ส่งแล้ว / ลองใหม่ (กลับเข้าคิว) / ส่งไม่ได้ (ค้างไว้ให้เห็น ไม่ลบ) */
export async function lineNoticeResult(db, { id, body = {} }) {
  await table(db);
  const noticeId = Number(id);
  if (!Number.isSafeInteger(noticeId) || noticeId <= 0) throw Object.assign(new Error('รหัสไม่ถูกต้อง'), { code: 'VALIDATION_FAILED' });
  const claim = String(body?.claim || '');
  const error = String(body?.error || '').slice(0, 300) || null;
  const [rows] = await db.query('SELECT id, attempts FROM receiving_payable_line_notices WHERE id = ? AND claim = ? AND status = ?', [noticeId, claim, 'claimed']);
  if (!rows.length) throw Object.assign(new Error('ไม่พบงานที่รับไว้'), { code: 'NOT_FOUND' });
  const status = body?.sent === true ? 'sent' : body?.retry === true && Number(rows[0].attempts) < NOTICE_MAX_ATTEMPTS ? 'pending' : 'failed';
  await db.query(`UPDATE receiving_payable_line_notices SET status = ?, claim = NULL, error = ?, sent_at = ${status === 'sent' ? 'NOW()' : 'NULL'} WHERE id = ?`,
    [status, status === 'sent' ? null : error, noticeId]);
  return { id: noticeId, status };
}

export async function lineNoticeStatus(db) {
  await table(db);
  const [rows] = await db.query('SELECT status, COUNT(*) AS n FROM receiving_payable_line_notices GROUP BY status');
  return Object.fromEntries(rows.map(row => [row.status, Number(row.n)]));
}
