// แจ้งบิลซ้ำในกลุ่ม LINE (เจ้าของสั่ง 14 ธ.ค. 2569)
//
// มีคนส่งรูปบิลเดิมเข้ากลุ่มบิลอีกรอบ บอทจะตอบกลับรูปนั้นในกลุ่มทันที ทุกคนในกลุ่มเห็น
// คนโอนจะได้เช็คก่อนจ่ายซ้ำ
// - ใช้ reply API อย่างเดียว เพราะ LINE ไม่นับโควตาข้อความ แต่ต้องตอบภายใน 1 นาทีหลังรูปเข้า
//   ห้ามเปลี่ยนเป็น push: push เข้ากลุ่มนับโควตาตามจำนวนคนในกลุ่ม
// - เปิดเฉพาะกลุ่มที่อยู่ใน LINE_BILL_CAPTURE_DUPLICATE_ALERT_GROUPS ถ้าไม่ตั้งไว้คือปิด
// - เป็นข้อยกเว้นเดียวของ LINE_BILL_CAPTURE_SILENT_MODE ส่วน "ตรวจบิล" และ "แจ้งให้โอน" ยังถูกปิดเหมือนเดิม
// - ไม่เขียนอะไรลงฐานข้อมูล ผลการส่งดูได้จาก log
//
// ชั้น 2 (เจ้าของสั่ง 14 ธ.ค. 2569): รูปที่ไม่ใช่ไฟล์เดิม (ส่งจากอัลบั้มใหม่ ถ่ายใหม่) จับได้ตอน AI อ่านเลขที่บิล ยอด และผู้ขาย
// ซึ่งช้ากว่า 1 นาทีเสมอ reply ใช้ไม่ได้แล้ว จึงใส่คิว duplicate_chat_alerts ให้เครื่องร้าน (iMac) มารับไปพิมพ์เข้ากลุ่ม
// ผ่านหน้าแชท LINE OA ในนามบอท (ไม่นับโควตา) ผ่าน /api/chat-relay ด้วย LINE_BILL_CAPTURE_CHAT_RELAY_TOKEN
// - กลุ่มที่แจ้งใช้ค่าตั้งเดียวกับข้างบน ไม่ตั้ง token = ไม่ใส่คิว
// - ไม่เทียบหน้าตารูป: ลองกับบิลจริง 485 ใบแล้ว บิลคนละใบของร้านเดียวกันหน้าตาเหมือนกันจนแยกไม่ออก จะเตือนผิด
// - บิลที่ไม่มีเลขที่ (เจ้าของลอง #8816): ผู้ขายเดียวกัน ยอดเท่ากันถึงสตางค์ ส่งก่อนหน้าไม่เกิน 14 วัน → แจ้งว่า "อาจซ้ำ"
//   (findPossibleDuplicateWithoutRef) ไม่เปลี่ยนสถานะบิลในระบบ เพราะไม่มีเลขที่ยืนยัน
import crypto from 'crypto';
import { enqueueDuplicateChatAlert, findPossibleDuplicateWithoutRef, getDuplicateAlertOriginal } from './db.js';

const CHANNEL_ACCESS_TOKEN = String(process.env.LINE_BILL_CAPTURE_CHANNEL_ACCESS_TOKEN || '').trim();
const REPLY_URL = 'https://api.line.me/v2/bot/message/reply';

// LINE กำหนดให้ใช้ reply token ภายใน 1 นาที เผื่อเวลาส่งไว้ 10 วินาที
export const REPLY_WINDOW_MS = 50 * 1000;
export const DEFAULT_MIN_GAP_MINUTES = 30;
const BILL_CATEGORIES = new Set(['bill', 'bill_page', 'payment_voucher']);
const USER_ID = /^U[0-9a-f]{32}$/;

const isMock = () => String(process.env.LINE_BILL_CAPTURE_PUSH_MOCK || '').trim() === '1';

/**
 * อ่านค่าตั้ง ได้ทั้ง ["<groupId>"] และ { "<groupId>": { "mention_user_ids": ["U..."], "min_gap_minutes": 30 } }
 * ค่าผิดรูปแบบ = ปิดทุกกลุ่ม
 */
