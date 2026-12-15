import { isPendingShop, sameDayTotal, sameRef, validDate } from './payables-logic.js';

// หาบิลที่อาจซ้ำ และใบรับของที่เลขที่ตรงกัน (15 ธ.ค. 2569 รอบ 4) — ใช้ตอนอ่านผล AI / แก้บิล / กู้คืน (warningsFor ใน payables.model.js)
// บิลทดสอบ: บิลจริงไม่ถูกเทียบกับบิลทดสอบ (AND is_test = 0) · บิลทดสอบเทียบกับบิลจริงได้ (ใช้ลองเรื่องบิลซ้ำ) — กติกาเดิมของ findDuplicates
// บิลที่ลบแล้ว (status 'void') ไม่นับทุกแบบ · ใบอื่นแต่ละแบบไม่เกิน 3 ใบ (เก่าสุดก่อน = ใบที่น่าจะเป็นต้นฉบับ)
export const DUPLICATE_LIMIT = 3;
const isTest = row => Number(row?.is_test) === 1;
const num = value => (value === null || value === undefined ? null : Number(value));
const hideTest = (row, column) => (isTest(row) ? '' : ` AND ${column} = 0`);
const other = row => ({ id: Number(row.id), status: row.status || null, supplier_name: row.supplier_name || null, doc_ref: row.doc_ref || null,
  doc_date: row.doc_date || null, total: num(row.total) });

// ร้านเดียวกัน: เลขที่เดียวกัน (ทั้งบันทึกแล้วและร่าง) และ วันที่+ยอดเท่ากันเมื่อใบใดใบหนึ่งไม่มีเลขที่ · ร้านที่ยังไม่รู้ = ไม่เทียบ (ใช้รูปแทน)
// facts = { doc_ref, doc_date, total } ของบิลนี้ตามที่จะถูกเก็บ
export async function sameShopBills(db, row, facts = {}) {
  const none = { number: [], sameDay: [] };
  if (isPendingShop(row.supplier_key)) return none;
  const byRef = Boolean(facts.doc_ref);
  const total = facts.total === null || facts.total === undefined || facts.total === '' ? null : Math.round(Number(facts.total) * 100) / 100;
  const byDay = validDate(facts.doc_date) && Number.isFinite(total);
  if (!byRef && !byDay) return none;
  const parts = []; const params = [row.supplier_key, Number(row.id)];
  // เลขที่เทียบแบบไม่สนช่องว่าง/ขีด/ตัวพิมพ์ (sameRef) จึงดึงทุกใบที่มีเลขที่ของร้านนี้มาเทียบในโค้ด (ใช้ index idx_payable_ref)
  if (byRef) parts.push('doc_ref IS NOT NULL');
  if (byDay) { parts.push('(doc_date = ? AND total = ?)'); params.push(facts.doc_date, total); }
  const [rows] = await db.query(`SELECT id, doc_ref, status, DATE_FORMAT(doc_date, '%Y-%m-%d') AS doc_date, total FROM receiving_payable_bills
    WHERE supplier_key = ? AND id <> ? AND status <> 'void' AND (${parts.join(' OR ')})${hideTest(row, 'is_test')} ORDER BY id`, params);
  const live = rows.filter(item => item.status !== 'void');
  const number = byRef ? live.filter(item => item.doc_ref && sameRef(item.doc_ref, facts.doc_ref)) : [];
  const sameDay = byDay ? live.filter(item => !number.includes(item) && sameDayTotal({ doc_ref: facts.doc_ref, doc_date: facts.doc_date, total }, item)) : [];
  return { number: number.slice(0, DUPLICATE_LIMIT).map(other), sameDay: sameDay.slice(0, DUPLICATE_LIMIT).map(other) };
}

// รูปเดียวกัน (sha256 ของหน้าใดหน้าหนึ่งตรงกัน) ไม่ว่าร้านไหน รวมบิลที่ยังไม่รู้ร้าน · ใช้ index idx_payable_image_sha
export async function sameImageBills(db, row) {
  const [rows] = await db.query(`SELECT DISTINCT b.id, b.status, b.supplier_name, b.doc_ref, DATE_FORMAT(b.doc_date, '%Y-%m-%d') AS doc_date, b.total
    FROM receiving_payable_bill_images mine
    JOIN receiving_payable_bill_images theirs ON theirs.sha256 = mine.sha256 AND theirs.bill_id <> mine.bill_id
    JOIN receiving_payable_bills b ON b.id = theirs.bill_id
    WHERE mine.bill_id = ? AND b.status <> 'void'${hideTest(row, 'b.is_test')} ORDER BY b.id LIMIT ${DUPLICATE_LIMIT}`, [Number(row.id)]);
  return rows.filter(item => item.status !== 'void' && Number(item.id) !== Number(row.id)).map(other);
}

// ใบรับของที่ยืนยันแล้ว ร้านเดียวกัน เลขที่ตรงกัน (ไม่เกิน 3 ใบ ใหม่สุดก่อน) พร้อมวันที่บนบิล (ไม่มี = วันที่รับของ) และยอด
// ค้นไม่ได้ (ไม่มีตาราง/ฐานสะดุด) = ไม่มีเตือน ไม่ทำให้การบันทึกบิลพัง (แบบเดิม)
export async function findReceived(db, row, docRef) {
  if (!docRef || isPendingShop(row.supplier_key)) return [];
  const match = /^(sm|pg):([1-9]\d{0,9})$/.exec(String(row.supplier_key || ''));
  if (!match) return [];
  try {
    const [rows] = await db.query(`SELECT doc.id, doc.doc_ref, DATE_FORMAT(doc.doc_date, '%Y-%m-%d') AS doc_date, DATE_FORMAT(doc.delivery_date, '%Y-%m-%d') AS delivery_date, doc.total
      FROM receiving_documents doc WHERE doc.${match[1] === 'sm' ? 'supplier_master_id' : 'product_group_id'} = ? AND doc.status = 'confirmed' AND doc.doc_ref IS NOT NULL
      ORDER BY doc.id DESC LIMIT 200`, [Number(match[2])]);
    return rows.filter(doc => sameRef(doc.doc_ref, docRef)).slice(0, 3)
      .map(doc => ({ id: Number(doc.id), doc_date: doc.doc_date || doc.delivery_date || null, total: num(doc.total) }));
  } catch { return []; }
}
