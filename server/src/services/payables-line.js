// ช่องทาง LINE OA ของวางบิลเจ้าหนี้ (เจ้าของ 14 ธ.ค. 69: "หาช่องไลน์ที่ว่างสำหรับส่งรูปบิลเข้า line oa" · "อีก 1 ช่องทาง" คู่กับหน้าวางบิล)
// เจ้าของเลือก: OA "ตอบได้แหละ" (@874dlayx ว่างอยู่) · แชทตรง ยืนยันตัวด้วย LINE Login เดียวกับ HRMS · AI อ่านชื่อร้านเอง · 1 รูป = 1 บิล
// ผูกครั้งเดียว (เจ้าของ 14 ธ.ค. 69 "ไม่ต้องใส่ pin เอาเป็นผมแค่คนเดียวก่อน"): แชทครั้งแรก → ปุ่มยืนยันตัวตน → LINE Login → account link ของ LINE → ส่งรูปได้เลย
// สิทธิ์ = userId ของ LINE Login ที่อยู่ในรายชื่อ: PAYABLES_LINE_ALLOWED_LOGIN_IDS (คั่นด้วย comma) ไม่ตั้ง = ใช้ SUPER_ADMIN_LINE_USER_IDS (ตอนนี้ = เจ้าของคนเดียว)
// ตอบกลับด้วย reply เท่านั้น (ฟรี ไม่กินโควตา push)
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import pool from '../config/database.js';
import * as model from '../models/payables.model.js';
import { LINE_NONCE_COOKIE, exchangeLineCodeForProfile, readCookie } from '../utils/line-login.js';

const STATE_TYPE = 'PAYABLES_LINE_LINK';
const STATE_TTL_SECONDS = 10 * 60;

export const lineConfig = (env = process.env) => {
  const value = key => String(env[key] || '').trim();
  const redirectUri = value('LINE_LOGIN_REDIRECT_URI');
  let origin = '';
  try { origin = new URL(redirectUri).origin; } catch { /* ยังไม่ได้ตั้ง */ }
  const config = {
    secret: value('PAYABLES_LINE_CHANNEL_SECRET'), token: value('PAYABLES_LINE_CHANNEL_ACCESS_TOKEN'),
    loginId: value('LINE_LOGIN_CHANNEL_ID'), loginSecret: value('LINE_LOGIN_CHANNEL_SECRET'), redirectUri, origin,
    stateSecret: value('LINE_STATE_SECRET') || value('JWT_SECRET'),
    allowedLoginIds: (value('PAYABLES_LINE_ALLOWED_LOGIN_IDS') || value('SUPER_ADMIN_LINE_USER_IDS')).split(',').map(id => id.trim()).filter(Boolean),
  };
  config.enabled = Boolean(config.secret && config.token);
  config.linkEnabled = Boolean(config.enabled && config.loginId && config.loginSecret && origin && config.stateSecret && config.allowedLoginIds.length);
  return config;
};

// x-line-signature = base64(HMAC-SHA256(channel secret, body ดิบ))
export const verifySignature = (rawBody, signature, secret) => {
  if (!secret || !signature || !rawBody?.length) return false;
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest();
  const given = Buffer.from(String(signature), 'base64');
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
};

export const lineApi = (config, fetchImpl = fetch) => {
  const auth = { authorization: `Bearer ${config.token}` };
  return {
    async reply(replyToken, messages) {
      if (!replyToken || !messages.length) return;
      const response = await fetchImpl('https://api.line.me/v2/bot/message/reply', {
        method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ replyToken, messages }),
      });
      if (!response.ok) console.warn('[payables LINE] reply ไม่สำเร็จ', response.status);
    },
    async linkToken(userId) {
      const response = await fetchImpl(`https://api.line.me/v2/bot/user/${encodeURIComponent(userId)}/linkToken`, { method: 'POST', headers: auth });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || typeof data.linkToken !== 'string') throw new Error(`ขอ linkToken ไม่สำเร็จ (${response.status})`);
      return data.linkToken;
    },
    async content(messageId) {
      const response = await fetchImpl(`https://api-data.line.me/v2/bot/message/${encodeURIComponent(messageId)}/content`, { headers: auth });
      if (!response.ok) throw new Error(`ดึงรูปไม่สำเร็จ (${response.status})`);
      if (Number(response.headers.get('content-length') || 0) > model.LINE_IMAGE_MAX_BYTES) throw Object.assign(new Error('รูปใหญ่เกิน'), { tooBig: true });
      const buffer = Buffer.from(await response.arrayBuffer());
      if (buffer.length > model.LINE_IMAGE_MAX_BYTES) throw Object.assign(new Error('รูปใหญ่เกิน'), { tooBig: true });
      return { buffer, mime: response.headers.get('content-type') || '' };
    },
  };
};

