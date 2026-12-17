import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// รอบ "อ่านง่าย" (เจ้าของ 17 ธ.ค. 2569 "ui สี ฟอนต์ การแสดงผล ยังอ่านยาก") — กันถอยหลัง
const read = path => readFile(new URL(path, import.meta.url), 'utf8');
const DESK_CSS = '../src/pages/payables/payables-desk.css';
const PHONE_CSS = '../src/pages/payables/payables.css';
const DESK = '../src/pages/payables/PayablesDesk.jsx';

// ตัดบล็อก @media print ออก (นับวงเล็บ) เหลือเฉพาะกฎบนจอ
const splitPrint = css => {
  let screen = ''; const blocks = []; let at = 0;
  for (let start = css.indexOf('@media print'); start !== -1; start = css.indexOf('@media print', at)) {
    screen += css.slice(at, start);
    let depth = 0; let i = css.indexOf('{', start);
    for (; i < css.length; i += 1) { if (css[i] === '{') depth += 1; else if (css[i] === '}') { depth -= 1; if (depth === 0) break; } }
    blocks.push(css.slice(start, i + 1)); at = i + 1;
  }
  return { screen: screen + css.slice(at), blocks };
};
const withoutPrint = css => splitPrint(css).screen;
const printBlocks = css => splitPrint(css).blocks;

