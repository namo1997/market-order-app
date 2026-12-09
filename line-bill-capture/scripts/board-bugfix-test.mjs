// ทดสอบบั๊กหน้าภาพรวม/คิว AI ที่แก้ 9 ธ.ค. 69 (ก1–ก8)
// ใช้ฐานข้อมูลชั่วคราว (TMPDIR ของ runner อยู่บน SSD) และดึงโค้ดจริงจาก public/index.html
// ไม่เรียก LINE, ไม่เรียก AI จริง, ไม่เปิดเซิร์ฟเวอร์
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');

// ---- inline script ทุกก้อนใน index.html ต้อง parse ได้ (กันพิมพ์ผิดในโค้ดย่อ) ----
const inlineScripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
assert.ok(inlineScripts.length >= 8, `พบ inline script แค่ ${inlineScripts.length} ก้อน`);
inlineScripts.forEach((code, index) => {
  try { new vm.Script(code, { filename: `index.html#script${index}` }); }
  catch (error) { assert.fail(`inline script ก้อนที่ ${index} parse ไม่ผ่าน: ${error.message}`); }
});

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'lbc-board-bugfix-'));
process.env.CAPTURE_DATA_DIR = scratch;
process.env.CAPTURE_DB_PATH = path.join(scratch, 'line-bill-capture.sqlite');
process.env.AI_PROVIDER = 'mock';
process.env.AI_WORKER_ENABLED = 'false';
delete process.env.AI_WORKER_MAX_ATTEMPTS;
delete process.env.AI_WORKER_STALE_PROCESSING_MS;
const db = await import('../src/db.js');
const ai = await import('../src/ai-worker.js');
await db.initDatabase();
const sql = new DatabaseSync(process.env.CAPTURE_DB_PATH);

const old = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString();
const fresh = new Date().toISOString();
const insert = sql.prepare(`INSERT INTO capture_items
  (id, line_message_id, source_type, source_id, sender_user_id, category, status, file_sha256, storage_path,
   storage_relative_path, bill_total_value, ai_status, ai_attempt_count, amount_review_flag, match_status,
   event_timestamp_ms, raw_event_json, created_at, updated_at)
  VALUES (?, ?, 'group', ?, 'A', ?, 'downloaded', ?, '/fictional/x.jpg', 'x.jpg', ?, ?, ?, ?, 'unmatched', ?, '{}', ?, ?)`);
const add = ({ id, source = 'Gbug', category = 'bill', aiStatus = 'done', attempts = 0, flag = 0, updatedAt = old, date = '2026-12-06', bill = 100 }) => {
  const stamp = Date.parse(`${date}T12:00:00+07:00`);
  insert.run(id, `bug-${id}`, source, category, `sha-${id}`, bill, aiStatus, attempts, flag, stamp, updatedAt, updatedAt);
};
const row = (id) => sql.prepare('SELECT * FROM capture_items WHERE id = ?').get(id);
const processingCount = async () => Number((await db.getAiQueueStats({ maxAttempts: 8 })).by_ai_status.find((r) => r.ai_status === 'processing')?.count || 0);

