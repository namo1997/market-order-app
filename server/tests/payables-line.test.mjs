import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import express from 'express';
import { expressRequest } from './helpers/express-request.mjs';
import { autoSaveAllowed, editsFromBody, matchShop, payableWarnings, shopKey } from '../src/models/payables-logic.js';
import * as model from '../src/models/payables.model.js';
import { LINE_TEXT, handleLineEvents, isPayablesLineState, lineConfig, lineWebhook, linkStart, payablesLineCallback, payablesLineCallbackGate, verifySignature } from '../src/services/payables-line.js';
import payablesRoutes from '../src/routes/payables.routes.js';
import { claimLineNotices, lineNoticeResult, lineNoticeStatus, lineNoticeText, shortShopName, NOTICE_MAX_ATTEMPTS } from '../src/models/payables-line-notice.js';

// เจ้าของ 14 ธ.ค. 69: "หาช่องไลน์ที่ว่างสำหรับส่งรูปบิลเข้า line oa เพื่อทำเป็นระบบเลย" · "เป็นระบบที่ควบคู่กันไปกับที่เรามี (อีก 1 ช่องทาง)"
// เลือกแล้ว: OA "ตอบได้แหละ" · แชทตรง ยืนยันตัวด้วย LINE Login เดียวกับ HRMS · AI อ่านชื่อร้านเอง · 1 รูป = 1 บิล
after(async () => { const { default: pool } = await import('../src/config/database.js'); await pool.end().catch(() => {}); });
const NOW = new Date('2026-12-14T05:00:00Z'); // 14 ธ.ค. 2569 12:00 น. กรุงเทพ

const CATALOG = [
  { supplier_key: 'sm:3', name: 'Asiamart | เอเซียเกษตรรุ่งวิไล ขายส่งสินค้าอุปโภค ' },
  { supplier_key: 'sm:6', name: 'บจก.ไทยน้ำทิพย์ คอร์เปอเรชั่น จำกัด (มหาชัน)' },
  { supplier_key: 'sm:43', name: 'บริษัท ไทยน้ำทิพย์ คอมเมอร์เชียล จำกัด' },
  { supplier_key: 'sm:8', name: 'บจก.จันทิราฟู้ดแอนด์ซัพพลาย จำกัด (แพปลาภูเก็ต)' },
  { supplier_key: 'sm:9', name: 'เจ๊แวววาไก่สด' },
  { supplier_key: 'sm:29', name: 'ตลาดสด' },
  { supplier_key: 'sm:36', name: 'ร้านน้ำแข็ง v.i.p' },
];

test('LINE bills: the shop name read from the bill finds the registered shop; unsure = nobody guesses', () => {
  const find = (read, learned) => matchShop(read, { catalog: CATALOG, learned })?.supplier_key ?? null;
  assert.equal(find('บริษัท จันทิราฟู้ดแอนด์ซัพพลาย จำกัด'), 'sm:8', 'legal words dropped');
  assert.equal(find('แพปลาภูเก็ต (จันทิราฟู้ดแอนด์ซัพพลาย)'), 'sm:8', 'the name in brackets counts');
  assert.equal(find('เอเซียเกษตรรุ่งวิไล'), 'sm:3', 'a part after | counts');
  assert.equal(find('ASIAMART'), 'sm:3');
  assert.equal(find('ร้านน้ำแข็ง V.I.P'), 'sm:36');
  assert.equal(find('บริษัท ไทยน้ำทิพย์ คอมเมอร์เชียล จำกัด'), 'sm:43', 'the full name beats the sister company');
  assert.equal(find('ไทยน้ำทิพย์'), null, 'two companies fit equally: ask the person');
  assert.equal(find('ร้านป้าศรี'), null, 'unknown shop');
  assert.equal(find('ป้าศรีผักสด'), null);
  assert.equal(find('ป้าศรี ผักสด', [{ shop_name_read: 'ป้าศรี  ผักสด', supplier_key: 'sm:29', supplier_name: 'ตลาดสด' }]), 'sm:29', 'a shop a person chose before is remembered');
  assert.equal(find('ป้าศรี ตลาดสด'), 'sm:29', 'a registered name inside the read name');
  assert.equal(find('xy'), null); assert.equal(find(null), null);
  assert.equal(shopKey(' บจก.เอ บี (มหาชน) '), 'เอบี');
});

test('LINE bills: no shop = warning that blocks saving by itself; the form can pick a registered shop only', () => {
  const warnings = payableWarnings({ doc_ref: 'A1', total: 100, total_source: 'bill', line_sum: 100, doc_kind: 'bill', shop_name_read: 'ร้านป้าศรี' }, { noShop: true });
  assert.deepEqual(warnings.map(w => w.code), ['NO_SHOP']); assert.match(warnings[0].message, /ร้านป้าศรี/);
  assert.equal(autoSaveAllowed({ total: 100 }, warnings), false);
  assert.deepEqual(editsFromBody({ supplier_key: 'pg:12' }), { supplier_key: 'pg:12' });
  assert.throws(() => editsFromBody({ supplier_key: 'none' }), /รหัสร้านไม่ถูกต้อง/);
  assert.throws(() => editsFromBody({ supplier_key: 'sm:1; DROP' }), /รหัสร้านไม่ถูกต้อง/);
});

