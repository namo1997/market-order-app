const cents = (value) => Math.round((Number(value || 0) + Number.EPSILON) * 100);

/**
 * Compare KTC's fee tax invoice with the fee the receipt shows. A line that is
 * part of a KTC settlement batch compares every invoice of the batch with the
 * batch fee, because a late swipe moves part of the fee to the next day's invoice.
 */
export const ktcEtaxInvoiceCheck = (line, lineFee) => {
  const invoice = line?.ktc_etax_invoice;
  if (!invoice) return null;
  if (line.settlement_batch_key && invoice.batch_total != null) {
    const total = Number(invoice.batch_total);
    return { label: 'ใบกำกับภาษีรอบรวม', total, matches: cents(total) === cents(line.settlement_batch_fee_amount) };
  }
  if (invoice.grand_total == null) return null;
  const total = Number(invoice.grand_total);
  return { label: 'ใบกำกับภาษี', total, matches: cents(total) === cents(lineFee) };
};
