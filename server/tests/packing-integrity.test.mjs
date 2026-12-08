// ความถูกต้องของข้อมูล สติกเกอร์แปรรูป → จัดของส่งสาขา → เบิก (บั๊กข้อมูล 1 ธ.ค. 2026)
// 6 กรณีแรก port จาก SSD tmp/packing-bughunt-20261201/verify.mjs: ล้มบนฐาน 6aebd6cf และผ่านหลังแก้
import assert from 'node:assert/strict';
import { test } from 'node:test';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import {
  adjustPackedManually,
  clearPackingLinesCache,
  getPackingOverview,
  removePackingEntry,
  scanStickerForBranch,
  setBranchPacked
} from '../src/models/production-packing.model.js';
import {
  DEFAULT_TRANSFORM_STICKER_MAX_AGE_DAYS,
  DEFAULT_TRANSFORM_STICKER_START_DATE,
  backfillStickerSnapshots,
  findTransformSticker,
  getLotAgeDays,
  getStickerMaxAgeDays,
  getStickerStartDate,
  isBeforeStickerStart
} from '../src/models/transform-sticker.model.js';
import {
  checkTransformQuantityEdit,
  lookupStickerForWithdraw,
  prepareWithdrawStickers,
  recordWithdrawStickers
} from '../src/models/sticker-usage.model.js';
import { encodeTransformStickerCode } from '../src/utils/transform-sticker-code.js';
import { createPackingFakeDb, fakeSticker } from './helpers/packing-fake-db.mjs';

// เทสต์ชุดนี้ใช้ล็อตวันที่เก่า: ปิดตัวตัดวันเริ่มใช้สติกเกอร์ (เทสต์เฉพาะส่งค่า startDate เอง)
process.env.TRANSFORM_STICKER_START_DATE = 'none';

const TX = 1462910;
const code = (seq, tx = TX) => encodeTransformStickerCode(tx, seq);
const DATE = '2026-12-01';
const ORDER = [
  { branch_id: 1, branch_name: 'สาขาคันคลอง', department_name: 'ครัว', product_id: 146, product_name: 'หน่อไม้ซุป', unit_abbr: 'ถุง', quantity: '3' },
  { branch_id: 3, branch_name: 'สาขาสันกำแพง', department_name: 'ครัว', product_id: 146, product_name: 'หน่อไม้ซุป', unit_abbr: 'ถุง', quantity: '2' },
  { branch_id: 3, branch_name: 'สาขาสันกำแพง', department_name: 'ครัว', product_id: 300, product_name: 'ไก่ย่าง', unit_abbr: 'กก.', quantity: '4.5' }
];
const getOrderItems = async () => ORDER;
const base = { date: DATE, branchId: 1, groupIds: [8], getOrderItems, userId: 7 };
const total = (db, branchId = 1) => db.scans.filter((s) => s.branch_id === branchId).reduce((sum, s) => sum + Number(s.quantity), 0);
const fresh = (options) => {
  clearPackingLinesCache();
  return createPackingFakeDb(options);
};
const batchRow = (quantity, overrides = {}) => ({
  id: TX, reference_id: 'PRD-1', product_id: 146, department_id: 5, quantity: String(quantity),
  created_at: new Date('2026-11-30T02:00:00Z'), product_name: 'หน่อไม้ซุป', product_code: 'P146',
  unit_name: 'ถุง', unit_abbr: 'ถุง', department_name: 'ผลิต', ...overrides
});

// ---------- verify.mjs กรณี 1: เปลี่ยน "บรรจุแพ็คละ" หลังพิมพ์ ----------
test('[verify 1] sticker quantity keeps the pack size snapshotted when the transform was saved', async () => {
  const snapshot = { transaction_id: TX, pack_size: '5.000', pack_unit_label: 'ถุง', copies: 3 };
  const qtyOf = async (pack) => {
    const db = createPackingFakeDb({ inventoryRows: [batchRow(12)], snapshots: [snapshot], packs: pack ? [{ product_id: 146, pack_size: String(pack), pack_unit_label: 'ถุง' }] : [] });
    const out = [];
    for (const seq of [1, 2, 3]) out.push((await findTransformSticker(code(seq), { db })).sticker);
    return out;
  };
  for (const pack of [10, 0, 5]) {
    const stickers = await qtyOf(pack);
    assert.deepEqual(stickers.map((s) => s.quantity_per_sticker), [5, 5, 2], `pack now ${pack}`);
    assert.ok(stickers.every((s) => s.sequence_valid && s.snapshot && s.pack_size === 5));
  }
  // แถวเก่าที่ไม่มี snapshot: พฤติกรรมเดิม (ตามแพ็คปัจจุบัน)
  const legacy = createPackingFakeDb({ inventoryRows: [batchRow(12)], packs: [{ product_id: 146, pack_size: '10', pack_unit_label: 'ถุง' }] });
  const old = [];
  for (const seq of [1, 2]) old.push((await findTransformSticker(code(seq), { db: legacy })).sticker);
  assert.deepEqual(old.map((s) => s.quantity_per_sticker), [10, 2]);
  assert.equal(old[0].snapshot, false);
});

