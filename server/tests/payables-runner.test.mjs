import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AgentUnavailableError, extractJsonObject, imageInstruction, pageFiles, parseArgs, processTask, settingsFrom, toAnyOfSchema } from '../scripts/payables-ai-runner.mjs';

// ตัวอ่านบน iMac (เจ้าของ 11 ธ.ค. 69 "ให้ใช้ของเครื่อง imac แบบรายเดือน"): ทดสอบโดยไม่เรียก AI จริง
test('payables runner: settings default to Production and Claude every 60 s; schema/JSON helpers match the Bill Capture runner', () => {
  const settings = settingsFrom(parseArgs(['run', '--agent', 'codex', '--max=3']).flags, {});
  assert.equal(settings.server, 'https://market-order-app-production.up.railway.app'); assert.equal(settings.agent, 'codex'); assert.equal(settings.max, 3);
  assert.equal(settingsFrom({}, {}).agent, 'claude'); assert.equal(settingsFrom({}, {}).interval, 60);
  assert.deepEqual(toAnyOfSchema({ type: 'object', properties: { total: { type: ['number', 'null'] } } }), { type: 'object', properties: { total: { anyOf: [{ type: 'number' }, { type: 'null' }] } } });
  assert.deepEqual(extractJsonObject('ok ```json\n{"total": 5}\n```'), { total: 5 });
  const files = pageFiles({ pages: [{ page_no: 1, file_extension: '.jpg' }, { page_no: 2, file_extension: '.png' }] });
  assert.deepEqual(files, ['page-1.jpg', 'page-2.png']); assert.match(imageInstruction(files), /\.\/page-1\.jpg, \.\/page-2\.png/);
});

test('payables runner: downloads every page, sends the answer, and cleans the folder; an unavailable agent releases the bill', async () => {
  // ที่เก็บชั่วคราวอยู่ในโฟลเดอร์โปรเจกต์ (บน SSD ตอนรัน fastcheck) ไม่ใช่ temp ของเครื่อง
  const base = fileURLToPath(new URL('../.test-tmp/', import.meta.url));
  await fs.mkdir(base, { recursive: true });
  const workDir = await fs.mkdtemp(path.join(base, 'payables-runner-'));
  const calls = []; const logs = [];
  const call = async (method, route, body, options) => { calls.push([method, route, body?.claim, body?.analysis?.total]); return options?.raw ? Buffer.from('img') : { total: 500, status: 'saved' }; };
  const task = { bill_id: 9, claim: 'abcdef123456', supplier_name: 'ร้าน', prompt: 'p', schema: {}, pages: [{ page_no: 1, path: '/p1' }, { page_no: 2, path: '/p2' }] };
  let seen;
  const agents = { claude: async ({ dir, files }) => { seen = await Promise.all(files.map(file => fs.readFile(path.join(dir, file), 'utf8'))); return { total: 500 }; } };
  assert.equal(await processTask({ call, task, settings: { workDir, agent: 'claude', model: '' }, log: async m => logs.push(m), agents }), 'done');
  assert.deepEqual(seen, ['img', 'img']);
  assert.deepEqual(calls.map(c => c.slice(0, 2)), [['GET', '/p1'], ['GET', '/p2'], ['POST', '/api/payables/runner/bills/9/result']]);
  assert.deepEqual(await fs.readdir(path.join(workDir, 'items')), [], 'bill photos are removed after reading');
  calls.length = 0;
  const quota = { claude: async () => { throw new AgentUnavailableError('usage limit'); } };
  assert.equal(await processTask({ call, task, settings: { workDir, agent: 'claude' }, log: async () => {}, agents: quota }), 'stop', 'quota/login stops the round');
  assert.equal(calls.at(-1)[1], '/api/payables/runner/bills/9/release');
  const broken = { claude: async () => { throw new Error('claude exit 1'); } };
  assert.equal(await processTask({ call, task, settings: { workDir, agent: 'claude' }, log: async () => {}, agents: broken }), 'failed');
  assert.equal(calls.at(-1)[1], '/api/payables/runner/bills/9/fail');
  await fs.rm(workDir, { recursive: true, force: true });
});