try {
  // ---- ก1: processing ที่ลองครบแล้วต้องกลายเป็น failed เอง ----
  add({ id: 1, aiStatus: 'processing', attempts: 8 });             // ค้างแบบ Production (8437)
  add({ id: 2, aiStatus: 'processing', attempts: 3 });             // ยังลองได้ ต้องไม่โดน
  add({ id: 3, aiStatus: 'processing', attempts: 8, updatedAt: fresh }); // ยังอยู่ใน lease ต้องไม่โดน
  add({ id: 4, aiStatus: 'processing', attempts: 9, source: 'Gstatus' });
  assert.equal(await processingCount(), 4);

  // ทางดูสถานะคิว (ที่หน้าเว็บ/ตัวอ่านภายนอก poll) ต้องปิดรูปค้างเอง
  const status = await ai.getAiWorkerStatus();
  assert.equal(row(1).ai_status, 'failed');
  assert.equal(row(4).ai_status, 'failed');
  assert.equal(row(1).ai_error, 'AI อ่านไม่สำเร็จครบ 8 ครั้ง');
  assert.equal(row(1).ai_error_kind, 'permanent');
  assert.equal(row(1).ai_next_retry_at, null);
  assert.ok(row(1).updated_at > old);
  assert.equal(row(2).ai_status, 'processing', 'รูปที่ยังลองไม่ครบต้องรอ worker หยิบต่อ');
  assert.equal(row(3).ai_status, 'processing', 'รูปที่ยังไม่หมด lease ต้องไม่ถูกปิด');
  assert.equal(Number(status.queue.by_ai_status.find((r) => r.ai_status === 'processing')?.count || 0), 2);
  assert.equal(Number(status.queue.by_ai_status.find((r) => r.ai_status === 'failed')?.count || 0), 2);

  // ฟังก์ชันฐานข้อมูลตรง ๆ: ทำซ้ำได้และไม่แตะแถวอื่น
  add({ id: 5, aiStatus: 'processing', attempts: 8 });
  const swept = await db.failExhaustedAiItems({ maxAttempts: 8, staleBeforeIso: new Date(Date.now() - 10 * 60 * 1000).toISOString() });
  assert.equal(swept.failed, 1);
  assert.equal((await db.failExhaustedAiItems({ maxAttempts: 8, staleBeforeIso: new Date(Date.now() - 10 * 60 * 1000).toISOString() })).failed, 0);
  assert.equal(row(5).ai_status, 'failed');
  assert.equal(row(2).ai_status, 'processing');
  assert.equal(await processingCount(), 2);

  // หน้าภาพรวมยังเห็นเป็น "ล้มเหลว"
  const day = (await db.listDays({ start: '2026-12-06', end: '2026-12-06', sourceId: 'Gbug' }))[0];
  assert.equal(Number(day.ai_failed_count), 2);

  // ทางสั่งลองใหม่เดิมยังใช้ได้ และเริ่มนับใหม่
  const requeued = await db.requeueAiItems({ ids: [1] });
  assert.equal(requeued.requeued, 1);
  assert.equal(row(1).ai_status, 'pending');
  assert.equal(row(1).ai_attempt_count, 0);
  assert.ok((await db.listAiQueueItems({ limit: 50, maxAttempts: 8 })).some((item) => Number(item.id) === 1));

  // พักคิวแล้วอ่านต่อ: รูปที่ลองครบแล้วต้องไม่ค้าง pending ที่ไม่มีใครหยิบ
  add({ id: 6, source: 'Gpause', aiStatus: 'failed', attempts: 8 });
  sql.prepare('UPDATE capture_items SET ai_error_kind = ?, ai_next_retry_at = ? WHERE id = 6').run('transient', fresh);
  assert.equal((await db.setAiQueuePaused({ sourceId: 'Gpause', paused: true })).changed, 1);
  assert.equal(row(6).ai_status, 'paused');
  await db.setAiQueuePaused({ sourceId: 'Gpause', paused: false });
  assert.equal(row(6).ai_status, 'pending');
  assert.equal(row(6).ai_attempt_count, 0);
  assert.ok((await db.listAiQueueItems({ limit: 50, maxAttempts: 8 })).some((item) => Number(item.id) === 6));

  // ---- ก5: เปลี่ยนเป็นหมวดอื่นต้องล้างธงต้องตรวจยอด ----
  add({ id: 20, source: 'Gflag', flag: 1 });
  add({ id: 21, source: 'Gflag', flag: 1 });
  const flaggedBefore = (await db.listItems({ flagged: true, limit: 10 })).flagged_count;
  const moved = await db.updateItemMetadata({ id: 20, category: 'other', categoryEditedBy: 'ปุณ', editedBy: 'ปุณ' });
  assert.equal(moved.amount_review_flag, 0);
  assert.equal(moved.flag_resolved_by, 'ปุณ');
  assert.ok(moved.flag_resolved_at);
  const slip = await db.updateItemMetadata({ id: 21, category: 'transfer', categoryEditedBy: 'ปุณ' });
  assert.equal(slip.amount_review_flag, 1, 'ย้ายไปเป็นสลิปยังต้องตรวจยอดอยู่');
  assert.equal((await db.listItems({ flagged: true, limit: 10 })).flagged_count, flaggedBefore - 1);

  // ---- ก7: ปิดรอบบันทึกผู้ปิด, เปิดรอบเองบันทึกเวลาแต่ไม่ใช่ "เปิดใหม่อัตโนมัติ" ----
  add({ id: 30, source: 'Gclose', category: 'other', date: '2026-12-01' });
  const closing = await db.closeDay({ businessDate: '2026-12-01', sourceId: 'Gclose', closedBy: 'โม' });
  assert.ok(!closing.error, JSON.stringify(closing));
  const closedRow = sql.prepare("SELECT * FROM capture_daily_closings WHERE source_id = 'Gclose'").get();
  assert.equal(closedRow.closed_by, 'โม');
  assert.equal(closedRow.reopened_at, null);
  await db.reopenDay({ businessDate: '2026-12-01', sourceId: 'Gclose' });
  const reopened = sql.prepare("SELECT * FROM capture_daily_closings WHERE source_id = 'Gclose'").get();
  assert.equal(reopened.status, 'open');
  assert.ok(reopened.reopened_at && reopened.reopened_at >= closedRow.closed_at);
  assert.equal(reopened.reopened_reason, null, 'เปิดเองต้องไม่ขึ้นป้ายเปิดใหม่อัตโนมัติ');
  await db.reopenDay({ businessDate: '2026-12-01', sourceId: 'Gclose' });
  assert.equal(sql.prepare("SELECT reopened_at FROM capture_daily_closings WHERE source_id = 'Gclose'").get().reopened_at, reopened.reopened_at,
    'เปิดซ้ำรอบที่เปิดอยู่แล้วต้องไม่เปลี่ยนเวลา');
  await db.closeDay({ businessDate: '2026-12-01', sourceId: 'Gclose', closedBy: 'จ๋า' });
  const reclosed = sql.prepare("SELECT * FROM capture_daily_closings WHERE source_id = 'Gclose'").get();
  assert.equal(reclosed.closed_by, 'จ๋า');
  assert.equal(reclosed.reopened_at, null);
  const serverSource = fs.readFileSync(path.join(root, 'src/server.js'), 'utf8');
  const closeRoute = serverSource.slice(serverSource.indexOf("app.post('/api/admin/days/close'"), serverSource.indexOf("app.post('/api/admin/days/reopen'"));
  assert.match(closeRoute, /closedBy: adminActor\(req\)/, 'route ปิดรอบต้องส่งชื่อผู้ใช้งาน');
} finally {
  sql.close();
  fs.rmSync(scratch, { recursive: true, force: true });
}

