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
// ถ่ายหลายบิล: ปุ่มวันของแต่ละใบ = วันนี้ → ย้อน 6 วัน; วันที่ใช้อยู่ (เช่นเลือกจากปฏิทิน) อยู่หน้าสุดถ้าไม่อยู่ในชุด
export function batchDayChips(today, current) {
  const days = Array.from({ length: 7 }, (_, index) => addDays(today, -index));
  if (current && !days.includes(current)) days.unshift(current);
  return days.map(date => dayChip(date, today));
}
// สถานะบิลแต่ละใบในชุดถ่ายหลายบิล
export const batchState = item => ({ sending: 'กำลังส่ง', queued: 'รอ iMac อ่าน', reading: 'กำลังอ่าน', waiting: 'รอคิวอ่าน', saved: 'บันทึกแล้ว',
  check: 'ต้องตรวจ', failed: 'ส่งไม่สำเร็จ', deleted: 'ลบแล้ว' })[item.state] || '';
export const batchBusy = items => items.some(item => ['sending', 'queued', 'reading', 'waiting'].includes(item.state));
export const rateLimited = error => error?.response?.status === 429;
// ปุ่มวันที่ในหน้าตรวจบิล: วันที่ AI อ่านจากบิล + วันนี้ + เมื่อวาน + 2 วันก่อน (ไม่ซ้ำ)
export function billDateChoices(readDate, today) {
  const choices = [];
  if (pickable(readDate, today)) choices.push({ date: readDate, label: `ตามบิล ${thaiDay(readDate)}` });
  for (const back of [0, 1, 2]) {
    const date = addDays(today, -back);
    if (!choices.some(choice => choice.date === date)) choices.push({ date, label: back === 0 ? 'วันนี้' : back === 1 ? 'เมื่อวาน' : '2 วันก่อน' });
  }
  return choices;
}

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
export const formOf = bill => ({ doc_ref: bill?.doc_ref || '', doc_date: bill?.doc_date || '', total: bill?.total === null || bill?.total === undefined ? '' : Number(bill.total).toFixed(2) });
export const canSave = form => validDay(form.doc_date) && Number.isFinite(parseMoney(form.total));
export const formBody = (form, status) => ({ doc_ref: form.doc_ref.trim(), doc_date: form.doc_date, total: parseMoney(form.total) ?? '', status });
