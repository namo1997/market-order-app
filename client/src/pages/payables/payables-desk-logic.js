import { addDays, amountProblem, baht, CYCLE_HINT, CYCLE_LABEL, daysBefore, deferredNote, dropProblem, DROP_NONE, DROP_PLACES, DROP_SECTIONS, hasNote, inQueue, NOTE_MAX, PENDING_SHOP_KEY, parseMoney, pickable, placeLabel, roundOf,
  sectionLabel, shiftRound, thaiDay, validDay, validDrop, amountOf, dropLabel, isShopKey, isSplit, MULTI_DROP_TEXT, splitAddsUp, splitMatches, splitPortion, splitText } from './payables-logic.js';

// วางบิลเจ้าหนี้แบบคอม (เจ้าของ 15 ธ.ค. 69 "สร้างหน้าเวอร์ชั่นคอมสำหรับจัดการได้หลากหลาย แยกจากแบบมือถือ")
// ใช้ API เดิมของหน้ามือถือทั้งหมด: รายการตามช่วงวันที่บนบิล (ไม่เกิน 62 วัน ตรงกับ server), แก้/บันทึก/ลบทีละใบหรือหลายใบ

export const MAX_RANGE_DAYS = 62; // ตรงกับ rangeOf ของ server
// ร้านเดียวย้อนได้ทั้งปี (15 ธ.ค. 69 "ทั้งปีของร้านนี้"): server ยอมถึง 366 วันเมื่อส่ง supplier_key มาด้วย
export const MAX_SHOP_RANGE_DAYS = 366;
export const SHOP_YEAR_DAYS = 365; // ปุ่ม "ทั้งปีของร้านนี้" = 365 วันล่าสุดถึงวันนี้

const monthStart = iso => `${iso.slice(0, 7)}-01`;
const monthEnd = iso => addDays(`${addDays(`${iso.slice(0, 7)}-28`, 4).slice(0, 7)}-01`, -1);

// ช่วงวันที่สำเร็จรูป: รอบจ่ายนี้/ก่อน (1–15, 16–สิ้นเดือน), เดือนนี้/ก่อน, 7 วันล่าสุด
export const RANGE_PRESETS = [
  { value: 'round', label: 'รอบนี้' },
  { value: 'prevRound', label: 'รอบก่อน' },
  { value: 'month', label: 'เดือนนี้' },
  { value: 'prevMonth', label: 'เดือนก่อน' },
  { value: 'week', label: '7 วัน' },
  // ใช้ได้เมื่อเลือกร้านจริงร้านเดียวแล้ว (โหลดเฉพาะร้านนั้นจาก server) · ไม่มีร้าน = ปุ่มกดไม่ได้ และอ่านมุมมองที่จำไว้กลับเป็น "รอบนี้"
  { value: 'shopYear', label: 'ทั้งปีของร้านนี้', needsShop: true },
];
export function presetRange(preset, today) {
  if (preset === 'round') { const round = roundOf(today); return { from: round.from, to: round.to }; }
  if (preset === 'prevRound') { const round = shiftRound(roundOf(today), -1); return { from: round.from, to: round.to }; }
  if (preset === 'month') return { from: monthStart(today), to: monthEnd(today) };
  if (preset === 'prevMonth') { const last = addDays(monthStart(today), -1); return { from: monthStart(last), to: last }; }
  if (preset === 'shopYear') return { from: addDays(today, -(SHOP_YEAR_DAYS - 1)), to: today };
  return { from: addDays(today, -6), to: today };
}
// "รอบนี้" / "รอบก่อน" (16 ธ.ค. 69): โหลดจาก GET /round (server คิดตามรอบวางบิลของร้าน ตัวเดียวกับหน้ามือถือ) · ช่วงอื่นเป็นช่วงวันที่ธรรมดา
export function presetRound(preset, today) {
  if (preset === 'round') return roundOf(today);
  if (preset === 'prevRound') return shiftRound(roundOf(today), -1);
  return null;
}
// รหัสรอบที่ต้องโหลดจาก GET /round ('' = ช่วงวันที่ธรรมดา): เฉพาะเมื่อช่วงยังตรงกับรอบของปุ่มที่กด
export function roundKeyOf(preset, range, today) {
  const round = presetRound(preset, today);
  return round && round.from === range?.from && round.to === range?.to ? round.key : '';
}
// ข้อความเหนือตารางของรอบ: รอบ 1–15 = ร้านเดือนละครั้งที่ไม่อยู่ในรายการ (ไม่ให้เงินหายเงียบ) · รอบ 16–สิ้นเดือน = รวมบิล 1–15 ของร้านเหล่านั้นแล้ว
export function roundNotice(data, round) {
  if (!data || !round) return '';
  const monthly = data.monthly;
  if (monthly && (monthly.bill_count || monthly.draft_count)) {
    return `ร้านวางบิลเดือนละครั้ง ${monthly.shops.length} ร้าน · ${monthly.bill_count} บิล ยอด ${baht(monthly.total)} บาท${monthly.draft_count ? ` · ร่าง ${monthly.draft_count}` : ''} ไม่อยู่ในรายการนี้ · ${deferredNote(round)}`;
  }
  const early = (data.items || []).filter(row => row.cycle === 'month' && row.doc_date < round.from);
  if (!early.length) return '';
  return `รวมบิลวันที่ 1–15 ของร้านวางบิลเดือนละครั้ง ${new Set(early.map(row => row.supplier_key)).size} ร้าน (${early.length} บิล) ไว้ในรอบนี้แล้ว`;
}
const realShop = shop => typeof shop === 'string' && SHOP_KEY_RE.test(shop);
// shop = ร้านที่เลือกในตัวกรอง: ร้านจริงร้านเดียวดูได้ถึง 366 วัน · ทุกร้าน/ยังไม่รู้ร้าน 62 วันเหมือนเดิม
export function rangeError(from, to, shop = '') {
  if (!validDay(from) || !validDay(to)) return 'เลือกวันที่เริ่มและวันที่สิ้นสุด';
  if (from > to) return 'วันที่เริ่มต้องไม่หลังวันที่สิ้นสุด';
  const days = daysBefore(from, to);
  if (days > MAX_RANGE_DAYS && !realShop(shop)) return `ช่วงวันที่ยาวได้ไม่เกิน ${MAX_RANGE_DAYS} วัน (เลือกร้านเดียวดูได้ถึง ${MAX_SHOP_RANGE_DAYS} วัน)`;
  if (days > MAX_SHOP_RANGE_DAYS) return `ช่วงวันที่ของร้านเดียวยาวได้ไม่เกิน ${MAX_SHOP_RANGE_DAYS} วัน`;
  return '';
}
// ช่วงยาวเกิน 62 วันของร้านเดียว: โหลดเฉพาะร้านนั้นจาก server ('' = ช่วงปกติ โหลดทุกร้านแล้วกรองในหน้า หรือช่วงใช้ไม่ได้)
export const longRangeShop = (range, shop) => (realShop(shop) && !rangeError(range?.from, range?.to, shop) && daysBefore(range.from, range.to) > MAX_RANGE_DAYS ? shop : '');
// ช่วงยาวเกิน 62 วัน (ถูกต้องตามวันที่) ไม่ว่ามีร้านหรือยัง: ตัวเลือกร้านต้องเลือกได้ทุกร้าน (ทั้งตอนดูทั้งปี และตอนล้างร้านจนขึ้นข้อความเตือน)
export const longRange = range => validDay(range?.from) && validDay(range?.to) && range.from <= range.to && daysBefore(range.from, range.to) > MAX_RANGE_DAYS;
// รายชื่อร้านจาก /suppliers (ร้านที่วางบิลล่าสุด + ทะเบียนร้าน) → { key, name } เฉพาะรหัสร้านจริง
export const catalogShops = result => [...(Array.isArray(result?.recent) ? result.recent : []), ...(Array.isArray(result?.items) ? result.items : [])]
  .filter(row => row && realShop(row.supplier_key) && String(row.name || '').trim()).map(row => ({ key: row.supplier_key, name: String(row.name).trim() }));
// คำขอรายการบิล: ช่วงปกติ = ทุกร้าน (เปลี่ยนร้านไม่ต้องโหลดใหม่) · ช่วงยาว = ใส่ supplier_key
export const listQuery = (range, shop = '') => (shop ? { from: range.from, to: range.to, supplier_key: shop } : { from: range.from, to: range.to });
// ร้านที่เคยเห็นในรายการ (ตัวเลือกร้านตอนดูทั้งปี ที่รายการมีแค่ร้านเดียว) เรียงชื่อ ไม่ซ้ำ
export const mergeShops = (known = [], more = []) => [...new Map([...known, ...more].map(shop => [shop.key, shop])).values()]
  .sort((a, b) => a.name.localeCompare(b.name, 'th'));

