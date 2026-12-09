// ทดสอบปุ่ม "ปิด N รอบที่พร้อม" ของหน้าภาพรวม (9 ธ.ค. 69)
// ส่วนเซิร์ฟเวอร์: เปิด src/server.js จริงกับฐานข้อมูลชั่วคราวบน SSD แล้วยิง HTTP พร้อมคุกกี้ผู้ใช้งาน
// ส่วนหน้าเว็บ: ดึง renderBoard / closeReadyRounds จริงจาก public/index.html มารันกับ DOM ปลอม
// ไม่เรียก LINE, ไม่เรียก AI จริง, ข้อมูลสมมติทั้งหมด
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import vm from 'node:vm';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

assert.ok(process.env.SOLAO_LOCAL_SIMULATION === '1' && os.tmpdir().startsWith('/Volumes/SSD Files/SOLAO/'), 'Use SSD snapshot runner');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');

const bangkokDate = (offsetDays = 0) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(new Date(Date.now() + offsetDays * 86400000));
const today = bangkokDate(0);
const D = (n) => bangkokDate(-n);

// ================= เซิร์ฟเวอร์ =================
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'lbc-close-ready-'));
process.env.CAPTURE_DATA_DIR = scratch;
process.env.CAPTURE_DB_PATH = path.join(scratch, 'fictional.sqlite');
process.env.AI_PROVIDER = 'mock';
process.env.AI_WORKER_ENABLED = 'false';
const db = await import('../src/db.js');
await db.initDatabase();
const sql = new DatabaseSync(process.env.CAPTURE_DB_PATH);
sql.exec('PRAGMA busy_timeout=5000');

const insert = sql.prepare(`INSERT INTO capture_items
  (id, line_message_id, source_type, source_id, category, status, bill_total_value, ai_status, match_status,
   reimbursement_related_item_id, raw_event_json, event_timestamp_ms, created_at, updated_at)
  VALUES (?, ?, 'group', ?, ?, 'downloaded', ?, 'done', ?, ?, ?, ?, ?, ?)`);
let nextId = 1;
const add = ({ date, source, category = 'other', match = 'unmatched', bill = null, related = null, raw = '{}' }) => {
  const id = nextId++, now = new Date().toISOString();
  insert.run(id, `close-ready-${id}`, source, category, bill, match, related, raw, Date.parse(`${date}T12:00:00+07:00`), now, now);
  return id;
};
// R1, R3: พร้อมปิด
add({ date: D(3), source: 'GA' });
add({ date: D(2), source: 'GA' });
// R2: มีบิลไม่เข้าคู่ (เซิร์ฟเวอร์นับเป็นงานค้าง)
add({ date: D(3), source: 'GB', category: 'bill', bill: 120 });
// R4: ปิดแล้ว ต้องไม่ถูกปิดซ้ำ
add({ date: D(2), source: 'GB' });
const closedAt = '2026-01-01T00:00:00.000Z';
sql.prepare(`INSERT INTO capture_daily_closings (business_date, source_type, source_id, status, summary_json, closed_by, closed_at, created_at, updated_at)
  VALUES (?, 'group', 'GB', 'closed', '{"snapshot":"เดิม"}', 'คนเดิม', ?, ?, ?)`).run(D(2), closedAt, closedAt, closedAt);
