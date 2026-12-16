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
  return { from, to, pay, key: `${y}-${String(m).padStart(2, '0')}-${first ? 1 : 2}`, label: `รอบ ${first ? 1 : 16}–${first ? 15 : lastDay(y, m)} ${MONTH[m - 1]} ${y + 543}` };
}
// ---- รอบวางบิลของร้าน (นักบัญชีขอ 16 ธ.ค. 2569): 'half' เดือนละ 2 รอบ (ค่าเริ่มต้น) · 'month' เดือนละครั้ง นับทั้งเดือนในรอบ 16–สิ้นเดือน
// ยอดของรอบคิดที่ server (GET /round) ที่เดียว หน้ามือถือ หน้าคอม และใบพิมพ์ใช้คำตอบเดียวกัน · ตรงนี้มีแค่ป้าย/ข้อความ
export const CYCLE_LABEL = Object.freeze({ half: 'เดือนละ 2 รอบ', month: 'เดือนละครั้ง' });
export const CYCLE_HINT = Object.freeze({ half: '1–15 และ 16–สิ้นเดือน', month: '1–สิ้นเดือน นับในรอบ 16–สิ้นเดือน' });
export const otherCycle = cycle => (cycle === 'month' ? 'half' : 'month');
// รอบ 16–สิ้นเดือนของเดือนเดียวกับรอบนี้ (ร้านเดือนละครั้งนับที่รอบนี้)
export const monthEndRound = round => roundOf(round.to.slice(0, 8) + '28');
// ป้ายบนร้านเดือนละครั้งในรอบ 16–สิ้นเดือน: "วางบิลเดือนละครั้ง · 1–30 พ.ย."
export const monthCycleTag = round => { const { m } = parts(round.from); const end = monthEndRound(round).to; return `วางบิลเดือนละครั้ง · 1–${Number(end.slice(8))} ${MONTH[m - 1]}`; };
// หัวกล่องร้านเดือนละครั้งในรอบ 1–15: ยังไม่รวมในรอบนี้ จะรวมในรอบไหน จ่ายเมื่อไร
export const deferredNote = round => { const next = monthEndRound(round); return `ยังไม่รวมในรอบนี้ จะรวมใน${next.label} (จ่าย ${thaiDay(next.pay)})`; };

// ---- ที่ลงของ (เจ้าของ 16 ธ.ค. 2569 "แบ่งเป็นแยกที่ลงของ 2 ที่ คันคลอง สันกำแพง พอเสร็จแล้วเป็น เลือกอีก 3 ที่ ผลิต หน้าร้าน ส่วนกลาง")
// ตรงกับ server (payables-logic DROP_PLACES/DROP_SECTIONS) · ไม่ใช่สาขา/แผนกของระบบสั่งของ · ไม่ระบุ = ไม่กันบันทึก ไม่ใช่คำเตือน
export const DROP_PLACES = Object.freeze([{ value: 'kk', label: 'คันคลอง' }, { value: 'sk', label: 'สันกำแพง' }]);
export const DROP_SECTIONS = Object.freeze([{ value: 'production', label: 'ผลิต' }, { value: 'front', label: 'หน้าร้าน' }, { value: 'central', label: 'ส่วนกลาง' }]);
export const DROP_NONE = 'none';
export const NO_DROP_TEXT = 'ยังไม่ระบุที่ลงของ';
const label = (list, value) => list.find(item => item.value === value)?.label || '';
export const placeLabel = value => label(DROP_PLACES, value);
export const sectionLabel = value => label(DROP_SECTIONS, value);
export const validDrop = drop => Boolean(drop) && Boolean(placeLabel(drop.place)) && Boolean(sectionLabel(drop.section));
// "คันคลอง · ผลิต" · ไม่ระบุ = ''
export const dropText = row => (placeLabel(row?.drop_place) && sectionLabel(row?.drop_section) ? `${placeLabel(row.drop_place)} · ${sectionLabel(row.drop_section)}` : '');
export const dropBody = drop => (validDrop(drop) ? { drop_place: drop.place, drop_section: drop.section } : {});
export const dropOfRow = row => (row?.drop_place && row?.drop_section ? { place: row.drop_place, section: row.drop_section } : null);
// ค่าที่จำไว้ในเครื่องนี้ (localStorage): ร้านนี้ใช้อะไรล่าสุด ไม่มี = ที่ใช้ล่าสุดของเครื่อง ไม่มีอีก = ไม่เลือกไว้ (ต้องแตะเอง)
// เก็บแค่รหัสร้านกับรหัสที่ลงของ ไม่มีข้อมูลบิล · เก็บไม่เกิน 300 ร้าน (ร้านเก่าสุดหลุดก่อน)
export const DROP_MEMORY_KEY = 'payables_drop_choice_v1';
export const DROP_MEMORY_SHOPS = 300;
export function readDropMemory(text) {
  let saved = {};
  try { const parsed = text ? JSON.parse(text) : {}; saved = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}; } catch { saved = {}; }
  const clean = drop => (validDrop(drop) ? { place: drop.place, section: drop.section } : null);
  const shops = Object.entries(saved.shops && typeof saved.shops === 'object' ? saved.shops : {})
    .filter(([key, drop]) => SHOP_KEY.test(key) && clean(drop)).slice(-DROP_MEMORY_SHOPS).map(([key, drop]) => [key, clean(drop)]);
  return { last: clean(saved.last), shops: Object.fromEntries(shops) };
}
export const rememberedDrop = (memory, shopKey) => memory?.shops?.[shopKey] || memory?.last || null;
export function rememberDrop(memory, shopKey, drop) {
  if (!validDrop(drop)) return memory;
  const shops = { ...(memory?.shops || {}) };
  if (SHOP_KEY.test(shopKey || '')) { delete shops[shopKey]; shops[shopKey] = { place: drop.place, section: drop.section }; } // ใช้ล่าสุดไว้ท้าย
  const keys = Object.keys(shops);
  for (const key of keys.slice(0, Math.max(0, keys.length - DROP_MEMORY_SHOPS))) delete shops[key];
  return { last: { place: drop.place, section: drop.section }, shops };
}

