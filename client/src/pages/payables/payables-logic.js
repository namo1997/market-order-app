// วางบิลเจ้าหนี้ (เจ้าของ 11 ธ.ค. 2569 "ทำคล้ายๆ /receiving แต่สามารถเลือกวันที่ย้อนหลังง่ายๆ")
// กติกาหน้าจอล้วน (ไม่มี React) เพื่อเทสต์ได้: วันที่กรุงเทพ ปุ่มลัดวันย้อนหลัง ข้อความเงิน/สถานะ

const DAY = 86400000;
export const BACK_DAYS = 14; // แถบวันที่บนหน้าแรก: วันนี้ย้อนไป 14 วัน (เก่ากว่านี้ใช้ "เลือกวัน")
export const MAX_BACK_DAYS = 400; // ตรงกับ server

export const bangkokToday = (now = new Date()) => new Date(now.getTime() + 7 * 3600 * 1000).toISOString().slice(0, 10);
export const addDays = (iso, days) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
export const daysBefore = (iso, today) => Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${iso}T00:00:00Z`)) / DAY);
export const periodOf = iso => iso.slice(0, 7);
export const validDay = value => typeof value === 'string' && /^20\d{2}-\d{2}-\d{2}$/.test(value)
  && new Date(Date.parse(`${value}T00:00:00Z`)).toISOString().slice(0, 10) === value;
export const pickable = (iso, today) => validDay(iso) && daysBefore(iso, today) >= 0 && daysBefore(iso, today) <= MAX_BACK_DAYS;

const WEEKDAY = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];
const MONTH = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const parts = iso => { const [y, m, d] = iso.split('-').map(Number); return { y, m, d, weekday: new Date(Date.UTC(y, m - 1, d)).getUTCDay() }; };

// "11 ธ.ค. 2569"
export const thaiDay = iso => { if (!validDay(iso)) return 'ไม่ระบุวันที่'; const { y, m, d } = parts(iso); return `${d} ${MONTH[m - 1]} ${y + 543}`; };
// "ธ.ค. 2569"
export const thaiMonth = period => { const [y, m] = period.split('-').map(Number); return `${MONTH[m - 1]} ${y + 543}`; };
// ป้ายสั้นบนปุ่มวัน: วันนี้ / เมื่อวาน / ศ. 5
export const dayLabel = (iso, today) => {
  const back = daysBefore(iso, today);
  if (back === 0) return 'วันนี้';
  if (back === 1) return 'เมื่อวาน';
  const { d, weekday } = parts(iso);
  return `${WEEKDAY[weekday]} ${d}`;
};
// ป้ายใต้วันที่ในตัวเลื่อนวัน (15 ธ.ค. 69 "เลือกวันที่ให้ง่ายกว่านี้"): "จันทร์ · วันนี้" / "อาทิตย์ · เมื่อวาน" / "เสาร์ · 2 วันก่อน"
const WEEKDAY_FULL = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'];
export const dayTag = (iso, today) => {
  if (!validDay(iso)) return 'แตะเพื่อเลือกวัน';
  const back = daysBefore(iso, today);
  const ago = back === 0 ? 'วันนี้' : back === 1 ? 'เมื่อวาน' : back > 1 ? `${back} วันก่อน` : '';
  return [WEEKDAY_FULL[parts(iso).weekday], ago].filter(Boolean).join(' · ');
};
// เลื่อนวันทีละวันด้วยลูกศร: ไม่เกินวันนี้ และย้อนได้ไม่เกินที่ server รับ; ยังไม่มีวัน = เริ่มจากวันนี้
export const stepDay = (iso, step, today) => {
  if (!validDay(iso)) return today;
  const next = addDays(iso, step);
  return pickable(next, today) ? next : iso;
};
// เดือนกำกับใต้ปุ่มวันที่อยู่คนละเดือนกับวันนี้ (ปีไทยเมื่อข้ามปี) เช่น "พ.ย." / "ธ.ค. 2568"
const otherMonth = (date, today) => {
  if (periodOf(date) === periodOf(today)) return null;
  const { y, m } = parts(date);
  return date.slice(0, 4) === today.slice(0, 4) ? MONTH[m - 1] : `${MONTH[m - 1]} ${y + 543}`;
};
const dayChip = (date, today) => ({ date, label: dayLabel(date, today), month: otherMonth(date, today) });
// ปุ่มลัดวันบนหน้าแรก: วันนี้ → ย้อน 14 วัน; วันที่เลือกจากปฏิทินที่เก่ากว่านั้นต่อท้ายให้เห็นว่ากำลังดูวันไหน
export function dayStrip(today, selected) {
  const days = Array.from({ length: BACK_DAYS }, (_, index) => addDays(today, -index));
  if (selected && !days.includes(selected)) days.push(selected);
  return days.map(date => dayChip(date, today));
}
// สถานะบิลแต่ละใบในชุดถ่ายหลายบิล
export const batchState = item => ({ sending: 'กำลังส่ง', queued: 'รอ iMac อ่าน', reading: 'กำลังอ่าน', waiting: 'รอคิวอ่าน', saved: 'บันทึกแล้ว',
  check: 'ต้องตรวจ', failed: 'ส่งไม่สำเร็จ', deleted: 'ลบแล้ว' })[item.state] || '';
export const batchBusy = items => items.some(item => ['sending', 'queued', 'reading', 'waiting'].includes(item.state));
// ยอดรวมในหน้าถ่ายหลายบิล (เจ้าของ 15 ธ.ค. 69): รวมทุกใบที่มียอดแล้ว ไม่นับใบที่ลบ/ส่งไม่สำเร็จ · missing = ใบที่ยังไม่มียอด (ยังไม่รวม)
export function batchTotal(items = []) {
  let total = 0, counted = 0, missing = 0;
  for (const item of items) {
    if (['deleted', 'failed'].includes(item.state)) continue;
    const value = item.bill?.total;
    if (value === null || value === undefined || value === '' || !Number.isFinite(Number(value))) { missing += 1; continue; }
    total += Number(value); counted += 1;
  }
  return { total: counted ? Math.round(total * 100) / 100 : null, counted, missing };
}
export const rateLimited = error => error?.response?.status === 429;
// หน้ารวม (เจ้าของ 11 ธ.ค. 69 แบ่งรอบ 1–15 / 16–สิ้นเดือน): รอบของวันที่ + วันจ่าย (1–15 จ่ายวันที่ 20, 16–สิ้นเดือน จ่ายวันที่ 5 เดือนถัดไป)
const lastDay = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const iso = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
export function roundOf(date) {
  const { y, m, d } = parts(date);
  const first = d <= 15;
  const from = iso(y, m, first ? 1 : 16);
  const to = iso(y, m, first ? 15 : lastDay(y, m));
  const pay = first ? iso(y, m, 20) : (m === 12 ? iso(y + 1, 1, 5) : iso(y, m + 1, 5));
  return { from, to, pay, label: `รอบ ${first ? 1 : 16}–${first ? 15 : lastDay(y, m)} ${MONTH[m - 1]} ${y + 543}` };
}
export const shiftRound = (round, step) => roundOf(step < 0 ? addDays(round.from, -1) : addDays(round.to, 1));
// หน้ารอบจ่าย: นับวันถึงกำหนดจ่าย — รอบที่เลยกำหนดแล้วไม่บอก (ระบบไม่รู้ว่าจ่ายไปแล้วหรือยัง)
export function payDue(pay, today) {
  const days = Math.round((Date.parse(`${pay}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / DAY);
  return days === 0 ? 'จ่ายวันนี้' : days > 0 ? `อีก ${days} วัน` : '';
}
// สัดส่วนยอดร้านในรอบ (แถบยาวตามยอด) 0–100
export const sharePercent = (part, whole) => (Number(whole) > 0 ? Math.max(0, Math.min(100, Math.round((Number(part) / Number(whole)) * 1000) / 10)) : 0);
// บิลของรอบแยกตามร้าน (เรียงยอดมากก่อน): บิลที่บันทึกแล้วนับยอด ร่างนับแยก
export function groupByShop(items = []) {
  const shops = new Map();
  for (const bill of items) {
    if (bill.status === 'void') continue;
    const shop = shops.get(bill.supplier_key) || { supplier_key: bill.supplier_key, supplier_name: bill.supplier_name, total: 0, saved: [], drafts: [] };
    if (bill.status === 'saved') { shop.saved.push(bill); shop.total = Math.round((shop.total + (Number(bill.total) || 0)) * 100) / 100; } else shop.drafts.push(bill);
    shops.set(bill.supplier_key, shop);
  }
  const byDate = (a, b) => (a.doc_date || '').localeCompare(b.doc_date || '') || a.id - b.id;
  return [...shops.values()].map(shop => ({ ...shop, saved: shop.saved.sort(byDate), drafts: shop.drafts.sort(byDate) }))
    .sort((a, b) => b.total - a.total || a.supplier_name.localeCompare(b.supplier_name, 'th'));
}

