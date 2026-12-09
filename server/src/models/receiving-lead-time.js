import { addDaysToDateKey, toBangkokDateKey } from '../utils/bangkok-date.js';
import { RECEIVING_SPLIT_BY_SUPPLIER_GROUP_IDS } from '../config/receiving-split-suppliers.js';

// Shop identity in the queue: `pg:<group>`; catch-all groups split per real supplier
// as `pg:<group>:sm:<supplier_master>` (see config/receiving-split-suppliers.js).
export const splitSupplierId = row => {
  const groupId = Number(row?.product_group_id);
  const supplierId = Number(row?.product_supplier_master_id);
  return RECEIVING_SPLIT_BY_SUPPLIER_GROUP_IDS.has(groupId) && Number.isInteger(supplierId) && supplierId > 0 ? supplierId : null;
};
export const queueSupplierKey = row => {
  if (!row?.product_group_id) return 'none';
  const supplierId = splitSupplierId(row);
  return `pg:${Number(row.product_group_id)}${supplierId ? `:sm:${supplierId}` : ''}`;
};

// Supplier lead time (admin setting, table receiving_supplier_leads keyed by the shop key above).
// Shared by the receiving queue (due date) and the nightly auto-receive job (order.model.js), so an
// item is never auto-received before the day its delivery is expected.
export const supplierLeadMap = (leads = []) => new Map(leads.map(row => [row.supplier_key, Number(row.lead_days)]));
// A split shop falls back to its group's lead time until one is set for the shop itself.
export const supplierLeadDays = (leadMap, supplierKey) =>
  leadMap.get(supplierKey) || leadMap.get(String(supplierKey).replace(/:sm:\d+$/, '')) || 0;
// Expected arrival = order date (Bangkok calendar day) + lead days; lead 0/unknown = the order date.
export const expectedArrival = (row, leadMap, fallbackDate = null) => {
  const lead_days = supplierLeadDays(leadMap, queueSupplierKey(row));
  const order_date = toBangkokDateKey(row?.order_date) || fallbackDate;
  return { lead_days, order_date, due_date: order_date ? addDaysToDateKey(order_date, lead_days) : null };
};
