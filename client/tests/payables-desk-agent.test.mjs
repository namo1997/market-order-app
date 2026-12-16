import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { historyLine } from '../src/pages/payables/payables-desk-logic.js';
import { AGENT_REASON_HEADER, AGENT_REASON_KEY, AGENT_REASON_MAX, agentReasonHeaders, cleanReason, reasonMissing, reasonReady } from '../src/pages/payables/payables-agent-logic.js';

// เจ้าของ 16 ธ.ค. 2569: "ทางเข้าของผมสำหรับเทสต์ สามารถแก้ไขได้ด้วยแต่มี log บันทึก"
// หน้าคอมโหมด Claude: ช่องเหตุผล → header X-Payables-Agent-Reason เฉพาะคำขอเขียน · ประวัติบิลขึ้น "เหตุผล: …" ให้ทุกคนเห็น
const read = path => readFile(new URL(path, import.meta.url), 'utf8');
const TODAY = '2026-12-16';

test('reason header: only for writes in Claude mode with 3–200 characters, URI-encoded; never for PIN sessions or reads', () => {
  assert.equal(AGENT_REASON_HEADER, 'X-Payables-Agent-Reason'); assert.equal(AGENT_REASON_KEY, 'payables_agent_reason'); assert.equal(AGENT_REASON_MAX, 200);
  assert.deepEqual(agentReasonHeaders({ agent: true, write: true, reason: '  แก้ยอด   ตามบิล\n' }), { 'X-Payables-Agent-Reason': encodeURIComponent('แก้ยอด ตามบิล') });
  assert.equal(decodeURIComponent(agentReasonHeaders({ agent: true, write: true, reason: 'ทดสอบ' })['X-Payables-Agent-Reason']), 'ทดสอบ');
  assert.match(agentReasonHeaders({ agent: true, write: true, reason: 'ทดสอบ' })['X-Payables-Agent-Reason'], /^[\x21-\x7e]+$/, 'ASCII only on the wire');
  assert.deepEqual(agentReasonHeaders({ agent: false, write: true, reason: 'ทดสอบ' }), {}, 'PIN session: never');
  assert.deepEqual(agentReasonHeaders({ agent: 'yes', write: true, reason: 'ทดสอบ' }), {}, 'only an explicit true');
  assert.deepEqual(agentReasonHeaders({ agent: true, write: false, reason: 'ทดสอบ' }), {}, 'reads: never');
  assert.deepEqual(agentReasonHeaders({ agent: true, write: true, reason: 'ab' }), {}, 'too short: not sent (the server answers AGENT_REASON_REQUIRED)');
  assert.deepEqual(agentReasonHeaders({ agent: true, write: true, reason: '   ' }), {});
  assert.deepEqual(agentReasonHeaders({ agent: true, write: true, reason: 'ก'.repeat(201) }), {});
  assert.deepEqual(agentReasonHeaders(), {});
  assert.equal(reasonReady('abc'), true); assert.equal(reasonReady('ก'.repeat(200)), true); assert.equal(reasonReady('😀😀'), false, 'counted as characters');
  assert.equal(cleanReason(null), '');
  assert.equal(reasonMissing({ response: { data: { code: 'AGENT_REASON_REQUIRED' } } }), true);
  assert.equal(reasonMissing({ response: { data: { code: 'PAID_LOCKED' } } }), false); assert.equal(reasonMissing(null), false);
});

test('history: Claude edits of a real bill show "เหตุผล: …" on their own line, the reason is never listed as a changed field; restores not re-queued say so', () => {
  const line = (action, changes, kind = 'agent') => historyLine({ id: 1, created_at: '2026-12-16T07:05:00.000Z', actor_kind: kind, actor_name: kind === 'agent' ? 'Claude (ทดสอบ)' : 'บัญชี (PIN)', action, changes }, TODAY);
  const edit = line('update', { total: [500, 480], agent_reason: 'ทดสอบแก้ยอด' });
  assert.deepEqual({ who: edit.who, what: edit.what, reason: edit.reason }, { who: 'Claude (ทดสอบ)', what: 'แก้ยอดรวม 500.00 → 480.00', reason: 'เหตุผล: ทดสอบแก้ยอด' });
  assert.deepEqual([line('update', { agent_reason: 'ตรวจซ้ำ' }).what, line('update', { agent_reason: 'ตรวจซ้ำ' }).reason], ['แก้บิล', 'เหตุผล: ตรวจซ้ำ']);
  assert.equal(line('void', { status: 'saved', agent_reason: 'ลบเพื่อทดสอบ' }).reason, 'เหตุผล: ลบเพื่อทดสอบ');
  assert.equal(line('pay', { paid_at: '2026-12-16', method: 'cash', agent_reason: 'ทดสอบจ่าย' }).what, 'ทำเครื่องหมายจ่ายแล้ว · 16 ธ.ค. 2569 · เงินสด');
  assert.ok(!('reason' in line('update', { total: [1, 2] }, 'pin')), 'people: no reason line, the answer is as before');
  assert.ok(!('reason' in line('update', null))); assert.ok(!('reason' in line('update', { agent_reason: '  ' })));
  assert.equal(line('update', { agent_reason: 'ก'.repeat(300) }).reason.length, 'เหตุผล: '.length + 200);
  assert.equal(line('restore', { status: 'draft', read: 'none', read_skipped: 'agent', agent_reason: 'กู้คืน' }).what, 'กู้คืน กลับเป็นร่าง · ไม่ส่งเข้าคิว AI (Claude กู้คืน) กด "ให้ AI อ่านใหม่" ได้');
  assert.equal(line('restore', { status: 'draft', read: 'none' }, 'pin').what, 'กู้คืน กลับเป็นร่าง · กด "ให้ AI อ่านใหม่" ได้', 'as before for people');
});

