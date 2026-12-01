// DB ปลอมสำหรับจัดของส่งสาขา/สติกเกอร์: เก็บแถวใน memory ตาม SQL ที่ model ใช้
// จำลอง pool.getConnection + transaction + SELECT ... FOR UPDATE (ล็อกค้างจน commit/rollback)
// และหน่วง 1 ms ต่อ query ให้คำขอพร้อมกันสลับกันเหมือนเครือข่ายจริง

const tick = () => new Promise((resolve) => setTimeout(resolve, 1));

export const createPackingFakeDb = ({
  packs = [],
  inventoryRows = [],
  snapshots = [],
  statuses = [],
  productGroups = new Map(),
  branchNames = {}
} = {}) => {
  const state = {
    scans: [],
    removed: [],
    statuses: new Set(statuses.map(([date, branchId]) => `${date}|${branchId}`)),
    withdrawUses: new Map(),
    withdrawals: new Map(),
    snapshots: new Map(snapshots.map((row) => [Number(row.transaction_id), row])),
    inventoryRows,
    packs,
    sql: []
  };
  let nextScanId = 1;
  const locks = new Map(); // key → { owner, release: Promise }

  const acquire = async (owner, key) => {
    for (;;) {
      const held = locks.get(key);
      if (!held || held.owner === owner) break;
      await held.released;
    }
    if (!locks.has(key)) {
      let release;
      const released = new Promise((resolve) => { release = resolve; });
      locks.set(key, { owner, released, release });
      owner.held.push(key);
    }
  };
  const releaseAll = (owner) => {
    for (const key of owner.held) {
      const held = locks.get(key);
      if (held?.owner === owner) {
        locks.delete(key);
        held.release();
      }
    }
    owner.held = [];
  };

  const scanRow = (row) => ({ ...row, branch_name: branchNames[row.branch_id] || `สาขา#${row.branch_id}` });

  const run = async (owner, sql, params = []) => {
    await tick();
    state.sql.push(sql);
    if (/^\s*(CREATE TABLE|ALTER TABLE)/.test(sql)) return [[]];
    if (/SHOW COLUMNS/.test(sql)) return [[{ Field: 'over_quantity' }]];
    if (/FROM product_pack_sizes/.test(sql)) {
      return [state.packs.filter((pack) => params.map(Number).includes(Number(pack.product_id)))];
    }
    if (/FOR UPDATE/.test(sql) && /FROM inventory_transactions WHERE id = \?/.test(sql)) {
      if (owner) await acquire(owner, `tx:${params[0]}`);
      return [[{ id: params[0] }]];
    }
    if (/FROM branches WHERE id = \? FOR UPDATE/.test(sql)) {
      if (owner) await acquire(owner, `br:${params[0]}`);
      return [[{ id: params[0] }]];
    }
    if (/FROM inventory_transactions it/.test(sql)) {
      const row = state.inventoryRows.find((r) => Number(r.id) === Number(params[0]));
      if (!row) return [[]];
      const snap = state.snapshots.get(Number(row.id));
      return [[{
        ...row,
        snapshot_transaction_id: snap ? snap.transaction_id : null,
        snapshot_pack_size: snap ? snap.pack_size : null,
        snapshot_pack_unit_label: snap ? snap.pack_unit_label : null
      }]];
    }
    if (/FROM transform_sticker_batches WHERE transaction_id/.test(sql)) {
      const snap = state.snapshots.get(Number(params[0]));
      return [snap ? [snap] : []];
    }
    if (/INSERT INTO transform_sticker_batches/.test(sql)) {
      const [transactionId, productId, packSize, packUnitLabel, batchQuantity, copies] = params;
      state.snapshots.set(Number(transactionId), { transaction_id: transactionId, product_id: productId, pack_size: packSize, pack_unit_label: packUnitLabel, batch_quantity: batchQuantity, copies });
      return [{ affectedRows: 1 }];
    }
    if (/INSERT INTO production_packing_status/.test(sql)) {
      state.statuses.add(`${params[0]}|${params[1]}`);
      return [{ affectedRows: 1 }];
    }
    if (/DELETE FROM production_packing_status/.test(sql)) {
      state.statuses.delete(`${params[0]}|${params[1]}`);
      return [{ affectedRows: 1 }];
    }
    if (/FROM production_packing_status WHERE pack_date = \? AND branch_id = \?/.test(sql)) {
      return [state.statuses.has(`${params[0]}|${params[1]}`) ? [{ branch_id: params[1], packed_at: new Date() }] : []];
    }
    if (/FROM production_packing_status/.test(sql)) {
      return [[...state.statuses]
        .filter((key) => key.startsWith(`${params[0]}|`))
        .map((key) => ({ branch_id: Number(key.split('|')[1]), packed_by: 1, packed_at: new Date() }))];
    }
    if (/FROM withdraw_sticker_uses wsu/.test(sql)) {
      const use = state.withdrawUses.get(String(params[0]));
      return [use ? [use] : []];
    }
    if (/FROM inventory_withdrawals WHERE id = \?/.test(sql)) {
      const number = state.withdrawals.get(Number(params[0]));
      return [number ? [{ withdrawal_number: number }] : []];
    }
    if (/INSERT INTO withdraw_sticker_uses/.test(sql)) {
      const [code, transactionId, withdrawalId, productId, quantity] = params;
      if (state.withdrawUses.has(code)) throw Object.assign(new Error('dup'), { code: 'ER_DUP_ENTRY' });
      state.withdrawUses.set(code, { sticker_code: code, transaction_id: transactionId, withdrawal_id: withdrawalId, product_id: productId, quantity });
      return [{ affectedRows: 1 }];
    }
    if (/UNION ALL/.test(sql) && /withdraw_sticker_uses/.test(sql)) {
      const id = Number(params[0]);
      return [[
        ...state.scans.filter((s) => Number(s.transaction_id) === id && s.sticker_code).map((s) => ({ sticker_code: s.sticker_code, quantity: s.quantity })),
        ...[...state.withdrawUses.values()].filter((u) => Number(u.transaction_id) === id).map((u) => ({ sticker_code: u.sticker_code, quantity: u.quantity }))
      ]];
    }
    if (/WHERE s\.sticker_code = \?/.test(sql)) {
      const row = state.scans.find((scan) => scan.sticker_code === params[0]);
      return [row ? [scanRow(row)] : []];
    }
    if (/SUM\(quantity\) AS packed/.test(sql)) {
      const [date, productId] = params;
      const sums = new Map();
      for (const s of state.scans) {
        if (s.pack_date !== date || Number(s.product_id) !== Number(productId)) continue;
        sums.set(s.branch_id, (sums.get(s.branch_id) || 0) + Number(s.quantity));
      }
      return [[...sums].map(([branch_id, packed]) => ({ branch_id, packed }))];
    }
    if (/SELECT \* FROM production_packing_scans WHERE id = \? AND pack_date/.test(sql)) {
      const [id, date, branchId] = params;
      return [state.scans.filter((s) => s.id === Number(id) && s.pack_date === date && s.branch_id === Number(branchId))];
    }
    if (/SELECT \* FROM production_packing_scans WHERE id = \?/.test(sql)) {
      return [state.scans.filter((s) => s.id === Number(params[0]))];
    }
    if (/FROM production_packing_scans/.test(sql) && /SELECT/.test(sql)) {
      const [date, branchId] = params;
      return [state.scans.filter((scan) => scan.pack_date === date && (branchId === undefined || scan.branch_id === Number(branchId)))];
    }
    if (/INSERT INTO production_packing_scans/.test(sql)) {
      const manual = /'manual'/.test(sql);
      const [packDate, branchId, productId, quantity] = params;
      const stickerCode = manual ? null : params[4];
      if (stickerCode && state.scans.some((scan) => scan.sticker_code === stickerCode)) {
        throw Object.assign(new Error('dup'), { code: 'ER_DUP_ENTRY' });
      }
      state.scans.push({
        id: nextScanId++, pack_date: packDate, branch_id: Number(branchId), product_id: Number(productId), quantity: Number(quantity),
        source: manual ? 'manual' : 'scan', sticker_code: stickerCode, transaction_id: manual ? null : params[5],
        created_by: manual ? params[4] : params[6], over_quantity: Number(manual ? params[5] : params[7]) || 0,
        created_at: new Date()
      });
      return [{ insertId: nextScanId - 1 }];
    }
    if (/INSERT INTO production_packing_removed/.test(sql)) {
      const keys = ['scan_id', 'pack_date', 'branch_id', 'product_id', 'quantity', 'source', 'sticker_code', 'transaction_id', 'over_quantity', 'created_by', 'created_at', 'reason', 'moved_to_branch_id', 'removed_by'];
      state.removed.push(Object.fromEntries(keys.map((key, i) => [key, params[i]])));
      return [{ insertId: state.removed.length }];
    }
    if (/DELETE FROM production_packing_scans WHERE id = \?/.test(sql)) {
      const index = state.scans.findIndex((s) => s.id === Number(params[0]));
      if (index >= 0) state.scans.splice(index, 1);
      return [{ affectedRows: index >= 0 ? 1 : 0 }];
    }
    if (/FROM products p/.test(sql) && /product_group_links/.test(sql)) {
      const [productId, ...groupIds] = params;
      const groups = productGroups.get(Number(productId)) || [];
      return [groups.some((g) => groupIds.map(Number).includes(g)) ? [{ id: productId }] : []];
    }
    throw new Error(`unexpected SQL: ${sql}`);
  };

  const db = {
    state,
    get scans() { return state.scans; },
    query: (sql, params) => run(null, sql, params),
    getConnection: async () => {
      await tick();
      const owner = { held: [] };
      return {
        query: (sql, params) => run(owner, sql, params),
        beginTransaction: async () => {},
        commit: async () => { releaseAll(owner); },
        rollback: async () => { releaseAll(owner); },
        release: () => { releaseAll(owner); }
      };
    }
  };
  return db;
};

// สติกเกอร์ปลอม (ข้ามการค้นจริง) ใช้กับ scanStickerForBranch({ findSticker })
export const fakeSticker = (overrides = {}) => async (code) => {
  const text = String(code);
  if (!/^\d{12}$/.test(text)) return { status: 'invalid' };
  return {
    status: 'ok',
    sticker: {
      code: text,
      transaction_id: Number(text.slice(0, 8)),
      sequence: Number(text.slice(8)),
      product_id: 146,
      product_name: 'หน่อไม้ซุป',
      quantity_per_sticker: 1,
      sequence_valid: true,
      produced_at: new Date(),
      ...overrides
    }
  };
};
