import test from 'node:test';
import assert from 'node:assert/strict';
import { createReceivingHarness, makeJpegDataUrl, makePngDataUrl, settlementRows, deltaActor as user } from './helpers/receiving-fake-db.mjs';
import { expectedArrival, supplierLeadMap } from '../src/models/receiving-lead-time.js';
import { groupQueue } from '../src/models/receiving-queue-policy.js';
import { isAccountingRole, mayVoid } from '../src/models/receiving-void-policy.js';
import { assertDeliveryDateInRange } from '../src/models/receiving-documents-helpers.js';

// Document lifecycle guards (2026-12-09): lead-time aware auto-receive (A1), optimistic confirm (A2),
// resumed draft picks up new pending items (A3), split shop with nothing pending (A4), void roles (A5),
// bill image + delivery_date range (A6). Synthetic data only.
const date = '2026-10-20';
const AUTO = 'รับอัตโนมัติวันถัดไป (ไม่มีผู้กดรับสินค้า)';
const item = (h, id) => h.state.orderItems.find(row => row.id === id);
const sign = (h, id, actor = user) => h.invoke('addSignature', { user: actor, params: { id }, body: { role: 'receiver', image_data_url: makePngDataUrl() } });
const confirm = (h, id, actor = user) => h.invoke('confirmDocument', { user: actor, params: { id } });
const auto = (h, day, utcTime = '16:30:00') => h.orderModel.autoReceivePendingItemsForNextDay({ date: day, scope: 'all', now: new Date(`${day}T${utcTime}Z`) });

// Draft linked to order items, counted (harness), lines edited and signed.
async function signedDraft(h, { uuid, qty = '10', items = [50], products = [7], actor = user }) {
  const created = await h.invoke('createDocument', { user: actor, body: { client_uuid: uuid, delivery_date: h.today,
    kind: 'bill', product_group_id: 3, order_item_ids: items } });
  assert.equal(created.statusCode, 201, JSON.stringify(created.body));
  const id = String(created.body.data.id);
  const lines = items.map((order_item_id, i) => ({ id: created.body.data.lines[i]?.id, line_no: i + 1, product_id: products[i], order_item_id,
    bill_text: `SYNTHETIC ${products[i]}`, quantity_received: qty, quantity_billed: qty, unit_price: '10.00' }));
  assert.equal((await h.invoke('updateDocument', { user: actor, params: { id }, body: { lines } })).statusCode, 200);
  assert.equal((await sign(h, id, actor)).statusCode, 200);
  return id;
}

// ---------- A1 auto-receive waits for the supplier's expected arrival day ----------

test('A1 lead time: auto-receive skips items before order_date + lead_days and receives them after that day', async () => {
  const h = await createReceivingHarness({ testDate: date, queueLeads: [{ supplier_key: 'pg:3', lead_days: 2 }] });
  for (const row of h.state.orderItems) { row.order_date = '2026-10-18'; row.skip_receiving_required = 1; }
  // Cutoff 2026-10-19 (after 23:30 on the 20th): due 2026-10-20 is not past yet.
  assert.equal((await auto(h, '2026-10-20')).updated, 1, 'only the group-4 item without a lead time');
  assert.equal(item(h, 50).received_quantity, null, 'pg:3 item expected on 2026-10-20 stays pending');
  assert.equal(item(h, 52).received_quantity, 3, 'lead 0 keeps today\'s behaviour');
  // The queue still shows it as due today (same rule), so staff can count the delivery on its day.
  const queued = groupQueue([{ ...item(h, 50), order_item_id: 50, quantity_ordered: '10', received_quantity: null }], '2026-10-20',
    [{ supplier_key: 'pg:3', lead_days: 2 }]);
  assert.equal(queued[0].due_date, '2026-10-20'); assert.equal(queued[0].items[0].order_item_id, 50);
  // Next night (cutoff 2026-10-20) the expected day has passed: received as before.
  const next = await auto(h, '2026-10-21');
  assert.equal(next.cutoff_date, '2026-10-20');
  assert.equal(item(h, 50).received_quantity, 10);
  assert.ok(item(h, 50).receive_notes.startsWith(AUTO));
});

