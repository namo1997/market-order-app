#!/usr/bin/env node
// iMac sender for the daily cashier note (see docs/cashier-line-imac.md).
// Fetches /api/reports/cashier-daily-summary and types each branch's note into
// that branch's cashier LINE group with the LINE desktop app, as a person would.
// Default is a dry run that only prints. Sends only with --send, once per day per branch.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const CONFIG_DIR = process.env.CASHIER_LINE_SENDER_DIR || path.join(os.homedir(), '.config', 'cashier-line-sender');
const DEFAULT_API = 'https://general-cashflow-production.up.railway.app';
// LINE for Mac: focus chat search, paste the group name, open the first match,
// paste the note, press Return to send. Calibrate on the iMac with --test-text.
export const DEFAULT_STEPS = [
  { activate: 'LINE' }, { delay: 1.2 },
  { keys: 'f', modifiers: ['command'] }, { delay: 0.6 },
  { keys: 'a', modifiers: ['command'] },
  { paste: 'group' }, { delay: 1.5 },
  { keyCode: 125 }, { delay: 0.4 }, // down arrow: first result
  { keyCode: 36 }, { delay: 1.5 },  // return: open chat
  { paste: 'text' }, { delay: 0.8 },
  { keyCode: 36 }, { delay: 1.0 }   // return: send
];

export const bangkokNow = (ms = Date.now()) => {
  const d = new Date(ms + 7 * 3600000);
  return { date: d.toISOString().slice(0, 10), minutes: d.getUTCHours() * 60 + d.getUTCMinutes() };
};
const toMinutes = (hhmm) => { const [h, m] = String(hhmm).split(':').map(Number); return h * 60 + m; };
export const insideWindow = (now, config) => now.minutes >= toMinutes(config.sendAfter || '10:30') && now.minutes < toMinutes(config.sendBefore || '18:00');
export const stateKey = (date, branch) => `${date}:${branch}`;

export const loadConfig = (dir = CONFIG_DIR) => {
  const file = path.join(dir, 'config.json');
  const config = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!config.groups || typeof config.groups !== 'object') throw new Error(`${file}: "groups" must map branch code to LINE group name`);
  return { api: DEFAULT_API, sendAfter: '10:30', sendBefore: '18:00', steps: DEFAULT_STEPS, ...config };
};
export const loadState = (dir = CONFIG_DIR) => {
  try { return JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8')); } catch { return { sent: {} }; }
};
export const saveState = (state, dir = CONFIG_DIR) => {
  const file = path.join(dir, 'state.json');
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(state, null, 2), { mode: 0o600 });
  fs.renameSync(`${file}.tmp`, file);
};

/** Which notes to send now; skips branches without a group and ones already sent today. */
export const planSends = ({ summary, config, state, only = null }) => summary.messages
  .filter((m) => !only || m.branch_code === only)
  .map((m) => ({ ...m, group: config.groups[m.branch_code] || null, key: stateKey(summary.today, m.branch_code) }))
  .filter((m) => m.group && !state.sent?.[m.key]);

const appleScriptFor = (step) => {
  if (step.activate) return `tell application ${JSON.stringify(step.activate)} to activate`;
  if (step.keys) return `tell application "System Events" to keystroke ${JSON.stringify(step.keys)}${step.modifiers?.length ? ` using {${step.modifiers.map((m) => `${m} down`).join(', ')}}` : ''}`;
  if (step.keyCode !== undefined) return `tell application "System Events" to key code ${Number(step.keyCode)}`;
  return null;
};
const pbcopy = (text) => execFileSync('pbcopy', { input: text, env: { ...process.env, LANG: 'en_US.UTF-8', LC_ALL: 'en_US.UTF-8' } });
const pbpaste = () => { try { return execFileSync('pbpaste', { env: { ...process.env, LANG: 'en_US.UTF-8' } }); } catch { return null; } };
const sleep = (seconds) => new Promise((resolve) => setTimeout(resolve, seconds * 1000));

export const typeIntoLine = async ({ group, text, steps, run = (script) => execFileSync('osascript', ['-e', script]), copy = pbcopy }) => {
  for (const step of steps) {
    if (step.delay) { await sleep(step.delay); continue; }
    if (step.paste) {
      copy(step.paste === 'group' ? group : text);
      run('tell application "System Events" to keystroke "v" using {command down}');
      continue;
    }
    const script = appleScriptFor(step);
    if (!script) throw new Error(`Unknown step ${JSON.stringify(step)}`);
    run(script);
  }
};

const fetchSummary = async (config, date) => {
  const token = fs.readFileSync(path.join(CONFIG_DIR, 'token'), 'utf8').trim();
  const url = new URL('/api/reports/cashier-daily-summary', config.api);
  if (date) url.searchParams.set('date', date);
  const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.success) throw new Error(`summary ${response.status}: ${body.message || 'failed'}`);
  return body.data;
};

const log = (line) => console.log(`[${new Date().toISOString()}] ${line}`);

const main = async (argv) => {
  const arg = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : null; };
  const send = argv.includes('--send');
  const config = loadConfig();
  const only = arg('--only');
  const testText = arg('--test-text');
  if (testText) {
    if (!only || !config.groups[only]) throw new Error('--test-text needs --only <branch> with a group in config.json');
    log(`${send ? 'SEND' : 'DRY'} test → ${only} "${config.groups[only]}": ${testText}`);
    if (send) await typeIntoLine({ group: config.groups[only], text: testText, steps: config.steps });
    return;
  }
  const now = bangkokNow();
  if (send && !argv.includes('--any-time') && !insideWindow(now, config)) { log(`outside ${config.sendAfter}-${config.sendBefore}; nothing sent`); return; }
  const summary = await fetchSummary(config, arg('--date'));
  const state = loadState();
  const plan = planSends({ summary, config, state, only });
  if (!plan.length) { log(`nothing to send for ${summary.today}`); return; }
  const previousClipboard = send ? pbpaste() : null;
  try {
    for (const item of plan) {
      log(`${send ? 'SEND' : 'DRY'} ${item.branch_code} → "${item.group}"\n${item.text}`);
      if (!send) continue;
      await typeIntoLine({ group: item.group, text: item.text, steps: config.steps });
      state.sent = { ...state.sent, [item.key]: new Date().toISOString() };
      saveState(state);
    }
  } finally {
    if (previousClipboard !== null) pbcopy(previousClipboard);
  }
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((error) => { console.error(`[${new Date().toISOString()}] ERROR ${error.message}`); process.exitCode = 1; });
}
