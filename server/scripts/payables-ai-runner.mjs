#!/usr/bin/env node
// ตัวอ่านบิล "วางบิลเจ้าหนี้" ด้วย AI แบบรายเดือนบน iMac (เจ้าของสั่ง 11 ธ.ค. 2569 "ให้ใช้ของเครื่อง imac แบบรายเดือน")
// ดึงบิลที่รออ่านจาก market-order-app ทีละใบ ให้ Claude Code (`claude -p`) หรือ Codex (`codex exec`) ที่ล็อกอินด้วย
// บัญชีรายเดือนอ่าน แล้วส่ง JSON กลับ เซิร์ฟเวอร์ตั้งวันที่/เตือน/บันทึกเองตามกติกาเดียวกับตัวอ่าน API
// แบบเดียวกับตัวอ่านของ Bill Capture (line-bill-capture/scripts/subscription-ai-runner.mjs) แต่รองรับบิลหลายหน้า
// ไฟล์เดียว ไม่พึ่ง npm package คัดลอกไปเครื่องอื่นแล้วรันด้วย Node 20+ ได้เลย
//
//   node payables-ai-runner.mjs run [--agent claude|codex]       # อ่านคิวรอบเดียวแล้วจบ
//   node payables-ai-runner.mjs status                           # ดูคิว
//   node payables-ai-runner.mjs doctor                           # ตรวจความพร้อมของเครื่อง
//   node payables-ai-runner.mjs install-launchd --interval 60 [--load]
//   node payables-ai-runner.mjs uninstall-launchd
//
// ค่าตั้ง: --server หรือ PAYABLES_RUNNER_URL (ค่าเริ่มต้น Production), token จาก PAYABLES_RUNNER_TOKEN หรือไฟล์ --token-file
// (ค่าเริ่มต้น ~/.config/payables-ai-runner/token สิทธิ์ 600), --work-dir ที่เก็บรูปชั่วคราว (ลบทิ้งหลังอ่านแต่ละใบ)
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import { constants as fsConstants } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_PATH = fileURLToPath(import.meta.url);
const DEFAULT_SERVER = 'https://market-order-app-production.up.railway.app';
const DEFAULT_WORK_DIR = '/Volumes/ข้อมูล/agent-งาน/market-order/payables-runner';
const DEFAULT_TOKEN_FILE = path.join(os.homedir(), '.config', 'payables-ai-runner', 'token');
const LAUNCHD_LABEL = 'com.solao.payables-ai-runner';
// launchd เขียน log บนไดรฟ์ภายนอก (exFAT) ไม่ได้ → log ของ launchd อยู่ในเครื่อง
const LAUNCHD_LOG_DIR = path.join(os.homedir(), 'Library', 'Logs', 'payables-ai-runner');
// ตัวแปรที่ทำให้ CLI หันไปใช้ API แบบเสียเงิน หรือผูกกับ session ที่เรียกสคริปต์นี้ ต้องตัดทิ้ง → ใช้บัญชีรายเดือนที่ล็อกอินไว้เท่านั้น
const STRIPPED_ENV = /^(ANTHROPIC_|CLAUDE_CODE_|CLAUDECODE$|OPENAI_|CODEX_API_KEY$|AZURE_OPENAI_|AWS_BEARER_TOKEN_BEDROCK$|PAYABLES_RUNNER_TOKEN$|RECEIVING_RUNNER_TOKEN$)/;
// ข้อความที่แปลว่าตัวอ่านใช้ไม่ได้ทั้งรอบ (โควตา/ล็อกอิน) → คืนบิลเข้าคิวแล้วหยุด
const AGENT_UNAVAILABLE = /usage limit|hit your limit|limit reached|rate.?limit|quota|not logged in|please log ?in|\/login|login required|authenticat|unauthori[sz]ed|invalid api key|credit balance|overloaded/i;

export const parseArgs = argv => {
  const [command = 'run', ...rest] = argv;
  const flags = {};
  for (let index = 0; index < rest.length; index += 1) {
    const token = rest[index];
    if (!token.startsWith('--')) continue;
    const [key, inline] = token.slice(2).split('=', 2);
    if (inline !== undefined) flags[key] = inline;
    else if (rest[index + 1] !== undefined && !rest[index + 1].startsWith('--')) flags[key] = rest[++index];
    else flags[key] = true;
  }
  return { command, flags };
};

