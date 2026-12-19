#!/usr/bin/env node
// ตัวอ่านบิล "หน้ารับของ" (/receiving) บน iMac — เจ้าของสั่ง 19 ธ.ค. 2569 "ทำเลย" และ "ใช้ codex ในการอ่าน"
// เปิดค้างไว้ (launchd KeepAlive) ถามงานจาก market-order-app แบบ long-poll ที่ /api/receiving-runner/claim
// พนักงานกดอ่านบิลแล้วรอผลบนหน้าจอ จึงต้องหยิบงานทันทีและอ่านให้จบในเวลาที่เซิร์ฟเวอร์ให้ (deadline_ms)
// ตัวหลัก = Codex (บัญชี ChatGPT ในเครื่อง รุ่น gpt-6.1-terra แบบเดียวกับที่เจ้าของเลือกให้ตัวอ่านบิล LBC)
// ตัวสำรอง = Claude เฉพาะเมื่อ Codex อ่านไม่ผ่านและยังมีเวลาเหลือ (ปิดได้ด้วย --fallback-agent none)
//
//   node receiving-ai-runner.mjs watch                     # เปิดค้าง (ที่ launchd ใช้)
//   node receiving-ai-runner.mjs once [--wait-sec 25]      # รองานเดียวแล้วจบ (ทดสอบ)
//   node receiving-ai-runner.mjs status | doctor
//   node receiving-ai-runner.mjs install-launchd [--load] | uninstall-launchd
//
// ต้องวางคู่กับ payables-ai-runner.mjs (ใช้ตัวช่วยชุดเดียวกัน) · token: --token-file หรือ RECEIVING_RUNNER_TOKEN
// (ค่าเริ่มต้น ~/.config/receiving-ai-runner/token ถ้าไม่มีใช้ ~/.config/payables-ai-runner/token เพราะเซิร์ฟเวอร์
// รับ PAYABLES_RUNNER_TOKEN แทนได้เมื่อไม่ได้ตั้ง RECEIVING_RUNNER_TOKEN) · รูปบิลเก็บชั่วคราวในเครื่องแล้วลบทิ้งทุกใบ
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AgentUnavailableError, agentFailure, api, extractJsonObject, imageInstruction, pageFiles, parseArgs, runClaude, runProcess
} from './payables-ai-runner.mjs';

const SCRIPT_PATH = fileURLToPath(import.meta.url);
const DEFAULT_SERVER = 'https://market-order-app-production.up.railway.app';
const DEFAULT_CODEX_BIN = '/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex';
const DEFAULT_CODEX_MODEL = 'gpt-6.1-terra';
const LAUNCHD_LABEL = 'com.solao.receiving-ai-runner';
const LAUNCHD_LOG_DIR = path.join(os.homedir(), 'Library', 'Logs', 'receiving-ai-runner');
const TOKEN_FILES = [
  path.join(os.homedir(), '.config', 'receiving-ai-runner', 'token'),
  path.join(os.homedir(), '.config', 'payables-ai-runner', 'token')
];
// เวลาขั้นต่ำที่ต้องเหลือถึงจะลองตัวสำรอง (Claude เปิดตัว+อ่าน 1 หน้าใช้ราว 15–30 วิ)
const FALLBACK_MIN_MS = 35000;
const SAFETY_MS = 4000;

export const settingsFrom = (flags = {}, env = process.env) => {
  const option = (name, envName, fallback) => flags[name] ?? env[envName] ?? fallback;
  const agent = String(option('agent', 'RECEIVING_RUNNER_AGENT', 'codex')).toLowerCase();
  const fallbackAgent = String(option('fallback-agent', 'RECEIVING_RUNNER_FALLBACK', 'claude')).toLowerCase();
  return {
    server: String(option('server', 'RECEIVING_RUNNER_URL', DEFAULT_SERVER)).replace(/\/+$/, ''),
    agent,
    model: String(option('model', 'RECEIVING_RUNNER_MODEL', agent === 'codex' ? DEFAULT_CODEX_MODEL : '')),
    fallbackAgent: fallbackAgent === 'none' ? '' : fallbackAgent,
    fallbackModel: String(option('fallback-model', 'RECEIVING_RUNNER_FALLBACK_MODEL', '')),
    timeoutMs: Math.max(20, Number(option('timeout-sec', 'RECEIVING_RUNNER_TIMEOUT_SEC', 100)) || 100) * 1000,
    waitSec: Math.max(1, Math.min(25, Number(option('wait-sec', 'RECEIVING_RUNNER_WAIT_SEC', 25)) || 25)),
    pauseMs: Math.max(10, Number(option('pause-sec', 'RECEIVING_RUNNER_PAUSE_SEC', 120)) || 120) * 1000,
    workDir: path.resolve(String(option('work-dir', 'RECEIVING_RUNNER_WORK_DIR', path.join(os.homedir(), 'agent-work', 'receiving-runner')))),
    tokenFile: option('token-file', 'RECEIVING_RUNNER_TOKEN_FILE', ''),
    claudeBin: String(option('claude-bin', 'RECEIVING_RUNNER_CLAUDE_BIN', 'claude')),
    codexBin: String(option('codex-bin', 'RECEIVING_RUNNER_CODEX_BIN', DEFAULT_CODEX_BIN))
  };
};