// ---- หน้าภาพรวม: ดึง renderBoard จริงมารันกับ DOM ปลอม ----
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
    if (!elements.has(id)) elements.set(id, { innerHTML: '', querySelectorAll: () => [], querySelector(selector) { return selector === '.board-home' && this.innerHTML.includes('board-home') ? {} : null; } });
    return elements.get(id);
  };
};
const boardApi = (S, $) => new Function('S', '$', 'calendarBounds', 'currentBangkokMonth', 'parseSummary', 'group', 'money', 'esc', 'shortThaiDate', 'dayHref', 'dayKey', 'changeCalendarMonth', 'openDay',
  `const monthLabel=x=>x;${stableGroupsSource}\n${paletteSource}\n${renderer};return{renderBoard,renderBoardIfChanged,gcolor,stableGroups,GPAL};`)(
  S, $, (month) => { const [y, m] = month.split('-').map(Number); return { year: y, month: m, last: new Date(Date.UTC(y, m, 0)).getUTCDate() }; },
  () => '2026-12', (v) => JSON.parse(v || 'null'), String, String, String, String, () => '', (d) => `${d.business_date}|${d.source_id}`, () => {}, () => {});
const dayRow = (patch) => ({ business_date: '2026-12-05', source_id: 'A', confirmed_count: 1, pending_count: 0, unmatched_count: 0, needs_amount_count: 0, processing_count: 0, ...patch });

