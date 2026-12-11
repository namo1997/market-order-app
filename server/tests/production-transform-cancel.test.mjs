// ยกเลิกรายการแปรรูป: คืนวัตถุดิบ + เอาสินค้าออก, เก็บสำเนา, กันยกเลิกซ้ำ/ข้ามแผนก/ล็อตที่ยิงจัดของแล้ว
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  cancelProductionTransform,
  listProductionTransformCancellations,
  previewProductionTransformCancel,
  resetCancellationTableCacheForTest
} from '../src/models/production-transform-cancel.model.js';

const PRODUCTS = [
  { id: 10, name: 'หมูสับ', code: 'RM10', unit_label: 'กก.' },
  { id: 11, name: 'กระเทียม', code: 'RM11', unit_label: 'กก.' },
  { id: 50, name: 'ไส้อั่ว', code: 'FG50', unit_label: 'แพ็ค' },
  { id: 51, name: 'แหนม', code: 'FG51', unit_label: 'แพ็ค' }
];

const tx = (id, productId, type, quantity, referenceId, departmentId = 7) => ({
  id, product_id: productId, department_id: departmentId, transaction_type: type, quantity,
  balance_before: 0, balance_after: 0, reference_type: 'production_transform', reference_id: referenceId,
  notes: '', created_by: 3, created_at: '2026-12-11T02:00:00.000Z'
});

const fakeDb = ({ rows, packing = [], packingTableMissing = false } = {}) => {
  const state = {
    transactions: rows.map((row) => ({ ...row })),
    packing: packing.map((row) => ({ ...row })),
    cancellations: [],
    locks: [],
    log: [],
    committed: 0,
    rolledBack: 0
  };
  const connection = {
    beginTransaction: async () => { state.log.push('BEGIN'); },
    commit: async () => { state.committed += 1; state.log.push('COMMIT'); },
    rollback: async () => { state.rolledBack += 1; state.log.push('ROLLBACK'); },
    release: () => {},
    query: async (sql, params = []) => {
      state.log.push(sql.replace(/\s+/g, ' ').trim());
      if (/CREATE TABLE/.test(sql)) return [[]];
      if (/INSERT INTO inventory_balance/.test(sql)) {
        state.locks.push(`${params[1]}:${params[0]}`);
        return [{}];
      }
      if (/FROM inventory_balance/.test(sql)) return [[{ quantity: '0' }]];
      if (/FROM inventory_transactions it WHERE it\.id = \?/.test(sql)) {
        return [state.transactions.filter((row) => row.id === Number(params[0]))];
      }
      if (/FROM inventory_transactions it\s+WHERE it\.reference_type = 'production_transform'/.test(sql)) {
        const [referenceId, departmentId] = params;
        return [state.transactions
          .filter((row) => row.reference_id === referenceId && row.department_id === Number(departmentId))
          .sort((a, b) => a.id - b.id)];
      }
      if (/FROM production_transform_cancellations WHERE output_transaction_id/.test(sql)) {
        return [state.cancellations.filter((row) => row.output_transaction_id === Number(params[0]))];
      }
      if (/FROM production_packing_scans/.test(sql)) {
        if (packingTableMissing) throw Object.assign(new Error('missing'), { code: 'ER_NO_SUCH_TABLE' });
        return [[{ total: state.packing.filter((row) => row.transaction_id === Number(params[0])).length }]];
      }
      if (/FROM products p/.test(sql)) {
        return [PRODUCTS.filter((product) => params.includes(product.id))];
      }
      if (/INSERT INTO production_transform_cancellations/.test(sql)) {
        const [referenceId, outputTxId, departmentId, productId, quantity, producedAt, producedBy, snapshot, cancelledBy] = params;
        if (state.cancellations.some((row) => row.output_transaction_id === outputTxId)) {
          throw Object.assign(new Error('dup'), { code: 'ER_DUP_ENTRY' });
        }
        state.cancellations.push({
          reference_id: referenceId, output_transaction_id: outputTxId, department_id: departmentId,
          output_product_id: productId, output_quantity: quantity, produced_at: producedAt,
          produced_by: producedBy, rows_snapshot: snapshot, cancelled_by: cancelledBy
        });
        return [{ insertId: state.cancellations.length }];
      }
      if (/DELETE FROM inventory_transactions WHERE id IN/.test(sql)) {
        const ids = new Set(params.map(Number));
        state.transactions = state.transactions.filter((row) => !ids.has(row.id));
        return [{ affectedRows: ids.size }];
      }
      if (/FROM production_transform_cancellations c/.test(sql)) {
        return [state.cancellations.map((row) => ({ ...row, cancelled_by_name: 'หัวหน้าผลิต' }))];
      }
      throw new Error(`unexpected SQL: ${sql}`);
    }
  };
  const recalculated = [];
  const recalculatePairs = async (_conn, pairs) => {
    recalculated.push(...pairs);
    return new Map(pairs.map((pair) => [`${pair.productId}|${pair.departmentId}`, { quantity: 99 }]));
  };
  return { state, connection, recalculatePairs, recalculated };
};

