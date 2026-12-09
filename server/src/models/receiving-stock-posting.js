// 2026-12-09 phase 1 (bill-only, config/receiving-phase.js): a receipt confirmed while receiving is not
// linked to orders posts no stock and touches no order; its confirm audit records order_link: false.
// Void and stock returns must then reverse nothing. Older confirmations (no flag) posted stock as before.
export async function confirmPostedStock(db, documentId) {
  const [audits] = await db.query("SELECT details_json FROM receiving_document_audits WHERE document_id=? AND action='confirm' ORDER BY id DESC LIMIT 1", [documentId]);
  if (!audits?.length) return true;
  try {
    const details = typeof audits[0].details_json === 'string' ? JSON.parse(audits[0].details_json || '{}') : audits[0].details_json || {};
    return details?.order_link !== false;
  } catch { return true; }
}