const exit = (message, code = 1) => { console.error(`ผิดพลาด: ${message}`); process.exit(code); };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// Codex ของแอป ChatGPT: ไม่ใช้ config ของผู้ใช้ (ปลั๊กอิน/MCP/ความจำอัตโนมัติไม่เข้ามาปนกับงานอ่านบิล)
// อ่านอย่างเดียว ไม่บันทึกแชท ดูรูปได้แค่ที่แนบ
export const codexArgs = ({ dir, files, model, schemaPath, outputPath }) => [
  'exec', '--skip-git-repo-check', '--ephemeral', '--ignore-user-config', '--ignore-rules', '--disable', 'shell_tool', '--sandbox', 'read-only',
  '--color', 'never', '-C', dir, ...files.flatMap(file => ['--image', path.join(dir, file)]),
  '--output-schema', schemaPath, '--output-last-message', outputPath, ...(model ? ['--model', model] : []), '-'
];
export const runCodex = async ({ task, dir, files, settings }) => {
  const schemaPath = path.join(dir, 'schema.json'); const outputPath = path.join(dir, 'answer.json');
  await fs.writeFile(schemaPath, JSON.stringify(task.schema));
  const result = await runProcess(settings.codexBin, codexArgs({ dir, files, model: settings.model, schemaPath, outputPath }),
    { cwd: dir, input: task.prompt + imageInstruction(files), timeoutMs: settings.timeoutMs });
  const answer = await fs.readFile(outputPath, 'utf8').catch(() => '');
  if (result.code !== 0 || !answer.trim()) throw agentFailure('codex', result, settings.timeoutMs);
  const analysis = extractJsonObject(answer);
  if (!analysis) throw new Error('codex ตอบไม่เป็น JSON');
  return analysis;
};
export const AGENTS = { codex: runCodex, claude: runClaude };