// R5: วันนี้ ยังรับบิลอยู่
add({ date: today, source: 'GA' });
// R6: นำเข้าย้อนหลังอย่างเดียว
add({ date: D(4), source: 'GA', raw: '{"format":"line_chat_text_export"}' });
// R8: บิลไม่เข้าคู่ที่ผูกรายการคืนเงิน — เซิร์ฟเวอร์ไม่นับ แต่หน้าวันนับ (ถังบิลไม่เข้าคู่)
add({ date: D(1), source: 'GB', category: 'bill', bill: 50, related: 999 });
// R9: บิลมีคู่รอตรวจกับสลิปอีกวัน — เซิร์ฟเวอร์นับคู่นี้เป็นงานของวันสลิป แต่หน้าวันของบิลนับเป็นถังตกหล่น
{
  const bill = add({ date: D(1), source: 'GA', category: 'bill', match: 'pending', bill: 80 });
  const slip = add({ date: D(7), source: 'GA', category: 'transfer', match: 'pending' });
  const now = new Date().toISOString();
  sql.prepare('UPDATE capture_items SET slip_amount_value = 80, matched_item_id = ? WHERE id = ?').run(bill, slip);
  sql.prepare('UPDATE capture_items SET matched_item_id = ? WHERE id = ?').run(slip, bill);
  sql.prepare("INSERT INTO capture_matches (bill_item_id, slip_item_id, score, status, created_at, updated_at) VALUES (?, ?, 90, 'pending', ?, ?)").run(bill, slip, now, now);
}
// R10: พร้อมปิด อยู่หลัง R8/R9 ในคำขอ ต้องยังถูกปิด
add({ date: D(5), source: 'GA' });

// บอร์ดเห็น R8/R9 เป็น "พร้อมปิด" (นับงานค้างเป็นศูนย์) — นี่คือจุดที่สองเกณฑ์ไม่ตรงกัน
for (const [date, source] of [[D(1), 'GB'], [D(1), 'GA']]) {
  const day = (await db.listDays({ start: date, end: date, sourceId: source }))[0];
  assert.equal(Number(day.unresolved_count), 0, `${date}|${source} บอร์ดต้องเห็นว่าไม่มีงานค้าง`);
}

const closingRow = (date, source) => sql.prepare('SELECT * FROM capture_daily_closings WHERE business_date = ? AND source_id = ?').get(date, source);
const r4Before = { ...closingRow(D(2), 'GB') };

const probe = net.createServer(); probe.listen(0, '127.0.0.1'); await once(probe, 'listening');
const port = probe.address().port; await new Promise((resolve) => probe.close(resolve));
const child = spawn(process.execPath, ['src/server.js'], { cwd: root, env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', NODE_ENV: 'test',
  ADMIN_AUTH_DISABLED: '0', ADMIN_AUTH_MODE: 'operator_only', ADMIN_OPERATOR_NAMES: '["ผู้ทดสอบ"]', ADMIN_SESSION_SECRET: 'fictional-close-ready',
  DECISION_REASON_REQUIRED: '1', AI_WORKER_ENABLED: 'false', AI_PROVIDER: 'mock', OPENAI_API_KEY: '', LINE_BILL_CAPTURE_CHANNEL_ACCESS_TOKEN: '',
  LINE_BILL_CAPTURE_CHANNEL_SECRET: 'fictional', LINE_BILL_CAPTURE_ACCOUNTING_EXPORT_TOKEN: '', LINE_BILL_CAPTURE_PUSH_MOCK: '1', LINE_BILL_CAPTURE_SILENT_MODE: '1' },
  stdio: ['ignore', 'pipe', 'pipe'] });
let output = '', cookie = '';
child.stdout.on('data', (data) => { output += data; }); child.stderr.on('data', (data) => { output += data; });
const base = `http://127.0.0.1:${port}`;
const request = async (url, options = {}) => {
  const response = await fetch(base + url, { redirect: 'manual', signal: AbortSignal.timeout(10000), ...options });
  return { status: response.status, body: await response.json().catch(() => ({})) };
};
// ทำแบบเดียวกับ api() ของหน้าเว็บ: สร้าง decision context ก่อน แล้วส่ง header
const closeReady = async (body, decision = true) => {
  let decisionId;
  if (decision) {
    const context = await request('/api/admin/decision-contexts', { method: 'POST', headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ action_key: 'day.close_ready', entity_type: 'days', entity_id: '', context_snapshot: { route: '/days/close-ready' } }) });
    assert.equal(context.status, 201, JSON.stringify(context.body));
    decisionId = context.body.data.id;
  }
  const result = await request('/api/admin/days/close-ready', { method: 'POST',
    headers: { cookie, 'content-type': 'application/json', ...(decisionId ? { 'x-decision-id': decisionId, 'x-decision-reason-code': 'user_action' } : {}) },
    body: JSON.stringify(body) });
  return { ...result, decisionId };
};
const round = (date, source) => ({ business_date: date, source_id: source });

