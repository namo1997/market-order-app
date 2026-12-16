import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { SETTINGS_FILTERS, THEMES, THEME_KEY, THEME_LABEL, bangkokStamp, monthlyCount, needsPin, nextTheme, readTheme, setByText, settingsRows, themeAttr,
  themeButtonLabel } from '../src/pages/payables/payables-logic.js';

// เจ้าของ (16 ธ.ค. 2569): "หน้าตั้งค่าซัพพลายเออยู่ไหน แล้วก็ขอปุ่มโหมดมืดสว่างด้วย"
const read = path => readFile(new URL(path, import.meta.url), 'utf8');
const PHONE = '../src/pages/payables/Payables.jsx';
const DESK = '../src/pages/payables/PayablesDesk.jsx';
const LINK = '../src/pages/payables/PayablesLineLink.jsx';
const THEME = '../src/pages/payables/use-payables-theme.js';
const THEME_BUTTON = '../src/pages/payables/payables-theme.jsx';

test('theme choice: three values cycle ตามเครื่อง → สว่าง → มืด; junk reads as ตามเครื่อง; ตามเครื่อง sets no attribute (screens unchanged until pressed)', () => {
  assert.equal(THEME_KEY, 'payables_theme_v1');
  assert.deepEqual([...THEMES], ['auto', 'light', 'dark']);
  for (const junk of [null, undefined, '', 'Dark', 'night', '"dark"', 1, {}]) assert.equal(readTheme(junk), 'auto', String(junk));
  assert.equal(readTheme('dark'), 'dark'); assert.equal(readTheme('light'), 'light');
  assert.deepEqual([nextTheme('auto'), nextTheme('light'), nextTheme('dark'), nextTheme('junk')], ['light', 'dark', 'auto', 'light']);
  assert.deepEqual([themeAttr('auto'), themeAttr('light'), themeAttr('dark'), themeAttr('junk')], [undefined, 'light', 'dark', undefined]);
  assert.deepEqual({ ...THEME_LABEL }, { auto: 'ตามเครื่อง', light: 'สว่าง', dark: 'มืด' });
  assert.equal(themeButtonLabel('auto'), 'ธีม: ตามเครื่อง · แตะเพื่อเปลี่ยนเป็นสว่าง');
  assert.equal(themeButtonLabel('dark'), 'ธีม: มืด · แตะเพื่อเปลี่ยนเป็นตามเครื่อง');
});

