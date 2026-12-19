import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import * as ocrService from '../src/services/receiving-ocr.service.js';
import {
  MAX_IMAC_QUEUE,
  claimImacJob,
  failImacJob,
  imacJobPage,
  imacReaderStatus,
  imacReaderTimings,
  isImacReaderEnabled,
  readBillOnImac,
  resetImacReaderForTests,
  submitImacResult,
  toImagePage
} from '../src/services/receiving-imac-reader.js';
import receivingRunnerRoutes, { receivingRunnerToken } from '../src/routes/receiving-runner.routes.js';
import { codexArgs, processReceivingTask, settingsFrom, watchLoop } from '../scripts/receiving-ai-runner.mjs';
import { api } from '../scripts/payables-ai-runner.mjs';
import { createReceivingHarness, deltaActor, makeJpegDataUrl } from './helpers/receiving-fake-db.mjs';

// หน้ารับของอ่านบิลด้วย iMac (เจ้าของสั่ง 19 ธ.ค. 2569 "ทำเลย" + "ใช้ codex ในการอ่าน")
// ไม่เรียก AI จริงในเทสต์: ตัวอ่าน (Codex/Claude) เป็นของปลอม ส่วนคิว เส้นทาง HTTP และตัวเฝ้าบน iMac เป็นของจริง