// ---- แบ่งหลายที่ (เจ้าของ 16 ธ.ค. 2569 "ใน 1 บิลสินค้าเก็บหลายที่" → "แบบที่ 1 แบ่งยอดในบิลเดียว")
// แถว { place, section, amount } 2–6 แถว (ตรงกับ server splitFromValue) · ยอดทุกแถวต้องรวมเท่ายอดบิลก่อนบันทึก (เทียบเป็นสตางค์)
// ในฟอร์ม amount เป็นข้อความที่พิมพ์ ("3,000.00") · ส่ง server เป็นตัวเลขหรือ null
export const SPLIT_MIN = 2;
export const SPLIT_MAX = 6;
export const MULTI_DROP_TEXT = 'หลายที่';
export const DROP_PAIRS = Object.freeze(DROP_PLACES.flatMap(place => DROP_SECTIONS.map(section => ({ place: place.value, section: section.value, label: `${place.label}–${section.label}` }))));
export const pairKey = row => `${row?.place}:${row?.section}`;
export const pairLabel = row => DROP_PAIRS.find(pair => pair.place === row?.place && pair.section === row?.section)?.label || '';
const satang = value => Math.round(Number(value) * 100);
const fromSatang = value => value / 100;
const amountText = value => (value === null || value === undefined || value === '' ? '' : Number(value).toFixed(2));
// แถวจากบิล (server) → null = ไม่แบ่ง
export const splitOfRow = row => (Array.isArray(row?.drop_split) && row.drop_split.length ? row.drop_split.filter(item => pairLabel(item)) : null);
export const isSplit = row => Boolean(splitOfRow(row));
// ป้ายบนการ์ด/รายการ: "หลายที่ (2)"
export const splitTag = row => (isSplit(row) ? `${MULTI_DROP_TEXT} (${splitOfRow(row).length})` : '');
// "คันคลอง–ผลิต 3,000.00 / สันกำแพง–หน้าร้าน 1,500.00" (ยังไม่ใส่ยอด = "ยังไม่ใส่ยอด")
export const splitText = split => (Array.isArray(split) ? split.map(item => `${pairLabel(item)} ${item.amount === null || item.amount === undefined || item.amount === '' ? 'ยังไม่ใส่ยอด' : baht(item.amount)}`).join(' / ') : '');
// ที่ลงของของบิลแบบสั้น: ที่เดียว "คันคลอง · ผลิต" · แบ่ง "หลายที่ (2)" · ไม่ระบุ ''
export const dropLabel = row => splitTag(row) || dropText(row);
// ที่ลงของแบบเต็ม (รายละเอียด/ใบพิมพ์): แบ่ง = ทุกแถวพร้อมยอด
export const dropDetail = row => (isSplit(row) ? `${splitTag(row)}: ${splitText(splitOfRow(row))}` : dropText(row));
// ส่วนของบิลภายใต้ตัวกรองที่ลงของ: server ส่ง drop_amount มากับรายการที่กรองแล้ว · ไม่มี = ยอดบิล
export const amountOf = row => (row && 'drop_amount' in row ? row.drop_amount : row?.total);
// "ส่วนของที่นี้ 3,000.00 จากบิล 4,500.00" เฉพาะบิลแบ่งหลายที่ที่มีส่วน (ที่เดียว = '')
// บิลยังไม่มียอด/ส่วนยังไม่ใส่ยอด = "ส่วนของที่นี้ ยังไม่ใส่ยอด" (ไม่ขึ้น "จากบิล" ที่ว่าง)
export const portionText = row => {
  if (!(isSplit(row) && row && 'drop_amount' in row)) return '';
  const part = row.drop_amount == null ? 'ยังไม่ใส่ยอด' : baht(row.drop_amount);
  return row.total == null || row.total === '' ? `ส่วนของที่นี้ ${part}` : `ส่วนของที่นี้ ${part} จากบิล ${baht(row.total)}`;
};
export const hasPortions = rows => (rows || []).some(row => isSplit(row) && 'drop_amount' in row);
export const PORTION_NOTE = 'ยอดเป็นส่วนของที่นี้ (บิลแบ่งหลายที่นับเฉพาะส่วนของที่นี้)';
export const SPLIT_COUNT_NOTE = 'บิลแบ่งหลายที่นับจำนวนบิลในทุกที่ที่แบ่ง (จำนวนบิลแต่ละที่จึงรวมกันได้มากกว่าจำนวนบิลทั้งหมด) ยอดเงินรวมกันได้ตรง';
// ตรงตัวกรองไหม (ที่และส่วนต้องตรงในแถวเดียวกัน) และส่วนของที่ที่กรอง — กติกาเดียวกับ server (dropMatches/dropPortion)
// place/section: 'all' | DROP_NONE | ค่า · ใช้กับตัวกรองในเครื่องของหน้าคอม
const pickOn = value => value && value !== 'all';
export function splitMatches(row, place = 'all', section = 'all') {
  const split = splitOfRow(row);
  if (!split) return null; // ไม่ใช่บิลแบ่ง: ให้ผู้เรียกใช้กติกาที่เดียวเดิม
  if (!pickOn(place) && !pickOn(section)) return true;
  if (place === DROP_NONE || section === DROP_NONE) return false;
  return split.some(item => (!pickOn(place) || item.place === place) && (!pickOn(section) || item.section === section));
}
export function splitPortion(row, place = 'all', section = 'all') {
  const split = splitOfRow(row);
  const total = row?.total === null || row?.total === undefined || row?.total === '' ? null : Number(row.total);
  if (!split || (!pickOn(place) && !pickOn(section))) return total;
  const hits = split.filter(item => (!pickOn(place) || item.place === place) && (!pickOn(section) || item.section === section));
  if (!hits.length || hits.some(item => item.amount === null || item.amount === undefined || item.amount === '')) return null;
  return fromSatang(hits.reduce((sum, item) => sum + satang(item.amount), 0));
}
// บิล (จาก server) ที่แบ่งหลายที่แล้วยอดครบและรวมเท่ายอดบิล (บันทึกได้) · ไม่แบ่ง = true
export function splitAddsUp(row) {
  const split = splitOfRow(row);
  if (!split) return true;
  if (row?.total === null || row?.total === undefined || row?.total === '' || split.some(item => item.amount === null || item.amount === undefined || item.amount === '')) return false;
  return split.reduce((sum, item) => sum + satang(item.amount), 0) === satang(row.total);
}
// ---- ตัวแก้แบ่งหลายที่ (ฟอร์มมือถือและแผงขวาหน้าคอมใช้ชุดเดียวกัน) · form.drop_split = [{ place, section, amount: 'ข้อความ' }] | null
export const splitFormRows = split => (Array.isArray(split) ? split.map(item => ({ place: item.place, section: item.section, amount: amountText(item.amount) })) : null);
const freePair = rows => DROP_PAIRS.find(pair => !rows.some(row => pairKey(row) === pairKey(pair)));
// เริ่มแบ่ง: ที่เดียวเดิม (ถ้ามี) เป็นแถวแรก + คู่ถัดไปที่ยังไม่ใช้ · ยอดยังว่าง
export function startSplit(form) {
  const first = form?.drop_place && form?.drop_section ? { place: form.drop_place, section: form.drop_section } : DROP_PAIRS[0];
  const rows = [{ place: first.place, section: first.section, amount: '' }];
  const next = freePair(rows);
  rows.push({ place: next.place, section: next.section, amount: '' });
  return { ...form, drop_place: '', drop_section: '', drop_split: rows };
}
// กลับเป็นที่เดียว: ใช้คู่ของแถวแรก
export function toSingle(form, index = 0) {
  const row = form?.drop_split?.[index] || form?.drop_split?.[0];
  return { ...form, drop_split: null, drop_place: row?.place || '', drop_section: row?.section || '' };
}
export function addSplitRow(form) {
  const rows = form?.drop_split || [];
  const next = freePair(rows);
  if (!next || rows.length >= SPLIT_MAX) return form;
  return { ...form, drop_split: [...rows, { place: next.place, section: next.section, amount: '' }] };
}
// ลบแถว: เหลือแถวเดียว = กลับเป็นที่เดียว (คู่ของแถวที่เหลือ)
export function removeSplitRow(form, index) {
  const rows = (form?.drop_split || []).filter((_, at) => at !== index);
  return rows.length < SPLIT_MIN ? { ...form, drop_split: null, drop_place: rows[0]?.place || '', drop_section: rows[0]?.section || '' } : { ...form, drop_split: rows };
}
export function setSplitRow(form, index, patch) {
  const rows = (form?.drop_split || []).map((row, at) => (at === index ? { ...row, ...patch } : row));
  return { ...form, drop_split: rows };
}
// คู่ที่แถวนี้เลือกได้ (ไม่ซ้ำกับแถวอื่น)
export const pairsFor = (rows, index) => DROP_PAIRS.filter(pair => !(rows || []).some((row, at) => at !== index && pairKey(row) === pairKey(pair)));
// "เติมยอดที่เหลือ": แถวนี้ = ยอดบิล − แถวอื่น (เทียบเป็นสตางค์) · ยอดบิล/แถวอื่นยังไม่ถูก หรือเหลือไม่ถึง 0.01 = ไม่เปลี่ยน
export function fillRemainder(form, index) {
  const total = parseMoney(form?.total);
  const rows = form?.drop_split || [];
  if (!Number.isFinite(total) || total === null || !rows[index]) return form;
  let others = 0;
  for (const [at, row] of rows.entries()) {
    if (at === index) continue;
    const value = parseMoney(row.amount);
    if (value === null) continue;
    if (!Number.isFinite(value)) return form;
    others += satang(value);
  }
  const left = satang(total) - others;
  return left > 0 ? setSplitRow(form, index, { amount: amountText(fromSatang(left)) }) : form;
}
// บรรทัดสด: "รวม 4,400.00 / ยอดบิล 4,500.00 · ขาด 100.00" | "· เกิน …" | "· ครบ"
// state: ok | short | over | missing (ยังว่างบางแถว) | bad (พิมพ์ผิดรูป) | nototal
export function splitStatus(form) {
  const rows = form?.drop_split || [];
  const total = parseMoney(form?.total);
  let sum = 0, empty = 0, bad = 0;
  for (const row of rows) {
    const value = parseMoney(row.amount);
    if (value === null) empty += 1; else if (!Number.isFinite(value) || value <= 0) bad += 1; else sum += satang(value);
  }
  const head = `รวม ${baht(fromSatang(sum))} / ยอดบิล ${Number.isFinite(total) && total !== null ? baht(total) : '—'}`;
  if (bad) return { state: 'bad', sum: fromSatang(sum), line: `${head} · ยอดบางแถวไม่ถูกต้อง (${MONEY_HINT} มากกว่า 0)` };
  if (!Number.isFinite(total) || total === null) return { state: 'nototal', sum: fromSatang(sum), line: `${head} · ใส่ยอดรวมของบิลก่อน` };
  const diff = satang(total) - sum;
  const gap = diff > 0 ? `ขาด ${baht(fromSatang(diff))}` : diff < 0 ? `เกิน ${baht(fromSatang(-diff))}` : 'ครบ';
  if (empty) return { state: 'missing', sum: fromSatang(sum), diff: fromSatang(diff), line: `${head} · ${gap} · ยังไม่ใส่ยอด ${empty} ที่` };
  return { state: diff === 0 ? 'ok' : diff > 0 ? 'short' : 'over', sum: fromSatang(sum), diff: fromSatang(diff), line: `${head} · ${gap}` };
}
// บันทึกได้ไหม (เฉพาะเรื่องแบ่งหลายที่): '' = ได้ · ข้อความ = เหตุผลที่บันทึกไม่ได้ (ขึ้นใต้ปุ่ม)
export function splitSaveReason(form) {
  if (!form?.drop_split) return '';
  const status = splitStatus(form);
  if (status.state === 'ok') return '';
  if (status.state === 'missing') return 'แบ่งหลายที่: ใส่ยอดให้ครบทุกที่ก่อนบันทึก';
  if (status.state === 'bad') return 'แบ่งหลายที่: ยอดบางแถวไม่ถูกต้อง';
  if (status.state === 'nototal') return 'ใส่ยอดรวมของบิลก่อน';
  return `แบ่งหลายที่รวม ${baht(status.sum)} ไม่เท่ายอดบิล ${baht(parseMoney(form.total))} (${status.state === 'short' ? 'ขาด' : 'เกิน'} ${baht(Math.abs(status.diff))})`;
}
// body ของแบ่งหลายที่: ยอดว่าง/ผิดรูป = null (ร่างเก็บได้ บันทึกถูกกันที่ splitSaveReason ก่อน)
export const splitBody = rows => rows.map(row => {
  const value = parseMoney(row.amount);
  return { place: row.place, section: row.section, amount: Number.isFinite(value) && value > 0 ? value : null };
});
// ---- ตัวช่วยจากรายการในบิล (AI อ่านรายการที่มียอดได้): เลือกแต่ละรายการว่าเป็นของแถวไหน → ยอดแถว = ผลรวมรายการที่เลือก
// เป็นแค่เครื่องคิดเลข server เก็บแค่แถว · ส่วนต่างจากรายการ (VAT/ส่วนลด) ให้ "เติมยอดที่เหลือ" ใส่ในแถวที่ต้องการ
export const helperLines = lines => (Array.isArray(lines) ? lines : []).filter(line => line && line.amount !== null && line.amount !== undefined && Number.isFinite(Number(line.amount)));
// assign = { [line_no]: pairKey } · แถวที่มีรายการเลือกอยู่ได้ยอดใหม่ · touched = แถวที่เพิ่งเปลี่ยน ถ้าไม่เหลือรายการ = ยอดว่าง · แถวอื่นไม่แตะ
export function applyLines(form, lines, assign, touched = []) {
  const sums = new Map();
  for (const line of helperLines(lines)) {
    const key = assign?.[line.line_no];
    if (!key) continue;
    sums.set(key, (sums.get(key) || 0) + satang(line.amount));
  }
  return { ...form, drop_split: (form?.drop_split || []).map(row => (sums.has(pairKey(row)) ? { ...row, amount: amountText(fromSatang(sums.get(pairKey(row)))) }
    : touched.includes(pairKey(row)) ? { ...row, amount: '' } : row)) };
}
// ยอดบิล − ผลรวมรายการทั้งหมด (VAT/ส่วนลด/ค่าส่ง) · ไม่มียอดบิล = null
export function linesRemainder(lines, total) {
  const value = parseMoney(total);
  if (!Number.isFinite(value) || value === null) return null;
  return fromSatang(satang(value) - helperLines(lines).reduce((sum, line) => sum + satang(line.amount), 0));
}
// ตัวเลือก "หลายที่" ในหน้าต่างก่อนถ่าย: ติ๊ก 2+ คู่ → สร้างบิลแบบแบ่ง (ยอดยังว่าง ใส่ทีหลังในฟอร์ม) · ไม่จำเป็นค่าเริ่มต้นของเครื่อง
export const togglePair = (picked, pair) => ((picked || []).includes(pairKey(pair)) ? picked.filter(key => key !== pairKey(pair)) : [...(picked || []), pairKey(pair)]);
export const pickedPairs = picked => DROP_PAIRS.filter(pair => (picked || []).includes(pairKey(pair)));
export const multiReady = picked => pickedPairs(picked).length >= SPLIT_MIN && pickedPairs(picked).length <= SPLIT_MAX;
// สิ่งที่เลือกในหน้าต่าง → body ตอนสร้างบิล: { split: [...] } = แบ่ง (ยอด null) · { place, section } = ที่เดียว · อย่างอื่น = ไม่ระบุ
export const choiceBody = choice => (Array.isArray(choice?.split) && choice.split.length >= SPLIT_MIN
  ? { drop_split: choice.split.map(pair => ({ place: pair.place, section: pair.section, amount: null })) } : dropBody(choice));

