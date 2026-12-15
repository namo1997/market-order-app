import { addDays, baht, daysBefore, inQueue, PENDING_SHOP_KEY, parseMoney, roundOf, shiftRound, thaiDay, validDay } from './payables-logic.js';

// วางบิลเจ้าหนี้แบบคอม (เจ้าของ 15 ธ.ค. 69 "สร้างหน้าเวอร์ชั่นคอมสำหรับจัดการได้หลากหลาย แยกจากแบบมือถือ")
// ใช้ API เดิมของหน้ามือถือทั้งหมด: รายการตามช่วงวันที่บนบิล (ไม่เกิน 62 วัน ตรงกับ server), แก้/บันทึก/ลบทีละใบหรือหลายใบ

export const MAX_RANGE_DAYS = 62; // ตรงกับ rangeOf ของ server

const monthStart = iso => `${iso.slice(0, 7)}-01`;
const monthEnd = iso => addDays(`${addDays(`${iso.slice(0, 7)}-28`, 4).slice(0, 7)}-01`, -1);

// ช่วงวันที่สำเร็จรูป: รอบจ่ายนี้/ก่อน (1–15, 16–สิ้นเดือน), เดือนนี้/ก่อน, 7 วันล่าสุด
export const RANGE_PRESETS = [
  { value: 'round', label: 'รอบนี้' },
  { value: 'prevRound', label: 'รอบก่อน' },
  { value: 'month', label: 'เดือนนี้' },
  { value: 'prevMonth', label: 'เดือนก่อน' },
  { value: 'week', label: '7 วัน' },
];
export function presetRange(preset, today) {
  if (preset === 'round') { const round = roundOf(today); return { from: round.from, to: round.to }; }
  if (preset === 'prevRound') { const round = shiftRound(roundOf(today), -1); return { from: round.from, to: round.to }; }
  if (preset === 'month') return { from: monthStart(today), to: monthEnd(today) };
  if (preset === 'prevMonth') { const last = addDays(monthStart(today), -1); return { from: monthStart(last), to: last }; }
  return { from: addDays(today, -6), to: today };
}
export function rangeError(from, to) {
  if (!validDay(from) || !validDay(to)) return 'เลือกวันที่เริ่มและวันที่สิ้นสุด';
  if (from > to) return 'วันที่เริ่มต้องไม่หลังวันที่สิ้นสุด';
  if (daysBefore(from, to) > MAX_RANGE_DAYS) return `ช่วงวันที่ยาวได้ไม่เกิน ${MAX_RANGE_DAYS} วัน`;
  return '';
}

// สถานะสำหรับตัวกรอง: บันทึกแล้ว / AI กำลังอ่าน / ต้องตรวจ (ยังไม่บันทึก)
export const deskStatus = row => row.status === 'saved' ? 'saved' : inQueue(row) || row.ocr_status === 'pending' ? 'reading' : 'check';
export const STATUS_FILTERS = [
  { value: 'all', label: 'ทั้งหมด' },
  { value: 'check', label: 'ต้องตรวจ' },
  { value: 'reading', label: 'AI กำลังอ่าน' },
  { value: 'saved', label: 'บันทึกแล้ว' },
];
export const SOURCE_FILTERS = [
  { value: 'all', label: 'ทุกช่องทาง' },
  { value: 'app', label: 'ถ่ายในแอป' },
  { value: 'line', label: 'LINE' },
];
const sourceOf = row => (row.source === 'line' ? 'line' : 'app');
const fold = value => String(value ?? '').toLowerCase().replace(/\s+/g, ' ').trim();

export function filterRows(rows = [], { status = 'all', source = 'all', shop = '', q = '' } = {}) {
  const words = fold(q).split(' ').filter(Boolean);
  return rows.filter(row => {
    if (row.status === 'void') return false;
    if (status !== 'all' && deskStatus(row) !== status) return false;
    if (source !== 'all' && sourceOf(row) !== source) return false;
    if (shop && row.supplier_key !== shop) return false;
    if (!words.length) return true;
    const hay = fold([row.supplier_name, row.doc_ref, row.note, row.total == null ? '' : Number(row.total).toFixed(2), row.id].join(' '));
    return words.every(word => hay.includes(word));
  });
}

export const SORT_KEYS = ['doc_date', 'supplier_name', 'doc_ref', 'total', 'status'];
export function sortRows(rows = [], { key = 'doc_date', dir = 'desc' } = {}) {
  const sign = dir === 'asc' ? 1 : -1;
  const value = row => key === 'total' ? (row.total == null ? null : Number(row.total)) : key === 'status' ? deskStatus(row) : row[key] || '';
  return [...rows].sort((a, b) => {
    const x = value(a), y = value(b);
    if (x === null && y !== null) return 1; // ไม่มียอดไว้ท้ายเสมอ
    if (y === null && x !== null) return -1;
    const order = typeof x === 'number' ? x - y : String(x).localeCompare(String(y), 'th');
    return order * sign || (b.id - a.id);
  });
}

// ตัวเลขสรุปของรายการที่กรองอยู่: ยอดบันทึกแล้ว (ตรงกับหน้ารอบจ่าย) แยกจากร่าง
export function deskTotals(rows = []) {
  const out = { count: 0, saved: 0, savedTotal: 0, check: 0, reading: 0, draftTotal: 0, noTotal: 0 };
  for (const row of rows) {
    if (row.status === 'void') continue;
    out.count += 1;
    const status = deskStatus(row);
    const value = row.total == null || row.total === '' ? null : Number(row.total);
    if (value === null || !Number.isFinite(value)) out.noTotal += 1;
    if (status === 'saved') { out.saved += 1; out.savedTotal += value || 0; } else { out[status] += 1; out.draftTotal += value || 0; }
  }
  out.savedTotal = Math.round(out.savedTotal * 100) / 100;
  out.draftTotal = Math.round(out.draftTotal * 100) / 100;
  return out;
}