// ---------- verify.mjs กรณี 2: แก้ล็อต 10 → 6 แล้วยิงดวง 7–10 ----------
test('[verify 2] stickers beyond the current batch are rejected by packing scan and withdraw lookup', async () => {
  const db = fresh({ inventoryRows: [batchRow(6)] });
  for (const seq of [7, 8, 9, 10]) {
    const result = await scanStickerForBranch({ ...base, db, code: code(seq) });
    assert.equal(result.status, 'beyond_batch', `seq ${seq}`);
    assert.equal((await lookupStickerForWithdraw(code(seq), { db })).status, 'beyond_batch');
  }
  assert.equal(db.scans.length, 0);
  // ดวงที่ 6 ยังใช้ได้
  assert.equal((await scanStickerForBranch({ ...base, db, code: code(6) })).status, 'ok');
});

// ---------- verify.mjs กรณี 3: สองเครื่องยิงพร้อมกันตอนเหลือ 1 ----------
test('[verify 3] two simultaneous scans cannot exceed the order unnoticed', async () => {
  const db = fresh();
  const findSticker = fakeSticker();
  await scanStickerForBranch({ ...base, db, code: '014629100001', findSticker });
  await scanStickerForBranch({ ...base, db, code: '014629100002', findSticker });
  const results = await Promise.all(['014629100003', '014629100004'].map((c) => scanStickerForBranch({ ...base, db, code: c, findSticker })));
  assert.deepEqual(results.map((r) => r.status).sort(), ['ok', 'over']);
  assert.equal(total(db), 3);
});

// ---------- verify.mjs กรณี 4: สองเครื่องกด − พร้อมกันตอนมี 1 ----------
test('[verify 4] two simultaneous minus taps cannot drive packed below zero', async () => {
  const db = fresh();
  await adjustPackedManually({ ...base, db, productId: 146, delta: 1 });
  const results = await Promise.all([1, 2].map(() => adjustPackedManually({ ...base, db, productId: 146, delta: -1 })));
  assert.deepEqual(results.map((r) => r.status).sort(), ['below_zero', 'ok']);
  assert.equal(total(db), 0);
});

// ---------- verify.mjs กรณี 5: ดวงเกินล็อต + ล็อต 30 วัน + สาขาจัดเสร็จแล้ว ----------
test('[verify 5] beyond-batch, old lot and already-packed branch each return their own status', async () => {
  const old = new Date(Date.parse(`${DATE}T03:00:00Z`) - 30 * 86_400_000);
  // ทั้งสามอย่างพร้อมกัน (ตามที่ทดลอง): ไม่บันทึก
  let db = fresh({ statuses: [[DATE, 1]] });
  const all = await scanStickerForBranch({ ...base, db, code: '014629100009', findSticker: fakeSticker({ sequence_valid: false, produced_at: old }) });
  assert.equal(all.status, 'beyond_batch');
  assert.equal(db.scans.length, 0);

  // สาขาจัดเสร็จแล้ว: สแกน/กด ได้ branch_packed จนกว่าจะเปิดแก้
  const packed = await scanStickerForBranch({ ...base, db, code: '014629100001', findSticker: fakeSticker() });
  assert.equal(packed.status, 'branch_packed');
  assert.equal((await adjustPackedManually({ ...base, db, productId: 146, delta: 1 })).status, 'branch_packed');
  assert.equal(db.scans.length, 0);
  await setBranchPacked({ date: DATE, branchId: 1, packed: false, db });
  assert.equal((await scanStickerForBranch({ ...base, db, code: '014629100001', findSticker: fakeSticker() })).status, 'ok');

  // ล็อตเก่า: ต้องยืนยัน
  db = fresh();
  const oldLot = await scanStickerForBranch({ ...base, db, code: '014629100002', findSticker: fakeSticker({ produced_at: old }) });
  assert.equal(oldLot.status, 'old_lot');
  assert.equal(oldLot.age_days, 30);
  assert.equal(oldLot.max_age_days, DEFAULT_TRANSFORM_STICKER_MAX_AGE_DAYS);
  assert.equal(db.scans.length, 0);
  const confirmed = await scanStickerForBranch({ ...base, db, code: '014629100002', allowOld: true, findSticker: fakeSticker({ produced_at: old }) });
  assert.equal(confirmed.status, 'ok');
  assert.equal(confirmed.age_days, 30);
});

