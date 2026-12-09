import { scaledInteger, decimalString } from './receiving-utils.js';
import { billedBaseQuantity } from '../../../../server/src/utils/receiving-value.js';
import { lineErrors, normalizeNumberEntry, numberError } from './receiving-validation.js';
import { normalizeReceivingUnit } from './receiving-status.js';
import { receivingOrderLinked } from './receiving-phase.js';

export function initialReviewStep(doc) {
  if (doc.status !== 'draft') return 'summary';
  if (doc.kind === 'manual_receipt') return doc.counted_complete_at ? 'summary' : 'count';
  return doc.counted_complete_at ? 'compare' : 'images';
}
export function validCount(value) {
  try { return /^\d+(?:\.\d{1,2})?$/.test(String(value ?? '').trim()) && scaledInteger(value) <= 9999999999n; }
  catch { return false; }
}
// A typed (non-empty) count the field rejects, e.g. three decimals. Empty is "not counted yet", not an error.
export function countEntryError(value) {
  const text = normalizeNumberEntry(String(value ?? '').trim());
  return text ? numberError(text, 'quantity_received') : '';
}
// First count row whose typed value cannot be saved: the footer points at it instead of "N left to count".
export function countProblem(lines, counts) {
  for (const line of lines) {
    const reason = countEntryError(counts[line.id]);
    if (reason) return { line, id: `count-${line.id}`, reason };
  }
  return null;
}
export function billAlias(line, doc) {
  const raw = String(line.bill_text || '').trim();
  return raw && raw !== '—' && raw !== String(line.product_name || '').trim() &&
    (doc ? doc.ocr?.status === 'done' : line.quantity_billed != null && line.quantity_billed !== '') ? raw : '';
}
// P8: a follow-up delivery is compared with what is still outstanding (ordered - previous receipts).
// `previously_received_quantity` is only sent by the server after the blind count is complete.
export function partialDelivery(line) {
  try {
    if (line.quantity_ordered == null || line.quantity_ordered === '') return null;
    if (line.previously_received_quantity == null || line.previously_received_quantity === '') return null;
    const ordered = scaledInteger(line.quantity_ordered), previous = scaledInteger(line.previously_received_quantity);
    const current = scaledInteger(line.quantity_received ?? 0);
    if (previous <= 0n) return null;
    const remaining = ordered > previous ? ordered - previous : 0n;
    const outstanding = remaining - current;
    return { ordered, previous, current, remaining, outstanding,
      remainingText: decimalString(remaining), outstandingText: decimalString(outstanding > 0n ? outstanding : -outstanding) };
  } catch { return null; }
}
export function partialDeliveryText(line) {
  const info = partialDelivery(line);
  if (!info) return '';
  const unit = line.ordered_unit || line.unit_text || '';
  const tail = info.outstanding > 0n ? `ยังขาด ${qtyText(info.outstandingText)}${unit ? ` ${unit}` : ''}`
    : info.outstanding === 0n ? 'ครบแล้ว' : `เกิน ${qtyText(info.outstandingText)}${unit ? ` ${unit}` : ''}`;
  return `สั่ง ${qtyText(line.quantity_ordered)} · รับก่อนหน้า ${qtyText(line.previously_received_quantity)} · ครั้งนี้ ${qtyText(line.quantity_received)} · ${tail}`;
}
export function orderDifference(line) {
  try {
    if (line.quantity_ordered == null || line.quantity_ordered === '') return '';
    const partial = partialDelivery(line);
    const delta = partial ? partial.remaining - partial.current : scaledInteger(line.quantity_ordered) - scaledInteger(line.quantity_received);
    return delta === 0n ? '' : `${delta > 0n ? 'ขาด' : 'เกิน'}จาก${partial ? 'ยอดค้างรับ' : 'ใบสั่ง'} ${qtyText(decimalString(delta > 0n ? delta : -delta))} ${line.ordered_unit || line.unit_text || ''}`;
  } catch { return ''; }
}
export function rowDecision(line, doc) {
  try {
  if (line.counted_quantity === null && !line._countConfirmed) return { kind: 'invalid', invalid: true, label: 'กรอกจำนวนหลังเปิดบิล', action: 'ตรวจข้อมูลก่อนรับ' };
  if (!validCount(line.quantity_received)) return { kind: 'invalid', invalid: true, label: countEntryError(line.quantity_received) || 'กรอกจำนวนรับให้ครบ', action: 'ตรวจข้อมูลก่อนรับ' };
  if (doc?.kind === 'bill' && doc.ocr?.status !== 'done' && !line.bill_entered_manually && !line._billEntered) return { kind: 'waiting_bill', invalid: true, label: 'รออ่านบิล', action: 'อ่านบิลหรือกรอกจำนวนบิลก่อน' };
  const hasQuantity = line.quantity_billed != null && line.quantity_billed !== '';
  if ((!hasQuantity || scaledInteger(line.quantity_billed) === 0n) && scaledInteger(line.quantity_received) === 0n && scaledInteger(line.counted_quantity ?? 0) === 0n) return { kind: 'not_delivered', label: 'ไม่ได้มาส่ง', action: 'ไม่ได้มาส่ง · ค้างตามใบสั่ง (ตามของ)' };
  if (!hasQuantity && doc?.ocr?.status !== 'done' && !['no_bill', 'manual_receipt'].includes(doc?.kind)) return { kind: 'waiting_bill', invalid: true, label: 'รออ่านบิล', action: 'อ่านบิลหรือกรอกจำนวนบิลก่อน' };
  if (!hasQuantity) return { kind: 'missing_bill', label: 'ไม่มีในบิล', action: `รับ ${qtyText(line.quantity_received)} ${line.unit_text || line.ordered_unit || 'หน่วย'} · ให้บัญชีขอบิลจากร้าน` };
  if (!line.product_id || line.match?.source === 'ai') return { kind: 'wrong_product', label: 'สินค้าไม่ตรง', action: 'ยืนยันสินค้าที่เลือกและรับ' };
  const counted = scaledInteger(line.quantity_received ?? 0);
  // Counts are base units; a pack bill line (2 แพ็ค ×12) is compared as 24.
  const delta = counted - billedBaseQuantity(line);
  const unitMismatch = line.unit_text && line.ordered_unit && normalizeReceivingUnit(line.unit_text) !== normalizeReceivingUnit(line.ordered_unit);
  if (unitMismatch) return { kind: 'wrong_product', label: 'ตรวจหน่วย', action: 'ยืนยันหน่วยและรับ' };
  if (delta < 0n) return { kind: 'short', label: 'ขาด (จากบิล)', action: `รับ ${qtyText(line.quantity_received)} ${line.unit_text || line.ordered_unit || 'หน่วย'} · แจ้งร้านขาด ${qtyText(decimalString(-delta))} ${line.unit_text || line.ordered_unit || 'หน่วย'}` };
  if (delta > 0n) return { kind: 'over', label: 'เกิน', action: `รับ ${qtyText(line.quantity_received)} เป็นของเกิน` };
  // A follow-up delivery is over the order when it exceeds what is still outstanding (ordered - previous receipts).
  const partial = partialDelivery(line);
  const overOrder = line.quantity_ordered != null && line.quantity_ordered !== '' && counted > (partial ? partial.remaining : scaledInteger(line.quantity_ordered));
  if (line.ordered_price != null && line.unit_price != null && line.unit_price !== '' && scaledInteger(line.ordered_price, 6) !== scaledInteger(line.unit_price, 6)) return { kind: 'price_review', label: `ตรง · ราคาไม่ตรง${overOrder ? ' · เกินใบสั่ง' : ''}`, action: overOrder ? `ยืนยันรับเกินใบสั่ง ${qtyText(line.quantity_received)} ${line.unit_text || line.ordered_unit || 'หน่วย'} และส่งตรวจราคา` : `รับ ${qtyText(line.quantity_received)} และส่งตรวจราคา` };
  if (overOrder) return { kind: 'over_order', label: 'ตรงบิล · เกินใบสั่ง', action: `ยืนยันรับเกินใบสั่ง ${qtyText(line.quantity_received)} ${line.unit_text || line.ordered_unit || 'หน่วย'}` };
  return { kind: 'accept', label: 'ตรง', action: `ยืนยันรับ ${qtyText(line.quantity_received)}` };
  } catch { return { kind: 'invalid', invalid: true, label: 'ตรวจจำนวนหรือราคา', action: 'ตรวจข้อมูลก่อนรับ' }; }
}
export { reviewLedger } from './review-ledger.js';
// Persisted decisions use the same wording in the app summary and accounting.
export function receiptDecisionText(line, { internal = false } = {}) {
  const unit = line.unit_text || line.ordered_unit || 'หน่วย';
  const received = qtyText(line.quantity_received);
  switch (line.review_decision) {
    case 'not_delivered': return 'ไม่ได้มาส่ง · ค้างตามใบสั่ง (ตามของ)';
    case 'over_order': return `ยืนยันรับเกินใบสั่ง ${received} ${unit}`;
    case 'not_received': return `ไม่รับ · คืนร้าน ${qtyText(line.counted_quantity)} ${unit} · ${line.return_status === 'collected' ? 'ร้านมารับแล้ว · รอหลักฐาน' : 'รอร้านมารับ'}`;
    case 'missing_bill': return internal ? `รับ ${received} ${unit}` : `รับ ${received} ${unit} · ให้บัญชีขอบิลจากร้าน`;
    case 'wrong_product': return `รับ ${received} ${unit} · ตรวจสินค้า/หน่วยแล้ว`;
    case 'price_review': return `รับ ${received} ${unit} · ให้บัญชีตรวจราคา`;
    case 'over': return `รับ ${received} เป็นของเกิน`;
    case 'accept': return `ยืนยันรับ ${received}`;
    case 'short': {
      try {
        const shortage = billedBaseQuantity(line) - scaledInteger(line.quantity_received);
        if (shortage > 0n) return `รับ ${received} ${unit} · แจ้งร้านขาด ${qtyText(decimalString(shortage))} ${unit}`;
      } catch { /* Legacy records can lack the original quantities. */ }
      return `รับ ${received} ${unit} · แจ้งร้านว่าขาด (ไม่ทราบส่วนต่าง)`;
    }
    default: return line.review_decision ? 'ตรวจข้อมูลการตัดสินใจ' : 'ยังไม่ตัดสินใจ';
  }
}
// Bill cell of a pack line: `×12 = 24 กระป๋อง` (the count is compared with the base-unit figure).
export function billUnitText(line) {
  try {
    const multiplier = Number(line.unit_multiplier);
    if (!(multiplier > 0) || multiplier === 1 || line.quantity_billed == null || line.quantity_billed === '') return line.unit_text || '';
    return `×${qtyText(String(multiplier))} = ${qtyText(decimalString(billedBaseQuantity(line)))} ${line.unit_text || ''}`.trim();
  } catch { return line.unit_text || ''; }
}
export const qtyText = value => {
  if (value == null || value === '') return '—';
  try {
    scaledInteger(value, 6);
    return String(value).trim().replaceAll(',', '').replace(/^0+(?=\d)/, '').replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
  } catch { return 'ตรวจค่า'; }
};