// สถานะสำหรับตัวกรอง: บันทึกแล้ว / AI กำลังอ่าน / ต้องตรวจ (ยังไม่บันทึก)
// บิลที่ลบแล้ว (เปิดจากคำเตือน "บิลซ้ำ" ของอีกใบ) = 'void' ไม่ใช่ร่าง/บันทึกแล้ว · รายการปกติไม่มีบิลที่ลบ
export const deskStatus = row => row.status === 'void' ? 'void' : row.status === 'saved' ? 'saved' : inQueue(row) || row.ocr_status === 'pending' ? 'reading' : 'check';
// ป้ายสถานะ: บิลที่ลบขึ้น "ลบแล้ว" ที่เหลือใช้ป้ายเดียวกับหน้ามือถือ (billState)
export const deskStateLabel = (row, billState) => (row?.status === 'void' ? 'ลบแล้ว' : billState(row));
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

// คำเตือนที่ขึ้นเครื่องหมายในตาราง (15 ธ.ค. 69): ใช้เกณฑ์เดียวกับ server (autoSaveAllowed) — "ไม่พบเลขที่บิล" กับ "รับของแล้วในใบรับ"
// เป็นแค่ข้อมูล ไม่ใช่ปัญหายอดเงิน จึงไม่ขึ้นเครื่องหมาย (ยังเห็นในแผงขวา) · "ยังไม่รู้ร้าน" ขึ้นเฉพาะบิลที่ยังไม่มีร้านจริง (เหมือนแผงขวา)
// · บิลที่ AI กำลังอ่านไม่ขึ้น เพราะคำเตือนเดิมจะถูกแทนเมื่ออ่านเสร็จ · รหัสที่ไม่รู้จักขึ้นไว้ก่อน (ปลอดภัยกว่าซ่อน)
export const INFO_WARNINGS = ['NO_REF', 'RECEIVED'];
// บิลซ้ำ (15 ธ.ค. 69 รอบ 4): เลขที่เดียวกัน / รูปเดียวกัน / ร้าน+วัน+ยอดเท่ากัน (อาจซ้ำ) — ทุกแบบขึ้นตัวกรอง "บิลซ้ำ" และเครื่องหมายสีแดง
export const DUPLICATE_CODES = ['DUPLICATE', 'SAME_IMAGE', 'SAME_DAY_TOTAL'];
export function rowWarnings(row) {
  if (!row || deskStatus(row) === 'reading' || !Array.isArray(row.warnings)) return [];
  return row.warnings.filter(warning => warning && typeof warning === 'object' && !INFO_WARNINGS.includes(warning.code)
    && (warning.code !== 'NO_SHOP' || row.supplier_key === PENDING_SHOP_KEY));
}
export const isDuplicate = row => rowWarnings(row).some(warning => DUPLICATE_CODES.includes(warning.code));
// บิลอีกใบที่คำเตือนชี้ถึง (เปิดดูในแผงขวาได้) · ไม่ใช่เลขบิลที่ถูกต้อง หรือชี้ตัวเอง = null
export function warningBillId(warning, selfId = null) {
  const id = Number(warning?.bill_id);
  return Number.isSafeInteger(id) && id > 0 && id !== Number(selfId) ? id : null;
}
// ใบรับของที่คำเตือน "รับของแล้ว/ยอดไม่ตรงใบรับ" ชี้ถึง: เปิดในหน้ารับสินค้า (/admin/receiving/:id ต้องเข้าระบบสั่งของด้วยบัญชีแอดมิน/บัญชี)
export function receivingDoc(warning) {
  if (!['RECEIVED', 'RECEIVED_DIFF'].includes(warning?.code)) return null;
  const id = Number(warning.document_id);
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  const facts = [validDay(warning.doc_date) ? thaiDay(warning.doc_date) : '', warning.total != null && Number.isFinite(Number(warning.total)) ? `ยอด ${baht(warning.total)}` : ''].filter(Boolean);
  // ข้อความเตือนบอกเลขใบรับ วันที่ และยอดอยู่แล้ว ลิงก์จึงเป็นแค่ "เปิดใบรับ ↗" · label ใช้เป็นชื่อลิงก์สำหรับโปรแกรมอ่านจอ
  return { id, href: `/admin/receiving/${id}`, label: `เปิดใบรับ #${id}${facts.length ? ` (${facts.join(' · ')})` : ''} ในแท็บใหม่` };
}
export const warningText = row => rowWarnings(row).map(warning => String(warning.message || warning.code || '').trim()).filter(Boolean).join(' · ');
export const WARN_FILTERS = [
  { value: 'all', label: 'คำเตือน: ทั้งหมด' },
  { value: 'any', label: 'มีคำเตือน' },
  { value: 'dup', label: 'บิลซ้ำ' },
];
export const warnCounts = (rows = []) => ({ any: rows.filter(row => rowWarnings(row).length > 0).length, dup: rows.filter(isDuplicate).length });

// ---- จ่ายแล้ว / ยังไม่จ่าย (เจ้าของ 15 ธ.ค. 69): เครื่องหมายในบัญชีเท่านั้น ระบบไม่ได้จ่ายเงิน
// server ใส่ช่อง paid_* เฉพาะบิลที่ทำเครื่องหมายจ่ายแล้ว (ไม่มีช่อง = ยังไม่จ่าย) · จ่ายได้เฉพาะบิลที่บันทึกแล้ว
export const PAY_METHODS = [
  { value: 'transfer', label: 'โอน' },
  { value: 'cash', label: 'เงินสด' },
  { value: 'cheque', label: 'เช็ค' },
  { value: 'other', label: 'อื่นๆ' },
];
export const PAID_NOTE_MAX = 255; // ตรงกับ server
export const PAID_KEYS = ['paid_at', 'paid_method', 'paid_note', 'paid_by_name', 'paid_marked_at'];
export const methodLabel = value => PAY_METHODS.find(item => item.value === value)?.label || (value ? String(value) : 'ไม่ระบุวิธี');
export const isPaid = row => Boolean(row) && row.status !== 'void' && validDay(row.paid_at);
// paid = บันทึกแล้วและจ่ายแล้ว · unpaid = บันทึกแล้วยังไม่จ่าย (ค้างจ่าย) · none = ยังไม่บันทึก (ยังไม่นับว่าต้องจ่าย)
export const payState = row => (row?.status !== 'saved' ? 'none' : isPaid(row) ? 'paid' : 'unpaid');
const shortDay = (iso, today) => (iso.slice(0, 4) === String(today || '').slice(0, 4) ? thaiDay(iso).replace(/ \d{4}$/, '') : thaiDay(iso));
// ช่อง "การจ่าย" ในตาราง: "จ่ายแล้ว 15 ธ.ค. · โอน" / "ยังไม่จ่าย" / "—"
export function payLabel(row, today) {
  const state = payState(row);
  if (state === 'none') return '—';
  if (state === 'unpaid') return 'ยังไม่จ่าย';
  return `จ่ายแล้ว ${shortDay(row.paid_at, today)} · ${methodLabel(row.paid_method)}`;
}
// แผงขวา: จ่ายเมื่อไร อย่างไร ใครทำเครื่องหมาย
export function paidInfo(row, today) {
  if (!isPaid(row)) return '';
  const marked = sentLabel(row.paid_marked_at, today);
  return `จ่ายแล้ว ${thaiDay(row.paid_at)} · ${methodLabel(row.paid_method)}${row.paid_note ? ` · ${row.paid_note}` : ''}`
    + ` · ทำเครื่องหมายโดย ${String(row.paid_by_name || '').trim() || 'ไม่ทราบ'}${marked ? ` ${marked}` : ''}`;
}
// แถวในตารางรับคำตอบใหม่ของบิล: ช่อง paid_* ของแถวเดิมทิ้งก่อน (คำตอบที่ไม่มีช่องนี้ = ยกเลิกจ่ายแล้ว ห้ามค้างของเก่า)
export function mergeBill(row, bill) {
  const base = { ...row };
  for (const key of PAID_KEYS) delete base[key];
  return { ...base, ...bill };
}
export const PAY_FILTERS = [
  { value: 'all', label: 'การจ่าย: ทั้งหมด' },
  { value: 'unpaid', label: 'ยังไม่จ่าย' },
  { value: 'paid', label: 'จ่ายแล้ว' },
];
// ฟอร์มทำเครื่องหมายจ่าย (แผงขวาและหลายใบ): วันที่จ่ายเริ่มที่วันนี้
export const payFormOf = today => ({ paid_at: today, method: 'transfer', note: '' });
export function payFormProblem(form, today) {
  if (!pickable(form?.paid_at, today)) return 'วันที่จ่ายต้องไม่เกินวันนี้ และย้อนได้ไม่เกิน 400 วัน';
  if (!PAY_METHODS.some(item => item.value === form.method)) return 'เลือกวิธีจ่าย';
  if (String(form.note || '').trim().length > PAID_NOTE_MAX) return `หมายเหตุการจ่ายยาวได้ไม่เกิน ${PAID_NOTE_MAX} ตัวอักษร`;
  return '';
}
export const payBody = form => ({ paid_at: form.paid_at, method: form.method, ...(String(form.note || '').trim() ? { note: String(form.note).trim() } : {}) });
// ตัวเลขการจ่ายของบิลที่เห็นอยู่ (เฉพาะบิลที่บันทึกแล้ว)
export function payTotals(rows = []) {
  const out = { paid: 0, paidTotal: 0, unpaid: 0, unpaidTotal: 0 };
  for (const row of rows) {
    const state = payState(row);
    if (state === 'none') continue;
    const amount = amountOf(row), value = Number(amount);
    out[state] += 1;
    if (amount != null && amount !== '' && Number.isFinite(value)) out[`${state}Total`] = Math.round((out[`${state}Total`] + value) * 100) / 100;
  }
  return out;
}

