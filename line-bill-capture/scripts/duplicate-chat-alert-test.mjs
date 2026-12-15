// เทสต์แจ้งบิลซ้ำชั้น 2 (บิลซ้ำที่ AI เจอ → คิวให้เครื่องร้านพิมพ์เข้ากลุ่มผ่านหน้าแชท)
// ส่วนที่ 1: กติกาตัดสิน ข้อความ และการตรวจ token (ไม่มีเซิร์ฟเวอร์)
// ส่วนที่ 2: เปิดเซิร์ฟเวอร์จริงแบบจำลอง LINE + AI จำลอง ส่งบิลเดิมคนละไฟล์ แล้วดูคิวกับ API ของเครื่องร้าน
import crypto from 'crypto';
import { spawn } from 'child_process';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import sharp from 'sharp';
import { fileURLToPath } from 'url';
import {
  CHAT_ALERT_MAX_AGE_MS,
  parseDuplicateAlertGroups,
  planChatAlert,
  postIntentOf,
  queueDuplicateChatAlert,
  queuePossibleDuplicateChatAlert,
  verifyChatRelayToken
} from '../src/duplicate-alert.js';
import { markEventAsRead, markEventsAsRead, resetMarkAsReadWarningsForTest } from '../src/read-receipt.js';

let passed = 0;
const assert = (condition, message) => {
  if (!condition) throw new Error(message);
  passed += 1;
};

// ---------- ส่วนที่ 1 ----------
const GROUP = 'C0123456789abcdef0123456789abcdef';
const JUM = 'U0123456789abcdef0123456789abcdef';
const TOKEN = 'chat-relay-test-token-0123456789abcdef';
const now = Date.UTC(2026, 11, 14, 6, 30, 0); // 14 ธ.ค. 13:30 เวลาไทย
const groups = parseDuplicateAlertGroups(JSON.stringify({ [GROUP]: { mention_user_ids: [JUM] } }));
const original = {
  id: 8642, source_type: 'group', source_id: GROUP, category: 'bill', match_status: 'confirmed',
  supplier_name: 'บริษัท ซานต้าคิง จำกัด', doc_ref: 'IV6912-0042', bill_total_value: 11635,
  event_timestamp_ms: Date.UTC(2026, 11, 11, 3, 50), sender_display_name: 'J.', cash_payment_count: 0
};
const item = {
  id: 8814, source_type: 'group', source_id: GROUP, category: 'bill', status: 'duplicate', doc_ref: 'IV6912-0042',
  bill_total_value: 11635, event_timestamp_ms: Date.UTC(2026, 11, 14, 6, 15, 12), sender_display_name: 'Namo'
};
const plan = planChatAlert({ item, original, groups, nowMs: now });
assert(plan.send, `บิลซ้ำที่ AI เจอต้องแจ้ง ได้ ${plan.reason}`);
const text = plan.lines.join('\n');
assert(plan.lines[0] === '⚠️ บิลนี้น่าจะซ้ำกับบิลที่เคยส่งแล้ว', 'หัวข้อความต้องบอกว่าน่าจะซ้ำ');
assert(text.includes('รูปใหม่: ส่งเมื่อ 14 ธ.ค. 13:15 โดย Namo'), `ต้องบอกว่ารูปไหนคือรูปใหม่ ได้ ${text}`);
assert(text.includes('บิลเดิม: ส่งเมื่อ 11 ธ.ค. 10:50 โดย J.'), `ต้องบอกบิลเดิม ได้ ${text}`);
assert(text.includes('บริษัท ซานต้าคิง จำกัด เลขที่ IV6912-0042 ยอด 11,635.00 บาท'), `ต้องบอกร้าน เลขที่ และยอด ได้ ${text}`);
assert(text.includes('ในระบบ: มีสลิปจ่ายแล้ว'), 'ต้องบอกสถานะการจ่าย');
assert(plan.mentionUserIds[0] === JUM, 'ต้องแท็กคนโอน');
const reason = (itemOver = {}, origOver = {}) => planChatAlert({
  item: { ...item, ...itemOver }, original: origOver === null ? null : { ...original, ...origOver }, groups, nowMs: now
}).reason;
assert(reason({ source_id: 'Cother' }) === 'group_not_enabled', 'กลุ่มที่ไม่ได้เปิดต้องเงียบ');
assert(reason({ source_type: 'user' }) === 'not_group', 'แชทส่วนตัวต้องเงียบ');
assert(reason({ category: 'transfer' }) === 'item_not_bill', 'สลิปซ้ำไม่แจ้ง');
assert(reason({ event_timestamp_ms: now - CHAT_ALERT_MAX_AGE_MS - 1000 }) === 'too_old', 'บิลที่ส่งมานานเกิน 3 ชม. ไม่แจ้ง (อ่านย้อนหลัง)');
assert(reason({}, null) === 'original_missing', 'หาบิลเดิมไม่เจอต้องเงียบ');
assert(reason({}, { source_id: 'Cother' }) === 'original_other_group', 'บิลเดิมคนละกลุ่มต้องเงียบ');
assert(reason({}, { category: 'other' }) === 'original_not_bill', 'รูปเดิมไม่ใช่บิลต้องเงียบ');
assert(reason({}, { event_timestamp_ms: item.event_timestamp_ms - 20 * 60000 }) === 'resent_too_soon', 'ถ่ายใหม่ภายใน 30 นาทีไม่แจ้ง');
assert(reason({}, { event_timestamp_ms: item.event_timestamp_ms + 60000 }) === 'resent_too_soon', 'บิลเดิมใหม่กว่ารูปนี้ต้องเงียบ');
const noRef = planChatAlert({ item: { ...item, doc_ref: null }, original: { ...original, doc_ref: null, supplier_name: null, vendor_name: 'ร้านเจ๊' }, groups, nowMs: now });
assert(noRef.send && noRef.lines.join('\n').includes('ร้านเจ๊ ยอด 11,635.00 บาท'), 'ไม่มีเลขที่ก็ยังบอกร้านและยอด');