const TOKEN = 'test-runner-token-abcdefghijklmnop';
const BILL = {
  doc_kind: 'bill', doc_title: 'ใบส่งของ', vendor: 'ร้านทดสอบ', supplier_name: 'ร้านทดสอบ', supplier_code: null, ship_to: null, addressee: null,
  doc_ref: 'INV-1', doc_date: '19/12/2569', subtotal: 120, discount: 0, vat: 0, total: 120, overall_confidence: 0.95, confidence: 0.95,
  lines: [{ line_no: 1, text: 'หมูสับ', bill_text: 'หมูสับ', item_code: null, suggested_product_name: null, suggestion_reason: null,
    quantity: 2, quantity_billed: 2, unit: 'กก.', unit_text: 'กก.', unit_price: 60, amount: 120, confidence: 0.95 }]
};
const withEnv = async (values, fn) => {
  const saved = Object.fromEntries(Object.keys(values).map(key => [key, process.env[key]]));
  for (const [key, value] of Object.entries(values)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  try { return await fn(); } finally {
    for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    resetImacReaderForTests();
  }
};
const page = (data = 'img') => ({ page_no: 1, mime: 'image/jpeg', data: Buffer.from(data) });
const settle = promise => promise.then(value => ({ value }), error => ({ error }));
const tmpBase = fileURLToPath(new URL('../.test-tmp/', import.meta.url));

test('imac reader: off unless RECEIVING_OCR_PROVIDER=imac; timings are clamped below the page and re-read limits', () => {
  assert.equal(isImacReaderEnabled({}), false);
  assert.equal(isImacReaderEnabled({ RECEIVING_OCR_PROVIDER: 'openai' }), false);
  assert.equal(isImacReaderEnabled({ RECEIVING_OCR_PROVIDER: ' iMac ' }), true);
  assert.deepEqual(imacReaderTimings({}), { pickupMs: 20000, timeoutMs: 110000 });
  assert.deepEqual(imacReaderTimings({ RECEIVING_IMAC_PICKUP_MS: '1', RECEIVING_IMAC_TIMEOUT_MS: '999999' }), { pickupMs: 3000, timeoutMs: 115000 });
  assert.deepEqual(toImagePage({ page_no: 2, image_data_url: 'data:image/png;base64,aGk=' }, 0), { page_no: 2, mime: 'image/png', data: Buffer.from('hi') });
  assert.deepEqual(toImagePage({ image_data: Buffer.from('x'), mime_type: 'image/webp' }, 3), { page_no: 4, mime: 'image/webp', data: Buffer.from('x') });
  assert.throws(() => toImagePage({ image_data_url: 'not-a-data-url' }, 0), { code: 'VALIDATION_FAILED' });
  assert.equal(receivingRunnerToken({}), '');
  assert.equal(receivingRunnerToken({ PAYABLES_RUNNER_TOKEN: TOKEN }), TOKEN);
  assert.equal(receivingRunnerToken({ RECEIVING_RUNNER_TOKEN: 'short', PAYABLES_RUNNER_TOKEN: TOKEN }), '');
});

test('imac reader: the staff request waits, the runner claims (long-poll), downloads pages and answers; the provider normalizes like OpenAI', async () => {
  await withEnv({ RECEIVING_OCR_PROVIDER: 'imac' }, async () => {
    const waiting = claimImacJob({ waitMs: 5000 });
    const reading = ocrService.extractBillWithVision({
      images: [{ page_no: 1, image_data_url: makeJpegDataUrl() }],
      document: { delivery_date: '2026-12-19' },
      expectedItems: [{ product_name: 'หมูสับ', unit_name: 'กก.', quantity_ordered: null, quantity_counted: '2.00' }],
      knownAliases: [{ bill_text: 'หมส', product_name: 'หมูสับ' }],
      apiKey: '', fetchImpl: () => { throw new Error('OpenAI must not be called'); }
    });
    const task = await waiting;
    assert.ok(task, 'the waiting runner is woken by the new job');
    assert.match(task.prompt, /คุณคือระบบอ่านบิลรับสินค้า/);
    assert.match(task.prompt, /อ่านบิลรับสินค้าทั้งหมด 1 หน้า/);
    assert.match(task.prompt, /expected_items/); assert.match(task.prompt, /known_aliases/);
    assert.deepEqual(task.schema, ocrService.BILL_OCR_JSON_SCHEMA.schema);
    assert.equal(task.pages.length, 1); assert.equal(task.pages[0].file_extension, '.jpg');
    assert.ok(task.deadline_ms > 100000 && task.deadline_ms <= 110000);
    assert.equal(imacReaderStatus().reading, 1);
    assert.equal(imacJobPage(task.job_id, 1).mime, 'image/jpeg');
    assert.throws(() => imacJobPage(task.job_id, 2), { code: 'NOT_FOUND' });
    assert.throws(() => submitImacResult(task.job_id, { analysis: BILL }), { code: 'CONFLICT' });
    assert.throws(() => failImacJob(task.job_id), { code: 'CONFLICT' });
    assert.throws(() => submitImacResult(task.job_id, { claim: 'wrong', analysis: BILL }), { code: 'CONFLICT' });
    assert.throws(() => submitImacResult(task.job_id, { claim: task.claim, analysis: [] }), { code: 'VALIDATION_FAILED' });
    assert.deepEqual(submitImacResult(task.job_id, { claim: task.claim, analysis: BILL, model: 'gpt-6.1-terra' }), { accepted: true });
    const result = await reading;
    assert.equal(result.model, 'imac:gpt-6.1-terra');
    assert.equal(result.total, 120);
    assert.equal(result.doc_date, '2026-12-19');
    assert.equal(result.lines.length, 1);
    assert.equal(imacReaderStatus().reading, 0);
    assert.throws(() => submitImacResult(task.job_id, { claim: task.claim, analysis: BILL }), { code: 'CONFLICT' }, 'a finished job cannot be answered twice');
  });
});

test('imac reader: no pickup, too slow, runner failure and a full queue all answer staff with OCR_UNAVAILABLE (never hang)', async () => {
  await withEnv({ RECEIVING_OCR_PROVIDER: 'imac' }, async () => {
    const noPickup = await settle(readBillOnImac({ prompt: 'p', schema: {}, pages: [page()], pickupMs: 20, timeoutMs: 5000 }));
    assert.equal(noPickup.error?.code, 'OCR_UNAVAILABLE'); assert.match(noPickup.error.message, /iMac/);

    const slow = settle(readBillOnImac({ prompt: 'p', schema: {}, pages: [page()], pickupMs: 5000, timeoutMs: 60 }));
    const slowTask = await claimImacJob();
    assert.ok(slowTask);
    const slowResult = await slow;
    assert.equal(slowResult.error?.code, 'OCR_UNAVAILABLE'); assert.match(slowResult.error.message, /นานเกินไป/);
    assert.throws(() => submitImacResult(slowTask.job_id, { claim: slowTask.claim, analysis: BILL }), { code: 'CONFLICT' }, 'a late answer is refused');
    assert.throws(() => imacJobPage(slowTask.job_id, 1), { code: 'CONFLICT' });

    const failing = settle(readBillOnImac({ prompt: 'p', schema: {}, pages: [page()], pickupMs: 5000, timeoutMs: 5000 }));
    const failTask = await claimImacJob();
    failImacJob(failTask.job_id, { claim: failTask.claim, error: 'codex: quota', unavailable: true });
    assert.match((await failing).error.message, /ใช้งานไม่ได้ชั่วคราว/);

    const queued = Array.from({ length: MAX_IMAC_QUEUE }, () => settle(readBillOnImac({ prompt: 'p', schema: {}, pages: [page()], pickupMs: 5000, timeoutMs: 5000 })));
    const full = await settle(readBillOnImac({ prompt: 'p', schema: {}, pages: [page()] }));
    assert.match(full.error.message, /คิวอ่านบิลเต็ม/);
    resetImacReaderForTests();
    assert.ok((await Promise.all(queued)).every(item => item.error));

    const missing = await settle(readBillOnImac({ prompt: 'p', schema: {}, pages: [] }));
    assert.equal(missing.error?.code, 'VALIDATION_FAILED');
  });
});

test('imac reader: long-poll returns null on timeout or when the runner disconnects, and a disconnected poll never takes a job', async () => {
  await withEnv({ RECEIVING_OCR_PROVIDER: 'imac' }, async () => {
    const started = Date.now();
    assert.equal(await claimImacJob({ waitMs: 50 }), null);
    assert.ok(Date.now() - started >= 40);
    const controller = new AbortController();
    const polling = claimImacJob({ waitMs: 5000, signal: controller.signal });
    controller.abort();
    assert.equal(await polling, null);
    const job = settle(readBillOnImac({ prompt: 'p', schema: {}, pages: [page()], pickupMs: 5000, timeoutMs: 5000 }));
    assert.equal(imacReaderStatus().queued, 1, 'the job is still waiting for a live runner');
    const task = await claimImacJob();
    submitImacResult(task.job_id, { claim: task.claim, analysis: BILL, model: 'codex' });
    assert.equal((await job).value.model, 'imac:codex');
    assert.equal(imacReaderStatus().runners_waiting, 0);
  });
});

test('default provider is unchanged: without RECEIVING_OCR_PROVIDER the reader still calls OpenAI and needs its key', async () => {
  await withEnv({ RECEIVING_OCR_PROVIDER: undefined }, async () => {
    const noKey = await settle(ocrService.extractBillWithVision({ images: [{ page_no: 1, image_data_url: makeJpegDataUrl() }], apiKey: '' }));
    assert.equal(noKey.error?.code, 'OCR_UNAVAILABLE');
    let called = false;
    await ocrService.extractBillWithVision({
      images: [{ page_no: 1, image_data_url: makeJpegDataUrl() }], apiKey: 'fake-test-key',
      fetchImpl: async () => { called = true; return { ok: true, status: 200, json: async () => ({ model: 'gpt-test', choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(BILL) } }] }) }; }
    });
    assert.equal(called, true);
    assert.equal(imacReaderStatus().queued, 0);
  });
});

