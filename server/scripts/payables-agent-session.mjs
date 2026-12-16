#!/usr/bin/env node
// ขอ session ทดสอบของ Claude ในวางบิลเจ้าหนี้ (เจ้าของสั่ง 15 ธ.ค. 2569 "ทำทางเข้าระบบที่เป็น Claude โดยตรง ไว้ใช้ทดสอบ")
// อ่าน token จากไฟล์ (PAYABLES_AGENT_TOKEN_FILE, ค่าเริ่มต้น ~/.config/payables-agent/token สิทธิ์ 600) → POST /api/payables/agent/session
// พิมพ์เฉพาะ session token ทาง stdout (ใช้ใส่ header X-Payables-Token หรือ sessionStorage 'payables_token') ข้อผิดพลาดออก stderr
// ไม่พิมพ์ token ของไฟล์ไม่ว่ากรณีใด · ไม่พึ่ง npm package
// session นี้แก้บิลจริงได้ (16 ธ.ค. 2569) แต่ทุกคำขอเขียนบิลจริงต้องมี header X-Payables-Agent-Reason: encodeURIComponent('เหตุผล 3–200 ตัว')
// และลงประวัติบิลที่คนบัญชีเห็น · บิลทดสอบไม่ต้องมีเหตุผล
//
//   node payables-agent-session.mjs https://<host>          # หรือตั้ง PAYABLES_BASE_URL
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEFAULT_TOKEN_FILE = path.join(os.homedir(), '.config', 'payables-agent', 'token');

// ไฟล์ที่คนอื่นในเครื่องอ่านได้ = ไม่ใช้ (token อาจรั่วไปแล้ว)
export async function readAgentToken(file = DEFAULT_TOKEN_FILE) {
  const stat = await fs.stat(file).catch(() => null);
  if (!stat?.isFile()) throw new Error(`ไม่พบไฟล์ token: ${file}`);
  if (stat.mode & 0o077) throw new Error(`ไฟล์ token ต้องอ่านได้เฉพาะเจ้าของ (ตอนนี้ ${(stat.mode & 0o777).toString(8)}) แก้ด้วย chmod 600 ${file}`);
  const token = (await fs.readFile(file, 'utf8')).trim();
  if (token.length < 32) throw new Error('token ในไฟล์สั้นกว่า 32 ตัว');
  return token;
}

// http ใช้ได้เฉพาะเครื่องตัวเอง (กัน token วิ่งผ่านเน็ตแบบไม่เข้ารหัส); ห้ามตาม redirect (ไม่ให้ header ไปเครื่องอื่น)
export function sessionUrl(base) {
  let url;
  try { url = new URL(String(base || '')); } catch { throw new Error('ใส่ที่อยู่เซิร์ฟเวอร์ เช่น https://example.up.railway.app (argv หรือ PAYABLES_BASE_URL)'); }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) throw new Error('ต้องเป็น https (http ใช้ได้เฉพาะ localhost)');
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}/api/payables/agent/session`;
}

export async function requestSession(base, token, fetchImpl = fetch) {
  const response = await fetchImpl(sessionUrl(base), { method: 'POST', redirect: 'error', headers: { authorization: `Bearer ${token}`, accept: 'application/json' } });
  let body = null;
  try { body = await response.json(); } catch { /* ไม่ใช่ JSON */ }
  if (!response.ok) throw new Error(`ขอ session ไม่สำเร็จ (HTTP ${response.status}${typeof body?.code === 'string' ? ` ${body.code.slice(0, 40)}` : ''})`);
  const session = body?.data?.token;
  if (typeof session !== 'string' || !session) throw new Error('เซิร์ฟเวอร์ไม่ได้ส่ง session กลับมา');
  return session;
}

export async function main(argv = process.argv.slice(2), env = process.env, out = process.stdout, fetchImpl = fetch) {
  const token = await readAgentToken(env.PAYABLES_AGENT_TOKEN_FILE || DEFAULT_TOKEN_FILE);
  out.write(`${await requestSession(argv[0] || env.PAYABLES_BASE_URL, token, fetchImpl)}\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    // ข้อความผิดพลาดสร้างเองทั้งหมด ไม่มี token; ข้อผิดพลาดเครือข่ายแสดงแค่ชื่อ
    process.stderr.write(`${error instanceof Error && !error.cause ? error.message : `เชื่อมต่อไม่สำเร็จ (${error?.name || 'Error'})`}\n`);
    process.exitCode = 1;
  });
}