export const parseDuplicateAlertGroups = (raw = process.env.LINE_BILL_CAPTURE_DUPLICATE_ALERT_GROUPS) => {
  const text = String(raw || '').trim();
  if (!text) return {};
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    console.warn('[LINE CAPTURE] invalid LINE_BILL_CAPTURE_DUPLICATE_ALERT_GROUPS; duplicate alerts disabled');
    return {};
  }
  const entries = Array.isArray(parsed)
    ? parsed.map((groupId) => [groupId, {}])
    : (parsed && typeof parsed === 'object' ? Object.entries(parsed) : []);
  const groups = {};
  for (const [groupId, value] of entries) {
    const id = String(groupId || '').trim();
    if (!id) continue;
    const settings = value && typeof value === 'object' ? value : {};
    const mentions = (Array.isArray(settings.mention_user_ids) ? settings.mention_user_ids : [])
      .map((userId) => String(userId || '').trim())
      .filter((userId) => USER_ID.test(userId))
      .slice(0, 5);
    const gap = Number(settings.min_gap_minutes);
    groups[id] = {
      mentionUserIds: [...new Set(mentions)],
      minGapMinutes: Number.isFinite(gap) && gap >= 0 ? gap : DEFAULT_MIN_GAP_MINUTES
    };
  }
  return groups;
};

const formatMoney = (value) => {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount <= 0) return '';
  return amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};

const thaiDateTime = (ms, nowMs) => {
  const date = new Date(ms);
  const opts = { timeZone: 'Asia/Bangkok' };
  const day = date.toLocaleDateString('th-TH', { ...opts, day: 'numeric', month: 'short' });
  const time = date.toLocaleTimeString('th-TH', { ...opts, hour: '2-digit', minute: '2-digit', hour12: false });
  const year = (value) => new Date(value).toLocaleDateString('th-TH', { ...opts, year: 'numeric' });
  const withYear = year(ms) !== year(nowMs) ? ` ${year(ms)}` : '';
  return `${day}${withYear} ${time}`;
};

export const paymentStatusText = (original) => {
  if (String(original?.match_status || '') === 'confirmed') return 'มีสลิปจ่ายแล้ว';
  if (Number(original?.cash_payment_count || 0) > 0) return 'จ่ายเงินสดแล้ว';
  if (String(original?.match_status || '') === 'pending') return 'มีสลิปรอตรวจ';
  return 'ยังไม่พบสลิป';
};

const originalTimeMs = (original) => {
  const fromEvent = Number(original?.event_timestamp_ms || 0);
  if (fromEvent > 0) return fromEvent;
  const fromCreated = Date.parse(String(original?.created_at || ''));
  return Number.isFinite(fromCreated) ? fromCreated : 0;
};

/**
 * ตัดสินว่าจะตอบไหม (ไม่มีผลข้างเคียง) คืน { send, reason, lines, mentionUserIds }
 * lines เป็นข้อความธรรมดา ส่วนการแท็กคนใส่ตอนสร้างข้อความ LINE
 */
export const planDuplicateAlert = ({ event, source, original, groups, nowMs = Date.now() }) => {
  const skip = (reason) => ({ send: false, reason });
  const groupId = String(source?.sourceId || '').trim();
  const settings = groups?.[groupId];
  if (!settings) return skip('group_not_enabled');
  if (source?.sourceType !== 'group') return skip('not_group');
  if (!String(event?.replyToken || '').trim()) return skip('no_reply_token');
  const eventMs = Number(event?.timestamp || 0);
  if (!eventMs || nowMs - eventMs > REPLY_WINDOW_MS) return skip('reply_window_passed');
  if (!original) return skip('original_missing');
  if (String(original.source_id || '') !== groupId) return skip('original_other_group');
  if (!BILL_CATEGORIES.has(String(original.category || ''))) return skip('original_not_bill');
  const sentMs = originalTimeMs(original);
  if (!sentMs) return skip('original_time_unknown');
  if (eventMs - sentMs < settings.minGapMinutes * 60 * 1000) return skip('resent_too_soon');

  const sender = String(original.sender_display_name || '').trim();
  const what = String(original.supplier_name || original.vendor_name || original.bill_purpose || '').trim();
  const amount = formatMoney(original.bill_total_value) || formatMoney(original.announced_amount);
  const detail = [what, amount ? `ยอด ${amount} บาท` : ''].filter(Boolean).join(' ');
  const lines = [
    '⚠️ รูปบิลนี้เคยส่งในกลุ่มแล้ว',
    `ส่งเมื่อ ${thaiDateTime(sentMs, nowMs)}${sender ? ` โดย ${sender}` : ''}`,
    detail,
    `ในระบบ: ${paymentStatusText(original)}`
  ].filter(Boolean);
  return { send: true, reason: 'duplicate_bill', lines, mentionUserIds: settings.mentionUserIds };
};