const possible = planChatAlert({ item: { ...item, doc_ref: null }, original: { ...original, doc_ref: null }, groups, nowMs: now, kind: 'no_ref' });
assert(possible.send && possible.reason === 'possible_duplicate_no_ref', 'บิลไม่มีเลขที่ต้องแจ้งแบบอาจซ้ำ');
assert(possible.lines[0] === '⚠️ บิลนี้อาจซ้ำกับบิลที่เคยส่งแล้ว', 'หัวข้อต้องบอกว่าอาจซ้ำ ไม่ใช่น่าจะซ้ำ');
assert(possible.lines.includes('บิลไม่มีเลขที่ให้เทียบ แต่ร้านเดียวกันและยอดเท่ากัน'), 'ต้องบอกว่าทำไมถึงว่าอาจซ้ำ');
assert(planChatAlert({ item, original: { ...original, event_timestamp_ms: item.event_timestamp_ms - 10 * 60000 }, groups, nowMs: now, kind: 'no_ref' }).reason === 'resent_too_soon', 'อาจซ้ำก็ต้องเว้น 30 นาทีเหมือนกัน');

// อ่านแชทก่อนเตือน (เจ้าของสั่ง 15 ธ.ค. 2569): ส่งบิลเดิมซ้ำเพื่อคุย/ขอแก้ ไม่ต้องเตือนในกลุ่ม
const intentJson = (value) => JSON.stringify({ category: 'bill', post_intent: value });
assert(reason({ ai_result_json: intentJson('discussion') }) === 'discussion_repost', 'ส่งบิลเดิมซ้ำเพื่อคุยเรื่องบิลต้องไม่เตือน');
assert(planChatAlert({ item: { ...item, doc_ref: null, ai_result_json: intentJson('discussion') }, original: { ...original, doc_ref: null }, groups, nowMs: now, kind: 'no_ref' }).reason === 'discussion_repost', 'อาจซ้ำแต่ส่งมาคุยก็ต้องไม่เตือน');
assert(planChatAlert({ item: { ...item, ai_result_json: intentJson('submit') }, original, groups, nowMs: now }).send, 'ส่งเบิก/ทวงโอนต้องเตือนเหมือนเดิม');
assert(planChatAlert({ item: { ...item, ai_result_json: intentJson('unknown') }, original, groups, nowMs: now }).send, 'ไม่แน่ใจต้องเตือนไว้ก่อน');
assert(planChatAlert({ item: { ...item, ai_result_json: '{bad json' }, original, groups, nowMs: now }).send, 'อ่านผล AI ไม่ได้ต้องเตือนไว้ก่อน');
assert(planChatAlert({ item, original: { ...original, ai_result_json: intentJson('discussion') }, groups, nowMs: now }).send, 'ดูเฉพาะรูปใหม่ ไม่ดูว่าบิลเดิมส่งมาเพื่ออะไร');
assert(postIntentOf({}) === 'unknown' && postIntentOf({ post_intent: 'discussion' }) === 'discussion', 'อ่าน post_intent ได้ทั้งจากช่องตรงและ JSON');