const sampleRows = () => [
  tx(100, 10, 'adjustment', -3, 'PRD-1'),
  tx(101, 11, 'adjustment', -0.5, 'PRD-1'),
  tx(102, 50, 'receive', 20, 'PRD-1'),
  tx(200, 10, 'adjustment', -1, 'PRD-2'),
  tx(201, 51, 'receive', 5, 'PRD-2')
];

test('ยกเลิก: ลบทั้งชุด (วัตถุดิบ+สินค้า) เก็บสำเนา แล้ว reflow ทุกสินค้าที่แตะ', async () => {
  resetCancellationTableCacheForTest();
  const { state, connection, recalculatePairs, recalculated } = fakeDb({ rows: sampleRows() });
  const result = await cancelProductionTransform({
    transactionId: 102, userId: 3, userDepartmentId: 7, db: connection, recalculatePairs
  });

  assert.deepEqual(state.transactions.map((row) => row.id), [200, 201], 'เหลือเฉพาะรายการแปรรูปอื่น');
  assert.equal(state.cancellations.length, 1);
  const saved = state.cancellations[0];
  assert.equal(saved.output_transaction_id, 102);
  assert.equal(saved.cancelled_by, 3);
  assert.deepEqual(JSON.parse(saved.rows_snapshot).map((row) => row.id), [100, 101, 102], 'สำเนาครบทุกแถวกู้คืนได้');
  assert.deepEqual(
    recalculated.map((pair) => `${pair.productId}:${pair.departmentId}`).sort(),
    ['10:7', '11:7', '50:7']
  );
  assert.equal(state.committed, 1);
  assert.equal(result.output.product_name, 'ไส้อั่ว');
  assert.equal(result.output.quantity, 20);
  assert.deepEqual(result.ingredients.map((row) => [row.product_name, row.quantity]), [['หมูสับ', 3], ['กระเทียม', 0.5]]);
  assert.equal(result.output.balance_after, 99);
});

test('ยกเลิก: ล็อกยอดคงเหลือก่อนล็อกแถว ledger (ลำดับเดียวกับเส้นทางอื่น กัน deadlock)', async () => {
  resetCancellationTableCacheForTest();
  const { state, connection, recalculatePairs } = fakeDb({ rows: sampleRows() });
  await cancelProductionTransform({ transactionId: 102, userDepartmentId: 7, db: connection, recalculatePairs });
  const firstLock = state.log.findIndex((line) => line.startsWith('INSERT INTO inventory_balance'));
  const forUpdateGroup = state.log.findIndex((line) => line.includes("reference_type = 'production_transform'") && line.includes('FOR UPDATE'));
  assert.ok(firstLock > 0 && forUpdateGroup > firstLock);
  assert.deepEqual(state.locks, ['7:10', '7:11', '7:50'], 'ล็อกเรียงตามรหัสสินค้า');
});

test('ยกเลิกซ้ำ: ครั้งที่สองแจ้งว่าถูกยกเลิกไปแล้ว ไม่แตะ ledger', async () => {
  resetCancellationTableCacheForTest();
  const { state, connection, recalculatePairs } = fakeDb({ rows: sampleRows() });
  await cancelProductionTransform({ transactionId: 102, userDepartmentId: 7, db: connection, recalculatePairs });
  await assert.rejects(
    cancelProductionTransform({ transactionId: 102, userDepartmentId: 7, db: connection, recalculatePairs }),
    (error) => error.statusCode === 409 && error.code === 'ALREADY_CANCELLED'
  );
  assert.equal(state.cancellations.length, 1);
  assert.equal(state.rolledBack, 1);
});