const escapeTextV2 = (value) => String(value).replaceAll('{', '{{').replaceAll('}', '}}');

/** ข้อความ LINE: ไม่มีคนให้แท็กใช้ text ธรรมดา มีคนให้แท็กใช้ textV2 */
export const buildDuplicateAlertMessage = ({ lines, mentionUserIds = [], quoteToken = '' }) => {
  const quote = String(quoteToken || '').trim() ? { quoteToken: String(quoteToken).trim() } : {};
  const closing = 'เช็คก่อนโอนนะคะ';
  if (!mentionUserIds.length) {
    return { type: 'text', text: [...lines, closing].join('\n'), ...quote };
  }
  const keys = mentionUserIds.map((_, index) => `m${index}`);
  const substitution = Object.fromEntries(mentionUserIds.map((userId, index) => [
    keys[index],
    { type: 'mention', mentionee: { type: 'user', userId } }
  ]));
  const text = [...lines.map(escapeTextV2), `${keys.map((key) => `{${key}}`).join(' ')} ${closing}`].join('\n');
  return { type: 'textV2', text, substitution, ...quote };
};

const sendReply = async ({ replyToken, message }) => {
  if (isMock()) {
    console.log(`[LINE CAPTURE] duplicate alert mock reply: ${JSON.stringify({ replyToken, messages: [message] })}`);
    return { mock: true };
  }
  if (!CHANNEL_ACCESS_TOKEN) throw new Error('LINE_BILL_CAPTURE_CHANNEL_ACCESS_TOKEN is not configured');
  const response = await fetch(REPLY_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${CHANNEL_ACCESS_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ replyToken, messages: [message] }),
    signal: AbortSignal.timeout(10000)
  });
  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new Error(`LINE duplicate alert reply failed: ${response.status}${body ? ` ${body.slice(0, 300)}` : ''}`);
  }
  return { mock: false };
};

/**
 * เรียกหลังระบบเพิ่งบันทึกว่ารูปนี้ซ้ำ ไม่โยน error ออกไป เพื่อไม่ให้กระทบการเก็บรูป
 * loadOriginal = (id) => ข้อมูลบิลต้นฉบับ (getDuplicateAlertOriginal)
 */
export const maybeSendDuplicateAlert = async ({ event, source, duplicateOfItemId, loadOriginal, nowMs }) => {
  const label = `item ${duplicateOfItemId} message ${event?.message?.id || '?'}`;
  try {
    const groups = parseDuplicateAlertGroups();
    if (!groups[String(source?.sourceId || '').trim()]) return { send: false, reason: 'group_not_enabled' };
    const original = await loadOriginal(duplicateOfItemId);
    const plan = planDuplicateAlert({ event, source, original, groups, nowMs: nowMs ?? Date.now() });
    if (!plan.send) {
      console.log(`[LINE CAPTURE] duplicate alert skipped (${plan.reason}): ${label}`);
      return plan;
    }
    const message = buildDuplicateAlertMessage({
      lines: plan.lines,
      mentionUserIds: plan.mentionUserIds,
      quoteToken: event?.message?.quoteToken
    });
    const result = await sendReply({ replyToken: event.replyToken, message });
    console.log(`[LINE CAPTURE] duplicate alert replied${result.mock ? ' (mock)' : ''}: ${label}`);
    return { ...plan, replied: true, mock: result.mock };
  } catch (error) {
    console.warn(`[LINE CAPTURE] duplicate alert failed: ${label}: ${error?.message || error}`);
    return { send: false, reason: 'error', error: error?.message || String(error) };
  }
};

// ---------- ชั้น 2: บิลซ้ำที่ AI เจอ → คิวให้เครื่องร้านพิมพ์เข้ากลุ่ม ----------