delete process.env.LINE_BILL_CAPTURE_CHAT_RELAY_TOKEN;
assert(verifyChatRelayToken(TOKEN) === 'disabled', 'ไม่ตั้ง token = ปิด');
process.env.LINE_BILL_CAPTURE_CHAT_RELAY_TOKEN = 'short';
assert(verifyChatRelayToken('short') === 'disabled', 'token สั้นเกิน = ปิด');
process.env.LINE_BILL_CAPTURE_CHAT_RELAY_TOKEN = TOKEN;
assert(verifyChatRelayToken(TOKEN) === 'ok', 'token ถูกต้องผ่าน');
assert(verifyChatRelayToken(`${TOKEN}x`) === 'invalid' && verifyChatRelayToken('') === 'invalid', 'token ผิดไม่ผ่าน');

process.env.LINE_BILL_CAPTURE_DUPLICATE_ALERT_GROUPS = JSON.stringify({ [GROUP]: { mention_user_ids: [JUM] } });
const rows = { 8814: item, 8642: original };
const queued = [];
const fakeEnqueue = async (input) => { queued.push(input); return { queued: true }; };
const q1 = await queueDuplicateChatAlert({ itemId: 8814, duplicateOfItemId: 8642, loadItem: async (id) => rows[id], enqueue: fakeEnqueue, nowMs: now });
assert(q1.queued && queued.length === 1 && queued[0].sourceId === GROUP && queued[0].mentionUserIds[0] === JUM, 'ต้องใส่คิว 1 รายการ');
const q2 = await queueDuplicateChatAlert({ itemId: 8814, duplicateOfItemId: 8642, loadItem: async () => { throw new Error('db down'); }, enqueue: fakeEnqueue, nowMs: now });
assert(!q2.queued && q2.reason === 'error', 'ฐานข้อมูลพังต้องไม่โยน error ออกไป');
delete process.env.LINE_BILL_CAPTURE_CHAT_RELAY_TOKEN;
const q3 = await queueDuplicateChatAlert({ itemId: 8814, duplicateOfItemId: 8642, loadItem: async (id) => rows[id], enqueue: fakeEnqueue, nowMs: now });
assert(!q3.queued && q3.reason === 'relay_not_enabled' && queued.length === 1, 'ไม่ตั้ง token = ไม่ใส่คิว');
process.env.LINE_BILL_CAPTURE_CHAT_RELAY_TOKEN = TOKEN;
const possibleQueued = [];
const possibleEnqueue = async (input) => { possibleQueued.push(input); return { queued: true }; };
const noRefRows = { 8816: { ...item, id: 8816, status: 'downloaded', doc_ref: null }, 8798: { ...original, id: 8798, doc_ref: null } };
const pq = (over = {}) => queuePossibleDuplicateChatAlert({
  itemId: 8816, findPossible: async () => ({ item_id: 8798 }), loadItem: async (id) => noRefRows[id], enqueue: possibleEnqueue, nowMs: now, ...over
});
const p1 = await pq();
assert(p1.queued && possibleQueued.length === 1 && possibleQueued[0].originalItemId === 8798, 'เจอบิลเดิมไม่มีเลขที่ต้องใส่คิว');
assert(possibleQueued[0].lines[0] === '⚠️ บิลนี้อาจซ้ำกับบิลที่เคยส่งแล้ว', 'คิวต้องเป็นข้อความอาจซ้ำ');
assert((await pq({ findPossible: async () => null })).reason === 'no_candidate', 'ไม่เจอบิลเดิมต้องเงียบ');
let searched = false;
const p3 = await pq({ loadItem: async (id) => ({ ...noRefRows[id], source_id: 'Cother' }), findPossible: async () => { searched = true; return { item_id: 8798 }; } });
assert(p3.reason === 'group_not_enabled' && !searched, 'กลุ่มที่ไม่ได้เปิดต้องไม่ค้นฐานข้อมูล');
assert((await pq({ loadItem: async (id) => ({ ...noRefRows[id], category: 'transfer' }) })).reason === 'item_not_bill', 'สลิปไม่แจ้ง');
assert((await pq({ findPossible: async () => { throw new Error('db down'); } })).reason === 'error', 'ค้นพังต้องไม่โยน error');
assert(possibleQueued.length === 1, 'กรณีที่ไม่แจ้งต้องไม่ใส่คิว');
delete process.env.LINE_BILL_CAPTURE_CHAT_RELAY_TOKEN;
assert((await pq()).reason === 'relay_not_enabled' && possibleQueued.length === 1, 'ไม่ตั้ง token = ไม่ใส่คิว');
delete process.env.LINE_BILL_CAPTURE_DUPLICATE_ALERT_GROUPS;

