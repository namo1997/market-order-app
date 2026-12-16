import './helpers/console-to-stderr.mjs'; // first: code under test logs to stdout, see helper
import test, { after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { expressRequest } from './helpers/express-request.mjs';
import * as model from '../src/models/payables.model.js';
import { dropEditsFromBody, dropMatches, dropPortion, dropSql, editsFromBody, payableWarnings, autoSaveAllowed, placeSplit, splitCheck, splitFromValue,
  splitSaveProblem } from '../src/models/payables-logic.js';
import payablesRoutes, { resetPinAttemptsForTests } from '../src/routes/payables.routes.js';
import { signScopedToken } from '../src/utils/jwt.js';
import pool from '../src/config/database.js';

// เจ้าของ (16 ธ.ค. 2569): "ปัญหาคือใน 1 บิลสินค้าเก็บหลายที่" → เลือก "แบบที่ 1 แบ่งยอดในบิลเดียว"
// บิลเดียวแบ่งยอดเป็นหลายที่ลงของ เช่น คันคลอง–ผลิต 3,000 / สันกำแพง–หน้าร้าน 1,500 · รวมต้องเท่ายอดบิลก่อนบันทึก · ยอดตามที่นับส่วนของแต่ละที่
const realQuery = pool.query;
after(async () => { pool.query = realQuery; await pool.end().catch(() => {}); });
afterEach(() => { pool.query = realQuery; model.resetPayablesTablesForTests(); resetPinAttemptsForTests(); });
const NOW = new Date('2026-12-16T05:00:00Z');
const human = { userId: null, name: 'บัญชี (PIN)', rateKey: 'pin:t' };
const claude = { userId: null, name: model.AGENT_NAME, agent: true, sid: 's1', rateKey: 'agent:s1' };
const SHOPS = { 1: 'ร้านทดสอบหนึ่ง', 2: 'ร้านทดสอบสอง' };
const KK_SK = [{ place: 'kk', section: 'production', amount: 3000 }, { place: 'sk', section: 'front', amount: 1500 }];
const code = (name, status) => error => error.code === name && (status === undefined || error.statusCode === status);

// ฐานจำลอง: เงื่อนไขใน WHERE อ่านจากคำสั่งจริงตามลำดับ ? · กลุ่มตัวกรองที่ลงของ "((…) OR drop_split_json IS NOT NULL)" ประเมินตามจริง
// (คำสั่งที่ลืมดึงบิลแบ่งหลายที่ หรือดึงบิลที่ไม่ควรมา จะเห็นในผล)
function fakeDb() {
  const bills = new Map(); const events = []; const sql = []; let nextId = 100;
  const asRow = b => ({ lines_json: null, warnings_json: null, ocr_status: 'none', source: 'app', is_test: 0, drop_place: null, drop_section: null, drop_split_json: null,
    paid_at: null, ...b, doc_date_iso: b.doc_date, paid_at_iso: b.paid_at || null });
  const conds = (text, params) => {
    const out = []; let i = 0;
    const re = /(?:b\.)?(doc_date BETWEEN \? AND \?|period = \?|supplier_key = \?|drop_place = \?|drop_section = \?|drop_place IS NULL|drop_section IS NULL|drop_split_json IS NULL|doc_date = \?)/g;
    for (const m of text.matchAll(re)) {
      const kind = m[1];
      if (kind === 'doc_date BETWEEN ? AND ?') { const [a, z] = [params[i], params[i + 1]]; i += 2; out.push(b => b.doc_date >= a && b.doc_date <= z); }
      else if (kind.endsWith('IS NULL')) { const col = kind.split(' ')[0]; out.push(b => !b[col]); }
      else { const col = kind.split(' ')[0]; const v = params[i]; i += 1; out.push(b => b[col] === v); }
    }
    return { out, used: i };
  };
  const where = (s, params) => {
    let body = s.slice(s.indexOf(' WHERE ')).replace(/ ORDER BY .*$/, '');
    const group = / AND \(\((.*?)\) OR (?:b\.)?drop_split_json IS NOT NULL\)/.exec(body);
    if (group) body = body.replace(group[0], '');
    const main = conds(body, params);
    const inner = group ? conds(group[1], params.slice(main.used)).out : null;
    const hides = /is_test = 0/.test(body);
    return b => b.status !== 'void' && !(hides && b.is_test === 1) && main.out.every(c => c(b)) && (!inner || b.drop_split_json || inner.every(c => c(b)));
  };
  const db = { bills, events, sql, async query(text, params = []) {
    const s = text.replace(/\s+/g, ' ').trim(); sql.push(s);
    if (s.startsWith('CREATE TABLE') || s.startsWith('SELECT COLUMN_NAME') || s.startsWith('ALTER TABLE')) return [[]];
    if (s.startsWith('SELECT INDEX_NAME')) return [[{ name: 'idx_payable_image_sha' }]];
    if (s.startsWith('SELECT name FROM supplier_masters WHERE id = ?')) return [SHOPS[params[0]] ? [{ name: SHOPS[params[0]] }] : []];
    if (s.includes('LEFT JOIN receiving_payable_supplier_cycles c')) {
      return [[...bills.values()].filter(where(s, params)).sort((a, b) => b.doc_date.localeCompare(a.doc_date) || b.id - a.id).map(b => ({ ...asRow(b), cycle: null }))];
    }
    if (s.startsWith('SELECT supplier_key, supplier_name, status, total, paid_at IS NOT NULL AS paid, drop_place, drop_section, drop_split_json FROM receiving_payable_bills')) {
      return [[...bills.values()].filter(where(s, params)).map(b => ({ ...asRow(b), paid: b.paid_at ? 1 : 0 }))];
    }
    if (s.startsWith('INSERT INTO receiving_payable_bills (supplier_key')) {
      const [supplier_key, supplier_name, period, doc_date, created_by, created_by_name, drop_place, drop_section, drop_split_json] = params;
      const id = nextId++;
      bills.set(id, { id, supplier_key, supplier_name, period, status: 'draft', doc_date, total: null, doc_ref: null, created_by, created_by_name, drop_place, drop_section, drop_split_json,
        is_test: s.includes(', is_test)') ? 1 : 0 });
      return [{ insertId: id }];
    }
    if (s.startsWith('INSERT INTO receiving_payable_bill_events')) { events.push({ bill_id: params[0], actor_kind: params[2], action: params[3], changes: JSON.parse(params[4] || 'null') }); return [{ insertId: events.length }]; }
    if (s.includes('FROM receiving_payable_bills b WHERE b.id = ?')) { const b = bills.get(Number(params[0])); return [b ? [asRow(b)] : []]; }
    if (s.startsWith('SELECT id, page_no FROM receiving_payable_bill_images')) return [[]];
    if (s.startsWith('UPDATE receiving_payable_bills SET doc_ref = ?, doc_date = ?, period = ?, total = ?, total_source = ?, note = ?, status = ?, warnings_json = ?, drop_place = ?, drop_section = ?, drop_split_json = ? WHERE id = ?')) {
      const b = bills.get(params[11]);
      if (!b || (s.includes('AND paid_at IS NULL') && b.paid_at)) return [{ affectedRows: 0 }];
      Object.assign(b, { doc_ref: params[0], doc_date: params[1], period: params[2], total: params[3], note: params[5], status: params[6], warnings_json: params[7],
        drop_place: params[8], drop_section: params[9], drop_split_json: params[10] });
      return [{ affectedRows: 1 }];
    }
    if (s.startsWith('UPDATE receiving_payable_bills SET doc_ref = ?, doc_date = ?, period = ?, subtotal = ?')) { // ผล AI
      const b = bills.get(params[14]);
      if (!b || b.paid_at) return [{ affectedRows: 0 }];
      Object.assign(b, { doc_ref: params[0], doc_date: params[1], period: params[2], total: params[6], lines_json: params[10], warnings_json: params[11], status: params[13], ocr_status: 'done', ocr_claim: null });
      return [{ affectedRows: 1 }];
    }
    if (s.startsWith("UPDATE receiving_payable_bills SET status = 'void'")) {
      const b = bills.get(params[2]); Object.assign(b, { status: 'void', status_before_void: params[0] }); return [{ affectedRows: 1 }];
    }
    if (s.startsWith('UPDATE receiving_payable_bills SET status = ?, warnings_json = ?, status_before_void = NULL')) {
      const b = bills.get(params[2]); if (!b || b.status !== 'void') return [{ affectedRows: 0 }];
      Object.assign(b, { status: params[0], warnings_json: params[1], status_before_void: null }); return [{ affectedRows: 1 }];
    }
    if (s.startsWith('SELECT id, doc_ref, status,') || s.startsWith('SELECT DISTINCT b.id') || s.includes('FROM receiving_documents')) return [[]];
    if (s.includes('FROM receiving_payable_bills b')) {
      return [[...bills.values()].filter(where(s, params)).sort((a, b) => b.doc_date.localeCompare(a.doc_date) || b.id - a.id).map(asRow)];
    }
    throw new Error(`fake db: unexpected SQL ${s.slice(0, 100)}`);
  } };
  return db;
}
let seq = 1;
const put = (db, fields) => {
  const id = seq++;
  const { drop_split: split, ...rest } = fields;
  db.bills.set(id, { id, period: fields.doc_date.slice(0, 7), status: 'saved', total: 0, is_test: 0, supplier_key: 'sm:1', supplier_name: SHOPS[1], ...rest,
    ...(split ? { drop_split_json: JSON.stringify(split) } : {}) });
  return id;
};
// ธ.ค. 2569: บิลแบ่ง 4,500 (คันคลอง–ผลิต 3,000 / สันกำแพง–หน้าร้าน 1,500) · บิลที่เดียว 2 ใบ · บิลไม่ระบุ · ร่างแบ่งหลายที่ยังไม่ใส่ยอด · ร่างไม่ระบุ
function december(db) {
  return {
    split: put(db, { doc_date: '2026-12-03', total: 4500, drop_split: KK_SK, paid_at: '2026-12-05' }),
    kkFront: put(db, { doc_date: '2026-12-04', total: 200, drop_place: 'kk', drop_section: 'front' }),
    skFront: put(db, { doc_date: '2026-12-05', total: 100, drop_place: 'sk', drop_section: 'front', supplier_key: 'sm:2', supplier_name: SHOPS[2] }),
    none: put(db, { doc_date: '2026-12-06', total: 70 }),
    splitDraft: put(db, { doc_date: '2026-12-07', status: 'draft', total: null, drop_split: [{ place: 'kk', section: 'central', amount: null }, { place: 'sk', section: 'front', amount: null }] }),
    noneDraft: put(db, { doc_date: '2026-12-08', status: 'draft', total: null }),
  };
}
const ids = items => items.map(item => item.id).sort((a, b) => a - b);
const RANGE = { from: '2026-12-01', to: '2026-12-15' };

test('validation: 2–6 rows, fixed places and sections, no repeated pair, amounts null or 0.01–99,999,999.99 with 2 decimals; anything else refused', () => {
  assert.deepEqual(splitFromValue(KK_SK), KK_SK);
  assert.deepEqual(splitFromValue([{ place: 'kk', section: 'front' }, { place: 'kk', section: 'central', amount: null }]),
    [{ place: 'kk', section: 'front', amount: null }, { place: 'kk', section: 'central', amount: null }], 'amount left out = not entered yet');
  assert.deepEqual(splitFromValue([{ place: 'kk', section: 'front', amount: '100.5' }, { place: 'sk', section: 'front', amount: 0.01 }]).map(row => row.amount), [100.5, 0.01]);
  const six = ['kk', 'sk'].flatMap(place => ['production', 'front', 'central'].map(section => ({ place, section, amount: 1 })));
  assert.equal(splitFromValue(six).length, 6);
  const bad = [
    [], [KK_SK[0]], [...six, { place: 'kk', section: 'front', amount: 1 }], 'kk', null, { 0: KK_SK[0], 1: KK_SK[1] },
    [KK_SK[0], { place: 'cm', section: 'front', amount: 1 }], [KK_SK[0], { place: 'sk', section: 'kitchen', amount: 1 }], [KK_SK[0], { place: 'sk', amount: 1 }],
    [KK_SK[0], { place: ['sk'], section: 'front', amount: 1 }], [KK_SK[0], { ...KK_SK[0] }], [KK_SK[0], { place: 'kk', section: 'production', amount: 5 }],
    [KK_SK[0], { ...KK_SK[1], amount: 0 }], [KK_SK[0], { ...KK_SK[1], amount: -1 }], [KK_SK[0], { ...KK_SK[1], amount: 1.005 }],
    [KK_SK[0], { ...KK_SK[1], amount: 100000000 }], [KK_SK[0], { ...KK_SK[1], amount: 'abc' }], [KK_SK[0], { ...KK_SK[1], amount: '1e3' }],
    [KK_SK[0], { ...KK_SK[1], amount: true }], [KK_SK[0], { ...KK_SK[1], note: 'x' }], [KK_SK[0], null], [KK_SK[0], [KK_SK[1]]],
  ];
  for (const value of bad) assert.throws(() => splitFromValue(value), error => error.code === 'VALIDATION_FAILED' && /[ก-๙]/.test(error.message), JSON.stringify(value));
});

test('body rules: split clears the single place; split + a real single place refused; null clears the split; a single place clears the split; null/null alone leaves the split', () => {
  assert.deepEqual(dropEditsFromBody({ drop_split: KK_SK }), { drop_place: null, drop_section: null, drop_split: KK_SK });
  assert.deepEqual(dropEditsFromBody({ drop_split: KK_SK, drop_place: null, drop_section: null }), { drop_place: null, drop_section: null, drop_split: KK_SK });
  assert.throws(() => dropEditsFromBody({ drop_split: KK_SK, drop_place: 'kk', drop_section: 'front' }), error => error.code === 'VALIDATION_FAILED');
  assert.deepEqual(dropEditsFromBody({ drop_split: null }), { drop_split: null }, 'single place untouched');
  assert.deepEqual(dropEditsFromBody({ drop_split: null, drop_place: 'sk', drop_section: 'central' }), { drop_place: 'sk', drop_section: 'central', drop_split: null });
  assert.deepEqual(dropEditsFromBody({ drop_place: 'kk', drop_section: 'front' }), { drop_place: 'kk', drop_section: 'front', drop_split: null }, 'desk bulk edit relies on this');
  assert.deepEqual(dropEditsFromBody({ drop_place: null, drop_section: null }), { drop_place: null, drop_section: null }, 'old cached clients resend null/null: no drop_split key');
  assert.deepEqual(dropEditsFromBody({ note: 'x' }), {}, 'not sent = unchanged');
  for (const value of [undefined, 'none', 0, {}]) assert.throws(() => dropEditsFromBody({ drop_split: value }), error => error.code === 'VALIDATION_FAILED', String(value));
  assert.deepEqual(editsFromBody({ drop_split: KK_SK, total: 4500, status: 'saved' }), { drop_place: null, drop_section: null, drop_split: KK_SK, total: 4500, status: 'saved' });
});

test('sum check in satang: pending, diff (short/over), ok; float noise does not matter; messages state both numbers and the gap', () => {
  assert.deepEqual(splitCheck(null, 10), { state: 'none' });
  assert.equal(splitCheck([{ amount: 1 }, { amount: null }], 10).state, 'pending');
  assert.deepEqual(splitCheck([{ amount: 0.1 }, { amount: 0.2 }], 0.3), { state: 'ok', sum: 0.3, diff: 0 }, '0.1 + 0.2 = 0.30 in satang');
  assert.deepEqual(splitCheck([{ amount: 1000.1 }, { amount: 2000.2 }], 3000.3).state, 'ok');
  assert.deepEqual(splitCheck(KK_SK, 4600), { state: 'diff', sum: 4500, diff: 100 });
  assert.equal(splitSaveProblem(KK_SK, 4500), '');
  assert.equal(splitSaveProblem(null, 4500), '');
  assert.match(splitSaveProblem(KK_SK, 4600), /4,500\.00.*4,600\.00.*ขาด 100\.00/);
  assert.match(splitSaveProblem(KK_SK, 4400), /เกิน 100\.00/);
  assert.match(splitSaveProblem([{ ...KK_SK[0] }, { ...KK_SK[1], amount: null }], 4500), /ไม่ครบ.*3,000\.00.*4,500\.00/);
});

test('warnings: split without amounts → SPLIT_PENDING, sum ≠ total → SPLIT_SUM; both block auto-save; a matching split does not', () => {
  const base = { total: 4500, total_source: 'bill', line_sum: null, doc_ref: 'A-1', doc_kind: 'bill' };
  const pending = payableWarnings({ ...base, drop_split: [{ ...KK_SK[0], amount: null }, { ...KK_SK[1], amount: null }] });
  assert.deepEqual(pending.map(warning => warning.code), ['SPLIT_PENDING']); assert.equal(autoSaveAllowed(base, pending), false);
  const off = payableWarnings({ ...base, total: 4600, drop_split: KK_SK });
  assert.deepEqual(off.map(warning => warning.code), ['SPLIT_SUM']); assert.match(off[0].message, /4,500\.00.*4,600\.00.*ขาด 100\.00/);
  assert.equal(autoSaveAllowed(base, off), false);
  const fine = payableWarnings({ ...base, drop_split: KK_SK });
  assert.deepEqual(fine, []); assert.equal(autoSaveAllowed(base, fine), true);
  assert.deepEqual(payableWarnings({ ...base, drop_place: 'kk', drop_section: 'front' }), [], 'a single place is still never a warning');
});

test('filter logic: a split bill matches when one row matches; place and section must match in the same row; none = no single place and no split; portions', () => {
  const split = { total: 4500, drop_split_json: JSON.stringify(KK_SK) };
  assert.equal(dropMatches(split, {}), true);
  assert.equal(dropMatches(split, { drop_place: 'kk' }), true); assert.equal(dropMatches(split, { drop_place: 'sk' }), true);
  assert.equal(dropMatches(split, { drop_section: 'front' }), true); assert.equal(dropMatches(split, { drop_section: 'central' }), false);
  assert.equal(dropMatches(split, { drop_place: 'kk', drop_section: 'front' }), false, 'kk is production, front is at sk: not the same row');
  assert.equal(dropMatches(split, { drop_place: 'sk', drop_section: 'front' }), true);
  assert.equal(dropMatches(split, { drop_place: 'none' }), false); assert.equal(dropMatches(split, { drop_place: 'kk', drop_section: 'none' }), false);
  assert.equal(dropMatches({ total: 1 }, { drop_place: 'none' }), true);
  assert.equal(dropPortion(split, {}), 4500); assert.equal(dropPortion(split, { drop_place: 'kk' }), 3000); assert.equal(dropPortion(split, { drop_section: 'front' }), 1500);
  assert.equal(dropPortion({ total: '200', drop_place: 'kk', drop_section: 'front' }, { drop_place: 'kk' }), 200, 'not split = bill total');
  assert.equal(dropPortion({ total: null, drop_split: [{ ...KK_SK[0], amount: null }, KK_SK[1]] }, { drop_place: 'kk' }), null, 'matching row not entered yet');
  // SQL ดึงชุดที่ใหญ่กว่า: ค่าจริง = ตรงหรือแบ่งหลายที่ · none ตัดในฐานได้เลย
  assert.deepEqual(dropSql({ drop_place: 'kk' }, 'b.'), { sql: ' AND ((b.drop_place = ?) OR b.drop_split_json IS NOT NULL)', params: ['kk'] });
  assert.deepEqual(dropSql({ drop_place: 'kk', drop_section: 'front' }), { sql: ' AND ((drop_place = ? AND drop_section = ?) OR drop_split_json IS NOT NULL)', params: ['kk', 'front'] });
  assert.deepEqual(dropSql({ drop_place: 'none' }), { sql: ' AND drop_place IS NULL AND drop_split_json IS NULL', params: [] });
  assert.deepEqual(dropSql({}), { sql: '', params: [] });
});

test('by_place: split rows add their amounts to each place and place×section cell; money stays additive; a split bill counts once in each cell it touches; drafts count, no money', () => {
  const rows = [{ status: 'saved', total: 4500, drop_split: KK_SK }, { status: 'saved', total: 1000, drop_split: [{ place: 'kk', section: 'front', amount: 600 }, { place: 'kk', section: 'central', amount: 400 }] },
    { status: 'saved', total: 200, drop_place: 'kk', drop_section: 'front' }, { status: 'saved', total: 70 },
    { status: 'draft', total: null, drop_split: [{ place: 'kk', section: 'central', amount: null }, { place: 'sk', section: 'front', amount: 9 }] }, { status: 'void', total: 1, drop_split: KK_SK }];
  const split = placeSplit(rows);
  assert.equal(split.kk.total + split.sk.total + split.none.total, 4500 + 1000 + 200 + 70, 'kk + sk + none = total');
  assert.deepEqual([split.kk.total, split.sk.total, split.none.total], [4200, 1500, 70]);
  assert.deepEqual(split.kk.sections.front, { total: 800, bill_count: 2, draft_count: 0 });
  assert.deepEqual(split.kk.sections.central, { total: 400, bill_count: 1, draft_count: 1 });
  assert.deepEqual([split.kk.bill_count, split.kk.draft_count], [3, 1], 'the 1,000 bill touches kk twice but counts once there');
  assert.deepEqual([split.sk.bill_count, split.sk.draft_count, split.sk.sections.front.total], [1, 1, 1500], 'draft adds no money');
});

test('create: phone "หลายที่" makes a draft split with empty amounts; single place untouched; history keeps the rows; bad split writes nothing', async () => {
  const db = fakeDb();
  const rows = [{ place: 'kk', section: 'production', amount: null }, { place: 'sk', section: 'front', amount: null }];
  const made = await model.createBill(db, { actor: human, body: { supplier_key: 'sm:1', doc_date: '2026-12-10', drop_split: rows }, now: NOW });
  assert.deepEqual([made.drop_place, made.drop_section, made.drop_split], [null, null, rows]);
  assert.deepEqual(db.events.at(-1).changes, { source: 'app', shop: SHOPS[1], doc_date: '2026-12-10', drop_split: rows });
  const single = await model.createBill(db, { actor: human, body: { supplier_key: 'sm:1', doc_date: '2026-12-10', drop_place: 'kk', drop_section: 'front' }, now: NOW });
  assert.deepEqual([single.drop_place, single.drop_section, single.drop_split], ['kk', 'front', null], 'one-place bill exactly as before');
  assert.equal(db.bills.get(single.id).drop_split_json, null);
  const size = db.bills.size;
  await assert.rejects(model.createBill(db, { actor: human, body: { supplier_key: 'sm:1', doc_date: '2026-12-10', drop_split: [rows[0]] }, now: NOW }), code('VALIDATION_FAILED'));
  await assert.rejects(model.createBill(db, { actor: human, body: { supplier_key: 'sm:1', doc_date: '2026-12-10', drop_split: rows, drop_place: 'kk', drop_section: 'front' }, now: NOW }), code('VALIDATION_FAILED'));
  assert.equal(db.bills.size, size);
  const testBill = await model.createBill(db, { actor: claude, body: { supplier_key: 'sm:1', doc_date: '2026-12-10', drop_split: rows }, now: NOW });
  assert.deepEqual(testBill.drop_split, rows, 'Claude test bills take a split like any field');
});

test('save rule: drafts may hold incomplete or unequal splits; saving needs every amount and sum == total (SPLIT_SUM 422); total and split in one request', async () => {
  const db = fakeDb();
  const made = await model.createBill(db, { actor: human, body: { supplier_key: 'sm:1', doc_date: '2026-12-10', drop_split: [{ ...KK_SK[0], amount: null }, { ...KK_SK[1], amount: null }] }, now: NOW });
  const id = String(made.id);
  const draft = await model.updateBill(db, { id, actor: human, body: { total: 4500, drop_split: [KK_SK[0], { ...KK_SK[1], amount: 1000 }] }, now: NOW });
  assert.equal(draft.status, 'draft'); assert.ok(draft.warnings.some(warning => warning.code === 'SPLIT_SUM'), 'draft warns but keeps it');
  await assert.rejects(model.updateBill(db, { id, actor: human, body: { status: 'saved' }, now: NOW }), error => error.code === 'SPLIT_SUM' && error.statusCode === 422
    && /4,000\.00/.test(error.message) && /4,500\.00/.test(error.message) && /ขาด 500\.00/.test(error.message));
  await assert.rejects(model.updateBill(db, { id, actor: human, body: { status: 'saved', drop_split: [KK_SK[0], { ...KK_SK[1], amount: null }] }, now: NOW }), code('SPLIT_SUM', 422));
  assert.equal(db.bills.get(made.id).status, 'draft', 'nothing written');
  const saved = await model.updateBill(db, { id, actor: human, body: { status: 'saved', total: 4500, drop_split: KK_SK }, now: NOW });
  assert.equal(saved.status, 'saved'); assert.deepEqual(saved.drop_split, KK_SK); assert.ok(!saved.warnings.some(warning => /^SPLIT/.test(warning.code)));
  // บันทึกแล้ว ยังไม่จ่าย: แก้ยอดโดยไม่แก้การแบ่ง = บันทึกไม่ได้ · แก้พร้อมกันได้
  await assert.rejects(model.updateBill(db, { id, actor: human, body: { total: 4600 }, now: NOW }), code('SPLIT_SUM', 422));
  const both = await model.updateBill(db, { id, actor: human, body: { total: 4600, drop_split: [KK_SK[0], { ...KK_SK[1], amount: 1600 }] }, now: NOW });
  assert.deepEqual([both.total, both.drop_split[1].amount], [4600, 1600]);
  // satang: 3000.10 + 1599.90 = 4600.00
  const cents = await model.updateBill(db, { id, actor: human, body: { drop_split: [{ ...KK_SK[0], amount: 3000.1 }, { ...KK_SK[1], amount: 1599.9 }] }, now: NOW });
  assert.equal(cents.status, 'saved');
  // ย้ายกลับเป็นร่างแล้วยอดไม่เท่าได้
  const back = await model.updateBill(db, { id, actor: human, body: { status: 'draft', drop_split: [{ ...KK_SK[0], amount: 1 }, KK_SK[1]] }, now: NOW });
  assert.equal(back.status, 'draft');
});

test('paid bill: the split may be rearranged (not paid-locked) but must still equal the locked total; the total stays locked', async () => {
  const db = fakeDb(); const b = december(db);
  const id = String(b.split);
  const moved = await model.updateBill(db, { id, actor: human, body: { drop_split: [{ place: 'kk', section: 'production', amount: 2500 }, { place: 'sk', section: 'front', amount: 2000 }] }, now: NOW });
  assert.deepEqual(moved.drop_split.map(row => row.amount), [2500, 2000]);
  assert.equal(moved.paid_at, '2026-12-05', 'still paid');
  await assert.rejects(model.updateBill(db, { id, actor: human, body: { drop_split: [{ place: 'kk', section: 'production', amount: 2500 }, { place: 'sk', section: 'front', amount: 2100 }] }, now: NOW }), code('SPLIT_SUM', 422));
  await assert.rejects(model.updateBill(db, { id, actor: human, body: { total: 4600, drop_split: [{ place: 'kk', section: 'production', amount: 2600 }, { place: 'sk', section: 'front', amount: 2000 }] }, now: NOW }),
    code('PAID_LOCKED'));
  const single = await model.updateBill(db, { id, actor: human, body: { drop_place: 'kk', drop_section: 'production' }, now: NOW });
  assert.deepEqual([single.drop_place, single.drop_split], ['kk', null], 'back to one place on a paid bill: allowed');
});

test('old cached clients resending null/null keep the split; desk bulk single place replaces it; drop_split null clears; history shows before → after', async () => {
  const db = fakeDb(); const b = december(db);
  const id = String(b.split);
  const kept = await model.updateBill(db, { id, actor: human, body: { doc_ref: 'X-1', note: 'n', drop_place: null, drop_section: null, total: 4500, status: 'saved' }, now: NOW });
  assert.deepEqual(kept.drop_split, KK_SK, 'null/null from an old form does not wipe the split');
  assert.ok(!('drop_split' in db.events.at(-1).changes), 'no split change recorded');
  const bulk = await model.updateBill(db, { id, actor: human, body: { drop_place: 'sk', drop_section: 'central' }, now: NOW });
  assert.deepEqual([bulk.drop_place, bulk.drop_section, bulk.drop_split], ['sk', 'central', null]);
  assert.deepEqual(db.events.at(-1).changes, { drop_place: [null, 'sk'], drop_section: [null, 'central'], drop_split: [KK_SK, null] });
  assert.equal(db.bills.get(b.split).drop_split_json, null);
  const again = await model.updateBill(db, { id, actor: human, body: { drop_split: KK_SK }, now: NOW });
  assert.deepEqual([again.drop_place, again.drop_split], [null, KK_SK]);
  assert.deepEqual(db.events.at(-1).changes, { drop_place: ['sk', null], drop_section: ['central', null], drop_split: [null, KK_SK] });
  const cleared = await model.updateBill(db, { id, actor: human, body: { drop_split: null }, now: NOW });
  assert.deepEqual([cleared.drop_place, cleared.drop_section, cleared.drop_split], [null, null, null]);
  // Claude กับบิลจริง: ฟิลด์ธรรมดา ต้องมีเหตุผลเหมือนเดิม
  await assert.rejects(model.updateBill(db, { id, actor: claude, body: { drop_split: KK_SK }, now: NOW }), code('AGENT_REASON_REQUIRED'));
  await model.updateBill(db, { id, actor: { ...claude, reason: 'แบ่งตามใบส่งของ' }, body: { drop_split: KK_SK }, now: NOW });
  assert.deepEqual(db.events.at(-1).changes, { drop_split: [null, KK_SK], agent_reason: 'แบ่งตามใบส่งของ' });
});

test('restore shares the save rule: a deleted saved bill whose split no longer adds up comes back as a draft with the warning', async () => {
  const db = fakeDb();
  const ok = put(db, { doc_date: '2026-12-09', total: 4500, drop_split: KK_SK });
  const off = put(db, { doc_date: '2026-12-09', total: 4600, drop_split: KK_SK }); // ข้อมูลเก่า/แก้ด้วยมือ
  for (const id of [ok, off]) await model.voidBill(db, { id: String(id), actor: human });
  const back = await model.restoreBill(db, { id: String(ok), actor: human, reader: 'api' });
  assert.equal(back.status, 'saved');
  const draft = await model.restoreBill(db, { id: String(off), actor: human, reader: 'api' });
  assert.equal(draft.status, 'draft'); assert.ok(draft.warnings.some(warning => warning.code === 'SPLIT_SUM'));
  assert.deepEqual(db.events.at(-1).changes, { status: 'draft', wanted: 'saved' });
});

test('AI result: a split draft is not auto-saved while amounts are missing or do not add up to the AI total; a matching split auto-saves as today', async () => {
  const db = fakeDb();
  const reading = fields => put(db, { doc_date: '2026-12-10', status: 'draft', total: null, ocr_status: 'reading', ocr_claim: 'c1', read_auto_save: 1, read_keep_date: 0, ...fields });
  const result = id => model.runnerResult(db, { id: String(id), body: { claim: 'c1', analysis: { doc_kind: 'bill', doc_ref: `R-${id}`, doc_date: '2026-12-10', total: 4500, lines: [] } }, now: NOW });
  const empty = await result(reading({ drop_split: [{ ...KK_SK[0], amount: null }, { ...KK_SK[1], amount: null }] }));
  assert.equal(empty.status, 'draft'); assert.deepEqual(empty.warnings.map(warning => warning.code), ['SPLIT_PENDING']);
  const off = await result(reading({ drop_split: [KK_SK[0], { ...KK_SK[1], amount: 1000 }] }));
  assert.equal(off.status, 'draft'); assert.deepEqual(off.warnings.map(warning => warning.code), ['SPLIT_SUM']);
  const fine = await result(reading({ drop_split: KK_SK }));
  assert.equal(fine.status, 'saved', 'sum matches: auto-saved like before'); assert.deepEqual(fine.drop_split, KK_SK);
  const plain = await result(reading({ drop_place: 'kk', drop_section: 'front' }));
  assert.equal(plain.status, 'saved', 'single place: unchanged');
  // คนใส่ยอดครบในร่าง → คำเตือนถูกคิดใหม่ (หายไป) แล้วบันทึกได้
  const fixed = await model.updateBill(db, { id: String(empty.id), actor: human, body: { drop_split: KK_SK }, now: NOW });
  assert.ok(!fixed.warnings.some(warning => /^SPLIT/.test(warning.code)));
  assert.equal((await model.updateBill(db, { id: String(empty.id), actor: human, body: { status: 'saved' }, now: NOW })).status, 'saved');
});

test('summary, list and round answer the same: split bills match by row, money under a filter is the matching portion, items carry drop_amount; no filter = as before', async () => {
  const db = fakeDb(); const b = december(db);
  const all = await model.summary(db, { query: RANGE, actor: human });
  assert.deepEqual([all.total, all.bill_count, all.draft_count], [4870, 4, 2]);
  assert.equal(all.by_place.kk.total + all.by_place.sk.total + all.by_place.none.total, all.total, 'additive');
  assert.deepEqual([all.by_place.kk.total, all.by_place.sk.total, all.by_place.none.total], [3200, 1600, 70]);
  assert.deepEqual([all.by_place.kk.bill_count, all.by_place.sk.bill_count, all.by_place.none.bill_count], [2, 2, 1], 'split bill counts once in each place');
  assert.deepEqual([all.by_place.kk.draft_count, all.by_place.sk.draft_count, all.by_place.none.draft_count], [1, 1, 1]);
  const kk = await model.summary(db, { query: { ...RANGE, drop_place: 'kk' }, actor: human });
  assert.deepEqual([kk.total, kk.bill_count, kk.draft_count, kk.paid_total, kk.unpaid_total], [3200, 2, 1, 3000, 200], 'portion 3,000 of the paid 4,500 bill');
  assert.deepEqual([kk.by_place.kk.total, kk.by_place.sk.total], [3200, 0], 'by_place of what matched, using portions');
  const skFront = await model.summary(db, { query: { ...RANGE, drop_place: 'sk', drop_section: 'front' }, actor: human });
  assert.deepEqual([skFront.total, skFront.bill_count], [1600, 2]);
  const kkFront = await model.summary(db, { query: { ...RANGE, drop_place: 'kk', drop_section: 'front' }, actor: human });
  assert.deepEqual([kkFront.total, kkFront.bill_count], [200, 1], 'same-row rule: the split bill has no kk–front row');
  const none = await model.summary(db, { query: { ...RANGE, drop_place: 'none' }, actor: human });
  assert.deepEqual([none.total, none.bill_count, none.draft_count], [70, 1, 1]);
  assert.match(db.sql.at(-1), / AND drop_place IS NULL AND drop_split_json IS NULL$/);
  const period = await model.summary(db, { query: { period: '2026-12', drop_place: 'sk' }, actor: human, now: NOW });
  assert.equal(period.total, 1600);
  // รายการ: ตัวเลขเดียวกัน
  const list = await model.listBills(db, { query: { ...RANGE, drop_place: 'kk' }, actor: human });
  assert.deepEqual(ids(list.items), [b.split, b.kkFront, b.splitDraft]);
  assert.deepEqual(list.items.map(item => [item.id, item.drop_amount]).sort((x, y) => x[0] - y[0]), [[b.split, 3000], [b.kkFront, 200], [b.splitDraft, null]]);
  assert.equal(list.items.filter(item => item.status === 'saved').reduce((sum, item) => sum + item.drop_amount, 0), kk.total);
  const plain = await model.listBills(db, { query: RANGE, actor: human });
  assert.equal(plain.items.length, 6); assert.ok(plain.items.every(item => !('drop_amount' in item)), 'no filter: items unchanged');
  assert.deepEqual(plain.items.find(item => item.id === b.split).drop_split, KK_SK);
  const listNone = await model.listBills(db, { query: { ...RANGE, drop_place: 'none' }, actor: human });
  assert.deepEqual(ids(listNone.items), [b.none, b.noneDraft]);
  // รอบ: totals ตามส่วน · by_place = ทั้งรอบก่อนกรอง
  const round = await model.roundView(db, { query: { round: '2026-12-1', drop_place: 'sk' }, actor: human });
  assert.deepEqual(ids(round.items), [b.split, b.skFront, b.splitDraft]);
  assert.deepEqual([round.totals.total, round.totals.bill_count, round.totals.paid_total], [1600, 2, 1500]);
  assert.deepEqual([round.totals.by_place.kk.total, round.totals.by_place.sk.total, round.totals.by_place.none.total], [3200, 1600, 70], 'whole round');
  assert.equal(round.items.find(item => item.id === b.split).drop_amount, 1500);
  const roundAll = await model.roundView(db, { query: { round: '2026-12-1' }, actor: human });
  assert.equal(roundAll.totals.total, 4870); assert.ok(roundAll.items.every(item => !('drop_amount' in item)));
});

// uxfix1 (16 ธ.ค. 2569 H01): หน้ารอบจ่ายมือถือใช้ unpaid_total เป็นตัวเลขใหญ่ — ต้องได้ จ่ายแล้ว + ยังต้องจ่าย = ยอด (เป็นสตางค์)
// ทุกตัวกรองที่ลงของ ทั้งยอดรวมและรายร้าน รวมบิลแบ่งหลายที่ที่จ่ายแล้ว (นับส่วนของที่นั้น) และทศนิยมที่บวกแล้วเพี้ยนง่าย (0.1 + 0.2)
test('uxfix1: paid + unpaid = total in satang for summary and round, overall and per shop, under every place filter (split portions included)', async () => {
  const db = fakeDb(); december(db);
  put(db, { doc_date: '2026-12-09', total: 100.3, drop_split: [{ place: 'kk', section: 'front', amount: 33.1 }, { place: 'sk', section: 'central', amount: 67.2 }], paid_at: '2026-12-10' });
  put(db, { doc_date: '2026-12-10', total: 0.1, drop_place: 'sk', drop_section: 'central', paid_at: '2026-12-11', supplier_key: 'sm:2', supplier_name: SHOPS[2] });
  put(db, { doc_date: '2026-12-11', total: 0.2, drop_place: 'sk', drop_section: 'central', supplier_key: 'sm:2', supplier_name: SHOPS[2] });
  put(db, { doc_date: '2026-12-12', total: 0.7, drop_split: [{ place: 'kk', section: 'production', amount: 0.3 }, { place: 'kk', section: 'central', amount: 0.4 }] });
  const sat = value => Math.round(Number(value) * 100);
  const adds = (label, part) => {
    assert.equal(sat(part.paid_total) + sat(part.unpaid_total), sat(part.total), `${label}: ${part.paid_total} + ${part.unpaid_total} = ${part.total}`);
    assert.equal(part.paid_count + part.unpaid_count, part.bill_count, `${label}: counts`);
  };
  const filters = [{}, { drop_place: 'kk' }, { drop_place: 'sk' }, { drop_place: 'sk', drop_section: 'central' }, { drop_place: 'kk', drop_section: 'front' }, { drop_place: 'none' }];
  for (const filter of filters) {
    const label = JSON.stringify(filter);
    const summary = await model.summary(db, { query: { ...RANGE, ...filter }, actor: human });
    adds(`summary ${label}`, summary);
    const round = await model.roundView(db, { query: { round: '2026-12-1', ...filter }, actor: human });
    adds(`round ${label}`, round.totals);
    for (const shop of round.totals.shops) adds(`round ${label} ${shop.supplier_key}`, shop);
    // ตัวเลขของรอบตรงกับรายการที่หน้าเว็บได้ (ส่วนของที่นี้ภายใต้ตัวกรอง) — มือถือรวมใหม่จากรายการได้ตัวเลขเดียวกัน
    const amount = item => ('drop_amount' in item ? item.drop_amount : item.total);
    const saved = round.items.filter(item => item.status === 'saved');
    assert.equal(saved.filter(item => item.paid_at).reduce((sum, item) => sum + sat(amount(item)), 0), sat(round.totals.paid_total), `round ${label}: paid from items`);
    assert.equal(saved.filter(item => !item.paid_at).reduce((sum, item) => sum + sat(amount(item)), 0), sat(round.totals.unpaid_total), `round ${label}: unpaid from items`);
  }
  const sk = await model.roundView(db, { query: { round: '2026-12-1', drop_place: 'sk' }, actor: human });
  assert.deepEqual([sk.totals.total, sk.totals.paid_total, sk.totals.unpaid_total], [1667.5, 1567.3, 100.2], 'sk: 1,500 + 67.20 + 0.10 paid · 100 + 0.20 unpaid');
});

// uxfix1 (H07): ฟอร์มใหม่ส่ง null/null เมื่อคนตั้งใจเปลี่ยนบิลที่มีที่เดียวเป็น "ไม่ระบุ" — server ล้างที่เดียวจริง ลงประวัติ และไม่แตะบิลแบ่งหลายที่
test('uxfix1: intentional "none" (null/null) clears a single place and is recorded; the same body leaves a split bill alone; one-sided pairs are refused', async () => {
  const db = fakeDb(); const b = december(db);
  const cleared = await model.updateBill(db, { id: String(b.kkFront), actor: human, body: { doc_ref: 'K-1', note: '', total: 200, status: 'saved', drop_place: null, drop_section: null }, now: NOW });
  assert.deepEqual([cleared.drop_place, cleared.drop_section, cleared.drop_split], [null, null, null]);
  assert.deepEqual([db.bills.get(b.kkFront).drop_place, db.bills.get(b.kkFront).drop_section], [null, null]);
  assert.deepEqual(db.events.at(-1).changes, { doc_ref: [null, 'K-1'], drop_place: ['kk', null], drop_section: ['front', null] });
  const kept = await model.updateBill(db, { id: String(b.split), actor: human, body: { drop_place: null, drop_section: null }, now: NOW });
  assert.deepEqual(kept.drop_split, KK_SK);
  assert.throws(() => dropEditsFromBody({ drop_place: 'sk' }), code('VALIDATION_FAILED'));
  assert.throws(() => dropEditsFromBody({ drop_place: 'sk', drop_section: '' }), code('VALIDATION_FAILED'));
  assert.throws(() => dropEditsFromBody({ drop_place: 'sk', drop_section: null }), code('VALIDATION_FAILED'));
});

test('routes: bad split → 422 VALIDATION_FAILED with a Thai message; unequal save → 422 SPLIT_SUM; valid split round-trips', async () => {
  const db = fakeDb(); pool.query = db.query.bind(db);
  const server = express(); server.use('/api/payables', payablesRoutes);
  const pin = signScopedToken({ scope: 'payables', sid: 'pin-1' }, '1h');
  const call = (path, method, body) => expressRequest(server, `/api/payables${path}`, { method, headers: { 'content-type': 'application/json', 'x-payables-token': pin }, body: JSON.stringify(body) });
  const bad = await call('/bills', 'POST', { supplier_key: 'sm:1', doc_date: '2026-12-10', drop_split: [KK_SK[0]] });
  assert.equal(bad.status, 422); const badBody = await bad.json(); assert.equal(badBody.code, 'VALIDATION_FAILED'); assert.match(badBody.message, /2–6/);
  const made = await call('/bills', 'POST', { supplier_key: 'sm:1', doc_date: '2026-12-10', drop_split: KK_SK.map(row => ({ ...row, amount: null })) });
  assert.equal(made.status, 201); const bill = (await made.json()).data;
  const refused = await call(`/bills/${bill.id}`, 'PUT', { total: 4500, status: 'saved', drop_split: [KK_SK[0], { ...KK_SK[1], amount: 1400 }] });
  assert.equal(refused.status, 422); const refusedBody = await refused.json(); assert.equal(refusedBody.code, 'SPLIT_SUM'); assert.match(refusedBody.message, /ขาด 100\.00/);
  const ok = await call(`/bills/${bill.id}`, 'PUT', { total: 4500, status: 'saved', drop_split: KK_SK });
  assert.equal(ok.status, 200); assert.deepEqual((await ok.json()).data.drop_split, KK_SK);
});