// ที่ลงของ (16 ธ.ค. 69): ทั้งหมด / คันคลอง / สันกำแพง / ยังไม่ระบุ · ส่วน เลือกได้เมื่อเลือกที่แล้ว (ที่ "ยังไม่ระบุ" ไม่มีส่วน)
export const PLACE_FILTERS = [{ value: 'all', label: 'ทุกที่ลงของ' }, ...DROP_PLACES, { value: DROP_NONE, label: 'ยังไม่ระบุที่ลงของ' }];
export const SECTION_FILTERS = [{ value: 'all', label: 'ทุกส่วน' }, ...DROP_SECTIONS, { value: DROP_NONE, label: 'ยังไม่ระบุส่วน' }];
export const sectionAllowed = place => place !== 'all' && place !== DROP_NONE;
export const EMPTY_FILTERS = Object.freeze({ status: 'all', source: 'all', shop: '', q: '', warn: 'all', pay: 'all', place: 'all', section: 'all' });
export const filtersActive = ({ status = 'all', source = 'all', shop = '', q = '', warn = 'all', pay = 'all', place = 'all', section = 'all' } = {}) => Boolean(q || shop || status !== 'all' || source !== 'all'
  || warn !== 'all' || pay !== 'all' || place !== 'all' || section !== 'all');
const placeOk = (row, place, section) => {
  // แบ่งหลายที่ (16 ธ.ค. 69): ตรงเมื่อมีแถวที่ตรง (ที่และส่วนในแถวเดียวกัน) · "ยังไม่ระบุ" ไม่ตรง — กติกาเดียวกับ server
  const split = splitMatches(row, place, sectionAllowed(place) ? section : 'all');
  if (split !== null) return split;
  if (place === 'all') return true;
  if (place === DROP_NONE) return !row.drop_place;
  if (row.drop_place !== place) return false;
  if (!sectionAllowed(place) || section === 'all') return true;
  return section === DROP_NONE ? !row.drop_section : row.drop_section === section;
};

export function filterRows(rows = [], { status = 'all', source = 'all', shop = '', q = '', warn = 'all', pay = 'all', place = 'all', section = 'all' } = {}) {
  const words = fold(q).split(' ').filter(Boolean);
  return rows.filter(row => {
    if (row.status === 'void') return false;
    if (status !== 'all' && deskStatus(row) !== status) return false;
    if (source !== 'all' && sourceOf(row) !== source) return false;
    if (warn === 'any' && !rowWarnings(row).length) return false;
    if (warn === 'dup' && !isDuplicate(row)) return false;
    if (pay !== 'all' && payState(row) !== pay) return false;
    if (shop && row.supplier_key !== shop) return false;
    if (!placeOk(row, place, section)) return false;
    if (!words.length) return true;
    const hay = fold([row.supplier_name, row.doc_ref, row.note, row.total == null ? '' : Number(row.total).toFixed(2), row.id].join(' '));
    return words.every(word => hay.includes(word));
  });
}

// ยอดภายใต้ตัวกรองที่ลงของ (16 ธ.ค. 69): ทุกแถวได้ drop_amount = ส่วนของที่ที่กรอง (บิลไม่แบ่ง = ยอดบิล) ให้ยอดรวม/ร้าน/ค้างจ่ายนับเฉพาะส่วน
// ไม่กรองที่ลงของ = แถวเดิม (ไม่มี drop_amount) · จ่าย/ยังไม่จ่ายยังเป็นของทั้งบิล
export function withPortions(rows = [], { place = 'all', section = 'all' } = {}) {
  if (place === 'all' || place === DROP_NONE) return rows;
  const pickSection = sectionAllowed(place) ? section : 'all';
  return rows.map(row => ({ ...row, drop_amount: splitPortion(row, place, pickSection) }));
}

// เวลาที่ส่งบิล (created_at): server ส่ง TIMESTAMP เป็น ISO มี Z (mysql2 แปลงเป็น Date) — ถ้ามาเป็น "YYYY-MM-DD HH:MM:SS" ไม่มีเขตเวลา ถือเป็น UTC
// ตามแบบที่ระบบนี้เก็บ (receiving-issues-policy) แล้วแสดงเป็นเวลากรุงเทพ (UTC+7)
export function sentMs(value) {
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.getTime() : null;
  if (typeof value !== 'string') return null;
  const text = value.trim().replace(' ', 'T');
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(text)) return null;
  const ms = Date.parse(/[Zz]$|[+-]\d{2}:?\d{2}$/.test(text) ? text : `${text}Z`);
  return Number.isFinite(ms) ? ms : null;
}
const bangkokClock = ms => { const iso = new Date(ms + 7 * 3600 * 1000).toISOString(); return { day: iso.slice(0, 10), time: iso.slice(11, 16) }; };
// "วันนี้ 14:05" / "3 ธ.ค. 09:12" (ปีนี้) / "28 ธ.ค. 2568 17:40" (ปีอื่น)
export function sentLabel(value, today) {
  const ms = sentMs(value);
  if (ms === null) return '';
  const { day, time } = bangkokClock(ms);
  const date = day === today ? 'วันนี้' : day.slice(0, 4) === String(today || '').slice(0, 4) ? thaiDay(day).replace(/ \d{4}$/, '') : thaiDay(day);
  return `${date} ${time}`;
}
export const sentFull = value => { const ms = sentMs(value); if (ms === null) return ''; const { day, time } = bangkokClock(ms); return `${thaiDay(day)} ${time} น.`; };
export const sentCsv = value => { const ms = sentMs(value); if (ms === null) return ''; const { day, time } = bangkokClock(ms); return `${day} ${time}`; };

export const SORT_KEYS = ['doc_date', 'supplier_name', 'doc_ref', 'total', 'status', 'created_by_name', 'created_at', 'pay'];
// คลิกหัวคอลัมน์ครั้งแรก: ตัวหนังสือเรียง ก→ฮ ส่วนวันที่/ยอด/เวลา ใหม่หรือมากก่อน · การจ่าย: ยังไม่จ่ายก่อน (ค้างจ่ายขึ้นบนสุด)
export const firstDir = field => (['supplier_name', 'doc_ref', 'created_by_name', 'pay'].includes(field) ? 'asc' : 'desc');
// การจ่าย: ยังไม่จ่าย → จ่ายแล้ว (เรียงตามวันที่จ่าย) · ร่างไม่มีเรื่องจ่าย ไว้ท้ายเสมอ
const payKey = row => { const state = payState(row); return state === 'none' ? null : state === 'unpaid' ? '0' : `1 ${row.paid_at}`; };
export function sortRows(rows = [], { key = 'doc_date', dir = 'desc' } = {}) {
  const sign = dir === 'asc' ? 1 : -1;
  const value = row => key === 'total' ? (row.total == null ? null : Number(row.total)) : key === 'status' ? deskStatus(row) : key === 'pay' ? payKey(row)
    : key === 'created_at' ? sentMs(row.created_at) : key === 'created_by_name' ? (String(row.created_by_name || '').trim() || null) : row[key] || '';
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
    const amount = amountOf(row);
    const value = amount == null || amount === '' ? null : Number(amount);
    if (value === null || !Number.isFinite(value)) out.noTotal += 1;
    if (status === 'saved') { out.saved += 1; out.savedTotal += value || 0; } else { out[status] += 1; out.draftTotal += value || 0; }
  }
  out.savedTotal = Math.round(out.savedTotal * 100) / 100;
  out.draftTotal = Math.round(out.draftTotal * 100) / 100;
  return out;
}