// อ่านบิล 1 งาน: โหลดทุกหน้า → ตัวหลักอ่าน (ไม่ผ่านและเวลายังพอ → ตัวสำรอง) → ส่งผล / แจ้งไม่สำเร็จ
// คืน 'done' | 'failed' | 'stop' (ตัวอ่านใช้ไม่ได้ทั้งสองตัว: watch หยุดรับงานชั่วคราว)
export async function processReceivingTask({ call, task, settings, log, agents = AGENTS, now = Date.now }) {
  const started = now();
  const deadline = started + Number(task.deadline_ms || settings.timeoutMs) - SAFETY_MS;
  const dir = path.join(settings.workDir, 'items', `job-${String(task.job_id).replace(/[^\w-]/g, '')}`);
  await fs.mkdir(dir, { recursive: true });
  const attempts = [[settings.agent, settings.model]];
  if (settings.fallbackAgent && settings.fallbackAgent !== settings.agent) attempts.push([settings.fallbackAgent, settings.fallbackModel]);
  const errors = [];
  let allUnavailable = true;
  try {
    const files = pageFiles(task);
    for (const [index, page] of task.pages.entries()) await fs.writeFile(path.join(dir, files[index]), await call('GET', page.path, null, { raw: true }));
    for (const [position, [agent, model]] of attempts.entries()) {
      const left = deadline - now();
      if (left < (position === 0 ? 5000 : FALLBACK_MIN_MS)) {
        if (position === 0) { errors.push('เวลาอ่านบิลที่เหลือไม่พอ'); allUnavailable = false; }
        break;
      }
      if (!agents[agent]) { errors.push(`ไม่รู้จักตัวอ่าน ${agent}`); allUnavailable = false; continue; }
      let analysis;
      try {
        analysis = await agents[agent]({ task, dir, files, settings: { ...settings, model, timeoutMs: Math.min(settings.timeoutMs, left) } });
      } catch (error) {
        if (!(error instanceof AgentUnavailableError)) allUnavailable = false;
        const reason = error instanceof AgentUnavailableError ? 'ยังใช้ไม่ได้' : 'อ่านไม่สำเร็จ';
        errors.push(`${agent}: ${reason}`);
        continue;
      }
      await call('POST', `/api/receiving-runner/jobs/${task.job_id}/result`, { claim: task.claim, analysis, model: model || agent });
      await log(`อ่านแล้ว งาน ${task.job_id} (${task.pages.length} หน้า) ด้วย ${agent} ${Math.round((now() - started) / 1000)} วิ`);
      return 'done';
    }
    await call('POST', `/api/receiving-runner/jobs/${task.job_id}/fail`, { claim: task.claim, error: errors.join(' | ').slice(0, 500), unavailable: allUnavailable }).catch(() => {});
    await log(`อ่านไม่สำเร็จ งาน ${task.job_id}: ${errors.join(' | ').slice(0, 400)}`);
    return allUnavailable ? 'stop' : 'failed';
  } catch (error) {
    if (error?.status === 409) {
      await log(`เซิร์ฟเวอร์ไม่รับงาน ${task.job_id} แล้ว (409)`);
      return 'failed';
    }
    await call('POST', `/api/receiving-runner/jobs/${task.job_id}/fail`, { claim: task.claim }).catch(() => {});
    await log(`ดาวน์โหลดรูปหรือส่งผลไม่สำเร็จ งาน ${task.job_id}${error?.status ? ` (HTTP ${error.status})` : ''}`);
    return 'failed';
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

async function readToken(settings) {
  if (process.env.RECEIVING_RUNNER_TOKEN) return process.env.RECEIVING_RUNNER_TOKEN.trim();
  const candidates = settings.tokenFile ? [String(settings.tokenFile)] : TOKEN_FILES;
  for (const file of candidates) {
    const stat = await fs.stat(file).catch(() => null);
    if (!stat) continue;
    if ((stat.mode & 0o077) !== 0) exit(`ไฟล์ token ${file} ต้องตั้งสิทธิ์ 600 (chmod 600)`);
    return (await fs.readFile(file, 'utf8')).trim();
  }
  return exit(`ไม่พบ token: ตั้ง RECEIVING_RUNNER_TOKEN หรือสร้างไฟล์ ${candidates.join(' หรือ ')}`);
}

async function prepareWorkDir(settings) {
  await fs.mkdir(path.join(settings.workDir, 'logs'), { recursive: true });
  await fs.mkdir(path.join(settings.workDir, 'items'), { recursive: true });
  return async message => {
    const line = `${new Date().toISOString()} ${message}`;
    console.log(line);
    await fs.appendFile(path.join(settings.workDir, 'logs', `${new Date().toISOString().slice(0, 10)}.log`), `${line}\n`).catch(() => {});
  };
}

// ตัวเฝ้าเปิดได้ตัวเดียว: ไฟล์ lock ที่มี pid (ตัวเก่าตายแล้วยึดต่อได้)
async function acquireLock(settings) {
  const lockPath = path.join(settings.workDir, 'runner.lock');
  try {
    const handle = await fs.open(lockPath, 'wx'); await handle.writeFile(String(process.pid)); await handle.close();
  } catch (error) {
    if (error?.code !== 'EEXIST') throw error;
    const pid = Number(await fs.readFile(lockPath, 'utf8').catch(() => '0'));
    let alive = false; try { if (pid > 0 && pid !== process.pid) { process.kill(pid, 0); alive = true; } } catch { /* ตายแล้ว */ }
    if (alive) return null;
    await fs.rm(lockPath, { force: true });
    return acquireLock(settings);
  }
  return () => fs.rm(lockPath, { force: true });
}

// วนถามงาน: ต่อเซิร์ฟเวอร์ไม่ได้ = รอนานขึ้นทีละขั้น (5→60 วิ) และเขียน log เฉพาะตอนสถานะเปลี่ยน
export async function watchLoop({ call, settings, log, once = false, stopped = () => false, process: processTask = processReceivingTask }) {
  let backoff = 0; let lastProblem = '';
  while (!stopped()) {
    let task;
    try {
      task = (await call('POST', `/api/receiving-runner/claim?wait=${settings.waitSec}`))?.task || null;
      if (lastProblem) { await log('ต่อเซิร์ฟเวอร์ได้แล้ว'); lastProblem = ''; }
      backoff = 0;
    } catch (error) {
      const problem = error?.code || `HTTP ${error?.status || '?'}`;
      if (problem !== lastProblem) { await log(`ถามงานไม่สำเร็จ: ${error.message}`); lastProblem = problem; }
      backoff = Math.min(60000, backoff ? backoff * 2 : 5000);
      if (once) return 'error';
      await sleep(backoff);
      continue;
    }
    if (!task) { if (once) return 'empty'; continue; }
    const outcome = await processTask({ call, task, settings, log });
    if (once) return outcome;
    if (outcome === 'stop') { await log(`ตัวอ่านใช้ไม่ได้ พักรับงาน ${settings.pauseMs / 1000} วิ`); await sleep(settings.pauseMs); }
  }
  return 'stopped';
}

const launchdPlist = settings => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>${LAUNCHD_LABEL}</string>
  <key>ProgramArguments</key><array>
    <string>${process.execPath}</string><string>${SCRIPT_PATH}</string><string>watch</string>
    <string>--server</string><string>${settings.server}</string>
    <string>--agent</string><string>${settings.agent}</string>
    <string>--model</string><string>${settings.model}</string>
    <string>--fallback-agent</string><string>${settings.fallbackAgent || 'none'}</string>
    <string>--work-dir</string><string>${settings.workDir}</string>
  </array>
  <key>EnvironmentVariables</key><dict><key>PATH</key><string>${process.env.PATH}</string></dict>
  <key>KeepAlive</key><true/>
  <key>RunAtLoad</key><true/>
  <key>ThrottleInterval</key><integer>30</integer>
  <key>StandardOutPath</key><string>${path.join(LAUNCHD_LOG_DIR, 'out.log')}</string>
  <key>StandardErrorPath</key><string>${path.join(LAUNCHD_LOG_DIR, 'err.log')}</string>
</dict></plist>
`;

async function main() {
  const { command, flags } = parseArgs(process.argv.slice(2));
  const settings = settingsFrom(flags);
  if (command === 'watch' || command === 'once') {
    if (!AGENTS[settings.agent]) exit(`--agent ต้องเป็น codex หรือ claude (ได้ ${settings.agent})`);
    const log = await prepareWorkDir(settings);
    const release = await acquireLock(settings);
    if (!release) exit('มีตัวอ่านหน้ารับของเปิดอยู่แล้ว', 0);
    let stopping = false;
    const stop = () => { stopping = true; release().finally(() => process.exit(0)); };
    process.on('SIGTERM', stop); process.on('SIGINT', stop);
    const call = api(settings, await readToken(settings));
    await log(`เริ่ม ${command}: ${settings.agent} ${settings.model || ''} สำรอง ${settings.fallbackAgent || 'ไม่มี'} → ${settings.server}`);
    try {
      const outcome = await watchLoop({ call, settings: command === 'once' ? { ...settings, waitSec: Math.max(1, Number(flags['wait-sec']) || settings.waitSec) } : settings, log, once: command === 'once', stopped: () => stopping });
      if (command === 'once') await log(`จบ once: ${outcome}`);
    } finally { await release(); }
    return;
  }
  if (command === 'status') {
    console.log(JSON.stringify(await api(settings, await readToken(settings))('GET', '/api/receiving-runner/status'), null, 2));
    return;
  }
  if (command === 'doctor') {
    const check = async (label, fn) => { try { console.log(`✓ ${label}: ${await fn()}`); } catch (error) { console.log(`✗ ${label}: ${error.message}`); } };
    await check('Node', async () => process.version);
    for (const agent of [settings.agent, settings.fallbackAgent].filter(Boolean)) {
      await check(`ตัว AI (${agent})`, async () => {
        const result = await runProcess(agent === 'codex' ? settings.codexBin : settings.claudeBin, ['--version'], { cwd: os.homedir(), input: '', timeoutMs: 30000 });
        if (result.code !== 0) throw new Error(result.stderr.trim() || `exit ${result.code}`);
        return result.stdout.trim();
      });
    }
    await check('token', async () => `${(await readToken(settings)).length} ตัวอักษร`);
    await check(`server ${settings.server}`, async () => JSON.stringify(await api(settings, await readToken(settings))('GET', '/api/receiving-runner/status')));
    await check('ที่เก็บรูปชั่วคราว', async () => { await prepareWorkDir(settings); return settings.workDir; });
    return;
  }
  const plistPath = path.join(os.homedir(), 'Library', 'LaunchAgents', `${LAUNCHD_LABEL}.plist`);
  if (command === 'install-launchd') {
    await fs.mkdir(LAUNCHD_LOG_DIR, { recursive: true });
    await fs.writeFile(plistPath, launchdPlist(settings));
    console.log(`เขียน ${plistPath} (เปิดค้าง)`);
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
  exit(`ไม่รู้จักคำสั่ง ${command} (ใช้ watch, once, status, doctor, install-launchd, uninstall-launchd)`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === SCRIPT_PATH) main().catch(error => exit(error.message));