// แถบแยกยอดรอบตามที่ลงของ (by_place จาก server): "คันคลอง 1,000.00 · สันกำแพง 500.00 · ยังไม่ระบุ 20.00" (ที่ที่ไม่มีบิลไม่ขึ้น)
export function placeSplitLine(byPlace) {
  if (!byPlace) return '';
  return [...DROP_PLACES.map(item => [item.label, byPlace[item.value]]), ['ยังไม่ระบุ', byPlace[DROP_NONE]]]
    .filter(([, cell]) => cell && (cell.bill_count || cell.draft_count)).map(([name, cell]) => `${name} ${baht(cell.total)}`).join(' · ');
}
// ตารางพิมพ์ ที่ลงของ × ส่วน: แถวละที่ (รวมยังไม่ระบุ) คอลัมน์ ผลิต/หน้าร้าน/ส่วนกลาง/ยังไม่ระบุ/รวม — ยอดบันทึกแล้ว
export function placeTable(byPlace) {
  if (!byPlace) return [];
  return [...DROP_PLACES.map(item => ({ key: item.value, label: item.label })), { key: DROP_NONE, label: 'ยังไม่ระบุ' }].map(({ key, label: name }) => {
    const cell = byPlace[key] || { total: 0, sections: {} };
    return { key, label: name, cells: [...DROP_SECTIONS.map(item => item.value), DROP_NONE].map(section => cell.sections?.[section]?.total ?? null), total: cell.total };
  });
}
// จ่ายแล้วหรือยัง (กติกาเดียวกับหน้าคอม isPaid): มี paid_at เป็นวันที่ = จ่ายแล้ว
export const paidRow = row => Boolean(row) && row.status !== 'void' && validDay(row.paid_at);
// ---- หน้ารอบจ่าย (uxfix1 H01): ตัวเลขใหญ่ = ยังต้องจ่าย · มีบิลจ่ายแล้วบางใบ = บรรทัดรอง · จ่ายครบ = บอกว่าครบ · ยังไม่จ่ายเลย = ไม่มีบรรทัดเพิ่ม
// totals = { total, bill_count, paid_total, unpaid_total, paid_count } จาก server (summarize) — ไม่มี unpaid_total (server เก่า) = ถือว่ายังไม่จ่าย
export function roundPay(totals) {
  const total = Number(totals?.total) || 0, billCount = Number(totals?.bill_count) || 0;
  const paid = Number(totals?.paid_total) || 0, paidCount = Number(totals?.paid_count) || 0;
  const owed = totals?.unpaid_total === undefined || totals?.unpaid_total === null ? total : Number(totals.unpaid_total) || 0;
  const state = !billCount ? 'empty' : !paidCount ? 'none' : satang(owed) === 0 && paidCount >= billCount ? 'all' : 'some';
  const note = state === 'some' ? `บันทึกแล้ว ${baht(total)} · จ่ายแล้ว ${baht(paid)} (${paidCount} บิล)`
    : state === 'all' ? `จ่ายครบแล้วทั้ง ${billCount} บิล · บันทึกแล้ว ${baht(total)}` : '';
  return { total, owed, paid, paidCount, billCount, state, note };
}
// ต่อร้าน: จ่ายครบ / ค้างเท่าไร · ยังไม่จ่ายเลย = '' (ยอดร้านคือยอดค้างอยู่แล้ว ไม่ต้องเพิ่มคำ)
export const shopPayText = shop => (!shop?.paid_count ? '' : satang(shop.unpaid_total) === 0 ? 'จ่ายครบแล้ว' : `ค้าง ${baht(shop.unpaid_total)}`);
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
    const shop = shops.get(bill.supplier_key) || { supplier_key: bill.supplier_key, supplier_name: bill.supplier_name, total: 0, saved: [], drafts: [],
      paid_total: 0, unpaid_total: 0, paid_count: 0, unpaid_count: 0 };
    // ภายใต้ตัวกรองที่ลงของ: ยอดของบิลแบ่งหลายที่ = ส่วนของที่นี้ (drop_amount จาก server)
    // uxfix1 (H01): แยกจ่ายแล้ว/ยังต้องจ่าย กติกาเดียวกับ server summarize (คิดเป็นสตางค์ จ่ายแล้ว + ค้าง = ยอดร้าน)
    if (bill.status === 'saved') {
      shop.saved.push(bill);
      const value = satang(Number(amountOf(bill)) || 0), key = paidRow(bill) ? 'paid' : 'unpaid';
      shop.total = fromSatang(satang(shop.total) + value);
      shop[`${key}_total`] = fromSatang(satang(shop[`${key}_total`]) + value); shop[`${key}_count`] += 1;
    } else shop.drafts.push(bill);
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
// 401/403 จาก API = ต้องใส่ PIN (ใหม่) · ยกเว้นคำตอบ "Claude ทำทางนี้ไม่ได้" (AGENT_*: 403) = ข้อความผิดพลาดธรรมดา ไม่ออกจากระบบ (16 ธ.ค. 69)
export const needsPin = error => [401, 403].includes(error?.response?.status) && !String(error?.response?.data?.code || '').startsWith('AGENT_');
// ฟอร์มตรวจ → body ที่ส่ง server; ยอดรับ "1,234.50"
// uxfix1 (16 ธ.ค. 69 H04): รับเฉพาะตัวเลขล้วน หรือคั่นหลักพันถูกตำแหน่ง ("1,234,567") + ทศนิยมจุดไม่เกิน 2 ตำแหน่ง
// ตัด ฿ / "บาท" / ช่องว่างหัวท้ายได้เหมือนเดิม · อย่างอื่น ("1.234,50" "12,34" "1 234" "1.2.3" "-5") = NaN (เดิมลบจุลภาค/ช่องว่างทิ้งแล้วรับเป็นยอดอื่น)
// จุดท้ายเปล่า ("1250.") ถือว่าครบ = 1250.00 เพื่อไม่ให้ขึ้นข้อความผิดทุกครั้งที่พิมพ์จุด
const MONEY_SHAPE = /^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{0,2})?$/;
export const MONEY_HINT = 'พิมพ์ยอดเป็นตัวเลข เช่น 1,250.50';
export const parseMoney = value => {
  const clean = String(value ?? '').trim().replace(/^฿\s*/u, '').replace(/\s*บาท$/u, '').trim();
  if (clean === '') return null;
  if (!MONEY_SHAPE.test(clean)) return NaN;
  const number = Number(clean.replace(/,/g, ''));
  return Number.isFinite(number) ? Math.round(number * 100) / 100 : NaN;
};
// ข้อความใต้ช่องยอด: ว่าง/ถูกรูปแบบ = '' · ผิดรูปแบบ = บอกรูปแบบที่ถูก
export const moneyError = value => (Number.isNaN(parseMoney(value)) ? MONEY_HINT : '');
// บิลที่ส่งทาง LINE OA (14 ธ.ค. 69) ยังไม่รู้ร้านจนกว่า AI จับคู่ได้หรือคนเลือก — บันทึกไม่ได้จนกว่าจะมีร้าน (ตรงกับ server)
export const PENDING_SHOP_KEY = 'none';
const SHOP_KEY = /^(sm|pg):[1-9]\d{0,9}$/;
export const isShopKey = value => SHOP_KEY.test(value || '');
export const formOf = bill => ({ doc_ref: bill?.doc_ref || '', doc_date: bill?.doc_date || '', total: bill?.total === null || bill?.total === undefined ? '' : Number(bill.total).toFixed(2),
  supplier_key: bill?.supplier_key || '', supplier_name: bill?.supplier_name || '', note: bill?.note || '', drop_place: bill?.drop_place || '', drop_section: bill?.drop_section || '',
  // แบ่งหลายที่ (16 ธ.ค. 69): แถวที่แก้ได้ · had_split = บิลนี้แบ่งอยู่ตอนเปิด (ยกเลิกการแบ่งโดยไม่เลือกที่ = ส่ง drop_split: null)
  drop_split: splitFormRows(splitOfRow(bill)), had_split: isSplit(bill),
  // uxfix1 (H07): ที่เดียวเดิมตอนเปิด — เปลี่ยนเป็น "ไม่ระบุ" ตั้งใจ = ส่ง null/null ล้างจริง · ใช้คืนค่าเดิมได้
  had_place: !isSplit(bill) && validDrop({ place: bill?.drop_place, section: bill?.drop_section }) ? bill.drop_place : '',
  had_section: !isSplit(bill) && validDrop({ place: bill?.drop_place, section: bill?.drop_section }) ? bill.drop_section : '' });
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
// uxfix1 (H07): เลือกที่แล้วยังไม่เลือกส่วน = ยังบันทึก/เก็บร่างไม่ได้ (เดิมบันทึกค่าเก่าเงียบๆ) · '' = ไม่มีปัญหา
export function dropProblem(form) {
  if (form?.drop_split?.length) return '';
  const place = form?.drop_place || '', section = form?.drop_section || '';
  if (place && !section) return `เลือกส่วนของ${placeLabel(place) || 'ที่ลงของ'}ก่อน`; // ทางถอย (แตะที่ซ้ำ = ไม่ระบุ) บอกไว้ที่หัวข้อขั้น 1
  if (!place && section) return 'เลือกที่ลงของก่อน';
  return '';
}
// เปลี่ยนจากที่เดิมแล้ว (ใช้โชว์ปุ่ม "คืนค่าเดิม"): บิลที่เปิดมามีที่เดียว และตอนนี้ไม่ตรงค่าเดิม
export const dropChanged = form => Boolean(form?.had_place) && !form?.drop_split?.length && (form.drop_place !== form.had_place || form.drop_section !== form.had_section);
export const restoreDrop = form => ({ ...form, drop_split: null, drop_place: form.had_place || '', drop_section: form.had_section || '' });
// uxfix1 (H04): ยอดผิดรูปแบบ (ยอดรวม หรือยอดแถวแบ่งหลายที่) = บันทึก/เก็บร่างไม่ได้ (เก็บร่างเดิมส่งแถวผิดรูปเป็น null ทับยอดเดิม)
export function amountProblem(form) {
  if (moneyError(form?.total)) return `ยอดรวม: ${MONEY_HINT}`;
  if ((form?.drop_split || []).some(row => moneyError(row.amount))) return `ยอดของแต่ละที่: ${MONEY_HINT}`;
  return '';
}
// เหตุผลที่บันทึกไม่ได้ ขึ้นใต้ปุ่ม (เรียงตามที่ควรแก้ก่อน) · '' = ไม่มีเหตุผลจากที่ลงของ/ยอด/แบ่งหลายที่
export const formProblem = form => dropProblem(form) || amountProblem(form) || splitSaveReason(form);
export const canSave = form => validDay(form.doc_date) && Number.isFinite(parseMoney(form.total)) && form.supplier_key !== PENDING_SHOP_KEY && !formProblem(form);
export const formBody = (form, status) => ({ doc_ref: form.doc_ref.trim(), doc_date: form.doc_date, total: parseMoney(form.total) ?? '', status, note: String(form.note || '').trim().slice(0, NOTE_MAX),
  ...(SHOP_KEY.test(form.supplier_key || '') ? { supplier_key: form.supplier_key } : {}),
  // ที่ลงของส่งเมื่อเลือกครบทั้ง 2 ขั้น · แบ่งหลายที่ = ส่งแถวไปพร้อมยอดรวมในคำขอเดียว
  // uxfix1 (H07): บิลที่มีที่เดียวอยู่แล้ว เปลี่ยนเป็น "ไม่ระบุ" ทั้งคู่ = ส่ง null/null (server ล้างที่เดียว ไม่แตะแบ่งหลายที่)
  // · บิลที่ไม่เคยมีที่ แล้วยังไม่ระบุ = ไม่ส่ง (ไม่แตะ) · ครึ่งๆ ไม่ส่ง (ถูกกันที่ dropProblem ก่อนแล้ว)
  ...(form.drop_split?.length ? { drop_split: splitBody(form.drop_split) }
    : { ...dropBody({ place: form.drop_place, section: form.drop_section }),
      ...(form.had_place && !form.drop_place && !form.drop_section ? { drop_place: null, drop_section: null } : {}),
      ...(form.had_split && !validDrop({ place: form.drop_place, section: form.drop_section }) ? { drop_split: null } : {}) }) });

