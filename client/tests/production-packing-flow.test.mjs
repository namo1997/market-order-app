// หน้าจัดของส่งสาขาแบบใหม่ (1 ธ.ค. 2026): ผลจาก server → จอไหน/ปุ่มอะไร, เลือกสาขา, ปุ่มตัวเลข
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  BRANCH_COLORS,
  adjustOutcome,
  applyKey,
  branchColor,
  branchProgress,
  closedBranchOutcome,
  dateLabel,
  doneOutcome,
  isBranchComplete,
  misreadOutcome,
  nextOpenBranch,
  parseTyped,
  pickStartBranch,
  requestFailedOutcome,
  scanOutcome,
  shortBranchName,
  splitLines,
  undoFailedOutcome,
  countManualLines,
  lineManual
} from '../src/pages/production/packingFlow.js';

const line = (overrides = {}) => ({ product_id: 146, product_name: 'หน่อไม้ซุป', unit: 'ถุง', ordered: 4, packed: 3, ...overrides });
const ids = (outcome) => outcome.actions.map((action) => action.id);

test('scan ok is the only result shown as counted; it carries the entry id for one-tap undo', () => {
  const ok = scanOutcome({ status: 'ok', entry_id: 91, quantity: 1, line: line() }, { targetName: 'สาขาคันคลอง' });
  assert.equal(ok.kind, 'ok');
  assert.equal(ok.tone, 'ok');
  assert.equal(ok.entryId, 91);
  assert.equal(ok.name, 'หน่อไม้ซุป');
  assert.equal(ok.text, '3/4 ถุง');
  const over = scanOutcome({ status: 'ok', entry_id: 92, over_quantity: 1, line: line({ packed: 5 }) });
  assert.equal(over.tone, 'warn');
  assert.equal(over.note, 'เกิน');
  const moved = scanOutcome({ status: 'ok', entry_id: 93, moved_from: { branch_id: 3 }, line: line() });
  assert.equal(moved.note, 'ย้ายมา');
  // ไม่มีผลใดนอกจาก ok ที่เป็น kind ok
  for (const status of ['invalid', 'not_found', 'beyond_batch', 'withdrawn', 'duplicate', 'not_in_order', 'branch_packed', 'old_lot', 'over', 'weird', undefined]) {
    assert.notEqual(scanOutcome({ status, same_branch: false }).kind, 'ok', String(status));
  }
});

test('same sticker into the same branch is a soft notice, not a blocking screen', () => {
  const soft = scanOutcome({ status: 'duplicate', same_branch: true, sticker: { product_name: 'ไส้อั่ว' } });
  assert.equal(soft.kind, 'soft');
  assert.equal(soft.text, 'ยิงดวงนี้แล้ว ไม่นับเพิ่ม');
});

test('wrong-branch cases block with the one-tap fix', () => {
  // ของสาขาอื่น → ใส่สาขานั้น / เอาออก
  const other = scanOutcome(
    { status: 'not_in_order', sticker: { product_name: 'ไส้อั่ว' }, ordered_by: [{ branch_id: 3, branch_name: 'สาขาสันกำแพง', ordered: 2, packed: 0 }] },
    { targetName: 'สาขาคันคลอง' }
  );
  assert.equal(other.kind, 'block');
  assert.equal(other.tone, 'warn');
  assert.equal(other.sound, 'alert');
  assert.equal(other.title, 'ของ สันกำแพง');
  assert.deepEqual(ids(other), ['put', 'dismiss']);
  assert.equal(other.actions[0].label, 'ใส่ สันกำแพง');
  assert.equal(other.actions[0].branchId, 3);
  // หลายสาขาสั่ง: ปุ่มละสาขา สาขาที่ยังขาดก่อน
  const many = scanOutcome({
    status: 'not_in_order',
    sticker: { product_name: 'ไส้อั่ว' },
    ordered_by: [{ branch_id: 4, branch_name: 'สาขาเต็ม', ordered: 1, packed: 1 }, { branch_id: 5, branch_name: 'สาขาขาด', ordered: 2, packed: 0 }]
  }, { targetName: 'สาขาคันคลอง' });
  assert.deepEqual(many.actions.map((a) => a.branchId ?? a.id), [5, 4, 'dismiss']);
  assert.equal(many.title, 'ไม่ใช่ของ คันคลอง');
  // ไม่มีใครสั่ง
  const nobody = scanOutcome({ status: 'not_in_order', sticker: { product_name: 'แหนมหม้อ' }, ordered_by: [] });
  assert.equal(nobody.tone, 'bad');
  assert.equal(nobody.sound, 'error');
  assert.equal(nobody.title, 'ไม่มีสาขาไหนสั่ง');
  assert.deepEqual(ids(nobody), ['dismiss']);
  // ดวงอยู่สาขาอื่น → ย้ายมา / เอาออก
  const held = scanOutcome(
    { status: 'duplicate', same_branch: false, packed_to: 'สาขาสันกำแพง', packed_to_branch_id: 3, entry_id: 7, sticker: { product_name: 'หน่อไม้ซุป' } },
    { targetName: 'สาขาคันคลอง' }
  );
  assert.equal(held.title, 'ดวงนี้อยู่ สันกำแพง');
  assert.deepEqual(ids(held), ['move', 'dismiss']);
  assert.equal(held.actions[0].label, 'ย้ายมา คันคลอง');
  // ซ้ำแต่ไม่รู้ว่าอยู่ที่ไหน (ชนกันตอนบันทึก) → ไม่มีปุ่มย้าย
  assert.deepEqual(ids(scanOutcome({ status: 'duplicate', same_branch: false, packed_to: null })), ['dismiss']);
});

