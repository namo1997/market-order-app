// คำนวณนับเป็นลัง + เศษ (2026-12-09) ใช้จำนวนเต็มสเกล 1000 เพื่อไม่ให้ทศนิยมคลาด
const SCALE = 1000;
const scaled = text => {
  if (text === '' || text == null) return null;
  const value = Number(text);
  return Number.isFinite(value) && value >= 0 ? Math.round(value * SCALE) : NaN;
};
const formatScaled = value => {
  const rounded = Math.round(value / 10) / 100; // หน่วยรับเก็บทศนิยม 2 ตำแหน่ง
  return String(Number(rounded.toFixed(2)));
};

// ยอดรวมหน่วยฐาน เป็นข้อความ: ว่างทั้งคู่ = '' (ยังไม่นับ), ค่าผิด = ข้อความเดิมของช่องที่ผิดเพื่อให้ช่องแจ้ง error
export const packCountTotal = ({ packs = '', loose = '' } = {}, packSize) => {
  const size = scaled(packSize);
  const p = scaled(packs);
  const l = scaled(loose);
  if (p === null && l === null) return '';
  if (Number.isNaN(p)) return String(packs);
  if (Number.isNaN(l)) return String(loose);
  if (!size || Number.isNaN(size)) return '';
  return formatScaled(((p ?? 0) * size) / SCALE + (l ?? 0));
};

// แยกยอดรวมกลับเป็นลัง + เศษ (ใช้ตอนเปิดใบเดิมหรือกด "ไม่มา")
export const splitPackCount = (total, packSize) => {
  const value = scaled(total);
  const size = scaled(packSize);
  if (value === null || Number.isNaN(value)) return { packs: '', loose: total == null ? '' : String(total) };
  if (value === 0) return { packs: '0', loose: '' };
  if (!size || Number.isNaN(size)) return { packs: '', loose: String(total) };
  const packs = Math.floor(value / size);
  const loose = value - packs * size;
  return { packs: packs ? String(packs) : '', loose: loose ? formatScaled(loose) : '' };
};