// สรุปตามร้าน: ค้างจ่ายมากก่อน (เจ้าของเห็นว่าค้างใครมากสุด) แล้วยอดบันทึกแล้ว ยอดร่าง ชื่อร้าน
export function shopSummary(rows = []) {
  const shops = new Map();
  for (const row of rows) {
    if (row.status === 'void') continue;
    const shop = shops.get(row.supplier_key) || { supplier_key: row.supplier_key, supplier_name: row.supplier_name, count: 0, saved: 0, savedTotal: 0, drafts: 0, draftTotal: 0, from: null, to: null,
      paid: 0, paidTotal: 0, unpaid: 0, unpaidTotal: 0 };
    shop.count += 1;
    const value = Number(amountOf(row)) || 0;
    if (row.status === 'saved') { shop.saved += 1; shop.savedTotal = Math.round((shop.savedTotal + value) * 100) / 100; } else { shop.drafts += 1; shop.draftTotal = Math.round((shop.draftTotal + value) * 100) / 100; }
    const state = payState(row);
    if (state !== 'none') { shop[state] += 1; shop[`${state}Total`] = Math.round((shop[`${state}Total`] + value) * 100) / 100; }
    if (validDay(row.doc_date)) {
      if (!shop.from || row.doc_date < shop.from) shop.from = row.doc_date;
      if (!shop.to || row.doc_date > shop.to) shop.to = row.doc_date;
    }
    shops.set(row.supplier_key, shop);
  }
  return [...shops.values()].sort((a, b) => b.unpaidTotal - a.unpaidTotal || b.savedTotal - a.savedTotal || b.draftTotal - a.draftTotal || a.supplier_name.localeCompare(b.supplier_name, 'th'));
}
// ร้านที่มีในรายการ (สำหรับตัวเลือกกรองร้าน) เรียงชื่อ
export const shopOptions = rows => [...new Map(rows.filter(row => row.status !== 'void').map(row => [row.supplier_key, row.supplier_name])).entries()]
  .map(([key, name]) => ({ key, name })).sort((a, b) => a.name.localeCompare(b.name, 'th'));

// บันทึกหลายใบทีละครั้ง: เฉพาะใบที่ยังไม่บันทึก มีร้าน วันที่ และยอดแล้ว และ AI อ่านเสร็จแล้ว
// uxfix1 (16 ธ.ค. 69 H03): ใบที่มีคำเตือน (บิลซ้ำทุกแบบ ยอดไม่ตรงใบรับ ฯลฯ — ชุดเดียวกับเครื่องหมายในตาราง) ไม่บันทึกแบบหลายใบ ต้องเปิดดูทีละใบ
// เหตุที่ข้าม: saved = บันทึกอยู่แล้ว/ลบแล้ว · reading = AI ยังอ่าน · warn = มีคำเตือน · missing = ยังไม่มียอด/ร้าน/วันที่ (หรือแบ่งหลายที่ไม่ครบ) · '' = บันทึกได้
export function bulkSaveSkip(row) {
  if (!row || row.status === 'saved' || row.status === 'void') return 'saved';
  if (deskStatus(row) === 'reading') return 'reading';
  if (rowWarnings(row).length) return 'warn';
  if (row.supplier_key === PENDING_SHOP_KEY || !validDay(row.doc_date) || row.total == null || row.total === '' || !Number.isFinite(Number(row.total))) return 'missing';
  if (!splitAddsUp(row)) return 'missing'; // แบ่งหลายที่ที่ยังไม่ครบ/ไม่เท่ายอดบิล บันทึกไม่ได้ (server ตอบ SPLIT_SUM) — เปิดแก้ทีละใบ
  return '';
}
export const bulkSavable = row => bulkSaveSkip(row) === '';
// นับเหตุที่ข้ามของใบที่เลือก (ใช้ทั้งก่อนกดและข้อความหลังบันทึก)
export function bulkSaveSkips(rows = []) {
  const count = { warn: 0, missing: 0, saved: 0, reading: 0 };
  for (const row of rows) { const why = bulkSaveSkip(row); if (why) count[why] += 1; }
  return count;
}
const SKIP_TEXT = [['warn', 'ที่มีคำเตือน (เปิดดูทีละใบ)'], ['missing', 'ที่ยังไม่มียอด/ร้าน/วันที่'], ['reading', 'ที่ AI ยังอ่าน'], ['saved', 'ที่บันทึกอยู่แล้ว']];
// "ข้าม 2 ใบที่มีคำเตือน (เปิดดูทีละใบ) · 1 ใบที่ยังไม่มียอด/ร้าน/วันที่" · ไม่มีที่ข้าม = ''
export function bulkSkipText(count, { saved = true } = {}) {
  const parts = SKIP_TEXT.filter(([key]) => (saved || key !== 'saved') && count?.[key]).map(([key, text]) => `${count[key]} ใบ${text}`);
  return parts.length ? `ข้าม ${parts.join(' · ')}` : '';
}

// ยอดรวมของบิลที่เลือก (ทั้งบันทึกแล้วและร่าง) · missing = ใบที่ยังไม่มียอด (ไม่ได้รวม)
export function pickedTotal(rows = []) {
  let total = 0, counted = 0, missing = 0;
  for (const row of rows) {
    if (row.status === 'void') continue;
    const value = row.total == null || row.total === '' ? NaN : Number(row.total);
    if (!Number.isFinite(value)) { missing += 1; continue; }
    total += value; counted += 1;
  }
  return { total: Math.round(total * 100) / 100, counted, missing };
}

