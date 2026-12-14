// เทสต์แจ้งบิลซ้ำในกลุ่ม (src/duplicate-alert.js)
// ส่วนที่ 1: กติกาตัดสินและหน้าตาข้อความ (ไม่มีเซิร์ฟเวอร์)
// ส่วนที่ 2: เปิดเซิร์ฟเวอร์จริงแบบจำลอง LINE แล้วส่ง webhook รูปซ้ำเข้ากลุ่ม ดูว่าบอทตอบหรือเงียบถูกกรณี
//   เปิด LINE_BILL_CAPTURE_SILENT_MODE=1 ไว้ด้วย เพื่อยืนยันว่าข้อยกเว้นมีแค่การแจ้งบิลซ้ำ
import crypto from 'crypto';
import { spawn } from 'child_process';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import sharp from 'sharp';
import { fileURLToPath } from 'url';
import {
  buildDuplicateAlertMessage,
  parseDuplicateAlertGroups,
  paymentStatusText,
  planDuplicateAlert
} from '../src/duplicate-alert.js';

let passed = 0;
const assert = (condition, message) => {
  if (!condition) throw new Error(message);
  passed += 1;
};

// ---------- ส่วนที่ 1 ----------
const GROUP = 'C0123456789abcdef0123456789abcdef';
const JUM = 'U0123456789abcdef0123456789abcdef';
const now = Date.UTC(2026, 11, 13, 12, 31, 30); // 13 ธ.ค. 19:31:30 เวลาไทย
const groups = parseDuplicateAlertGroups(JSON.stringify({ [GROUP]: { mention_user_ids: [JUM, 'not-a-user'] } }));
assert(groups[GROUP].mentionUserIds.length === 1 && groups[GROUP].mentionUserIds[0] === JUM, 'ค่าตั้งต้องเก็บเฉพาะ userId ที่ถูกรูปแบบ');
assert(groups[GROUP].minGapMinutes === 30, 'ค่าเริ่มต้นต้องห่าง 30 นาที');
assert(Object.keys(parseDuplicateAlertGroups('')).length === 0, 'ไม่ตั้งค่า = ปิด');
assert(Object.keys(parseDuplicateAlertGroups('{bad json')).length === 0, 'ค่าผิดรูปแบบ = ปิด');
assert(parseDuplicateAlertGroups(JSON.stringify([GROUP]))[GROUP].mentionUserIds.length === 0, 'รูปแบบรายการกลุ่มต้องใช้ได้');

const source = { sourceType: 'group', sourceId: GROUP };
const event = { replyToken: 'rt', timestamp: now - 5000, message: { id: 'm1', quoteToken: 'qt' } };
const original = {
  id: 8642, source_id: GROUP, category: 'bill', match_status: 'confirmed', supplier_name: 'ร้าน {ทดสอบ}',
  bill_total_value: 11635, event_timestamp_ms: Date.UTC(2026, 11, 11, 3, 50), sender_display_name: 'J.', cash_payment_count: 0
};
const plan = planDuplicateAlert({ event, source, original, groups, nowMs: now });
assert(plan.send, `เคสจริง 13 ธ.ค. ต้องตอบ ได้ ${plan.reason}`);
assert(plan.lines.join('\n').includes('11 ธ.ค. 10:50 โดย J.'), `ต้องบอกเวลาเดิมเป็นเวลาไทย ได้ ${plan.lines.join(' | ')}`);
assert(plan.lines.join('\n').includes('ยอด 11,635.00 บาท'), 'ต้องบอกยอด');
assert(plan.lines.join('\n').includes('มีสลิปจ่ายแล้ว'), 'ต้องบอกว่าจ่ายแล้ว');
const skipReason = (overrides = {}, eventOverrides = {}, sourceOverrides = {}) => planDuplicateAlert({
  event: { ...event, ...eventOverrides }, source: { ...source, ...sourceOverrides },
  original: overrides === null ? null : { ...original, ...overrides }, groups, nowMs: now
}).reason;
assert(skipReason({}, {}, { sourceId: 'Cother' }) === 'group_not_enabled', 'กลุ่มที่ไม่ได้เปิดต้องเงียบ');
assert(skipReason({}, {}, { sourceType: 'user' }) === 'not_group', 'แชทส่วนตัวต้องเงียบ');
assert(skipReason({}, { replyToken: '' }) === 'no_reply_token', 'ไม่มี reply token ต้องเงียบ');
assert(skipReason({}, { timestamp: now - 60000 }) === 'reply_window_passed', 'เลย 1 นาทีต้องเงียบ');
assert(skipReason({ category: 'transfer' }) === 'original_not_bill', 'รูปเดิมเป็นสลิปต้องเงียบ');
assert(skipReason({ category: 'other' }) === 'original_not_bill', 'รูปเดิมเป็นรูปอื่นต้องเงียบ');
assert(skipReason({ category: 'pending' }) === 'original_not_bill', 'รูปเดิมยังไม่ได้อ่านต้องเงียบ');
assert(skipReason({ event_timestamp_ms: now - 5000 - 29 * 60000 }) === 'resent_too_soon', 'ส่งซ้ำภายใน 30 นาทีต้องเงียบ');
assert(skipReason({ source_id: 'Cother' }) === 'original_other_group', 'รูปเดิมคนละกลุ่มต้องเงียบ');
assert(skipReason(null) === 'original_missing', 'หารูปเดิมไม่เจอต้องเงียบ');
assert(planDuplicateAlert({ event, source, original: { ...original, category: 'payment_voucher' }, groups, nowMs: now }).send, 'ใบสำคัญจ่ายนับเป็นบิล');