// ข้อความสั้น (กติกาเจ้าของ: กดน้อย อ่านน้อย)
export const LINE_TEXT = Object.freeze({
  ready: 'ส่งรูปบิลได้เลย · 1 รูป = 1 บิล',
  linked: 'ยืนยันแล้ว ✓ ส่งรูปบิลได้เลย · 1 รูป = 1 บิล',
  linkFailed: 'ยืนยันไม่สำเร็จ ลองอีกครั้ง',
  needLink: 'ยืนยันตัวตนก่อนส่งบิล (ครั้งเดียว)',
  notReady: 'ช่องทางนี้ยังไม่เปิดใช้',
  received: count => (count > 1 ? `รับบิลแล้ว ${count} ใบ ✓` : 'รับบิลแล้ว ✓'),
  tooBig: 'รูปใหญ่เกิน ส่งใหม่อีกครั้ง',
  retry: 'รับรูปไม่สำเร็จ ส่งใหม่อีกครั้ง',
});
const text = value => ({ type: 'text', text: value });
// ปุ่มในแชทเปิด GET /api/payables/line/link → ไป LINE Login ทันที (ไม่มีหน้าให้กรอก)
export const linkPageUrl = (config, linkToken) => `${config.origin}/api/payables/line/link?${new URLSearchParams({ t: linkToken })}`;
async function linkPrompt(api, config, userId) {
  if (!config.linkEnabled) return text(LINE_TEXT.notReady);
  const url = linkPageUrl(config, await api.linkToken(userId));
  return { type: 'template', altText: LINE_TEXT.needLink, template: { type: 'buttons', text: LINE_TEXT.needLink, actions: [{ type: 'uri', label: 'ยืนยันตัวตน', uri: url }] } };
}

async function handleEvent(db, event, { api, config, now }) {
  // แชทตรงเท่านั้น (กลุ่ม/ห้องไม่รับ)
  const userId = event?.source?.type === 'user' ? String(event.source.userId || '') : '';
  if (!userId) return 'ignored';
  if (event.type === 'accountLink') {
    const linked = event.link?.result === 'ok' ? await model.finishLineLink(db, { lineUserId: userId, nonce: event.link.nonce }) : null;
    if (linked) { await api.reply(event.replyToken, [text(LINE_TEXT.linked)]); return 'linked'; }
    await api.reply(event.replyToken, [text(LINE_TEXT.linkFailed), await linkPrompt(api, config, userId)]);
    return 'link-failed';
  }
  if (event.type !== 'message' && event.type !== 'follow') return 'ignored';
  // ผูกแล้วแต่ถูกเอาออกจากรายชื่อ = ส่งไม่ได้ (ต้องยืนยันใหม่และต้องอยู่ในรายชื่อ)
  const linked = await model.lineSender(db, userId);
  const sender = linked && config.allowedLoginIds?.includes(linked.login_user_id) ? linked : null;
  if (!sender) { await api.reply(event.replyToken, [await linkPrompt(api, config, userId)]); return 'need-link'; }
  const message = event.message || {};
  if (event.type === 'follow' || message.type !== 'image' || (message.contentProvider && message.contentProvider.type !== 'line')) {
    await api.reply(event.replyToken, [text(LINE_TEXT.ready)]);
    return 'hint';
  }
  let image;
  try { image = await api.content(message.id); } catch (error) {
    await api.reply(event.replyToken, [text(error?.tooBig ? LINE_TEXT.tooBig : LINE_TEXT.retry)]);
    return 'download-failed';
  }
  const bill = await model.createLineBill(db, { sender, messageId: message.id, image, now });
  if (bill.duplicate) return 'duplicate';
  // ส่งหลายรูปพร้อมกัน (imageSet): ตอบครั้งเดียวที่รูปสุดท้ายของชุด
  const set = message.imageSet;
  if (!set || Number(set.index) === Number(set.total)) await api.reply(event.replyToken, [text(LINE_TEXT.received(set ? Number(set.total) : 1))]);
  return 'bill';
}

export async function handleLineEvents(db, events, { api, config, now = new Date() }) {
  const results = [];
  for (const event of Array.isArray(events) ? events : []) {
    try { results.push(await handleEvent(db, event, { api, config, now })); } catch (error) {
      console.error('[payables LINE] event ไม่สำเร็จ:', error?.message || error);
      results.push('error');
    }
  }
  return results;
}