// ฐานข้อมูลจำลองเฉพาะคำสั่งของช่องทาง LINE + การอ่าน/บันทึกบิล
function fakeDb() {
  const bills = new Map(); const images = []; const users = new Map(); const links = new Map(); const notices = new Map(); let nextId = 1;
  const view = b => ({ ...b, doc_date_iso: b.doc_date });
  const db = { bills, images, users, links, notices, async query(sql, params = []) {
    const s = sql.replace(/\s+/g, ' ').trim();
    if (s.startsWith('CREATE TABLE') || s.startsWith('SELECT COLUMN_NAME') || s.startsWith('ALTER TABLE')) return [[]];
    // index รูปซ้ำมีอยู่แล้ว (ไม่ให้เทสต์ไปเปิด connection จริงของ pool เพื่อสร้าง index)
    if (s.startsWith('SELECT INDEX_NAME')) return [[{ name: 'idx_payable_image_sha' }]];
    if (s.startsWith('SELECT line_user_id, login_user_id, display_name FROM receiving_payable_line_users')) return [[users.get(params[0])].filter(u => u?.status === 'active')];
    if (s.startsWith('INSERT INTO receiving_payable_line_links')) { links.set(params[0], { login_user_id: params[1], display_name: params[2], used: false }); return [{}]; }
    if (s.startsWith('SELECT login_user_id, display_name FROM receiving_payable_line_links')) { const l = links.get(params[0]); return [l && !l.used ? [l] : []]; }
    if (s.startsWith('UPDATE receiving_payable_line_links SET used_at')) { const l = links.get(params[0]); if (!l || l.used) return [{ affectedRows: 0 }]; l.used = true; return [{ affectedRows: 1 }]; }
    if (s.startsWith('INSERT INTO receiving_payable_line_users')) { users.set(params[0], { line_user_id: params[0], login_user_id: params[1], display_name: params[2], status: 'active' }); return [{}]; }
    if (s.startsWith('SELECT id FROM receiving_payable_bills WHERE line_message_id = ?')) return [[...bills.values()].filter(b => b.line_message_id === params[0]).map(b => ({ id: b.id }))];
    if (s.startsWith('INSERT INTO receiving_payable_bills (supplier_key, supplier_name, period, status, doc_date, created_by_name, source, line_message_id)')) {
      const [supplier_key, supplier_name, period, doc_date, created_by_name, line_message_id] = params;
      const id = nextId++; bills.set(id, { id, supplier_key, supplier_name, period, status: 'draft', doc_date, total: null, ocr_status: 'none', created_by_name, source: 'line', line_message_id, lines_json: null, warnings_json: null });
      return [{ insertId: id }];
    }
    if (s.startsWith('INSERT INTO receiving_payable_bill_events')) return [{ insertId: 1 }];
    if (s.startsWith('INSERT INTO receiving_payable_bill_images')) { images.push({ id: images.length + 1, bill_id: params[0], page_no: params[1], mime_type: params[2], size_bytes: params[3], image_data: params[5] }); return [{}]; }
    if (s.startsWith("UPDATE receiving_payable_bills SET ocr_status = 'queued', read_keep_date")) { Object.assign(bills.get(params[2]), { ocr_status: 'queued', read_keep_date: params[0], read_auto_save: params[1], ocr_claim: null, ocr_attempts: 0 }); return [{}]; }
    if (s.startsWith("UPDATE receiving_payable_bills SET ocr_status = 'reading', ocr_claim = ?")) {
      const next = [...bills.values()].filter(b => b.status !== 'void' && b.ocr_status === 'queued').sort((a, b) => a.id - b.id)[0];
      if (!next) return [{ affectedRows: 0 }];
      Object.assign(next, { ocr_status: 'reading', ocr_claim: params[0], ocr_attempts: (next.ocr_attempts || 0) + 1 }); return [{ affectedRows: 1 }];
    }
    if (s.includes('FROM receiving_payable_bills b WHERE b.ocr_claim = ?')) return [[...bills.values()].filter(b => b.ocr_claim === params[0]).map(view)];
    if (s.includes('FROM receiving_payable_bills b WHERE b.id = ?')) { const b = bills.get(Number(params[0])); return [b ? [view(b)] : []]; }
    if (s.startsWith('SELECT page_no, mime_type')) return [images.filter(i => i.bill_id === params[0])];
    if (s.startsWith('SELECT id, page_no FROM receiving_payable_bill_images')) return [images.filter(i => i.bill_id === params[0])];
    if (s.startsWith('SELECT supplier_key, supplier_name, shop_name_read FROM receiving_payable_bills')) return [[...bills.values()].filter(b => b.status === 'saved' && b.supplier_key !== 'none' && b.shop_name_read)];
    if (s.startsWith('SELECT supplier_key, name, code, inactive FROM')) return [CATALOG.map(row => ({ ...row, code: null, inactive: 0 }))];
    if (s.startsWith('UPDATE receiving_payable_bills SET supplier_key = ?, supplier_name = ?')) { Object.assign(bills.get(params[2]), { supplier_key: params[0], supplier_name: params[1] }); return [{}]; }
    if (s.startsWith('SELECT name FROM supplier_masters WHERE id = ?')) { const shop = CATALOG.find(row => row.supplier_key === `sm:${params[0]}`); return [shop ? [{ name: shop.name }] : []]; }
    if (s.startsWith('UPDATE receiving_payable_bills SET doc_ref = ?, doc_date = ?, period = ?, subtotal')) {
      Object.assign(bills.get(params.at(-1)), { doc_ref: params[0], doc_date: params[1], period: params[2], total: params[6], total_source: params[7], shop_name_read: params[8], warnings_json: params[11], ocr_status: 'done', status: params[13], ocr_claim: null });
      return [{}];
    }
    if (s.startsWith('UPDATE receiving_payable_bills SET doc_ref = ?, doc_date = ?, period = ?, total = ?')) {
      Object.assign(bills.get(params.at(-1)), { doc_ref: params[0], doc_date: params[1], period: params[2], total: params[3], status: params[6], warnings_json: params[7] }); return [{}];
    }
    if (s.startsWith('SELECT id, doc_ref,') || s.startsWith('SELECT DISTINCT b.id, b.status') || s.includes('FROM receiving_documents')) return [[]];
    if (s.startsWith('UPDATE receiving_payable_bills SET ocr_status = ?, ocr_claim = NULL, ocr_error = ?')) { Object.assign(bills.get(params[2]), { ocr_status: params[0], ocr_claim: null, ocr_error: params[1] }); return [{}]; }
    // คิวแจ้งผลทาง LINE (iMac พิมพ์ตอบ)
    if (s.startsWith('INSERT IGNORE INTO receiving_payable_line_notices')) {
      if ([...notices.values()].some(n => n.bill_id === params[0])) return [{ affectedRows: 0 }];
      const id = notices.size + 1; notices.set(id, { id, bill_id: params[0], line_message_id: params[1], text: params[2], status: 'pending', claim: null, attempts: 0, error: null }); return [{ affectedRows: 1 }];
    }
    if (s.startsWith("UPDATE receiving_payable_line_notices SET status = 'claimed'")) {
      const take = Number(/LIMIT (\d+)/.exec(s)[1]);
      const list = [...notices.values()].filter(n => n.status === 'pending' || (n.status === 'claimed' && n.stale)).slice(0, take);
      for (const n of list) Object.assign(n, { status: 'claimed', claim: params[0], stale: false, attempts: n.attempts + 1 });
      return [{ affectedRows: list.length }];
    }
    if (s.startsWith('SELECT id, bill_id, line_message_id, text, attempts FROM receiving_payable_line_notices WHERE claim = ?')) return [[...notices.values()].filter(n => n.claim === params[0])];
    if (s.startsWith('SELECT id, attempts FROM receiving_payable_line_notices')) { const n = notices.get(params[0]); return [n && n.claim === params[1] && n.status === params[2] ? [n] : []]; }
    if (s.startsWith('UPDATE receiving_payable_line_notices SET status = ?, claim = NULL')) { Object.assign(notices.get(params[2]), { status: params[0], claim: null, error: params[1] }); return [{}]; }
    if (s.startsWith('SELECT status, COUNT(*) AS n FROM receiving_payable_line_notices')) {
      const counts = {}; for (const n of notices.values()) counts[n.status] = (counts[n.status] || 0) + 1;
      return [Object.entries(counts).map(([status, n]) => ({ status, n }))];
    }
    throw new Error(`fake db: unexpected SQL ${s.slice(0, 90)}`);
  } };
  return db;
}
const CONFIG = { enabled: true, linkEnabled: true, origin: 'https://market.example', secret: 's', token: 't', allowedLoginIds: ['Ulogin-owner', 'Ulogin'] };
function fakeApi({ image = { buffer: Buffer.from('jpeg-bytes'), mime: 'image/jpeg' } } = {}) {
  const replies = [];
  return { replies, async reply(token, messages) { replies.push({ token, messages }); }, async linkToken(userId) { return `LT${userId}xxxxxxxx`; }, async content() { if (image instanceof Error) throw image; return image; } };
}
const message = (id, extra = {}, userId = 'Uaccount') => ({ type: 'message', replyToken: `r${id}`, source: { type: 'user', userId }, message: { id: String(id), type: 'image', contentProvider: { type: 'line' }, ...extra } });