assert(paymentStatusText({ match_status: 'unmatched', cash_payment_count: 1 }) === 'จ่ายเงินสดแล้ว', 'จ่ายเงินสด');
assert(paymentStatusText({ match_status: 'pending' }) === 'มีสลิปรอตรวจ', 'สลิปรอตรวจ');
assert(paymentStatusText({ match_status: 'unmatched' }) === 'ยังไม่พบสลิป', 'ยังไม่จ่าย');
const oldYear = planDuplicateAlert({ event, source, original: { ...original, event_timestamp_ms: Date.UTC(2025, 5, 1, 3, 0) }, groups, nowMs: now });
assert(oldYear.lines[1].includes('2568'), `ปีเก่าต้องบอกปี ได้ ${oldYear.lines[1]}`);

const withMention = buildDuplicateAlertMessage({ lines: plan.lines, mentionUserIds: [JUM], quoteToken: 'qt' });
assert(withMention.type === 'textV2' && withMention.quoteToken === 'qt', 'มีคนให้แท็กต้องใช้ textV2 และอ้างรูป');
assert(withMention.text.endsWith('{m0} เช็คก่อนโอนนะคะ'), 'ต้องแท็กคนโอนท้ายข้อความ');
assert(withMention.substitution.m0.mentionee.userId === JUM, 'ต้องแท็กคนที่ตั้งไว้');
assert(withMention.text.includes('ร้าน {{ทดสอบ}}'), 'ปีกกาในชื่อร้านต้อง escape สำหรับ textV2');
const plain = buildDuplicateAlertMessage({ lines: plan.lines, mentionUserIds: [], quoteToken: '' });
assert(plain.type === 'text' && !('quoteToken' in plain) && plain.text.includes('ร้าน {ทดสอบ}'), 'ไม่มีคนให้แท็กใช้ข้อความธรรมดา');

// ---------- ส่วนที่ 2 ----------
const rootDir = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lbc-dup-alert-data-'));
const contentDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lbc-dup-alert-content-'));
const port = 19117;
const secret = 'dup-alert-test-secret';
const pin = 'dup-alert-pin-1234';
const baseUrl = `http://127.0.0.1:${port}`;
const ALERT_GROUP = 'Calert0000000000000000000000000000';
const OTHER_GROUP = 'Cother0000000000000000000000000000';

const tinyPng = await sharp({ create: { width: 2, height: 2, channels: 3, background: { r: 255, g: 255, b: 255 } } }).png().toBuffer();
const image = (n) => Buffer.concat([tinyPng, Buffer.from([n])]);
const files = {
  'dupalert-bill-old': image(1), 'dupalert-bill-old-resend': image(1), 'dupalert-bill-old-late': image(1),
  'dupalert-bill-recent': image(2), 'dupalert-bill-recent-resend': image(2),
  'dupalert-slip-old': image(3), 'dupalert-slip-old-resend': image(3),
  'dupalert-bill-other': image(4), 'dupalert-bill-other-resend': image(4)
};
for (const [id, bytes] of Object.entries(files)) await fs.writeFile(path.join(contentDir, `${id}.png`), bytes);