// ---------- verify.mjs กรณี 6: กด + เองเกินที่สั่ง ----------
test('[verify 6] manual + cannot silently exceed the order', async () => {
  const db = fresh();
  const statuses = [];
  for (let i = 0; i < 7; i += 1) statuses.push((await adjustPackedManually({ ...base, db, productId: 146, delta: 1 })).status);
  assert.deepEqual(statuses, ['ok', 'ok', 'ok', 'over', 'over', 'over', 'over']);
  assert.equal(total(db), 3);
  const confirmed = await adjustPackedManually({ ...base, db, productId: 146, delta: 1, allowOver: true });
  assert.equal(confirmed.status, 'ok');
  assert.equal(confirmed.over_quantity, 1);
  assert.equal(db.scans.at(-1).over_quantity, 1, 'over amount recorded on the row');
});

test('scan over the order: status over with over_by; allow_over records the sticker and the over amount', async () => {
  const db = fresh();
  const findSticker = fakeSticker({ quantity_per_sticker: 2 });
  assert.equal((await scanStickerForBranch({ ...base, db, code: '014629100001', findSticker })).status, 'ok');
  const over = await scanStickerForBranch({ ...base, db, code: '014629100002', findSticker });
  assert.equal(over.status, 'over');
  assert.equal(over.over_by, 1);
  const confirmed = await scanStickerForBranch({ ...base, db, code: '014629100002', findSticker, allowOver: true });
  assert.equal(confirmed.status, 'ok');
  assert.equal(confirmed.over_quantity, 1);
  assert.equal(db.scans.at(-1).sticker_code, '014629100002');
  assert.equal(total(db), 4);
});

// ---------- ข้อ 1: บันทึกแปรรูปซ้ำเมื่อกดซ้ำ ----------
const loadInventoryModel = async (pool) => {
  const deps = {
    './inventory-balance-lock.js': await import('../src/models/inventory-balance-lock.js'),
    '../config/database.js': { default: pool },
    '../utils/bangkok-date.js': await import('../src/utils/bangkok-date.js'),
    '../utils/stock-ledger.js': await import('../src/utils/stock-ledger.js'),
    './transform-sticker.model.js': await import('../src/models/transform-sticker.model.js'),
    './sticker-usage.model.js': await import('../src/models/sticker-usage.model.js')
  };
  const context = vm.createContext({ console, process: { env: {} }, Date, Intl });
  const mod = new vm.SourceTextModule(await readFile(new URL('../src/models/inventory.model.js', import.meta.url), 'utf8'), { context });
  await mod.link((specifier) => {
    assert.ok(Object.hasOwn(deps, specifier), `Unexpected dependency: ${specifier}`);
    const exports = deps[specifier];
    return new vm.SyntheticModule(Object.keys(exports), function () {
      for (const [key, value] of Object.entries(exports)) this.setExport(key, value);
    }, { context });
  });
  await mod.evaluate();
  return mod.namespace;
};

const transformPool = () => {
  const state = { tx: [], requests: new Map(), snapshots: [], nextId: TX };
  const query = async (sql, params = []) => {
    if (/^\s*SHOW/.test(sql)) return [[{ Field: 'over_quantity', Key_name: 'ft', Tables: 'x' }]];
    if (/^\s*(CREATE|ALTER)/.test(sql)) return [[]];
    if (/information_schema/.test(sql)) return [[{ INDEX_NAME: 'ft_product_search' }]];
    if (/FROM departments WHERE id = \?/.test(sql)) return [[{ id: params[0], name: 'ครัวกลาง' }]];
    if (/FROM products\s+WHERE id = \? AND is_active/.test(sql)) return [[{ id: params[0], code: 'P146', name: 'หน่อไม้ซุป', product_group_id: 8 }]];
    if (/FROM product_pack_sizes/.test(sql)) return [[{ product_id: 146, pack_size: '5.000', pack_unit_label: 'ถุง' }]];
    if (/inventory_balance/.test(sql)) return /SELECT/.test(sql) ? [[{ quantity: 0 }]] : [{ affectedRows: 1 }];
    if (/INSERT INTO inventory_transactions/.test(sql)) {
      const id = state.nextId++;
      state.tx.push({ id, product_id: params[0], department_id: params[1], transaction_type: 'receive', reference_type: 'production_transform', quantity: params[2], balance_before: params[3], balance_after: params[4], created_at: params.at(-1) });
      return [{ insertId: id }];
    }
    if (/FROM inventory_transactions\s+WHERE product_id = \?/.test(sql)) return [state.tx.filter((r) => r.product_id === params[0])];
    if (/FROM inventory_transactions\s+WHERE id IN/.test(sql)) return [state.tx.filter((r) => params.includes(r.id))];
    if (/UPDATE inventory_transactions/.test(sql)) return [{ affectedRows: 1 }];
    if (/INSERT INTO transform_sticker_batches/.test(sql)) { state.snapshots.push(params); return [{ affectedRows: 1 }]; }
    if (/INSERT INTO production_transform_requests/.test(sql)) {
      if (state.requests.has(params[0])) throw Object.assign(new Error('dup'), { code: 'ER_DUP_ENTRY' });
      state.requests.set(params[0], { request_key: params[0], fingerprint: params[1], created_by: params[2], result_json: null });
      return [{ affectedRows: 1 }];
    }
    if (/UPDATE production_transform_requests/.test(sql)) {
      state.requests.get(params[1]).result_json = params[0];
      return [{ affectedRows: 1 }];
    }
    if (/FROM production_transform_requests/.test(sql)) return [state.requests.has(params[0]) ? [state.requests.get(params[0])] : []];
    throw new Error(`unexpected SQL: ${sql}`);
  };
  return {
    state,
    query,
    getConnection: async () => ({ query, beginTransaction: async () => {}, commit: async () => {}, rollback: async () => {}, release: () => {} })
  };
};