test('A1 lead time: split shop falls back to its group lead; missing lead table behaves like lead 0', async () => {
  const split = { product_group_id: 12, product_supplier_master_id: 8, order_date: '2026-10-18' };
  const leads = supplierLeadMap([{ supplier_key: 'pg:12', lead_days: 3 }]);
  assert.equal(expectedArrival(split, leads).due_date, '2026-10-21');
  assert.equal(expectedArrival(split, supplierLeadMap([{ supplier_key: 'pg:12', lead_days: 3 }, { supplier_key: 'pg:12:sm:8', lead_days: 1 }])).due_date, '2026-10-19');
  assert.equal(expectedArrival({ ...split, product_group_id: 3 }, leads).due_date, '2026-10-18', 'unknown lead = order date');
  // Same answer as the queue for the same row.
  const [queued] = groupQueue([{ ...split, branch_id: 1, department_id: 10, order_item_id: 1, product_id: 7, quantity_ordered: '1', received_quantity: null }],
    '2026-10-18', [{ supplier_key: 'pg:12', lead_days: 3 }]);
  assert.equal(queued.supplier_key, 'pg:12:sm:8'); assert.equal(queued.due_date, '2026-10-21');

  const h = await createReceivingHarness({ testDate: date, queryHook(q) {
    if (q.startsWith('SELECT supplier_key, lead_days')) throw Object.assign(new Error('SYNTHETIC no table'), { code: 'ER_NO_SUCH_TABLE' });
  } });
  for (const row of h.state.orderItems) { row.order_date = '2026-10-19'; row.skip_receiving_required = 1; }
  assert.equal((await auto(h, '2026-10-20')).updated, 4, 'items 50, 51, 52 and 99 (53 is cancelled)');
  assert.equal(item(h, 50).received_quantity, 10);
  const failing = await createReceivingHarness({ testDate: date, queryHook(q) {
    if (q.startsWith('SELECT supplier_key, lead_days')) throw Object.assign(new Error('SYNTHETIC lost'), { code: 'ER_LOCK_DEADLOCK_X' });
  } });
  for (const row of failing.state.orderItems) { row.order_date = '2026-10-19'; row.skip_receiving_required = 1; }
  await assert.rejects(auto(failing, '2026-10-20'), /SYNTHETIC lost/);
  assert.equal(item(failing, 50).received_quantity, null, 'other lead errors roll back, nothing received');
});

// ---------- A2 optimistic confirm ----------

test('A2 two drafts counted before either confirm: the second confirm is rejected 409 without writing anything', async () => {
  const h = await createReceivingHarness({ testDate: date });
  const first = await signedDraft(h, { uuid: 'a2-phone-1', qty: '6' });
  const second = await signedDraft(h, { uuid: 'a2-phone-2', qty: '6' });
  assert.equal((await confirm(h, first)).statusCode, 200);
  assert.equal(Number(item(h, 50).received_quantity), 6);
  const before = settlementRows(h.state);
  const rejected = await confirm(h, second);
  assert.equal(rejected.statusCode, 409, JSON.stringify(rejected.body));
  assert.equal(rejected.body.code, 'RECEIVING_ORDER_CHANGED');
  assert.match(rejected.body.message, /^ใบสั่งนี้มีการรับของจากใบอื่นหลังนับ · โหลดใบใหม่แล้วตรวจอีกครั้ง/);
  assert.match(rejected.body.message, /หมูสามชั้น/);
  assert.deepEqual(settlementRows(h.state), before, 'nothing written: order item, stock, status, audit');
  assert.equal(h.state.documents.find(doc => doc.id === Number(second)).status, 'draft');
  // Once the first receipt is voided the order is back to the counted state and the draft may confirm.
  assert.equal((await h.invoke('voidDocument', { user, params: { id: first }, body: { reason: 'ทดสอบ' } })).statusCode, 200);
  assert.equal((await confirm(h, second)).statusCode, 200);
  assert.equal(Number(item(h, 50).received_quantity), 6);
});

test('A2 normal multi-bill: a document counted after the previous bill was confirmed still accumulates', async () => {
  const h = await createReceivingHarness({ testDate: date });
  const first = await signedDraft(h, { uuid: 'a2-bill-1', qty: '4' });
  assert.equal((await confirm(h, first)).statusCode, 200);
  const second = await signedDraft(h, { uuid: 'a2-bill-2', qty: '5' });
  assert.equal((await confirm(h, second)).statusCode, 200);
  assert.equal(Number(item(h, 50).received_quantity), 9);
  // Other order items of a later document do not block an unrelated one, and the nightly auto-receive
  // after the count stays replaceable (no document wrote it).
  for (const row of h.state.orderItems) { row.order_date = '2026-10-19'; row.skip_receiving_required = 1; }
  const later = await signedDraft(h, { uuid: 'a2-after-auto', qty: '3', items: [51], products: [8] });
  await auto(h, date);
  assert.equal(Number(item(h, 51).received_quantity), 4);
  assert.equal((await confirm(h, later)).statusCode, 200);
  assert.equal(Number(item(h, 51).received_quantity), 3, 'replaces the automatic quantity');
});