test('LINE OA: a stranger gets the one-time "verify" button; a linked LINE Login on the list can send, off the list cannot', async () => {
  const db = fakeDb(); const api = fakeApi();
  assert.deepEqual(await handleLineEvents(db, [message(100)], { api, config: CONFIG, now: NOW }), ['need-link']);
  const button = api.replies[0].messages[0];
  assert.equal(button.type, 'template'); assert.equal(button.template.actions[0].uri, 'https://market.example/api/payables/line/link?t=LTUaccountxxxxxxxx');
  assert.equal(db.bills.size, 0, 'nothing saved before linking');

  const nonce = await model.createLineLinkNonce(db, { loginUserId: 'Ulogin-owner', displayName: 'Namo' });
  assert.match(nonce, /^[A-Za-z0-9_-]{43}$/);
  const link = nonce => ({ type: 'accountLink', replyToken: 'rl', source: { type: 'user', userId: 'Uaccount' }, link: { result: 'ok', nonce } });
  assert.deepEqual(await handleLineEvents(db, [link('made-up-nonce-0000000000')], { api, config: CONFIG, now: NOW }), ['link-failed']);
  assert.deepEqual(await handleLineEvents(db, [link(nonce)], { api, config: CONFIG, now: NOW }), ['linked']);
  assert.equal(api.replies.at(-1).messages[0].text, LINE_TEXT.linked);
  assert.equal(db.users.get('Uaccount').login_user_id, 'Ulogin-owner');
  assert.deepEqual(await handleLineEvents(db, [link(nonce)], { api, config: CONFIG, now: NOW }), ['link-failed'], 'a nonce works once');
  assert.deepEqual(await handleLineEvents(db, [message(102)], { api, config: CONFIG, now: NOW }), ['bill']);
  // เอาออกจากรายชื่อแล้ว = ส่งไม่ได้แม้เคยผูกไว้
  assert.deepEqual(await handleLineEvents(db, [message(103)], { api, config: { ...CONFIG, allowedLoginIds: ['Ulogin'] }, now: NOW }), ['need-link']);
  const off = fakeApi();
  assert.deepEqual(await handleLineEvents(db, [message(101, {}, 'Uother')], { api: off, config: { ...CONFIG, linkEnabled: false }, now: NOW }), ['need-link']);
  assert.equal(off.replies[0].messages[0].text, LINE_TEXT.notReady);
});