test('over / old lot: safe choice first, confirming resends with the allow flag', () => {
  const over = scanOutcome({ status: 'over', quantity: 1, over_by: 1, line: line({ packed: 4, ordered: 4 }), sticker: { product_name: 'หน่อไม้ซุป' } });
  assert.equal(over.title, 'ครบแล้ว');
  assert.equal(over.detail, 'หน่อไม้ซุป 4/4 ถุง');
  assert.deepEqual(ids(over), ['dismiss', 'allow_over']);
  assert.equal(over.actions[1].label, 'ส่งเกิน 1 ถุง');
  const old = scanOutcome({ status: 'old_lot', age_days: 9, max_age_days: 7, sticker: { product_name: 'หน่อไม้ซุป' } });
  assert.equal(old.title, 'ล็อตเก่า 9 วัน');
  assert.deepEqual(ids(old), ['dismiss', 'allow_old']);
});

test('dead stickers, closed branch and network failures each have their own blocking screen', () => {
  const beyond = scanOutcome({ status: 'beyond_batch' });
  assert.equal(beyond.title, 'ดวงนี้ใช้ไม่ได้');
  assert.equal(beyond.tone, 'bad');
  // ล็อตก่อนวันเริ่มใช้สติกเกอร์: ยิงไม่ได้ ไม่มีปุ่มยืนยันผ่าน
  const beforeStart = scanOutcome({ status: 'before_start', sticker: { product_name: 'หน่อไม้ซุป' } });
  assert.equal(beforeStart.kind, 'block');
  assert.equal(beforeStart.tone, 'bad');
  assert.equal(beforeStart.title, 'ล็อตเก่า ยิงไม่ได้');
  assert.equal(beforeStart.detail, 'หน่อไม้ซุป · แตะแถวใส่จำนวนเอง');
  assert.deepEqual(beforeStart.actions.map((a) => a.id), ['dismiss']);
  assert.equal(scanOutcome({ status: 'before_start' }).detail, 'แตะแถวใส่จำนวนเอง');
  const withdrawn = scanOutcome({ status: 'withdrawn', withdrawal: { withdrawal_number: 'WDR-1' } });
  assert.equal(withdrawn.title, 'ดวงนี้เบิกไปแล้ว');
  assert.equal(withdrawn.detail, 'WDR-1');
  const notFound = scanOutcome({ status: 'not_found' }, { code: '001462910002' });
  assert.equal(notFound.detail, '0014 6291 0002');
  assert.equal(scanOutcome({ status: 'invalid' }).title, 'ยิงใหม่');
  assert.equal(misreadOutcome().title, 'ยิงใหม่');
  const closed = scanOutcome({ status: 'branch_packed', branch_id: 1, branch_name: 'สาขาคันคลอง', sticker: { product_name: 'หน่อไม้ซุป' } });
  assert.equal(closed.title, 'คันคลอง ปิดแล้ว');
  assert.deepEqual(ids(closed), ['reopen', 'dismiss']);
  assert.equal(closed.actions[0].branchId, 1);
  const failed = requestFailedOutcome();
  assert.equal(failed.title, 'ยังไม่ได้บันทึก');
  assert.deepEqual(ids(failed), ['retry', 'dismiss']);
  // ผลแปลก ๆ ไม่ถือว่านับแล้ว
  assert.equal(scanOutcome({}).title, 'ยังไม่ได้บันทึก');
  assert.equal(closedBranchOutcome({ branch_id: 3, branch_name: 'สาขาสันกำแพง' }).actions[0].label, 'เปิดแก้ สันกำแพง');
});