// ขึ้น "อ่านแล้ว" (read-receipt.js)
const readCalls = [];
const okFetch = async (url, init) => { readCalls.push({ url, init }); return { ok: true, status: 200, text: async () => '{}' }; };
const readEvent = { type: 'message', message: { id: 'm1', type: 'image', markAsReadToken: 'mrt-1' } };
delete process.env.LINE_BILL_CAPTURE_PUSH_MOCK;
const r1 = await markEventAsRead(readEvent, { fetchImpl: okFetch, accessToken: 'tok' });
assert(r1.ok && readCalls.length === 1 && readCalls[0].url === 'https://api.line.me/v2/bot/chat/markAsRead', 'ต้องเรียก API markAsRead');
assert(readCalls[0].init.headers.Authorization === 'Bearer tok' && JSON.parse(readCalls[0].init.body).markAsReadToken === 'mrt-1', 'ต้องส่ง token ของข้อความนั้น');
assert((await markEventAsRead({ type: 'unsend' }, { fetchImpl: okFetch, accessToken: 'tok' })).reason === 'not_message', 'ไม่ใช่ข้อความไม่ต้องสั่งอ่าน');
assert((await markEventAsRead({ type: 'message', message: { id: 'm2' } }, { fetchImpl: okFetch, accessToken: 'tok' })).reason === 'no_token', 'ไม่มี token ข้ามไป');
process.env.LINE_BILL_CAPTURE_MARK_AS_READ = '0';
assert((await markEventAsRead(readEvent, { fetchImpl: okFetch, accessToken: 'tok' })).reason === 'disabled', 'ปิดด้วยค่าตั้งได้');
delete process.env.LINE_BILL_CAPTURE_MARK_AS_READ;
resetMarkAsReadWarningsForTest();
const r5 = await markEventAsRead(readEvent, { fetchImpl: async () => ({ ok: false, status: 403, text: async () => 'forbidden' }), accessToken: 'tok' });
assert(!r5.ok && r5.reason === 'http_403', 'LINE ไม่รับต้องคืนผล ไม่โยน error');
const r6 = await markEventAsRead(readEvent, { fetchImpl: async () => { throw new Error('network'); }, accessToken: 'tok' });
assert(!r6.ok && r6.reason === 'error', 'เน็ตพังต้องไม่โยน error');
const rs = await markEventsAsRead([readEvent, { type: 'follow' }, { ...readEvent, message: { ...readEvent.message, markAsReadToken: 'mrt-2' } }], { fetchImpl: okFetch, accessToken: 'tok' });
assert(rs.length === 3 && rs.filter((r) => r.ok).length === 2 && readCalls.length === 3, 'หลายข้อความต้องสั่งอ่านทีละข้อความ');