// ---- ย้อนกลับจากฟอร์มบิล (uxfix1 H05): close = แค่ปิด · keep = บิลที่เพิ่งถ่ายยังรอ AI อ่าน เก็บไว้ (เดิมลบทิ้ง)
// · delete = บิลที่เพิ่งถ่าย AI อ่านแล้วแต่ยังไม่บันทึก = ยกเลิก ลบทิ้ง (เจ้าของ 11 ธ.ค. 69) · บิลที่เปิดจากรายการ/ชุดหลายบิล = close เสมอ
export function backPlan(bill, freshId) {
  if (!bill || freshId !== bill.id || bill.status === 'saved') return 'close';
  return inQueue(bill) || bill.ocr_status === 'pending' ? 'keep' : 'delete';
}
export const BACK_LABEL = Object.freeze({ close: 'ย้อนกลับ (ไม่บันทึกที่แก้)', keep: 'ย้อนกลับ (เก็บบิลไว้ รอ AI อ่าน)', delete: 'ย้อนกลับ (ยกเลิก ลบบิลที่เพิ่งถ่าย)' });
export const BACK_KEPT = 'เก็บบิลไว้แล้ว · AI อ่านเสร็จ ยอดจะขึ้นเองในการ์ด "ล่าสุด"';
export const BACK_DELETED = 'ยกเลิกบิลแล้ว';
export const backFailed = text => `ยกเลิกไม่สำเร็จ บิลยังอยู่ในรายการ${text ? ` (${text})` : ''}`;