// หน้าแรก "ล่าสุด" เป็นการ์ดละร้าน (เจ้าของ 15 ธ.ค. 69): รวมบิลร้านเดียวกัน เรียงตามบิลล่าสุดของร้าน (ลำดับเดิมของรายการ)
// total = ยอดของใบที่มียอดแล้ว · missing = ใบที่ยังไม่มียอด · reading = AI ยังอ่าน · check = ยังไม่บันทึก (ต้องตรวจ)
export function groupRecent(rows = []) {
  const shops = new Map();
  for (const row of rows) {
    if (row.status === 'void') continue;
    const shop = shops.get(row.supplier_key) || { supplier_key: row.supplier_key, supplier_name: row.supplier_name, bills: [], total: 0, counted: 0, missing: 0, reading: 0, check: 0, from: null, to: null };
    shop.bills.push(row);
    const value = row.total;
    if (value === null || value === undefined || value === '' || !Number.isFinite(Number(value))) shop.missing += 1;
    else { shop.total = Math.round((shop.total + Number(value)) * 100) / 100; shop.counted += 1; }
    if (['queued', 'reading', 'pending'].includes(row.ocr_status) && row.status !== 'saved') shop.reading += 1;
    else if (row.status !== 'saved') shop.check += 1;
    if (validDay(row.doc_date)) {
      if (!shop.from || row.doc_date < shop.from) shop.from = row.doc_date;
      if (!shop.to || row.doc_date > shop.to) shop.to = row.doc_date;
    }
    shops.set(row.supplier_key, shop);
  }
  return [...shops.values()].map(shop => ({ ...shop, total: shop.counted ? shop.total : null }));
}
// ช่วงวันที่สั้นๆ บนการ์ดร้าน: "4–8 พ.ย. 2569" (เดือนเดียวกัน) หรือ "30 ต.ค. 2569 – 2 พ.ย. 2569"
export const dayRange = (from, to) => {
  if (!validDay(from) || !validDay(to)) return thaiDay(from || to);
  if (from === to) return thaiDay(from);
  return from.slice(0, 7) === to.slice(0, 7) ? `${Number(from.slice(8))}–${thaiDay(to)}` : `${thaiDay(from)} – ${thaiDay(to)}`;
};

