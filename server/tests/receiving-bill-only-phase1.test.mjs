// ระบบรับบิลเฟสแรก (เจ้าของสั่ง 9 ธ.ค. 2569 "ยังไม่ผูกกับระบบสั่งของ"): ไม่มีคิวจากใบสั่ง ไม่สร้าง/ไม่ปิดยอดใบสั่ง ไม่ลงสต็อก
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createReceivingHarness, deltaActor as user, makePngDataUrl } from './helpers/receiving-fake-db.mjs';
import { confirmPostedStock } from '../src/models/receiving-stock-posting.js';
import { receivingOrderLinked } from '../src/config/receiving-phase.js';

const phase1 = (options = {}) => createReceivingHarness({ prepareCount: false, testDate: '2026-10-20', orderLink: false, ...options });

async function walkIn(h, uuid = 'phase1-walk-in') {
  const created = await h.invoke('createDocument', { user, body: { client_uuid: uuid, kind: 'manual_receipt', delivery_date: h.today, supplier_master_id: 8 } });
  assert.equal(created.statusCode, 201);
  const params = { id: String(created.body.data.id) };
  const saved = await h.invoke('saveCount', { user, params, body: { client_uuid: uuid, lines: [{ product_id: 7, counted_quantity: '0.30', unit_text: 'กก.' }] } });
  assert.equal(saved.statusCode, 200);
  const line = saved.body.data.lines[0];
  assert.equal((await h.invoke('updateDocument', { user, params, body: { lines: [{ id: line.id, review_decision: 'missing_bill' }] } })).statusCode, 200);
  assert.equal((await h.invoke('addSignature', { user, params, body: { role: 'receiver', image_data_url: makePngDataUrl() } })).statusCode, 200);
  return { params, line };
}

test('phase 1 default (no env) is bill-only; the env switch exists only for the linked test suites', () => {
  const previous = process.env.RECEIVING_ORDER_LINK;
  delete process.env.RECEIVING_ORDER_LINK;
  assert.equal(receivingOrderLinked(), false);
  process.env.RECEIVING_ORDER_LINK = '1';
  assert.equal(receivingOrderLinked(), true);
  if (previous === undefined) delete process.env.RECEIVING_ORDER_LINK; else process.env.RECEIVING_ORDER_LINK = previous;
});

test('phase 1 has no order queue, no branch receipt and never attaches order lines', async () => {
  const h = await phase1();
  const expected = await h.invoke('getExpected', { user, query: { date: h.today } });
  assert.equal(expected.statusCode, 200);
  assert.equal(JSON.stringify(expected.body.data), '[]');
  const branch = await h.invoke('createDocument', { user, body: { client_uuid: 'phase1-branch', kind: 'manual_receipt', scope: 'branch', delivery_date: h.today, product_group_id: 3, order_item_ids: [50] } });
  assert.equal(branch.statusCode, 422);
  const fromOldApp = await h.invoke('createDocument', { user, body: { client_uuid: 'phase1-old-app', kind: 'bill', delivery_date: h.today, product_group_id: 3, order_item_ids: [50, 51] } });
  assert.equal(fromOldApp.statusCode, 201);
  assert.equal(fromOldApp.body.data.lines.length, 0);
});

test('phase 1 confirm records the receipt only: no stock, no order created or closed; void reverses nothing', async () => {
  const h = await phase1();
  const orders = structuredClone(h.state.orderItems);
  const stockBefore = Number(h.state.inventoryBalances.get('7:10').quantity);
  const { params } = await walkIn(h);
  const confirmed = await h.invoke('confirmDocument', { user, params });
  assert.equal(confirmed.statusCode, 200);
  assert.equal(confirmed.body.data.status, 'confirmed');
  assert.equal(Number(h.state.inventoryBalances.get('7:10').quantity), stockBefore, 'no stock posted');
  assert.equal(h.state.orders.length, 0, 'no order created');
  assert.equal(h.state.mirrors.length, 0);
  assert.deepEqual(h.state.orderItems, orders, 'orders untouched');
  assert.equal(h.state.lines[0].order_item_id ?? null, null);
  assert.equal(h.state.audits.filter(a => a.action === 'confirm').at(-1).details.order_link, false);
  assert.equal((await h.invoke('voidDocument', { user, params, body: { reason: 'phase 1 correction' } })).statusCode, 200);
  assert.equal(Number(h.state.inventoryBalances.get('7:10').quantity), stockBefore, 'void reverses nothing');
  assert.deepEqual(h.state.orderItems, orders);
  assert.equal(h.state.documents[0].status, 'void');
});

test('phase 1 ignores an order link left on an old draft: the order and stock stay as they were', async () => {
  const h = await phase1();
  const { params } = await walkIn(h, 'phase1-old-draft');
  h.state.lines[0].order_item_id = 50; // draft created before phase 1 with an order line
  const orders = structuredClone(h.state.orderItems);
  const stockBefore = Number(h.state.inventoryBalances.get('7:10').quantity);
  assert.equal((await h.invoke('confirmDocument', { user, params })).statusCode, 200);
  assert.deepEqual(h.state.orderItems, orders);
  assert.equal(Number(h.state.inventoryBalances.get('7:10').quantity), stockBefore);
});

test('confirmPostedStock: only a phase-1 confirm (order_link false) skips reversal; old or missing audits keep the old behaviour', async () => {
  const db = rows => ({ query: async (sql, args) => { assert.match(sql, /action='confirm' ORDER BY id DESC LIMIT 1/); assert.deepEqual(args, [5]); return [rows]; } });
  assert.equal(await confirmPostedStock(db([{ details_json: '{"order_link":false}' }]), 5), false);
  assert.equal(await confirmPostedStock(db([{ details_json: '{"order_link":true}' }]), 5), true);
  assert.equal(await confirmPostedStock(db([{ details_json: '{"confirmed_lines":1}' }]), 5), true);
  assert.equal(await confirmPostedStock(db([]), 5), true);
  assert.equal(await confirmPostedStock(db([{ details_json: 'broken' }]), 5), true);
});

test('phase 1 guards: stock return and the supplier picker follow the phase', async () => {
  const ret = await readFile(new URL('../src/models/receiving-issue-stock-return.js', import.meta.url), 'utf8');
  assert.match(ret, /if \(!\(await confirmPostedStock\(conn, doc\.id\)\)\) p\.fail\('ใบรับนี้ไม่ได้ลงสต๊อก/);
  const catalog = await readFile(new URL('../src/models/receiving-supplier-catalog.js', import.meta.url), 'utf8');
  assert.match(catalog, /const internalGroupFilter = alias => receivingOrderLinked\(\) \? '' : ` AND COALESCE\(\$\{alias\}\.is_internal, 0\) = 0`;/);
  assert.equal((catalog.match(/\$\{internalGroupFilter\('pg'\)\}/g) || []).length, 2);
});