// ---- ธีม (เจ้าของ 16 ธ.ค. 2569 "ขอปุ่มโหมดมืดสว่างด้วย"): ปุ่มเดียววน ตามเครื่อง → สว่าง → มืด · จำในเครื่องนี้ (หน้ามือถือและหน้าคอมใช้ค่าเดียวกัน)
// ตามเครื่อง = ไม่ใส่ data-theme เลย (หน้าจอเหมือนก่อนมีปุ่มทุกอย่าง) · ใส่เฉพาะที่กล่อง .solao ของหน้าวางบิล ไม่แตะ <html> ที่โมดูลอื่นอ่าน
export const THEME_KEY = 'payables_theme_v1';
export const THEMES = Object.freeze(['auto', 'light', 'dark']);
export const THEME_LABEL = Object.freeze({ auto: 'ตามเครื่อง', light: 'สว่าง', dark: 'มืด' });
export const readTheme = value => (THEMES.includes(value) ? value : 'auto');
export const nextTheme = theme => THEMES[(THEMES.indexOf(readTheme(theme)) + 1) % THEMES.length];
export const themeAttr = theme => (theme === 'light' || theme === 'dark' ? theme : undefined);
export const themeButtonLabel = theme => `ธีม: ${THEME_LABEL[readTheme(theme)]} · แตะเพื่อเปลี่ยนเป็น${THEME_LABEL[nextTheme(theme)]}`;