export const CHAT_ALERT_MAX_AGE_MS = 3 * 60 * 60 * 1000;
export const CHAT_RELAY_TOKEN_MIN_LENGTH = 24;

const chatRelayToken = () => String(process.env.LINE_BILL_CAPTURE_CHAT_RELAY_TOKEN || '').trim();
export const chatRelayEnabled = () => chatRelayToken().length >= CHAT_RELAY_TOKEN_MIN_LENGTH;

/** คืน 'ok' | 'disabled' | 'invalid' */
export const verifyChatRelayToken = (provided) => {
  if (!chatRelayEnabled()) return 'disabled';
  const expected = Buffer.from(chatRelayToken());
  const given = Buffer.from(String(provided || ''));
  return expected.length === given.length && crypto.timingSafeEqual(expected, given) ? 'ok' : 'invalid';
};

/** AI ตอบว่าส่งรูปนี้มาเพื่ออะไร (post_intent ใน ai_result_json) อ่านไม่ได้ = 'unknown' */
export const postIntentOf = (row) => {
  if (row?.post_intent) return String(row.post_intent);
  try {
    return String(JSON.parse(String(row?.ai_result_json || '{}'))?.post_intent || 'unknown');
  } catch {
    return 'unknown';
  }
};

/**
 * ตัดสินว่าจะแจ้งบิลซ้ำที่ AI เจอไหม (ไม่มีผลข้างเคียง)
 * อ่านแชทก่อนเตือน (เจ้าของสั่ง 15 ธ.ค. 2569): ตอนอ่านบิล AI ดูแชทรอบรูปแล้วตอบ post_intent
 * ถ้าเป็น "discussion" (ส่งบิลเดิมซ้ำเพื่อคุยหรือขอแก้ เช่นวงที่อยู่ให้ร้านแก้) จะไม่เตือนในกลุ่ม
 * แต่บิลยังถูกจัดเป็นซ้ำในระบบเหมือนเดิม ยอดจึงไม่ถูกนับหรือจ่ายซ้ำ
 * item = บิลใหม่ที่ถูกจัดเป็นซ้ำ, original = บิลเดิม (รูปแบบเดียวกับ getDuplicateAlertOriginal)
 */
export const planChatAlert = ({ item, original, groups, nowMs = Date.now(), kind = 'same_ref' }) => {
  const skip = (reason) => ({ send: false, reason });
  const groupId = String(item?.source_id || '').trim();
  const settings = groups?.[groupId];
  if (!settings) return skip('group_not_enabled');
  if (String(item?.source_type || '') !== 'group') return skip('not_group');
  if (!BILL_CATEGORIES.has(String(item?.category || ''))) return skip('item_not_bill');
  const itemMs = originalTimeMs(item);
  if (!itemMs) return skip('item_time_unknown');
  if (nowMs - itemMs > CHAT_ALERT_MAX_AGE_MS) return skip('too_old');
  if (!original) return skip('original_missing');
  if (String(original.source_id || '') !== groupId) return skip('original_other_group');
  if (!BILL_CATEGORIES.has(String(original.category || ''))) return skip('original_not_bill');
  const sentMs = originalTimeMs(original);
  if (!sentMs) return skip('original_time_unknown');
  if (itemMs - sentMs < settings.minGapMinutes * 60 * 1000) return skip('resent_too_soon');
  if (postIntentOf(item) === 'discussion') return skip('discussion_repost');

  const who = (row) => String(row?.sender_display_name || '').trim();
  const what = String(original.supplier_name || original.vendor_name || original.bill_purpose || '').trim();
  const ref = String(original.doc_ref || item.doc_ref || '').trim();
  const amount = formatMoney(original.bill_total_value) || formatMoney(item.bill_total_value);
  const detail = [what, ref ? `เลขที่ ${ref}` : '', amount ? `ยอด ${amount} บาท` : ''].filter(Boolean).join(' ');
  const possible = kind === 'no_ref';
  const lines = [
    possible ? '⚠️ บิลนี้อาจซ้ำกับบิลที่เคยส่งแล้ว' : '⚠️ บิลนี้น่าจะซ้ำกับบิลที่เคยส่งแล้ว',
    `รูปใหม่: ส่งเมื่อ ${thaiDateTime(itemMs, nowMs)}${who(item) ? ` โดย ${who(item)}` : ''}`,
    `บิลเดิม: ส่งเมื่อ ${thaiDateTime(sentMs, nowMs)}${who(original) ? ` โดย ${who(original)}` : ''}`,
    detail,
    possible ? 'บิลไม่มีเลขที่ให้เทียบ แต่ร้านเดียวกันและยอดเท่ากัน' : '',
    `ในระบบ: ${paymentStatusText(original)}`
  ].filter(Boolean);
  return {
    send: true,
    reason: possible ? 'possible_duplicate_no_ref' : 'semantic_duplicate_bill',
    lines,
    mentionUserIds: settings.mentionUserIds
  };
};