try {
  let ready = false;
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(base + '/health')).ok) { ready = true; break; } } catch {}
    if (child.exitCode !== null) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.ok(ready, output);
  assert.equal((await closeReady({ rounds: [round(D(3), 'GA')] }, false)).status, 401, 'ต้องล็อกอินก่อน');
  const login = await fetch(base + '/api/auth/operator', { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ operator: 'ผู้ทดสอบ' }) });
  assert.equal(login.status, 303);
  cookie = login.headers.getSetCookie().map((value) => value.split(';')[0]).join('; ');
  assert.equal((await closeReady({ rounds: [round(D(3), 'GA')] }, false)).status, 422, 'ต้องมี decision เหมือนปิดทีละรอบ');

  // คำขอผิดรูปแบบ / เกินเพดาน → 400 และไม่ปิดอะไร
  const oversized = Array.from({ length: 63 }, (_, i) => round(D(3), `G${i}`));
  for (const body of [{ rounds: oversized }, { rounds: [] }, {}, { rounds: [round('2026-02-30', 'GA')] }, { rounds: [round(D(3), '')] }, { rounds: [{ business_date: D(3), source_id: 7 }] }]) {
    assert.equal((await closeReady(body)).status, 400, JSON.stringify(body).slice(0, 80));
  }
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM capture_daily_closings WHERE status = 'closed'").get().n, 1);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM decision_events WHERE action_key = 'day.close'").get().n, 0);

  const sent = [
    round(D(3), 'GA'), round(D(3), 'GB'), round(D(2), 'GA'), round(D(2), 'GB'), round(today, 'GA'), round(bangkokDate(1), 'GA'),
    round(D(4), 'GA'), round(D(6), 'GZ'), round(D(1), 'GB'), round(D(1), 'GA'), round(D(5), 'GA'), round(D(3), 'GA')
  ];
  const result = await closeReady({ rounds: sent });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  const data = result.body.data;
  assert.deepEqual(data.closed.map((row) => `${row.business_date}|${row.source_id}`), [`${D(3)}|GA`, `${D(2)}|GA`, `${D(5)}|GA`],
    'ปิดเฉพาะรอบที่พร้อม และรอบที่ติดอยู่ตรงกลางไม่หยุดรอบหลัง');
  for (const row of data.closed) {
    assert.equal(row.status, 'closed');
    assert.equal(row.closed_by, 'ผู้ทดสอบ');
    assert.equal(Number(row.summary.unresolved_count), 0);
  }
  assert.equal(typeof data.total_amount, 'number');
  assert.deepEqual(Object.fromEntries(data.skipped.map((row) => [`${row.business_date}|${row.source_id}`, row.reason])), {
    [`${D(3)}|GB`]: 'unresolved',
    [`${D(2)}|GB`]: 'already_closed',
    [`${today}|GA`]: 'today_or_future',
    [`${bangkokDate(1)}|GA`]: 'today_or_future',
    [`${D(4)}|GA`]: 'imported_only',
    [`${D(6)}|GZ`]: 'not_found',
    [`${D(1)}|GB`]: 'day_view_work',
    [`${D(1)}|GA`]: 'day_view_work'
  });
  assert.equal(data.skipped.length, 8, 'รอบซ้ำในคำขอต้องถูกตัดออก');

  for (const [date, source] of [[D(3), 'GA'], [D(2), 'GA'], [D(5), 'GA']]) {
    const row = closingRow(date, source);
    assert.equal(row.status, 'closed');
    assert.equal(row.closed_by, 'ผู้ทดสอบ');
    assert.equal(row.source_type, 'group');
    assert.ok(JSON.parse(row.summary_json).snapshot_version >= 5);
  }
  assert.deepEqual({ ...closingRow(D(2), 'GB') }, r4Before, 'รอบที่ปิดอยู่แล้วต้องไม่ถูกเขียนทับ closed_at/snapshot');
  for (const [date, source] of [[D(3), 'GB'], [today, 'GA'], [D(4), 'GA'], [D(6), 'GZ'], [D(1), 'GB'], [D(1), 'GA']]) {
    assert.equal(closingRow(date, source), undefined, `${date}|${source} ต้องไม่ถูกปิด`);
  }

  // audit: หนึ่ง day.close ต่อหนึ่งรอบที่ปิด ผู้ทำ = ผู้ใช้งาน, entity = รอบนั้น, route = เส้นทางปิดหลายรอบ
  const events = sql.prepare("SELECT * FROM decision_events WHERE action_key = 'day.close' ORDER BY created_at, rowid").all();
  assert.equal(events.length, 3);
  assert.deepEqual(events.map((event) => event.entity_id), [`${D(3)}|GA`, `${D(2)}|GA`, `${D(5)}|GA`]);
  for (const event of events) {
    assert.equal(event.actor, 'ผู้ทดสอบ');
    assert.equal(event.entity_type, 'days');
    assert.equal(event.status, 'completed');
    assert.equal(event.route, '/api/admin/days/close-ready');
    assert.equal(event.method, 'POST');
    assert.equal(event.reason_code, 'user_action');
    assert.equal(JSON.parse(event.result_summary).http_status, 200);
    const payload = JSON.parse(event.request_payload);
    assert.equal(`${payload.business_date}|${payload.source_id}`, event.entity_id);
    assert.equal(JSON.parse(event.context_snapshot).context.batch_decision_id, result.decisionId);
  }
  let batch;
  for (let i = 0; i < 50; i++) {
    batch = sql.prepare('SELECT * FROM decision_events WHERE id = ?').get(result.decisionId);
    if (batch.status === 'completed') break;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.equal(batch.action_key, 'day.close_ready');
  assert.equal(batch.status, 'completed');
  assert.equal(batch.actor, 'ผู้ทดสอบ');

  // กดซ้ำ: รอบที่ปิดไปแล้วถูกข้าม ไม่เกิด audit day.close เพิ่ม
  const again = await closeReady({ rounds: [round(D(3), 'GA')] });
  assert.equal(again.status, 200);
  assert.deepEqual(again.body.data, { closed: [], skipped: [{ business_date: D(3), source_id: 'GA', reason: 'already_closed' }], total_amount: 0 });
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM decision_events WHERE action_key = 'day.close'").get().n, 3);

  // เส้นทางปิดทีละรอบเดิมยังใช้เกณฑ์เซิร์ฟเวอร์เหมือนเดิม (ไม่ได้เปลี่ยน)
  const serverSource = fs.readFileSync(path.join(root, 'src/server.js'), 'utf8');
  assert.match(serverSource, /'post:\/days\/close-ready': 'day\.close_ready'/);
} finally {
  child.kill('SIGTERM');
  sql.close();
  fs.rmSync(scratch, { recursive: true, force: true });
}