// สรุปตามร้าน (ยอดบันทึกแล้วมากก่อน)
export function shopSummary(rows = []) {
  const shops = new Map();
  for (const row of rows) {
    if (row.status === 'void') continue;
    const shop = shops.get(row.supplier_key) || { supplier_key: row.supplier_key, supplier_name: row.supplier_name, count: 0, saved: 0, savedTotal: 0, drafts: 0, draftTotal: 0, from: null, to: null };
    shop.count += 1;
    const value = Number(row.total) || 0;
    if (row.status === 'saved') { shop.saved += 1; shop.savedTotal = Math.round((shop.savedTotal + value) * 100) / 100; } else { shop.drafts += 1; shop.draftTotal = Math.round((shop.draftTotal + value) * 100) / 100; }
    if (validDay(row.doc_date)) {
      if (!shop.from || row.doc_date < shop.from) shop.from = row.doc_date;
      if (!shop.to || row.doc_date > shop.to) shop.to = row.doc_date;
    }
    shops.set(row.supplier_key, shop);
  }
  return [...shops.values()].sort((a, b) => b.savedTotal - a.savedTotal || b.draftTotal - a.draftTotal || a.supplier_name.localeCompare(b.supplier_name, 'th'));
}
// ร้านที่มีในรายการ (สำหรับตัวเลือกกรองร้าน) เรียงชื่อ
export const shopOptions = rows => [...new Map(rows.filter(row => row.status !== 'void').map(row => [row.supplier_key, row.supplier_name])).entries()]
  .map(([key, name]) => ({ key, name })).sort((a, b) => a.name.localeCompare(b.name, 'th'));

// บันทึกหลายใบทีละครั้ง: เฉพาะใบที่ยังไม่บันทึก มีร้าน วันที่ และยอดแล้ว และ AI อ่านเสร็จแล้ว
export const bulkSavable = row => row.status !== 'saved' && row.status !== 'void' && deskStatus(row) !== 'reading'
  && row.supplier_key !== PENDING_SHOP_KEY && validDay(row.doc_date) && row.total != null && row.total !== '' && Number.isFinite(Number(row.total));

// ส่งออก CSV (เปิดใน Excel ได้ภาษาไทยไม่เพี้ยน: ใส่ BOM)
const STATUS_TEXT = { saved: 'บันทึกแล้ว', reading: 'AI กำลังอ่าน', check: 'ต้องตรวจ' };
const cell = value => {
  const text = String(value ?? '');
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};
export function toCsv(rows = []) {
  const head = ['วันที่บนบิล', 'ร้าน', 'เลขที่บิล', 'ยอดรวม', 'สถานะ', 'ช่องทาง', 'หมายเหตุ', 'รหัสบิล'];
  const body = rows.map(row => [row.doc_date || '', row.supplier_name, row.doc_ref || '', row.total == null ? '' : Number(row.total).toFixed(2),
    STATUS_TEXT[deskStatus(row)], sourceOf(row) === 'line' ? 'LINE' : 'แอป', row.note || '', row.id]);
  return `\uFEFF${[head, ...body].map(line => line.map(cell).join(',')).join('\r\n')}\r\n`;
}
export const csvName = (from, to) => `วางบิลเจ้าหนี้_${from}_${to}.csv`;

// ยอดในฟอร์มแบบคอม: พิมพ์ได้ทั้ง 1,234.50 และ 1234.5 (ใช้ตัวแปลงเดียวกับมือถือ)
export const moneyOk = value => Number.isFinite(parseMoney(value));
// เก็บร่าง: ต้องมีวันที่ และยอดต้องว่างหรือเป็นตัวเลข — ยอดที่พิมพ์ผิดรูปแบบ (เช่น "12o") ห้ามส่ง เพราะ server จะเก็บเป็น "ไม่มียอด" ทับยอดเดิม
export const draftOk = form => validDay(form.doc_date) && (String(form.total ?? '').trim() === '' || moneyOk(form.total));
// server ส่งรายการช่วงวันที่ได้ไม่เกิน 2000 ใบ (listBills) — ชนเพดาน = ยอดรวมไม่ครบ ต้องเตือน
export const LIST_LIMIT = 2000;
// ข้อความหลังเพิ่มบิลจากไฟล์: ใบที่ขอให้ AI อ่านไม่สำเร็จต้องบอก ไม่รวมไปกับ "AI กำลังอ่าน"
export const uploadNote = (sent, unread = 0) => (unread
  ? `ส่งแล้ว ${sent} บิล · ${unread} ใบยังไม่ได้เข้าคิวอ่าน เปิดบิลแล้วกด "ให้ AI อ่านใหม่"`
  : `ส่งแล้ว ${sent} บิล · AI กำลังอ่าน`);
// ตัวกรองที่ใช้อยู่ เป็นข้อความสั้นๆ สำหรับหัวกระดาษตอนพิมพ์
export function filterSummary({ status = 'all', source = 'all', shop = '', q = '' } = {}, shops = []) {
  const parts = [];
  if (shop) parts.push(`ร้าน ${shops.find(item => item.key === shop)?.name || shop}`);
  if (status !== 'all') parts.push(STATUS_FILTERS.find(item => item.value === status)?.label || status);
  if (source !== 'all') parts.push(SOURCE_FILTERS.find(item => item.value === source)?.label || source);
  if (String(q).trim()) parts.push(`ค้น "${String(q).trim()}"`);
  return parts.join(' · ');
}
export const rangeLabel = (from, to) => (from === to ? thaiDay(from) : `${thaiDay(from)} – ${thaiDay(to)}`);
export { baht };
