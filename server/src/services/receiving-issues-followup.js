import { createHash } from 'node:crypto';
import { ensureIssueTables } from '../models/receiving-issues-schema.js';
import { ensureQueueTables } from '../models/receiving-queue-schema.js';
import { createIssue, history, locked, transaction } from '../models/receiving-issues-store.js';
import { discrepancies, stamp, iso, units, decimal } from '../models/receiving-issues-policy.js';
import { isInternalTransferDocument } from '../models/stock-source.model.js';
const system = {role:'super_admin',name:'ระบบติดตามปัญหา'};
// Freeze a single bill request per receipt; shortages/returns keep line keys.
export function groupBillRequests(candidates) {
  const requests = candidates.filter(issue => issue.type === 'wrong_item' && (issue.review_decision === 'missing_bill' || issue.note?.startsWith('ไม่มีในบิล')));
  if (!requests.length) return candidates;
  const items = [];
  for (const issue of [...requests].sort((a,b) => Number(a.line_id)-Number(b.line_id))) {
    const unit = issue.unit_text || 'หน่วย';
    const existing = items.find(item => item.product_name === issue.product_name && item.unit_text === unit);
    if (existing) existing.quantity = decimal(units(existing.quantity) + units(issue.quantity));
    else items.push({product_name:issue.product_name,quantity:issue.quantity,unit_text:unit});
  }
  const group = {type:'wrong_item',line_id:null,
    product_name:`ขอบิลเพิ่ม ${items.length} รายการ`,quantity:String(items.length),amount:null,
    request_items:items, unit_text:'รายการ', review_decision:'missing_bill',
    note:`ขอบิลเพิ่ม ${items.length} รายการ: ${items.map(item => `${item.product_name} ${item.quantity.replace(/\.00$/, '')} ${item.unit_text}`).join(', ')}`.slice(0,1000)};
  return candidates.flatMap(issue => issue === requests[0] ? [group] : requests.includes(issue) ? [] : [issue]);
}
// 2026-12-09: an internal transfer (withdrawal from our own store/kitchen) has no supplier bill, so it
// never asks accounting for one. Shortages/returns still become follow-ups.
export const isBillRequest = issue => issue.type === 'wrong_item' && (issue.review_decision === 'missing_bill' || issue.note?.startsWith('ไม่มีในบิล'));
export async function scanConfirmedIssues(db, documentId, now=new Date()) {
  await ensureIssueTables(db);
  const [docs]=await db.query('SELECT id,status FROM receiving_documents WHERE id=?',[documentId]);
  if(docs[0]?.status!=='confirmed') return;
  const [scanned]=await db.query('SELECT document_id FROM receiving_issue_scans WHERE document_id=?',[documentId]);
  if(scanned.length) return;
  const [audits]=await db.query("SELECT details_json FROM receiving_document_audits WHERE document_id=? AND action='confirm' ORDER BY id DESC LIMIT 1",[documentId]);
  const candidates=audits.length ? JSON.parse(audits[0].details_json).issue_candidates : null;
  // Older confirmations have no frozen count: compare the bill only, never today's order balance.
  const [lines]=candidates ? [[]] : await db.query('SELECT id,bill_text,product_name,quantity_billed,quantity_received,unit_multiplier,unit_price FROM receiving_document_lines WHERE document_id=? ORDER BY id',[documentId]);
  const internal = await isInternalTransferDocument(db, documentId);
  const found = candidates || discrepancies(lines);
  for(const issue of groupBillRequests(internal ? found.filter(issue => !isBillRequest(issue)) : found)) {
    const key=issue.request_items ? `auto-${documentId}-bill-request` : `auto-${documentId}-${issue.line_id}-${issue.type}`;
    await createIssue(db,system,{...issue,document_id:documentId,client_uuid:key},now,key);
  }
  await db.query('INSERT IGNORE INTO receiving_issue_scans (document_id,scanned_at) VALUES (?,?)',[documentId,stamp(now)]);
}
// A separate connection runs only after confirm commits and releases its locks.
// A cron reconciliation retries unfinished scans after failures or process restarts.
export async function afterReceivingConfirm(db, documentId) {
  try { await scanConfirmedIssues(db,documentId); }
  catch { console.warn('[receiving-issues] scan deferred'); }
}
export async function discoverIssueFollowups(db, now=new Date()) {
  await ensureIssueTables(db); await ensureQueueTables(db);
  const [docs]=await db.query(`SELECT DISTINCT d.id FROM receiving_documents d JOIN receiving_document_audits a ON a.document_id=d.id AND a.action='confirm'
    LEFT JOIN receiving_issue_scans s ON s.document_id=d.id
    WHERE d.status='confirmed' AND s.document_id IS NULL AND JSON_EXTRACT(a.details_json,'$.issue_candidates') IS NOT NULL ORDER BY d.id LIMIT 50`);
  for(const doc of docs) {
    try { await scanConfirmedIssues(db,doc.id,now); }
    catch { console.warn('[receiving-issues] reconciliation deferred'); }
  }
  const [issues]=await db.query(`SELECT i.id FROM receiving_issues i LEFT JOIN receiving_issue_reminders r ON r.issue_id=i.id AND r.due_at=i.due_at
    WHERE i.status IN ('open','waiting_supplier')
    AND NOT EXISTS (SELECT 1 FROM receiving_documents rd JOIN product_groups pg ON pg.id=rd.product_group_id
      WHERE rd.id=i.document_id AND COALESCE(pg.skip_receiving_required, true)=true)
    AND i.due_at<=? AND r.issue_id IS NULL ORDER BY i.due_at,i.id LIMIT 100`,[stamp(now)]);
  for(const issue of issues) await transaction(db,async conn=>{
    const row=await locked(conn,system,issue.id);
    if(!['open','waiting_supplier'].includes(row.status) || Date.parse(iso(row.due_at))>now.getTime()) return;
    const [skipped]=await conn.query(`SELECT pg.id FROM receiving_documents rd JOIN product_groups pg ON pg.id=rd.product_group_id
      WHERE rd.id=? AND COALESCE(pg.skip_receiving_required, true)=true`,[row.document_id]);
    if(skipped.length) return;
    const [existing]=await conn.query('SELECT followup_id FROM receiving_issue_reminders WHERE issue_id=? AND due_at=?',[row.id,stamp(iso(row.due_at))]);
    if(existing.length) return;
    const dueAt=stamp(iso(row.due_at));
    const key=createHash('sha256').update(`issue:${row.id}:${dueAt}`).digest('hex');
    const items=[{issue_id:row.id,document_id:row.document_id,order_item_id:-row.id,product_name:row.product_name,remaining_quantity:String(row.quantity),unit_name:'',due_status:'overdue'}];
    const [result]=await conn.query(`INSERT INTO receiving_followups
      (supplier_key,supplier_name,branch_id,department_id,pending_items_json,actor_user_id,actor_name,note,source,auto_key,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,[`issue:${row.id}`,row.supplier_name,row.branch_id,row.department_id||0,JSON.stringify(items),null,'ระบบติดตามปัญหา',`ปัญหารับของ #${row.id} เลยกำหนดตาม`,'overdue',key,stamp(now),stamp(now)]);
    await conn.query('INSERT INTO receiving_issue_reminders (issue_id,due_at,followup_id) VALUES (?,?,?)',[row.id,dueAt,result.insertId]);
    await history(conn,row,system,'reminded',{followup_id:result.insertId},now);
  });
}
