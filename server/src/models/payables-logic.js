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

// เลขที่บิลที่เป็นตัวเลขล้วน (ลองบิลจำลองช่องทาง LINE 14 ธ.ค. 69): ตัวกรองกลางของตัวอ่านบิล (receiptText) ตัดตัวเลข ≥ 7 หลักทิ้งทั้งหมด
// กันเบอร์โทร/เลขบัญชี → ใบเสร็จ POS แพปลาภูเก็ต "06052210" กลายเป็น "ไม่พบเลขที่บิล" (บิลจริง 2 ใบเมื่อเช้าก็เป็นแบบนี้)
// วางบิลเก็บเลขที่ตัวเลขล้วนไว้ ยกเว้นรูปแบบเบอร์โทรไทย (0 + 8–9 หลัก, +66) และเลขผู้เสียภาษี/บัตร 13 หลัก
export function payableRef(value) {
  const raw = typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? String(value) : value;
  if (typeof raw !== 'string') return null;
  const ref = raw.normalize('NFC').trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9 ./#_-]{0,99}$/.test(ref)) return null;
  const digits = ref.replace(/[\s.\-_/#]/g, '');
  if (/^\d+$/.test(digits) && (/^0\d{8,9}$/.test(digits) || /^66\d{8,9}$/.test(digits) || digits.length === 13)) return null;
  return ref;
}

const refKey = value => String(value ?? '').normalize('NFC').toUpperCase().replace(/[\s\-_/.#]+/g, '');
export const sameRef = (a, b) => !!refKey(a) && refKey(a) === refKey(b);

const MONTH = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
export const thaiDay = iso => { const [y, m, d] = iso.split('-').map(Number); return `${d} ${MONTH[m - 1]} ${y + 543}`; };

// ---- บิลซ้ำ (15 ธ.ค. 2569 รอบ 4): เลขที่เดียวกัน (รวมร่าง) / รูปเดียวกัน (ทุกร้าน) / ร้าน+วันที่+ยอดเท่ากันเมื่อใบใดใบหนึ่งไม่มีเลขที่
// ทุกแบบบอกเลขบิลอีกใบ (bill_id) ให้เปิดดูได้ · ใบอื่นใบเดียวขึ้นเตือนแค่ข้อเดียว (รูปเดียวกัน > เลขที่เดียวกัน > ร้าน/วัน/ยอด)
const cents = value => Math.round(Number(value) * 100);
const hasMoney = value => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));
export const bahtText = value => Number(value).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
// สองบิลร้านเดียวกัน: วันที่บนบิลเดียวกัน ยอดเท่ากัน และอย่างน้อยใบหนึ่งไม่มีเลขที่ (มีเลขที่ทั้งคู่แต่คนละเลข = คนละบิล; เลขเดียวกัน = DUPLICATE อยู่แล้ว)
export function sameDayTotal(a, b) {
  if (!validDate(a?.doc_date) || a.doc_date !== b?.doc_date) return false;
  if (!hasMoney(a.total) || !hasMoney(b.total) || cents(a.total) !== cents(b.total)) return false;
  return !refKey(a.doc_ref) || !refKey(b.doc_ref);
}
const otherState = status => (status === 'saved' ? 'ที่บันทึกแล้ว' : status === 'draft' ? 'ที่ยังเป็นร่าง' : 'ที่วางแล้ว');
const otherFacts = other => `${validDate(other.doc_date) ? ` (${thaiDay(other.doc_date)})` : ''}${hasMoney(other.total) ? ` ยอด ${bahtText(other.total)}` : ''}`;
const otherId = other => Number(other?.id);
function duplicateWarnings({ sameImage = [], duplicates = [], sameDay = [] }) {
  const seen = new Set();
  const once = list => list.filter(other => Number.isSafeInteger(otherId(other)) && otherId(other) > 0 && !seen.has(otherId(other)) && seen.add(otherId(other)));
  return [
    ...once(sameImage).map(other => ({ code: 'SAME_IMAGE', bill_id: otherId(other),
      message: `รูปเดียวกับบิล #${otherId(other)}${other.supplier_name ? ` ${other.supplier_name}` : ''} ${otherState(other.status)}${otherFacts(other)} ตรวจว่าส่งบิลเดิมซ้ำหรือไม่` })),
    ...once(duplicates).map(other => ({ code: 'DUPLICATE', bill_id: otherId(other),
      message: `บิลซ้ำ? เลขที่เดียวกับบิล #${otherId(other)} ${otherState(other.status)}${otherFacts(other)}` })),
    ...once(sameDay).map(other => ({ code: 'SAME_DAY_TOTAL', bill_id: otherId(other),
      message: `อาจซ้ำกับบิล #${otherId(other)} ${otherState(other.status)}: ร้าน วันที่ และยอด ${bahtText(other.total)} เท่ากัน${other.doc_ref ? ` (บิลนั้นเลขที่ ${other.doc_ref})` : ''} ตรวจว่าเป็นคนละใบหรือไม่` })),
  ];
}

// ---- ใบรับของ (receiving_documents) ที่เลขที่ตรงกัน: total ของใบรับ = ยอดสุทธิที่ต้องจ่ายบนบิลเดียวกัน (คำสั่ง OCR ชุดเดียวกับวางบิล หรือคนแก้หัวบิล)
// เทียบยอดเฉพาะใบรับที่วันที่ห่างจากบิลนี้ไม่เกิน 31 วัน (เลขที่ของร้านวนใหม่ได้ ใบรับเก่าเลขเดียวกันอาจเป็นคนละบิล) และมียอดทั้งสองฝั่ง
// ต่างกันตั้งแต่ 0.01 = RECEIVED_DIFF (ต้องตรวจ) เว้นแต่มีใบรับอีกใบที่ยอดตรง (เช่นอีกสาขา) · ที่เหลือเป็นข้อมูล (RECEIVED) พร้อมเลขใบรับ วันที่ ยอด
export const RECEIVED_NEAR_DAYS = 31;
const dayGap = (a, b) => Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / DAY;
export function receivedWarnings(bill, docs = []) {
  const billDate = bill?.doc_date;
  const comparable = doc => hasMoney(doc.total) && hasMoney(bill?.total) && validDate(doc.doc_date) && validDate(billDate) && dayGap(doc.doc_date, billDate) <= RECEIVED_NEAR_DAYS;
  const equal = doc => comparable(doc) && cents(doc.total) === cents(bill.total);
  const anyEqual = docs.some(equal);
  return docs.filter(doc => Number.isSafeInteger(Number(doc?.id)) && Number(doc.id) > 0).map(doc => {
    const id = Number(doc.id);
    const info = { document_id: id, doc_date: validDate(doc.doc_date) ? doc.doc_date : null, total: hasMoney(doc.total) ? Math.round(Number(doc.total) * 100) / 100 : null };
    const when = info.doc_date ? ` (${thaiDay(info.doc_date)})` : '';
    if (comparable(doc) && !equal(doc) && !anyEqual) {
      return { code: 'RECEIVED_DIFF', ...info, bill_total: Math.round(Number(bill.total) * 100) / 100,
        message: `ยอดไม่ตรงใบรับ #${id}${when}: ใบรับ ${bahtText(doc.total)} บิลนี้ ${bahtText(bill.total)}` };
    }
    const tail = equal(doc) ? ' ยอดตรงกัน' : info.total !== null ? ` ยอดในใบรับ ${bahtText(info.total)}` : '';
    return { code: 'RECEIVED', ...info, ...(comparable(doc) ? { total_match: equal(doc) } : {}), message: `บิลนี้รับของแล้วในใบรับ #${id}${when}${tail}` };
  });
}

// ข้อความเตือนก่อนบันทึก สั้น บรรทัดเดียว. keptDate = วันที่คนระบุเอง (ถ่ายหลายบิล): บิลเขียนวันอื่นให้เตือน ไม่เปลี่ยนวัน
// date = วันที่ที่บิลจะถูกเก็บจริง (ใช้เทียบกับใบรับ) — ไม่ส่ง = bill.doc_date
export function payableWarnings(bill, { duplicates = [], sameImage = [], sameDay = [], received = [], dateSource = null, keptDate = null, noShop = false, date } = {}) {
  const warnings = [];
  if (noShop) warnings.push({ code: 'NO_SHOP', message: bill.shop_name_read ? `ไม่รู้ว่าร้าน "${bill.shop_name_read}" คือร้านไหน เลือกร้าน` : 'ยังไม่รู้ร้าน เลือกร้าน' });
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
  // แบ่งหลายที่ (16 ธ.ค. 2569): ยังไม่ใส่ยอดครบ / รวมไม่เท่ายอดบิล = ต้องตรวจ (AI บันทึกเองไม่ได้)
  const split = splitCheck(readSplit(bill), bill.total);
  if (split.state === 'pending' && split.missing) warnings.push({ code: 'SPLIT_PENDING', message: 'แบ่งหลายที่แล้ว ยังไม่ได้ใส่ยอดของแต่ละที่' });
  else if (split.state === 'diff') warnings.push({ code: 'SPLIT_SUM', message: `ยอดแบ่งหลายที่รวม ${bahtText(split.sum)} ไม่เท่ายอดบิล ${bahtText(bill.total)} (${splitGap(split.diff)})` });
  warnings.push(...duplicateWarnings({ sameImage, duplicates, sameDay }));
  warnings.push(...receivedWarnings({ ...bill, doc_date: date === undefined ? bill.doc_date : date }, received));
  return warnings;
}

// ถ่ายหลายบิล (เจ้าของเลือก 11 ธ.ค. 69 "บันทึกเองเมื่ออ่านยอดได้"): บันทึกเองเมื่อมียอดและไม่มีเตือน
// ยกเว้น "ไม่พบเลขที่" กับ "รับของแล้วในใบรับ" ที่เป็นแค่ข้อมูล ไม่ใช่ปัญหายอดเงิน
// บิลซ้ำทุกแบบ (DUPLICATE, SAME_IMAGE, SAME_DAY_TOTAL) และยอดไม่ตรงใบรับ (RECEIVED_DIFF) ไม่บันทึกเอง: เตือนผิดเสียแค่คนกดบันทึกเอง 1 ครั้ง
// แต่ซ้ำจริงที่บันทึกเงียบๆ อาจทำให้จ่ายสองรอบ
export const INFO_ONLY = Object.freeze(['NO_REF', 'RECEIVED']);
export const autoSaveAllowed = (bill, warnings) => bill.total !== null && bill.total !== undefined && warnings.every(warning => INFO_ONLY.includes(warning.code));

const fail = message => { throw Object.assign(new Error(message), { code: 'VALIDATION_FAILED' }); };

// บิลที่ส่งเข้า LINE OA (เจ้าของ 14 ธ.ค. 69 "อีก 1 ช่องทาง" คู่กับหน้าวางบิล): ยังไม่รู้ร้านจนกว่า AI อ่านชื่อร้านบนบิลแล้วจับคู่ได้
// หรือคนเลือกร้านในฟอร์มตรวจ — บิลที่ยังไม่รู้ร้านบันทึกไม่ได้
export const PENDING_SHOP = Object.freeze({ key: 'none', name: 'รอระบุร้าน' });
export const isPendingShop = key => key === PENDING_SHOP.key;
export const SHOP_KEY_RE = /^(sm|pg):[1-9]\d{0,9}$/;

// ชื่อร้านสำหรับเทียบ: ตัดคำนำหน้า/ท้ายนิติบุคคล วงเล็บ ช่องว่าง และเครื่องหมาย (ให้ "บจก.จันทิรา... (แพปลาภูเก็ต)" กับ "แพปลาภูเก็ต" เทียบกันได้)
const LEGAL_WORDS = /บริษัท|บจก\.?|หจก\.?|ห้างหุ้นส่วนจำกัด|ห้างหุ้นส่วนสามัญ|ห้างหุ้นส่วน|จำกัด|\(?มหาชน\)?|มหาชัน|สำนักงานใหญ่|สาขา\s*\d*|ร้าน|co\.?,?\s*ltd\.?|company|limited|ltd\.?|inc\.?/giu;
export const shopKey = value => String(value ?? '').normalize('NFC').toLowerCase().replace(LEGAL_WORDS, ' ').replace(/[\s.,|()\[\]{}"'`’‘“”\-_/&+*:;#!?]+/g, '');
// ชื่อในทะเบียนอาจมีหลายชื่อ: "Asiamart | เอเซียเกษตร...", "... (แพปลาภูเก็ต)" → ชื่อเต็ม + ทุกท่อน
const shopNames = name => {
  const raw = String(name ?? '');
  const parts = [raw, ...raw.split(/[|()]/)];
  return [...new Set(parts.map(shopKey).filter(key => key.length >= 3))];
};
// จับคู่ชื่อร้านที่ AI อ่านกับทะเบียนร้าน: 1) บิลที่คนบันทึกไว้แล้วที่ AI อ่านชื่อเดียวกัน (ระบบจำ) 2) ชื่อตรง 3) ชื่อหนึ่งอยู่ในอีกชื่อ (≥ 4 ตัว)
// เจอหลายร้านคะแนนเท่ากัน = ไม่เดา (ให้คนเลือก)
export function matchShop(readName, { catalog = [], learned = [] } = {}) {
  const read = shopKey(readName);
  if (read.length < 3) return null;
  const memory = learned.find(row => shopKey(row.shop_name_read) === read && SHOP_KEY_RE.test(String(row.supplier_key)));
  if (memory) return { supplier_key: memory.supplier_key, name: memory.supplier_name, how: 'learned' };
  let best = null; let tie = false;
  for (const shop of catalog) {
    let score = 0;
    for (const name of shopNames(shop.name)) {
      if (name === read) score = Math.max(score, 100);
      else if (Math.min(name.length, read.length) >= 4 && (read.includes(name) || name.includes(read))) score = Math.max(score, 50 + Math.min(name.length, read.length));
    }
    if (!score) continue;
    if (!best || score > best.score) { best = { supplier_key: shop.supplier_key, name: shop.name, score }; tie = false; }
    else if (score === best.score && shop.supplier_key !== best.supplier_key) tie = true;
  }
  return best && !tie ? { supplier_key: best.supplier_key, name: best.name, how: 'name' } : null;
}

// การแก้จากฟอร์มตรวจ เฉพาะฟิลด์เหล่านี้; เงินต้องเป็นตัวเลข ≥ 0; บันทึก (saved) ต้องมีวันที่และยอดรวม
// supplier_key = เลือกร้านให้บิลที่ส่งมาทาง LINE (หรือเปลี่ยนร้าน)
// ---- ที่ลงของ (เจ้าของ 16 ธ.ค. 2569 "แบ่งเป็นแยกที่ลงของ 2 ที่ คันคลอง สันกำแพง พอเสร็จแล้วเป็น เลือกอีก 3 ที่ ผลิต หน้าร้าน ส่วนกลาง")
// รายการตายตัวของวางบิลเท่านั้น ไม่ผูกกับตาราง branches/departments ของระบบสั่งของ (คนละความหมาย) · บิลเก่า/บิล LINE = NULL "ยังไม่ระบุ"
// ที่เดียว (drop_place/drop_section) เป็นการจัดกลุ่ม ไม่ใช่เรื่องเงิน: ไม่กันบันทึก ไม่กัน AI บันทึกเอง ไม่ใช่คำเตือน และไม่ล็อกตามเครื่องหมายจ่าย
// แบ่งหลายที่ (drop_split, เจ้าของ 16 ธ.ค. 2569 "ใน 1 บิลสินค้าเก็บหลายที่" เลือก "แบ่งยอดในบิลเดียว") เป็นเรื่องเงิน: ยอดของทุกที่ต้องรวมเท่ายอดบิล
// ไม่งั้นบันทึกไม่ได้ (SPLIT_SUM) และ AI บันทึกเองไม่ได้ (คำเตือน SPLIT_PENDING / SPLIT_SUM) · ไม่ล็อกตามเครื่องหมายจ่าย (จัดใหม่ได้ แต่ต้องรวมเท่ายอดที่ล็อก)
export const DROP_PLACES = Object.freeze({ kk: 'คันคลอง', sk: 'สันกำแพง' });
export const DROP_SECTIONS = Object.freeze({ production: 'ผลิต', front: 'หน้าร้าน', central: 'ส่วนกลาง' });
export const DROP_NONE = 'none'; // ตัวกรอง "ยังไม่ระบุ"
const inList = (list, value) => typeof value === 'string' && Object.hasOwn(list, value); // ข้อความเท่านั้น (['kk'] ไม่ใช่ 'kk')
// ส่งมาคู่กันเสมอ: ไม่ส่งทั้งคู่ = ไม่แก้ ({}), null/null = ล้าง, ที่ + ส่วน ที่ถูกต้อง = ตั้ง · อย่างอื่น (มีแค่ช่องเดียว ค่านอกรายการ) = ผิด
export function dropFromBody(body = {}) {
  const hasPlace = 'drop_place' in body, hasSection = 'drop_section' in body;
  if (!hasPlace && !hasSection) return {};
  const place = body.drop_place ?? null, section = body.drop_section ?? null;
  if (place === null && section === null && hasPlace && hasSection) return { drop_place: null, drop_section: null };
  if (!hasPlace || !hasSection || !inList(DROP_PLACES, place) || !inList(DROP_SECTIONS, section)) {
    fail('ที่ลงของต้องเลือกครบทั้ง 2 ขั้น (คันคลอง/สันกำแพง แล้ว ผลิต/หน้าร้าน/ส่วนกลาง) หรือไม่ระบุทั้งคู่');
  }
  return { drop_place: place, drop_section: section };
}

// ---- แบ่งหลายที่: แถว { place, section, amount } 2–6 แถว (6 = ทุกคู่ที่ × ส่วน) · คู่ที่+ส่วนห้ามซ้ำ · amount = null (ยังไม่ใส่) หรือ 0.01–99,999,999.99 ทศนิยมไม่เกิน 2 ตำแหน่ง
export const SPLIT_MIN = 2;
export const SPLIT_MAX = 6;
export const SPLIT_AMOUNT_MAX = 99999999.99;
const satang = value => Math.round(Number(value) * 100);
const splitAmount = value => {
  if (value === null || value === undefined) return null;
  const number = typeof value === 'number' ? value : typeof value === 'string' && /^\d{1,8}(\.\d{1,2})?$/.test(value.trim()) ? Number(value.trim()) : NaN;
  if (!Number.isFinite(number) || number <= 0 || number > SPLIT_AMOUNT_MAX || Math.abs(number * 100 - Math.round(number * 100)) > 1e-6) {
    fail('ยอดของแต่ละที่ต้องมากกว่า 0 ไม่เกิน 99,999,999.99 และทศนิยมไม่เกิน 2 ตำแหน่ง (หรือเว้นว่างไว้ก่อน)');
  }
  return Math.round(number * 100) / 100;
};
// ค่าที่ส่งมา (body.drop_split) → แถวที่ถูกต้อง หรือโยน VALIDATION_FAILED
export function splitFromValue(value) {
  if (!Array.isArray(value) || value.length < SPLIT_MIN || value.length > SPLIT_MAX) fail(`แบ่งหลายที่ต้องมี ${SPLIT_MIN}–${SPLIT_MAX} ที่ (ที่เดียวให้เลือกที่ลงของแบบปกติ)`);
  const seen = new Set();
  return value.map(row => {
    if (!row || typeof row !== 'object' || Array.isArray(row) || Object.keys(row).some(key => !['place', 'section', 'amount'].includes(key))) fail('แถวของแบ่งหลายที่ไม่ถูกต้อง');
    if (!inList(DROP_PLACES, row.place) || !inList(DROP_SECTIONS, row.section)) fail('แบ่งหลายที่: แต่ละแถวต้องเลือกที่ (คันคลอง/สันกำแพง) และส่วน (ผลิต/หน้าร้าน/ส่วนกลาง)');
    const key = `${row.place}:${row.section}`;
    if (seen.has(key)) fail(`แบ่งหลายที่: ${DROP_PLACES[row.place]}–${DROP_SECTIONS[row.section]} ซ้ำกัน`);
    seen.add(key);
    return { place: row.place, section: row.section, amount: splitAmount(row.amount) };
  });
}
// อ่านจากฐาน (ไม่โยน): JSON ที่เสีย/ว่าง = ไม่แบ่ง · ใช้ทั้ง drop_split (แถวแล้ว) และ drop_split_json (ข้อความจากฐาน)
export function readSplit(row) {
  let value = row?.drop_split;
  if (value === undefined && typeof row?.drop_split_json === 'string') { try { value = JSON.parse(row.drop_split_json); } catch { value = null; } }
  if (!Array.isArray(value)) return null;
  const rows = value.filter(item => item && inList(DROP_PLACES, item.place) && inList(DROP_SECTIONS, item.section))
    .map(item => ({ place: item.place, section: item.section, amount: hasMoney(item.amount) ? Math.round(Number(item.amount) * 100) / 100 : null }));
  return rows.length ? rows : null;
}
// ช่องที่ลงของจาก body ทั้งสองแบบ (ใช้ทั้งตอนสร้างและตอนแก้):
// drop_split = [แถว] → ตั้งแบ่งหลายที่ + ล้างที่เดียว (ส่งที่เดียวที่ไม่ใช่ null มาด้วย = ผิด) · drop_split = null → ล้างแบ่ง (ที่เดียวไม่แตะ เว้นแต่ส่งมาด้วย)
// ไม่ส่ง drop_split: ที่เดียวที่ถูกต้อง = ตั้งที่เดียว + ล้างแบ่ง (แก้หลายบิลพร้อมกันบนคอมพึ่งข้อนี้) · null/null = ล้างที่เดียวเท่านั้น ไม่ล้างแบ่ง
// (หน้าเก่าที่ค้างในเครื่องส่ง null/null มากับทุกครั้งที่บันทึก ต้องไม่ทำให้แบ่งหลายที่หาย)
export function dropEditsFromBody(body = {}) {
  const single = dropFromBody(body);
  if (!('drop_split' in body)) return single.drop_place ? { ...single, drop_split: null } : single;
  if (body.drop_split === null) return { ...single, drop_split: null };
  if (single.drop_place || single.drop_section) fail('เลือกได้อย่างเดียว: ที่ลงของที่เดียว หรือแบ่งหลายที่');
  return { drop_place: null, drop_section: null, drop_split: splitFromValue(body.drop_split) };
}
// ยอดของบิลที่แบ่งหลายที่เทียบยอดบิล (เทียบเป็นสตางค์): none = ไม่แบ่ง · pending = ยังใส่ยอดไม่ครบ · diff = รวมไม่เท่า · ok = ครบ
export function splitCheck(split, total) {
  if (!Array.isArray(split) || !split.length) return { state: 'none' };
  const filled = split.filter(row => hasMoney(row.amount));
  const sum = filled.reduce((acc, row) => acc + satang(row.amount), 0) / 100;
  if (filled.length < split.length) return { state: 'pending', sum, missing: split.length - filled.length };
  if (!hasMoney(total)) return { state: 'pending', sum, missing: 0 };
  const diff = (satang(total) - satang(sum)) / 100;
  return { state: diff === 0 ? 'ok' : 'diff', sum, diff };
}
const splitGap = diff => (diff > 0 ? `ขาด ${bahtText(diff)}` : `เกิน ${bahtText(-diff)}`);
// ข้อความเมื่อบันทึกไม่ได้ ('' = บันทึกได้) · ใช้ทุกทางที่ทำให้บิลเป็น "บันทึกแล้ว" (แก้ กู้คืน)
export function splitSaveProblem(split, total) {
  const check = splitCheck(split, total);
  if (check.state === 'pending') return `แบ่งหลายที่ยังใส่ยอดไม่ครบทุกที่ (ใส่แล้ว ${bahtText(check.sum)}${hasMoney(total) ? ` จากยอดบิล ${bahtText(total)}` : ''}) ใส่ยอดให้ครบก่อนบันทึก`;
  if (check.state === 'diff') return `ยอดแบ่งหลายที่รวม ${bahtText(check.sum)} ไม่เท่ายอดบิล ${bahtText(total)} (${splitGap(check.diff)}) แก้ให้เท่ากันก่อนบันทึก`;
  return '';
}
// ตัวกรองของ /summary /bills /round: drop_place = kk|sk|none · drop_section = production|front|central|none (ไม่ส่ง = ทุกที่)
export function dropQuery(query = {}) {
  const out = {};
  for (const [key, list] of [['drop_place', DROP_PLACES], ['drop_section', DROP_SECTIONS]]) {
    const value = query[key];
    if (value === undefined || value === '') continue;
    if (value !== DROP_NONE && !inList(list, value)) fail('ตัวกรองที่ลงของไม่ถูกต้อง');
    out[key] = value;
  }
  return out;
}
const filterOn = filter => Boolean(filter?.drop_place || filter?.drop_section);
// แถวของบิลแบ่งหลายที่ที่ตรงตัวกรอง: ที่และส่วนต้องตรงในแถวเดียวกัน · none ไม่ตรงแถวไหนเลย (ทุกแถวมีที่และส่วน)
const splitRowMatches = (item, filter) => (!filter.drop_place || item.place === filter.drop_place) && (!filter.drop_section || item.section === filter.drop_section);
// กติกาเดียวของตัวกรองที่ลงของ (ใช้ทั้ง /summary /bills /round): ที่เดียว = เหมือนเดิม · แบ่งหลายที่ = มีอย่างน้อยหนึ่งแถวตรง
// none = ไม่มีที่เดียวและไม่ได้แบ่ง
export const dropMatches = (row, filter = {}) => {
  const split = readSplit(row);
  if (split) return !filterOn(filter) || split.some(item => splitRowMatches(item, filter));
  return ['drop_place', 'drop_section'].every(key => !filter[key] || (filter[key] === DROP_NONE ? !row[key] : row[key] === filter[key]));
};
// ส่วนของบิลภายใต้ตัวกรอง: ไม่กรอง/ที่เดียว = ยอดบิล · แบ่งหลายที่ = ผลรวมแถวที่ตรง (ยังมีแถวที่ตรงแต่ไม่ใส่ยอด = null) · ไม่ตรง = null
export function dropPortion(row, filter = {}) {
  const total = hasMoney(row?.total) ? Math.round(Number(row.total) * 100) / 100 : null;
  const split = readSplit(row);
  if (!filterOn(filter) || !split) return total;
  const hits = split.filter(item => splitRowMatches(item, filter));
  if (!hits.length || hits.some(item => item.amount === null)) return null;
  return hits.reduce((acc, item) => acc + satang(item.amount), 0) / 100;
}
// แถวที่ผ่านตัวกรอง พร้อมยอดเป็น "ส่วนของที่นี้" (total = ส่วน, drop_split = เฉพาะแถวที่ตรง) ให้ summarize/placeSplit นับเงินส่วนนั้นเท่านั้น
// ไม่ตรง = null · ไม่กรอง = แถวเดิม (ยอดเต็ม)
export function dropNarrow(row, filter = {}) {
  if (!dropMatches(row, filter)) return null;
  const split = readSplit(row);
  if (!filterOn(filter) || !split) return row;
  return { ...row, total: dropPortion(row, filter), drop_split: split.filter(item => splitRowMatches(item, filter)) };
}
// เงื่อนไข SQL ของตัวกรอง: ดึงชุดที่ใหญ่กว่า (บิลที่แบ่งหลายที่ทุกใบ) แล้วตัดสินใน JS ด้วย dropMatches ชุดเดียว
// none ทั้งสองแบบตัดในฐานได้ตรงๆ (บิลแบ่งหลายที่ไม่มีวันเป็น none) · prefix = 'b.' สำหรับคำสั่งที่ใช้ชื่อตาราง b
export function dropSql(filter = {}, prefix = '') {
  const parts = [], params = [];
  let none = false;
  for (const key of ['drop_place', 'drop_section']) {
    if (!filter[key]) continue;
    if (filter[key] === DROP_NONE) { parts.push(`${prefix}${key} IS NULL`); none = true; } else { parts.push(`${prefix}${key} = ?`); params.push(filter[key]); }
  }
  if (!parts.length) return { sql: '', params };
  if (none) return { sql: ` AND ${parts.join(' AND ')} AND ${prefix}drop_split_json IS NULL`, params };
  return { sql: ` AND ((${parts.join(' AND ')}) OR ${prefix}drop_split_json IS NOT NULL)`, params };
}
// ยอดแยกที่ลงของ × ส่วน (นับแบบเดียวกับ summarize: บันทึกแล้วนับยอด ร่างนับแยก) · ทุกช่องมีเสมอ (ศูนย์ก็มี) · none = ยังไม่ระบุ
// บิลแบ่งหลายที่: ยอดของแต่ละแถวเข้าช่องที่และช่องที่ × ส่วนของแถวนั้น — เงินบวกกันได้ (kk + sk + none = ยอดรวม)
// จำนวนบิล: บิลแบ่งหลายที่นับ 1 ในทุกช่องที่มันแตะ (ช่องละครั้ง) จึงจำนวนบิลของแต่ละที่บวกกันอาจมากกว่าจำนวนบิลทั้งหมด · ร่างนับ draft_count แบบเดียวกัน ไม่นับเงิน
export function placeSplit(rows = []) {
  const blank = () => ({ total: 0, bill_count: 0, draft_count: 0 });
  const out = {};
  for (const place of [...Object.keys(DROP_PLACES), DROP_NONE]) {
    out[place] = { ...blank(), sections: Object.fromEntries([...(place === DROP_NONE ? [] : Object.keys(DROP_SECTIONS)), DROP_NONE].map(key => [key, blank()])) };
  }
  const count = (cell, row) => { if (row.status === 'draft') cell.draft_count += 1; else cell.bill_count += 1; };
  const money = (cell, row, amount) => { if (row.status !== 'draft' && hasMoney(amount)) cell.total = Math.round((cell.total + Number(amount)) * 100) / 100; };
  for (const row of rows) {
    if (row.status === 'void') continue;
    const split = readSplit(row);
    if (split) {
      const places = new Set();
      for (const item of split) {
        const cell = out[item.place].sections[item.section];
        count(cell, row); money(cell, row, item.amount); money(out[item.place], row, item.amount);
        if (!places.has(item.place)) { places.add(item.place); count(out[item.place], row); }
      }
      continue;
    }
    const place = inList(DROP_PLACES, row.drop_place) ? row.drop_place : DROP_NONE;
    const section = place !== DROP_NONE && inList(DROP_SECTIONS, row.drop_section) ? row.drop_section : DROP_NONE;
    for (const cell of [out[place], out[place].sections[section]]) { count(cell, row); money(cell, row, row.total); }
  }
  return out;
}

export function editsFromBody(body = {}, { today } = {}) {
  const allowed = ['doc_ref', 'doc_date', 'total', 'note', 'status', 'supplier_key', 'drop_place', 'drop_section', 'drop_split'];
  if (!body || typeof body !== 'object' || Array.isArray(body)) fail('รูปแบบข้อมูลไม่ถูกต้อง');
  if (Object.keys(body).some(key => !allowed.includes(key))) fail('มีฟิลด์ที่ไม่รองรับ');
  const edits = { ...dropEditsFromBody(body) };
  if ('supplier_key' in body) {
    if (typeof body.supplier_key !== 'string' || !SHOP_KEY_RE.test(body.supplier_key)) fail('รหัสร้านไม่ถูกต้อง');
    edits.supplier_key = body.supplier_key;
  }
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
// จ่ายแล้ว / ค้างจ่าย (15 ธ.ค. 2569): แยกยอดของบิลที่บันทึกแล้วตามเครื่องหมายจ่าย (row.paid) — ช่องเดิมไม่เปลี่ยน มีแต่ช่องใหม่ต่อท้าย
const add = (a, b) => Math.round((a + b) * 100) / 100;
export function summarize(rows = []) {
  const shops = new Map();
  let total = 0, bills = 0, drafts = 0, paidTotal = 0, unpaidTotal = 0, paidCount = 0, unpaidCount = 0;
  for (const row of rows) {
    if (row.status === 'void') continue;
    const shop = shops.get(row.supplier_key) || { supplier_key: row.supplier_key, supplier_name: row.supplier_name, bill_count: 0, draft_count: 0, total: 0,
      paid_total: 0, unpaid_total: 0, paid_count: 0, unpaid_count: 0 };
    if (row.status === 'draft') { shop.draft_count += 1; drafts += 1; }
    else {
      shop.bill_count += 1; bills += 1;
      const paid = Number(row.paid) === 1 || row.paid === true;
      if (paid) { shop.paid_count += 1; paidCount += 1; } else { shop.unpaid_count += 1; unpaidCount += 1; }
      if (row.total !== null && row.total !== undefined) {
        const value = Number(row.total);
        shop.total = add(shop.total, value);
        total = add(total, value);
        if (paid) { shop.paid_total = add(shop.paid_total, value); paidTotal = add(paidTotal, value); }
        else { shop.unpaid_total = add(shop.unpaid_total, value); unpaidTotal = add(unpaidTotal, value); }
      }
    }
    shops.set(row.supplier_key, shop);
  }
  return { shops: [...shops.values()].sort((a, b) => b.total - a.total || a.supplier_name.localeCompare(b.supplier_name, 'th')), total, bill_count: bills, draft_count: drafts,
    paid_total: paidTotal, unpaid_total: unpaidTotal, paid_count: paidCount, unpaid_count: unpaidCount };
}

// ---- รอบวางบิลของร้าน (นักบัญชีขอ 16 ธ.ค. 2569 ผ่านเจ้าของ): บางร้านวางบิลเดือนละครั้ง (1–สิ้นเดือน) ไม่ใช่ 1–15 / 16–สิ้นเดือน
// 'half' = เดือนละ 2 รอบ (ค่าเริ่มต้น ร้านที่ไม่ได้ตั้ง และบิลที่ยังไม่รู้ร้าน) · 'month' = เดือนละครั้ง นับทั้งเดือนในรอบ 16–สิ้นเดือน (จ่ายวันที่ 5 เดือนถัดไป)
// รอบ 1–15: บิลของร้านเดือนละครั้งไม่นับในรอบ แยกเป็น deferred (ยอดสะสม รอนับรอบ 16–สิ้นเดือน) ไม่ให้เงินหายเงียบ
// คิดจากค่าที่ตั้งตอนนี้เสมอ (ไม่เก็บสำเนาของรอบเก่า): เปลี่ยนค่า = รอบเก่าที่เปิดดูใหม่คิดตามค่าใหม่
export const CYCLES = Object.freeze(['half', 'month']);
const ROUND_KEY = /^(20\d{2})-(0[1-9]|1[0-2])-([12])$/;
const pad = value => String(value).padStart(2, '0');
// 'YYYY-MM-1' = รอบ 1–15 (จ่ายวันที่ 20 เดือนเดียวกัน) · 'YYYY-MM-2' = รอบ 16–สิ้นเดือน (จ่ายวันที่ 5 เดือนถัดไป ธ.ค. → ม.ค. ปีหน้า)
export function roundOfKey(key) {
  const match = typeof key === 'string' ? ROUND_KEY.exec(key) : null;
  if (!match) return null;
  const y = Number(match[1]), m = Number(match[2]), half = Number(match[3]);
  const month = `${y}-${pad(m)}`;
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const monthFrom = `${month}-01`, monthTo = `${month}-${pad(last)}`;
  return { key, half, month, month_from: monthFrom, month_to: monthTo,
    from: half === 1 ? monthFrom : `${month}-16`, to: half === 1 ? `${month}-15` : monthTo,
    pay: half === 1 ? `${month}-20` : m === 12 ? `${y + 1}-01-05` : `${y}-${pad(m + 1)}-05`,
    // ช่วงที่ต้องอ่านจากฐาน: รอบ 1 อ่าน 1–15 (แยกร้านเดือนละครั้งออก) · รอบ 2 อ่านทั้งเดือน (ร้านเดือนละครั้งนับ 1–สิ้นเดือน)
    scan_from: monthFrom, scan_to: half === 1 ? `${month}-15` : monthTo };
}
export const isMonthly = row => row?.cycle === 'month' && !isPendingShop(row?.supplier_key);
// แถว (doc_date เป็นข้อความ YYYY-MM-DD, cycle ของร้านตอนนี้) → { counted: นับในรอบ, deferred: ร้านเดือนละครั้งที่รอนับรอบ 16–สิ้นเดือน }
export function splitRound(rows = [], round) {
  const counted = [], deferred = [];
  for (const row of rows) {
    const date = row.doc_date;
    if (typeof date !== 'string' || date < round.scan_from || date > round.scan_to) continue;
    if (round.half === 1) (isMonthly(row) ? deferred : counted).push(row);
    else if (date >= round.from || isMonthly(row)) counted.push(row);
  }
  return { counted, deferred };
}

// ---- จ่ายแล้ว / ยังไม่จ่าย (เจ้าของ 15 ธ.ค. 2569): เครื่องหมายในบัญชีเท่านั้น ระบบไม่ได้โอนหรือจ่ายเงินเอง
export const PAY_METHODS = ['transfer', 'cash', 'cheque', 'other'];
export const PAID_NOTE_MAX = 255;
// วันที่จ่าย: วันจริง ไม่เกินวันนี้ (กรุงเทพ) ย้อนได้ไม่เกิน 400 วัน (เท่ากับวันที่บนบิล) · วิธีจ่าย 1 ใน 4 · หมายเหตุไม่เกิน 255 ตัว
export function payFromBody(body = {}, { today } = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) fail('รูปแบบข้อมูลไม่ถูกต้อง');
  if (Object.keys(body).some(key => !['paid_at', 'method', 'note'].includes(key))) fail('มีฟิลด์ที่ไม่รองรับ');
  if (!validDate(body.paid_at)) fail('วันที่จ่ายไม่ถูกต้อง');
  if (!billDateInRange(body.paid_at, today)) fail(`วันที่จ่ายต้องไม่เกินวันนี้ และย้อนได้ไม่เกิน ${MAX_BACK_DAYS} วัน`);
  if (!PAY_METHODS.includes(body.method)) fail('เลือกวิธีจ่าย: โอน เงินสด เช็ค หรืออื่นๆ');
  if (body.note !== undefined && body.note !== null && typeof body.note !== 'string') fail('หมายเหตุการจ่ายไม่ถูกต้อง');
  const clean = String(body.note ?? '').normalize('NFC').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (clean.length > PAID_NOTE_MAX) fail(`หมายเหตุการจ่ายยาวได้ไม่เกิน ${PAID_NOTE_MAX} ตัวอักษร`);
  return { paid_at: body.paid_at, method: body.method, note: clean || null };
}
// บิลที่ทำเครื่องหมายจ่ายแล้ว: แก้ยอด ร้าน วันที่บนบิล หรือย้ายกลับเป็นร่างไม่ได้ (ยอดที่จ่ายไปจะไม่ตรง) — เลขที่บิลและหมายเหตุแก้ได้
// edits = ผลของ editsFromBody (ส่งค่าเดิมมาซ้ำไม่นับว่าแก้) · คืนชื่อช่องที่ติดล็อก ([] = แก้ได้)
export function paidLockedFields(bill, edits = {}) {
  const out = [];
  if ('total' in edits) {
    const before = bill.total === null || bill.total === undefined ? null : Number(bill.total);
    if (edits.total === null ? before !== null : before === null || Math.abs(before - edits.total) >= 0.005) out.push('ยอดรวม');
  }
  if (edits.supplier_key && edits.supplier_key !== bill.supplier_key) out.push('ร้าน');
  if ('doc_date' in edits && edits.doc_date !== bill.doc_date) out.push('วันที่บนบิล');
  if ('status' in edits && edits.status !== 'saved') out.push('สถานะ (ย้ายกลับเป็นร่าง)');
  return out;
}
export const paidLockMessage = fields => `บิลนี้ทำเครื่องหมายจ่ายแล้ว แก้${fields.join(' ')}ไม่ได้ ยกเลิกจ่ายก่อนแล้วค่อยแก้`;
