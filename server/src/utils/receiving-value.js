// คำนวณด้วยจำนวนเต็มทั้งจำนวนสินค้าและเงิน ปัด half-up ที่ขอบเขตสตางค์
export function scaledInteger(value, places = 2) {
  const text = String(value ?? '').trim().replaceAll(',', '');
  if (!/^\d+(\.\d+)?$/.test(text)) throw new Error('กรอกตัวเลขตั้งแต่ 0 ขึ้นไป');
  const [whole, fraction = ''] = text.split('.');
  const padded = fraction.padEnd(places + 1, '0');
  const result = BigInt(whole) * 10n ** BigInt(places)
    + BigInt(padded.slice(0, places) || '0') + (padded[places] >= '5' ? 1n : 0n);
  if (result > 99999999999999n) throw new Error('ตัวเลขสูงเกินกำหนด');
  return result;
}
export function decimalString(value) {
  const number = BigInt(value);
  const sign = number < 0n ? '-' : '';
  const absolute = number < 0n ? -number : number;
  return `${sign}${absolute / 100n}.${String(absolute % 100n).padStart(2, '0')}`;
}
// Bill unit -> base unit (docs/receiving-documents-api.md "Stock integration B"): counts and received
// quantities are base units, `quantity_billed`/`unit_price` are in the bill's unit, and
// `unit_multiplier` (DECIMAL 4 places) is base units per bill unit. Missing/invalid = 1.
export function multiplierScaled(line) {
  const text = String(line?.unit_multiplier ?? '').trim();
  if (!/^\d+(\.\d+)?$/.test(text)) return 10000n;
  const scaled = scaledInteger(text, 4);
  return scaled > 0n ? scaled : 10000n;
}
// Billed quantity in base-unit hundredths (half-up), or null when the bill has no quantity.
export function billedBaseQuantity(line) {
  if (line?.quantity_billed === '' || line?.quantity_billed == null) return null;
  return (scaledInteger(line.quantity_billed) * multiplierScaled(line) + 5000n) / 10000n;
}
// Base-unit quantity (hundredths) x bill-unit price (6 places) / multiplier -> satang, rounded once.
export function baseUnitValue(quantity, price, multiplier = 10000n) {
  const divisor = multiplier * 1000000n;
  return (quantity * price * 10000n + divisor / 2n) / divisor;
}
export const moneyString = (value) => value === '' || value == null ? null : decimalString(scaledInteger(value));
export function lineAmount(line) {
  if (line.amount !== '' && line.amount != null) return scaledInteger(line.amount);
  if (line.unit_price === '' || line.unit_price == null) return 0n;
  const quantity = scaledInteger(line.quantity_billed === '' || line.quantity_billed == null
    ? line.quantity_received ?? '0' : line.quantity_billed);
  // ราคาใน API อาจมี 6 ตำแหน่ง คงความละเอียดก่อนปัดยอดบรรทัด
  const price = scaledInteger(line.unit_price, 6);
  return (quantity * price + 500000n) / 1000000n;
}


const present = value => value != null && value !== '';

// Known bill value + explained adjustments = known received value. Unknown
// prices stay separate, so a missing bill row cannot hide a known shortage.
export function reviewLedger(doc) {
  let billedLines = 0n;
  const adjustments = [], pendingPrices = [];
  for (const line of doc.lines) {
    const quantity = scaledInteger(line.quantity_received ?? 0);
    // Compare and value in base units: billed x multiplier vs received, price / multiplier.
    const billed = billedBaseQuantity(line);
    const hasPrice = present(line.unit_price);
    // Missing-bill rows contribute no value to the supplier's bill.
    const outsideBill = ['missing_bill', 'not_received'].includes(line.review_decision) || billed === null;
    const amount = outsideBill ? 0n : lineAmount(line);
    billedLines += amount;
    let received = 0n;
    if (quantity === 0n) received = 0n;
    else if (hasPrice) received = baseUnitValue(quantity, scaledInteger(line.unit_price, 6), multiplierScaled(line));
    else if (!outsideBill && present(line.amount) && (billed === quantity || scaledInteger(line.amount) === 0n)) received = amount;
    else if (!outsideBill && billed > 0n && present(line.amount)) received = (amount * quantity + billed / 2n) / billed;
    else {
      pendingPrices.push({ id: line.id, name: line.product_name, quantity: line.quantity_received, unit: line.unit_text, outsideBill });
      // Unpriced billed goods remain in the bill baseline until pricing is known.
      received = amount;
    }
    if (received !== amount) adjustments.push({ id: line.id, name: line.product_name, amount: received - amount,
      reason: quantity === 0n ? 'ไม่รับ / คืนร้าน' : outsideBill ? 'รับของไม่มีในบิล (ทราบราคา)' : quantity < billed ? 'หักขาดจากบิล' : quantity > billed ? 'รับเกินบิล' : 'ส่วนต่างราคากับยอดบรรทัด' });
  }
  const discount = scaledInteger(doc.discount || 0), vat = scaledInteger(doc.vat || 0);
  const net = billedLines - discount + vat;
  const hasBillTotal = present(doc.total);
  const bill = hasBillTotal ? scaledInteger(doc.total) : net;
  // Keep header/line mismatches explicit instead of silently changing the bill.
  const reconciliation = net - bill;
  const decisionAdjustment = adjustments.reduce((sum, row) => sum + row.amount, 0n);
  const adjustment = decisionAdjustment + reconciliation;
  return { bill, hasBillTotal, billedLines, net, discount, vat, adjustments, decisionAdjustment,
    reconciliation, adjustment, received: billedLines + decisionAdjustment, receivedNet: bill + adjustment, pendingPrices, missingPrice: pendingPrices.length > 0 };
}
