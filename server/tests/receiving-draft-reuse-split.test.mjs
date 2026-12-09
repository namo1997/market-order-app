import test from 'node:test';
import assert from 'node:assert/strict';
import { createReceivingHarness, deltaActor as user } from './helpers/receiving-fake-db.mjs';
import { findReceivingDraft } from '../src/models/receiving-draft-reuse.js';
import { linkReceivingExceptions } from '../src/models/receiving-documents-exceptions.js';
import { RECEIVING_SPLIT_BY_SUPPLIER_GROUP_IDS } from '../src/config/receiving-split-suppliers.js';
import { queueSupplierKey } from '../src/models/receiving-queue-policy.js';

// A catch-all group is split into one shop per real supplier (`pg:<group>:sm:<supplier>`); the client
// sends both ids with resume_draft. The harness group 3 stands in for such a group here: draft reuse
// depends only on the two stored ids, never on the split list.
const create = (h, uuid, patch = {}) => h.invoke('createDocument', { user, body: { client_uuid: uuid, delivery_date: h.today,
  kind: 'bill', product_group_id: 3, supplier_name_text: 'SYNTHETIC ร้าน', order_item_ids: [50], resume_draft: true, ...patch } });

test('split shops of one group never share a draft: same group + other supplier creates a new document with its own items', async () => {
  const h = await createReceivingHarness({ testDate: '2026-10-20', prepareCount: false });
  const shopA = await create(h, 'split-a', { supplier_master_id: 8, order_item_ids: [50] });
  assert.equal(shopA.statusCode, 201, JSON.stringify(shopA.body));
  const shopB = await create(h, 'split-b', { supplier_master_id: 9, order_item_ids: [51] });
  assert.equal(shopB.statusCode, 201, JSON.stringify(shopB.body));
  assert.notEqual(shopB.body.data.id, shopA.body.data.id);
  assert.deepEqual(shopB.body.data.lines.map(line => line.order_item_id), [51], 'shop B keeps its own order items');
  assert.deepEqual(h.state.documents.map(doc => [doc.product_group_id, doc.supplier_master_id]), [[3, 8], [3, 9]]);

  // Same group + same supplier: the existing draft is resumed and nothing is written.
  const before = structuredClone(h.state);
  for (const [uuid, supplier, expected] of [['split-a-again', 8, shopA], ['split-b-again', 9, shopB]]) {
    const resumed = await create(h, uuid, { supplier_master_id: supplier, order_item_ids: supplier === 8 ? [50] : [51] });
    assert.equal(resumed.statusCode, 200); assert.equal(resumed.body.data.id, expected.body.data.id);
  }
  assert.deepEqual(h.state, before);
});

test('a plain group request and a split shop of that group are different shops in both directions', async () => {
  const h = await createReceivingHarness({ testDate: '2026-10-20', prepareCount: false });
  const split = await create(h, 'mixed-split', { supplier_master_id: 8 });
  assert.equal(split.statusCode, 201);
  const plain = await create(h, 'mixed-plain', { order_item_ids: [51] });
  assert.equal(plain.statusCode, 201, 'pg:3 without a supplier must not resume the pg:3:sm:8 draft');
  assert.notEqual(plain.body.data.id, split.body.data.id);
  assert.equal(h.state.documents.find(doc => doc.id === plain.body.data.id).supplier_master_id ?? null, null);
  // Non-split behaviour is unchanged: the plain group resumes its own (supplier-less) draft.
  const plainAgain = await create(h, 'mixed-plain-again', { order_item_ids: [51] });
  assert.equal(plainAgain.statusCode, 200); assert.equal(plainAgain.body.data.id, plain.body.data.id);
  const splitAgain = await create(h, 'mixed-split-again', { supplier_master_id: 8 });
  assert.equal(splitAgain.statusCode, 200); assert.equal(splitAgain.body.data.id, split.body.data.id);
  // A shop from the supplier register alone (sm:8, no group) is yet another shop.
  const master = await create(h, 'mixed-master', { product_group_id: null, supplier_master_id: 8, order_item_ids: [] });
  assert.equal(master.statusCode, 201);
  assert.equal(h.state.documents.length, 3);
});