test('LINE OA: every photo = one bill with no shop yet, queued for the iMac reader; sets answer once; repeats and groups ignored', async () => {
  const db = fakeDb(); const api = fakeApi();
  db.users.set('Uaccount', { line_user_id: 'Uaccount', login_user_id: 'Ulogin', display_name: 'นุ่น', status: 'active' });
  assert.deepEqual(await handleLineEvents(db, [message(200)], { api, config: CONFIG, now: NOW }), ['bill']);
  const bill = db.bills.get(1);
  assert.equal(bill.supplier_key, 'none'); assert.equal(bill.supplier_name, 'รอระบุร้าน'); assert.equal(bill.created_by_name, 'LINE · นุ่น');
  assert.equal(bill.doc_date, '2026-12-14'); assert.equal(bill.ocr_status, 'queued'); assert.equal(bill.read_keep_date, 0, 'the bill date wins'); assert.equal(bill.read_auto_save, 1);
  assert.equal(db.images[0].mime_type, 'image/jpeg'); assert.equal(api.replies.at(-1).messages[0].text, 'รับบิลแล้ว ✓');

  const before = api.replies.length;
  assert.deepEqual(await handleLineEvents(db, [message(200)], { api, config: CONFIG, now: NOW }), ['duplicate'], 'LINE redelivery');
  assert.equal(api.replies.length, before);
  const set = await handleLineEvents(db, [message(201, { imageSet: { id: 'S', index: 1, total: 2 } }), message(202, { imageSet: { id: 'S', index: 2, total: 2 } })], { api, config: CONFIG, now: NOW });
  assert.deepEqual(set, ['bill', 'bill']); assert.equal(db.bills.size, 3, '1 photo = 1 bill');
  assert.equal(api.replies.length, before + 1); assert.equal(api.replies.at(-1).messages[0].text, 'รับบิลแล้ว 2 ใบ ✓');

  assert.deepEqual(await handleLineEvents(db, [{ type: 'message', replyToken: 'g', source: { type: 'group', groupId: 'G', userId: 'Uaccount' }, message: { id: '300', type: 'image' } }], { api, config: CONFIG, now: NOW }), ['ignored']);
  assert.deepEqual(await handleLineEvents(db, [message(301, { type: 'text', text: 'สวัสดี' })], { api, config: CONFIG, now: NOW }), ['hint']);
  assert.equal(api.replies.at(-1).messages[0].text, LINE_TEXT.ready);
  const big = fakeApi({ image: Object.assign(new Error('big'), { tooBig: true }) });
  assert.deepEqual(await handleLineEvents(db, [message(302)], { api: big, config: CONFIG, now: NOW }), ['download-failed']);
  assert.equal(big.replies[0].messages[0].text, LINE_TEXT.tooBig);
  await assert.rejects(model.createLineBill(db, { sender: { display_name: 'x' }, messageId: '303', image: { buffer: Buffer.from('x'), mime: 'application/pdf' }, now: NOW }), /รูปภาพ/);
});