/**
 * เรียกหลัง AI เพิ่งจัดบิลเป็นซ้ำ ไม่โยน error ออกไป เพื่อไม่ให้กระทบการอ่านบิล
 */
export const queueDuplicateChatAlert = async ({
  itemId, duplicateOfItemId, loadItem = getDuplicateAlertOriginal, enqueue = enqueueDuplicateChatAlert, nowMs, kind = 'same_ref'
}) => {
  const label = `item ${itemId} ${kind === 'no_ref' ? 'possible duplicate' : 'duplicate'} of ${duplicateOfItemId}`;
  try {
    if (!chatRelayEnabled()) return { queued: false, reason: 'relay_not_enabled' };
    const groups = parseDuplicateAlertGroups();
    const item = await loadItem(itemId);
    if (!groups[String(item?.source_id || '').trim()]) return { queued: false, reason: 'group_not_enabled' };
    const original = await loadItem(duplicateOfItemId);
    const plan = planChatAlert({ item, original, groups, nowMs: nowMs ?? Date.now(), kind });
    if (!plan.send) {
      console.log(`[LINE CAPTURE] duplicate chat alert skipped (${plan.reason}): ${label}`);
      return { queued: false, reason: plan.reason };
    }
    const result = await enqueue({
      itemId, originalItemId: duplicateOfItemId, sourceId: item.source_id, lines: plan.lines, mentionUserIds: plan.mentionUserIds
    });
    console.log(`[LINE CAPTURE] duplicate chat alert ${result.queued ? 'queued' : 'already queued'}: ${label}`);
    return { queued: result.queued, reason: plan.reason, lines: plan.lines };
  } catch (error) {
    console.warn(`[LINE CAPTURE] duplicate chat alert failed: ${label}: ${error?.message || error}`);
    return { queued: false, reason: 'error', error: error?.message || String(error) };
  }
};

/**
 * เรียกหลัง AI อ่านบิลที่ไม่ถูกจัดเป็นซ้ำ: หาบิลเดิมแบบไม่มีเลขที่ (ผู้ขายเดียวกัน ยอดเท่ากัน) ถ้าเจอใส่คิวแจ้ง "อาจซ้ำ"
 * เช็คกลุ่มก่อนค้นฐานข้อมูล ไม่โยน error ออกไป
 */
export const queuePossibleDuplicateChatAlert = async ({
  itemId, findPossible = findPossibleDuplicateWithoutRef, loadItem = getDuplicateAlertOriginal,
  enqueue = enqueueDuplicateChatAlert, nowMs
}) => {
  try {
    if (!chatRelayEnabled()) return { queued: false, reason: 'relay_not_enabled' };
    const groups = parseDuplicateAlertGroups();
    const item = await loadItem(itemId);
    if (!groups[String(item?.source_id || '').trim()]) return { queued: false, reason: 'group_not_enabled' };
    if (String(item?.category || '') !== 'bill' || !(Number(item?.bill_total_value) > 0)) {
      return { queued: false, reason: 'item_not_bill' };
    }
    const found = await findPossible(itemId);
    if (!found?.item_id) return { queued: false, reason: 'no_candidate' };
    return queueDuplicateChatAlert({ itemId, duplicateOfItemId: found.item_id, loadItem, enqueue, nowMs, kind: 'no_ref' });
  } catch (error) {
    console.warn(`[LINE CAPTURE] possible duplicate chat alert failed: item ${itemId}: ${error?.message || error}`);
    return { queued: false, reason: 'error', error: error?.message || String(error) };
  }
};