test('theme storage: read once in the initial state (no flash), one key for phone and desk, storage failure falls back silently, other tabs follow', async () => {
  const theme = await read(THEME);
  assert.match(theme, /const loadTheme = \(\) => \{ try \{ return readTheme\(window\.localStorage\.getItem\(THEME_KEY\)\); \} catch \{ return 'auto'; \} \};/);
  assert.match(theme, /const saveTheme = theme => \{ try \{ window\.localStorage\.setItem\(THEME_KEY, theme\); \} catch \{/);
  assert.match(theme, /const \[theme, setTheme\] = useState\(loadTheme\);/, 'lazy initial state: the first paint already has the stored theme');
  assert.match(theme, /window\.addEventListener\('storage', sync\)/);
  assert.match(theme, /return \[theme, cycle, themeAttr\(theme\)\];/);
  const button = await read(THEME_BUTTON);
  assert.match(button, /aria-label=\{themeButtonLabel\(theme\)\}/); assert.match(button, /<Icon name="theme" size=\{20\} \/><span>\{THEME_LABEL\[readTheme\(theme\)\]\}<\/span>/);
  for (const source of [theme, button]) assert.doesNotMatch(source, /documentElement|theme-preference|solao\.receiving\.theme/, 'never the app-wide <html> theme or the receiving theme key');
});

test('theme scope: only the payables .solao roots get data-theme (phone, desk, both PIN screens, LINE page); <html> and tokens untouched', async () => {
  const phone = await read(PHONE), desk = await read(DESK), link = await read(LINK);
  assert.equal((phone.match(/<div ref=\{rootRef\} className="solao rc-app[^"]*pb-app" data-chrome="standalone" data-theme=\{themeValue\} lang="th">/g) || []).length, 2, 'PIN screen and main page');
  assert.equal((phone.match(/<ThemeButton theme=\{theme\} onChange=\{changeTheme\} \/><\/header>/g) || []).length, 2);
  assert.match(phone, /const \[theme, changeTheme, themeValue\] = usePayablesTheme\(\);\n  const \[settings, setSettings\]/, 'hook before the PIN early return');
  assert.match(desk, /if \(!authed\) return <div className="solao pbd" data-theme=\{themeValue\} lang="th"><div className="pbd-pin-theme"><ThemeButton theme=\{theme\} onChange=\{changeTheme\} \/><\/div>/);
  // uxfix1 (16 ธ.ค. 69): หน้าคอมมี print-document ที่กล่องนอกสุด (พิมพ์ได้ ไม่ว่างเปล่า) — data-theme ยังอยู่ที่กล่องเดียวกัน
  assert.match(desk, /<div className="solao pbd print-document" lang="th" data-theme=\{themeValue\} data-panel=/);
  assert.match(desk, /<ThemeButton theme=\{theme\} onChange=\{changeTheme\} className="pbd-btn" \/>/);
  assert.match(link, /data-theme=\{themeValue\}/); assert.match(link, /<ThemeButton theme=\{theme\} onChange=\{changeTheme\} \/>/);
  for (const source of [phone, desk, link]) assert.doesNotMatch(source, /documentElement|theme-preference/);
});

test('theme contrast: monthly tags no longer use gold text (fails on light), the undefined --sg-warning fallback is gone, print stays black on white in any theme', async () => {
  const css = await read('../src/pages/payables/payables.css'), deskCss = await read('../src/pages/payables/payables-desk.css');
  assert.doesNotMatch(css, /--sg-warning|#b45309/); assert.match(css, /\.solao \.pb-date-pick\[data-empty\] \{ border-color: var\(--sg-review\);/);
  assert.match(css, /\.solao \.pb-cycle-tag \{ display: block; margin-top: 2px; color: var\(--sg-review\);/);
  assert.match(deskCss, /\.solao \.pbd-src\.pbd-cycle-tag \{ color: var\(--sg-review\);/);
  assert.doesNotMatch(`${css}\n${deskCss}`, /color: var\(--sg-gold\)/, 'gold text/icons fail on light surfaces or the light-blue dark-theme hero');
  assert.match(css, /\.solao \.pb-round-drafts svg \{ width: 16px; height: 16px; color: inherit; \}/);
  for (const [sheet, root] of [[css, 'pb-app'], [deskCss, 'pbd']]) {
    const print = sheet.slice(sheet.lastIndexOf('@media print'));
    assert.match(print, new RegExp(`\\.solao\\.${root} \\{ --sg-bg: #f7f5f0 !important;`), `${root}: light tokens when printing`);
    assert.match(print, /--sg-text: #182444 !important; --sg-muted: #3e4758 !important;/); assert.match(print, /color-scheme: light !important;/);
  }
  assert.match(css, /\.solao \.pb-print, \.solao \.pb-print \* \{ color: #000 !important; background: transparent !important; \}/);
  // หน้าแรกมือถือ: ปุ่มที่สอง (ตั้งค่าร้าน) ต้องไม่บีบชื่อหน้า (ลองบนจอ 375px 16 ธ.ค. 69: ชื่อหน้าเหลือคอลัมน์ละตัวอักษร)
  assert.match(css, /\.solao \.rc-morning > \.pb-bill-head \{ flex-wrap: wrap;/); assert.match(css, /\.solao \.rc-morning > \.pb-bill-head h1 \{ flex: 1 0 auto; white-space: nowrap; \}/);
  const tokens = await read('../src/design/tokens.css');
  assert.match(tokens, /^\.solao\[data-theme='dark'\],$/m, 'tokens.css already supports data-theme on the .solao root (unchanged)');
});

test('a Claude refusal (403 AGENT_*) is a normal error message, not "enter your PIN again"; real 401/403 still mean PIN', () => {
  assert.equal(needsPin({ response: { status: 403, data: { code: 'AGENT_READ_ONLY' } } }), false);
  assert.equal(needsPin({ response: { status: 403, data: { code: 'AGENT_NO_READ_REQUEST' } } }), false);
  assert.equal(needsPin({ response: { status: 403, data: { code: 'FORBIDDEN' } } }), true);
  assert.equal(needsPin({ response: { status: 401, data: { code: 'UNAUTHORIZED' } } }), true);
  assert.equal(needsPin({ response: { status: 403 } }), true); assert.equal(needsPin({ response: { status: 422, data: { code: 'AGENT_X' } } }), false);
});

const catalog = { recent: [{ supplier_key: 'sm:5', name: 'ผักสด', code: null }],
  items: [{ supplier_key: 'sm:1', name: 'เวียงพิงค์ไอซ์', code: 'S001', inactive: false }, { supplier_key: 'pg:7', name: 'กลุ่มเก่า', code: 'G7', inactive: true },
    { supplier_key: 'sm:5', name: 'ผักสด (ซ้ำ)', code: 'S005' }, { supplier_key: 'none', name: 'รอระบุร้าน' }] };
const cycles = [{ supplier_key: 'sm:1', cycle: 'month', updated_by_name: 'บัญชี (PIN)', updated_at: '2026-12-16T07:05:00.000Z', supplier_name: 'เวียงพิงค์ไอซ์', code: 'S001' },
  { supplier_key: 'sm:5', cycle: 'half', updated_by_name: 'แอน', updated_at: '2026-12-15T17:30:00.000Z', supplier_name: 'ผักสด', code: null },
  { supplier_key: 'sm:900', cycle: 'month', updated_by_name: null, updated_at: 'bad', supplier_name: 'อควาเฟรช', code: 'S900' },
  { supplier_key: 'sm:901', cycle: 'month', updated_by_name: 'บัญชี (PIN)', updated_at: null, supplier_name: null, code: null },
  { supplier_key: 'none', cycle: 'month' }];

test('settings list: recent first, then the catalog, then shops set outside the first page (by name); one row per shop; pending shop never listed', () => {
  const rows = settingsRows({ catalog, cycles });
  assert.deepEqual(rows.map(row => [row.supplier_key, row.name, row.cycle, row.set]), [
    ['sm:5', 'ผักสด', 'half', true], ['sm:1', 'เวียงพิงค์ไอซ์', 'month', true], ['pg:7', 'กลุ่มเก่า', 'half', false],
    ['sm:900', 'อควาเฟรช', 'month', true], ['sm:901', 'sm:901', 'month', true]], 'extras by Thai name; a shop with no name (key only) sorts after Thai names');
  assert.equal(rows.find(row => row.supplier_key === 'pg:7').inactive, true);
  assert.equal(rows.find(row => row.supplier_key === 'sm:900').code, 'S900');
  assert.deepEqual(settingsRows({ catalog: null, cycles: null }), []);
  assert.equal(monthlyCount(cycles), 3, 'counted from the whole cycle table (the pending shop does not count)');
  assert.equal(monthlyCount(null), 0);
});

test('settings filter and search: "monthly" shows only monthly shops by name; typed search trusts the server result and matches the extra shops locally', () => {
  assert.deepEqual(SETTINGS_FILTERS.map(item => item.value), ['all', 'month']);
  assert.deepEqual(settingsRows({ catalog, cycles, filter: 'month' }).map(row => row.supplier_key), ['sm:1', 'sm:900', 'sm:901'], 'Thai dictionary order (leading vowel เ ignored: ว before อ); key-only names last');
  const searched = { recent: [], items: [{ supplier_key: 'sm:1', name: 'เวียงพิงค์ไอซ์', code: 'S001' }] };
  assert.deepEqual(settingsRows({ catalog: searched, cycles, q: 'เวียง' }).map(row => row.supplier_key), ['sm:1']);
  assert.deepEqual(settingsRows({ catalog: { recent: [], items: [] }, cycles, q: ' อควา ' }).map(row => row.supplier_key), ['sm:900'], 'a monthly shop beyond the catalog page is still found');
  assert.deepEqual(settingsRows({ catalog: { recent: [], items: [] }, cycles, q: 's900' }).map(row => row.supplier_key), ['sm:900'], 'code, any case');
  assert.deepEqual(settingsRows({ catalog: { recent: [], items: [] }, cycles, q: 'ผัก', filter: 'month' }), []);
});

test('settings "set by" line: only when a row exists; Bangkok time; unknown name or bad time degrade gracefully', () => {
  const rows = settingsRows({ catalog, cycles });
  assert.equal(setByText(rows.find(row => row.supplier_key === 'sm:1')), 'ตั้งโดย บัญชี (PIN) เมื่อ 16 ธ.ค. 2569 14:05');
  assert.equal(setByText(rows.find(row => row.supplier_key === 'sm:5')), 'ตั้งโดย แอน เมื่อ 16 ธ.ค. 2569 00:30', 'UTC evening = next day in Bangkok');
  assert.equal(setByText(rows.find(row => row.supplier_key === 'sm:900')), 'ตั้งโดย ไม่ทราบ');
  assert.equal(setByText(rows.find(row => row.supplier_key === 'pg:7')), '', 'never set: no line');
  assert.equal(bangkokStamp('2026-12-31T17:00:00Z'), '1 ม.ค. 2570 00:00'); assert.equal(bangkokStamp(''), ''); assert.equal(bangkokStamp(null), '');
});

test('phone settings page: button next to รอบจ่าย, full sub-page with back (screen and phone Back), same two-tap switch and PUT, errors shown on the page', async () => {
  const phone = await read(PHONE);
  assert.match(phone, /<button type="button" className="pb-round-link pb-settings-link" onClick=\{\(\) => \{ setDone\(''\); setSettings\(true\); \}\}><Icon name="supplier" \/>ตั้งค่าร้าน<\/button>/);
  assert.match(phone, /: settings \? <ShopSettings onBack=\{\(\) => setSettings\(false\)\} onFail=\{fail\} \/> : <>/);
  assert.match(phone, /round \? \(\) => setRound\(null\) : settings \? \(\) => setSettings\(false\) : null;/);
  assert.match(phone, /want\(Boolean\(zoom \|\| dropAsk \|\| askDay \|\| showShops \|\| bill \|\| batch \|\| round \|\| settings\)\); \}, \[zoom, dropAsk, askDay, showShops, bill, batch, round, settings\]\);/);
  const page = phone.slice(phone.indexOf('function ShopSettings('), phone.indexOf('export function Payables()'));
  assert.match(page, /<IconButton icon="back" label="ย้อนกลับ" onClick=\{onBack\} \/><h1 id="pb-settings-title">ตั้งค่าร้าน<\/h1>/);
  assert.match(page, /payablesAPI\.cycles\(\)/); assert.match(page, /payablesAPI\.suppliers\(q\.trim\(\)\.slice\(0, 100\)\)/);
  assert.match(page, /settingsRows\(\{ catalog, cycles, q, filter \}\)/);
  assert.match(page, /\$\{item\.label\} \(\$\{cycles \? monthly : '…'\}\)/, 'the monthly filter shows the count');
  assert.match(page, /<CycleSwitch shop=\{\{ supplier_key: row\.supplier_key, supplier_name: row\.name \}\} cycle=\{row\.cycle\} onChanged=\{changed\} onFail=\{failed\} \/>/, 'the same switch as the round page');
  assert.match(page, /\{row\.set && <small className="pb-settings-by">\{setByText\(row\)\}<\/small>\}/);
  assert.match(page, /const failed = useCallback\(failure => \{ if \(needsPin\(failure\)\) onFail\(failure\); else setProblem\(message\(failure\)\); \}, \[onFail\]\);/);
  assert.match(page, /const changed = text => \{ setProblem\(''\); setNote\(text\); setTick\(value => value \+ 1\); \};/, 'reload after a change');
  // หน้ารอบจ่าย: สลับไม่สำเร็จ = ข้อความในหน้านั้น (เดิมไปค้างที่หน้าแรก)
  assert.match(phone, /const switchFailed = failure => \{ if \(needsPin\(failure\)\) onFail\(failure\); else \{ setNote\(''\); setProblem\(message\(failure\)\); \} \};/);
  assert.equal((phone.match(/onChanged=\{changed\} onFail=\{switchFailed\} \/>\)\}/g) || []).length, 2);
});

test('desk settings: header button opens a dialog in the desk style, same CycleBox, and a change reloads cycles, table and the open panel', async () => {
  const desk = await read(DESK);
  assert.match(desk, /<button type="button" className="pbd-btn" onClick=\{\(\) => \{ setDone\(''\); setSettings\(true\); \}\}><Icon name="supplier" \/>ตั้งค่าร้าน<\/button>/);
  assert.match(desk, /\{settings && <ShopSettingsBox onClose=\{\(\) => setSettings\(false\)\} onChanged=\{cycleChanged\} onFail=\{fail\} \/>\}/);
  assert.match(desk, /const cycleChanged = useCallback\(note => \{ setDone\(note\); loadCycles\(\); load\(\); \}, \[loadCycles, load\]\);/);
  const box = desk.slice(desk.indexOf('function ShopSettingsBox('), desk.indexOf('export function PayablesDesk()'));
  assert.match(box, /<dialog ref=\{dialog\} className="pbd-dialog pbd-settings" aria-labelledby="pbd-settings-title"/);
  assert.match(box, /<CycleBox shopKey=\{row\.supplier_key\} shopName=\{row\.name\} cycle=\{row\.cycle\} onChanged=\{changed\} onFail=\{failed\} \/>/);
  assert.match(box, /const changed = text => \{ setProblem\(''\); setNote\(text\); setTick\(value => value \+ 1\); onChanged\(text\); \};/);
  assert.match(box, /settingsRows\(\{ catalog, cycles, q, filter \}\)/); assert.match(box, /monthlyCount\(cycles\)/);
  assert.match(box, /\{row\.set && <small className="pbd-muted pbd-settings-by">\{setByText\(row\)\}<\/small>\}/);
});

test('bundles stay apart: phone page, shared logic and theme module never import desk or agent code; only the existing cycle API is used', async () => {
  for (const path of [PHONE, THEME, THEME_BUTTON, LINK, '../src/pages/payables/payables-logic.js']) {
    assert.doesNotMatch(await read(path), /payables-desk-logic|payables-agent-logic|PayablesDesk/, path);
  }
  const api = await read('../src/api/payables.js');
  assert.match(api, /cycles: \(\) => data\(apiClient\.get\(`\$\{base\}\/suppliers\/cycles`, config\(\)\)\)/);
  assert.equal((api.match(/apiClient\.put\(/g) || []).length, 2, 'no new write call (PUT /bills/:id and PUT /suppliers/:key/cycle only)');
});