test('[fix 1] retrying a transform save with the same request key returns the first result, no second transform', async () => {
  const pool = transformPool();
  const model = await loadInventoryModel(pool);
  const { getBangkokDateKey } = await import('../src/utils/bangkok-date.js');
  const input = {
    transformDate: getBangkokDateKey(), departmentId: 20, outputProductId: 146, outputQuantity: 12,
    ingredients: [], createdBy: 7, allowedOutputGroupIds: [8], requestKey: 'k-0123456789abcdef'
  };
  const first = await model.createProductionTransform(input);
  // เน็ตหลุดหลังบันทึก → หน้ากดบันทึกอีกครั้งด้วยรหัสเดิม
  const retry = await model.createProductionTransform(input);
  assert.equal(pool.state.tx.length, 1, 'only one receive row');
  assert.equal(retry.replayed, true);
  assert.equal(retry.output.transaction_id, first.output.transaction_id);
  assert.equal(retry.reference_id, first.reference_id);
  // snapshot แพ็คตอนบันทึก: 12 แพ็คละ 5 = 3 ดวง
  assert.deepEqual(first.output.sticker, { pack_size: 5, pack_unit_label: 'ถุง', copies: 3 });
  assert.equal(pool.state.snapshots.length, 1);
  // รหัสเดิมแต่จำนวนต่าง = ใช้ผิด
  await assert.rejects(model.createProductionTransform({ ...input, outputQuantity: 13 }), (error) => error.statusCode === 409);
  // ไม่ส่งรหัส = พฤติกรรมเดิม (client เก่า)
  await model.createProductionTransform({ ...input, requestKey: undefined });
  assert.equal(pool.state.tx.length, 2);
  await assert.rejects(model.createProductionTransform({ ...input, requestKey: 'bad key!' }), (error) => error.statusCode === 400);
});

// ---------- ข้อ 3: แก้จำนวนแปรรูปต่ำกว่าดวงที่ใช้แล้ว ----------
test('[fix 3] editing a transform below what its used stickers add up to is rejected', async () => {
  const db = fresh({ inventoryRows: [batchRow(10)] });
  for (const seq of [1, 2, 3]) assert.equal((await scanStickerForBranch({ ...base, db, code: code(seq), allowOver: true })).status, 'ok');
  db.state.withdrawUses.set(code(5), { sticker_code: code(5), transaction_id: TX, withdrawal_id: 1, product_id: 146, quantity: 1 });
  const conn = await db.getConnection();
  const blocked = await checkTransformQuantityEdit(conn, { transactionId: TX, productId: 146, newQuantity: 4 });
  assert.deepEqual(blocked, { used_count: 4, used_quantity: 4, max_sequence: 5, copies_after: 4 });
  assert.ok(await checkTransformQuantityEdit(conn, { transactionId: TX, productId: 146, newQuantity: 3 }));
  assert.equal(await checkTransformQuantityEdit(conn, { transactionId: TX, productId: 146, newQuantity: 5 }), null);
  assert.equal(await checkTransformQuantityEdit(conn, { transactionId: 999, productId: 146, newQuantity: 1 }), null, 'no used stickers = free to edit');
  await conn.release();
});