test('readable desk: no on-screen rule is smaller than 14px; body, table and money are bigger; print rules are separate', async () => {
  const css = await read(DESK_CSS);
  const screen = withoutPrint(css);
  const sizes = [...screen.matchAll(/font-size:\s*(\d+(?:\.\d+)?)px/g)].map(match => Number(match[1]));
  assert.ok(sizes.length > 20);
  for (const size of sizes) assert.ok(size >= 14, `font-size ${size}px บนจอ`);
  for (const [, em] of screen.matchAll(/font-size:\s*(\d*\.?\d+)em/g)) assert.ok(Number(em) * 16 >= 14, `font-size ${em}em`);
  assert.match(screen, /\.solao\.pbd \{[^}]*font-size: 16px/);
  assert.match(screen, /\.solao \.pbd-table \{[^}]*font-size: 16px/);
  assert.match(screen, /\.solao \.pbd-tag \{[^}]*padding: 2px 10px;[^}]*font-size: 15px; font-weight: 600/);
  assert.match(screen, /\.solao \.pbd-money \{ font-size: 22px/);
  assert.match(screen, /\.solao \.pbd-stats strong \{ font-size: 30px/);
  assert.doesNotMatch(screen, /\.pbd-stats span, \.solao \.pbd-stats small \{[^}]*opacity/, 'ป้ายการ์ดสถิติใช้สีตรงๆ ไม่ใช้ opacity');
  // ป้ายไม่ขาดกลางป้าย
  assert.match(screen, /\.solao \.pbd-src \{ display: inline-block;[^}]*white-space: nowrap/);
  assert.match(screen, /\.solao \.pbd-warn \{[^}]*white-space: nowrap/);
});

test('readable desk table: shop column takes the room, date/ref/amount/status/pay do not wrap, notes are as wide as needed and wrap', async () => {
  const css = await read(DESK_CSS);
  const screen = withoutPrint(css);
  assert.match(screen, /\.pbd-table-wrap > \.pbd-table :is\(th, td\) \{ width: 1%; padding-inline: 8px; white-space: nowrap; \}/);
  assert.match(screen, /:nth-child\(3\),\s*\n\s*\.solao \.pbd-table-wrap > \.pbd-table:not\(:has\(\.pbd-check\)\) :is\(thead th, tbody td\):nth-child\(1\) \{ width: auto; min-width: 10em; white-space: normal; \}/);
  assert.match(screen, /td\.pbd-note > span \{ display: block; width: max-content; max-width: 16em; \}/);
  assert.doesNotMatch(screen, /\.pbd-note \{[^}]*text-overflow: ellipsis/, 'หมายเหตุไม่ถูกตัดเป็น …');
  const jsx = await read(DESK);
  assert.match(jsx, /<td className="pbd-note">\{row\.note \? <span>\{row\.note\}<\/span> : ''\}<\/td>/);
  // 17 ธ.ค. 69 รอบ 3: เลขที่บิลอยู่ในกล่องย่อยกว้างไม่เกิน 12em (เหมือนหมายเหตุ) เลขยาวใบเดียวไม่ดันทั้งคอลัมน์ให้กว้าง
  assert.equal(jsx.match(/<td className="pbd-ref">\{row\.doc_ref \? <span>\{row\.doc_ref\}<\/span> : <span className="pbd-muted">—<\/span>\}<\/td>/g)?.length, 2, 'เลขที่บิลทั้งรายการบิลและที่ลบ');
});

test('readable phone: type tokens are raised only inside the payables root; shared tokens.css is untouched', async () => {
  const css = await read(PHONE_CSS);
  const screen = withoutPrint(css);
  assert.match(screen, /\.solao\.pb-app \{ --sg-type-caption: \.9375rem; --sg-type-label: 1rem; --sg-type-body: 1\.0625rem; \}/);
  const tokens = await read('../src/design/tokens.css');
  assert.match(tokens, /--sg-type-caption: \.875rem;/);
  assert.match(tokens, /--sg-type-body: 1rem;/);
  assert.match(tokens, /--sg-ok: #17633e;/);
  for (const [, size] of screen.matchAll(/font-size:\s*(\d+(?:\.\d+)?)px/g)) assert.ok(Number(size) >= 14, `font-size ${size}px`);
});

test('readable phone: money never breaks inside a number; home card second line wraps instead of "…"', async () => {
  const css = await read(PHONE_CSS);
  assert.match(css, /\.solao\.rc-app\.pb-app \{ overflow-wrap: break-word; \}/, 'receiving.css ตั้ง anywhere ทำให้ตัวเลขขาด');
  assert.match(css, /\.solao \.pb-round-amount, \.solao \.pb-batch-sum-amount \{ white-space: nowrap; \}/);
  assert.match(css, /\.solao \.pb-round-amount \{ flex-wrap: wrap;[^}]*font-size: clamp\(30px, 10vw, 44px\)/);
  assert.match(css, /\.solao \.pb-card-sub \{ flex-wrap: wrap;/);
  assert.match(css, /\.solao \.pb-card-sub > span:first-child \{ overflow: visible; text-overflow: clip; white-space: normal; \}/);
});

test('readable colours: darker green/yellow/red text on light theme only, both pages; print still restores the original colours last', async () => {
  for (const [path, root] of [[DESK_CSS, 'pbd'], [PHONE_CSS, 'pb-app']]) {
    const css = await read(path);
    assert.match(css, new RegExp(`\\.solao\\.${root}:not\\(\\[data-theme='dark'\\]\\) \\{ --sg-ok: #0f5032; --sg-review: #6b4500; --sg-error: #8a1c2c; \\}`));
    assert.match(css, new RegExp(`\\.solao\\.${root} ::placeholder \\{ color: var\\(--sg-muted\\); opacity: 1; \\}`));
    const last = printBlocks(css).at(-1);
    assert.match(last, /--sg-ok: #17633e !important;[^}]*--sg-review: #805300 !important;[^}]*--sg-error: #a12435 !important;/);
  }
});

test('readable dark theme: summary hero and first stat card become dark navy with light text and a highlight edge, screen only', async () => {
  const phone = await read(PHONE_CSS);
  const desk = await read(DESK_CSS);
  for (const selector of ["\\.solao\\.pb-app\\[data-theme='dark'\\] :is\\(\\.pb-round-hero, \\.pb-batch-sum\\)", '\\.solao\\.pb-app:not\\(\\[data-theme\\]\\) :is\\(\\.pb-round-hero, \\.pb-batch-sum\\)']) {
    assert.match(phone, new RegExp(`${selector} \\{ background: #1e3168; color: #f7f5f0; box-shadow: inset 0 0 0 2px var\\(--sg-action\\); \\}`));
  }
  for (const selector of ["\\.solao\\.pbd\\[data-theme='dark'\\] \\.pbd-stats > div:first-child", '\\.solao\\.pbd:not\\(\\[data-theme\\]\\) \\.pbd-stats > div:first-child']) {
    assert.match(desk, new RegExp(`${selector} \\{ background: #1e3168; border: 2px solid var\\(--sg-action\\); color: #f7f5f0; \\}`));
  }
  // อยู่ใน @media screen เท่านั้น (ใบพิมพ์ไม่ถูกแตะ) และตามเครื่องใช้ prefers-color-scheme
  for (const css of [phone, desk]) {
    assert.ok(!printBlocks(css).some(block => block.includes('#1e3168; color: #f7f5f0') || block.includes('#1e3168; border: 2px')));
    assert.match(css, /@media screen and \(prefers-color-scheme: dark\) \{/);
  }
});

test('readable print: sizes enlarged on screen are pinned back in the desk print block', async () => {
  const css = await read(DESK_CSS);
  const dense = printBlocks(css).find(block => block.includes('uxfix1b'));
  assert.match(dense, /\.solao \.pbd-muted \{ font-size: 14px; \}/);
  assert.match(dense, /\.solao \.pbd-table \.pbd-tag \{ font-weight: 400; \}/);
  assert.match(dense, /\.solao \.pbd-stats span, \.solao \.pbd-stats small \{ color: inherit; \}/);
});