export const baht = value => value === null || value === undefined || value === '' ? '—'
  : Number(value).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
// AI บน iMac (เจ้าของ 11 ธ.ค. 69): บิลรอคิว (queued) หรือกำลังอ่าน (reading) — หน้าเว็บรอผลแล้วเติมให้
export const inQueue = bill => ['queued', 'reading'].includes(bill?.ocr_status);
export const billState = row => row.status === 'saved' ? 'บันทึกแล้ว' : row.ocr_status === 'queued' ? 'รอ iMac อ่าน' : ['pending', 'reading'].includes(row.ocr_status) ? 'กำลังอ่าน'
  : row.ocr_status === 'failed' ? 'อ่านไม่ได้' : row.ocr_status === 'none' ? 'รออ่าน' : 'ยังไม่บันทึก';
// ข้อความจาก server ก่อน; error ของ axios ที่ไม่มีข้อความ (อังกฤษ) แปลงเป็นไทย; error อื่น (เช่น ย่อรูป) ใช้ข้อความของมัน
export const message = error => {
  if (error?.response?.data?.message) return error.response.data.message;
  if (error?.response) return 'ทำรายการไม่สำเร็จ ลองอีกครั้ง';
  if (error?.isAxiosError) return 'เชื่อมต่อไม่ได้ ลองอีกครั้ง';
  return error?.message || 'ทำรายการไม่สำเร็จ ลองอีกครั้ง';
};
// 401/403 จาก API = ต้องใส่ PIN (ใหม่)
export const needsPin = error => [401, 403].includes(error?.response?.status);
// ฟอร์มตรวจ → body ที่ส่ง server; ยอดรับ "1,234.50"
export const parseMoney = value => {
  const clean = String(value ?? '').replace(/[,\s฿]/g, '').replace(/บาท$/u, '');
  if (clean === '') return null;
  const number = Number(clean);
  return Number.isFinite(number) && number >= 0 ? Math.round(number * 100) / 100 : NaN;
};
// บิลที่ส่งทาง LINE OA (14 ธ.ค. 69) ยังไม่รู้ร้านจนกว่า AI จับคู่ได้หรือคนเลือก — บันทึกไม่ได้จนกว่าจะมีร้าน (ตรงกับ server)
export const PENDING_SHOP_KEY = 'none';
const SHOP_KEY = /^(sm|pg):[1-9]\d{0,9}$/;
export const formOf = bill => ({ doc_ref: bill?.doc_ref || '', doc_date: bill?.doc_date || '', total: bill?.total === null || bill?.total === undefined ? '' : Number(bill.total).toFixed(2),
  supplier_key: bill?.supplier_key || '', supplier_name: bill?.supplier_name || '', note: bill?.note || '' });
