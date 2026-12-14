// PRD-10: แก้จำนวนที่ผลิตย้อนหลัง ต้องปรับวัตถุดิบที่ตัดตามสัดส่วนเดียวกัน แล้ว reflow ยอด
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import * as balanceLock from '../src/models/inventory-balance-lock.js';
import * as bangkokDate from '../src/utils/bangkok-date.js';
import * as stockLedger from '../src/utils/stock-ledger.js';

// โหลด inventory.model จริง แต่เปลี่ยน database เป็นฐานปลอมใน memory (ไม่ต่อฐานจริง)
async function loadInventoryModel(pool) {
  const context = vm.createContext({ console, process: { env: {} }, setTimeout, clearTimeout, Date });
  const source = await readFile(new URL('../src/models/inventory.model.js', import.meta.url), 'utf8');
  const mod = new vm.SourceTextModule(source, { context });
  const deps = {
    './inventory-balance-lock.js': balanceLock,
    '../config/database.js': { default: pool },
    '../utils/bangkok-date.js': bangkokDate,
    '../utils/stock-ledger.js': stockLedger
  };
  await mod.link((specifier) => {
    const exports = deps[specifier];
    assert.ok(exports, `Unexpected dependency: ${specifier}`);
    return new vm.SyntheticModule(Object.keys(exports), function () {
      for (const [key, value] of Object.entries(exports)) this.setExport(key, value);
    }, { context });
  });
  await mod.evaluate();
  return mod.namespace;
}

const row = (id, productId, type, quantity, referenceType, referenceId, createdAt) => ({
  id, product_id: productId, department_id: 7, transaction_type: type, quantity,
  balance_before: 0, balance_after: 0, reference_type: referenceType, reference_id: referenceId,
  notes: '', created_at: createdAt
});

function fakePool(transactions) {
  const state = { transactions: transactions.map((item) => ({ ...item })), balances: new Map() };
  const find = (id) => state.transactions.find((item) => item.id === Number(id));
  const connection = {
    beginTransaction: async () => {},
    commit: async () => {},
    rollback: async () => {},
    release: () => {},
    query: async (sql, params = []) => {
      const text = sql.replace(/\s+/g, ' ').trim();
      if (/^SHOW TABLES/.test(text)) return [[{ t: 'inventory_balance' }]];
      if (/information_schema\.STATISTICS/.test(text)) return [[{ INDEX_NAME: 'ft_product_search' }]];
      if (/^INSERT INTO inventory_balance/.test(text)) {
        const [productId, departmentId, quantity] = params;
        const key = `${productId}:${departmentId}`;
        if (/VALUES\(quantity\)/.test(text)) state.balances.set(key, Number(quantity));
        else if (!state.balances.has(key)) state.balances.set(key, 0);
        return [{}];
      }
      if (/FROM inventory_balance/.test(text)) {
        return [[{ quantity: state.balances.get(`${params[0]}:${params[1]}`) ?? 0 }]];
      }
      if (/^SELECT id, reference_id, department_id, product_id, transaction_type, quantity, notes FROM inventory_transactions WHERE id = \?/.test(text)) {
        const found = find(params[0]);
        return [found ? [found] : []];
      }
      if (/^SELECT reference_type FROM inventory_transactions WHERE id = \?/.test(text)) {
        const found = find(params[0]);
        return [found ? [{ reference_type: found.reference_type }] : []];
      }
      if (/WHERE reference_type = 'production_transform' AND reference_id = \? ORDER BY id ASC FOR UPDATE/.test(text)) {
        return [state.transactions.filter((item) => item.reference_type === 'production_transform' && item.reference_id === params[0])];
      }
      if (/^UPDATE inventory_transactions SET quantity = \? WHERE id = \?$/.test(text)) {
        find(params[1]).quantity = Number(params[0]);
        return [{}];
      }
      if (/^UPDATE inventory_transactions SET notes = CASE/.test(text)) return [{}];
      if (/WHERE product_id = \? AND department_id = \? ORDER BY created_at ASC, id ASC FOR UPDATE/.test(text)) {
        return [state.transactions
          .filter((item) => item.product_id === params[0] && item.department_id === params[1])
          .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id - b.id)
          .map((item) => ({ ...item }))];
      }
      if (/^UPDATE inventory_transactions SET quantity = \?, balance_before = \?, balance_after = \? WHERE id = \?/.test(text)) {
        Object.assign(find(params[3]), { quantity: Number(params[0]), balance_before: Number(params[1]), balance_after: Number(params[2]) });
        return [{}];
      }
      if (/FROM inventory_transactions it JOIN products p/.test(text)) return [[{ ...find(params[0]) }]];
      throw new Error(`unexpected SQL: ${text}`);
    }
  };
  return { state, pool: { getConnection: async () => connection, query: connection.query } };
}