// ---- หน้าตั้งค่าร้าน (เจ้าของ 16 ธ.ค. 2569 "หน้าตั้งค่าซัพพลายเออยู่ไหน"): ร้านจาก GET /suppliers + รอบวางบิลจาก GET /suppliers/cycles
export const SETTINGS_FILTERS = Object.freeze([{ value: 'all', label: 'ทุกร้าน' }, { value: 'month', label: 'ร้านวางบิลเดือนละครั้ง' }]);
const lower = value => String(value ?? '').trim().toLocaleLowerCase('th');
// เวลาไทยแบบสั้น "16 ธ.ค. 2569 14:05" (อ่านไม่ได้ = '')
export const bangkokStamp = value => {
  const time = value instanceof Date ? value.getTime() : Date.parse(String(value ?? ''));
  if (!Number.isFinite(time)) return '';
  const local = new Date(time + 7 * 3600 * 1000).toISOString();
  return `${thaiDay(local.slice(0, 10))} ${local.slice(11, 16)}`;
};
// "ตั้งโดย … เมื่อ …" เฉพาะร้านที่เคยตั้ง (มีแถวในตารางรอบ)
export const setByText = row => {
  if (!row?.set) return '';
  const when = bangkokStamp(row.updated_at);
  return `ตั้งโดย ${String(row.updated_by_name || '').trim() || 'ไม่ทราบ'}${when ? ` เมื่อ ${when}` : ''}`;
};
// จำนวนร้านเดือนละครั้ง (นับจากตารางรอบทั้งหมด ไม่ขึ้นกับว่าร้านอยู่ในรายชื่อหน้าแรกหรือไม่)
export const monthlyCount = cycles => (Array.isArray(cycles) ? cycles : []).filter(item => item?.cycle === 'month' && isShopKey(item.supplier_key)).length;
// รวมรายชื่อร้าน + รอบ: ร้านที่วางล่าสุดก่อน → ร้านในทะเบียน (ตามลำดับของ server) → ร้านที่ตั้งรอบไว้แต่ไม่อยู่ในรายชื่อ (เรียงชื่อ)
// ค้นหา: รายชื่อจาก server ค้นมาแล้ว (ใช้ตามนั้น) · ร้านที่ตั้งรอบไว้นอกรายชื่อ ค้นในเครื่องด้วยชื่อ/รหัส · ร้านรอระบุ (none) ไม่ขึ้น
export function settingsRows({ catalog, cycles, q = '', filter = 'all' } = {}) {
  const query = lower(q);
  const byCycle = new Map((Array.isArray(cycles) ? cycles : []).filter(item => isShopKey(item?.supplier_key)).map(item => [item.supplier_key, item]));
  const rows = new Map();
  const add = (row, fromCatalog) => {
    const key = row?.supplier_key;
    if (!isShopKey(key) || rows.has(key)) return;
    const cycle = byCycle.get(key);
    const name = String(row.name ?? row.supplier_name ?? '').trim() || key;
    rows.set(key, { supplier_key: key, name, code: row.code || null, inactive: row.inactive === true, fromCatalog,
      cycle: cycle?.cycle === 'month' ? 'month' : 'half', set: Boolean(cycle), updated_by_name: cycle?.updated_by_name || null, updated_at: cycle?.updated_at || null });
  };
  for (const row of [...(catalog?.recent || []), ...(catalog?.items || [])]) add(row, true);
  const extra = [...byCycle.values()].filter(item => !rows.has(item.supplier_key))
    .map(item => ({ supplier_key: item.supplier_key, name: String(item.supplier_name || '').trim() || item.supplier_key, code: item.code || null }))
    .sort((a, b) => a.name.localeCompare(b.name, 'th') || a.supplier_key.localeCompare(b.supplier_key));
  for (const row of extra) add(row, false);
  const match = row => row.fromCatalog || !query || lower(row.name).includes(query) || lower(row.code).includes(query);
  const list = [...rows.values()].filter(match);
  return filter === 'month' ? list.filter(row => row.cycle === 'month').sort((a, b) => a.name.localeCompare(b.name, 'th') || a.supplier_key.localeCompare(b.supplier_key)) : list;
}