// ---------- ส่วนที่ 2 ----------
const rootDir = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lbc-dup-chat-data-'));
const contentDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lbc-dup-chat-content-'));
const port = 19118;
const secret = 'dup-chat-test-secret';
const pin = 'dup-chat-pin-1234';
const baseUrl = `http://127.0.0.1:${port}`;
const ALERT_GROUP = 'Calert0000000000000000000000000000';
const OTHER_GROUP = 'Cother0000000000000000000000000000';

const tinyPng = await sharp({ create: { width: 2, height: 2, channels: 3, background: { r: 255, g: 255, b: 255 } } }).png().toBuffer();
// ทุกรูปคนละไฟล์ (เหมือนส่งจากอัลบั้มใหม่) แต่ AI จำลองอ่าน "semantic-duplicate" ได้เลขที่ DUP-4224 ยอด 4,224 เหมือนกัน
const ids = ['semantic-duplicate-a', 'semantic-duplicate-b', 'semantic-duplicate-late', 'semantic-duplicate-o1', 'semantic-duplicate-o2',
  // discuss = ส่งบิลเดิมซ้ำเพื่อคุยเรื่องบิล (AI ตอบ post_intent=discussion)
  'semantic-duplicate-discuss',
  // บิลไม่มีเลขที่: a = บิลเดิม, b = ส่งใหม่, diffamt = ร้านเดียวกันยอดต่าง, withref = ใบใหม่อ่านเลขที่ได้แต่บิลเดิมไม่มี
  'noref-dup-a', 'noref-dup-b', 'noref-dup-diffamt', 'noref-dup-withref'];