test('draft lookup SQL is parameterized and null-safe for the supplier master', async () => {
  const calls = [];
  const connection = { query: async (sql, params) => { calls.push({ sql: sql.replace(/\s+/g, ' '), params }); return [[]]; } };
  const base = { branchId: 1, departmentId: 10, branchScope: false, deliveryDate: '2026-10-20' };
  await findReceivingDraft(connection, { ...base, productGroupId: 15, supplierMasterId: 9, supplierNameText: 'x' });
  await findReceivingDraft(connection, { ...base, productGroupId: 15, supplierMasterId: null, supplierNameText: 'x' });
  await findReceivingDraft(connection, { ...base, productGroupId: null, supplierMasterId: 9, supplierNameText: 'x' });
  await findReceivingDraft(connection, { ...base, branchScope: true, productGroupId: null, supplierMasterId: null, supplierNameText: "O'Brien" });
  const lookups = calls.filter(call => call.sql.includes('FROM receiving_documents'));
  assert.match(lookups[0].sql, /AND product_group_id = \? AND supplier_master_id = \? ORDER BY/);
  assert.deepEqual(lookups[0].params, [1, '2026-10-20', 'department', 10, 15, 9]);
  assert.match(lookups[1].sql, /AND product_group_id = \? AND supplier_master_id IS NULL ORDER BY/);
  assert.deepEqual(lookups[1].params, [1, '2026-10-20', 'department', 10, 15]);
  assert.match(lookups[2].sql, /AND product_group_id IS NULL AND supplier_master_id = \? ORDER BY/);
  assert.deepEqual(lookups[2].params, [1, '2026-10-20', 'department', 10, 9]);
  assert.match(lookups[3].sql, /AND product_group_id IS NULL AND supplier_master_id IS NULL AND supplier_name_text = \? ORDER BY/);
  assert.deepEqual(lookups[3].params, [1, '2026-10-20', 'branch', "O'Brien"]);
  assert.ok(lookups.every(call => !call.sql.includes("O'Brien")));
});

test('follow-up from a confirmed document uses the same shop key as the queue', async () => {
  const splitGroup = [...RECEIVING_SPLIT_BY_SUPPLIER_GROUP_IDS][0];
  const keys = [];
  const connection = { query: async (sql, params) => {
    if (sql.startsWith('INSERT INTO receiving_followups')) { keys.push(params[0]); return [{ insertId: keys.length }]; }
    if (sql.includes('FROM receiving_followups WHERE id = ?')) return [[{ id: params[0], pending_items_json: '[]', created_at: '2026-10-20 00:00:00.000', updated_at: '2026-10-20 00:00:00.000' }]];
    return [[]];
  } };
  const lines = [{ id: 1, order_item_id: 50, product_name: 'SYNTHETIC', quantity_received: '8', quantity_billed: '10', review_decision: 'short', unit_text: 'กก.' }];
  const link = doc => linkReceivingExceptions(connection, { doc: { branch_id: 1, department_id: 10, supplier_name_text: 'SYNTHETIC', ...doc },
    lines, scope: { userId: 12, userName: 'UserA' }, documentId: 5 });
  await link({ product_group_id: splitGroup, supplier_master_id: 9 });
  await link({ product_group_id: splitGroup, supplier_master_id: null });
  await link({ product_group_id: 3, supplier_master_id: 9 });
  await link({ product_group_id: null, supplier_master_id: 9 });
  assert.deepEqual(keys, [`pg:${splitGroup}:sm:9`, `pg:${splitGroup}`, 'pg:3', 'sm:9']);
  assert.equal(keys[0], queueSupplierKey({ product_group_id: splitGroup, product_supplier_master_id: 9 }));
  assert.equal(keys[2], queueSupplierKey({ product_group_id: 3, product_supplier_master_id: 9 }), 'non-split group keeps pg:<group>');
});