// ก3: สีกลุ่มไม่สลับเมื่อ API เรียงใหม่ตามข้อความล่าสุด
{
  const S = { calendarMonth: '2026-12', bSource: '', days: [], groups: [{ id: 2, source_id: 'B' }, { id: 1, source_id: 'A' }] };
  const api = boardApi(S, makeDom());
  const before = [api.gcolor('A'), api.gcolor('B')];
  S.groups = [{ id: 1, source_id: 'A' }, { id: 2, source_id: 'B' }];
  assert.deepEqual([api.gcolor('A'), api.gcolor('B')], before);
  assert.deepEqual(before, [api.GPAL[0], api.GPAL[1]]);
  assert.match(html, /S\.labels=new Map\(stableGroups\(\)\.map\(/, 'ชื่อสำรอง "กลุ่ม N" ต้องใช้ลำดับคงที่เดียวกัน');
}

// ก2 + ก3 + ก8: ยอดปิดเฉพาะรอบที่ปิดจริง, วันว่างเปิดกลุ่มแรกแบบคงที่, ป้ายการ์ด
{
  const $ = makeDom();
  const S = { calendarMonth: '2026-12', bSource: '', groups: [{ id: 9, source_id: 'B' }, { id: 4, source_id: 'A' }], days: [
    dayRow({ source_id: 'A', closing_status: 'closed', summary_json: JSON.stringify({ confirmed_bill_amount: 12345 }) }),
    dayRow({ source_id: 'B', closing_status: 'open', reopened_at: '2026-12-08T01:00:00.000Z', summary_json: JSON.stringify({ confirmed_bill_amount: 67890 }), needs_amount_count: 2 })
  ] };
  const api = boardApi(S, $);
  api.renderBoard();
  const out = $('board').innerHTML;
  assert.match(out, /ยอดปิด 12345</);
  assert.doesNotMatch(out, /67890/, 'รอบที่เปิดใหม่ต้องไม่แสดงยอดปิดเดิม');
  assert.match(out, /<span class="round-total">12345<\/span>/);
  assert.match(out, /data-open-date="2026-12-01" data-open-source="A"/, 'วันว่างต้องเปิดกลุ่มที่ id น้อยสุด');
  assert.match(out, /<span>ยังไม่เข้าคู่<\/span><strong>0<\/strong><small>ต้องแก้ยอด 2 รายการ<\/small>/);
  assert.match(out, /<span>ปิดรอบแล้ว<\/span><strong>1<\/strong><small>จาก 2 รอบ<\/small>/);
  assert.doesNotMatch(out, /รวมรายการที่ยังหาคู่ไม่พบ/);

  // ก4: รีเฟรชเบื้องหลังข้ามการวาดใหม่เมื่อข้อมูลเหมือนเดิม
  S.view = 'board';
  $('board').innerHTML += '<!--marker-->';
  assert.equal(api.renderBoardIfChanged(), false);
  assert.match($('board').innerHTML, /marker/);
  S.days = S.days.map((d) => ({ ...d }));
  assert.equal(api.renderBoardIfChanged(), false, 'ข้อมูลเท่าเดิมแม้เป็น object ใหม่ก็ไม่ต้องวาดใหม่');
  S.days = [...S.days, dayRow({ business_date: '2026-12-07', source_id: 'A', pending_count: 1 })];
  assert.equal(api.renderBoardIfChanged(), true);
  assert.doesNotMatch($('board').innerHTML, /marker/);
  S.view = 'day';
  S.days = [];
  assert.equal(api.renderBoardIfChanged(), false, 'ไม่วาดหน้าภาพรวมทับหน้าวัน');

  const empty = makeDom();
  boardApi({ calendarMonth: '2026-12', bSource: '', groups: [], days: [] }, empty).renderBoard();
  assert.match(empty('board').innerHTML, /<div class="round-empty">ยังไม่มีข้อมูลบิลหรือสลิป<\/div>/);
}

// ก4: รีเฟรชเองเมื่อหน้าภาพรวมเปิดอยู่ ไม่ชนกับ lock และ poll ของคิว AI
{
  const poller = grab('const boardTick=async()=>{', 'ai=poll;');
  assert.match(poller, /S\.view!=='board'\|\|document\.hidden\|\|viewRefreshBusy\|\|timer/);
  assert.match(poller, /uiActionLocks\.size/);
  assert.match(poller, /setInterval\(boardTick,60000\)/);
  assert.match(poller, /visibilitychange/);
  assert.match(html, /else if\(S\.view==='board'\)renderBoardIfChanged\(\);syncView\(\)/, 'poll 6 วิ ต้องข้ามการวาดเมื่อข้อมูลไม่เปลี่ยน');
}

// ก6: เดือนใน URL ต้องเป็น 01–12
{
  const readRouteSource = grab('const readRoute=', '\nconst currentDayRoute=');
  const read = (search) => new Function('location', 'URLSearchParams', `${readRouteSource};return readRoute();`)({ search }, URLSearchParams);
  assert.equal(read('?view=board&month=2026-13').month, '');
  assert.equal(read('?view=board&month=2026-00').month, '');
  assert.equal(read('?view=board&month=2026-12').month, '2026-12');
  assert.equal(read('?view=board&month=2026-01').month, '2026-01');
}

// ก8: การ์ด "ทำต่อจากตรงนี้" ในโหมดโต๊ะเทียบใช้วันที่ไทยแบบสั้น
{
  const desk = fs.readFileSync(path.join(root, 'public/desk-board-flags.js'), 'utf8');
  assert.match(desk, /shortThaiDate\(date\)/);
  new vm.Script(desk);
}

console.log('board bugfix regression test passed');
