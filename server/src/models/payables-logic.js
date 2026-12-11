// วางบิลเจ้าหนี้ (เจ้าของสั่ง 11 ธ.ค. 2569): บัญชีถ่ายบิลทีละใบ AI อ่านยอด/เลขที่/วันที่ ยอดนับเข้าเดือนของ "วันที่บนบิล"
// เลือกวันย้อนหลังได้ง่าย ไม่แตะใบรับของ สต็อก หรือใบสั่ง. ไฟล์นี้เป็นกติกาล้วน ไม่มีฐานข้อมูล/เครือข่าย ใช้ร่วมกับ model และเทสต์
// (ต่อยอดจาก "รวบรวมเจ้าหนี้" 2 พ.ย. 69 ที่เคยนับตามเดือนที่ถ่าย — เจ้าของเปลี่ยนเป็นนับตามวันที่บนบิล)

export const MAX_PAYABLE_PAGES = 5;
// บิลค้างเก่าที่ยังวางได้: ย้อนไม่เกิน 400 วัน และไม่เกินวันนี้
export const MAX_BACK_DAYS = 400;

const DAY = 86400000;
export const bangkokDate = (now = new Date()) => new Date(now.getTime() + 7 * 3600 * 1000).toISOString().slice(0, 10);

// YYYY-MM-DD ที่เป็นวันจริงในปฏิทิน (รวม 29 ก.พ.)
export const validDate = value => {
  if (typeof value !== 'string' || !/^20\d{2}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
};
export const validPeriod = value => typeof value === 'string' && /^20\d{2}-(0[1-9]|1[0-2])$/.test(value);
export const periodOfDate = date => date.slice(0, 7);

// วันที่บิลที่รับได้: ไม่อยู่ในอนาคต และย้อนไม่เกิน MAX_BACK_DAYS
export const billDateInRange = (date, today) => {
  if (!validDate(date) || !validDate(today)) return false;
  const days = (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${date}T00:00:00Z`)) / DAY;
  return days >= 0 && days <= MAX_BACK_DAYS;
};

// วันที่ที่ใช้นับยอด: วันที่ AI อ่านจากบิลถ้าอยู่ในช่วงที่รับได้ ไม่งั้นคงวันที่ที่เลือกไว้ (คนแก้ได้ด้วยปุ่มลัด)
export function billDateAfterRead(readDate, chosenDate, today) {
  if (billDateInRange(readDate, today)) return { date: readDate, source: 'bill' };
  return { date: chosenDate, source: readDate ? 'ignored' : 'missing' };
}

const money = value => {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? Math.round(number * 100) / 100 : null;
};
const qty = value => {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? Math.round(number * 1000) / 1000 : null;
};
const text = (value, max) => {
  const clean = String(value ?? '').normalize('NFC').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return clean ? clean.slice(0, max) : null;
};

// ผลอ่านเก็บตามที่บิลเขียน: ยอดแต่ละบรรทัดถ้าไม่มีใช้ จำนวน × ราคา; ยอดรวมถ้าไม่มีใช้ผลรวมบรรทัดแล้วเตือนให้ตรวจ
export function billFromRead(read = {}) {
  const lines = (Array.isArray(read.lines) ? read.lines : []).slice(0, 200).map((line, index) => {
    const quantity = qty(line?.quantity_billed ?? line?.quantity);
    const unitPrice = money(line?.unit_price);
    const amount = money(line?.amount) ?? (quantity !== null && unitPrice !== null ? money(quantity * unitPrice) : null);
    return { line_no: index + 1, bill_text: text(line?.bill_text ?? line?.text, 255) || '', quantity, unit: text(line?.unit_text ?? line?.unit, 50), unit_price: unitPrice, amount };
  }).filter(line => line.bill_text || line.amount !== null);
  const lineSum = lines.some(line => line.amount !== null) ? money(lines.reduce((sum, line) => sum + (line.amount || 0), 0)) : null;
  const printedTotal = money(read.total);
  const total = printedTotal ?? lineSum;
  return {
    doc_ref: text(read.doc_ref, 100), doc_date: validDate(read.doc_date) ? read.doc_date : null,
    subtotal: money(read.subtotal), discount: money(read.discount), vat: money(read.vat), total,
    total_source: printedTotal !== null ? 'bill' : lineSum !== null ? 'lines' : 'none',
    shop_name_read: text(read.supplier_name, 255), doc_kind: text(read.doc_kind, 30) || 'bill',
    lines, line_sum: lineSum,
  };
}

const refKey = value => String(value ?? '').normalize('NFC').toUpperCase().replace(/[\s\-_/.#]+/g, '');
export const sameRef = (a, b) => !!refKey(a) && refKey(a) === refKey(b);

const MONTH = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
export const thaiDay = iso => { const [y, m, d] = iso.split('-').map(Number); return `${d} ${MONTH[m - 1]} ${y + 543}`; };

// ข้อความเตือนก่อนบันทึก สั้น บรรทัดเดียว. keptDate = วันที่คนระบุเอง (ถ่ายหลายบิล): บิลเขียนวันอื่นให้เตือน ไม่เปลี่ยนวัน
export function payableWarnings(bill, { duplicates = [], received = [], dateSource = null, keptDate = null } = {}) {
  const warnings = [];
  if (keptDate && bill.doc_date && bill.doc_date !== keptDate) warnings.push({ code: 'DATE_DIFFERS', bill_date: bill.doc_date, message: `บิลเขียนวันที่ ${thaiDay(bill.doc_date)} แต่ระบุ ${thaiDay(keptDate)}` });
  if (bill.doc_kind === 'statement') warnings.push({ code: 'NOT_A_BILL', message: 'อาจเป็นใบวางบิล/ใบสรุปยอด ไม่ใช่บิลรายใบ' });
  else if (bill.doc_kind && bill.doc_kind !== 'bill') warnings.push({ code: 'NOT_A_BILL', message: 'อาจไม่ใช่บิล ตรวจรูปอีกครั้ง' });
  if (dateSource === 'missing') warnings.push({ code: 'NO_DATE', message: 'ไม่พบวันที่บนบิล ใช้วันที่ที่เลือก' });
  if (dateSource === 'ignored') warnings.push({ code: 'DATE_ODD', message: 'วันที่บนบิลอ่านแล้วไม่สมเหตุผล ใช้วันที่ที่เลือก' });
  if (bill.total === null || bill.total === undefined) warnings.push({ code: 'NO_TOTAL', message: 'อ่านยอดรวมไม่ได้ กรอกยอดเอง' });
  else if (bill.total_source === 'lines') warnings.push({ code: 'TOTAL_FROM_LINES', message: 'ยอดรวมคิดจากรายการ ตรวจกับบิล' });
  if (bill.total_source === 'bill' && bill.line_sum !== null && bill.line_sum !== undefined && Math.abs(Number(bill.line_sum) - Number(bill.total)) > 1
    && !(bill.vat && Math.abs(Number(bill.line_sum) + Number(bill.vat) - Number(bill.discount || 0) - Number(bill.total)) <= 1)) {
    warnings.push({ code: 'SUM_MISMATCH', message: `รวมรายการ ${Number(bill.line_sum).toFixed(2)} ไม่ตรงยอดบิล ${Number(bill.total).toFixed(2)}` });
  }
  if (!bill.doc_ref) warnings.push({ code: 'NO_REF', message: 'ไม่พบเลขที่บิล' });
  for (const other of duplicates) warnings.push({ code: 'DUPLICATE', bill_id: other.id, message: `บิลซ้ำ? เลขที่เดียวกันวางแล้ว${other.doc_date ? ` (${other.doc_date})` : ''}${other.total !== null && other.total !== undefined ? ` ยอด ${Number(other.total).toFixed(2)}` : ''}` });
  for (const doc of received) warnings.push({ code: 'RECEIVED', document_id: doc.id, message: `บิลนี้รับของแล้วในใบรับ #${doc.id}` });
  return warnings;
}

// ถ่ายหลายบิล (เจ้าของเลือก 11 ธ.ค. 69 "บันทึกเองเมื่ออ่านยอดได้"): บันทึกเองเมื่อมียอดและไม่มีเตือน
// ยกเว้น "ไม่พบเลขที่" กับ "รับของแล้วในใบรับ" ที่เป็นแค่ข้อมูล ไม่ใช่ปัญหายอดเงิน
const INFO_ONLY = ['NO_REF', 'RECEIVED'];
export const autoSaveAllowed = (bill, warnings) => bill.total !== null && bill.total !== undefined && warnings.every(warning => INFO_ONLY.includes(warning.code));

const fail = message => { throw Object.assign(new Error(message), { code: 'VALIDATION_FAILED' }); };

// การแก้จากฟอร์มตรวจ เฉพาะฟิลด์เหล่านี้; เงินต้องเป็นตัวเลข ≥ 0; บันทึก (saved) ต้องมีวันที่และยอดรวม
export function editsFromBody(body = {}, { today } = {}) {
  const allowed = ['doc_ref', 'doc_date', 'total', 'note', 'status'];
  if (!body || typeof body !== 'object' || Array.isArray(body)) fail('รูปแบบข้อมูลไม่ถูกต้อง');
  if (Object.keys(body).some(key => !allowed.includes(key))) fail('มีฟิลด์ที่ไม่รองรับ');
  const edits = {};
  if ('doc_ref' in body) edits.doc_ref = text(body.doc_ref, 100);
  if ('note' in body) edits.note = text(body.note, 500);
  if ('doc_date' in body) {
    if (!validDate(body.doc_date)) fail('วันที่บิลไม่ถูกต้อง');
    if (today && !billDateInRange(body.doc_date, today)) fail(`วันที่บิลต้องไม่เกินวันนี้ และย้อนได้ไม่เกิน ${MAX_BACK_DAYS} วัน`);
    edits.doc_date = body.doc_date;
  }
  if ('total' in body) {
    if (body.total === null || body.total === '') edits.total = null;
    else {
      const value = money(body.total);
      if (value === null || value < 0 || value > 99999999.99) fail('จำนวนเงินไม่ถูกต้อง');
      edits.total = value;
    }
  }
  if ('status' in body) {
    if (!['draft', 'saved'].includes(body.status)) fail('สถานะไม่ถูกต้อง');
    edits.status = body.status;
  }
  return edits;
}

// ยอดของเดือน (ตามวันที่บนบิล) ต่อร้าน: นับเฉพาะบิลที่บันทึกแล้ว; ร่างนับแยกเพื่อไม่ให้บิลที่ถ่ายแล้วหาย; ลบแล้วไม่นับ
export function summarize(rows = []) {
  const shops = new Map();
  let total = 0, bills = 0, drafts = 0;
  for (const row of rows) {
    if (row.status === 'void') continue;
    const shop = shops.get(row.supplier_key) || { supplier_key: row.supplier_key, supplier_name: row.supplier_name, bill_count: 0, draft_count: 0, total: 0 };
    if (row.status === 'draft') { shop.draft_count += 1; drafts += 1; }
    else {
      shop.bill_count += 1; bills += 1;
      if (row.total !== null && row.total !== undefined) {
        shop.total = Math.round((shop.total + Number(row.total)) * 100) / 100;
        total = Math.round((total + Number(row.total)) * 100) / 100;
      }
    }
    shops.set(row.supplier_key, shop);
  }
  return { shops: [...shops.values()].sort((a, b) => b.total - a.total || a.supplier_name.localeCompare(b.supplier_name, 'th')), total, bill_count: bills, draft_count: drafts };
}