// แก้หลายใบพร้อมกัน: วันที่บนบิล / ร้าน / เพิ่มหมายเหตุ — ส่งเฉพาะช่องที่เลือก ห้ามส่ง total (server ล้างยอดถ้าส่งค่าว่าง)
export const SHOP_KEY_RE = /^(sm|pg):[1-9]\d{0,9}$/; // ตรงกับ server (editsFromBody)
const notePhrases = values => [...new Set(values.flatMap(value => String(value ?? '').split('·')).map(part => part.replace(/\s+/g, ' ').trim()).filter(Boolean))];
// ต่อท้ายหมายเหตุเดิม (ไม่ลบของเดิม ไม่ใส่คำซ้ำ) · ยาวเกิน NOTE_MAX = null (ไม่ตัดของเดิมทิ้ง)
export function appendNotes(note, phrases = []) {
  let next = String(note ?? '').trim();
  for (const phrase of notePhrases(phrases)) {
    if (hasNote(next, phrase)) continue;
    next = next ? `${next} · ${phrase}` : phrase;
  }
  return next.length > NOTE_MAX ? null : next;
}
// สิ่งที่จะแก้ จากช่องในกล่อง: ช่องที่เว้นว่าง = ไม่แตะ
export const bulkEditOf = ({ date = '', shop = null, phrases = [], text = '', drop = null } = {}) => ({
  doc_date: date || '', shop: shop && SHOP_KEY_RE.test(shop.supplier_key || '') ? { supplier_key: shop.supplier_key, name: shop.name } : null,
  notes: notePhrases([...phrases, text]),
  // ที่ลงของ (16 ธ.ค. 69): ต้องครบทั้ง 2 ขั้น · ไม่ล็อกตามเครื่องหมายจ่าย (บิลที่จ่ายแล้วก็ตั้งได้)
  drop: validDrop(drop) ? { place: drop.place, section: drop.section } : null,
  // uxfix1 (H07): เลือกที่แล้วยังไม่เลือกส่วน = ส่งไม่ได้ (เดิมทิ้งที่ลงของเงียบๆ แล้วแก้อย่างอื่นต่อ)
  ...(!validDrop(drop) && drop?.place ? { drop_half: drop.place } : {}),
});
// ยังส่งไม่ได้เพราะอะไร ('' = พร้อม)
export function bulkEditProblem(edit, today) {
  if (edit.drop_half) return `ที่ลงของ: เลือกส่วนของ${placeLabel(edit.drop_half) || 'ที่ลงของ'}ก่อน`;
  if (!edit.doc_date && !edit.shop && !edit.notes.length && !edit.drop) return 'เลือกอย่างน้อย 1 อย่างที่จะแก้';
  if (edit.doc_date && !pickable(edit.doc_date, today)) return 'วันที่ต้องไม่เกินวันนี้ และย้อนได้ไม่เกิน 400 วัน';
  if (edit.notes.join(' · ').length > NOTE_MAX) return `หมายเหตุยาวเกิน ${NOTE_MAX} ตัวอักษร`;
  return '';
}
// บิลหนึ่งใบ: ส่งอะไร หรือข้ามเพราะอะไร (reading = AI กำลังอ่าน จะทับที่แก้ · gone = ถูกลบแล้ว · full = หมายเหตุเต็ม · same = เป็นแบบนั้นอยู่แล้ว)
export function bulkEditStep(row, edit) {
  if (row.status === 'void') return { skip: 'gone' };
  if (deskStatus(row) === 'reading') return { skip: 'reading' };
  const body = {};
  if (edit.doc_date && edit.doc_date !== row.doc_date) body.doc_date = edit.doc_date;
  if (edit.shop && edit.shop.supplier_key !== row.supplier_key) body.supplier_key = edit.shop.supplier_key;
  // จ่ายแล้ว: server ไม่ให้เปลี่ยนวันที่/ร้าน → ข้ามทั้งใบ (ไม่ทำครึ่งๆ) · เพิ่มหมายเหตุอย่างเดียวยังได้
  if (isPaid(row) && (body.doc_date || body.supplier_key)) return { skip: 'paid' };
  if (edit.drop && (edit.drop.place !== row.drop_place || edit.drop.section !== row.drop_section)) { body.drop_place = edit.drop.place; body.drop_section = edit.drop.section; }
  if (edit.notes.length) {
    const note = appendNotes(row.note, edit.notes);
    if (note === null) return { skip: 'full' };
    if (note !== String(row.note ?? '').trim()) body.note = note;
  }
  return Object.keys(body).length ? { body } : { skip: 'same' };
}
// ข้อความยืนยันก่อนส่ง: แก้อะไร กี่ใบ ข้ามกี่ใบ — นับจากข้อมูลในตาราง (ตอนส่งจริงอ่านบิลล่าสุดอีกครั้ง ตัวเลขสุดท้ายดูที่สรุปหลังแก้)
export function bulkEditSummary(edit, rows = []) {
  const steps = rows.filter(row => row.status !== 'void').map(row => ({ row, step: bulkEditStep(row, edit) }));
  const skipped = reason => steps.filter(item => item.step.skip === reason).length;
  const reading = skipped('reading'), same = skipped('same'), full = skipped('full'), paid = skipped('paid');
  const send = steps.filter(item => item.step.body).length;
  const changes = [];
  if (edit.doc_date) changes.push(`เปลี่ยนวันที่บนบิลเป็น ${thaiDay(edit.doc_date)}`);
  if (edit.shop) changes.push(`เปลี่ยนร้านเป็น ${edit.shop.name}`);
  if (edit.notes.length) changes.push(`เพิ่มหมายเหตุ "${edit.notes.join(' · ')}"`);
  if (edit.drop) changes.push(`ตั้งที่ลงของเป็น ${placeLabel(edit.drop.place)} · ${sectionLabel(edit.drop.section)}`);
  // บิลแบ่งหลายที่ที่จะถูกตั้งเป็นที่เดียว: การแบ่งเดิมหายทั้งหมด ต้องบอกก่อนยืนยัน
  const replaced = edit.drop ? steps.filter(item => item.step.body?.drop_place && isSplit(item.row)).length : 0;
  const saved = steps.filter(item => item.step.body?.doc_date && item.row.status === 'saved').length;
  const notes = [same ? `${same} ใบเป็นแบบนั้นอยู่แล้ว` : '', reading ? `ข้าม ${reading} ใบที่ AI กำลังอ่าน` : '', full ? `ข้าม ${full} ใบที่หมายเหตุเต็ม` : '',
    paid ? `ข้าม ${paid} ใบที่จ่ายแล้ว (เปลี่ยนวันที่/ร้านไม่ได้ ยกเลิกจ่ายก่อน)` : '',
    replaced ? `แทนการแบ่งหลายที่เดิมใน ${replaced} ใบ (ยอดที่แบ่งไว้จะหาย กลายเป็นที่เดียว)` : '',
    saved ? `บิลที่บันทึกแล้ว ${saved} ใบจะย้ายไปนับยอดตามวันที่ใหม่` : ''].filter(Boolean);
  const idle = send ? '' : reading === steps.length ? 'บิลที่เลือกทุกใบ AI กำลังอ่าน รออ่านเสร็จก่อน' : 'บิลที่เลือกไม่มีใบไหนต้องแก้ (เป็นแบบนั้นอยู่แล้ว หรือแก้ไม่ได้ตอนนี้)';
  return { send, reading, same, full, paid, replaced, idle, text: `จะ${changes.join(' · ')} ใน ${send} ใบ${notes.length ? ` (${notes.join(' · ')})` : ''}` };
}
// สรุปหลังแก้หลายใบ (ใบที่ไม่สำเร็จแจ้งแยกพร้อมเหตุผล)
export function bulkEditReport({ ok = 0, reading = 0, same = 0, full = 0, paid = 0, gone = 0, failed = 0, left = 0 } = {}) {
  const parts = [`แก้แล้ว ${ok} ใบ`];
  if (same) parts.push(`${same} ใบเป็นแบบนั้นอยู่แล้ว`);
  if (reading) parts.push(`ข้าม ${reading} ใบที่ AI กำลังอ่าน`);
  if (full) parts.push(`ข้าม ${full} ใบที่หมายเหตุเต็ม (${NOTE_MAX} ตัวอักษร)`);
  if (paid) parts.push(`ข้าม ${paid} ใบที่จ่ายแล้ว (ยกเลิกจ่ายก่อนจึงเปลี่ยนวันที่/ร้านได้)`);
  if (gone) parts.push(`ข้าม ${gone} ใบที่ถูกลบไปแล้ว`);
  if (failed) parts.push(`ไม่สำเร็จ ${failed} ใบ`);
  if (left) parts.push(`ยังไม่ได้ทำ ${left} ใบ (ต้องใส่ PIN ใหม่)`);
  return parts.join(' · ');
}

// ---- ทำเครื่องหมายจ่ายแล้วหลายใบ: ข้ามใบที่ยังไม่บันทึก / จ่ายแล้ว / AI กำลังอ่าน / ถูกลบ
export function payStep(row) {
  if (!row || row.status === 'void') return 'gone';
  if (row.status !== 'saved') return deskStatus(row) === 'reading' ? 'reading' : 'draft';
  if (isPaid(row)) return 'paid';
  return '';
}
const PAY_SKIP_TEXT = { draft: 'ที่ยังไม่บันทึก', paid: 'ที่จ่ายแล้ว', reading: 'ที่ AI กำลังอ่าน', gone: 'ที่ถูกลบไปแล้ว' };
const skipText = counts => Object.keys(PAY_SKIP_TEXT).filter(key => counts[key]).map(key => `${counts[key]} ใบ${PAY_SKIP_TEXT[key]}`).join(' · ');
// ข้อความยืนยันก่อนส่ง: กี่ใบ รวมกี่บาท จ่ายวันไหนด้วยวิธีไหน ข้ามกี่ใบเพราะอะไร (นับจากตาราง ตอนส่งจริงอ่านบิลล่าสุดอีกครั้ง)
export function bulkPaySummary(rows = [], form = {}) {
  const counts = { draft: 0, paid: 0, reading: 0, gone: 0 };
  let send = 0, total = 0, missing = 0;
  for (const row of rows) {
    const skip = payStep(row);
    if (skip) { counts[skip] += 1; continue; }
    send += 1;
    const value = Number(row.total);
    if (row.total == null || row.total === '' || !Number.isFinite(value)) missing += 1; else total += value;
  }
  total = Math.round(total * 100) / 100;
  const skipped = skipText(counts);
  const how = validDay(form.paid_at) ? ` · จ่ายวันที่ ${thaiDay(form.paid_at)} · ${methodLabel(form.method)}` : '';
  const text = `จะทำเครื่องหมายจ่ายแล้ว ${send} ใบ รวม ${baht(total)} บาท${missing ? ` (ไม่มียอด ${missing} ใบ)` : ''}${how}${skipped ? ` · ข้าม ${skipped}` : ''}`;
  const idle = send ? '' : rows.length ? `ไม่มีใบที่ทำเครื่องหมายได้ (${skipped})` : 'ยังไม่ได้เลือกบิล';
  return { send, total, missing, ...counts, text, idle };
}
export function bulkPayReport({ ok = 0, draft = 0, paid = 0, reading = 0, gone = 0, failed = 0, left = 0 } = {}) {
  const parts = [`ทำเครื่องหมายจ่ายแล้ว ${ok} ใบ`];
  const skipped = skipText({ draft, paid, reading, gone });
  if (skipped) parts.push(`ข้าม ${skipped}`);
  if (failed) parts.push(`ไม่สำเร็จ ${failed} ใบ`);
  if (left) parts.push(`ยังไม่ได้ทำ ${left} ใบ (ต้องใส่ PIN ใหม่)`);
  return parts.join(' · ');
}
// ยกเลิกจ่ายหลายใบ: เฉพาะใบที่จ่ายแล้ว
export function unpayReport({ ok = 0, failed = 0, left = 0 } = {}) {
  const parts = [`ยกเลิกจ่ายแล้ว ${ok} ใบ`];
  if (failed) parts.push(`ไม่สำเร็จ ${failed} ใบ`);
  if (left) parts.push(`ยังไม่ได้ทำ ${left} ใบ (ต้องใส่ PIN ใหม่)`);
  return parts.join(' · ');
}

