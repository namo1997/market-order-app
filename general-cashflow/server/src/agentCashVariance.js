import { loadOverviewData } from './receiptsOverview.js';
import { loadReceiptDeposits } from './cashierDailySummaryRoute.js';
import { buildReceiptsOverview, overviewToday, parseOverviewQuery } from './domain/receiptsOverview.js';
import { addDays, realMoneyTotals } from './domain/cashierDailySummary.js';
import { roundMoney } from './domain/money.js';

// GET /api/agent/cash-variance — read-only, for the AI agent that reviews
// cash over/short (agentAccess.js), also open to people with report:overview.
//
// One entry per (sale date, branch) whose receipt is not closed and has a
// difference, with everything needed to decide what to do: POS, what the
// drawer should hold, what the cashier counted, what was verified, the
// real-money difference (the owner's rule: the TOTAL of money that really
// came in against the POS total decides; per-channel numbers are hints),
// status, reasons, issues, photos and the change history.
// Writes go through the existing receipt endpoints only; `actions` says which
// of them the receipt's status allows and how to call them.

const DATE = /^\d{4}-\d{2}-\d{2}$/;
export const DEFAULT_DAYS = 14;
export const MAX_DAYS = 62;
export const HIGHLIGHT_THRESHOLD = 100;
const HISTORY_LIMIT = 40;

const fail = (message, statusCode = 400) => { throw Object.assign(new Error(message), { statusCode }); };
const validDate = (d) => DATE.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(Date.parse(`${d}T00:00:00Z`)).toISOString().slice(0, 10) === d;
const present = (n) => n !== null && n !== undefined && n !== '' && Number.isFinite(Number(n));
const num = (n) => (present(n) ? roundMoney(Number(n)) : null);
const fromCents = (c) => (c === null || c === undefined ? null : roundMoney(c / 100));
const nonzero = (n) => present(n) && Math.round(Number(n) * 100) !== 0;
const truthy = (v) => ['1', 'true', 'yes'].includes(String(v ?? '').toLowerCase());
const json = (v) => {
  if (v === null || v === undefined || typeof v === 'object') return v ?? null;
  try { return JSON.parse(v); } catch { return v; }
};

export function parseAgentVarianceQuery(input = {}, today = overviewToday()) {
  const days = input.days === undefined || input.days === '' ? DEFAULT_DAYS : Number(input.days);
  if (!Number.isSafeInteger(days) || days < 1 || days > MAX_DAYS) fail(`days ต้องเป็น 1-${MAX_DAYS}`);
  const to = String(input.to || today);
  const from = String(input.from || addDays(to, -(days - 1)));
  if (!validDate(from) || !validDate(to) || from > to) fail('วันที่ไม่ถูกต้อง (YYYY-MM-DD, from ≤ to)');
  if ((Date.parse(to) - Date.parse(from)) / 86400000 + 1 > MAX_DAYS) fail(`ช่วงวันที่ไม่เกิน ${MAX_DAYS} วัน`);
  const branches = String(input.branch || input.branches || '').split(',').map((b) => b.trim().toUpperCase()).filter(Boolean);
  if (branches.some((b) => !/^[A-Z0-9_-]{1,20}$/.test(b))) fail('รหัสสาขาไม่ถูกต้อง');
  const receiptId = input.receipt_id ? Number(input.receipt_id) : null;
  if (receiptId !== null && (!Number.isSafeInteger(receiptId) || receiptId <= 0)) fail('receipt_id ไม่ถูกต้อง');
  return {
    from, to, branches, receiptId,
    includeMatched: truthy(input.include_matched),
    includeClosed: truthy(input.include_closed),
    includeHistory: input.include_history === undefined ? true : truthy(input.include_history)
  };
}

/** Audit history and recorded decisions (with their reasons) of the receipts. */
export async function loadReceiptHistory(pool, receiptIds) {
  if (!receiptIds.length) return { audit: [], decisions: [] };
  const [audit] = await pool.query(`SELECT a.id, a.entity_id AS receipt_id, a.action, a.actor_role, a.before_payload,
      a.after_payload, a.note, a.created_at, u.username AS actor_username, u.full_name AS actor_name
    FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_user_id
    WHERE a.entity_type = 'daily_receipt' AND a.entity_id IN (?) ORDER BY a.created_at DESC, a.id DESC`, [receiptIds]);
  const routes = receiptIds.map(() => 'd.route LIKE ?');
  const [decisions] = await pool.query(`SELECT d.id, d.entity_id, d.route, d.method, d.action_key, d.actor_role, d.reason_code,
      d.reason_text, d.status, d.committed_at, d.completed_at, d.created_at, u.username AS actor_username, u.full_name AS actor_name
    FROM decision_events d LEFT JOIN users u ON u.id = d.actor_user_id
    WHERE d.status IN ('committed', 'completed', 'failed')
      AND ((d.entity_type = 'daily_receipt' AND d.entity_id IN (?)) OR ${routes.join(' OR ')})
    ORDER BY d.created_at DESC`, [receiptIds.map(String), ...receiptIds.map((id) => `/api/daily-receipts/${id}/%`)]);
  return { audit, decisions };
}