test('LINE bills: the reader is told to read the shop; a known shop saves itself, an unknown one waits for the person to pick', async () => {
  const db = fakeDb(); const api = fakeApi();
  db.users.set('Uaccount', { line_user_id: 'Uaccount', login_user_id: 'Ulogin', display_name: 'นุ่น', status: 'active' });
  await handleLineEvents(db, [message(400), message(401)], { api, config: CONFIG, now: NOW });
  const read = async analysis => {
    const { task } = await model.runnerClaim(db, { now: NOW });
    assert.match(task.prompt, /ผู้ใช้ไม่ได้เลือก \(ส่งมาทาง LINE\) ให้อ่านชื่อร้าน/); assert.doesNotMatch(task.prompt, /ร้านตามที่ผู้ใช้เลือก/);
    return model.runnerResult(db, { id: String(task.bill_id), body: { claim: task.claim, analysis, model: 'claude' }, now: NOW });
  };
  const known = await read({ doc_kind: 'bill', supplier_name: 'แพปลาภูเก็ต', doc_ref: '06052210', doc_date: '2026-12-12', total: 3060, lines: [{ bill_text: 'กุ้งขาว', amount: 3060 }] });
  assert.equal(known.supplier_key, 'sm:8'); assert.match(known.supplier_name, /แพปลาภูเก็ต/); assert.equal(known.status, 'saved', 'clean + known shop = saved by itself');
  assert.equal(known.doc_date, '2026-12-12'); assert.equal(known.period, '2026-12'); assert.equal(known.source, 'line');

  const unknown = await read({ doc_kind: 'bill', supplier_name: 'ป้าศรี ผักสด', doc_ref: '87', doc_date: '2026-12-14', total: 845, lines: [{ bill_text: 'หอมแดง', amount: 845 }] });
  assert.equal(unknown.supplier_key, 'none'); assert.equal(unknown.status, 'draft'); assert.deepEqual(unknown.warnings.map(w => w.code), ['NO_SHOP']);
  await assert.rejects(model.updateBill(db, { id: String(unknown.id), body: { total: 845, doc_date: '2026-12-14', status: 'saved' }, now: NOW }), /เลือกร้านก่อนบันทึก/);
  const picked = await model.updateBill(db, { id: String(unknown.id), body: { supplier_key: 'sm:29', total: 845, doc_date: '2026-12-14', status: 'saved' }, now: NOW });
  assert.equal(picked.supplier_key, 'sm:29'); assert.equal(picked.supplier_name, 'ตลาดสด'); assert.equal(picked.status, 'saved'); assert.deepEqual(picked.warnings, []);

  // ครั้งต่อไปที่ AI อ่านชื่อเดิม ระบบจำร้านที่คนเลือก
  await handleLineEvents(db, [message(402)], { api, config: CONFIG, now: NOW });
  const again = await read({ doc_kind: 'bill', supplier_name: 'ป้าศรี  ผักสด', doc_ref: '88', doc_date: '2026-12-14', total: 300, lines: [{ bill_text: 'พริก', amount: 300 }] });
  assert.equal(again.supplier_key, 'sm:29'); assert.equal(again.status, 'saved');
});

test('LINE webhook route: signed by the channel secret only; unset = 503; answers LINE at once', async () => {
  const app = express();
  const results = [];
  app.use('/hook', express.raw({ type: '*/*' }), lineWebhook({ db: fakeDb(), getConfig: () => CONFIG, fetchImpl: async () => new Response('{}'), onDone: r => results.push(r) }));
  const body = JSON.stringify({ destination: 'U', events: [] });
  const sign = text => crypto.createHmac('sha256', 's').update(text).digest('base64');
  assert.equal((await expressRequest(app, '/hook', { method: 'POST', headers: { 'content-type': 'application/json', 'x-line-signature': 'bad' }, body })).status, 401);
  assert.equal((await expressRequest(app, '/hook', { method: 'POST', headers: { 'content-type': 'application/json', 'x-line-signature': sign(body) }, body })).status, 200, 'LINE "Verify" sends no events');
  assert.equal(verifySignature(Buffer.from(body), sign(body), 's'), true); assert.equal(verifySignature(Buffer.from(body), sign(body), 'other'), false);
  const off = express(); off.use('/hook', express.raw({ type: '*/*' }), lineWebhook({ getConfig: () => ({ enabled: false }) }));
  assert.equal((await expressRequest(off, '/hook', { method: 'POST', headers: { 'content-type': 'application/json' }, body })).status, 503);
  assert.equal(lineConfig({}).enabled, false);
  const login = { PAYABLES_LINE_CHANNEL_SECRET: 'a', PAYABLES_LINE_CHANNEL_ACCESS_TOKEN: 'b', LINE_LOGIN_CHANNEL_ID: '1', LINE_LOGIN_CHANNEL_SECRET: 'c',
    LINE_LOGIN_REDIRECT_URI: 'https://m.example/api/auth/line/callback', JWT_SECRET: 'j' };
  assert.equal(lineConfig(login).linkEnabled, false, 'nobody on the list = nobody can link');
  assert.deepEqual(lineConfig({ ...login, SUPER_ADMIN_LINE_USER_IDS: 'Uowner' }).allowedLoginIds, ['Uowner'], 'the owner (Super Admin LINE) by default');
  assert.equal(lineConfig({ ...login, SUPER_ADMIN_LINE_USER_IDS: 'Uowner' }).linkEnabled, true, 'reuses the LINE Login of HRMS / Super Admin');
  assert.deepEqual(lineConfig({ ...login, SUPER_ADMIN_LINE_USER_IDS: 'Uowner', PAYABLES_LINE_ALLOWED_LOGIN_IDS: 'U1, U2' }).allowedLoginIds, ['U1', 'U2'], 'more people later by variable');
});