// ส่งออก CSV (เปิดใน Excel ได้ภาษาไทยไม่เพี้ยน: ใส่ BOM)
const STATUS_TEXT = { saved: 'บันทึกแล้ว', reading: 'AI กำลังอ่าน', check: 'ต้องตรวจ' };
const cell = value => {
  const text = String(value ?? '');
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};
// คอลัมน์ใหม่ (คำเตือน ส่งโดย ส่งเมื่อ · การจ่าย วันที่จ่าย วิธีจ่าย) ต่อท้าย เพื่อไม่ให้ลำดับคอลัมน์เดิมเลื่อน · ร่าง = การจ่ายว่าง
const PAY_CSV = { paid: 'จ่ายแล้ว', unpaid: 'ยังไม่จ่าย', none: '' };
// แบ่งหลายที่ (16 ธ.ค. 69): ยังแถวละบิล · ที่ลงของ = "หลายที่" · คอลัมน์ "แบ่งหลายที่" = ทุกแถวพร้อมยอด · กรองที่ลงของอยู่ = คอลัมน์ "ส่วนของที่ที่กรอง" ท้ายสุด
export function toCsv(rows = [], { portion = false } = {}) {
  const head = ['วันที่บนบิล', 'ร้าน', 'เลขที่บิล', 'ยอดรวม', 'สถานะ', 'ช่องทาง', 'หมายเหตุ', 'รหัสบิล', 'คำเตือน', 'ส่งโดย', 'ส่งเมื่อ', 'การจ่าย', 'วันที่จ่าย', 'วิธีจ่าย', 'ที่ลงของ', 'ส่วน',
    'แบ่งหลายที่', ...(portion ? ['ส่วนของที่ที่กรอง'] : [])];
  const body = rows.map(row => [row.doc_date || '', row.supplier_name, row.doc_ref || '', row.total == null ? '' : Number(row.total).toFixed(2),
    STATUS_TEXT[deskStatus(row)], sourceOf(row) === 'line' ? 'LINE' : 'แอป', row.note || '', row.id, warningText(row), row.created_by_name || '', sentCsv(row.created_at),
    PAY_CSV[payState(row)], payState(row) === 'paid' ? row.paid_at : '', payState(row) === 'paid' ? methodLabel(row.paid_method) : '',
    isSplit(row) ? MULTI_DROP_TEXT : placeLabel(row.drop_place), !isSplit(row) && placeLabel(row.drop_place) ? sectionLabel(row.drop_section) : '',
    isSplit(row) ? splitText(row.drop_split) : '',
    ...(portion ? [amountOf(row) == null || amountOf(row) === '' ? '' : Number(amountOf(row)).toFixed(2)] : [])]);
  return `\uFEFF${[head, ...body].map(line => line.map(cell).join(',')).join('\r\n')}\r\n`;
}
// ดูทั้งปีของร้านเดียว: ต่อชื่อร้านท้ายชื่อไฟล์ (ตัดอักษรที่ใช้ในชื่อไฟล์ไม่ได้)
export const csvName = (from, to, shopName = '') => {
  const shop = String(shopName || '').replace(/[\\/:*?"<>|\s]+/g, ' ').trim().replace(/ /g, '-').slice(0, 40);
  return `วางบิลเจ้าหนี้_${from}_${to}${shop ? `_${shop}` : ''}.csv`;
};

// ยอดในฟอร์มแบบคอม: พิมพ์ได้ทั้ง 1,234.50 และ 1234.5 (ใช้ตัวแปลงเดียวกับมือถือ)
export const moneyOk = value => Number.isFinite(parseMoney(value));
// เก็บร่าง: ต้องมีวันที่ และยอดต้องว่างหรือเป็นตัวเลข — ยอดที่พิมพ์ผิดรูปแบบ (เช่น "12o") ห้ามส่ง เพราะ server จะเก็บเป็น "ไม่มียอด" ทับยอดเดิม
// uxfix1: ยอดแถวแบ่งหลายที่ผิดรูปแบบก็ห้าม (เดิมส่งเป็น null ทับยอดเดิม) · เลือกที่แล้วยังไม่เลือกส่วน = ห้าม (เดิมเก็บค่าเก่า)
export const draftOk = form => validDay(form.doc_date) && (String(form.total ?? '').trim() === '' || moneyOk(form.total)) && !amountProblem(form) && !dropProblem(form);
// server ส่งรายการช่วงวันที่ได้ไม่เกิน 2000 ใบ (listBills) — ชนเพดาน = ยอดรวมไม่ครบ ต้องเตือน
export const LIST_LIMIT = 2000;
// ข้อความหลังเพิ่มบิลจากไฟล์: ใบที่ขอให้ AI อ่านไม่สำเร็จต้องบอก ไม่รวมไปกับ "AI กำลังอ่าน"
export const uploadNote = (sent, unread = 0) => (unread
  ? `ส่งแล้ว ${sent} บิล · ${unread} ใบยังไม่ได้เข้าคิวอ่าน เปิดบิลแล้วกด "ให้ AI อ่านใหม่"`
  : `ส่งแล้ว ${sent} บิล · AI กำลังอ่าน`);
// ตัวกรองที่ใช้อยู่ เป็นข้อความสั้นๆ สำหรับหัวกระดาษตอนพิมพ์
export function filterSummary({ status = 'all', source = 'all', shop = '', q = '', warn = 'all', pay = 'all', place = 'all', section = 'all' } = {}, shops = []) {
  const parts = [];
  if (shop) parts.push(`ร้าน ${shops.find(item => item.key === shop)?.name || shop}`);
  if (status !== 'all') parts.push(STATUS_FILTERS.find(item => item.value === status)?.label || status);
  if (source !== 'all') parts.push(SOURCE_FILTERS.find(item => item.value === source)?.label || source);
  if (warn !== 'all') parts.push(WARN_FILTERS.find(item => item.value === warn)?.label || warn);
  if (pay !== 'all') parts.push(PAY_FILTERS.find(item => item.value === pay)?.label || pay);
  if (place !== 'all') parts.push(PLACE_FILTERS.find(item => item.value === place)?.label || place);
  if (sectionAllowed(place) && section !== 'all') parts.push(SECTION_FILTERS.find(item => item.value === section)?.label || section);
  if (String(q).trim()) parts.push(`ค้น "${String(q).trim()}"`);
  return parts.join(' · ');
}
export const rangeLabel = (from, to) => (from === to ? thaiDay(from) : `${thaiDay(from)} – ${thaiDay(to)}`);

// จำมุมมองไว้ในเครื่อง (localStorage): ช่วงวันที่ ตัวกรอง การเรียง รายบิล/รวมตามร้าน
// ช่วงสำเร็จรูปเก็บแค่ชื่อ ("รอบนี้" = รอบปัจจุบันเสมอ) เก็บวันที่เฉพาะช่วงที่เลือกเอง · ไม่เก็บคำค้น ข้อมูลบิล หรือ PIN
// อ่านกลับแล้วตรวจทุกค่า ค่าแปลก = ค่าเริ่มต้น
export const VIEW_KEY = 'payables_desk_view_v1';
const oneOf = (list, value, fallback) => (list.some(item => item.value === value) ? value : fallback);
const placeFilter = filters => {
  const place = oneOf(PLACE_FILTERS, filters.place, 'all');
  return { place, section: sectionAllowed(place) ? oneOf(SECTION_FILTERS, filters.section, 'all') : 'all' };
};
const shopFilterOk = value => typeof value === 'string' && (value === PENDING_SHOP_KEY || SHOP_KEY_RE.test(value));
export function readView(text, today) {
  let saved = {};
  try { const parsed = text ? JSON.parse(text) : {}; saved = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}; } catch { saved = {}; }
  const filters = saved.filters && typeof saved.filters === 'object' ? saved.filters : {};
  const shop = shopFilterOk(filters.shop) ? filters.shop : '';
  // ช่วงยาว (เกิน 62 วัน) อ่านกลับได้เฉพาะเมื่อร้านที่จำไว้เป็นร้านจริง ไม่งั้นกลับเป็น "รอบนี้"
  const custom = saved.preset === 'custom' && saved.range && typeof saved.range === 'object' && !rangeError(saved.range.from, saved.range.to, shop);
  const chosen = custom ? 'custom' : oneOf(RANGE_PRESETS, saved.preset, 'round');
  const preset = RANGE_PRESETS.find(item => item.value === chosen)?.needsShop && !realShop(shop) ? 'round' : chosen;
  const sort = saved.sort && typeof saved.sort === 'object' ? saved.sort : {};
  const sortKey = SORT_KEYS.includes(sort.key) ? sort.key : 'doc_date';
  return {
    preset,
    range: custom ? { from: saved.range.from, to: saved.range.to } : presetRange(preset, today),
    filters: { ...EMPTY_FILTERS, status: oneOf(STATUS_FILTERS, filters.status, 'all'), source: oneOf(SOURCE_FILTERS, filters.source, 'all'),
      shop, warn: oneOf(WARN_FILTERS, filters.warn, 'all'), pay: oneOf(PAY_FILTERS, filters.pay, 'all'), ...placeFilter(filters) },
    sort: SORT_KEYS.includes(sort.key) && ['asc', 'desc'].includes(sort.dir) ? { key: sortKey, dir: sort.dir } : { key: 'doc_date', dir: 'desc' },
    view: saved.view === 'shops' ? 'shops' : 'bills',
  };
}
// ข้อความที่จะเก็บ · ช่วงที่เลือกเองแต่ยังไม่ถูกต้อง (กำลังพิมพ์) = null ไม่เก็บทับของเดิม
// มุมมองที่จำได้มีแค่ รายบิล / รวมตามร้าน — อยู่ในหน้า "ที่ลบ" = null (ไม่เก็บ เปิดใหม่กลับไปมุมมองก่อนหน้า)
export const STORED_VIEWS = ['bills', 'shops'];
export function viewToStore({ preset, range, filters = {}, sort, view }) {
  const custom = preset === 'custom';
  if (!STORED_VIEWS.includes(view)) return null;
  if (custom && rangeError(range?.from, range?.to, filters.shop)) return null;
  // "ทั้งปีของร้านนี้" แต่ล้างร้านออก (หน้าขึ้นข้อความเตือน) = ยังไม่เก็บทับของเดิม
  if (RANGE_PRESETS.find(item => item.value === preset)?.needsShop && !realShop(filters.shop)) return null;
  return JSON.stringify({
    preset: custom ? 'custom' : oneOf(RANGE_PRESETS, preset, 'round'),
    ...(custom ? { range: { from: range.from, to: range.to } } : {}),
    filters: { status: filters.status, source: filters.source, shop: filters.shop, warn: filters.warn, pay: filters.pay, ...placeFilter(filters) },
    sort: { key: sort?.key, dir: sort?.dir }, view,
  });
}

// ---- บิลที่ลบ (15 ธ.ค. 69): ดูและกู้คืนได้ · server ส่งลบล่าสุดก่อน ไม่เกิน 500 ใบ ไม่ขึ้นกับช่วงวันที่/ตัวกรอง
export const DELETED_LIMIT = 500; // ตรงกับ listBills ของ server
// ลบเมื่อไร ใครลบ · บิลที่ลบก่อนมีบันทึกนี้ไม่มีทั้งสองอย่าง
export const deletedWhen = (row, today) => sentLabel(row?.voided_at, today) || 'ไม่มีบันทึกเวลา';
export const deletedBy = row => String(row?.voided_by_name || '').trim() || 'ไม่ทราบ';
const statusWord = status => (status === 'saved' ? 'บันทึกแล้ว' : 'ร่าง');
// หลังกู้คืน 1 ใบ: บอกว่ากลับมาเป็นอะไร
export const restoreNote = bill => `กู้คืนแล้ว · ${bill?.supplier_name || `บิล #${bill?.id ?? ''}`} กลับเป็น${statusWord(bill?.status)}`;
// สรุปหลังกู้คืนหลายใบ (ใบที่ไม่สำเร็จแจ้งแยกพร้อมเหตุผล)
export function restoreReport({ saved = 0, draft = 0, failed = 0, left = 0 } = {}) {
  const ok = saved + draft;
  const kinds = [saved ? `บันทึกแล้ว ${saved}` : '', draft ? `ร่าง ${draft}` : ''].filter(Boolean).join(' · ');
  const parts = [`กู้คืนแล้ว ${ok} ใบ${kinds ? ` (${kinds})` : ''}`];
  if (failed) parts.push(`ไม่สำเร็จ ${failed} ใบ`);
  if (left) parts.push(`ยังไม่ได้ทำ ${left} ใบ (ต้องใส่ PIN ใหม่)`);
  return parts.join(' · ');
}

// ---- ประวัติบิล: เหตุการณ์ละ 1 บรรทัดสั้นๆ (เวลาไทย · ใคร · ทำอะไร) · ชนิด/ช่องที่ไม่รู้จักยังขึ้นข้อความพออ่านได้
const FIELD_LABELS = { total: 'ยอดรวม', doc_ref: 'เลขที่บิล', doc_date: 'วันที่บนบิล', note: 'หมายเหตุ', shop: 'ร้าน', status: 'สถานะ', drop_place: 'ที่ลงของ', drop_section: 'ส่วน',
  drop_split: 'แบ่งที่ลงของ' };
const PAY_FIELD_LABELS = { paid_at: 'วันที่จ่าย', method: 'วิธีจ่าย', note: 'หมายเหตุการจ่าย' };
const short = (value, max = 40) => { const text = String(value).replace(/\s+/g, ' ').trim(); return text.length > max ? `${text.slice(0, max - 1)}…` : text; };
function shown(field, value) {
  if (value === null || value === undefined || value === '') return '—';
  if (field === 'total') return Number.isFinite(Number(value)) ? baht(value) : short(value);
  if (field === 'doc_date' || field === 'paid_at') return validDay(value) ? thaiDay(value) : short(value);
  if (field === 'method') return methodLabel(value);
  if (field === 'drop_place') return placeLabel(value) || short(value);
  if (field === 'drop_section') return sectionLabel(value) || short(value);
  if (field === 'drop_split') return Array.isArray(value) ? splitText(value) || '—' : '—';
  if (field === 'status') return value === 'saved' ? 'บันทึกแล้ว' : value === 'draft' ? 'ร่าง' : value === 'void' ? 'ลบแล้ว' : short(value);
  if (typeof value === 'object') return '…';
  return short(value);
}
function updateText(changes) {
  if (!changes || typeof changes !== 'object' || Array.isArray(changes)) return 'แก้บิล';
  const parts = [];
  // ที่ลงของ (16 ธ.ค. 69): เปลี่ยนทั้งที่และส่วน = บรรทัดเดียว "แก้ที่ลงของ คันคลอง · ผลิต → สันกำแพง · หน้าร้าน" · ไม่ระบุ = "ยังไม่ระบุ"
  // แบ่งหลายที่ (16 ธ.ค. 69): "แบ่งที่ลงของ: คันคลอง–ผลิต 3,000.00 / สันกำแพง–หน้าร้าน 1,500.00" · เลิกแบ่ง/ตั้งที่เดียวแทน = บรรทัดเดียวกัน
  const both = Array.isArray(changes.drop_place) && Array.isArray(changes.drop_section);
  const split = Array.isArray(changes.drop_split) ? changes.drop_split : null;
  const splitSide = index => (Array.isArray(split?.[index]) ? `แบ่งหลายที่ ${shown('drop_split', split[index])}` : '');
  const pairText = index => splitSide(index) || (both && changes.drop_place[index] ? `${shown('drop_place', changes.drop_place[index])} · ${shown('drop_section', changes.drop_section[index])}` : 'ยังไม่ระบุ');
  for (const [field, pair] of Object.entries(changes)) {
    if ((both || split) && field === 'drop_section') continue;
    if (split && field === 'drop_place') continue;
    if (split && field === 'drop_split') {
      parts.push(!Array.isArray(split[0]) && Array.isArray(split[1]) && !both ? `แบ่งที่ลงของ: ${shown('drop_split', split[1])}`
        : Array.isArray(split[0]) && Array.isArray(split[1]) ? `แก้แบ่งที่ลงของ: ${shown('drop_split', split[0])} → ${shown('drop_split', split[1])}`
          : `แก้ที่ลงของ ${pairText(0)} → ${pairText(1)}`);
      continue;
    }
    if (both && field === 'drop_place') { parts.push(`แก้ที่ลงของ ${pairText(0)} → ${pairText(1)}`); continue; }
    if (field === 'agent_reason') continue; // เหตุผลของ Claude ขึ้นบรรทัดแยก (historyLine.reason)
    if (field === 'supplier_key' || field === 'total_source') continue; // เก็บไว้ย้อนค่า (คู่กับร้าน/ยอดที่ขึ้นอยู่แล้ว) ไม่ต้องขึ้นให้อ่าน
    const [before, after] = Array.isArray(pair) ? pair : [undefined, pair];
    if (field === 'status' && after === 'saved') { parts.push('บันทึกบิล'); continue; }
    if (field === 'status' && after === 'draft' && before === 'saved') { parts.push('ย้ายกลับเป็นร่าง'); continue; }
    const label = FIELD_LABELS[field] || field;
    parts.push(before === undefined ? `แก้${label}` : `แก้${label} ${shown(field, before)} → ${shown(field, after)}`);
  }
  return parts.length ? parts.join(' · ') : 'แก้บิล';
}
// จ่ายแล้ว: ครั้งแรก = วันที่+วิธี · แก้ = เฉพาะช่องที่เปลี่ยน
function payText(changes) {
  const c = changes && typeof changes === 'object' && !Array.isArray(changes) ? changes : {};
  if (c.changed && typeof c.changed === 'object' && !Array.isArray(c.changed)) {
    const parts = Object.entries(c.changed).map(([field, pair]) => {
      const [before, after] = Array.isArray(pair) ? pair : [undefined, pair];
      const label = PAY_FIELD_LABELS[field] || field;
      return before === undefined ? label : `${label} ${shown(field, before)} → ${shown(field, after)}`;
    });
    return `แก้การจ่าย${parts.length ? ` · ${parts.join(' · ')}` : ''}`;
  }
  return `ทำเครื่องหมายจ่ายแล้ว${c.paid_at ? ` · ${shown('paid_at', c.paid_at)}` : ''}${c.method ? ` · ${methodLabel(c.method)}` : ''}${c.note ? ` · ${short(c.note)}` : ''}`;
}
function aiText(changes = {}) {
  if (changes.lines_only) return 'AI อ่านเสร็จ (บิลบันทึกไปแล้ว เก็บแค่รายการ)';
  const set = changes.set && typeof changes.set === 'object' ? changes.set : {};
  const parts = [];
  if (set.total !== undefined) parts.push(`ยอด ${shown('total', set.total)}`);
  if (set.doc_ref !== undefined) parts.push(`เลขที่ ${shown('doc_ref', set.doc_ref)}`);
  if (set.doc_date !== undefined) parts.push(`วันที่ ${shown('doc_date', set.doc_date)}`);
  if (set.shop !== undefined) parts.push(`ร้าน ${shown('shop', set.shop)}`);
  return `AI อ่านเสร็จ${changes.auto_saved ? ' บันทึกอัตโนมัติ' : ''}${parts.length ? ` · ${parts.join(' · ')}` : ' · อ่านยอดไม่ได้'}`;
}
const ACTION_TEXT = {
  create: c => (c?.source === 'line' ? 'ส่งบิลทาง LINE' : `สร้างบิล${c?.shop ? ` · ${short(c.shop)}` : ''}${c?.doc_date ? ` · ${shown('doc_date', c.doc_date)}` : ''}${c?.drop_place ? ` · ${shown('drop_place', c.drop_place)} · ${shown('drop_section', c.drop_section)}` : ''}${Array.isArray(c?.drop_split) ? ` · แบ่งที่ลงของ: ${shown('drop_split', c.drop_split)}` : ''}`),
  page: c => `แนบรูปหน้า ${Number(c?.page_no) || '?'}`,
  read_request: c => `ขอให้ AI อ่าน${c?.auto_save ? ' (ครบแล้วบันทึกเอง)' : ''}`,
  ai_result: c => aiText(c || {}),
  read_failed: c => (c?.gave_up ? 'AI อ่านไม่ได้ ต้องกรอกเอง' : 'AI อ่านไม่สำเร็จ จะลองใหม่'),
  update: c => updateText(c),
  void: () => 'ลบบิล',
  restore: c => `กู้คืน กลับเป็น${statusWord(c?.status)}${c?.wanted === 'saved' && c?.status !== 'saved' ? ' (ข้อมูลไม่ครบ บันทึกไม่ได้)' : ''}`
    + (c?.read === 'queued' ? ' · เข้าคิว AI อ่านใหม่' : c?.read === 'none' && c?.read_skipped === 'agent' ? ' · ไม่ส่งเข้าคิว AI (Claude กู้คืน) กด "ให้ AI อ่านใหม่" ได้'
      : c?.read === 'none' ? ' · กด "ให้ AI อ่านใหม่" ได้' : '')
    + (c?.paid_cleared ? ' · ล้างเครื่องหมายจ่าย' : ''),
  pay: c => payText(c),
  unpay: c => `ยกเลิกจ่าย${c?.paid_at ? ` (เดิมจ่าย ${shown('paid_at', c.paid_at)}${c?.method ? ` · ${methodLabel(c.method)}` : ''})` : ''}`,
};
const WHO_TEXT = { ai: 'AI', system: 'ระบบ' };
export function historyLine(event, today) {
  const kind = event?.actor_kind;
  const who = WHO_TEXT[kind] || String(event?.actor_name || '').trim() || (kind === 'pin' ? 'บัญชี (PIN)' : 'ไม่ทราบ');
  const make = ACTION_TEXT[event?.action];
  const what = make ? make(event?.changes) : `ทำรายการ${event?.action ? ` (${short(event.action, 30)})` : ''}`;
  // Claude แก้บิลจริง (16 ธ.ค. 2569): เหตุผลที่ Claude ส่งมา ขึ้นให้ทุกคนที่ดูประวัติเห็น · ไม่มีเหตุผล = ไม่มีช่อง reason (คำตอบเหมือนเดิม)
  const said = event?.changes && typeof event.changes === 'object' && typeof event.changes.agent_reason === 'string' ? event.changes.agent_reason.replace(/\s+/g, ' ').trim() : '';
  return { when: sentLabel(event?.created_at, today) || '—', full: sentFull(event?.created_at), who, what, ...(said ? { reason: `เหตุผล: ${short(said, 200)}` } : {}) };
}

// เหตุผลที่ Claude แก้บิลจริง: อยู่ใน payables-agent-logic.js (ไฟล์เล็ก ใช้ร่วมกับ api/payables.js ไม่ดึงตรรกะหน้าคอมเข้าหน้ามือถือ)
export { baht };

// ป้ายที่ลงของในตาราง/แผง: "คันคลอง · ผลิต" · แบ่ง = "หลายที่ (2)" · ไม่ระบุ = ''
export const deskDrop = row => dropLabel(row);

// ---- แผงบิลด้านขวาจัดใหม่ (เจ้าของ 17 ธ.ค. 2569 "จัด ux หน้านี้ใหม่หน่อย") ----
// หัวแผงบอกยอดและวันที่ "ที่บันทึกไว้" (ค่าใน bill ไม่ใช่ที่กำลังพิมพ์) · ยังไม่มียอด = ''
export const panelAmount = bill => (bill?.total === null || bill?.total === undefined || bill?.total === '' || !Number.isFinite(Number(bill.total)) ? '' : baht(bill.total));
export const panelDate = bill => (validDay(bill?.doc_date) ? `บิลวันที่ ${thaiDay(bill.doc_date)}` : '');
// บรรทัดรองของหัวแผง: "บิล #97 · ถ่ายในแอป · บัญชี (PIN)" (สถานะ/การจ่ายเป็นป้ายแยก)
export const panelMeta = bill => [`บิล #${bill?.id}`, bill?.source === 'line' ? 'ส่งทาง LINE' : 'ถ่ายในแอป', bill?.created_by_name || ''].filter(Boolean).join(' · ');
// ร้าน: เลือกร้านอื่นในฟอร์มแล้วแต่ยังไม่บันทึก → บอกร้านเดิม และคืนร้านเดิมได้
export const shopChanged = (form, bill) => Boolean(bill) && (form?.supplier_key || '') !== (bill.supplier_key || '');
export const shopWasText = bill => `เดิม: ${bill?.supplier_key === PENDING_SHOP_KEY ? 'ยังไม่รู้ร้าน' : bill?.supplier_name || '—'} · มีผลตอนบันทึก`;
export const restoreShop = (form, bill) => ({ ...form, supplier_key: bill?.supplier_key || '', supplier_name: bill?.supplier_name || '' });
// รอบวางบิลเป็นของ "ร้านที่บันทึกไว้": แสดงเฉพาะร้านจริง และเมื่อฟอร์มยังเป็นร้านเดิม (เลือกร้านใหม่อยู่ = ซ่อน ไม่ให้เข้าใจว่าเป็นรอบของร้านใหม่)
export const showCycle = (form, bill) => isShopKey(bill?.supplier_key) && !shopChanged(form, bill);
export const cycleText = cycle => (cycle === 'month' ? `วางบิล${CYCLE_LABEL.month} (${CYCLE_HINT.month})` : `วางบิล${CYCLE_LABEL.half} (${CYCLE_HINT.half})`);
// ที่ลงของบนบรรทัดหัวข้อ: text = ที่เลือกอยู่ ("สันกำแพง · ผลิต" / "สันกำแพง") · rest = ส่วนที่ยังขาด ("ยังไม่เลือกส่วน" / "ยังไม่ระบุ") · ครบแล้ว rest = ''
export function dropNow(form) {
  const place = placeLabel(form?.drop_place), section = place ? sectionLabel(form?.drop_section) : '';
  return { text: [place, section].filter(Boolean).join(' · '), rest: !place ? 'ยังไม่ระบุ' : section ? '' : 'ยังไม่เลือกส่วน' };
}