// ================= หน้าเว็บ =================
const inlineScripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
inlineScripts.forEach((code, index) => { new vm.Script(code, { filename: `index.html#script${index}` }); });
assert.match(html, /'post:\/days\/close':'day\.close','post:\/days\/close-ready':'day\.close_ready'/);

const grab = (start, end) => {
  const from = html.indexOf(start), to = html.indexOf(end, from);
  assert.ok(from >= 0 && to > from, `หา ${start} ไม่เจอ`);
  return html.slice(from, to);
};
const stableGroupsSource = grab('function stableGroups(){', '\nasync function groups(){');
const paletteSource = grab('const GPAL=', '\nfunction dayCard(');
const renderer = grab('function renderBoard(){', 'function syncView(){');
const makeDom = () => {
  const elements = new Map();
  return (id) => {
    if (!elements.has(id)) elements.set(id, { innerHTML: '', textContent: '', disabled: false, querySelectorAll: () => [], querySelector(selector) { return selector === '.board-home' && this.innerHTML.includes('board-home') ? {} : null; } });
    return elements.get(id);
  };
};
const harness = ({ S, $, api, toast, loadDays, locks }) => new Function('S', '$', 'calendarBounds', 'currentBangkokMonth', 'parseSummary', 'group', 'money', 'esc', 'shortThaiDate', 'dayHref', 'dayKey', 'changeCalendarMonth', 'openDay', 'api', 'toast', 'loadDays', 'uiActionLocks',
  `const monthLabel=x=>x;${stableGroupsSource}\n${paletteSource}\n${renderer};return{renderBoard,renderBoardIfChanged,closeReadyRounds};`)(
  S, $, (month) => { const [y, m] = month.split('-').map(Number); return { year: y, month: m, last: new Date(Date.UTC(y, m, 0)).getUTCDate() }; },
  () => today.slice(0, 7), (v) => JSON.parse(v || 'null'), String, String, String, String, () => '', (d) => `${d.business_date}|${d.source_id}`, () => Promise.resolve(), () => {},
  api, toast, loadDays, locks);