// เจ้าของ 14 ธ.ค. 69: "ยืนยันตัวครั้งแรกครั้งเดียว ไม่ต้องใส่ pin เอาเป็นผมแค่คนเดียวก่อนครับ"
test('LINE link: the chat button goes straight to LINE Login (no PIN); only listed LINE accounts get the account-link nonce', async () => {
  const env = { PAYABLES_LINE_CHANNEL_SECRET: 'a', PAYABLES_LINE_CHANNEL_ACCESS_TOKEN: 'b', LINE_LOGIN_CHANNEL_ID: '2003', LINE_LOGIN_CHANNEL_SECRET: 'c',
    LINE_LOGIN_REDIRECT_URI: 'https://m.example/api/auth/line/callback', JWT_SECRET: 'test-secret', SUPER_ADMIN_LINE_USER_IDS: 'Uowner' };
  const saved = { ...process.env }; Object.assign(process.env, env, { NODE_ENV: 'test' }); delete process.env.LINE_STATE_SECRET; delete process.env.PAYABLES_LINE_ALLOWED_LOGIN_IDS;
  try {
    const app = express(); app.use('/api/payables', payablesRoutes);
    const open = t => expressRequest(app, `/api/payables/line/link?t=${encodeURIComponent(t)}`);
    const bad = await open('short');
    assert.equal(bad.status, 302); assert.match(bad.headers.get('location'), /^\/payables\/line-link\?error=/);
    const ok = await open('LinkToken123456');
    assert.equal(ok.status, 302);
    const authorize = new URL(ok.headers.get('location'));
    assert.equal(`${authorize.origin}${authorize.pathname}`, 'https://access.line.me/oauth2/v2.1/authorize'); assert.equal(authorize.searchParams.get('client_id'), '2003');
    assert.equal(authorize.searchParams.get('redirect_uri'), env.LINE_LOGIN_REDIRECT_URI);
    const state = authorize.searchParams.get('state'); assert.equal(isPayablesLineState(state), true);
    const cookie = ok.headers.get('set-cookie'); assert.match(cookie, /market_line_nonce=[a-f0-9]{32}; Path=\/api\/auth\/line; HttpOnly/);

    const db = fakeDb();
    const redirect = async (query, cookieHeader, userId = 'Uowner') => { let to = ''; await payablesLineCallback({ query, headers: { cookie: cookieHeader } }, { redirect: value => { to = value; } }, {
      db, config: lineConfig(), fetchImpl: async target => new Response(JSON.stringify(String(target).includes('token') ? { access_token: 'x' } : { userId, displayName: 'Namo' })) }); return to; };
    const nonceCookie = cookie.split(';')[0];
    assert.match(await redirect({ state, code: 'c' }, 'market_line_nonce=other00000000000000000000000000'), /^\/payables\/line-link\?error=/, 'another browser');
    const stranger = await redirect({ state, code: 'c' }, nonceCookie, 'Ustranger');
    assert.equal(new URL(stranger, 'https://m.example').searchParams.get('error'), 'บัญชี LINE นี้ยังไม่มีสิทธิ์ส่งบิล'); assert.equal(db.links.size, 0);
    const done = new URL(await redirect({ state, code: 'c' }, nonceCookie));
    assert.equal(`${done.origin}${done.pathname}`, 'https://access.line.me/dialog/bot/accountLink');
    assert.equal(done.searchParams.get('linkToken'), 'LinkToken123456');
    const linkNonce = done.searchParams.get('nonce'); assert.equal(db.links.get(linkNonce).login_user_id, 'Uowner');
    const other = new URL(linkStart(lineConfig(), 'x'.repeat(12)).url).searchParams.get('state'); assert.equal(isPayablesLineState(other), true);
    let passed = false; payablesLineCallbackGate({ query: { state: 'not-a-jwt' } }, {}, () => { passed = true; }); assert.equal(passed, true, 'Super Admin login untouched');
    assert.equal(isPayablesLineState('not-a-jwt'), false);
    assert.equal((await expressRequest(app, '/api/payables/line/link/start', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 401, 'no PIN route any more');
  } finally { process.env = saved; }
});

// ลองบิลจำลอง 14 ธ.ค. 69: "06052210" (ใบเสร็จ POS แพปลาภูเก็ต) ถูกตัวกรองกลางตัดเป็นเบอร์โทร → ไม่พบเลขที่บิล
test('payables bill numbers: all-digit numbers stay; phone / tax-id shapes do not; the reader result keeps them', async () => {
  const { payableRef } = await import('../src/models/payables-logic.js');
  for (const ref of ['06052210', '06051844', '1187', 'INV-0042', 'IV6912-0871', 'TN6912-0856', 1187]) assert.equal(payableRef(ref), String(ref), String(ref));
  for (const ref of ['0812345678', '081-234-5678', '053123456', '053-123-456', '66812345678', '0505543773131', 'เลขที่ 12', '', null, '12 34 56 78 90 12 34']) assert.equal(payableRef(ref), ref === '12 34 56 78 90 12 34' ? ref : null, String(ref));
  const db = fakeDb(); const api = fakeApi();
  db.users.set('Uaccount', { line_user_id: 'Uaccount', login_user_id: 'Ulogin', display_name: 'นุ่น', status: 'active' });
  await handleLineEvents(db, [message(500)], { api, config: CONFIG, now: NOW });
  const { task } = await model.runnerClaim(db, { now: NOW });
  const done = await model.runnerResult(db, { id: String(task.bill_id), body: { claim: task.claim, model: 'claude',
    analysis: { doc_kind: 'bill', supplier_name: 'แพปลาภูเก็ต', doc_ref: '06052210', doc_date: '2026-12-12', total: 3060, lines: [{ bill_text: 'กุ้งขาว', amount: 3060 }] } }, now: NOW });
  assert.equal(done.doc_ref, '06052210'); assert.deepEqual(done.warnings, []); assert.equal(done.status, 'saved');
});

// เจ้าของ 14 ธ.ค. 69: "ผมอยากให้ออกแบบการส่งข้อความกลับมาเลยแบบสั้น" · "ใส่ชื่อซัพพลายเออร์สั้นๆ และวันที่รับสินค้ากำกับ" · "การตอบไลน์ใช้ imac ตอบเอา"
test('LINE notice text: one short line — short shop · bill date · total; ✓ saved, ⚠ needs a look', () => {
  assert.equal(shortShopName('บจก.จันทิราฟู้ดแอนด์ซัพพลาย จำกัด (แพปลาภูเก็ต)'), 'แพปลาภูเก็ต');
  assert.equal(shortShopName('บริษัท ไทยน้ำทิพย์ คอมเมอร์เชียล จำกัด'), 'ไทยน้ำทิพย์ คอมเมอร์เชียล');
  assert.equal(shortShopName('บจก.ไทยน้ำทิพย์ คอร์เปอเรชั่น จำกัด (มหาชัน)'), 'ไทยน้ำทิพย์ คอร์เปอเรชั่น');
  assert.equal(shortShopName('Asiamart | เอเซียเกษตรรุ่งวิไล ขายส่งสินค้าอุปโภค '), 'Asiamart');
  assert.equal(shortShopName('เจ๊แวววาไก่สด'), 'เจ๊แวววาไก่สด');
  assert.equal(shortShopName('ก'.repeat(40)).length, 30);
  const base = { supplier_key: 'sm:8', supplier_name: 'บจก.จันทิราฟู้ดแอนด์ซัพพลาย จำกัด (แพปลาภูเก็ต)', doc_date: '2026-12-14', total: 4329.6 };
  assert.equal(lineNoticeText({ ...base, status: 'saved', warnings: [] }), '✓ แพปลาภูเก็ต · 14 ธ.ค. · 4,329.60');
  assert.equal(lineNoticeText({ ...base, status: 'draft', total: 1157.8, warnings: [{ code: 'DUPLICATE' }] }), '⚠ แพปลาภูเก็ต · 14 ธ.ค. · 1,157.80 · ซ้ำ');
  assert.equal(lineNoticeText({ ...base, supplier_key: 'none', supplier_name: 'รอระบุร้าน', status: 'draft', total: 1000, warnings: [{ code: 'NO_SHOP' }] }), '⚠ ไม่รู้ร้าน · 14 ธ.ค. · 1,000.00');
  assert.equal(lineNoticeText({ ...base, status: 'draft', total: null, warnings: [{ code: 'NO_TOTAL' }] }), '⚠ แพปลาภูเก็ต · 14 ธ.ค. · ไม่เห็นยอด');
  assert.equal(lineNoticeText({ ...base, status: 'draft', warnings: [{ code: 'NO_REF' }, { code: 'SUM_MISMATCH' }] }), '⚠ แพปลาภูเก็ต · 14 ธ.ค. · 4,329.60 · ยอดไม่ตรง');
  assert.equal(lineNoticeText({ ocr_status: 'failed' }), '✕ อ่านไม่ได้ · ตรวจในหน้าวางบิล');
});

test('LINE notice queue: LINE bills read by the iMac queue one line each for the iMac to type; app bills never; sent once; iMac down = stays queued', async () => {
  const db = fakeDb(); const api = fakeApi();
  db.users.set('Uaccount', { line_user_id: 'Uaccount', login_user_id: 'Ulogin', display_name: 'Namo', status: 'active' });
  await handleLineEvents(db, [message(500), message(501), message(502)], { api, config: CONFIG, now: NOW });
  assert.ok(api.replies.every(r => r.messages.every(m => m.text === 'รับบิลแล้ว ✓')), 'the free reply only says "received"');
  const read = async analysis => {
    const { task } = await model.runnerClaim(db, { now: NOW });
    return model.runnerResult(db, { id: String(task.bill_id), body: { claim: task.claim, analysis, model: 'claude' }, now: NOW });
  };
  await read({ doc_kind: 'bill', supplier_name: 'แพปลาภูเก็ต', doc_ref: '06052210', doc_date: '2026-12-12', total: 3060, lines: [{ bill_text: 'กุ้งขาว', amount: 3060 }] });
  await read({ doc_kind: 'bill', supplier_name: 'ป้าศรี ผักสด', doc_ref: '87', doc_date: '2026-12-14', total: 845, lines: [{ bill_text: 'หอมแดง', amount: 845 }] });
  // อ่านไม่ได้ครบ 3 ครั้ง = แจ้ง "อ่านไม่ได้"
  for (let i = 0; i < 3; i++) {
    const { task } = await model.runnerClaim(db, { now: NOW });
    await model.runnerFail(db, { id: String(task.bill_id), body: { claim: task.claim, error: 'claude exit 1' } });
  }
  assert.deepEqual([...db.notices.values()].map(n => [n.line_message_id, n.text]), [
    ['500', '✓ แพปลาภูเก็ต · 12 ธ.ค. · 3,060.00'],
    ['501', '⚠ ไม่รู้ร้าน · 14 ธ.ค. · 845.00'],
    ['502', '✕ อ่านไม่ได้ · ตรวจในหน้าวางบิล'],
  ]);
  assert.equal(api.replies.length, 3, 'only the 3 instant "received" replies; results never go out by LINE API (no push, no late reply)');

  // บิลจากหน้าวางบิลเดิมไม่แจ้งทาง LINE
  db.bills.set(99, { id: 99, supplier_key: 'sm:8', supplier_name: 'แพปลาภูเก็ต', period: '2026-12', status: 'draft', doc_date: '2026-12-14', source: 'app', line_message_id: null, ocr_status: 'queued', read_keep_date: 0, read_auto_save: 1 });
  db.images.push({ id: 99, bill_id: 99, page_no: 1, mime_type: 'image/jpeg', image_data: Buffer.from('x') });
  await read({ doc_kind: 'bill', supplier_name: 'แพปลาภูเก็ต', doc_ref: '9', doc_date: '2026-12-14', total: 10, lines: [{ bill_text: 'x', amount: 10 }] });
  assert.equal(db.notices.size, 3);

  // iMac รับคิว → ส่งได้ 1 / LINE ให้รอ 1 (กลับเข้าคิว) / ส่งไม่ได้ 1 (ค้างไว้ให้เห็น)
  const first = await claimLineNotices(db, { limit: 5 });
  assert.equal(first.notices.length, 3); assert.equal(first.notices[0].text, '✓ แพปลาภูเก็ต · 12 ธ.ค. · 3,060.00');
  assert.deepEqual((await claimLineNotices(db)).notices, [], 'claimed items are not handed out twice');
  await assert.rejects(lineNoticeResult(db, { id: first.notices[0].id, body: { claim: 'wrong', sent: true } }), /ไม่พบงานที่รับไว้/);
  assert.equal((await lineNoticeResult(db, { id: first.notices[0].id, body: { claim: first.claim, sent: true } })).status, 'sent');
  assert.equal((await lineNoticeResult(db, { id: first.notices[1].id, body: { claim: first.claim, sent: false, retry: true, error: 'รอก่อน' } })).status, 'pending');
  assert.equal((await lineNoticeResult(db, { id: first.notices[2].id, body: { claim: first.claim, sent: false, error: 'ไม่พบห้องแชท' } })).status, 'failed');
  assert.deepEqual(await lineNoticeStatus(db), { sent: 1, pending: 1, failed: 1 });
  // iMac ค้างหลังรับคิว: เกิน 10 นาทีแจกใหม่
  const again = await claimLineNotices(db);
  assert.deepEqual(again.notices.map(n => n.line_message_id), ['501']);
  db.notices.get(again.notices[0].id).stale = true;
  assert.deepEqual((await claimLineNotices(db)).notices.map(n => n.line_message_id), ['501'], 'a stuck claim is handed out again, not lost');
  // ลองใหม่ได้จำกัดครั้ง แล้วค้างเป็น "ส่งไม่ได้"
  const stuck = db.notices.get(again.notices[0].id);
  Object.assign(stuck, { status: 'pending', claim: null, attempts: NOTICE_MAX_ATTEMPTS - 1 });
  const last = await claimLineNotices(db);
  assert.equal((await lineNoticeResult(db, { id: stuck.id, body: { claim: last.claim, retry: true, error: 'รอก่อน' } })).status, 'failed');
});

test('LINE notice routes: only the iMac runner token; claim and result over HTTP', async () => {
  const app = express(); app.use('/api/payables', payablesRoutes);
  const before = process.env.PAYABLES_RUNNER_TOKEN;
  delete process.env.PAYABLES_RUNNER_TOKEN;
  const off = await expressRequest(app, '/api/payables/runner/line-notices/claim', { method: 'POST', headers: { authorization: 'Bearer x'.padEnd(40, 'x') } });
  assert.equal(off.status, 503);
  process.env.PAYABLES_RUNNER_TOKEN = 'r'.repeat(32);
  const wrong = await expressRequest(app, '/api/payables/runner/line-notices/claim', { method: 'POST', headers: { authorization: `Bearer ${'w'.repeat(32)}` } });
  assert.equal(wrong.status, 401);
  if (before === undefined) delete process.env.PAYABLES_RUNNER_TOKEN; else process.env.PAYABLES_RUNNER_TOKEN = before;
});
