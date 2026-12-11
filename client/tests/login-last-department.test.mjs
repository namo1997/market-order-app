import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { clearLastLogin, readLastLogin, saveLastLogin } from '../src/utils/lastLogin.js';

// Owner 2026-11-07 "การล็อคอินสั่งของสามารถจำผู้ใช้งานได้เลยไหม" → chose "จำสาขา/แผนกล่าสุด":
// the login page offers the device's last department as one tap; the session itself still ends with the tab.
const memoryStorage = () => {
  const data = new Map();
  return { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, String(value)), removeItem: key => data.delete(key) };
};
const branches = [{ id: 3, name: 'สาขาผลิตสันกำแพง', code: 'PRODUCT2' }, { id: 7, name: 'สโตร์', code: 'BR001' }];

test('last login: remembers branch and department ids/names only, and only while the branch is still listed', () => {
  const storage = memoryStorage();
  assert.equal(readLastLogin(branches, storage), null, 'nothing saved yet');
  saveLastLogin(branches[0], { id: 12, name: 'แผนกครัว', token: 'x' }, storage);
  assert.deepEqual(JSON.parse(storage.getItem('lastLogin')), { branch: { id: 3, name: 'สาขาผลิตสันกำแพง', code: 'PRODUCT2' }, department: { id: 12, name: 'แผนกครัว' } });
  assert.deepEqual(readLastLogin(branches, storage), { branch: branches[0], department: { id: 12, name: 'แผนกครัว' } });
  assert.equal(readLastLogin([branches[1]], storage), null, 'a branch no longer offered is not shown');
  clearLastLogin(storage);
  assert.equal(readLastLogin(branches, storage), null);
  storage.setItem('lastLogin', '{broken');
  assert.equal(readLastLogin(branches, storage), null, 'a damaged entry is ignored');
  saveLastLogin(null, { id: 1 }, storage);
  assert.equal(storage.getItem('lastLogin'), '{broken', 'an incomplete pick is not saved');
  assert.doesNotThrow(() => saveLastLogin(branches[0], { id: 1 }, { setItem() { throw new Error('quota'); } }));
});

test('last login: the page saves after a successful login, keeps the store PIN, and forgets a department that fails', async () => {
  const page = await readFile(new URL('../src/pages/auth/Login.jsx', import.meta.url), 'utf8');
  assert.match(page, /if \(result\.success\) \{\s*saveLastLogin\(branch, dept\);/);
  assert.match(page, /handleBranchCardClick\(lastLogin\.branch, lastLogin\.department\)/, 'the shortcut goes through the store PIN check');
  assert.match(page, /if \(targetBranch && targetDepartment\) \{\s*await handleDepartmentSelect\(targetDepartment, targetBranch\);/);
  assert.match(page, /clearLastLogin\(\)/);
  const auth = await readFile(new URL('../src/contexts/AuthContext.jsx', import.meta.url), 'utf8');
  assert.doesNotMatch(auth, /lastLogin/, 'logging out keeps the remembered department');
  assert.match(auth, /sessionStorage\.setItem\('token', token\)/, 'the session still lives only in the tab');
});

// Owner 2026-12-10 "เพิ่มระบบ จำผู้ใช้งานแบบทางลัดหน่อย แต่ก่อนเข้าต้องยืนยัน" → chose a one-tap confirm showing the department name.
test('last login shortcut: confirm with the department name before entering; store branches confirm on the PIN sheet', async () => {
  const page = await readFile(new URL('../src/pages/auth/Login.jsx', import.meta.url), 'utf8');
  assert.match(page, /onClick=\{handleLastLoginTap\}/, 'the shortcut opens the confirm step, it never logs in by itself');
  assert.doesNotMatch(page, /onClick=\{\(\) => handleBranchCardClick\(lastLogin\.branch, lastLogin\.department\)\}/);
  assert.match(page, /if \(lastLoginNeedsPin\) handleBranchCardClick\(lastLogin\.branch, lastLogin\.department\);\s*else setConfirmLastOpen\(true\);/);
  assert.match(page, /lastLoginNeedsPin = Boolean\(lastLogin\) && isStoreBranch\(lastLogin\.branch\) && !bypassStorePin/);
  assert.match(page, /title="เข้าใช้งานเป็น"/);
  assert.match(page, />\s*ยืนยันเข้า\s*</);
  assert.match(page, />\s*ไม่ใช่ เลือกใหม่\s*</);
  assert.match(page, /const handleLastLoginConfirm = async \(\) => \{\s*setConfirmLastOpen\(false\);\s*if \(lastLogin\) await handleBranchCardClick\(lastLogin\.branch, lastLogin\.department\);/);
  assert.match(page, /\{pendingLastDepartment && \([\s\S]*?pendingLastDepartment\.name/, 'the store PIN sheet names the department it will open');
});

// Owner 2026-12-11 "ระบบอื่นๆ เพิ่ม ระบบบัญชีเข้าไปหน่อย" → one "ระบบบัญชี" card that opens a chooser:
// General Cashflow, Bill Capture, and "วางบิลเจ้าหนี้" (/payables in this app, PIN บัญชี on that page).
test('login other systems: the accounting card opens a chooser of Cashflow, Bill Capture and supplier billing', async () => {
  const { ACCOUNTING_SYSTEMS } = await import('../src/utils/accountingSystems.js');
  assert.deepEqual(ACCOUNTING_SYSTEMS.map(s => s.title), ['General Cashflow', 'Bill Capture', 'วางบิลเจ้าหนี้']);
  assert.equal(ACCOUNTING_SYSTEMS[0].href, 'https://general-cashflow-production.up.railway.app/');
  assert.equal(ACCOUNTING_SYSTEMS[1].href, 'https://line-bill-capture-production.up.railway.app/admin');
  assert.equal(ACCOUNTING_SYSTEMS[2].href, null);
  assert.equal(ACCOUNTING_SYSTEMS[2].to, '/payables', 'supplier billing opens in this app');
  for (const s of ACCOUNTING_SYSTEMS.filter(x => x.href)) assert.match(s.href, /^https:\/\/[a-z0-9-]+\.up\.railway\.app\//);
  const page = await readFile(new URL('../src/pages/auth/Login.jsx', import.meta.url), 'utf8');
  const otherSystems = page.slice(page.indexOf('ระบบอื่นๆ'), page.indexOf('Step 2: Department Selection'));
  assert.match(otherSystems, /onClick=\{\(\) => setAccountingModalOpen\(true\)\}[\s\S]*?>ระบบบัญชี</, 'one card in ระบบอื่นๆ');
  assert.match(page, /isOpen=\{accountingModalOpen\}[\s\S]*?title="ระบบบัญชี"/);
  assert.match(page, /target="_blank"\s*rel="noopener noreferrer"/, 'other systems open in a new tab with their own login');
  const chooser = page.slice(page.indexOf('isOpen={accountingModalOpen}'), page.indexOf('isOpen={generalPurchasePinModalOpen}'));
  assert.match(chooser, /system\.to \? \([\s\S]*?navigate\(system\.to\)/, 'an in-app entry opens in the same tab');
  assert.match(chooser, /type="button"\s*disabled[\s\S]*?เร็วๆ นี้/, 'an entry with no page yet cannot be tapped');
});