// POST /api/payables/line/webhook (body ดิบ): ตรวจลายเซ็น → ตอบ 200 ทันที → ทำงานต่อ (LINE ไม่ต้องรอ)
export const lineWebhook = ({ db = pool, getConfig = lineConfig, fetchImpl = fetch, onDone } = {}) => async (req, res) => {
  const config = getConfig();
  if (!config.enabled) return res.status(503).json({ success: false, code: 'LINE_NOT_SET', message: 'ยังไม่ได้ตั้งค่า LINE OA วางบิล' });
  const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  if (!verifySignature(raw, req.headers['x-line-signature'], config.secret)) return res.status(401).json({ success: false, code: 'BAD_SIGNATURE', message: 'ลายเซ็นไม่ถูกต้อง' });
  let body;
  try { body = JSON.parse(raw.toString('utf8')); } catch { return res.status(400).json({ success: false, code: 'BAD_JSON', message: 'ข้อมูลไม่ถูกต้อง' }); }
  res.status(200).json({ success: true });
  try {
    if (Array.isArray(body?.events) && body.events.length) {
      await model.ensurePayablesTables(db);
      const results = await handleLineEvents(db, body.events, { api: lineApi(config, fetchImpl), config });
      onDone?.(results);
    } else onDone?.([]);
  } catch (error) { console.error('[payables LINE] webhook ไม่สำเร็จ:', error?.message || error); onDone?.(['error']); }
};

// ---- ยืนยันตัวตน: PIN ผ่านแล้ว → URL ของ LINE Login (state ผูก nonce ใน cookie + linkToken) → callback เดียวกับ Super Admin แยกด้วย type
export const isPayablesLineState = state => { try { return jwt.decode(String(state || ''))?.type === STATE_TYPE; } catch { return false; } };
export function linkStart(config, linkToken) {
  const nonce = crypto.randomBytes(16).toString('hex');
  const state = jwt.sign({ type: STATE_TYPE, nonce, lt: String(linkToken) }, config.stateSecret, { expiresIn: STATE_TTL_SECONDS });
  const params = new URLSearchParams({ response_type: 'code', client_id: config.loginId, redirect_uri: config.redirectUri, state, scope: 'profile openid' });
  return { nonce, url: `https://access.line.me/oauth2/v2.1/authorize?${params}` };
}
const linkError = message => `/payables/line-link?${new URLSearchParams({ error: message })}`;
export function lineLinkStart(req, res, { config = lineConfig() } = {}) {
  res.set('Cache-Control', 'private, no-store');
  if (!config.linkEnabled) return res.redirect(linkError(LINE_TEXT.notReady));
  const linkToken = String(req.query?.t ?? '').trim();
  if (!/^[A-Za-z0-9_-]{10,100}$/.test(linkToken)) return res.redirect(linkError('ลิงก์ไม่ถูกต้อง กดปุ่มยืนยันในแชท LINE ใหม่'));
  const { nonce, url } = linkStart(config, linkToken);
  res.setHeader('Set-Cookie', linkNonceCookie(nonce, 600));
  return res.redirect(url);
}
export const linkNonceCookie = (value, maxAgeSeconds, env = process.env) =>
  `${LINE_NONCE_COOKIE}=${encodeURIComponent(value)}; Path=/api/auth/line; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${env.NODE_ENV === 'production' ? '; Secure' : ''}`;

const sameText = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
// GET /api/auth/line/callback: state ของวางบิล = จัดการที่นี่ (ล้าง cookie nonce แบบเดียวกับ Super Admin); อย่างอื่นส่งต่อ
export const payablesLineCallbackGate = (req, res, next) => {
  if (!isPayablesLineState(req.query?.state)) return next();
  res.setHeader('Set-Cookie', linkNonceCookie('', 0));
  return payablesLineCallback(req, res);
};
export async function payablesLineCallback(req, res, { db = pool, config = lineConfig(), fetchImpl = fetch } = {}) {
  const back = message => res.redirect(linkError(message));
  if (!config.linkEnabled) return back(LINE_TEXT.notReady);
  if (req.query.error) return back('ยกเลิกการยืนยันด้วย LINE');
  let payload;
  try { payload = jwt.verify(String(req.query.state || ''), config.stateSecret); } catch { payload = null; }
  if (payload?.type !== STATE_TYPE || typeof payload.lt !== 'string' || !sameText(payload.nonce, readCookie(req.headers.cookie, LINE_NONCE_COOKIE))) {
    return back('ลิงก์หมดอายุ กดปุ่มยืนยันในแชท LINE ใหม่');
  }
  try {
    const profile = await exchangeLineCodeForProfile(req.query.code, { channelId: config.loginId, channelSecret: config.loginSecret, redirectUri: config.redirectUri }, fetchImpl);
    if (!config.allowedLoginIds.includes(profile.userId)) {
      console.warn('[payables LINE] ปฏิเสธบัญชี LINE ที่ไม่อยู่ในรายชื่อ');
      return back('บัญชี LINE นี้ยังไม่มีสิทธิ์ส่งบิล');
    }
    await model.ensurePayablesTables(db);
    const nonce = await model.createLineLinkNonce(db, { loginUserId: profile.userId, displayName: profile.displayName });
    return res.redirect(`https://access.line.me/dialog/bot/accountLink?${new URLSearchParams({ linkToken: payload.lt, nonce })}`);
  } catch (error) {
    console.error('[payables LINE] ยืนยันตัวตนไม่สำเร็จ:', error?.message || error);
    return back('ยืนยันด้วย LINE ไม่สำเร็จ ลองอีกครั้ง');
  }
}