// ---------- A3 resumed draft appends new pending items before the count ----------

test('A3 resume before count appends new pending order items of the shop; existing lines and counted drafts are untouched', async () => {
  const h = await createReceivingHarness({ testDate: date, prepareCount: false });
  const create = (uuid, ids) => h.invoke('createDocument', { user, body: { client_uuid: uuid, delivery_date: date, kind: 'bill',
    product_group_id: 3, order_item_ids: ids, resume_draft: true } });
  const first = await create('a3-first', [50]);
  assert.equal(first.statusCode, 201);
  const id = first.body.data.id;
  const original = structuredClone(h.state.lines);
  const resumed = await create('a3-again', [50, 51]);
  assert.equal(resumed.statusCode, 200, JSON.stringify(resumed.body));
  assert.equal(resumed.body.data.id, id);
  assert.deepEqual(resumed.body.data.lines.map(line => [line.line_no, line.order_item_id]), [[1, 50], [2, 51]]);
  assert.deepEqual(h.state.lines[0], original[0], 'existing line unchanged');
  assert.equal(Number(h.state.lines[1].quantity_received), 4, 'same insert shape as create (ordered quantity)');
  assert.equal(h.state.lines[1].match_source, 'order');
  assert.deepEqual(h.state.audits.filter(a => a.action === 'resume_add_lines').map(a => a.details.order_item_ids), [[51]]);
  assert.equal(h.state.documents.length, 1);
  // Repeating the resume writes nothing; a fully received item is not appended.
  Object.assign(item(h, 52), { product_group_id: 3, received_quantity: 3, is_received: true });
  const linesBefore = structuredClone(h.state.lines);
  assert.equal((await create('a3-repeat', [50, 51, 52])).statusCode, 200);
  assert.deepEqual(h.state.lines, linesBefore);
  // After the blind count the line set is final.
  const counted = await h.invoke('saveCount', { user, params: { id }, body: { client_uuid: 'a3-first',
    lines: h.state.lines.map(line => ({ id: line.id, counted_quantity: '1' })) } });
  assert.equal(counted.statusCode, 200, JSON.stringify(counted.body));
  Object.assign(item(h, 52), { received_quantity: null, is_received: false });
  const afterCount = structuredClone(h.state.lines);
  const late = await create('a3-late', [50, 51, 52]);
  assert.equal(late.statusCode, 200); assert.equal(late.body.data.id, id);
  assert.deepEqual(h.state.lines, afterCount);
});

test('A3 resume still validates requested items before reuse (other branch item is forbidden, nothing appended)', async () => {
  const h = await createReceivingHarness({ testDate: date, prepareCount: false });
  const body = ids => ({ client_uuid: `a3-scope-${ids.join('-')}`, delivery_date: date, kind: 'bill', product_group_id: 3, order_item_ids: ids, resume_draft: true });
  assert.equal((await h.invoke('createDocument', { user, body: body([50]) })).statusCode, 201);
  const before = structuredClone(h.state.lines);
  const foreign = await h.invoke('createDocument', { user, body: body([50, 99]) });
  assert.equal(foreign.statusCode, 403, JSON.stringify(foreign.body));
  assert.deepEqual(h.state.lines, before);
});

// ---------- A4 split shop with nothing pending ----------

