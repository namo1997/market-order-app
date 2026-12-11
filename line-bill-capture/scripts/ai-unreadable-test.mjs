// ทดสอบรูปที่ AI อ่านไม่ได้ (กรณี Production #8437, 11 ธ.ค. 69)
// - รูปที่ล้มเหลวถาวรต้องไม่ถูกบอกว่า "กำลังรอลองใหม่" และคนต้องจัดการเองได้
// - คนจัดประเภทเองแล้วรอบต้องไม่ค้างเพราะรูปนั้นอีก
// ใช้ฐานข้อมูลชั่วคราว (TMPDIR ของ runner อยู่บน SSD) ไม่เรียก LINE, ไม่เรียก AI จริง, ไม่เปิดเซิร์ฟเวอร์
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
const desk = fs.readFileSync(path.join(root, 'public/desk-complex.js'), 'utf8');

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'lbc-ai-unreadable-'));
process.env.CAPTURE_DATA_DIR = scratch;
process.env.CAPTURE_DB_PATH = path.join(scratch, 'line-bill-capture.sqlite');
process.env.AI_PROVIDER = 'mock';
process.env.AI_WORKER_ENABLED = 'false';
delete process.env.AI_WORKER_MAX_ATTEMPTS;
delete process.env.AI_WORKER_STALE_PROCESSING_MS;
const db = await import('../src/db.js');
await db.initDatabase();
const sql = new DatabaseSync(process.env.CAPTURE_DB_PATH);

const old = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString();
const soon = new Date(Date.now() + 60 * 60 * 1000).toISOString();
const insert = sql.prepare(`INSERT INTO capture_items
  (id, line_message_id, source_type, source_id, sender_user_id, category, status, file_sha256, storage_path,
   storage_relative_path, ai_status, ai_attempt_count, ai_error, ai_error_kind, ai_next_retry_at, match_status,
   event_timestamp_ms, raw_event_json, created_at, updated_at)
  VALUES (?, ?, 'group', ?, 'A', 'pending', 'downloaded', ?, '/fictional/x.jpg', 'x.jpg', ?, ?, ?, ?, ?, 'unmatched', ?, '{}', ?, ?)`);
const add = ({ id, source = 'Gdead', aiStatus = 'failed', attempts = 8, error = 'AI อ่านไม่สำเร็จครบ 8 ครั้ง', kind = 'permanent', nextRetry = null, date = '2026-12-07' }) => {
  const stamp = Date.parse(`${date}T20:46:00+07:00`);
  insert.run(id, `dead-${id}`, source, `sha-${id}`, aiStatus, attempts, error, kind, nextRetry, stamp, old, old);
};
const row = (id) => sql.prepare('SELECT * FROM capture_items WHERE id = ?').get(id);
const day = async (source = 'Gdead') => (await db.listDays({ start: '2026-12-07', end: '2026-12-07', sourceId: source }))[0];

