import { createHash } from 'node:crypto';
import { createReceivingError } from '../services/receiving-ocr.service.js';

export const canManageFollowups = user => ['admin', 'super_admin', 'accounting', 'accountant'].includes(user?.role);
export const assertFollowupManager = user => {
  if (!canManageFollowups(user)) throw createReceivingError('FORBIDDEN', 'เฉพาะบัญชีหรือผู้ดูแล');
};
const timestamp = date => date.toISOString().replace('T', ' ').replace('Z', '');
const mapRow = row => ({ ...row, pending_items: JSON.parse(row.pending_items_json),
  pending_items_json: undefined, created_at: `${String(row.created_at).replace(' ', 'T')}Z`,
  updated_at: `${String(row.updated_at).replace(' ', 'T')}Z` });
const requiredReceiving = ` AND NOT EXISTS (SELECT 1 FROM product_groups skipped
  WHERE (receiving_followups.supplier_key = CONCAT('pg:', skipped.id) OR receiving_followups.supplier_key LIKE CONCAT('pg:', skipped.id, ':sm:%'))
    AND COALESCE(skipped.skip_receiving_required, true) = true)
  AND NOT EXISTS (SELECT 1 FROM receiving_issues si JOIN receiving_documents sd ON sd.id=si.document_id
    JOIN product_groups sg ON sg.id=sd.product_group_id
    WHERE receiving_followups.supplier_key = CONCAT('issue:', si.id)
      AND COALESCE(sg.skip_receiving_required, true) = true)`;
const select = `SELECT *, DATE_FORMAT(created_at, '%Y-%m-%d %H:%i:%s.%f') AS created_at,
  DATE_FORMAT(updated_at, '%Y-%m-%d %H:%i:%s.%f') AS updated_at FROM receiving_followups`;
const branchScope = user => {
  if (['admin', 'super_admin'].includes(user.role)) return { sql: '', values: [] };
  if (!Number.isSafeInteger(Number(user.branch_id)) || Number(user.branch_id) <= 0) {
    throw createReceivingError('FORBIDDEN', 'ไม่พบสาขาของผู้ใช้');
  }
  return { sql: ' AND branch_id = ?', values: [Number(user.branch_id)] };
};

// The lock row survives requests; a real InnoDB row lock serializes multiple workers/devices.
// All timestamps are stored explicitly in UTC; API always emits an offset.
// B10: automatic (overdue) follow-ups are one per shop key + branch/department + delivery (order) date.
// The 60-second sweep keeps that row's item list current instead of creating another row whenever the
// overdue set changes; closeSettledOverdueFollowups resolves it once none of its items is pending.
const overdueDate = item => String(item.order_date || item.due_date || '');
const overdueAutoKey = (group, date) => createHash('sha256').update(JSON.stringify([
  'overdue-day', group.branch_id, group.department_id, group.supplier_key, date
])).digest('hex');
export async function saveFollowup(db, { group, actor, note = '', source = 'manual', now = new Date() }) {
  const items = group.items.filter(item => source !== 'overdue' || item.due_status === 'overdue');
  if (!items.length) return null;
  if (source !== 'overdue') return saveScoped(db, { group, items, actor, note, source, now, autoKey: null });
  const dates = [...new Set(items.map(overdueDate))].sort();
  let first = null;
  for (const date of dates) {
    const result = await saveScoped(db, { group, items: items.filter(item => overdueDate(item) === date),
      actor, note, source, now, autoKey: overdueAutoKey(group, date), date });
    first ||= result;
  }
  return first;
}