export const settingsFrom = (flags = {}, env = process.env) => {
  const option = (name, envName, fallback) => flags[name] ?? env[envName] ?? fallback;
  return {
    server: String(option('server', 'PAYABLES_RUNNER_URL', DEFAULT_SERVER)).replace(/\/+$/, ''),
    agent: String(option('agent', 'PAYABLES_RUNNER_AGENT', 'claude')).toLowerCase(),
    model: String(option('model', 'PAYABLES_RUNNER_MODEL', '')),
    max: Math.max(1, Math.min(200, Number(option('max', 'PAYABLES_RUNNER_MAX', 30)) || 30)),
    timeoutMs: Math.max(30, Number(option('timeout-sec', 'PAYABLES_RUNNER_TIMEOUT_SEC', 300)) || 300) * 1000,
    workDir: path.resolve(String(option('work-dir', 'PAYABLES_RUNNER_WORK_DIR', DEFAULT_WORK_DIR))),
    tokenFile: String(option('token-file', 'PAYABLES_RUNNER_TOKEN_FILE', DEFAULT_TOKEN_FILE)),
    claudeBin: String(option('claude-bin', 'PAYABLES_RUNNER_CLAUDE_BIN', 'claude')),
    codexBin: String(option('codex-bin', 'PAYABLES_RUNNER_CODEX_BIN', 'codex')),
    interval: Math.max(30, Number(option('interval', 'PAYABLES_RUNNER_INTERVAL_SEC', 60)) || 60),
  };
};

const exit = (message, code = 1) => { console.error(`ผิดพลาด: ${message}`); process.exit(code); };

// ดึง JSON object ก้อนแรกที่ parse ได้ (เผื่อ AI ห่อด้วย ```json)
export const extractJsonObject = text => {
  const source = String(text || '').trim();
  try { const parsed = JSON.parse(source); if (parsed && typeof parsed === 'object') return parsed; } catch { /* ลองวิธีถัดไป */ }
  const fenced = source.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) { try { return JSON.parse(fenced[1]); } catch { /* ลองวิธีถัดไป */ } }
  const first = source.indexOf('{'); const last = source.lastIndexOf('}');
  if (first >= 0 && last > first) { try { return JSON.parse(source.slice(first, last + 1)); } catch { /* ไม่มี JSON */ } }
  return null;
};
// schema ของตัวอ่านบิลเป็นแบบ OpenAI strict (type: ['string','null']) — Claude Code รับ anyOf ได้ชัวร์กว่า
export const toAnyOfSchema = node => {
  if (Array.isArray(node)) return node.map(toAnyOfSchema);
  if (!node || typeof node !== 'object') return node;
  const out = {};
  for (const [key, value] of Object.entries(node)) {
    out[key] = key === 'properties' && value && typeof value === 'object'
      ? Object.fromEntries(Object.entries(value).map(([name, child]) => [name, toAnyOfSchema(child)])) : toAnyOfSchema(value);
  }
  if (Array.isArray(out.type)) { const { type, ...rest } = out; return { anyOf: type.map(t => (t === 'null' ? { type: 'null' } : { ...rest, type: t })) }; }
  return out;
};
export const pageFiles = task => task.pages.map(page => `page-${page.page_no}${page.file_extension || '.jpg'}`);
export const imageInstruction = files => `\n\nรูปบิล ${files.length} หน้าอยู่ที่ ${files.map(file => `./${file}`).join(', ')} ในโฟลเดอร์ปัจจุบัน`
  + ' เปิดดูทุกหน้าตามลำดับก่อนตอบ ห้ามเดาจากชื่อไฟล์ ตอบเป็น JSON object ตาม schema เท่านั้น ไม่ต้องมีคำอธิบายอื่น';

export class AgentUnavailableError extends Error {}
const childEnv = () => Object.fromEntries(Object.entries(process.env).filter(([key]) => !STRIPPED_ENV.test(key)));
export const runProcess = (bin, args, { cwd, input, timeoutMs }) => new Promise(resolve => {
  const child = spawn(bin, args, { cwd, env: childEnv(), stdio: ['pipe', 'pipe', 'pipe'] });
  let stdout = ''; let stderr = ''; let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; child.kill('SIGTERM'); setTimeout(() => child.kill('SIGKILL'), 5000).unref(); }, timeoutMs);
  child.stdout.on('data', chunk => { stdout += chunk; });
  child.stderr.on('data', chunk => { stderr += chunk; });
  child.on('error', error => { clearTimeout(timer); resolve({ code: -1, stdout, stderr: `${stderr}\n${error.message}`, timedOut }); });
  child.on('close', code => { clearTimeout(timer); resolve({ code, stdout, stderr, timedOut }); });
  child.stdin.on('error', () => {});
  child.stdin.end(input);
});
export const agentFailure = (agent, result, timeoutMs) => {
  const detail = `${result.stdout}\n${result.stderr}`.replace(/\s+/g, ' ').trim().slice(-400);
  if (result.timedOut) return new Error(`${agent} timeout หลัง ${timeoutMs / 1000} วินาที`);
  if (AGENT_UNAVAILABLE.test(detail)) return new AgentUnavailableError(`${agent} ใช้งานไม่ได้ตอนนี้: ${detail}`);
  return new Error(`${agent} exit ${result.code}: ${detail || 'no output'}`);
};