test('wiring: the API sends the reason only on writes of the confirmed Claude token, PIN login resets it; the desk field exists only in Claude mode and is focused on AGENT_REASON_REQUIRED', async () => {
  const api = await read('../src/api/payables.js');
  const page = await read('../src/pages/payables/PayablesDesk.jsx');
  assert.match(api, /const agent = Boolean\(token\) && token === agentFor;/, 'only the token the desk confirmed with whoami');
  assert.match(api, /\.\.\.agentReasonHeaders\(\{ agent, write, reason: agent && write \? readReason\(\) : '' \}\)/);
  assert.match(api, /payablesSession\.set\(result\.token\);\n\s+agentFor = '';/, 'a PIN login is never Claude');
  for (const name of ['create', 'uploadPage', 'read', 'update', 'remove', 'restore', 'pay', 'unpay']) {
    assert.match(api, new RegExp(`\\n  ${name}: [^\\n]*written\\(apiClient\\.(post|put|delete)\\([^\\n]*writeConfig\\(`), `${name} is a write`);
  }
  for (const name of ['suppliers', 'summary', 'bills', 'get', 'deleted', 'history', 'whoami']) {
    assert.match(api, new RegExp(`\\n  ${name}: [^\\n]*data\\(apiClient\\.get\\([^\\n]*config\\(`), `${name} is a read`);
  }
  assert.match(api, /if \(reasonMissing\(failure\) && onReasonMissing\) onReasonMissing\(\); throw failure;/, 'the error still reaches the page');
  assert.match(page, /useEffect\(\(\) => \{ payablesAgent\.set\(agent \? who\.token : ''\); return \(\) => payablesAgent\.set\(''\); \}, \[agent, who\.token\]\);/);
  assert.match(page, /payablesAgent\.onReasonMissing\(\(\) => reasonRef\.current\?\.focus\(\)\)/);
  assert.match(page, /\{agent && <label className="pbd-agent-reason">เหตุผลที่แก้บิลจริง\n\s+<input ref=\{reasonRef\} type="text" maxLength=\{AGENT_REASON_MAX\} value=\{reason\}/, 'rendered only in Claude mode');
  assert.match(page, /onChange=\{event => \{ setReason\(event\.target\.value\); payablesAgent\.setReason\(event\.target\.value\); \}\}/, 'kept in sessionStorage');
  assert.equal(page.match(/เหตุผลที่แก้บิลจริง/g).length, 1);
  assert.match(page, /\{line\.reason && <span className="pbd-history-reason">\{line\.reason\}<\/span>\}/);
  assert.match(api, /sessionStorage\.(getItem|setItem)\(AGENT_REASON_KEY/); assert.doesNotMatch(api, /localStorage/);
  assert.doesNotMatch(await read('../src/pages/payables/Payables.jsx'), /payablesAgent|Agent-Reason|เหตุผลที่แก้/, 'the phone page is unchanged');
  const css = await read('../src/pages/payables/payables-desk.css');
  assert.match(css, /\.solao \.pbd-agent-reason \{/); assert.match(css, /\.solao \.pbd-history-reason \{ grid-column: 1 \/ -1;/);
});

test('the reason helpers live in their own small module: no imports, used by the API and the desk; the phone bundle does not pull the desk logic; undo-only fields stay out of the history text', async () => {
  const own = await read('../src/pages/payables/payables-agent-logic.js');
  assert.doesNotMatch(own, /^import /m, 'no imports');
  const api = await read('../src/api/payables.js');
  assert.match(api, /from '\.\.\/pages\/payables\/payables-agent-logic\.js';/);
  assert.doesNotMatch(api, /payables-desk-logic/, 'the API (also used by the phone page) does not import the desk logic');
  assert.match(await read('../src/pages/payables/PayablesDesk.jsx'), /import \{ AGENT_REASON_MAX, reasonReady \} from '\.\/payables-agent-logic';/);
  assert.doesNotMatch(await read('../src/pages/payables/payables-desk-logic.js'), /AGENT_REASON_HEADER|agentReasonHeaders/, 'defined once');
  for (const file of ['Payables.jsx', 'payables-logic.js']) assert.doesNotMatch(await read(`../src/pages/payables/${file}`), /agent-logic|desk-logic/);
  const line = historyLine({ id: 1, created_at: '2026-12-16T07:05:00.000Z', actor_kind: 'agent', actor_name: 'Claude (ทดสอบ)', action: 'update',
    changes: { total: [500, 510], shop: ['ก', 'ข'], supplier_key: ['sm:1', 'sm:2'], total_source: ['ai', 'bill'], agent_reason: 'แก้ร้าน' } }, TODAY);
  assert.equal(line.what, 'แก้ยอดรวม 500.00 → 510.00 · แก้ร้าน ก → ข'); assert.equal(line.reason, 'เหตุผล: แก้ร้าน');
});