test('ห้ามยกเลิกล็อตที่สติกเกอร์ถูกยิงจัดของแล้ว', async () => {
  resetCancellationTableCacheForTest();
  const { state, connection, recalculatePairs } = fakeDb({
    rows: sampleRows(),
    packing: [{ transaction_id: 102 }, { transaction_id: 102 }]
  });
  const preview = await previewProductionTransformCancel({ transactionId: 102, userDepartmentId: 7, db: connection });
  assert.equal(preview.can_cancel, false);
  assert.equal(preview.packed_scans, 2);
  await assert.rejects(
    cancelProductionTransform({ transactionId: 102, userDepartmentId: 7, db: connection, recalculatePairs }),
    (error) => error.statusCode === 409 && error.code === 'ALREADY_PACKED' && /2 ดวง/.test(error.message)
  );
  assert.equal(state.transactions.length, 5, 'ไม่ลบอะไร');
  assert.equal(state.cancellations.length, 0);
});

test('ไม่มีตารางจัดของ (ยังไม่เคยเปิดหน้าจัดของ) ก็ยกเลิกได้', async () => {
  resetCancellationTableCacheForTest();
  const { state, connection, recalculatePairs } = fakeDb({ rows: sampleRows(), packingTableMissing: true });
  await cancelProductionTransform({ transactionId: 201, userDepartmentId: 7, db: connection, recalculatePairs });
  assert.deepEqual(state.transactions.map((row) => row.id), [100, 101, 102]);
});

test('ห้ามยกเลิกข้ามแผนก (แอดมินยกเลิกได้)', async () => {
  resetCancellationTableCacheForTest();
  const { connection, recalculatePairs, state } = fakeDb({ rows: sampleRows() });
  await assert.rejects(
    cancelProductionTransform({ transactionId: 102, userDepartmentId: 8, db: connection, recalculatePairs }),
    (error) => error.statusCode === 403
  );
  await cancelProductionTransform({ transactionId: 102, userDepartmentId: 1, isAdmin: true, db: connection, recalculatePairs });
  assert.equal(state.cancellations.length, 1);
});

test('ยกเลิกได้เฉพาะแถวรับเข้าจากการแปรรูป ไม่ใช่แถววัตถุดิบหรือรายการอื่น', async () => {
  resetCancellationTableCacheForTest();
  const other = { ...tx(300, 50, 'receive', 4, 'ORD-9'), reference_type: 'order' };
  const { connection, recalculatePairs } = fakeDb({ rows: [...sampleRows(), other] });
  for (const id of [100, 300]) {
    await assert.rejects(
      cancelProductionTransform({ transactionId: id, userDepartmentId: 7, db: connection, recalculatePairs }),
      (error) => error.statusCode === 400
    );
  }
  await assert.rejects(
    cancelProductionTransform({ transactionId: 'abc', userDepartmentId: 7, db: connection, recalculatePairs }),
    (error) => error.statusCode === 400
  );
  await assert.rejects(
    cancelProductionTransform({ transactionId: 999, userDepartmentId: 7, db: connection, recalculatePairs }),
    (error) => error.statusCode === 404
  );
});

test('reference_id ชนกัน (มีสินค้าผลิตได้ 2 ตัวในชุด) ไม่ยกเลิกเดา ต้องให้แอดมินดู', async () => {
  resetCancellationTableCacheForTest();
  const rows = [tx(1, 10, 'adjustment', -1, 'PRD-X'), tx(2, 50, 'receive', 1, 'PRD-X'), tx(3, 51, 'receive', 1, 'PRD-X')];
  const { connection, recalculatePairs, state } = fakeDb({ rows });
  await assert.rejects(
    cancelProductionTransform({ transactionId: 2, userDepartmentId: 7, db: connection, recalculatePairs }),
    (error) => error.code === 'AMBIGUOUS_REFERENCE'
  );
  assert.equal(state.transactions.length, 3);
});

test('พรีวิว: บอกสินค้าที่เอาออกและวัตถุดิบที่คืน ไม่แก้ข้อมูล', async () => {
  resetCancellationTableCacheForTest();
  const { connection, state } = fakeDb({ rows: sampleRows() });
  const preview = await previewProductionTransformCancel({ transactionId: 102, userDepartmentId: 7, db: connection });
  assert.equal(preview.can_cancel, true);
  assert.equal(preview.output.unit_label, 'แพ็ค');
  assert.deepEqual(preview.ingredients.map((row) => row.product_id), [10, 11]);
  assert.equal(state.transactions.length, 5);
  assert.ok(!state.log.some((line) => /DELETE|INSERT/.test(line)));
});

test('รายการที่ถูกยกเลิก: ไม่มีตารางก็คืนว่าง', async () => {
  const db = { query: async () => { throw Object.assign(new Error('missing'), { code: 'ER_NO_SUCH_TABLE' }); } };
  assert.deepEqual(await listProductionTransformCancellations({ departmentId: 7, db }), []);
});