// ---------- ข้อ 7: ลบรายการ: ตรวจกลุ่ม + เก็บประวัติ ----------
test('[fix 7] removing a packing entry checks product-group scope and keeps an audit row', async () => {
  const db = fresh({ productGroups: new Map([[146, [8]]]) });
  await scanStickerForBranch({ ...base, db, code: '014629100001', findSticker: fakeSticker() });
  const entryId = db.scans[0].id;
  const outsider = await removePackingEntry({ id: entryId, date: DATE, branchId: 1, userId: 9, groupIds: [10], db, getOrderItems: async () => [] });
  assert.equal(outsider.status, 'forbidden');
  assert.equal(db.scans.length, 1);
  await setBranchPacked({ date: DATE, branchId: 1, packed: true, db });
  assert.equal((await removePackingEntry({ id: entryId, date: DATE, branchId: 1, userId: 7, groupIds: [8], db, getOrderItems })).status, 'branch_packed');
  await setBranchPacked({ date: DATE, branchId: 1, packed: false, db });
  const removed = await removePackingEntry({ id: entryId, date: DATE, branchId: 1, userId: 7, groupIds: [8], db, getOrderItems });
  assert.equal(removed.status, 'ok');
  assert.equal(db.scans.length, 0);
  assert.equal(db.state.removed.length, 1);
  assert.equal(db.state.removed[0].sticker_code, '014629100001');
  assert.equal(db.state.removed[0].removed_by, 7);
  assert.equal(db.state.removed[0].reason, 'remove');
  assert.equal((await removePackingEntry({ id: entryId, date: DATE, branchId: 1, userId: 7, groupIds: [8], db, getOrderItems })).status, 'not_found');
  // ลบแล้วยิงดวงเดิมได้อีก
  assert.equal((await scanStickerForBranch({ ...base, db, code: '014629100001', findSticker: fakeSticker() })).status, 'ok');
});

// ---------- ข้อ 8: เบิกด้วยสติกเกอร์ ----------
test('[fix 8] a sticker leaves one way only: withdrawn stickers cannot be packed or re-withdrawn, packed ones cannot be withdrawn', async () => {
  const db = fresh({ inventoryRows: [batchRow(10)] });
  db.state.withdrawals.set(55, 'WDR-20261201-000001');
  // ดวง 2 จัดส่งสาขาแล้ว
  assert.equal((await scanStickerForBranch({ ...base, db, code: code(2) })).status, 'ok');
  const conn = await db.getConnection();
  // ดวงที่จัดส่งแล้ว เบิกไม่ได้
  await assert.rejects(recordWithdrawStickers(conn, { withdrawalId: 55, stickerCodes: [code(1), code(2)], productIds: [146], createdBy: 7 }), (e) => e.statusCode === 409 && e.code === 'STICKER_PACKED');
  // สินค้าไม่ตรงกับรายการเบิก
  await assert.rejects(recordWithdrawStickers(conn, { withdrawalId: 55, stickerCodes: [code(1)], productIds: [999], createdBy: 7 }), (e) => e.code === 'STICKER_PRODUCT_MISMATCH');
  await assert.rejects(recordWithdrawStickers(conn, { withdrawalId: 55, stickerCodes: ['123'], productIds: [146] }), (e) => e.statusCode === 400);
  const recorded = await recordWithdrawStickers(conn, { withdrawalId: 55, stickerCodes: [code(1), code(1), code(3)], productIds: [146], createdBy: 7 });
  assert.deepEqual(recorded.map((r) => r.code), [code(1), code(3)]);
  await conn.release();
  // เบิกซ้ำอีกใบไม่ได้
  const conn2 = await db.getConnection();
  await assert.rejects(recordWithdrawStickers(conn2, { withdrawalId: 56, stickerCodes: [code(1)], productIds: [146] }), (e) => e.code === 'STICKER_WITHDRAWN' && /WDR-20261201-000001/.test(e.message));
  await conn2.release();
  // หน้าเบิกสแกนแล้วรู้ทันที
  assert.equal((await lookupStickerForWithdraw(code(1), { db })).status, 'withdrawn');
  const packedLookup = await lookupStickerForWithdraw(code(2), { db });
  assert.equal(packedLookup.status, 'packed');
  assert.equal(packedLookup.packed_to_branch_id, 1);
  assert.equal((await lookupStickerForWithdraw(code(4), { db })).status, 'ok');
  // ดวงที่เบิกแล้วจัดส่งสาขาไม่ได้
  const scanWithdrawn = await scanStickerForBranch({ ...base, db, code: code(1) });
  assert.equal(scanWithdrawn.status, 'withdrawn');
  assert.equal(scanWithdrawn.withdrawal.withdrawal_number, 'WDR-20261201-000001');
});

// ---------- ข้อ 9: อายุล็อต ----------
test('[fix 9] old-lot threshold is one named default (7 days, not decided by the owner) overridable by env', () => {
  assert.equal(DEFAULT_TRANSFORM_STICKER_MAX_AGE_DAYS, 7);
  assert.equal(getStickerMaxAgeDays({}), 7);
  assert.equal(getStickerMaxAgeDays({ TRANSFORM_STICKER_MAX_AGE_DAYS: '3' }), 3);
  assert.equal(getStickerMaxAgeDays({ TRANSFORM_STICKER_MAX_AGE_DAYS: 'x' }), 7);
  // วันไทย: ผลิต 30 พ.ย. 23:30 น. (16:30 UTC) จัดของ 1 ธ.ค. = 1 วัน
  assert.equal(getLotAgeDays(new Date('2026-11-30T16:30:00Z'), '2026-12-01'), 1);
  assert.equal(getLotAgeDays(new Date('2026-11-30T17:30:00Z'), '2026-12-01'), 0);
  assert.equal(getLotAgeDays(null, '2026-12-01'), null);
});