export const runClaude = async ({ task, dir, files, settings }) => {
  const args = ['-p', '--output-format', 'json', '--json-schema', JSON.stringify(toAnyOfSchema(task.schema)), '--tools', 'Read',
    // อ่านได้เฉพาะไฟล์ในโฟลเดอร์งานของบิลนี้ กันรูปที่มีข้อความหลอกให้อ่านไฟล์อื่น เช่น token
    '--allowedTools', 'Read(./**)', '--permission-mode', 'dontAsk', '--setting-sources', 'project', '--strict-mcp-config',
    ...(settings.model ? ['--model', settings.model] : [])];
  const result = await runProcess(settings.claudeBin, args, { cwd: dir, input: task.prompt + imageInstruction(files), timeoutMs: settings.timeoutMs });
  const envelope = extractJsonObject(result.stdout);
  if (result.code !== 0 || !envelope || envelope.is_error) throw agentFailure('claude', { ...result, stdout: envelope?.result || result.stdout }, settings.timeoutMs);
  const analysis = envelope.structured_output && typeof envelope.structured_output === 'object' ? envelope.structured_output : extractJsonObject(envelope.result);
  if (!analysis) throw new Error(`claude ตอบไม่เป็น JSON: ${String(envelope.result || '').slice(0, 200)}`);
  return analysis;
};
const runCodex = async ({ task, dir, files, settings }) => {
  const schemaPath = path.join(dir, 'schema.json'); const outputPath = path.join(dir, 'answer.json');
  await fs.writeFile(schemaPath, JSON.stringify(task.schema));
  const args = ['exec', '--skip-git-repo-check', '--ephemeral', '--sandbox', 'read-only', '--color', 'never', '-C', dir,
    ...files.flatMap(file => ['--image', path.join(dir, file)]), '--output-schema', schemaPath, '--output-last-message', outputPath,
    ...(settings.model ? ['--model', settings.model] : []), '-'];
  const result = await runProcess(settings.codexBin, args, { cwd: dir, input: task.prompt + imageInstruction(files), timeoutMs: settings.timeoutMs });
  const answer = await fs.readFile(outputPath, 'utf8').catch(() => '');
  if (result.code !== 0 || !answer.trim()) throw agentFailure('codex', result, settings.timeoutMs);
  const analysis = extractJsonObject(answer);
  if (!analysis) throw new Error(`codex ตอบไม่เป็น JSON: ${answer.slice(0, 200)}`);
  return analysis;
};
const AGENTS = { claude: runClaude, codex: runCodex };

export const api = (settings, token) => async (method, route, body, { raw = false } = {}) => {
  const response = await fetch(`${settings.server}${route}`, {
    method, headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(120_000),
  });
  if (raw) {
    if (!response.ok) throw Object.assign(new Error(`HTTP ${response.status} ${route}`), { status: response.status });
    return Buffer.from(await response.arrayBuffer());
  }
  const text = await response.text();
  let json = null; try { json = text ? JSON.parse(text) : null; } catch { /* ไม่ใช่ JSON */ }
  if (!response.ok || json?.success === false) throw Object.assign(new Error(`${json?.code || `HTTP ${response.status}`}: ${json?.message || text.slice(0, 200)}`), { status: response.status, code: json?.code });
  return json?.data;
};