test('A4 split shop (split group + its supplier) can start an empty receipt; arbitrary pairs stay rejected', async () => {
  const h = await createReceivingHarness({ testDate: date, prepareCount: false });
  h.state.products.push({ id: 12, product_group_id: 12, supplier_master_id: 8, name: 'SYNTHETIC ไก่บ้าน', default_price: 1, unit_id: 2, is_countable: 1 });
  const create = (uuid, patch = {}) => h.invoke('createDocument', { user, body: { client_uuid: uuid, delivery_date: date, kind: 'bill',
    product_group_id: 12, supplier_master_id: 8, order_item_ids: [], resume_draft: true, ...patch } });
  const created = await create('a4-split');
  assert.equal(created.statusCode, 201, JSON.stringify(created.body));
  const doc = h.state.documents.find(row => row.id === created.body.data.id);
  assert.deepEqual([doc.product_group_id, doc.supplier_master_id, doc.supplier_name_text], [12, 8, 'บจก. ซัพพลายเออร์หลัก']);
  const again = await create('a4-split-again');
  assert.equal(again.statusCode, 200); assert.equal(again.body.data.id, created.body.data.id);
  // Not a split group, or the supplier does not supply that group: still "one register" only.
  for (const [uuid, patch] of [['a4-not-split', { product_group_id: 3 }], ['a4-unknown-supplier', { supplier_master_id: 9 }]]) {
    const result = await create(uuid, patch);
    assert.equal(result.statusCode, uuid === 'a4-unknown-supplier' ? 404 : 422, JSON.stringify(result.body));
  }
  h.state.products.find(product => product.id === 12).supplier_master_id = null;
  const unsupplied = await create('a4-unsupplied', { resume_draft: false });
  assert.equal(unsupplied.statusCode, 422);
  assert.equal(unsupplied.body.message, 'กรุณาเลือกร้านจากทะเบียนเดียว');
  assert.equal(h.state.documents.length, 1);
});

// ---------- A5 void roles ----------

test('A5 void policy: accountant = accounting; owner includes the confirming user', () => {
  assert.equal(isAccountingRole('accountant'), true); assert.equal(isAccountingRole('accounting'), true);
  assert.equal(isAccountingRole('user'), false);
  const args = { today: date, referenceDay: '2026-10-13' };
  assert.equal(mayVoid({ ...args, role: 'accountant' }), true);
  assert.equal(mayVoid({ ...args, role: 'accountant', referenceDay: '2026-10-12' }), false);
});

test('A5 accounting roles void confirmed receipts of any branch within 7 days; drafts and staff keep own scope', async () => {
  for (const role of ['accounting', 'accountant']) {
    const h = await createReceivingHarness({ testDate: date });
    const id = await signedDraft(h, { uuid: `a5-${role}`, qty: '2' });
    assert.equal((await confirm(h, id)).statusCode, 200);
    const accounting = { id: 70, name: 'บัญชี', role, branch_id: 2, department_id: 20 };
    const staff = { ...user, id: 71, branch_id: 1, department_id: 30 };
    assert.equal((await h.invoke('voidDocument', { user: staff, params: { id }, body: { reason: 'x' } })).statusCode, 403);
    h.state.documents[0].confirmed_at = '2026-10-12T05:00:00Z';
    assert.equal((await h.invoke('voidDocument', { user: accounting, params: { id }, body: { reason: 'x' } })).statusCode, 403, 'day 8');
    h.state.documents[0].confirmed_at = '2026-10-13T05:00:00Z';
    const voided = await h.invoke('voidDocument', { user: accounting, params: { id }, body: { reason: 'บัญชีย้อนรายการ' } });
    assert.equal(voided.statusCode, 200, JSON.stringify(voided.body));
    assert.equal(item(h, 50).received_quantity, null);
    assert.equal(h.state.documents[0].voided_by_user_id, 70);
    // A draft of another branch stays out of reach.
    const draft = await h.invoke('createDocument', { user, body: { client_uuid: `a5-draft-${role}`, delivery_date: date, kind: 'manual_receipt' } });
    assert.equal((await h.invoke('voidDocument', { user: accounting, params: { id: draft.body.data.id }, body: { reason: 'x' } })).statusCode, 403);
  }
});

test('A5 the user who confirmed the document may void it the same day; another colleague may not', async () => {
  const h = await createReceivingHarness({ testDate: date });
  const id = await signedDraft(h, { uuid: 'a5-confirmer', qty: '2' });
  const confirmer = { ...user, id: 14, name: 'ผู้ยืนยัน' };
  assert.equal((await confirm(h, id, confirmer)).statusCode, 200);
  assert.equal(h.state.documents[0].confirmed_by_user_id, 14);
  const colleague = { ...user, id: 15, name: 'เพื่อน' };
  assert.equal((await h.invoke('voidDocument', { user: colleague, params: { id }, body: { reason: 'x' } })).statusCode, 403);
  assert.equal((await h.invoke('voidDocument', { user: confirmer, params: { id }, body: { reason: 'ยืนยันผิด' } })).statusCode, 200);
});

// ---------- A6 bill image at confirm, delivery_date range ----------