// ---------- ข้อ 10: endpoint ที่หน้าใหม่ต้องใช้ ----------
test('[fix 10] not_in_order lists the branches that ordered it; duplicate names the holder; move sticker in one call', async () => {
  const db = fresh();
  const chicken = fakeSticker({ product_id: 300, product_name: 'ไก่ย่าง', quantity_per_sticker: 1.5 });
  const notInOrder = await scanStickerForBranch({ ...base, db, code: '030000000001', findSticker: chicken });
  assert.equal(notInOrder.status, 'not_in_order');
  assert.deepEqual(notInOrder.ordered_by, [{ branch_id: 3, branch_name: 'สาขาสันกำแพง', ordered: 4.5, packed: 0 }]);

  const findSticker = fakeSticker();
  assert.equal((await scanStickerForBranch({ ...base, db, branchId: 3, code: '014629100001', findSticker })).status, 'ok');
  const dup = await scanStickerForBranch({ ...base, db, code: '014629100001', findSticker });
  assert.equal(dup.status, 'duplicate');
  assert.equal(dup.packed_to_branch_id, 3);
  assert.equal(dup.same_branch, false);
  assert.ok(dup.entry_id > 0);

  const moved = await scanStickerForBranch({ ...base, db, code: '014629100001', findSticker, move: true });
  assert.equal(moved.status, 'ok');
  assert.equal(moved.moved_from.branch_id, 3);
  assert.equal(total(db, 3), 0);
  assert.equal(total(db, 1), 1);
  assert.equal(db.state.removed[0].reason, 'move');
  assert.equal(db.state.removed[0].moved_to_branch_id, 1);
  // ย้ายเข้าสาขาที่จัดเสร็จแล้วไม่ได้
  await setBranchPacked({ date: DATE, branchId: 3, packed: true, db });
  assert.equal((await scanStickerForBranch({ ...base, db, branchId: 3, code: '014629100001', findSticker, move: true })).status, 'branch_packed');
  assert.equal(total(db, 1), 1);
});

test('[fix 10] manual adjust sets an exact (decimal) quantity; not below what stickers already add up to', async () => {
  const db = fresh();
  const set = await adjustPackedManually({ ...base, db, branchId: 3, productId: 300, quantity: 2.5 });
  assert.equal(set.status, 'ok');
  assert.equal(set.line.packed, 2.5);
  assert.equal((await adjustPackedManually({ ...base, db, branchId: 3, productId: 300, quantity: '4.25' })).line.packed, 4.25);
  assert.equal((await adjustPackedManually({ ...base, db, branchId: 3, productId: 300, quantity: 4.25 })).unchanged, true);
  assert.equal((await adjustPackedManually({ ...base, db, branchId: 3, productId: 300, quantity: 5 })).status, 'over');
  assert.equal((await adjustPackedManually({ ...base, db, branchId: 3, productId: 300, delta: -0.75 })).line.packed, 3.5);
  assert.equal((await adjustPackedManually({ ...base, db, branchId: 3, productId: 300, quantity: -1 })).status, 'invalid');
  // ยิงสติกเกอร์ไว้ 1 → ตั้งยอดเป็น 0 ไม่ได้ (ต้องลบดวงแทน)
  await scanStickerForBranch({ ...base, db, code: '014629100001', findSticker: fakeSticker() });
  const below = await adjustPackedManually({ ...base, db, productId: 146, quantity: 0 });
  assert.equal(below.status, 'below_stickers');
  assert.equal(below.sticker_quantity, 1);
});

test('[fix 6] overview flags a packed branch whose order still has missing lines', async () => {
  const db = fresh({ statuses: [[DATE, 1]] });
  const overview = await getPackingOverview({ date: DATE, groupIds: [8], db, getOrderItems });
  const kk = overview.find((b) => b.branch_id === 1);
  assert.ok(kk.packed_at);
  assert.equal(kk.needs_more, true);
  assert.equal(overview.find((b) => b.branch_id === 3).needs_more, false);
});