test('manual quantity: ok carries the entry id, over asks, below stickers explains', () => {
  const ok = adjustOutcome({ status: 'ok', entry_id: 12, line: line({ unit: 'กก.', ordered: 2.5, packed: 2.5 }) });
  assert.equal(ok.kind, 'ok');
  assert.equal(ok.entryId, 12);
  assert.equal(ok.text, '2.5/2.5 กก.');
  assert.equal(adjustOutcome({ status: 'ok', unchanged: true, entry_id: 5, line: line() }).entryId, null);
  const over = adjustOutcome({ status: 'over', over_by: 0.5, line: line({ unit: 'กก.', ordered: 2.5, packed: 0 }) });
  assert.deepEqual(ids(over), ['dismiss', 'allow_over']);
  assert.equal(over.actions[1].label, 'ส่งเกิน 0.5 กก.');
  const below = adjustOutcome({ status: 'below_stickers', sticker_quantity: 2, line: line() });
  assert.equal(below.title, 'ยิงสติกเกอร์ไว้ 2 ถุง');
  assert.deepEqual(ids(adjustOutcome({ status: 'branch_packed', branch_id: 1, branch_name: 'สาขาคันคลอง', line: line() })), ['reopen', 'dismiss']);
});

test('undo failures: closed branch offers reopen, already gone just refreshes', () => {
  const closed = undoFailedOutcome({ response: { status: 409 } }, { branchId: 1, branchName: 'สาขาคันคลอง' });
  assert.deepEqual(ids(closed), ['reopen', 'dismiss']);
  assert.equal(closed.actions[0].branchId, 1);
  assert.equal(undoFailedOutcome({ response: { status: 404 } }).kind, 'gone');
  assert.equal(undoFailedOutcome(new Error('network')).title, 'ยังไม่ได้บันทึก');
});

test('opening the page lands on the first unfinished branch; finishing offers the next one', () => {
  const branches = [
    { branch_id: 1, branch_name: 'สาขาคันคลอง', packed_at: '2026-12-01T03:00:00Z', needs_more: false },
    { branch_id: 3, branch_name: 'สาขาสันกำแพง', packed_at: null },
    { branch_id: 5, branch_name: 'สาขาหางดง', packed_at: null }
  ];
  assert.equal(pickStartBranch(branches), 3);
  assert.equal(pickStartBranch([{ ...branches[0], needs_more: true }, branches[1]]), 1, 'order changed after closing = unfinished');
  assert.equal(pickStartBranch([branches[0]]), 1, 'everything done: still open the first');
  assert.equal(pickStartBranch([]), null);
  assert.equal(nextOpenBranch(branches, 3).branch_id, 5);
  assert.equal(nextOpenBranch(branches, 5).branch_id, 3);
  assert.equal(nextOpenBranch([branches[0], branches[1]], 3), null);
  const done = doneOutcome({ branchName: 'สาขาสันกำแพง', next: branches[2] });
  assert.equal(done.title, 'สันกำแพง ครบ');
  assert.deepEqual(ids(done), ['next']);
  assert.equal(done.actions[0].label, 'ต่อไป หางดง');
  assert.equal(doneOutcome({ branchName: 'สาขาคันคลอง', short: 2, next: branches[1] }).title, 'คันคลอง ส่งขาด 2');
  assert.equal(doneOutcome({ branchName: 'สาขาคันคลอง', next: null }).title, 'ครบทุกสาขา');
});

test('missing lines on top, finished ones folded; completion counts only ordered lines', () => {
  const lines = [
    line({ product_id: 1, ordered: 4, packed: 2 }),
    line({ product_id: 2, ordered: 5, packed: 5 }),
    line({ product_id: 3, ordered: 2.5, packed: 2.4996 }),
    line({ product_id: 4, ordered: 3, packed: 4 }),
    line({ product_id: 5, ordered: 0, packed: 1, removed: true })
  ];
  const { rest, done } = splitLines(lines);
  assert.deepEqual(rest.map((l) => l.product_id), [1]);
  assert.deepEqual(done.map((l) => l.product_id), [2, 3, 4, 5]);
  assert.deepEqual(branchProgress(lines), { done: 3, total: 4 });
  assert.equal(isBranchComplete(lines), false);
  assert.equal(isBranchComplete(lines.slice(1)), true);
  assert.equal(isBranchComplete([]), false);
});

