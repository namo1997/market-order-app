import './helpers/console-to-stderr.mjs'; // first: code under test logs to stdout, see helper
import test, { after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { expressRequest } from './helpers/express-request.mjs';
import * as model from '../src/models/payables.model.js';
import { dropFromBody, dropQuery, editsFromBody, placeSplit, roundOfKey, splitRound } from '../src/models/payables-logic.js';
import payablesRoutes, { resetPinAttemptsForTests } from '../src/routes/payables.routes.js';
import { signScopedToken } from '../src/utils/jwt.js';
import pool from '../src/config/database.js';

// นักบัญชีขอ (16 ธ.ค. 2569 ผ่านเจ้าของ): บางร้านวางบิลเดือนละครั้ง 1–สิ้นเดือน (เวียงพิงค์ไอซ์ อควาเฟรช แอร์พอร์ทแก๊ส) แต่ระบบตัดเป็น 1–15 / 16–30
// เจ้าของ (16 ธ.ค. 2569): "แบ่งเป็นแยกที่ลงของ 2 ที่ คันคลอง สันกำแพง พอเสร็จแล้วเป็น เลือกอีก 3 ที่ ผลิต หน้าร้าน ส่วนกลาง"
const realQuery = pool.query;
after(async () => { pool.query = realQuery; await pool.end().catch(() => {}); });
const savedAgent = process.env.PAYABLES_AGENT_TOKEN;
afterEach(() => {
  pool.query = realQuery; model.resetPayablesTablesForTests(); resetPinAttemptsForTests();
  if (savedAgent === undefined) delete process.env.PAYABLES_AGENT_TOKEN; else process.env.PAYABLES_AGENT_TOKEN = savedAgent;
});
const NOW = new Date('2026-12-16T05:00:00Z');
const human = { userId: null, name: 'บัญชี (PIN)', rateKey: 'pin:t' };
const claude = { userId: null, name: model.AGENT_NAME, agent: true, sid: 's1', rateKey: 'agent:s1' };
const SHOPS = { 1: 'เวียงพิงค์ไอซ์', 2: 'ผักสด', 3: 'อควาเฟรช', 4: 'แอร์พอร์ทแก๊ส' };

// ฐานจำลอง: เงื่อนไขใน WHERE อ่านจากคำสั่งจริงตามลำดับ ? (ไม่มีเงื่อนไข = ไม่กรอง) จึงจับได้ถ้าคำสั่งลืมกรอง
function fakeDb() {
  const bills = new Map(); const cycles = new Map(); const events = []; const sql = []; let nextId = 100; let clock = 0;
  const asRow = b => ({ lines_json: null, warnings_json: null, ocr_status: 'none', source: 'app', is_test: 0, drop_place: null, drop_section: null, drop_split_json: null, paid_at: null, ...b,
    doc_date_iso: b.doc_date, paid_at_iso: b.paid_at || null });
  const where = (s, params) => {
    const conds = []; let i = 0;
    const re = /(b\.)?(doc_date BETWEEN \? AND \?|period = \?|supplier_key = \?|drop_place = \?|drop_section = \?|drop_place IS NULL|drop_section IS NULL|doc_date = \?)/g;
    const body = s.slice(s.indexOf(' WHERE '));
    for (const m of body.matchAll(re)) {
      const kind = m[2];
      if (kind === 'doc_date BETWEEN ? AND ?') { const [a, z] = [params[i], params[i + 1]]; i += 2; conds.push(b => b.doc_date >= a && b.doc_date <= z); }
      else if (kind.endsWith('IS NULL')) { const col = kind.split(' ')[0]; conds.push(b => !b[col]); }
      else { const col = kind.split(' ')[0]; const v = params[i]; i += 1; conds.push(b => b[col] === v); }
    }
    const hides = /is_test = 0/.test(body);
    return b => b.status !== 'void' && !(hides && b.is_test === 1) && conds.every(c => c(b));
  };
  const db = { bills, cycles, events, sql, async query(text, params = []) {
    const s = text.replace(/\s+/g, ' ').trim(); sql.push(s);
    if (s.startsWith('CREATE TABLE') || s.startsWith('SELECT COLUMN_NAME') || s.startsWith('ALTER TABLE')) return [[]];
    if (s.startsWith('SELECT INDEX_NAME')) return [[{ name: 'idx_payable_image_sha' }]];
    if (s.startsWith('SELECT name FROM supplier_masters WHERE id = ?')) return [SHOPS[params[0]] ? [{ name: SHOPS[params[0]] }] : []];
    if (s.startsWith('SELECT name FROM product_groups WHERE id = ?')) return [params[0] === 7 ? [{ name: 'กลุ่มเก่า' }] : []];
    if (s.startsWith('INSERT INTO receiving_payable_supplier_cycles')) {
      clock += 1; cycles.set(params[0], { supplier_key: params[0], cycle: params[1], updated_by_name: params[2], updated_at: `t${clock}` }); return [{ affectedRows: 1 }];
    }
    if (s.startsWith('SELECT supplier_key, cycle, updated_by_name, updated_at FROM receiving_payable_supplier_cycles WHERE supplier_key = ?')) return [[cycles.get(params[0])].filter(Boolean)];
    if (s.startsWith('SELECT c.supplier_key, c.cycle, c.updated_by_name, c.updated_at, sm.name AS sm_name')) { // ชื่อร้านมาด้วย (16 ธ.ค. 69 หน้าตั้งค่าร้าน)
      const id = key => Number(key.slice(3));
      return [[...cycles.values()].sort((a, b) => a.supplier_key.localeCompare(b.supplier_key)).map(row => ({ ...row,
        sm_name: row.supplier_key.startsWith('sm:') && SHOPS[id(row.supplier_key)] ? ` ${SHOPS[id(row.supplier_key)]} ` : null, sm_code: row.supplier_key === 'sm:1' ? 'S001' : null,
        pg_name: row.supplier_key === 'pg:7' ? 'กลุ่มเก่า' : null, pg_code: null }))];
    }
    if (s.includes('LEFT JOIN receiving_payable_supplier_cycles c')) {
      return [[...bills.values()].filter(where(s, params)).sort((a, b) => b.doc_date.localeCompare(a.doc_date) || b.id - a.id)
        .map(b => ({ ...asRow(b), cycle: cycles.get(b.supplier_key)?.cycle ?? null }))];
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
    if (s.startsWith('INSERT INTO receiving_payable_bill_events')) { events.push({ bill_id: params[0], actor_name: params[1], actor_kind: params[2], action: params[3], changes: JSON.parse(params[4] || 'null') }); return [{ insertId: events.length }]; }
    if (s.includes('FROM receiving_payable_bills b WHERE b.id = ?')) { const b = bills.get(Number(params[0])); return [b ? [asRow(b)] : []]; }
    if (s.startsWith('SELECT id, page_no FROM receiving_payable_bill_images')) return [[]];
    if (s.startsWith('UPDATE receiving_payable_bills SET supplier_key = ?, supplier_name = ? WHERE id = ? AND paid_at IS NULL')) {
      const b = bills.get(params[2]); if (!b || b.paid_at) return [{ affectedRows: 0 }];
      Object.assign(b, { supplier_key: params[0], supplier_name: params[1] }); return [{ affectedRows: 1 }];
    }
    if (s.startsWith('UPDATE receiving_payable_bills SET doc_ref = ?, doc_date = ?, period = ?, total = ?, total_source = ?, note = ?, status = ?, warnings_json = ?, drop_place = ?, drop_section = ?, drop_split_json = ? WHERE id = ?')) {
      const b = bills.get(params[11]);
      if (!b || (s.includes('AND paid_at IS NULL') && b.paid_at)) return [{ affectedRows: 0 }];
      Object.assign(b, { doc_ref: params[0], doc_date: params[1], period: params[2], total: params[3], note: params[5], status: params[6], drop_place: params[8], drop_section: params[9], drop_split_json: params[10] });
      return [{ affectedRows: 1 }];
    }
    if (s.startsWith('SELECT id, doc_ref, status,') || s.startsWith('SELECT DISTINCT b.id') || s.includes('FROM receiving_documents')) return [[]];
    if (s.includes('FROM receiving_payable_bills b')) { // รายการตามช่วงวัน
      return [[...bills.values()].filter(where(s, params)).sort((a, b) => b.doc_date.localeCompare(a.doc_date) || b.id - a.id).map(asRow)];
    }
    throw new Error(`fake db: unexpected SQL ${s.slice(0, 100)}`);
  } };
  return db;
}
let seq = 1;
const bill = (db, fields) => { const id = seq++; db.bills.set(id, { id, period: fields.doc_date.slice(0, 7), status: 'saved', total: 0, is_test: 0, ...fields,
  supplier_name: fields.supplier_name || SHOPS[fields.supplier_key?.split(':')[1]] || 'รอระบุร้าน' }); return id; };
// พ.ย. 2569 (30 วัน): sm:1 เวียงพิงค์ไอซ์ + sm:3 อควาเฟรช = เดือนละครั้ง · sm:2 ผักสด = ปกติ · บิล LINE ยังไม่รู้ร้าน · บิลทดสอบ · บิลที่ลบ
function november(db) {
  db.cycles.set('sm:1', { supplier_key: 'sm:1', cycle: 'month', updated_by_name: 'บัญชี (PIN)', updated_at: 't0' });
  db.cycles.set('sm:3', { supplier_key: 'sm:3', cycle: 'month', updated_by_name: 'บัญชี (PIN)', updated_at: 't0' });
  return {
    ice1: bill(db, { supplier_key: 'sm:1', doc_date: '2026-11-03', total: 100, drop_place: 'kk', drop_section: 'production' }),
    iceDraft: bill(db, { supplier_key: 'sm:1', doc_date: '2026-11-10', status: 'draft', total: null }),
    ice2: bill(db, { supplier_key: 'sm:1', doc_date: '2026-11-20', total: 200, drop_place: 'sk', drop_section: 'front' }),
    veg1: bill(db, { supplier_key: 'sm:2', doc_date: '2026-11-05', total: 50, drop_place: 'kk', drop_section: 'front' }),
    veg2: bill(db, { supplier_key: 'sm:2', doc_date: '2026-11-18', total: 70 }),
    aqua: bill(db, { supplier_key: 'sm:3', doc_date: '2026-11-02', total: 30, drop_place: 'sk', drop_section: 'central' }), // มีแต่ 1–15
    line: bill(db, { supplier_key: 'none', doc_date: '2026-11-04', status: 'draft', total: null }),
    test: bill(db, { supplier_key: 'sm:2', doc_date: '2026-11-06', total: 999, is_test: 1 }),
    gone: bill(db, { supplier_key: 'sm:1', doc_date: '2026-11-07', total: 500, status: 'void' }),
  };
}
const ids = items => items.map(item => item.id).sort((a, b) => a - b);

test('round keys: 1–15 pays on the 20th; 16–end pays on the 5th of next month; December → 5 Jan next year; February and leap years; bad keys refused', () => {
  assert.deepEqual(roundOfKey('2026-11-1'), { key: '2026-11-1', half: 1, month: '2026-11', month_from: '2026-11-01', month_to: '2026-11-30', from: '2026-11-01', to: '2026-11-15',
    pay: '2026-11-20', scan_from: '2026-11-01', scan_to: '2026-11-15' });
  assert.equal(roundOfKey('2026-11-2').pay, '2026-12-05');
  assert.deepEqual([roundOfKey('2026-12-2').to, roundOfKey('2026-12-2').pay], ['2026-12-31', '2027-01-05']);
  assert.equal(roundOfKey('2027-02-2').to, '2027-02-28'); assert.equal(roundOfKey('2028-02-2').to, '2028-02-29', 'leap year');
  assert.equal(roundOfKey('2026-01-2').to, '2026-01-31');
  for (const bad of ['2026-11', '2026-11-3', '2026-13-1', '2026-11-01', '26-11-1', '', null, 5, '2026-11-1 ']) assert.equal(roundOfKey(bad), null, String(bad));
});

test('split rule: half shops unchanged; monthly shops wait in round 1 and count 1–end in round 2; unknown shop is always half', () => {
  const rows = [{ supplier_key: 'sm:1', cycle: 'month', doc_date: '2026-11-03' }, { supplier_key: 'sm:1', cycle: 'month', doc_date: '2026-11-20' },
    { supplier_key: 'sm:2', cycle: null, doc_date: '2026-11-05' }, { supplier_key: 'sm:2', cycle: 'half', doc_date: '2026-11-18' },
    { supplier_key: 'none', cycle: 'month', doc_date: '2026-11-04' }];
  const first = splitRound(rows, roundOfKey('2026-11-1'));
  assert.deepEqual(first.counted.map(row => row.doc_date), ['2026-11-05', '2026-11-04']);
  assert.deepEqual(first.deferred.map(row => row.doc_date), ['2026-11-03']);
  const second = splitRound(rows, roundOfKey('2026-11-2'));
  assert.deepEqual(second.counted.map(row => row.doc_date), ['2026-11-03', '2026-11-20', '2026-11-18']);
  assert.deepEqual(second.deferred, []);
});

test('GET /round model: totals, shop and bill counts, drafts and items all come from one query and agree; monthly block only in round 1', async () => {
  const db = fakeDb(); const b = november(db);
  const first = await model.roundView(db, { query: { round: '2026-11-1' }, actor: human });
  assert.equal(db.sql.length, 1, 'one query, no per-shop lookups');
  assert.match(db.sql[0], /LEFT JOIN receiving_payable_supplier_cycles c ON c\.supplier_key = b\.supplier_key COLLATE utf8mb4_unicode_ci/);
  assert.equal(first.from, '2026-11-01'); assert.equal(first.to, '2026-11-15'); assert.equal(first.pay, '2026-11-20');
  assert.deepEqual(ids(first.items), [b.veg1, b.line]);
  assert.deepEqual([first.totals.total, first.totals.bill_count, first.totals.draft_count], [50, 1, 1]);
  assert.deepEqual(first.totals.shops.map(shop => [shop.supplier_key, shop.cycle]), [['sm:2', 'half'], ['none', 'half']]);
  assert.equal(first.monthly.counts_in, '2026-11-2');
  assert.deepEqual(ids(first.monthly.items), [b.ice1, b.iceDraft, b.aqua]);
  assert.deepEqual([first.monthly.total, first.monthly.bill_count, first.monthly.draft_count], [130, 2, 1], 'nothing lost: monthly money shown apart');
  assert.ok(first.monthly.items.every(item => item.cycle === 'month'));
  const second = await model.roundView(db, { query: { round: '2026-11-2' }, actor: human });
  assert.equal(second.pay, '2026-12-05'); assert.equal(second.monthly, null);
  assert.deepEqual(ids(second.items), [b.ice1, b.iceDraft, b.ice2, b.veg2, b.aqua], 'monthly shops count 1–30; a shop with bills only on 1–15 still appears');
  assert.deepEqual([second.totals.total, second.totals.bill_count, second.totals.draft_count], [400, 4, 1]);
  const sum = second.items.filter(item => item.status === 'saved').reduce((total, item) => total + item.total, 0);
  assert.equal(sum, second.totals.total, 'items and totals agree');
  assert.equal(second.totals.shops.find(shop => shop.supplier_key === 'sm:1').total, 300);
  assert.equal(second.items.find(item => item.id === b.ice1).cycle, 'month');
  // Claude เห็นบิลทดสอบ คนไม่เห็น (เหมือนเดิม) · บิลที่ลบไม่นับ
  const agentFirst = await model.roundView(db, { query: { round: '2026-11-1' }, actor: claude });
  assert.ok(agentFirst.items.some(item => item.id === b.test)); assert.ok(!first.items.some(item => item.id === b.test));
  assert.ok(![...first.items, ...first.monthly.items, ...second.items].some(item => item.id === b.gone));
  for (const round of ['2026-11', '2026-11-3', 'x']) await assert.rejects(model.roundView(db, { query: { round }, actor: human }), error => error.code === 'VALIDATION_FAILED');
});

test('cycle setting: switching a shop moves its bills; switching back restores; a moved bill follows its new shop', async () => {
  const db = fakeDb(); const b = november(db);
  await model.setCycle(db, { key: 'sm:1', body: { cycle: 'half' }, actor: human });
  let first = await model.roundView(db, { query: { round: '2026-11-1' }, actor: human });
  assert.ok(first.items.some(item => item.id === b.ice1), 'back to two rounds: counted in 1–15 again');
  assert.deepEqual(ids(first.monthly.items), [b.aqua]);
  await model.setCycle(db, { key: 'sm:2', body: { cycle: 'month' }, actor: human });
  first = await model.roundView(db, { query: { round: '2026-11-1' }, actor: human });
  assert.ok(!first.items.some(item => item.id === b.veg1) && first.monthly.items.some(item => item.id === b.veg1), 'switched to monthly: out of round 1');
  // บิลย้ายร้าน: ใช้รอบของร้านใหม่
  await model.updateBill(db, { id: String(b.veg1), actor: human, body: { supplier_key: 'sm:4' }, now: NOW });
  first = await model.roundView(db, { query: { round: '2026-11-1' }, actor: human });
  assert.ok(first.items.some(item => item.id === b.veg1), 'moved to a half shop: back in round 1');
});

test('cycle setting: upsert by real shop key, who and when kept; bad keys and values refused; Claude cannot set it', async () => {
  const db = fakeDb();
  const one = await model.setCycle(db, { key: 'sm:1', body: { cycle: 'month' }, actor: human });
  assert.deepEqual(one, { supplier_key: 'sm:1', cycle: 'month', updated_by_name: 'บัญชี (PIN)', updated_at: 't1' });
  const again = await model.setCycle(db, { key: 'sm:1', body: { cycle: 'month' }, actor: { userId: 5, name: 'แอน' } });
  assert.equal(db.cycles.size, 1, 'same shop twice = one row'); assert.equal(again.updated_by_name, 'แอน');
  assert.match(db.sql.find(s => s.startsWith('INSERT INTO receiving_payable_supplier_cycles')), /ON DUPLICATE KEY UPDATE cycle = VALUES\(cycle\), updated_by_name = VALUES\(updated_by_name\), updated_at = CURRENT_TIMESTAMP/);
  assert.equal((await model.setCycle(db, { key: 'pg:7', body: { cycle: 'month' }, actor: human })).supplier_key, 'pg:7', 'legacy pg: keys the bills use are accepted');
  for (const key of ['none', 'sm:01', 'sm:0', 'xx:1', ' sm:1', 'sm:1 ', 'sm:%31', '', undefined]) {
    await assert.rejects(model.setCycle(db, { key, body: { cycle: 'month' }, actor: human }), error => error.code === 'VALIDATION_FAILED', String(key));
  }
  for (const body of [{ cycle: 'weekly' }, {}, { cycle: 'MONTH' }, null, [], { cycle: ['month'] }]) {
    await assert.rejects(model.setCycle(db, { key: 'sm:2', body, actor: human }), error => error.code === 'VALIDATION_FAILED', JSON.stringify(body));
  }
  await assert.rejects(model.setCycle(db, { key: 'sm:999', body: { cycle: 'month' }, actor: human }), error => error.code === 'NOT_FOUND');
  await assert.rejects(model.setCycle(db, { key: 'sm:2', body: { cycle: 'month' }, actor: claude }), error => error.code === 'AGENT_READ_ONLY');
  assert.deepEqual((await model.listCycles(db)).items.map(item => [item.supplier_key, item.cycle]), [['pg:7', 'month'], ['sm:1', 'month']]);
});

test('routes: PIN users set a cycle and read rounds; the Claude session reads but its cycle write is refused by the write guard (403 AGENT_READ_ONLY)', async () => {
  process.env.PAYABLES_AGENT_TOKEN = 'c'.repeat(40);
  const db = fakeDb(); november(db); pool.query = db.query.bind(db);
  const server = express(); server.use('/api/payables', payablesRoutes);
  const pin = signScopedToken({ scope: 'payables', sid: 'pin-1' }, '1h');
  const put = (token, key, body) => expressRequest(server, `/api/payables/suppliers/${key}/cycle`, { method: 'PUT', headers: { 'content-type': 'application/json', 'x-payables-token': token }, body: JSON.stringify(body) });
  const res = await put(pin, 'sm%3A2', { cycle: 'month' });
  assert.equal(res.status, 200); assert.equal((await res.json()).data.cycle, 'month');
  assert.equal((await put(pin, 'sm:2', { cycle: 'yearly' })).status, 422);
  assert.equal((await put(pin, 'none', { cycle: 'month' })).status, 422);
  const round = await expressRequest(server, '/api/payables/round?round=2026-11-1', { headers: { 'x-payables-token': pin } });
  assert.equal(round.status, 200); assert.equal((await round.json()).data.monthly.items.length, 4);
  assert.equal((await expressRequest(server, '/api/payables/round?round=2026-11-9', { headers: { 'x-payables-token': pin } })).status, 422);
  const session = await expressRequest(server, '/api/payables/agent/session', { method: 'POST', headers: { authorization: `Bearer ${'c'.repeat(40)}` } });
  const agent = (await session.json()).data.token;
  const refused = await put(agent, 'sm:1', { cycle: 'half' });
  assert.equal(refused.status, 403); assert.equal((await refused.json()).code, 'AGENT_READ_ONLY');
  assert.equal(db.cycles.get('sm:1').cycle, 'month', 'nothing changed');
  assert.equal((await expressRequest(server, '/api/payables/suppliers/cycles', { headers: { 'x-payables-token': agent } })).status, 200, 'reads are fine');
  assert.equal((await expressRequest(server, '/api/payables/round?round=2026-11-2', { headers: { 'x-payables-token': agent } })).status, 200);
});

test('place: the pair is both or neither; fixed lists; filters validated; split by place and section counts like the totals', () => {
  assert.deepEqual(dropFromBody({}), {});
  assert.deepEqual(dropFromBody({ drop_place: 'kk', drop_section: 'production' }), { drop_place: 'kk', drop_section: 'production' });
  assert.deepEqual(dropFromBody({ drop_place: null, drop_section: null }), { drop_place: null, drop_section: null });
  for (const bad of [{ drop_place: 'kk' }, { drop_section: 'front' }, { drop_place: 'kk', drop_section: null }, { drop_place: null, drop_section: 'front' },
    { drop_place: 'cm', drop_section: 'front' }, { drop_place: 'kk', drop_section: 'kitchen' }, { drop_place: 'KK', drop_section: 'front' }, { drop_place: 1, drop_section: 2 }]) {
    assert.throws(() => dropFromBody(bad), error => error.code === 'VALIDATION_FAILED', JSON.stringify(bad));
  }
  // Stage I: ที่เดียวที่ถูกต้องล้างแบ่งหลายที่ด้วย (drop_split: null)
  assert.deepEqual(editsFromBody({ drop_place: 'sk', drop_section: 'central', note: 'x' }), { drop_place: 'sk', drop_section: 'central', drop_split: null, note: 'x' });
  assert.deepEqual(dropQuery({ drop_place: 'none' }), { drop_place: 'none' }); assert.deepEqual(dropQuery({ drop_place: 'kk', drop_section: 'none' }), { drop_place: 'kk', drop_section: 'none' });
  for (const bad of [{ drop_place: 'x' }, { drop_section: 'all' }, { drop_place: ['kk'] }]) assert.throws(() => dropQuery(bad), error => error.code === 'VALIDATION_FAILED');
  const split = placeSplit([{ status: 'saved', total: 100, drop_place: 'kk', drop_section: 'production' }, { status: 'saved', total: '20.5', drop_place: 'kk', drop_section: 'front' },
    { status: 'draft', total: 9, drop_place: 'kk', drop_section: 'front' }, { status: 'saved', total: 7, drop_place: null, drop_section: null }, { status: 'void', total: 1000, drop_place: 'sk', drop_section: 'front' }]);
  assert.deepEqual([split.kk.total, split.kk.bill_count, split.kk.draft_count], [120.5, 2, 1]);
  assert.deepEqual(split.kk.sections.front, { total: 20.5, bill_count: 1, draft_count: 1 });
  assert.deepEqual(split.sk.sections.front, { total: 0, bill_count: 0, draft_count: 0 }, 'void bills are not counted; empty cells are present');
  assert.deepEqual(Object.keys(split.none.sections), ['none']); assert.equal(split.none.total, 7);
});

test('place on bills: set at creation, editable later, recorded in history, NOT locked by the paid mark; bad pair refused before anything is written', async () => {
  const db = fakeDb();
  const made = await model.createBill(db, { actor: human, body: { supplier_key: 'sm:2', doc_date: '2026-12-10', drop_place: 'kk', drop_section: 'production' }, now: NOW });
  assert.deepEqual([made.drop_place, made.drop_section], ['kk', 'production']);
  assert.deepEqual(db.events.at(-1).changes, { source: 'app', shop: 'ผักสด', doc_date: '2026-12-10', drop_place: 'kk', drop_section: 'production' });
  const plain = await model.createBill(db, { actor: human, body: { supplier_key: 'sm:2', doc_date: '2026-12-10' }, now: NOW });
  assert.deepEqual([plain.drop_place, plain.drop_section], [null, null], 'not chosen = not specified');
  const before = db.bills.size;
  await assert.rejects(model.createBill(db, { actor: human, body: { supplier_key: 'sm:2', doc_date: '2026-12-10', drop_place: 'kk' }, now: NOW }), error => error.code === 'VALIDATION_FAILED');
  assert.equal(db.bills.size, before);
  // บันทึกได้โดยไม่ระบุที่ลงของ (ไม่ใช่เงื่อนไขบันทึก ไม่ใช่คำเตือน)
  const saved = await model.updateBill(db, { id: String(plain.id), actor: human, body: { total: 80, status: 'saved' }, now: NOW });
  assert.equal(saved.status, 'saved'); assert.ok(!saved.warnings.some(warning => /DROP|PLACE/.test(warning.code)));
  db.bills.get(plain.id).paid_at = '2026-12-12';
  const moved = await model.updateBill(db, { id: String(plain.id), actor: human, body: { drop_place: 'sk', drop_section: 'front' }, now: NOW });
  assert.deepEqual([moved.drop_place, moved.drop_section], ['sk', 'front'], 'a paid bill can still get its place');
  assert.deepEqual(db.events.at(-1).changes, { drop_place: [null, 'sk'], drop_section: [null, 'front'] });
  await assert.rejects(model.updateBill(db, { id: String(plain.id), actor: human, body: { total: 81 }, now: NOW }), error => error.code === 'PAID_LOCKED', 'money stays locked');
  await assert.rejects(model.updateBill(db, { id: String(plain.id), actor: human, body: { drop_section: 'central' }, now: NOW }), error => error.code === 'VALIDATION_FAILED');
  // Claude กับบิลจริง: ต้องมีเหตุผล · มีเหตุผล = ลงประวัติพร้อมเหตุผล
  await assert.rejects(model.updateBill(db, { id: String(made.id), actor: claude, body: { drop_place: 'sk', drop_section: 'central' }, now: NOW }), error => error.code === 'AGENT_REASON_REQUIRED');
  await model.updateBill(db, { id: String(made.id), actor: { ...claude, reason: 'แก้ที่ลงของตามใบส่งของ' }, body: { drop_place: 'sk', drop_section: 'central' }, now: NOW });
  assert.deepEqual(db.events.at(-1).changes, { drop_place: ['kk', 'sk'], drop_section: ['production', 'central'], agent_reason: 'แก้ที่ลงของตามใบส่งของ' });
  assert.equal(db.events.at(-1).actor_kind, 'agent');
});

test('summary and list: optional place/section filters, old NULL bills under "none", the split travels with the totals; plain-range limits unchanged', async () => {
  const db = fakeDb(); const b = november(db);
  const all = await model.summary(db, { query: { from: '2026-11-01', to: '2026-11-30' }, actor: human });
  assert.equal(all.total, 450);
  assert.deepEqual([all.by_place.kk.total, all.by_place.sk.total, all.by_place.none.total], [150, 230, 70]);
  assert.equal(all.by_place.kk.sections.front.total, 50);
  const kk = await model.summary(db, { query: { from: '2026-11-01', to: '2026-11-30', drop_place: 'kk' }, actor: human });
  assert.deepEqual([kk.total, kk.bill_count, kk.drop_place], [150, 2, 'kk']);
  const none = await model.summary(db, { query: { period: '2026-11', drop_place: 'none' }, actor: human, now: NOW });
  assert.deepEqual([none.total, none.bill_count, none.draft_count], [70, 1, 2], 'old/LINE bills without a place');
  const front = await model.summary(db, { query: { from: '2026-11-01', to: '2026-11-30', drop_place: 'kk', drop_section: 'front' }, actor: human });
  assert.equal(front.total, 50);
  const list = await model.listBills(db, { query: { from: '2026-11-01', to: '2026-11-30', drop_place: 'sk' }, actor: human });
  assert.deepEqual(ids(list.items), [b.ice2, b.aqua]);
  await assert.rejects(model.summary(db, { query: { from: '2026-11-01', to: '2026-11-30', drop_place: 'cm' }, actor: human }), error => error.code === 'VALIDATION_FAILED');
  await assert.rejects(model.listBills(db, { query: { deleted: '1', drop_place: 'kk' }, actor: human }), error => error.code === 'VALIDATION_FAILED');
  await assert.rejects(model.summary(db, { query: { from: '2026-09-01', to: '2026-11-30' }, actor: human }), /62/, 'all-shops range limit unchanged');
});

test('round + place together: the monthly rule first, then the place filter on the same rows; the split covers the whole round', async () => {
  const db = fakeDb(); const b = november(db);
  const second = await model.roundView(db, { query: { round: '2026-11-2', drop_place: 'kk' }, actor: human });
  assert.deepEqual(ids(second.items), [b.ice1], 'a monthly shop bill of 3 Nov at คันคลอง counts in 16–30');
  assert.equal(second.totals.total, 100);
  assert.deepEqual([second.totals.by_place.kk.total, second.totals.by_place.sk.total, second.totals.by_place.none.total], [100, 230, 70], 'split = whole round (400)');
  const first = await model.roundView(db, { query: { round: '2026-11-1', drop_place: 'sk' }, actor: human });
  assert.deepEqual(ids(first.items), []); assert.deepEqual(ids(first.monthly.items), [b.aqua]);
  const unknown = await model.roundView(db, { query: { round: '2026-11-2', drop_place: 'none' }, actor: human });
  assert.deepEqual(ids(unknown.items), [b.iceDraft, b.veg2]);
  await assert.rejects(model.roundView(db, { query: { round: '2026-11-2', drop_section: 'x' }, actor: human }), error => error.code === 'VALIDATION_FAILED');
});

test('cycle list (read-only, 16 Dec 2026 shop settings page): one query brings the shop name and code, so monthly shops outside the first catalog page still show a name', async () => {
  const db = fakeDb();
  await model.setCycle(db, { key: 'sm:1', body: { cycle: 'month' }, actor: human });
  await model.setCycle(db, { key: 'pg:7', body: { cycle: 'month' }, actor: human });
  await model.setCycle(db, { key: 'sm:2', body: { cycle: 'half' }, actor: human });
  db.cycles.set('sm:77', { supplier_key: 'sm:77', cycle: 'month', updated_by_name: 'บัญชี (PIN)', updated_at: 't9' }); // ร้านหายจากทะเบียนไปแล้ว
  db.sql.length = 0;
  const { items } = await model.listCycles(db);
  assert.equal(db.sql.length, 1, 'one query, no per-shop lookups');
  assert.match(db.sql[0], /LEFT JOIN supplier_masters sm ON c\.supplier_key LIKE 'sm:%' AND sm\.id = CAST\(SUBSTRING\(c\.supplier_key, 4\) AS UNSIGNED\)/);
  assert.match(db.sql[0], /LEFT JOIN product_groups pg ON c\.supplier_key LIKE 'pg:%' AND pg\.id = CAST\(SUBSTRING\(c\.supplier_key, 4\) AS UNSIGNED\) AND COALESCE\(pg\.is_internal, 0\) = 0/);
  assert.doesNotMatch(db.sql[0], /COALESCE\(sm\.name|COALESCE\(TRIM/, 'names from two collations are chosen in JS, not mixed in SQL');
  assert.deepEqual(items.map(item => [item.supplier_key, item.cycle, item.supplier_name, item.code]),
    [['pg:7', 'month', 'กลุ่มเก่า', null], ['sm:1', 'month', 'เวียงพิงค์ไอซ์', 'S001'], ['sm:2', 'half', 'ผักสด', null], ['sm:77', 'month', null, null]]);
  assert.deepEqual(Object.keys(items[1]), ['supplier_key', 'cycle', 'updated_by_name', 'updated_at', 'supplier_name', 'code'], 'no raw join columns leak');
  assert.equal(items[1].updated_by_name, 'บัญชี (PIN)');
});