for (const [index, id] of ids.entries()) await fs.writeFile(path.join(contentDir, `${id}.png`), Buffer.concat([tinyPng, Buffer.from([index + 10])]));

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
    LINE_BILL_CAPTURE_DUPLICATE_ALERT_GROUPS: JSON.stringify({ [ALERT_GROUP]: { mention_user_ids: [JUM] } }),
    LINE_BILL_CAPTURE_CHAT_RELAY_TOKEN: TOKEN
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
  const textBody = await response.text();
  let json = null;
  try { json = JSON.parse(textBody); } catch { json = null; }
  return { response, json, text: textBody };
};
const relay = (pathname, body, token = TOKEN) => fetch(`${baseUrl}/api/chat-relay${pathname}`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  body: JSON.stringify(body || {})
}).then(async (response) => ({ status: response.status, json: await response.json().catch(() => null) }));
const sendImage = async ({ id, group = ALERT_GROUP, timestamp, user = 'Usender' }) => {
  const body = JSON.stringify({
    destination: 'Ubot',
    events: [{
      type: 'message', mode: 'active', timestamp,
      source: { type: 'group', groupId: group, userId: user },
      webhookEventId: `evt-${id}`, deliveryContext: { isRedelivery: false },
      replyToken: `rt-${id}`,
      message: { id, type: 'image', quoteToken: `qt-${id}`, markAsReadToken: `mrt-${id}`, contentProvider: { type: 'line' } }
    }]
  });
  const result = await fetch(`${baseUrl}/api/line-bill-capture/webhook`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Line-Signature': sign(body) }, body
  });
  assert(result.status === 200, `webhook ${id} ต้องรับได้`);
};
const waitDownloaded = async (count) => {
  for (let i = 0; i < 60; i += 1) {
    const items = await api('/api/admin/items?limit=50');
    if ((items.json?.data || []).filter((row) => row.status === 'downloaded').length >= count) return;
    await sleep(100);
  }
  throw new Error(`รูปโหลดไม่ครบ ${count}\n${stdout.slice(-2000)}\n${stderr.slice(-2000)}`);
};
const runAi = async () => {
  const run = await api('/api/admin/ai/run', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ limit: 10 })
  });
  assert(run.response.ok, `AI จำลองต้องอ่านได้ ${run.text.slice(0, 200)}`);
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

  // API ของเครื่องร้านต้องมี token
  assert((await relay('/duplicate-alerts/claim', {}, '')).status === 401, 'ไม่มี token ต้องถูกปฏิเสธ');
  assert((await relay('/duplicate-alerts/claim', {}, `${TOKEN}x`)).status === 401, 'token ผิดต้องถูกปฏิเสธ');
  assert((await fetch(`${baseUrl}/api/chat-relay/duplicate-alerts/claim`, { method: 'POST', headers: { cookie } })).status === 401, 'cookie ผู้ดูแลใช้แทน token ไม่ได้');

  // บิลต้นฉบับ 2 ชม.ก่อน (กลุ่มที่เปิด + กลุ่มที่ไม่ได้เปิด)
  const t = Date.now();
  await sendImage({ id: 'semantic-duplicate-a', timestamp: t - 2 * 3600 * 1000, user: 'Uoriginal' });
  await sendImage({ id: 'semantic-duplicate-o1', group: OTHER_GROUP, timestamp: t - 2 * 3600 * 1000 });
  await waitDownloaded(2);
  await runAi();
  assert(!stdout.includes('duplicate chat alert'), 'บิลที่ไม่ซ้ำต้องไม่ใส่คิว');

  // ส่งบิลใบเดิมเป็นไฟล์ใหม่ + บิลที่ส่งมานานแล้ว (AI อ่านย้อนหลัง) + กลุ่มที่ไม่ได้เปิด
  await sendImage({ id: 'semantic-duplicate-b', timestamp: Date.now() - 60 * 1000 });
  await sendImage({ id: 'semantic-duplicate-late', timestamp: Date.now() - 4 * 3600 * 1000 });
  await sendImage({ id: 'semantic-duplicate-o2', group: OTHER_GROUP, timestamp: Date.now() });
  await sendImage({ id: 'semantic-duplicate-discuss', timestamp: Date.now() - 30 * 1000 });
  await waitDownloaded(6);
  assert(!stdout.includes('duplicate alert replied'), 'ไฟล์ใหม่ต้องไม่ถูกตอบแบบรูปเดิม (ยังไม่รู้ว่าซ้ำ)');
  await runAi();
  const byMessage = Object.fromEntries((await api('/api/admin/items?limit=50')).json.data.map((row) => [row.line_message_id, row]));
  const a = byMessage['semantic-duplicate-a'];
  const b = byMessage['semantic-duplicate-b'];
  assert(b?.status === 'duplicate' && b.duplicate_of_item_id === a.id, 'AI ต้องจัดบิลใหม่เป็นซ้ำกับบิลเดิม');
  assert(byMessage['semantic-duplicate-o2']?.status === 'duplicate', 'กลุ่มที่ไม่ได้เปิดยังจับซ้ำในหน้าเว็บเหมือนเดิม');
  assert(stdout.includes(`duplicate chat alert queued: item ${b.id} duplicate of ${a.id}`), `ต้องใส่คิวแจ้ง\n${stdout.slice(-2000)}`);
  assert(stdout.includes(`duplicate chat alert skipped (too_old): item ${byMessage['semantic-duplicate-late'].id}`), 'บิลที่ส่งมานานเกินต้องไม่แจ้ง');
  assert(!stdout.includes(`item ${byMessage['semantic-duplicate-o2'].id} duplicate of`), 'กลุ่มที่ไม่ได้เปิดต้องไม่มีอะไรเลย');
  const discuss = byMessage['semantic-duplicate-discuss'];
  assert(discuss?.status === 'duplicate' && discuss.duplicate_of_item_id === a.id, 'ส่งมาคุยก็ยังต้องจัดเป็นบิลซ้ำในระบบ');
  assert(stdout.includes(`duplicate chat alert skipped (discussion_repost): item ${discuss.id} duplicate of ${a.id}`), `ส่งมาคุยต้องไม่ใส่คิวเตือน\n${stdout.slice(-2000)}`);

  // เครื่องร้านจอง → ส่งไม่ได้ชั่วคราว → จองใหม่ → ส่งแล้ว
  const claim1 = await relay('/duplicate-alerts/claim', { limit: 5 });
  assert(claim1.status === 200 && claim1.json.data.alerts.length === 1, `ต้องได้ 1 รายการ ${JSON.stringify(claim1.json)}`);
  const alert = claim1.json.data.alerts[0];
  assert(alert.source_id === ALERT_GROUP && alert.item_id === b.id && alert.original_item_id === a.id, 'รายการต้องชี้กลุ่มและบิลถูก');
  assert(alert.lines[0] === '⚠️ บิลนี้น่าจะซ้ำกับบิลที่เคยส่งแล้ว' && alert.lines.join('\n').includes('เลขที่ DUP-4224 ยอด 4,224.00 บาท'), `ข้อความต้องมีเลขที่และยอด ${alert.lines.join(' | ')}`);
  assert(alert.mention_user_ids[0] === JUM && alert.attempts === 1, 'ต้องมีคนให้แท็กและนับครั้ง');
  assert((await relay('/duplicate-alerts/claim', {})).json.data.alerts.length === 0, 'รายการที่จองแล้วต้องไม่ถูกจองซ้ำทันที');
  const retry = await relay(`/duplicate-alerts/${alert.id}/result`, { sent: false, retry: true, error: 'LINE ให้รอก่อน' });
  assert(retry.json.data.status === 'pending', 'ส่งไม่ได้ชั่วคราวต้องกลับเข้าคิว');
  const claim2 = await relay('/duplicate-alerts/claim', {});
  assert(claim2.json.data.alerts.length === 1 && claim2.json.data.alerts[0].attempts === 2, 'ต้องจองใหม่ได้');
  const done = await relay(`/duplicate-alerts/${alert.id}/result`, { sent: true });
  assert(done.json.data.status === 'sent', 'ส่งแล้วต้องบันทึกว่าส่งแล้ว');
  assert((await relay(`/duplicate-alerts/${alert.id}/result`, { sent: false, retry: true })).json.data.status === 'sent', 'รายงานซ้ำต้องไม่เปลี่ยนสถานะ');
  assert((await relay('/duplicate-alerts/claim', {})).json.data.alerts.length === 0, 'ส่งแล้วต้องไม่ออกมาอีก');
  assert((await relay('/duplicate-alerts/99999/result', { sent: true })).status === 404, 'รายการที่ไม่มีต้องตอบ 404');

  // บิลไม่มีเลขที่ (เหมือนที่เจ้าของลอง #8816): AI จับซ้ำไม่ได้ แต่ร้านเดียวกันยอดเท่ากัน → แจ้งว่าอาจซ้ำ
  const waitMessages = async (messageIds) => {
    for (let i = 0; i < 60; i += 1) {
      const rows = (await api('/api/admin/items?limit=50')).json?.data || [];
      if (messageIds.every((id) => rows.some((row) => row.line_message_id === id && row.status === 'downloaded'))) return;
      await sleep(100);
    }
    throw new Error(`รูปไม่มีเลขที่โหลดไม่ครบ\n${stdout.slice(-2000)}`);
  };
  await sendImage({ id: 'noref-dup-a', timestamp: Date.now() - 2 * 3600 * 1000, user: 'Uoriginal' });
  await waitMessages(['noref-dup-a']);
  await runAi();
  assert(!stdout.includes('possible duplicate of'), 'บิลไม่มีเลขที่ใบแรกต้องไม่แจ้ง');
  await sendImage({ id: 'noref-dup-b', timestamp: Date.now() - 60 * 1000 });
  await sendImage({ id: 'noref-dup-diffamt', timestamp: Date.now() - 50 * 1000 });
  await sendImage({ id: 'noref-dup-withref', timestamp: Date.now() - 40 * 1000 });
  await waitMessages(['noref-dup-b', 'noref-dup-diffamt', 'noref-dup-withref']);
  await runAi();
  const rowsAfter = Object.fromEntries((await api('/api/admin/items?limit=50')).json.data.map((row) => [row.line_message_id, row]));
  const na = rowsAfter['noref-dup-a'];
  const nb = rowsAfter['noref-dup-b'];
  const nw = rowsAfter['noref-dup-withref'];
  assert(nb.status === 'downloaded' && !nb.duplicate_of_item_id, 'อาจซ้ำต้องไม่เปลี่ยนสถานะบิลในระบบ');
  assert(stdout.includes(`duplicate chat alert queued: item ${nb.id} possible duplicate of ${na.id}`), `ต้องใส่คิวอาจซ้ำ\n${stdout.slice(-2000)}`);
  assert(stdout.includes(`duplicate chat alert queued: item ${nw.id} possible duplicate of ${na.id}`), 'ใบใหม่มีเลขที่แต่บิลเดิมไม่มี ต้องแจ้งและชี้บิลแรกสุด');
  assert(!stdout.includes(`item ${rowsAfter['noref-dup-diffamt'].id} possible duplicate`), 'ยอดต่างต้องไม่แจ้ง');
  const claim3 = await relay('/duplicate-alerts/claim', { limit: 5 });
  const possibleAlerts = claim3.json.data.alerts;
  assert(possibleAlerts.length === 2 && possibleAlerts.every((row) => row.lines[0] === '⚠️ บิลนี้อาจซ้ำกับบิลที่เคยส่งแล้ว'), `ต้องได้ 2 รายการอาจซ้ำ ${JSON.stringify(claim3.json)}`);
  assert(possibleAlerts[0].lines.join('\n').includes('ยอด 16,628.35 บาท') && possibleAlerts[0].lines.includes('บิลไม่มีเลขที่ให้เทียบ แต่ร้านเดียวกันและยอดเท่ากัน'), `ข้อความอาจซ้ำต้องมียอดและเหตุผล ${possibleAlerts[0].lines.join(' | ')}`);
  for (const row of possibleAlerts) await relay(`/duplicate-alerts/${row.id}/result`, { sent: true });

  // AI อ่านซ้ำทั้งรอบ ต้องไม่ใส่คิวเพิ่ม
  await runAi();
  const queuedLines = stdout.split('\n').filter((row) => row.includes('duplicate chat alert queued'));
  assert(queuedLines.length === 3, `ทั้งเทสต์ต้องใส่คิว 3 ครั้ง (ซ้ำ 1 อาจซ้ำ 2) ได้ ${queuedLines.length}`);
  const readLines = stdout.split('\n').filter((row) => row.includes('mark as read (mock)'));
  assert(readLines.length === 10, `ทุกรูปที่เข้ามาต้องสั่งขึ้นอ่านแล้ว (รวมรูปส่งมาคุย) ได้ ${readLines.length}`);
  assert(!/LINE push|validation reply|duplicate alert replied/.test(stdout + stderr), 'ต้องไม่มี push หรือ reply ออกไป');
  console.log(`duplicate-chat-alert-test: ผ่าน ${passed} ข้อ`);
} finally {
  server.kill('SIGTERM');
  await sleep(200);
  await fs.rm(dataDir, { recursive: true, force: true });
  await fs.rm(contentDir, { recursive: true, force: true });
}