const decisionReceiptId = (d) => Number(d.entity_id) || Number((String(d.route || '').match(/^\/api\/daily-receipts\/(\d+)\//) || [])[1]) || null;

// What the agent may call for a receipt in this status (the routes check again).
const ACTIONS = {
  report_issue: { method: 'POST', path: '/api/daily-receipts/:id/issues', statuses: null,
    body: '{ category, direction: SHORT|OVER, amount, note, payment_channel_id? } (multipart or JSON)' },
  update_cashier_amounts: { method: 'PUT', path: '/api/daily-receipts/:id/cashier-amounts', statuses: ['SUBMITTED', 'CHECKED_OK', 'CHECKED_VARIANCE', 'NEEDS_CORRECTION'],
    body: '{ lines: [{ id, cashier_amount }] }' },
  update_statement_amounts: { method: 'PUT', path: '/api/daily-receipts/:id/statement-amounts', statuses: ['SUBMITTED', 'CHECKED_OK', 'CHECKED_VARIANCE', 'NEEDS_CORRECTION'],
    body: '{ lines: [{ id, statement_amount, variance_reason? }] }' },
  check: { method: 'PUT', path: '/api/daily-receipts/:id/check', statuses: ['SUBMITTED', 'CHECKED_OK', 'CHECKED_VARIANCE'],
    body: '{ lines: [{ id, statement_amount, variance_reason }] } (variance_reason required where verified ≠ expected)' },
  request_correction: { method: 'PUT', path: '/api/daily-receipts/:id/request-correction', statuses: ['SUBMITTED', 'CHECKED_OK', 'CHECKED_VARIANCE'],
    body: '{ note }' },
  close: { method: 'PUT', path: '/api/daily-receipts/:id/close', statuses: ['CHECKED_OK', 'CHECKED_VARIANCE'],
    body: '{ note?, missing_evidence_reason? }' }
};
export const actionsFor = (status, receiptId) => Object.fromEntries(Object.entries(ACTIONS)
  .filter(([, a]) => status !== 'CLOSED' && status !== 'DRAFT' && (!a.statuses || a.statuses.includes(status)))
  .map(([key, a]) => [key, { method: a.method, path: a.path.replace(':id', receiptId), body: a.body }]));

const lineView = (line, raw, item) => ({
  line_id: line.id,
  payment_channel_id: raw?.payment_channel_id ?? line.channel_id ?? null,
  channel_code: line.channel_code,
  channel_label: line.channel_label,
  pos_amount: num(raw?.expected_amount),
  cashier_amount: num(raw?.cashier_amount ?? line.cashier),
  verified_amount: num(raw?.statement_amount),
  received: num(line.received),
  fee: num(line.fee),
  real_amount: item ? fromCents(item.real) : null,
  real_basis: item?.basis ?? null,
  money_status: line.money_status ?? null,
  variance: num(line.variance),
  variance_reason: raw?.variance_reason ?? null,
  exception_note: raw?.exception_note ?? null,
  settlement_source: raw?.settlement_source ?? line.source ?? null,
  reasons: line.reasons || []
});

/** One day-branch entry. `totals` is realMoneyTotals() or null. */
export function buildVarianceEntry({ row, receipt, data, totals, history }) {
  const rawLines = (data.lines || []).filter((l) => l.receipt_id === row.receipt_id);
  const items = new Map((totals?.items || []).map((i) => [i.line.id, i]));
  const storePayouts = rawLines.filter((l) => l.channel_code === 'OTHER_UNKNOWN');
  const pos = present(row.pos_latest) ? Number(row.pos_latest) : present(row.pos) ? Number(row.pos) : null;
  const shouldHave = pos === null || !present(row.float) ? null
    : roundMoney(pos + Number(row.float) + Number(row.reservation_deposit_received || 0) - Number(row.reservation_deposit_applied || 0));
  const cashierVariance = totals ? fromCents(totals.cashierTotal) : null;
  const realVariance = totals ? fromCents(totals.realTotal) : null;
  const decisive = realVariance ?? cashierVariance;
  const issues = (row.issues || []).map((i) => ({
    id: i.id, category: i.category, amount: num(i.amount), note: i.note, status: i.status,
    payment_channel_id: i.payment_channel_id, attachment_id: i.attachment_id,
    resolution_note: i.resolution_note, created_by: i.created_by_name, created_at: i.created_at
  }));
  const explained = roundMoney(issues.filter((i) => i.status !== 'VOID').reduce((s, i) => s + Number(i.amount || 0), 0));
  const attachments = (row.attachments || []).map((a) => ({
    id: a.id, name: a.original_name, type: a.attachment_type, mime_type: a.mime_type,
    url: `/api/attachments/${a.id}/file`
  }));
  return {
    receipt_id: row.receipt_id,
    date: row.date,
    branch_code: row.branch_code,
    branch_name: row.branch_name,
    status: row.status,
    status_label: row.status_label,
    over_threshold: decisive !== null && Math.abs(decisive) > HIGHLIGHT_THRESHOLD,
    amounts: {
      pos_total: num(pos),
      pos_at_submit: num(row.pos),
      pos_drift: num(row.pos_drift),
      morning_float: num(row.float),
      deposit_received: num(row.reservation_deposit_received),
      deposit_applied: num(row.reservation_deposit_applied),
      should_have: shouldHave,
      cashier_counted: shouldHave !== null && cashierVariance !== null ? roundMoney(shouldHave + cashierVariance) : null,
      real_money: shouldHave !== null && realVariance !== null ? roundMoney(shouldHave + realVariance) : null,
      verified_received: num(row.received),
      misc_items_total: num(row.misc),
      store_payouts: roundMoney(storePayouts.reduce((s, l) => s + Number(l.cashier_amount || 0), 0))
    },
    variance: {
      real: realVariance,
      cashier: cashierVariance,
      decisive,
      direction: decisive === null ? null : Math.round(decisive * 100) === 0 ? 'MATCH' : decisive < 0 ? 'SHORT' : 'OVER',
      explained_by_issues: explained,
      unexplained: decisive === null ? null : roundMoney(decisive - explained),
      by_group: (totals?.byGroup || []).map((g) => ({ group: g.key, label: g.label, difference: g.difference })),
      note: 'real = เงินเข้าจริงรวมเทียบ POS รวม (ตัวตัดสิน); cashier = ตัวเลขที่แคชเชียร์ลง; by_group เป็นแค่คำใบ้ (POS อาจกดช่องทางผิด)'
    },
    waiting_channels: (totals?.items || []).filter((i) => i.basis === 'waiting' || i.basis === 'partial')
      .map((i) => ({ channel_code: i.line.channel_code, channel_label: i.line.channel_label, amount: fromCents(i.cashier), basis: i.basis })),
    lines: (row.lines || []).map((l) => lineView(l, rawLines.find((r) => r.id === l.id), items.get(l.id))),
    reasons: row.reasons || [],
    review_note: row.review_note || null,
    correction_note: row.correction_note || null,
    issues,
    misc_items: (row.misc_items || []).map((m) => ({ id: m.id, label: m.label, amount: num(m.amount) })),
    attachments,
    people: {
      submitted_by: row.submitted_by || null, submitted_at: row.submitted_at || null,
      checked_by: row.checked_by || null, checked_at: row.checked_at || null
    },
    history: history ? history.audit.map((a) => ({
      at: a.created_at, action: a.action, actor: a.actor_name || a.actor_username || null,
      actor_role: a.actor_role, by_agent: a.actor_role === 'agent', note: a.note,
      before: json(a.before_payload), after: json(a.after_payload)
    })) : undefined,
    decisions: history ? history.decisions.map((d) => ({
      at: d.committed_at || d.created_at, action_key: d.action_key, route: d.route, method: d.method,
      actor: d.actor_name || d.actor_username || null, actor_role: d.actor_role, by_agent: d.actor_role === 'agent',
      reason_code: d.reason_code, reason_text: d.reason_text, status: d.status
    })) : undefined,
    actions: actionsFor(row.status, row.receipt_id),
    pos_comparable: Boolean(totals),
    _receipt_present: Boolean(receipt)
  };
}

export const hasDifference = (entry) =>
  nonzero(entry.variance.real) || nonzero(entry.variance.cashier) || entry.lines.some((l) => nonzero(l.variance));

export const createAgentCashVarianceHandler = ({
  pool, today = overviewToday, load = loadOverviewData, loadDeposits = loadReceiptDeposits, loadHistory = loadReceiptHistory
}) => async (req, res, next) => {
  try {
    const day = today();
    const f = parseAgentVarianceQuery(req.query || {}, day);
    const q = parseOverviewQuery(f.receiptId ? { receipt_id: f.receiptId } : { from: f.from, to: f.to, page_size: 100 }, day);
    const data = await load(pool, q);
    const deposits = await loadDeposits(pool, (data.receipts || []).map((r) => r.id));
    const full = { ...data, deposits };
    // The overview pages its rows (100 at most); walk every page.
    const rows = [];
    for (let page = 1; ; page += 1) {
      const report = buildReceiptsOverview(data, { ...q, page }, { today: day });
      rows.push(...report.rows);
      if (page >= report.pagination.pages) break;
    }
    const known = new Set((data.branches || []).map((b) => String(b.code).toUpperCase()));
    const unknown = f.branches.filter((b) => !known.has(b));
    if (unknown.length) fail(`ไม่พบสาขา ${unknown.join(', ')}`);
    const wanted = (r) => !f.branches.length || f.branches.includes(String(r.branch_code).toUpperCase());
    const saleDate = addDays(day, -1);

    const candidates = [];
    const notComparable = [];
    for (const row of rows.filter(wanted)) {
      if (!row.receipt_id) {
        if (row.status === 'MISSING') notComparable.push({ date: row.date, branch_code: row.branch_code, status: row.status, reason: 'ไม่มีเอกสาร' });
        continue;
      }
      if (row.status === 'CLOSED' && !f.includeClosed && !f.receiptId) continue;
      const receipt = (data.receipts || []).find((r) => r.id === row.receipt_id);
      const totals = row.status === 'DRAFT' ? null : realMoneyTotals({ data: full, row, receipt, saleDay: row.date === saleDate });
      if (!totals && !f.receiptId) {
        notComparable.push({ receipt_id: row.receipt_id, date: row.date, branch_code: row.branch_code, status: row.status,
          reason: row.status === 'DRAFT' ? 'ยังไม่ส่งยอด' : 'ยังเทียบ POS ไม่ได้ (ยังไม่ดึง POS หรือยังกรอกไม่ครบ)' });
        continue;
      }
      candidates.push({ row, receipt, totals });
    }
    const entries = candidates.map((c) => buildVarianceEntry({ ...c, data: full, history: null }))
      .filter((e) => f.receiptId || f.includeMatched || hasDifference(e));
    if (f.includeHistory && entries.length) {
      const history = await loadHistory(pool, entries.map((e) => e.receipt_id));
      for (const e of entries) {
        const audit = history.audit.filter((a) => Number(a.receipt_id) === e.receipt_id).slice(0, HISTORY_LIMIT);
        const decisions = history.decisions.filter((d) => decisionReceiptId(d) === e.receipt_id).slice(0, HISTORY_LIMIT);
        const c = candidates.find((x) => x.row.receipt_id === e.receipt_id);
        Object.assign(e, buildVarianceEntry({ ...c, data: full, history: { audit, decisions } }));
      }
    }
    for (const e of entries) delete e._receipt_present;
    entries.sort((a, b) => b.date.localeCompare(a.date) || String(a.branch_code).localeCompare(String(b.branch_code)));
    res.set('Cache-Control', 'no-store');
    res.json({
      success: true,
      data: {
        generated_at: new Date().toISOString(),
        today: day,
        filters: {
          from: f.receiptId ? null : f.from, to: f.receiptId ? null : f.to, branches: f.branches, receipt_id: f.receiptId,
          include_matched: f.includeMatched, include_closed: f.includeClosed, highlight_over: HIGHLIGHT_THRESHOLD
        },
        viewer: req.user?.agent ? { agent: true, username: req.user.username, scope: req.user.agent_scope } : { agent: false },
        summary: {
          days: entries.length,
          over_threshold: entries.filter((e) => e.over_threshold).length,
          short_total: roundMoney(entries.reduce((s, e) => s + Math.min(0, e.variance.decisive || 0), 0)),
          over_total: roundMoney(entries.reduce((s, e) => s + Math.max(0, e.variance.decisive || 0), 0)),
          not_comparable: notComparable.length
        },
        days: entries,
        not_comparable: notComparable,
        how_to_write: 'ส่ง Authorization: Bearer <agent key> และ X-Agent-Reason: <เหตุผล เข้ารหัส URI> ทุกครั้งที่เขียน; ใช้ actions ของแต่ละวัน'
      }
    });
  } catch (error) {
    next(error);
  }
};