// ---------- ปิดสาขาต้องรอรายการที่กำลังบันทึก (ล็อกสาขาเดียวกับสแกน) ----------
test('closing a branch waits for a scan in flight: no sticker lands after the branch is closed', async () => {
  const db = fresh();
  let closing = null;
  // จังหวะร้าย: สแกนตรวจแล้วว่าสาขายังไม่ปิด → อีกเครื่องกดปิดสาขาตรงนั้นพอดี → สแกนบันทึกต่อ
  const getConnection = db.getConnection;
  db.getConnection = async () => {
    const conn = await getConnection();
    const query = conn.query;
    conn.query = async (sql, params) => {
      const result = await query(sql, params);
      if (!closing && /FROM production_packing_status WHERE pack_date = \? AND branch_id = \?/.test(sql)) {
        closing = setBranchPacked({ date: DATE, branchId: 1, packed: true, db });
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      return result;
    };
    return conn;
  };
  const scan = await scanStickerForBranch({ ...base, db, code: '014629100001', findSticker: fakeSticker() });
  await closing;
  assert.equal(scan.status, 'ok');
  const statusAt = db.state.sql.findIndex((sql) => /INSERT INTO production_packing_status/.test(sql));
  const scanAt = db.state.sql.findIndex((sql) => /INSERT INTO production_packing_scans/.test(sql));
  assert.ok(scanAt >= 0 && statusAt > scanAt, `branch closed (sql #${statusAt}) before the scan was saved (sql #${scanAt})`);
  // ปิดแล้ว: ดวงต่อไปไม่เข้า
  assert.equal((await scanStickerForBranch({ ...base, db, code: '014629100002', findSticker: fakeSticker() })).status, 'branch_packed');
  assert.equal(total(db, 1), 1);
  // เปิดแก้ก็ใช้ล็อกเดียวกัน
  db.getConnection = getConnection;
  await setBranchPacked({ date: DATE, branchId: 1, packed: false, db });
  assert.ok(db.state.sql.filter((sql) => /FROM branches WHERE id = \? FOR UPDATE/.test(sql)).length >= 3);
});

test('scan and manual adjust return the saved entry id so the page can undo exactly that entry', async () => {
  const db = fresh();
  const scanned = await scanStickerForBranch({ ...base, db, code: '014629100001', findSticker: fakeSticker() });
  assert.equal(scanned.status, 'ok');
  assert.equal(scanned.entry_id, db.scans[0].id);
  const adjusted = await adjustPackedManually({ ...base, db, branchId: 3, productId: 300, quantity: 2.5 });
  assert.equal(adjusted.entry_id, db.scans[1].id);
  const undo = await removePackingEntry({ ...base, db, id: scanned.entry_id });
  assert.equal(undo.status, 'ok');
  assert.equal(total(db, 1), 0);
});

// ---------- วันเริ่มใช้สติกเกอร์ (เจ้าของสั่ง 8 ธ.ค. 2026: นับจากของที่ผลิตตั้งแต่ 8 ธ.ค.) ----------
test('[start date] lots produced before the start date cannot be scanned or withdrawn; lots from that day can', async () => {
  assert.equal(DEFAULT_TRANSFORM_STICKER_START_DATE, '2026-12-08');
  assert.equal(getStickerStartDate({}), '2026-12-08');
  assert.equal(getStickerStartDate({ TRANSFORM_STICKER_START_DATE: '2026-12-20' }), '2026-12-20');
  assert.equal(getStickerStartDate({ TRANSFORM_STICKER_START_DATE: 'none' }), null);
  assert.equal(getStickerStartDate({ TRANSFORM_STICKER_START_DATE: 'bad' }), '2026-12-08');

  // ตัดตามวันไทย: 7 ธ.ค. 23:59 น. = ก่อนเริ่ม, 8 ธ.ค. 00:00 น. = เริ่มแล้ว
  const lastOld = new Date('2026-12-07T16:59:00Z');
  const firstNew = new Date('2026-12-07T17:00:00Z');
  assert.equal(isBeforeStickerStart(lastOld, '2026-12-08'), true);
  assert.equal(isBeforeStickerStart(firstNew, '2026-12-08'), false);
  assert.equal(isBeforeStickerStart(null, '2026-12-08'), false);
  assert.equal(isBeforeStickerStart(lastOld, null), false);

  const START = '2026-12-08';
  const scanBase = { ...base, date: '2026-12-09', startDate: START };
  let db = fresh();
  const oldScan = await scanStickerForBranch({ ...scanBase, db, code: code(1), findSticker: fakeSticker({ produced_at: lastOld }) });
  assert.equal(oldScan.status, 'before_start');
  assert.equal(oldScan.start_date, START);
  assert.equal(db.scans.length, 0);
  // ยืนยันเกิน/ล็อตเก่า/ย้าย ก็ผ่านไม่ได้
  const forced = await scanStickerForBranch({ ...scanBase, db, code: code(1), allowOver: true, allowOld: true, move: true, findSticker: fakeSticker({ produced_at: lastOld }) });
  assert.equal(forced.status, 'before_start');
  assert.equal(db.scans.length, 0);
  // กดเองยังนับของเก่าได้
  assert.equal((await adjustPackedManually({ ...scanBase, db, productId: 146, quantity: 2 })).status, 'ok');

  db = fresh();
  const newScan = await scanStickerForBranch({ ...scanBase, db, code: code(1), findSticker: fakeSticker({ produced_at: firstNew }) });
  assert.equal(newScan.status, 'ok');
  assert.equal(db.scans.length, 1);

  // หน้าเบิก: ดูดวงและบันทึกใบเบิก
  db = fresh();
  assert.equal((await lookupStickerForWithdraw(code(2), { db, startDate: START, findSticker: fakeSticker({ produced_at: lastOld }) })).status, 'before_start');
  assert.equal((await lookupStickerForWithdraw(code(2), { db, startDate: START, findSticker: fakeSticker({ produced_at: firstNew }) })).status, 'ok');
  await assert.rejects(
    prepareWithdrawStickers(db, { stickerCodes: [code(2)], productIds: [146], startDate: START, findSticker: fakeSticker({ produced_at: lastOld }) }),
    (error) => error.code === 'STICKER_BEFORE_START' && error.statusCode === 409
  );
  assert.equal((await prepareWithdrawStickers(db, { stickerCodes: [code(2)], productIds: [146], startDate: START, findSticker: fakeSticker({ produced_at: firstNew }) })).length, 1);
});

test('[start date] lots saved from the start date by older code get a pack-size snapshot once', async () => {
  const inserted = [];
  const db = {
    async query(sql, params = []) {
      if (/FROM inventory_transactions it/.test(sql) && /tsb\.transaction_id IS NULL/.test(sql)) {
        assert.ok(params[0] instanceof Date && params[0] <= new Date('2026-12-07T17:00:00Z'));
        return [[
          { id: 500, product_id: 146, quantity: '12.000', created_at: new Date('2026-12-07T16:00:00Z') },
          { id: 501, product_id: 146, quantity: '12.000', created_at: new Date('2026-12-08T02:00:00Z') },
          { id: 502, product_id: 300, quantity: '4.500', created_at: new Date('2026-12-08T03:00:00Z') }
        ]];
      }
      if (/FROM product_pack_sizes/.test(sql)) {
        return [Number(params[0]) === 146 ? [{ product_id: 146, pack_size: '5.000', pack_unit_label: 'ถุง' }] : []];
      }
      if (/INSERT IGNORE INTO transform_sticker_batches/.test(sql)) { inserted.push(params); return [{ affectedRows: 1 }]; }
      return [[]];
    }
  };
  assert.equal(await backfillStickerSnapshots(db, { startDate: '2026-12-08' }), 2);
  // ล็อต 7 ธ.ค. (ก่อนเริ่ม) ไม่แตะ; 12 ถุงแพ็ค 5 = 3 ดวง; ของชั่งไม่มีแพ็ค = 1 ดวง
  assert.deepEqual(inserted, [[501, 146, 5, 'ถุง', 12, 3], [502, 300, null, null, 4.5, 1]]);
  assert.equal(await backfillStickerSnapshots(db, { startDate: null }), 0);
});

// ---------- ป้าย "กดเอง": บรรทัดที่ไม่ได้ผ่านการยิง (เจ้าของสั่ง 8 ธ.ค. 2026 แบบเบา: แสดงให้ตรวจย้อนหลัง ไม่บังคับยิง) ----------
test('[manual] lines packed by hand are reported per line and per branch; scanned lines are not', async () => {
  const db = fresh();
  // สาขา 1: หน่อไม้ ยิง 2 ดวง + กดเอง 1 → manual 1; สาขา 3: ไก่ย่าง กดเองทั้งหมด, หน่อไม้ ยิงล้วน
  for (const seq of [1, 2]) assert.equal((await scanStickerForBranch({ ...base, db, code: code(seq), findSticker: fakeSticker() })).status, 'ok');
  const adjusted = await adjustPackedManually({ ...base, db, productId: 146, quantity: 3 });
  assert.equal(adjusted.status, 'ok');
  assert.equal(adjusted.line.manual, 1);
  const weighed = await adjustPackedManually({ ...base, branchId: 3, db, productId: 300, quantity: 4.5 });
  assert.equal(weighed.line.manual, 4.5);
  const scanned = await scanStickerForBranch({ ...base, branchId: 3, db, code: code(3), findSticker: fakeSticker() });
  assert.equal(scanned.status, 'ok');
  assert.equal(scanned.line.manual, 0);

  const overview = await getPackingOverview({ date: DATE, groupIds: [8], db, getOrderItems });
  const kk = overview.find((b) => b.branch_id === 1);
  const sk = overview.find((b) => b.branch_id === 3);
  assert.equal(kk.manual_lines, 1);
  assert.equal(kk.lines.find((l) => l.product_id === 146).manual, 1);
  assert.equal(sk.manual_lines, 1);
  assert.equal(sk.lines.find((l) => l.product_id === 300).manual, 4.5);
  assert.equal(sk.lines.find((l) => l.product_id === 146).manual, 0);

  // ลดยอดที่กดเองกลับ: ป้ายหาย
  const back = await adjustPackedManually({ ...base, db, productId: 146, quantity: 2 });
  assert.equal(back.line.manual, 0);
  assert.equal((await getPackingOverview({ date: DATE, groupIds: [8], db, getOrderItems })).find((b) => b.branch_id === 1).manual_lines, 0);
});