const startRunnerServer = async () => {
  const app = express();
  app.use('/api/receiving-runner', receivingRunnerRoutes);
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  return { server, url: `http://127.0.0.1:${server.address().port}` };
};

test('runner routes: token required (503 unset, 401 wrong), PAYABLES token accepted as fallback, stale claims get 409', async () => {
  const { server, url } = await startRunnerServer();
  try {
    await withEnv({ RECEIVING_RUNNER_TOKEN: undefined, PAYABLES_RUNNER_TOKEN: undefined }, async () => {
      assert.equal((await fetch(`${url}/api/receiving-runner/status`)).status, 503);
    });
    await withEnv({ RECEIVING_RUNNER_TOKEN: undefined, PAYABLES_RUNNER_TOKEN: TOKEN, RECEIVING_OCR_PROVIDER: 'imac' }, async () => {
      assert.equal((await fetch(`${url}/api/receiving-runner/status`)).status, 401);
      assert.equal((await fetch(`${url}/api/receiving-runner/status`, { headers: { Authorization: 'Bearer wrong-token-wrong-token-xx' } })).status, 401);
      const call = api({ server: url }, TOKEN);
      assert.equal((await call('GET', '/api/receiving-runner/status')).enabled, true);
      assert.deepEqual(await call('POST', '/api/receiving-runner/claim?wait=0'), { task: null });
      await assert.rejects(call('POST', '/api/receiving-runner/jobs/nope/result', { claim: 'x', analysis: BILL }), error => error.status === 409);
      await assert.rejects(call('GET', '/api/receiving-runner/jobs/nope/pages/1', null, { raw: true }), error => error.status === 409);
      const bad = await fetch(`${url}/api/receiving-runner/jobs/x/result`, { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' }, body: '{bad' });
      assert.equal(bad.status, 400);
      const huge = await fetch(`${url}/api/receiving-runner/jobs/x/result`, { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ pad: 'x'.repeat(600 * 1024) }) });
      assert.equal(huge.status, 413);
    });
  } finally { server.close(); }
});

test('runner script: defaults are Codex gpt-6.1-terra from the ChatGPT app with Claude as backup, isolated from user config', () => {
  const settings = settingsFrom({}, {});
  assert.equal(settings.agent, 'codex'); assert.equal(settings.model, 'gpt-6.1-terra'); assert.equal(settings.fallbackAgent, 'claude');
  assert.equal(settings.codexBin, '/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex');
  assert.equal(settings.server, 'https://market-order-app-production.up.railway.app'); assert.equal(settings.waitSec, 25);
  assert.equal(settingsFrom({ 'fallback-agent': 'none' }, {}).fallbackAgent, '');
  assert.equal(settingsFrom({ agent: 'claude' }, {}).model, '');
  const args = codexArgs({ dir: '/w', files: ['page-1.jpg'], model: 'gpt-6.1-terra', schemaPath: '/w/s.json', outputPath: '/w/a.json' });
  for (const flag of ['--ephemeral', '--ignore-user-config', '--skip-git-repo-check']) assert.ok(args.includes(flag), flag);
  assert.equal(args[args.indexOf('--sandbox') + 1], 'read-only');
  assert.equal(args[args.indexOf('--disable') + 1], 'shell_tool');
  assert.deepEqual(args.slice(args.indexOf('--image'), args.indexOf('--image') + 2), ['--image', '/w/page-1.jpg']);
  assert.equal(args[args.indexOf('--model') + 1], 'gpt-6.1-terra');
});

test('runner script: Codex reads; if Codex fails with time left Claude reads; both unavailable pauses; a server-side timeout is not retried', async () => {
  await fs.mkdir(tmpBase, { recursive: true });
  const workDir = await fs.mkdtemp(path.join(tmpBase, 'receiving-runner-'));
  const { AgentUnavailableError } = await import('../scripts/payables-ai-runner.mjs');
  const task = { job_id: 'job1', claim: 'c1', prompt: 'p', schema: {}, deadline_ms: 100000, pages: [{ page_no: 1, file_extension: '.jpg', path: '/p1' }, { page_no: 2, file_extension: '.png', path: '/p2' }] };
  const settings = { ...settingsFrom({}, {}), workDir };
  const run = async ({ agents, resultStatus }) => {
    const calls = []; const logs = []; let files;
    const call = async (method, route, body, options) => {
      calls.push([method, route, body?.model, body?.unavailable]);
      if (options?.raw) return Buffer.from(route);
      if (resultStatus && route.endsWith('/result')) throw Object.assign(new Error('CONFLICT'), { status: resultStatus });
      return { accepted: true };
    };
    const wrapped = Object.fromEntries(Object.entries(agents).map(([name, fn]) => [name, async input => {
      files = await Promise.all(input.files.map(file => fs.readFile(path.join(input.dir, file), 'utf8')));
      return fn(input);
    }]));
    const outcome = await processReceivingTask({ call, task, settings, log: async m => logs.push(m), agents: wrapped });
    return { outcome, calls, logs, files };
  };
  const ok = await run({ agents: { codex: async ({ settings: s }) => ({ ...BILL, seenModel: s.model }), claude: async () => { throw new Error('unused'); } } });
  assert.equal(ok.outcome, 'done'); assert.deepEqual(ok.files, ['/p1', '/p2']);
  assert.deepEqual(ok.calls.at(-1), ['POST', '/api/receiving-runner/jobs/job1/result', 'gpt-6.1-terra', undefined]);

  const fallback = await run({ agents: { codex: async () => { throw new Error('codex exit 1'); }, claude: async () => BILL } });
  assert.equal(fallback.outcome, 'done'); assert.equal(fallback.calls.at(-1)[2], 'claude');

  const down = await run({ agents: { codex: async () => { throw new AgentUnavailableError('quota'); }, claude: async () => { throw new AgentUnavailableError('login'); } } });
  assert.equal(down.outcome, 'stop'); assert.deepEqual(down.calls.at(-1).slice(1), ['/api/receiving-runner/jobs/job1/fail', undefined, true]);

  const broken = await run({ agents: { codex: async () => { throw new Error('bad json'); }, claude: async () => { throw new Error('bad json'); } } });
  assert.equal(broken.outcome, 'failed'); assert.equal(broken.calls.at(-1)[3], false);

  const late = await run({ agents: { codex: async () => BILL, claude: async () => BILL }, resultStatus: 409 });
  assert.equal(late.outcome, 'failed'); assert.ok(!late.calls.some(([, route]) => route.endsWith('/fail')), 'no fail call for a job the server already closed');

  let backupStarted = false;
  const noTime = await processReceivingTask({
    call: async (m, r, b, o) => (o?.raw ? Buffer.from('x') : { accepted: true }), task: { ...task, deadline_ms: 20000 }, settings, log: async () => {},
    agents: { codex: async () => { throw new Error('slow'); }, claude: async () => { backupStarted = true; return BILL; } }
  });
  assert.equal(noTime, 'failed');
  assert.equal(backupStarted, false);
  assert.deepEqual(await fs.readdir(path.join(workDir, 'items')), [], 'bill images are deleted after every job');
  await fs.rm(workDir, { recursive: true, force: true });
});

test('receiving OCR controller returns the runner model and total after count and reuses the same result on cache hits', async () => {
  await fs.mkdir(tmpBase, { recursive: true });
  const workDir = await fs.mkdtemp(path.join(tmpBase, 'receiving-e2e-'));
  const { server, url } = await startRunnerServer();
  try {
    await withEnv({ RECEIVING_OCR_PROVIDER: 'imac', RECEIVING_RUNNER_TOKEN: TOKEN }, async () => {
      const settings = { ...settingsFrom({ server: url, 'wait-sec': '5' }, {}), workDir };
      const harness = await createReceivingHarness();
      const created = await harness.invoke('createDocument', {
        user: deltaActor,
        body: { client_uuid: 'imac-reader-ocr', delivery_date: harness.today, kind: 'bill', order_item_ids: [50] }
      });
      assert.equal(created.statusCode, 201);
      const params = { id: String(created.body.data.id) };
      const dataUrl = makeJpegDataUrl();
      const uploaded = await harness.invoke('uploadImage', { user: deltaActor, params, body: { page_no: 1, image_data_url: dataUrl } });
      assert.equal(uploaded.statusCode, 201);
      let seenImage = null;
      const agents = { codex: async ({ dir, files, task }) => {
        seenImage = await fs.readFile(path.join(dir, files[0]));
        assert.match(task.prompt, /JSON/);
        return { ...BILL, doc_date: harness.today, subtotal: '1,200.50', total: '1,200.50' };
      } };
      const runner = watchLoop({ call: api(settings, TOKEN), settings, log: async () => {}, once: true,
        process: input => processReceivingTask({ ...input, agents }) });
      const result = await harness.invoke('runOcr', { user: deltaActor, params });
      assert.equal(await runner, 'done');
      assert.equal(result.statusCode, 200);
      assert.equal(result.body.data.ocr.model, 'imac:gpt-6.1-terra');
      assert.equal(result.body.data.total, '1200.50');
      assert.equal(result.body.data.ocr.raw_read.total, 1200.50);
      assert.deepEqual(seenImage, Buffer.from(dataUrl.split(',')[1], 'base64'), 'the runner received the exact bill image');
      const cached = await harness.invoke('runOcr', { user: deltaActor, params });
      assert.deepEqual(cached, result);
      const lost = await watchLoop({ call: api({ server: url }, 'wrong-token-wrong-token-xxx'), settings, log: async () => {}, once: true });
      assert.equal(lost, 'error');
    });
  } finally {
    server.close();
    await fs.rm(workDir, { recursive: true, force: true });
  }
});

test('runner stops after the actual result endpoint returns 409 and deletes its local image', async () => {
  await fs.mkdir(tmpBase, { recursive: true });
  const workDir = await fs.mkdtemp(path.join(tmpBase, 'receiving-late-'));
  const { server, url } = await startRunnerServer();
  try {
    await withEnv({ RECEIVING_OCR_PROVIDER: 'imac', RECEIVING_RUNNER_TOKEN: TOKEN }, async () => {
      const reading = settle(readBillOnImac({ prompt: 'p', schema: {}, pages: [page()] }));
      const request = api({ server: url }, TOKEN);
      const { task } = await request('POST', '/api/receiving-runner/claim');
      await assert.rejects(request('GET', `/api/receiving-runner/jobs/${task.job_id}/pages/2`, null, { raw: true }), { status: 404 });
      await assert.rejects(request('POST', `/api/receiving-runner/jobs/${task.job_id}/result`, { claim: task.claim, analysis: [] }), { status: 422 });
      await assert.rejects(request('POST', `/api/receiving-runner/jobs/${task.job_id}/fail`, {}), { status: 409 });
      const calls = [];
      let backupStarted = false;
      const outcome = await processReceivingTask({
        task,
        settings: { ...settingsFrom({}, {}), workDir },
        log: async () => {},
        call: async (method, route, ...args) => {
          calls.push(route);
          return request(method, route, ...args);
        },
        agents: {
          codex: async () => { resetImacReaderForTests(); return BILL; },
          claude: async () => { backupStarted = true; return BILL; }
        }
      });
      assert.equal(outcome, 'failed');
      assert.equal(backupStarted, false);
      assert.deepEqual(calls, [task.pages[0].path, `/api/receiving-runner/jobs/${task.job_id}/result`]);
      assert.equal((await reading).error.code, 'OCR_UNAVAILABLE');
      assert.deepEqual(await fs.readdir(path.join(workDir, 'items')), []);
    });
  } finally {
    server.close();
    await fs.rm(workDir, { recursive: true, force: true });
  }
});