test('A6 a bill document needs a bill page to confirm; manual and switched-to-manual receipts do not', async () => {
  const h = await createReceivingHarness({ testDate: date, billImage: false });
  const id = await signedDraft(h, { uuid: 'a6-no-image', qty: '3' });
  const before = settlementRows(h.state);
  const rejected = await confirm(h, id);
  assert.equal(rejected.statusCode, 422, JSON.stringify(rejected.body));
  assert.equal(rejected.body.code, 'BILL_IMAGE_REQUIRED');
  assert.deepEqual(settlementRows(h.state), before);
  assert.equal((await h.invoke('uploadImage', { user, params: { id }, body: { page_no: 1, image_data_url: makeJpegDataUrl() } })).statusCode, 201);
  const lines = h.state.lines.filter(line => line.document_id === Number(id)).map(line => ({ id: line.id, review_decision: 'accept' }));
  assert.equal((await h.invoke('updateDocument', { user, params: { id }, body: { lines } })).statusCode, 200);
  assert.equal((await sign(h, id)).statusCode, 200);
  assert.equal((await confirm(h, id)).statusCode, 200);

  const switched = await createReceivingHarness({ testDate: date, billImage: false, prepareCount: false });
  const created = await switched.invoke('createDocument', { user, body: { client_uuid: 'a6-switch', delivery_date: date, kind: 'bill', product_group_id: 3, order_item_ids: [50] } });
  const docId = created.body.data.id;
  assert.equal((await switched.invoke('updateDocument', { user, params: { id: docId }, body: { kind: 'manual_receipt' } })).statusCode, 200);
  assert.equal((await switched.invoke('saveCount', { user, params: { id: docId }, body: { client_uuid: 'a6-switch',
    lines: [{ id: switched.state.lines[0].id, counted_quantity: '10' }] } })).statusCode, 200);
  assert.equal((await sign(switched, docId)).statusCode, 200);
  assert.equal((await confirm(switched, docId)).statusCode, 200);
  assert.equal(switched.state.images.length, 0);
});

test('A6 delivery_date range: 60 days back to 7 days ahead of Bangkok today (injectable today)', () => {
  for (const ok of ['2026-08-21', date, '2026-10-27']) assert.doesNotThrow(() => assertDeliveryDateInRange(ok, date));
  for (const bad of ['2026-08-20', '2026-10-28', '2025-10-20', null]) {
    assert.throws(() => assertDeliveryDateInRange(bad, date), error => error.code === 'VALIDATION_FAILED' && error.statusCode === 422);
  }
});

test('A6 create and PUT reject out-of-range delivery_date; replays and unchanged old dates keep working', async () => {
  const h = await createReceivingHarness({ testDate: date });
  for (const delivery_date of ['2026-08-01', '2026-11-01']) {
    const result = await h.invoke('createDocument', { user, body: { client_uuid: `a6-date-${delivery_date}`, delivery_date, kind: 'manual_receipt' } });
    assert.equal(result.statusCode, 422, JSON.stringify(result.body));
  }
  assert.equal(h.state.documents.length, 0);
  const created = await h.invoke('createDocument', { user, body: { client_uuid: 'a6-date-ok', delivery_date: date, kind: 'manual_receipt' } });
  assert.equal(created.statusCode, 201);
  const id = created.body.data.id;
  // An offline retry of an existing client_uuid still returns its document.
  h.state.documents[0].delivery_date = '2026-07-01';
  const replay = await h.invoke('createDocument', { user, body: { client_uuid: 'a6-date-ok', delivery_date: '2026-07-01', kind: 'manual_receipt' } });
  assert.equal(replay.statusCode, 200); assert.equal(replay.body.data.id, id);
  const lines = [{ product_id: 7, quantity_received: '1', bill_text: 'SYNTHETIC' }];
  assert.equal((await h.invoke('updateDocument', { user, params: { id }, body: { delivery_date: '2026-07-01', lines } })).statusCode, 200, 'own date re-sent');
  const moved = await h.invoke('updateDocument', { user, params: { id }, body: { delivery_date: '2026-10-29' } });
  assert.equal(moved.statusCode, 422, JSON.stringify(moved.body));
  assert.equal(h.state.documents[0].delivery_date, '2026-07-01');
  assert.equal((await h.invoke('updateDocument', { user, params: { id }, body: { delivery_date: '2026-10-19' } })).statusCode, 200);
  assert.equal(h.state.documents[0].delivery_date, '2026-10-19');
});