const dayRow = (patch) => ({ source_id: 'A', confirmed_count: 1, pending_count: 0, unmatched_count: 0, needs_amount_count: 0, processing_count: 0, ...patch });
const prevMonth = (() => { const [y, m] = today.slice(0, 7).split('-').map(Number); return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`; })();
const pm = (day) => `${prevMonth}-${String(day).padStart(2, '0')}`;
const button = (out) => /<button class="btn primary" id="close-ready" type="button" (disabled)?>([^<]*)<\/button>/.exec(out);

// ไม่มีรอบพร้อม → ไม่มีปุ่ม (รวมรอบวันนี้ที่พร้อมแต่ยังไม่ให้ปิด)
{
  const $ = makeDom();
  const S = { calendarMonth: today.slice(0, 7), bSource: '', groups: [], days: [
    dayRow({ business_date: today, source_id: 'A' }),
    dayRow({ business_date: today, source_id: 'B', pending_count: 2 })
  ] };
  harness({ S, $ }).renderBoard();
  assert.equal(button($('board').innerHTML), null, 'รอบวันนี้ต้องไม่ถูกนับ');
  S.days = [];
  harness({ S, $ }).renderBoard();
  assert.equal(button($('board').innerHTML), null);
}

// นับเฉพาะรอบพร้อมตามเกณฑ์บอร์ด ในเดือนที่ดู + กลุ่มที่กรอง; กดแล้วส่งครั้งเดียว
{
  const $ = makeDom();
  const days = [
    dayRow({ business_date: pm(3), source_id: 'A' }),                                         // พร้อม
    dayRow({ business_date: pm(3), source_id: 'B' }),                                         // พร้อม (อีกกลุ่ม)
    dayRow({ business_date: pm(4), source_id: 'A', pending_count: 1 }),                       // ค้าง
    dayRow({ business_date: pm(5), source_id: 'A', closing_status: 'closed' }),               // ปิดแล้ว
    dayRow({ business_date: pm(6), source_id: 'A', imported_item_count: 4, bill_count: 0, slip_count: 0 }), // นำเข้าย้อนหลัง
    dayRow({ business_date: pm(7), source_id: 'A', closing_status: 'open', reopened_at: 'x' }), // เปิดใหม่และพร้อม
    dayRow({ business_date: today, source_id: 'A' })                                          // คนละเดือน
  ];
  const calls = [], toasts = [];
  let release, loads = 0;
  const locks = new Set();
  const api = (url, options) => { calls.push({ url, options, locked: locks.has('close-ready') }); return new Promise((resolve) => { release = resolve; }); };
  const S = { calendarMonth: prevMonth, bSource: '', groups: [], view: 'board', days };
  const page = harness({ S, $, api, toast: (text) => toasts.push(text), loadDays: async () => { loads++; }, locks });
  page.renderBoard();
  let found = button($('board').innerHTML);
  assert.ok(found, 'ต้องมีปุ่มเมื่อมีรอบพร้อม');
  assert.equal(found[2], 'ปิด 3 รอบที่พร้อม');
  assert.equal(found[1], undefined);

  S.bSource = 'A';
  page.renderBoard();
  assert.equal(button($('board').innerHTML)[2], 'ปิด 2 รอบที่พร้อม', 'ต้องนับตามกลุ่มที่กรอง');

  // ดับเบิลคลิก → คำขอเดียว ส่งเฉพาะรอบที่นับ
  $('close-ready').onclick(); $('close-ready').onclick();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, '/api/admin/days/close-ready');
  assert.equal(calls[0].options.method, 'POST');
  assert.deepEqual(JSON.parse(calls[0].options.body), { rounds: [{ business_date: pm(3), source_id: 'A' }, { business_date: pm(7), source_id: 'A' }] });
  assert.equal(calls[0].locked, true, 'ต้องจับ lock ให้ boardTick ข้ามระหว่างปิด');
  assert.equal($('close-ready').disabled, true);
  assert.equal($('close-ready').textContent, 'กำลังปิด…');
  // รีเฟรชเบื้องหลังวาดใหม่ระหว่างรอ → ปุ่มยังเป็นสถานะกำลังปิด
  S.days = [...days, dayRow({ business_date: pm(8), source_id: 'A', pending_count: 1 })];
  page.renderBoardIfChanged();
  assert.deepEqual(button($('board').innerHTML).slice(1), ['disabled', 'กำลังปิด…']);
  $('close-ready').onclick();
  assert.equal(calls.length, 1);

  S.days = days.map((row) => row.source_id === 'A' && row.business_date === pm(3) ? { ...row, closing_status: 'closed' } : row);
  release({ success: true, data: { closed: [{ business_date: pm(3), source_id: 'A' }], skipped: [{ business_date: pm(7), source_id: 'A', reason: 'day_view_work' }], total_amount: 0 } });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(toasts, ['ปิดแล้ว 1 รอบ · ปิดไม่ได้ 1 รอบ']);
  assert.equal(loads, 1);
  assert.equal(locks.size, 0);
  assert.equal(S.closeReadyBusy, false);
  assert.deepEqual(button($('board').innerHTML).slice(1), [undefined, 'ปิด 1 รอบที่พร้อม'], 'วาดใหม่หลังปิดเสร็จ');
}

// ทุกรอบปิดได้ → ไม่มีข้อความ "ปิดไม่ได้"; เซิร์ฟเวอร์ผิดพลาด → แจ้งแล้วกดใหม่ได้
{
  const $ = makeDom();
  const toasts = [];
  let mode = 'ok';
  const api = async () => { if (mode === 'fail') throw new Error('เครือข่ายขัดข้อง'); return { data: { closed: [{}, {}], skipped: [] } }; };
  const S = { calendarMonth: prevMonth, bSource: '', groups: [], view: 'board', days: [dayRow({ business_date: pm(10), source_id: 'A' }), dayRow({ business_date: pm(10), source_id: 'B' })] };
  const page = harness({ S, $, api, toast: (text) => toasts.push(text), loadDays: async () => {}, locks: new Set() });
  page.renderBoard();
  await $('close-ready').onclick();
  assert.deepEqual(toasts, ['ปิดแล้ว 2 รอบ']);
  mode = 'fail';
  page.renderBoard();
  await $('close-ready').onclick();
  assert.equal(toasts.at(-1), 'เครือข่ายขัดข้อง');
  assert.deepEqual(button($('board').innerHTML).slice(1), [undefined, 'ปิด 2 รอบที่พร้อม'], 'ผิดพลาดแล้วปุ่มต้องกดได้อีก');
  assert.equal(S.closeReadyBusy, false);
}

// โหมดโต๊ะเทียบ: ตัวแทนปุ่มเดิมแบบเดียวกับปุ่มเลื่อนเดือน
{
  const desk = fs.readFileSync(path.join(root, 'public/desk-board-flags.js'), 'utf8');
  new vm.Script(desk);
  assert.match(desk, /data-system="close-ready"/);
  assert.match(desk, /'month-prev', 'month-today', 'month-next', 'close-ready'\]\.map\(id => byId\(id\)\?\.disabled\)/);
}

console.log('board close-ready test passed');
process.exit(0);
