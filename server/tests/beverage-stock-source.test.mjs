// ระบบสต็อกเครื่องดื่ม 9 ธ.ค. 2569: สโตร์รับซื้อเข้าสินค้าที่ตัวเองเป็นต้นทาง
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createReceivingHarness, makePngDataUrl } from './helpers/receiving-fake-db.mjs';
import { fetchStockedProductIds, resolveStockGroupForDepartment, validatePurchasePack, stockSourceProductSql } from '../src/models/stock-source.model.js';

// SQLite stands in for the relational rule; MySQL is verified on staging.
function stockDb() {
  const sql = new DatabaseSync(':memory:');
  sql.exec(`CREATE TABLE products(id INTEGER, name TEXT, product_group_id INTEGER, is_active INTEGER);
    CREATE TABLE product_groups(id INTEGER, is_active INTEGER);
    CREATE TABLE product_group_links(product_id INTEGER, product_group_id INTEGER, is_primary INTEGER);
    CREATE TABLE product_group_withdraw_sources(product_group_id INTEGER, source_department_id INTEGER);
    -- group 13 = เครื่องดื่ม(คันคลอง) stocked by store 29, group 14 = เครื่องดื่ม(สันกำแพง) by store 30, group 99 inactive
    INSERT INTO product_groups VALUES(13,1),(14,1),(99,0),(3,1);
    INSERT INTO product_group_withdraw_sources VALUES(13,29),(14,30),(99,29);
    INSERT INTO products VALUES
      (583,'โค้กขวด',13,1),      -- KK only
      (590,'Singha',14,1),       -- primary SK, also linked to KK
      (736,'โค้กกระป๋อง',14,1),  -- SK only
      (700,'ของกลุ่มยกเลิก',99,1),
      (7,'หมูสามชั้น',3,1);
    INSERT INTO product_group_links VALUES(583,13,1),(590,14,1),(590,13,0),(736,14,1),(700,99,1),(7,3,1);`);
  return { sql, query: async (q, args = []) => [sql.prepare(q).all(...args)] };
}

test('stock source: a store stocks products of the groups it is the withdraw source of (primary or linked), never inactive groups', async () => {
  const db = stockDb();
  const all = [583, 590, 736, 700, 7];
  assert.deepEqual([...await fetchStockedProductIds(db, 29, all)].sort((a, b) => a - b), [583, 590]);
  assert.deepEqual([...await fetchStockedProductIds(db, 30, all)].sort((a, b) => a - b), [590, 736]);
  assert.deepEqual([...await fetchStockedProductIds(db, 10, all)], []);
  assert.deepEqual([...await fetchStockedProductIds(db, 29, [])], []);
  assert.deepEqual([...await fetchStockedProductIds(db, 'x', all)], []);
  assert.equal((stockSourceProductSql('p').match(/\?/g) || []).length, 2, 'two department placeholders');
  db.sql.close();
});

test('stock source: purchase group follows the receiving store, so Singha bought by KK store is KK stock, not a transfer from SK', async () => {
  const db = stockDb();
  assert.equal(await resolveStockGroupForDepartment(db, { productId: 590, departmentId: 29 }), 13);
  assert.equal(await resolveStockGroupForDepartment(db, { productId: 590, departmentId: 30 }), 14);
  assert.equal(await resolveStockGroupForDepartment(db, { productId: 583, departmentId: 29 }), 13);
  assert.equal(await resolveStockGroupForDepartment(db, { productId: 736, departmentId: 29 }), null);
  assert.equal(await resolveStockGroupForDepartment(db, { productId: 700, departmentId: 29 }), null, 'inactive group is ignored');
  assert.equal(await resolveStockGroupForDepartment(db, { productId: 7, departmentId: 10 }), null);
  assert.equal(await resolveStockGroupForDepartment(db, { productId: 0, departmentId: 29 }), null);
  db.sql.close();
});

test('purchase pack validation: >1 up to 10000 with a label; empty/0 clears', () => {
  assert.deepEqual(validatePurchasePack({ packSize: 24, packUnitLabel: ' ลัง ' }), { ok: true, pack: { pack_size: 24, pack_unit_label: 'ลัง' } });
  assert.deepEqual(validatePurchasePack({ packSize: '12', packUnitLabel: 'แพ็ค' }).pack, { pack_size: 12, pack_unit_label: 'แพ็ค' });
  for (const packSize of ['', null, undefined, 0, '0']) assert.deepEqual(validatePurchasePack({ packSize }), { ok: true, pack: null });
  for (const packSize of [1, 0.5, -24, 10001, 'abc', 2.0001]) assert.equal(validatePurchasePack({ packSize, packUnitLabel: 'ลัง' }).ok, false, String(packSize));
  assert.equal(validatePurchasePack({ packSize: 24, packUnitLabel: '  ' }).ok, false);
});