const server = spawn(process.execPath, ['src/server.js'], {
  cwd: rootDir,
  env: {
    ...process.env,
    PORT: String(port),
    HOST: '127.0.0.1',
    CAPTURE_DATA_DIR: dataDir,
    LINE_BILL_CAPTURE_CHANNEL_SECRET: secret,
    LINE_BILL_CAPTURE_CHANNEL_ACCESS_TOKEN: 'dummy-token',
    LINE_CONTENT_MOCK_DIR: contentDir,
    ADMIN_PIN: pin,
    ADMIN_AUTH_MODE: '',
    AI_PROVIDER: 'mock',
    DECISION_REASON_REQUIRED: '0',
    AI_WORKER_ENABLED: 'true',
    AI_WORKER_START_DELAY_MS: '600000',
    AI_WORKER_INTERVAL_MS: '600000',
    LINE_BILL_CAPTURE_SILENT_MODE: '1',
    LINE_BILL_CAPTURE_PUSH_MOCK: '1',
    LINE_BILL_CAPTURE_DUPLICATE_ALERT_GROUPS: JSON.stringify({ [ALERT_GROUP]: { mention_user_ids: [JUM] } })
  },
  stdio: ['ignore', 'pipe', 'pipe']
});
let stdout = '';
let stderr = '';
server.stdout.on('data', (chunk) => { stdout += chunk.toString(); });
server.stderr.on('data', (chunk) => { stderr += chunk.toString(); });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const sign = (body) => crypto.createHmac('sha256', secret).update(body).digest('base64');
let cookie = '';
const api = async (pathname, options = {}) => {
  const response = await fetch(`${baseUrl}${pathname}`, { ...options, headers: { ...(options.headers || {}), cookie } });
  const text = await response.text();
  let json = null;
  try { json = JSON.parse(text); } catch { json = null; }
  return { response, json, text };
};
const sendImage = async ({ id, group = ALERT_GROUP, timestamp, user = 'Usender' }) => {
  const body = JSON.stringify({
    destination: 'Ubot',
    events: [{
      type: 'message', mode: 'active', timestamp,
      source: { type: 'group', groupId: group, userId: user },
      webhookEventId: `evt-${id}`, deliveryContext: { isRedelivery: false },
      replyToken: `rt-${id}`,
      message: { id, type: 'image', quoteToken: `qt-${id}`, contentProvider: { type: 'line' } }
    }]
  });
  const result = await fetch(`${baseUrl}/api/line-bill-capture/webhook`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Line-Signature': sign(body) }, body
  });
  assert(result.status === 200, `webhook ${id} ต้องรับได้`);
};
const waitFor = async (pattern, label) => {
  for (let i = 0; i < 80; i += 1) {
    const match = stdout.match(pattern);
    if (match) return match;
    await sleep(100);
  }
  throw new Error(`ไม่เจอ ${label}\nstdout:\n${stdout.slice(-3000)}\nstderr:\n${stderr.slice(-2000)}`);
};
const mockReply = (id) => {
  const line = stdout.split('\n').find((row) => row.includes('duplicate alert mock reply:') && row.includes(`"rt-${id}"`));
  return line ? JSON.parse(line.slice(line.indexOf('{'))) : null;
};