// A no-bill receipt compares the received quantity with the order. The automatic
// 'missing_bill' decision is a document-level bill request, not a line difference.
// 2026-12-09: a store buying what it stocks receives by the bill without an order (line.stock_purchase),
// and in phase 1 (receiving-phase.js, not linked to orders) no line has an order. There is no order to
// compare with, so such a line is never "ไม่ได้อยู่ในใบสั่ง"/"ไม่ตรงใบสั่ง".
export const purchaseWithoutOrder = line => (!receivingOrderLinked() || !!line.stock_purchase) && (line.quantity_ordered == null || line.quantity_ordered === '');
export function lineDiffersFromOrder(line) {
  if (purchaseWithoutOrder(line)) return !!line.review_decision && !['missing_bill', 'accept'].includes(line.review_decision);
  if (line.quantity_ordered == null || line.quantity_ordered === '') return true;
  const partial = partialDelivery(line);
  if (partial ? partial.outstanding !== 0n : Number(line.quantity_received) !== Number(line.quantity_ordered)) return true;
  return !!line.review_decision && !['missing_bill', 'accept'].includes(line.review_decision);
}
export function signSummaryText(doc) {
  const received = doc.lines.filter(line => Number(line.quantity_received) > 0).length;
  const head = `รับ ${received} จาก ${doc.lines.length} รายการ`;
  if (doc.kind === 'manual_receipt') {
    const compared = doc.lines.filter(line => !purchaseWithoutOrder(line));
    const differing = compared.filter(lineDiffersFromOrder).length;
    const orderText = compared.length ? ` · ${differing ? `${differing} รายการไม่ตรงใบสั่ง` : 'ตรงใบสั่งทุกรายการ'}` : '';
    return `${head}${orderText}${doc.internal_transfer ? '' : ' · ต้องขอบิล 1 ใบ'}`;
  }
  return `${head} · ${doc.lines.filter(line => line.review_decision !== 'accept').length} ข้อแตกต่าง`;
}