// ปุ่มลัดหมายเหตุ (เจ้าของ 15 ธ.ค. 69 "บางทีบิลไม่ตรง สร้างปุ่มลัดหมายเหตุด้วย"): แตะ = ใส่คำนั้นในหมายเหตุ แตะซ้ำ = เอาออก · พิมพ์เพิ่มเองได้
export const NOTE_SHORTCUTS = ['ยอดไม่ตรงบิล', 'ของไม่ครบ', 'ราคาไม่ตรง', 'คืนของ / ของเสีย', 'รอใบลดหนี้', 'ไม่มีบิลตัวจริง'];
export const NOTE_MAX = 500;
const noteParts = note => String(note || '').split(' · ').map(part => part.trim()).filter(Boolean);
export const hasNote = (note, phrase) => noteParts(note).includes(phrase);
export const toggleNote = (note, phrase) => {
  const parts = noteParts(note);
  const next = parts.includes(phrase) ? parts.filter(part => part !== phrase) : [...parts, phrase];
  return next.join(' · ').slice(0, NOTE_MAX);
};
export const canSave = form => validDay(form.doc_date) && Number.isFinite(parseMoney(form.total)) && form.supplier_key !== PENDING_SHOP_KEY;
export const formBody = (form, status) => ({ doc_ref: form.doc_ref.trim(), doc_date: form.doc_date, total: parseMoney(form.total) ?? '', status, note: String(form.note || '').trim().slice(0, NOTE_MAX),
  ...(SHOP_KEY.test(form.supplier_key || '') ? { supplier_key: form.supplier_key } : {}) });