async function saveScoped(db, { group, items, actor, note, source, now, autoKey, date = null }) {
  const scopeKey = `${group.branch_id}:${group.department_id}:${group.supplier_key}`;
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query(`INSERT INTO receiving_followup_locks (scope_key) VALUES (?)
      ON DUPLICATE KEY UPDATE scope_key = scope_key`, [scopeKey]);
    await conn.query(`SELECT scope_key FROM receiving_followup_locks WHERE scope_key = ? FOR UPDATE`, [scopeKey]);
    const [recent] = await conn.query(`${select} WHERE branch_id = ? AND department_id = ? AND supplier_key = ?
      AND created_at > ? ORDER BY id DESC LIMIT 1`,
    [group.branch_id, group.department_id, group.supplier_key, timestamp(new Date(now.getTime() - 3600000))]);
    let existing = recent[0];
    if (autoKey) {
      const [automatic] = await conn.query(`${select} WHERE auto_key = ? LIMIT 1`, [autoKey]);
      if (automatic[0]) {
        await refreshOverdue(conn, automatic[0], items, now);
        const [rows] = await conn.query(`${select} WHERE id = ?`, [automatic[0].id]);
        await conn.commit();
        return { followup: mapRow(rows[0] || automatic[0]), created: false };
      }
      // Adopt a still-open automatic row of an older key format for the same delivery date, or a recent
      // manual request, so a shop never gets a second reminder for the same delivery.
      const [open] = await conn.query(`${select} WHERE branch_id = ? AND department_id = ? AND supplier_key = ?
        AND source = 'overdue' AND status IN ('open','acknowledged') ORDER BY id DESC LIMIT 20`,
      [group.branch_id, group.department_id, group.supplier_key]);
      const legacy = open.find(row => row.auto_key && JSON.parse(row.pending_items_json).every(item => overdueDate(item) === date));
      const manual = existing && !existing.auto_key ? existing : null;
      existing = legacy || manual;
      if (existing) {
        await conn.query('UPDATE receiving_followups SET auto_key = ? WHERE id = ?', [autoKey, existing.id]);
        if (legacy) await refreshOverdue(conn, legacy, items, now);
        await conn.commit();
        return { followup: mapRow(existing), created: false };
      }
    }
    if (existing) { await conn.commit(); return { followup: mapRow(existing), created: false }; }
    const time = timestamp(now);
    const [result] = await conn.query(`INSERT INTO receiving_followups
      (supplier_key,supplier_name,branch_id,department_id,pending_items_json,actor_user_id,actor_name,note,source,auto_key,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`, [group.supplier_key, group.supplier_name,
      group.branch_id, group.department_id, JSON.stringify(items), actor?.userId || null,
      actor?.userName || 'ระบบ', note, source, autoKey, time, time]);
    const [rows] = await conn.query(`${select} WHERE id = ?`, [result.insertId]);
    await conn.commit();
    return { followup: mapRow(rows[0]), created: true };
  } catch (error) { await conn.rollback(); throw error; }
  finally { conn.release(); }
}

// Same delivery, new overdue set: replace the item list. A row the system closed itself (no user) is
// reopened when its items are pending again (e.g. the receipt was voided); a person's decision stays.
async function refreshOverdue(conn, row, items, now) {
  const json = JSON.stringify(items);
  const reopen = row.status === 'resolved' && row.updated_by_user_id == null && row.source === 'overdue';
  if (json === row.pending_items_json && !reopen) return;
  await conn.query(`UPDATE receiving_followups SET pending_items_json = ?, status = ?, updated_at = ? WHERE id = ?`,
    [json, reopen ? 'open' : row.status, timestamp(now), row.id]);
}