// A batch must never acknowledge a proposed alias or a unit conversion.
export function canBulkAccept(line, doc) {
  return !line.review_decision && !!line.product_id &&
    !['ai', 'alias', 'none'].includes(line.match?.source) &&
    !Object.values(lineErrors(line, doc.kind)).some(Boolean) &&
    (line.unit_multiplier == null || Number(line.unit_multiplier) === 1) &&
    rowDecision(line, doc).kind === 'accept';
}

// UI navigation only: validation and persisted decisions remain authoritative.
export function reviewBlocker(line, doc) {
  const errors = lineErrorsForReview(line, doc);
  if (!line.product_id || line.match?.source === 'ai') return { field: 'product', reason: 'จับคู่สินค้านี้ก่อน' };
  if (line.counted_quantity == null && !line._countConfirmed) return { field: 'quantity_received', reason: 'กรอกจำนวนที่ตรวจจริงหลังเปิดบิล' };
  if (errors) return errors;
  const decision = rowDecision(line, doc);
  if (decision.kind === 'waiting_bill') return { field: 'quantity_billed', reason: 'อ่านบิลหรือกรอกจำนวนบิลก่อน' };
  if (decision.kind === 'wrong_product') return { field: 'unit', reason: 'ตรวจหน่วยบิลกับใบสั่งก่อนรับ' };
  if (line.match?.source === 'alias') return { field: 'decision', reason: 'ตรวจการจับคู่จากชื่อย่อและยืนยันทีละรายการ' };
  return { field: 'decision', reason: decision.label === 'ตรง' ? 'ยืนยันรายการที่ตรวจตรงแล้ว' : decision.label };
}
function lineErrorsForReview(line, doc) {
  const errors = lineErrors(line, doc.kind);
  for (const field of ['quantity_received', 'quantity_billed', 'unit_price']) {
    if (errors[field]) return { field, reason: errors[field] };
  }
  return errors.amount ? { field: 'unit_price', reason: errors.amount } : null;
}

export function reviewMilestones(step, counted = false) {
  const current = step === 'images' ? counted ? 'compare' : 'count' : step;
  return [['count', 'นับ'], ['compare', 'ตรวจ'], ['summary', 'สรุป'], ['sign', 'เซ็น']]
    .map(([value, label]) => ({ value, label, current: value === current }));
}