const transformRows = () => [
  row(1, 10, 'receive', 20, 'order', 'ORD-1', '2026-12-10 01:00:00'),
  row(2, 11, 'receive', 5, 'order', 'ORD-1', '2026-12-10 01:00:00'),
  row(3, 10, 'adjustment', -4, 'production_transform', 'PRD-1', '2026-12-10 03:00:00'),
  row(4, 11, 'adjustment', -1.5, 'production_transform', 'PRD-1', '2026-12-10 03:00:00'),
  row(5, 50, 'receive', 10, 'production_transform', 'PRD-1', '2026-12-10 03:00:00')
];

test('PRD-10 แก้จำนวนผลิต 10 → 5: วัตถุดิบที่ตัดลดครึ่งหนึ่ง และยอดคงเหลือคืนตาม', async () => {
  const { state, pool } = fakePool(transformRows());
  const model = await loadInventoryModel(pool);
  const result = await model.updateProductionTransform({ transactionId: 5, outputQuantity: 5, userDepartmentId: 7 });

  const qty = (id) => state.transactions.find((item) => item.id === id).quantity;
  assert.equal(qty(5), 5);
  assert.equal(qty(3), -2);
  assert.equal(qty(4), -0.75);
  assert.equal(state.balances.get('10:7'), 18, 'หมูสับ 20 − 2');
  assert.equal(state.balances.get('11:7'), 4.25, 'กระเทียม 5 − 0.75');
  assert.equal(state.balances.get('50:7'), 5);
  // ผลมาจาก vm context อื่น เทียบผ่าน JSON
  assert.deepEqual(JSON.parse(JSON.stringify(result.ingredient_changes.map((item) => [item.product_id, item.quantity_before, item.quantity_after]))), [[10, 4, 2], [11, 1.5, 0.75]]);
});

test('PRD-10 เพิ่มจำนวนผลิตก็ตัดวัตถุดิบเพิ่มตามสัดส่วน (ปัด 2 ตำแหน่ง)', async () => {
  const { state, pool } = fakePool(transformRows());
  const model = await loadInventoryModel(pool);
  await model.updateProductionTransform({ transactionId: 5, outputQuantity: 13, userDepartmentId: 7 });
  const qty = (id) => state.transactions.find((item) => item.id === id).quantity;
  assert.equal(qty(3), -5.2);
  assert.equal(qty(4), -1.95);
});

test('PRD-10 แก้เฉพาะหมายเหตุ/จำนวนเท่าเดิม ไม่แตะวัตถุดิบ', async () => {
  const { state, pool } = fakePool(transformRows());
  const model = await loadInventoryModel(pool);
  const result = await model.updateProductionTransform({ transactionId: 5, outputQuantity: 10, notes: 'ทดสอบ', userDepartmentId: 7 });
  assert.equal(state.transactions.find((item) => item.id === 3).quantity, -4);
  assert.equal(result.ingredient_changes.length, 0);
});

test('PRD-10 reference_id ชน (สินค้าผลิตได้ 2 ตัว) ไม่ปรับวัตถุดิบแบบเดา', async () => {
  const rows = [...transformRows(), row(6, 51, 'receive', 3, 'production_transform', 'PRD-1', '2026-12-10 03:00:00')];
  const { state, pool } = fakePool(rows);
  const model = await loadInventoryModel(pool);
  await assert.rejects(
    model.updateProductionTransform({ transactionId: 5, outputQuantity: 5, userDepartmentId: 7 }),
    (error) => error.statusCode === 409 && error.code === 'AMBIGUOUS_REFERENCE'
  );
  assert.equal(state.transactions.find((item) => item.id === 5).quantity, 10);
});