// อ่านบิล 1 ใบ: โหลดทุกหน้า → ให้ AI อ่าน → ส่งผล; ตัวอ่านใช้ไม่ได้ = คืนคิวแล้วหยุดรอบ; ผิดพลาดอื่น = แจ้ง fail (ลองใหม่ได้ 3 ครั้ง)
export async function processTask({ call, task, settings, log, agents = AGENTS }) {
  const dir = path.join(settings.workDir, 'items', `bill-${task.bill_id}-${task.claim.slice(0, 8)}`);
  await fs.mkdir(dir, { recursive: true });
  const started = Date.now();
  try {
    const files = pageFiles(task);
    for (const [index, page] of task.pages.entries()) await fs.writeFile(path.join(dir, files[index]), await call('GET', page.path, null, { raw: true }));
    const analysis = await agents[settings.agent]({ task, dir, files, settings });
    const saved = await call('POST', `/api/payables/runner/bills/${task.bill_id}/result`, { claim: task.claim, analysis, model: settings.model || settings.agent });
    await log(`อ่านแล้ว บิล #${task.bill_id} ${task.supplier_name} → ${saved?.total ?? 'ไม่มียอด'} ${saved?.status === 'saved' ? '(บันทึกเอง)' : ''} ${Math.round((Date.now() - started) / 1000)} วิ`);
    return 'done';
  } catch (error) {
    if (error instanceof AgentUnavailableError) {
      await call('POST', `/api/payables/runner/bills/${task.bill_id}/release`, { claim: task.claim }).catch(() => {});
      await log(`หยุดรอบนี้ คืนบิล #${task.bill_id} เข้าคิว: ${error.message}`);
      return 'stop';
    }
    if (error?.code === 'CLAIM_EXPIRED') { await log(`ข้ามบิล #${task.bill_id}: การจองหมดอายุ`); return 'failed'; }
    await call('POST', `/api/payables/runner/bills/${task.bill_id}/fail`, { claim: task.claim, error: error.message }).catch(() => {});
    await log(`อ่านไม่สำเร็จ บิล #${task.bill_id}: ${error.message}`);
    return 'failed';
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

async function readToken(settings) {
  if (process.env.PAYABLES_RUNNER_TOKEN) return process.env.PAYABLES_RUNNER_TOKEN.trim();
  try {
    const stat = await fs.stat(settings.tokenFile);
    if ((stat.mode & 0o077) !== 0) exit(`ไฟล์ token ${settings.tokenFile} ต้องตั้งสิทธิ์ 600 (chmod 600)`);
    return (await fs.readFile(settings.tokenFile, 'utf8')).trim();
  } catch (error) {
    if (error?.code === 'ENOENT') exit(`ไม่พบ token: ตั้ง PAYABLES_RUNNER_TOKEN หรือสร้างไฟล์ ${settings.tokenFile}`);
    throw error;
  }
}
// รูปบิลเป็นข้อมูลธุรกิจ: ที่เก็บบนไดรฟ์ภายนอกต้องเสียบอยู่ ห้ามสร้างแทนบนดิสก์ภายใน
async function prepareWorkDir(settings) {
  const volume = settings.workDir.match(/^\/Volumes\/[^/]+/)?.[0];
  if (volume) await fs.access(volume, fsConstants.W_OK).catch(() => exit(`ไม่พบไดรฟ์ ${volume} (เสียบไดรฟ์ก่อน หรือใช้ --work-dir)`));
  await fs.mkdir(path.join(settings.workDir, 'logs'), { recursive: true });
  await fs.mkdir(path.join(settings.workDir, 'items'), { recursive: true });
  const file = path.join(settings.workDir, 'logs', `${new Date().toISOString().slice(0, 10)}.log`);
  return async message => { const line = `${new Date().toISOString()} ${message}`; console.log(line); await fs.appendFile(file, `${line}\n`).catch(() => {}); };
}
// launchd อาจเรียกซ้อนถ้ารอบก่อนยังไม่จบ: ไฟล์ lock กันอ่านบิลเดียวกันสองตัว
async function acquireLock(settings) {
  const lockPath = path.join(settings.workDir, 'runner.lock');
  try {
    const handle = await fs.open(lockPath, 'wx'); await handle.writeFile(String(process.pid)); await handle.close();
  } catch (error) {
    if (error?.code !== 'EEXIST') throw error;
    const pid = Number(await fs.readFile(lockPath, 'utf8').catch(() => '0'));
    let alive = false; try { if (pid > 0) { process.kill(pid, 0); alive = true; } } catch { /* ตายแล้ว */ }
    if (alive) return null;
    await fs.rm(lockPath, { force: true });
    return acquireLock(settings);
  }
  return () => fs.rm(lockPath, { force: true });
}

async function runOnce(settings) {
  if (!AGENTS[settings.agent]) exit(`--agent ต้องเป็น claude หรือ codex (ได้ ${settings.agent})`);
  const log = await prepareWorkDir(settings);
  const release = await acquireLock(settings);
  if (!release) { await log('มีตัวอ่านอีกรอบทำงานอยู่ ข้ามรอบนี้'); return 0; }
  const call = api(settings, await readToken(settings));
  const counts = { done: 0, failed: 0 };
  try {
    for (let index = 0; index < settings.max; index += 1) {
      const { task } = await call('POST', '/api/payables/runner/claim');
      if (!task) break;
      const outcome = await processTask({ call, task, settings, log });
      if (outcome === 'stop') break;
      counts[outcome === 'done' ? 'done' : 'failed'] += 1;
    }
    if (counts.done || counts.failed) await log(`จบรอบ: อ่านแล้ว ${counts.done} ไม่สำเร็จ ${counts.failed}`);
    return 0;
  } finally { await release(); }
}

const launchdPlist = settings => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>${LAUNCHD_LABEL}</string>
  <key>ProgramArguments</key><array>
    <string>${process.execPath}</string><string>${SCRIPT_PATH}</string><string>run</string>
    <string>--server</string><string>${settings.server}</string>
    <string>--agent</string><string>${settings.agent}</string>
    <string>--work-dir</string><string>${settings.workDir}</string>
    <string>--token-file</string><string>${settings.tokenFile}</string>
  </array>
  <key>EnvironmentVariables</key><dict><key>PATH</key><string>${process.env.PATH}</string></dict>
  <key>StartInterval</key><integer>${settings.interval}</integer>
  <key>RunAtLoad</key><true/>
  <key>StandardOutPath</key><string>${path.join(LAUNCHD_LOG_DIR, 'out.log')}</string>
  <key>StandardErrorPath</key><string>${path.join(LAUNCHD_LOG_DIR, 'err.log')}</string>
</dict></plist>
`;

async function main() {
  const { command, flags } = parseArgs(process.argv.slice(2));
  const settings = settingsFrom(flags);
  if (command === 'run') process.exit(await runOnce(settings));
  if (command === 'status') {
    const call = api(settings, await readToken(settings));
    console.log(JSON.stringify(await call('GET', '/api/payables/runner/status'), null, 2));
    return;
  }
  if (command === 'doctor') {
    const check = async (label, fn) => { try { console.log(`✓ ${label}: ${await fn()}`); } catch (error) { console.log(`✗ ${label}: ${error.message}`); } };
    await check('Node', async () => process.version);
    await check(`ตัว AI (${settings.agent})`, async () => {
      const result = await runProcess(settings.agent === 'codex' ? settings.codexBin : settings.claudeBin, ['--version'], { cwd: os.homedir(), input: '', timeoutMs: 30000 });
      if (result.code !== 0) throw new Error(result.stderr.trim() || `exit ${result.code}`);
      return result.stdout.trim();
    });
    await check('token', async () => `${(await readToken(settings)).length} ตัวอักษร`);
    await check(`server ${settings.server}`, async () => JSON.stringify(await api(settings, await readToken(settings))('GET', '/api/payables/runner/status')));
    await check('ที่เก็บรูปชั่วคราว', async () => { await prepareWorkDir(settings); return settings.workDir; });
    return;
  }
  const plistPath = path.join(os.homedir(), 'Library', 'LaunchAgents', `${LAUNCHD_LABEL}.plist`);
  if (command === 'install-launchd') {
    await fs.mkdir(LAUNCHD_LOG_DIR, { recursive: true });
    await fs.writeFile(plistPath, launchdPlist(settings));
    console.log(`เขียน ${plistPath} (ทุก ${settings.interval} วินาที)`);
    if (flags.load) {
      await runProcess('launchctl', ['bootout', `gui/${process.getuid()}`, plistPath], { cwd: os.homedir(), input: '', timeoutMs: 30000 });
      const loaded = await runProcess('launchctl', ['bootstrap', `gui/${process.getuid()}`, plistPath], { cwd: os.homedir(), input: '', timeoutMs: 30000 });
      console.log(loaded.code === 0 ? 'เปิดใช้แล้ว' : `เปิดใช้ไม่สำเร็จ: ${loaded.stderr}`);
    } else console.log(`เปิดใช้: launchctl bootstrap gui/$(id -u) "${plistPath}"`);
    return;
  }
  if (command === 'uninstall-launchd') {
    await runProcess('launchctl', ['bootout', `gui/${process.getuid()}`, plistPath], { cwd: os.homedir(), input: '', timeoutMs: 30000 });
    await fs.rm(plistPath, { force: true });
    console.log('ปิดแล้ว');
    return;
  }
  exit(`ไม่รู้จักคำสั่ง ${command} (ใช้ run, status, doctor, install-launchd, uninstall-launchd)`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === SCRIPT_PATH) main().catch(error => exit(error.message));