test('keypad: exact decimals for weighed goods', () => {
  const type = (keys) => keys.reduce((typed, key) => applyKey(typed, key), '');
  assert.equal(type(['2', '.', '5']), '2.5');
  assert.equal(type(['.', '5']), '0.5');
  assert.equal(type(['0', '0', '7']), '7');
  assert.equal(type(['1', '.', '2', '.', '5']), '1.25');
  assert.equal(type(['1', '.', '2', '3', '4', '5']), '1.234');
  assert.equal(type(['1', '2', 'del']), '1');
  assert.equal(parseTyped('2.5'), 2.5);
  assert.equal(parseTyped('3.'), 3);
  assert.equal(parseTyped(''), null);
  assert.equal(parseTyped('.'), null);
});

test('header: branch colour per tab, short name, Thai date and a warning when not today', () => {
  assert.equal(branchColor(0), '#1d4ed8');
  assert.equal(branchColor(1), '#7c3aed');
  assert.equal(branchColor(BRANCH_COLORS.length), branchColor(0));
  // สีสาขาต้องไม่ใช่สีผลสแกน (เขียว/เหลือง/แดง) และไม่ซ้ำกันในชุด
  assert.equal(new Set(BRANCH_COLORS).size, BRANCH_COLORS.length);
  for (const status of ['#059669', '#d97706', '#dc2626']) assert.ok(!BRANCH_COLORS.includes(status));
  assert.equal(shortBranchName('สาขาคันคลอง'), 'คันคลอง');
  assert.equal(shortBranchName('ครัวกลาง'), 'ครัวกลาง');
  assert.deepEqual(dateLabel('2026-12-01', '2026-12-01'), { isToday: true, text: 'วันนี้ · อ. 1 ธ.ค.' });
  assert.deepEqual(dateLabel('2026-11-30', '2026-12-01'), { isToday: false, text: 'จ. 30 พ.ย.' });
});

test('scanner/camera pieces: misread reported, Enter after a burst never presses a focused button, inline camera, alert tone', async () => {
  const wedge = readFileSync(new URL('../src/components/scan/useWedgeScanner.js', import.meta.url), 'utf8');
  assert.match(wedge, /if \(code\) event\.preventDefault\(\);/);
  assert.match(wedge, /onMisreadRef\.current\?\.\(code\)/);
  const camera = readFileSync(new URL('../src/components/scan/CameraScanner.jsx', import.meta.url), 'utf8');
  assert.match(camera, /if \(variant === 'inline'\)/);
  assert.match(camera, /pausedRef\.current\) return;/);
  assert.match(camera, /return createPortal\(/, 'full-screen mode still there for other pages');
  const { SCAN_TONES, SCAN_VIBRATION } = await import('../src/components/scan/scanFeedback.js');
  assert.equal(SCAN_TONES.alert.filter((step) => step.freq).length, 2);
  assert.ok(SCAN_TONES.alert.every((step) => !step.freq || step.freq < 500));
  assert.ok(SCAN_VIBRATION.alert.length > SCAN_VIBRATION.warn.length);
});

test('hand-entered lines are counted and shown when a branch closes', () => {
  assert.equal(lineManual({ manual: 2.5 }), 2.5);
  assert.equal(lineManual({ manual: 0 }), 0);
  assert.equal(lineManual({}), 0);
  assert.equal(countManualLines([{ manual: 1 }, { manual: 0 }, {}, { manual: 4.5 }]), 2);
  const next = { branch_id: 3, branch_name: 'สาขาสันกำแพง' };
  assert.equal(doneOutcome({ branchName: 'สาขาคันคลอง', next }).detail, 'เปลี่ยนลัง');
  assert.equal(doneOutcome({ branchName: 'สาขาคันคลอง', next, manual: 2 }).detail, 'เปลี่ยนลัง · กดเอง 2');
  assert.equal(doneOutcome({ branchName: 'สาขาสันกำแพง', date: 'วันนี้ · อ. 8 ธ.ค.', manual: 1 }).detail, 'วันนี้ · อ. 8 ธ.ค. · กดเอง 1');
  assert.equal(doneOutcome({ branchName: 'สาขาสันกำแพง', date: 'วันนี้ · อ. 8 ธ.ค.' }).detail, 'วันนี้ · อ. 8 ธ.ค.');
});

test('closed-branch screen says "เอาออก" only when a sticker was just scanned', () => {
  const scanned = scanOutcome({ status: 'branch_packed', branch_id: 1, branch_name: 'สาขาคันคลอง', sticker: { product_name: 'หน่อไม้ซุป' } });
  assert.equal(scanned.actions.at(-1).label, 'เอาออก');
  const manual = adjustOutcome({ status: 'branch_packed', branch_id: 1, branch_name: 'สาขาคันคลอง', line: { product_name: 'ลาบหมูเจ' } });
  assert.equal(manual.actions.at(-1).label, 'ยกเลิก');
  assert.equal(manual.actions[0].label, 'เปิดแก้ คันคลอง');
});
