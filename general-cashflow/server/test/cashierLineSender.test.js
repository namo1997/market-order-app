import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { DEFAULT_STEPS, bangkokNow, insideWindow, loadConfig, loadState, planSends, saveState, typeIntoLine } from '../../scripts/cashier-line-sender.mjs';

const summary = { today: '2026-12-15', messages: [
  { branch_code: 'KK', text: 'สรุปยอดสาขาคันคลอง' },
  { branch_code: 'SK', text: 'สรุปยอดสาขาสันกำแพง' }
] };

test('each branch goes to its own group, once per day, and a branch without a group is skipped', () => {
  const config = { groups: { KK: 'แคชเชียร์คันคลอง' } };
  const plan = planSends({ summary, config, state: { sent: {} } });
  assert.deepEqual(plan.map((p) => [p.branch_code, p.group, p.key]), [['KK', 'แคชเชียร์คันคลอง', '2026-12-15:KK']]);
  assert.deepEqual(planSends({ summary, config, state: { sent: { '2026-12-15:KK': 'x' } } }), []);
  assert.deepEqual(planSends({ summary, config: { groups: { KK: 'a', SK: 'b' } }, state: { sent: {} }, only: 'SK' }).map((p) => p.group), ['b']);
});

test('sending is allowed only between 10:30 and 18:00 Bangkok time', () => {
  const at = (iso) => bangkokNow(Date.parse(iso));
  assert.deepEqual(at('2026-12-15T03:30:00Z'), { date: '2026-12-15', minutes: 630 });
  assert.equal(insideWindow(at('2026-12-15T03:29:00Z'), {}), false);
  assert.equal(insideWindow(at('2026-12-15T03:30:00Z'), {}), true);
  assert.equal(insideWindow(at('2026-12-15T11:00:00Z'), {}), false);
});

test('LINE is driven by pasting the group name and the note, never by typing Thai keys', async () => {
  const scripts = [];
  const copies = [];
  const steps = DEFAULT_STEPS.filter((s) => !s.delay);
  await typeIntoLine({ group: 'แคชเชียร์คันคลอง', text: 'สรุปยอด\nบรรทัดสอง', steps, run: (s) => scripts.push(s), copy: (t) => copies.push(t) });
  assert.deepEqual(copies, ['แคชเชียร์คันคลอง', 'สรุปยอด\nบรรทัดสอง']);
  assert.equal(scripts[0], 'tell application "LINE" to activate');
  assert.ok(scripts.includes('tell application "System Events" to keystroke "f" using {command down}'));
  assert.equal(scripts.filter((s) => s.includes('keystroke "v" using {command down}')).length, 2);
  assert.equal(scripts.at(-1), 'tell application "System Events" to key code 36');
  assert.ok(scripts.every((s) => !/[฀-๿]/.test(s)), 'no Thai text goes through keystrokes');
});

test('config needs group names; state is saved privately and survives a reload', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cashier-line-'));
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ api: 'https://example.invalid' }));
  assert.throws(() => loadConfig(dir), /groups/);
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ groups: { KK: 'a' } }));
  const config = loadConfig(dir);
  assert.equal(config.sendAfter, '10:30');
  assert.equal(config.steps, DEFAULT_STEPS);
  assert.deepEqual(loadState(dir), { sent: {} });
  saveState({ sent: { '2026-12-15:KK': 'now' } }, dir);
  assert.deepEqual(loadState(dir), { sent: { '2026-12-15:KK': 'now' } });
  assert.equal(fs.statSync(path.join(dir, 'state.json')).mode & 0o777, 0o600);
});