try {
  // ---- ฐานข้อมูล: คนจัดประเภทรูปที่ AI ล้มเหลวเอง = งานอ่านจบ รอบไม่ค้าง ----
  add({ id: 1 });                                            // แบบ #8437: ล้มเหลวถาวร ลองครบ
  assert.equal(Number((await day()).unresolved_count), 1, 'ก่อนแก้: รูปที่ AI อ่านไม่ได้นับเป็นงานค้างของรอบ');
  assert.equal(Number((await day()).ai_failed_count), 1);

  const moved = await db.updateItemMetadata({ id: 1, category: 'other', categoryEditedBy: 'โม', categoryEditReason: 'AI อ่านรูปไม่ได้ ผู้ดูแลจัดเป็นอื่น ๆ เอง', editedBy: 'โม' });
  assert.equal(moved.category, 'other');
  assert.equal(moved.ai_status, 'done', 'คนจัดประเภทเองแล้วต้องไม่ค้างเป็นล้มเหลว');
  assert.equal(moved.ai_error_kind, null);
  assert.equal(moved.ai_next_retry_at, null);
  assert.equal(moved.ai_error, 'AI อ่านไม่สำเร็จครบ 8 ครั้ง', 'เก็บสาเหตุเดิมไว้เป็นประวัติ');
  assert.equal(moved.category_edited_by, 'โม');
  const after = await day();
  assert.equal(Number(after.unresolved_count), 0, 'หลังคนจัดประเภท รอบต้องไม่ค้างเพราะรูปนี้');
  assert.equal(Number(after.processing_count), 0);
  assert.equal(Number(after.ai_failed_count), 0);
  assert.ok(!(await db.listAiQueueItems({ limit: 50, maxAttempts: 8 })).some((item) => Number(item.id) === 1), 'ต้องไม่กลับเข้าคิว AI');

  // ล้มเหลวแบบยังมีนัดลองใหม่ คนจัดประเภทแล้วก็จบเหมือนกัน (ไม่ต้องให้ AI ลองอีก)
  add({ id: 2, attempts: 2, error: 'External runner: timeout', kind: 'transient', nextRetry: soon });
  const slip = await db.updateItemMetadata({ id: 2, category: 'transfer', categoryEditedBy: 'โม', slipAmountText: '500', slipAmountValue: 500, editedBy: 'โม' });
  assert.equal(slip.ai_status, 'done');
  assert.equal(slip.ai_next_retry_at, null);

  // รูปที่ยังรออ่าน/กำลังอ่าน/พักไว้ ไม่แตะ: AI อ่านต่อและคงประเภทที่คนเลือก
  add({ id: 3, aiStatus: 'pending', attempts: 0, error: null, kind: null });
  add({ id: 4, aiStatus: 'processing', attempts: 1, error: null, kind: null });
  add({ id: 5, aiStatus: 'paused', attempts: 0, error: null, kind: null });
  for (const [id, status] of [[3, 'pending'], [4, 'processing'], [5, 'paused']]) {
    const edited = await db.updateItemMetadata({ id, category: 'other', categoryEditedBy: 'โม', editedBy: 'โม' });
    assert.equal(edited.ai_status, status, `รูปสถานะ ${status} ต้องไม่ถูกปิดงานอ่าน`);
  }

  // แก้ข้อมูลอื่น (ไม่ได้เปลี่ยนประเภท) ต้องไม่ปิดงานอ่าน
  add({ id: 6 });
  assert.equal((await db.updateItemMetadata({ id: 6, notes: 'ดูแล้ว', editedBy: 'โม' })).ai_status, 'failed');

  // ---- ตัวกวาด: ล้มเหลวครั้งสุดท้ายแบบชั่วคราวแต่ลองครบแล้ว ต้องไม่ค้างนัดลองใหม่ที่ไม่มีใครหยิบ ----
  add({ id: 10, source: 'Gsweep', attempts: 8, error: 'External runner: codex timeout หลัง 300 วินาที', kind: 'transient', nextRetry: old });
  add({ id: 11, source: 'Gsweep', attempts: 3, error: 'External runner: timeout', kind: 'transient', nextRetry: old });
  assert.ok(!(await db.listAiQueueItems({ limit: 50, maxAttempts: 8 })).some((item) => Number(item.id) === 10), 'รูปที่ลองครบแล้วคิวไม่หยิบ');
  const swept = await db.failExhaustedAiItems({ maxAttempts: 8, staleBeforeIso: new Date(Date.now() - 10 * 60 * 1000).toISOString() });
  assert.equal(swept.retry_closed, 1);
  assert.equal(row(10).ai_status, 'failed');
  assert.equal(row(10).ai_error_kind, 'permanent');
  assert.equal(row(10).ai_next_retry_at, null);
  assert.match(row(10).ai_error, /codex timeout/, 'ต้องเก็บข้อความ error จริงไว้');
  assert.equal(row(11).ai_error_kind, 'transient', 'รูปที่ยังลองไม่ครบต้องรอลองใหม่ตามเดิม');
  assert.ok(row(11).ai_next_retry_at);
  assert.equal((await db.failExhaustedAiItems({ maxAttempts: 8, staleBeforeIso: new Date(Date.now() - 10 * 60 * 1000).toISOString() })).retry_closed, 0, 'ทำซ้ำได้');

  // สั่งอ่านใหม่เฉพาะรูปยังใช้ได้ และเริ่มนับใหม่
  assert.equal((await db.requeueAiItems({ ids: [10] })).requeued, 1);
  assert.equal(row(10).ai_status, 'pending');
  assert.equal(row(10).ai_attempt_count, 0);

  // ---- หน้าจอ: แยก "อ่านไม่ได้" ออกจาก "รอลองใหม่" ----
  const pick = (pattern, name) => { const found = html.match(pattern); assert.ok(found, `ไม่พบ ${name} ใน index.html`); return found[0]; };
  const sandbox = { rowsByBucket: { ai_pending: [] } };
  sandbox.bucketRows = (key) => sandbox.rowsByBucket[key] || [];
  vm.createContext(sandbox);
  vm.runInContext(`const BHINT={ai_pending:'รูปยังไม่ได้รับผลวิเคราะห์'};
    ${pick(/const aiDead=.*;/, 'aiDead')}
    ${pick(/const aiDeadState=.*;/, 'aiDeadState')}
    ${pick(/const bucketLabel=.*;/, 'bucketLabel')}
    ${pick(/const bucketToneLive=.*;/, 'bucketToneLive')}
    ${pick(/const bucketHint=.*;/, 'bucketHint')}
    globalThis.t={aiDead,bucketLabel,bucketToneLive,bucketHint};`, sandbox);
  const { t } = sandbox;
  const bucket = { k: 'ai_pending', label: 'รอ AI อ่าน', tone: 'review' };
  const dead = { id: 1, ai_status: 'failed', ai_next_retry_at: null };
  const retrying = { id: 2, ai_status: 'failed', ai_next_retry_at: soon };
  const waiting = { id: 3, ai_status: 'pending' };
  assert.equal(t.aiDead(dead), true);
  assert.equal(t.aiDead(retrying), false, 'ยังมีนัดลองใหม่ = ยังรออยู่จริง');
  assert.equal(t.aiDead(waiting), false);
  assert.equal(t.aiDead({ ...dead, generated_document_type: 'receipt_substitute' }), false);
  assert.equal(t.aiDead(null), false);

  sandbox.rowsByBucket.ai_pending = [waiting, retrying];
  assert.equal(t.bucketLabel(bucket), 'รอ AI อ่าน');
  assert.equal(t.bucketToneLive(bucket), 'review');
  assert.equal(t.bucketHint('ai_pending'), 'รูปยังไม่ได้รับผลวิเคราะห์');
  sandbox.rowsByBucket.ai_pending = [dead];
  assert.equal(t.bucketLabel(bucket), 'AI อ่านไม่ได้', 'ถังที่มีแต่รูปอ่านไม่ได้ต้องไม่ขึ้นว่ารอ');
  assert.equal(t.bucketToneLive(bucket), 'risk');
  assert.match(t.bucketHint('ai_pending'), /เลือกประเภทเอง/);
  sandbox.rowsByBucket.ai_pending = [dead, waiting];
  assert.equal(t.bucketLabel(bucket), 'รอ AI อ่าน');
  assert.equal(t.bucketToneLive(bucket), 'risk');
  assert.match(t.bucketHint('ai_pending'), /บางรูป AI อ่านไม่ได้/);
  assert.equal(t.bucketLabel({ k: 'bill', label: 'บิลไม่เข้าคู่', tone: 'bill' }), 'บิลไม่เข้าคู่');

  // แผงรายละเอียด: รูปอ่านไม่ได้มีปุ่มจัดการ และข้อความ "กำลังรอลองใหม่" เหลือเฉพาะรูปที่ยังมีนัดลองใหม่
  assert.match(html, /task=aiDead\(x\)\?`<div class="primarytask"><label>AI อ่านรูปนี้ไม่ได้ · เลือกประเภทเอง<\/label>/);
  assert.match(html, /id="selected-ai-other" type="button">จัดเป็นอื่น ๆ<\/button><button class="btn" id="selected-ai-retry" type="button">ให้ AI อ่านใหม่<\/button>/);
  assert.match(html, /\$\('selected-ai-other'\);if\(aiOtherButton\)aiOtherButton\.onclick=\(\)=>classifyUnreadable\(x\)/);
  assert.match(html, /\$\('selected-ai-retry'\);if\(aiRetryButton\)aiRetryButton\.onclick=\(\)=>retryUnreadable\(x\)/);
  assert.match(html, /async function classifyUnreadable\(row\)\{try\{await api\(`\/api\/admin\/items\/\$\{row\.id\}\/category`,\{method:'PUT',body:JSON\.stringify\(\{category:'other',reason:'[^']+',record_learning:false\}\)\}\)/);
  assert.match(html, /async function retryUnreadable\(row\)\{try\{const response=await api\('\/api\/admin\/ai\/requeue',\{method:'POST',body:JSON\.stringify\(\{ids:\[Number\(row\.id\)\]\}\)\}\)/, 'อ่านใหม่ต้องส่งเฉพาะรูปนี้ ไม่ใช่ทุกรูปที่ล้มเหลว');
  assert.match(html, /return\{bucket:'ai_pending',label:aiDead\(row\)\?'AI อ่านไม่ได้':'รอ AI อ่าน',itemId:Number\(row\.id\)\}/, 'ป้ายในแชทต้องแยกรูปที่อ่านไม่ได้');
  assert.match(html, /\$\{esc\(bucketLabel\(b\)\)\}<b>/);
  assert.match(html, /\$\('bhint'\)\.textContent=bucketHint\(S\.bucket\)/);

  // มุมมองโต๊ะใช้ปุ่มชุดเดียวกัน
  new vm.Script(desk);
  assert.match(desk, /const dead = typeof aiDead === 'function' && aiDead\(x\);/);
  assert.match(desk, /api\.proxyButton\('selected-ai-other', 'จัดเป็นอื่น ๆ'/);
  assert.match(desk, /api\.proxyButton\('selected-ai-retry', 'ให้ AI อ่านใหม่'/);

  console.log('ai-unreadable-test: ผ่าน');
} finally {
  sql.close();
  fs.rmSync(scratch, { recursive: true, force: true });
}