// Resolve automatic overdue follow-ups whose order lines are all received (or whose orders are gone):
// the same "pending" rule as the receiving queue (ordered > received on a live order). Issue reminders
// and manual requests are closed by people only. updated_by_user_id stays NULL = closed by the system.
export async function closeSettledOverdueFollowups(db, { now = new Date() } = {}) {
  const [rows] = await db.query(`SELECT id, pending_items_json FROM receiving_followups
    WHERE source = 'overdue' AND status IN ('open','acknowledged') AND auto_key IS NOT NULL
      AND supplier_key NOT LIKE 'issue:%' ORDER BY id ASC LIMIT 500`);
  const followups = rows.map(row => ({ id: Number(row.id), items: JSON.parse(row.pending_items_json) }))
    .filter(row => row.items.length && row.items.every(item => !item.issue_id && Number(item.order_item_id) > 0));
  const ids = [...new Set(followups.flatMap(row => row.items.map(item => Number(item.order_item_id))))];
  if (!ids.length) return { closed: 0 };
  const [pendingRows] = await db.query(`SELECT oi.id FROM order_items oi JOIN orders o ON o.id = oi.order_id
    WHERE oi.id IN (${ids.map(() => '?').join(',')}) AND o.status IN ('submitted', 'confirmed', 'completed')
      AND COALESCE(oi.quantity, 0) > COALESCE(oi.received_quantity, 0)`, ids);
  const pending = new Set(pendingRows.map(row => Number(row.id)));
  let closed = 0;
  for (const row of followups) {
    if (row.items.some(item => pending.has(Number(item.order_item_id)))) continue;
    const [result] = await db.query(`UPDATE receiving_followups SET status = 'resolved', updated_at = ?,
      updated_by_user_id = NULL WHERE id = ? AND status IN ('open','acknowledged')`, [timestamp(now), row.id]);
    closed += Number(result?.affectedRows || 0);
  }
  return { closed };
}

export async function listFollowups(db, { user, status = 'open' }) {
  assertFollowupManager(user);
  if (!['open', 'acknowledged', 'resolved', 'pending'].includes(status)) {
    throw createReceivingError('VALIDATION_FAILED', 'สถานะไม่ถูกต้อง');
  }
  const statuses = status === 'pending' ? ['open', 'acknowledged'] : [status];
  const scope = branchScope(user);
  const [rows] = await db.query(`${select} WHERE status IN (${statuses.map(() => '?').join(',')})${scope.sql}${requiredReceiving} ORDER BY id DESC LIMIT 200`, [...statuses, ...scope.values]);
  const [counts] = await db.query(`SELECT COUNT(*) AS pending_count FROM receiving_followups WHERE status IN ('open','acknowledged')${scope.sql}${requiredReceiving}`, scope.values);
  return { items: rows.map(mapRow), pending_count: Number(counts[0].pending_count),
    notification: { channel: 'in_app', version: 1 } };
}
export async function updateFollowup(db, { user, id, status, now = new Date() }) {
  assertFollowupManager(user);
  if (!Number.isSafeInteger(Number(id)) || Number(id) <= 0 || !['acknowledged', 'resolved'].includes(status)) {
    throw createReceivingError('VALIDATION_FAILED', 'ข้อมูลไม่ถูกต้อง');
  }
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const scope = branchScope(user);
    const [rows] = await conn.query(`${select} WHERE id = ?${scope.sql} FOR UPDATE`, [Number(id), ...scope.values]);
    if (!rows.length) throw createReceivingError('NOT_FOUND', 'ไม่พบเรื่องตามของ');
    const row = rows[0];
    if (status === 'resolved' && JSON.parse(row.pending_items_json).some(item => item.issue_id)) {
      throw createReceivingError('NOT_DRAFT', 'กรุณาปิดเรื่องจากหน้าปัญหารับของพร้อมระบุทางจบ');
    }
    if (row.status === 'resolved' && status !== 'resolved') {
      throw createReceivingError('NOT_DRAFT', 'เรื่องนี้ปิดแล้ว');
    }
    if (row.status !== status) await conn.query(`UPDATE receiving_followups
      SET status = ?, updated_at = ?, updated_by_user_id = ? WHERE id = ?`,
    [status, timestamp(now), user.id, row.id]);
    await conn.commit();
    return { id: Number(row.id), status };
  } catch (error) { await conn.rollback(); throw error; }
  finally { conn.release(); }
}