test('receiving: store buying goods it stocks records a purchase into its own stock, shows pack, and is not asked for an off-order reason', async () => {
  const h = await createReceivingHarness({ prepareCount: false, testDate: '2026-10-20' });
  // product 12 is primary in group 5 (another store, dept 20) and also linked to group 4 (store 30)
  h.state.products.push({ id: 12, product_group_id: 5, name: 'Singha SYNTHETIC', default_price: 60, unit_id: 2, is_countable: 1 });
  h.state.productGroupLinks = [{ product_id: 12, product_group_id: 5 }, { product_id: 12, product_group_id: 4 }];
  h.state.withdrawSources = [{ product_group_id: 4, source_department_id: 30 }, { product_group_id: 5, source_department_id: 20 }];
  h.state.purchasePacks = [{ product_id: 12, pack_size: '12.000', pack_unit_label: 'ลัง' }];
  const store = { id: 32, name: 'สโตร์', role: 'user', branch_id: 1, department_id: 30 };
  const created = await h.invoke('createDocument', { user: store, body: { client_uuid: 'store-buy', kind: 'manual_receipt', delivery_date: h.today, supplier_master_id: 8, order_item_ids: [] } });
  assert.equal(created.statusCode, 201);
  const params = { id: String(created.body.data.id) };
  const saved = await h.invoke('saveCount', { user: store, params, body: { client_uuid: 'store-buy', lines: [{ product_id: 12, counted_quantity: '27', unit_text: 'กก.' }] } });
  assert.equal(saved.statusCode, 200);
  const line = saved.body.data.lines[0];
  assert.equal(line.stock_purchase, true);
  assert.deepEqual(JSON.parse(JSON.stringify(line.pack)), { pack_size: 12, pack_unit_label: 'ลัง' });
  assert.equal((await h.invoke('updateDocument', { user: store, params, body: { lines: [{ id: line.id, review_decision: 'missing_bill' }] } })).statusCode, 200);
  assert.equal((await h.invoke('addSignature', { user: store, params, body: { role: 'receiver', image_data_url: makePngDataUrl() } })).statusCode, 200);
  assert.equal((await h.invoke('confirmDocument', { user: store, params })).statusCode, 200);
  const item = h.state.orderItems.find(oi => Number(oi.product_id) === 12);
  assert.equal(Number(item.source_product_group_id), 4, 'recorded under the group this store stocks');
  const tx = h.state.inventoryTransactions.filter(t => Number(t.product_id) === 12);
  assert.deepEqual(tx.map(t => [t.transaction_type, Number(t.department_id), Number(t.quantity)]), [['receive', 30, 27]]);
  assert.equal(h.state.inventoryBalances.get('12:30').quantity, 27);
  assert.equal(h.state.inventoryBalances.get('12:20'), undefined, 'the other store is untouched');
});

test('receiving: a kitchen receiving off-order goods keeps the reason prompt (no stock_purchase) and its old group', async () => {
  const h = await createReceivingHarness({ prepareCount: false, testDate: '2026-10-20' });
  h.state.withdrawSources = [{ product_group_id: 4, source_department_id: 30 }];
  const kitchen = { id: 12, name: 'ครัว', role: 'user', branch_id: 1, department_id: 10 };
  const created = await h.invoke('createDocument', { user: kitchen, body: { client_uuid: 'kitchen-buy', kind: 'manual_receipt', delivery_date: h.today, supplier_master_id: 8, order_item_ids: [] } });
  const params = { id: String(created.body.data.id) };
  const saved = await h.invoke('saveCount', { user: kitchen, params, body: { client_uuid: 'kitchen-buy', lines: [{ product_id: 7, counted_quantity: '1', unit_text: 'กก.' }] } });
  assert.equal(saved.statusCode, 200);
  assert.equal(saved.body.data.lines[0].stock_purchase, undefined);
  assert.equal(saved.body.data.lines[0].pack, undefined);
});