try {
  for (let i = 0; i < 60; i += 1) {
    try { if ((await fetch(`${baseUrl}/health`)).ok) break; } catch { /* starting */ }
    await sleep(250);
  }
  const login = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin })
  });
  assert(login.ok, 'ล็อกอินเทสต์ต้องผ่าน');
  cookie = String(login.headers.get('set-cookie') || '').split(';')[0];

  const t = Date.now();
  // รูปต้นฉบับ: บิลเก่า 2 ชม., บิลเพิ่งส่ง 5 นาที, สลิปเก่า 2 ชม., บิลเก่าในกลุ่มที่ไม่ได้เปิด
  await sendImage({ id: 'dupalert-bill-old', timestamp: t - 2 * 3600 * 1000, user: 'Uoriginal' });
  await sendImage({ id: 'dupalert-bill-recent', timestamp: t - 5 * 60 * 1000 });
  await sendImage({ id: 'dupalert-slip-old', timestamp: t - 2 * 3600 * 1000 });
  await sendImage({ id: 'dupalert-bill-other', group: OTHER_GROUP, timestamp: t - 2 * 3600 * 1000 });
  for (let i = 0; i < 40; i += 1) {
    const items = await api('/api/admin/items?limit=50');
    if ((items.json?.data || []).filter((row) => row.status === 'downloaded').length >= 4) break;
    await sleep(100);
  }
  const run = await api('/api/admin/ai/run', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ limit: 10 })
  });
  assert(run.response.ok, `AI จำลองต้องอ่านรูปต้นฉบับได้ ${run.text.slice(0, 200)}`);
  const before = (await api('/api/admin/items?limit=50')).json.data;
  const byMessage = Object.fromEntries(before.map((row) => [row.line_message_id, row]));
  assert(byMessage['dupalert-bill-old']?.category === 'bill', 'รูปต้นฉบับต้องเป็นบิล');
  assert(byMessage['dupalert-slip-old']?.category === 'transfer', 'รูปสลิปต้นฉบับต้องเป็นสลิป');
  assert(!stdout.includes('duplicate alert'), 'รูปที่ไม่ซ้ำต้องไม่มีการแจ้ง');

  // 1) บิลเก่าส่งซ้ำ → ตอบกลับในกลุ่ม แม้โหมดเงียบเปิดอยู่
  await sendImage({ id: 'dupalert-bill-old-resend', timestamp: Date.now() });
  await waitFor(/duplicate alert replied \(mock\): item \d+ message dupalert-bill-old-resend/, 'การตอบบิลซ้ำ');
  const reply = mockReply('dupalert-bill-old-resend');
  assert(reply?.messages?.length === 1, 'ต้องตอบ 1 ข้อความ');
  const message = reply.messages[0];
  assert(message.type === 'textV2' && message.quoteToken === 'qt-dupalert-bill-old-resend', 'ต้องอ้างรูปที่ซ้ำ');
  assert(message.text.startsWith('⚠️ รูปบิลนี้เคยส่งในกลุ่มแล้ว'), `หัวข้อความไม่ถูก: ${message.text}`);
  // AI จำลองจับคู่บิลต้นฉบับ 1,720 กับสลิปจำลอง 1,720 ไว้เป็นคู่รอตรวจ
  assert(message.text.includes('ยอด 1,720.00 บาท') && message.text.includes('ในระบบ: มีสลิปรอตรวจ'), `ต้องบอกยอดและสถานะการจ่าย: ${message.text}`);
  assert(message.substitution?.m0?.mentionee?.userId === JUM, 'ต้องแท็กคนโอน');

  // 2) ส่งซ้ำภายใน 30 นาที → เงียบ
  await sendImage({ id: 'dupalert-bill-recent-resend', timestamp: Date.now() });
  await waitFor(/duplicate alert skipped \(resent_too_soon\): item \d+ message dupalert-bill-recent-resend/, 'การเงียบเมื่อกดส่งซ้ำทันที');
  // 3) รูปเดิมเป็นสลิป → เงียบ
  await sendImage({ id: 'dupalert-slip-old-resend', timestamp: Date.now() });
  await waitFor(/duplicate alert skipped \(original_not_bill\): item \d+ message dupalert-slip-old-resend/, 'การเงียบเมื่อรูปเดิมเป็นสลิป');
  // 4) LINE ส่ง event ช้าเกิน 1 นาที → เงียบ
  await sendImage({ id: 'dupalert-bill-old-late', timestamp: Date.now() - 2 * 60 * 1000 });
  await waitFor(/duplicate alert skipped \(reply_window_passed\): item \d+ message dupalert-bill-old-late/, 'การเงียบเมื่อเลยเวลา');
  // 5) กลุ่มที่ไม่ได้เปิด → ไม่มี log แจ้งเลย แต่ยังจับซ้ำในหน้าเว็บเหมือนเดิม
  await sendImage({ id: 'dupalert-bill-other-resend', group: OTHER_GROUP, timestamp: Date.now() });
  await waitFor(/duplicate image marked: dupalert-bill-other-resend/, 'การจับรูปซ้ำในกลุ่มที่ไม่ได้เปิด');
  await sleep(300);
  assert(!stdout.includes('message dupalert-bill-other-resend'), 'กลุ่มที่ไม่ได้เปิดต้องไม่แจ้งเลย');

  const after = Object.fromEntries((await api('/api/admin/items?limit=50')).json.data.map((row) => [row.line_message_id, row]));
  for (const id of ['dupalert-bill-old-resend', 'dupalert-bill-recent-resend', 'dupalert-slip-old-resend', 'dupalert-bill-old-late', 'dupalert-bill-other-resend']) {
    assert(after[id]?.status === 'duplicate', `${id} ต้องยังถูกบันทึกว่าซ้ำเหมือนเดิม`);
  }
  assert(after['dupalert-bill-old-resend'].duplicate_of_item_id === byMessage['dupalert-bill-old'].id, 'ต้องชี้ไปที่บิลต้นฉบับ');
  const replies = stdout.split('\n').filter((row) => row.includes('duplicate alert replied'));
  assert(replies.length === 1, `ทั้งเทสต์ต้องตอบแค่ 1 ครั้ง ได้ ${replies.length}`);
  assert(!/LINE push|validation reply/.test(stdout + stderr), 'ต้องไม่มี push ออกไป');
  console.log(`duplicate-alert-test: ผ่าน ${passed} ข้อ`);
} finally {
  server.kill('SIGTERM');
  await sleep(200);
  await fs.rm(dataDir, { recursive: true, force: true });
  await fs.rm(contentDir, { recursive: true, force: true });
}
