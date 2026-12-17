import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { formBody, formOf, PENDING_SHOP_KEY } from '../src/pages/payables/payables-logic.js';
import { cycleText, dropNow, panelAmount, panelDate, panelMeta, restoreShop, shopChanged, shopWasText, showCycle } from '../src/pages/payables/payables-desk-logic.js';

// แผงบิลด้านขวาหน้าคอมจัดใหม่ (เจ้าของ 17 ธ.ค. 2569 "จัด ux หน้านี้ใหม่หน่อย") — ร้านและบิลในเทสต์เป็นข้อมูลสมมุติ
const read = path => readFile(new URL(path, import.meta.url), 'utf8');
const DESK = '../src/pages/payables/PayablesDesk.jsx';
const DESK_CSS = '../src/pages/payables/payables-desk.css';
const BILL = Object.freeze({ id: 97, supplier_key: 'sm:2', supplier_name: 'ร้านทดลอง ข', doc_date: '2026-12-16', doc_ref: 'IV-1', total: '3450.00', status: 'saved', source: 'web',
  created_by_name: 'บัญชี (PIN)', note: '', drop_place: null, drop_section: null });

test('panel header: the saved amount and bill date (not unsaved edits); no total = empty so the page can say "ยังไม่มียอด"', () => {
  assert.equal(panelAmount(BILL), '3,450.00');
  assert.equal(panelAmount({ total: 1234.5 }), '1,234.50');
  assert.equal(panelAmount({ total: 0 }), '0.00', 'zero is a total');
  for (const total of [null, undefined, '', 'abc']) assert.equal(panelAmount({ total }), '', String(total));
  assert.equal(panelAmount(null), '');
  assert.equal(panelDate(BILL), 'บิลวันที่ 16 ธ.ค. 2569');
  assert.equal(panelDate({ doc_date: '' }), '');
  assert.equal(panelDate({ doc_date: '2026-02-31' }), '', 'impossible day is not shown');
  assert.equal(panelMeta(BILL), 'บิล #97 · ถ่ายในแอป · บัญชี (PIN)');
  assert.equal(panelMeta({ id: 5, source: 'line', created_by_name: null }), 'บิล #5 · ส่งทาง LINE');
});

test('panel shop: a picked shop says what it was and can be put back; restoring leaves nothing unsaved; LINE bills read "ยังไม่รู้ร้าน"', () => {
  const form = formOf(BILL);
  assert.equal(shopChanged(form, BILL), false);
  const moved = { ...form, supplier_key: 'sm:3', supplier_name: 'ร้านทดลอง ค' };
  assert.equal(shopChanged(moved, BILL), true);
  assert.equal(shopWasText(BILL), 'เดิม: ร้านทดลอง ข · มีผลตอนบันทึก');
  assert.equal(JSON.stringify(restoreShop(moved, BILL)), JSON.stringify(form), 'back to the saved shop = no unsaved edit (dirty guard compares the whole form)');
  assert.deepEqual(formBody(restoreShop(moved, BILL), 'saved'), formBody(form, 'saved'), 'the save request is the same as before the change');
  assert.equal(formBody(moved, 'saved').supplier_key, 'sm:3', 'the picked shop is what gets saved');
  const line = { ...BILL, supplier_key: PENDING_SHOP_KEY, supplier_name: 'ยังไม่ระบุร้าน', source: 'line' };
  assert.equal(shopWasText(line), 'เดิม: ยังไม่รู้ร้าน · มีผลตอนบันทึก');
  assert.equal(restoreShop({ ...formOf(line), supplier_key: 'sm:1' }, line).supplier_key, PENDING_SHOP_KEY);
});

test('panel billing cycle: only for a real saved shop, and hidden while another shop is picked (the cycle belongs to the saved shop)', () => {
  const form = formOf(BILL);
  assert.equal(showCycle(form, BILL), true);
  assert.equal(showCycle({ ...form, supplier_key: 'sm:3' }, BILL), false);
  const line = { ...BILL, supplier_key: PENDING_SHOP_KEY };
  assert.equal(showCycle(formOf(line), line), false);
  assert.equal(showCycle(form, null), false);
  assert.equal(cycleText('half'), 'วางบิลเดือนละ 2 รอบ (1–15 และ 16–สิ้นเดือน)');
  assert.equal(cycleText('month'), 'วางบิลเดือนละครั้ง (1–สิ้นเดือน นับในรอบ 16–สิ้นเดือน)');
  assert.equal(cycleText('junk'), cycleText('half'), 'unknown = the default two rounds');
});

test('panel delivery place: the current choice on the heading line', () => {
  assert.deepEqual(dropNow({ drop_place: '', drop_section: '' }), { text: '', rest: 'ยังไม่ระบุ' });
  assert.deepEqual(dropNow({ drop_place: 'sk', drop_section: '' }), { text: 'สันกำแพง', rest: 'ยังไม่เลือกส่วน' });
  assert.deepEqual(dropNow({ drop_place: 'sk', drop_section: 'production' }), { text: 'สันกำแพง · ผลิต', rest: '' });
  assert.deepEqual(dropNow({ drop_place: 'zz', drop_section: 'front' }), { text: '', rest: 'ยังไม่ระบุ' }, 'unknown codes are not shown');
  assert.deepEqual(dropNow(null), { text: '', rest: 'ยังไม่ระบุ' });
});

test('panel layout order: header with saved amount → photo → warnings → bill data (shop, date|total, ref, place, note) → payment → items → history → sticky bar', async () => {
  const page = await read(DESK);
  const panel = page.slice(page.indexOf('function BillPanel('), page.indexOf('// บิลที่ลบ (15 ธ.ค. 69)'));
  const at = text => { const index = panel.indexOf(text); assert.ok(index > 0, `missing ${text}`); return index; };
  const order = ['className="pbd-panel-head"', '{amount ? <strong className="pbd-panel-amount">{amount} <small>บาท</small></strong>', 'ยังไม่มียอด', 'panelDate(bill)', '<StatusTag row={bill} />', "{bill.status === 'saved' && <PayTag row={bill} today={today} />}", 'panelMeta(bill)',
    'className="pbd-pages"', 'กดที่รูปเพื่อเปิดรูปเต็ม', 'className="pbd-gone"', 'className="pb-warnings"', '>ข้อมูลบิล</h3>', 'pbd-locked', '<span>ร้าน</span>', '<span>วันที่บนบิล</span>',
    '<span>ยอดรวม (บาท)</span>', '<span>เลขที่บิล</span>', '<span>ที่ลงของ: ', '<span>หมายเหตุ</span>', '>การจ่าย{!paid && <> <PayTag row={bill} today={today} /></>}</h3>', 'รายการในบิล (', '<summary>ประวัติ</summary>', 'className="pbd-row pbd-panel-actions"'];
  order.reduce((last, text) => { const index = at(text); assert.ok(index > last, `${text} comes after the previous part`); return index; }, 0);
  // แถบล่าง: เหตุที่บันทึกไม่ได้อยู่ในแถบ ก่อนปุ่ม · ลบบิลอยู่ท้าย แยกขวา
  const bar = panel.slice(at('className="pbd-row pbd-panel-actions"'));
  assert.ok(bar.indexOf('pbd-save-reason') < bar.indexOf("save('saved')"), 'reason above the buttons, inside the bar');
  assert.ok(bar.indexOf('ให้ AI อ่านใหม่') < bar.indexOf('pbd-delete'), 'delete is last');
  assert.match(bar, /className="pbd-btn pbd-danger pbd-delete" disabled=\{busy \|\| paid\}/);
  assert.equal((panel.match(/pbd-save-reason/g) || []).length, 1, 'the reason line is no longer after the bar');
});

test('panel shop row: name as text + "เปลี่ยนร้าน"; the search opens focused with its list, "ไม่เปลี่ยน" hides it; LINE bills show the search; paid stays read-only', async () => {
  const page = await read(DESK);
  const panel = page.slice(page.indexOf('function BillPanel('), page.indexOf('// บิลที่ลบ (15 ธ.ค. 69)'));
  assert.match(panel, /: pendingShop \|\| shopOpen \? <div className="pbd-shop-pick">\n\s+<ShopSearch autoFocus=\{shopOpen\} reveal onPick=\{pickShop\} onEscape=\{shopOpen \? keepShop : undefined\} \/>/);
  assert.match(panel, /\{shopOpen && <button type="button" className="pbd-link" onClick=\{keepShop\}>ไม่เปลี่ยน<\/button>\}/);
  assert.match(panel, /<strong className="pbd-shop-name">\{form\.supplier_name\}<\/strong>\n\s+<button ref=\{shopButton\} type="button" className="pbd-btn pbd-small" onClick=\{\(\) => setShopOpen\(true\)\}>เปลี่ยนร้าน<\/button>/);
  assert.match(panel, /\{paid \? <strong className="pbd-readonly">\{bill\.supplier_name\}<\/strong>/);
  assert.match(panel, /shopChanged\(form, bill\) && <small className="pbd-changed">\{shopWasText\(bill\)\}/);
  assert.match(panel, /onClick=\{\(\) => setForm\(current => restoreShop\(current, bill\)\)\}>คืนร้านเดิม<\/button>/);
  assert.match(panel, /\{!shopOpen && showCycle\(form, bill\) && <CycleBox compact key=\{bill\.supplier_key\}/);
  // ช่องค้นร้านใช้ร่วมกับแก้หลายใบและเพิ่มบิลจากไฟล์: ไม่มีข้อความ "ร้านตอนนี้" ซ่อนใน placeholder แล้ว
  assert.doesNotMatch(page, /`ร้านตอนนี้: \$\{value\} · พิมพ์เพื่อเปลี่ยน`/);
  assert.match(page, /placeholder="พิมพ์ชื่อร้านหรือรหัสซัพ" value=\{q\}/);
  assert.match(page, /function ShopSearch\(\{ onPick, autoFocus = false, reveal = false, onEscape \}\)/);
  assert.match(page, /<ShopSearch onPick=\{setShop\} \/>/, 'bulk edit unchanged');
  assert.match(page, /<ShopSearch autoFocus onPick=\{setShop\} \/>/, 'add-bills dialog unchanged');
});

test('panel cycle line, place rows and payment: small link + two-step confirm; "ที่"/"ส่วน" rows without an arrow; payment after the bill with a visible "not a transfer" line', async () => {
  const page = await read(DESK);
  const cycle = page.slice(page.indexOf('function CycleBox('), page.indexOf('// แก้หลายใบพร้อมกัน'));
  assert.match(cycle, /if \(compact\) return <div className="pbd-cycle pbd-cycle-line"><span>\{cycleText\(cycle\)\}\{!armed && <> · <button type="button" className="pbd-link"/);
  assert.match(cycle, /`กดอีกครั้งเพื่อเปลี่ยนเป็น\$\{CYCLE_LABEL\[next\]\}`/);
  assert.match(cycle, /if \(!armed\) \{ setArmed\(true\); return; \}/, 'still two steps');
  const drop = page.slice(page.indexOf('function DeskDrop('), page.indexOf('// รอบวางบิลของร้าน (16 ธ.ค. 69)'));
  assert.doesNotMatch(drop, /→/);
  assert.match(drop, /aria-label="ที่"><span className="pbd-drop-key" aria-hidden="true">ที่<\/span>/);
  assert.match(drop, /aria-label="ส่วน"><span className="pbd-drop-key" aria-hidden="true">ส่วน<\/span>/);
  assert.match(drop, /disabled=\{!place\}/); assert.match(drop, /\{!place && <span className="pbd-muted">เลือกที่ก่อน<\/span>\}/);
  const panel = page.slice(page.indexOf('function BillPanel('), page.indexOf('// บิลที่ลบ (15 ธ.ค. 69)'));
  assert.match(panel, /<button type="button" className="pbd-btn pbd-small" onClick=\{\(\) => setForm\(current => startSplit\(current\)\)\}>แบ่งหลายที่<\/button>/, '"แบ่งหลายที่" is a button, not a link');
  assert.match(panel, /<PayFields stacked form=\{payForm\}/);
  assert.match(panel, /<p className="pbd-muted pbd-pay-note">เป็นแค่บันทึกว่าจ่ายแล้ว ระบบไม่ได้โอนเงินให้<\/p>/);
  assert.match(panel, /dirty \? <span className="pbd-muted">บันทึกหรือทิ้งที่แก้ก่อน<\/span>/);
  assert.match(page, /<PayFields form=\{form\} today=\{today\} onChange=\{setForm\} idPrefix="pbd-bulkpay" \/>/, 'bulk pay keeps the one-row fields');
  const fields = page.slice(page.indexOf('function PayFields('), page.indexOf('// ทำเครื่องหมายจ่ายแล้วหลายใบ'));
  assert.match(fields, /<span>วันที่จ่าย<\/span>/); assert.match(fields, /<span>หมายเหตุการจ่าย<\/span>/);
});

test('panel CSS: shorter single photo, bar layout, one box only for "paid", nothing under 14px in the new rules', async () => {
  const css = await read(DESK_CSS);
  assert.match(css, /\.solao \.pbd-pages:has\(> :only-child\) \.pbd-page img \{ max-height: clamp\(220px, 29dvh, 360px\); \}/);
  // receiving.css ทำให้ <small> เป็น block: "บาท" ต้องอยู่บรรทัดเดียวกับยอด
  assert.match(css, /\.solao \.pbd-panel-amount \{[^}]*white-space: nowrap;/);
  assert.match(css, /\.solao \.pbd-panel-amount small \{ display: inline;/);
  assert.match(css, /\.solao \.pbd-panel-actions \.pbd-save-reason \{ flex: 1 0 100%; margin: 0; \}/);
  assert.match(css, /\.solao \.pbd-panel-actions \.pbd-delete \{ margin-left: auto; \}/);
  assert.match(css, /\.solao \.pbd-paybox \{ display: grid; gap: var\(--sg-space-2\); \}/, 'payment is a plain section (no grey box)');
  assert.match(css, /\.solao \.pbd-paid-box \{[^}]*background: var\(--sg-ok-bg\)/);
  const block = css.slice(css.indexOf('แผงบิลจัดใหม่ (เจ้าของ 17 ธ.ค. 2569'));
  for (const [, size] of block.matchAll(/font-size: (\d+)px/g)) assert.ok(Number(size) >= 14, `${size}px`);
  assert.doesNotMatch(block, /text-overflow: ellipsis|#[0-9a-f]{3,6}\b/i, 'no "…" cut, theme colours only');
  assert.doesNotMatch(block, /@media print/, 'print output untouched');
});

test('panel round 2: pay state on the heading line; Esc in the open shop search acts like "ไม่เปลี่ยน" before it can close the panel', async () => {
  const page = await read(DESK);
  const panel = page.slice(page.indexOf('function BillPanel('), page.indexOf('// บิลที่ลบ (15 ธ.ค. 69)'));
  assert.match(panel, /className="pbd-section-title pbd-pay-title">การจ่าย\{!paid && <> <PayTag row=\{bill\} today=\{today\} \/><\/>\}<\/h3>/, 'paid: the green box already says it');
  assert.doesNotMatch(panel, /<strong>ยังไม่จ่าย<\/strong>/, 'no second bold heading');
  const search = page.slice(page.indexOf('function ShopSearch('), page.indexOf('function StatusTag('));
  // Esc ครั้งแรกปิดรายชื่อ (เดิม) · ครั้งต่อไปถ้ามี onEscape = ปิดช่องค้นแบบ "ไม่เปลี่ยน" และไม่ส่งต่อไปปิดแผง
  assert.match(search, /if \(event\.key === 'Escape' && open\) \{ event\.stopPropagation\(\); setOpen\(false\); \} else if \(event\.key === 'Escape' && onEscape\) \{ event\.stopPropagation\(\); onEscape\(\); \}/);
  assert.match(search, /if \(reveal && open\) list\.current\?\.scrollIntoView\(\{ block: 'nearest' \}\)/);
});

test('panel round 2: fixed right column under the measured top bar on wide screens; small screens and print unchanged', async () => {
  const page = await read(DESK);
  assert.match(page, /new ResizeObserver\(write\)/);
  assert.match(page, /page\.style\.setProperty\('--pbd-top-h', `\$\{Math\.ceil\(top\.getBoundingClientRect\(\)\.height\)\}px`\)/);
  assert.match(page, /data-panel=\{activeId \? 'open' : undefined\} ref=\{pageRef\}>/);
  assert.match(page, /<header ref=\{topRef\} className="pbd-top">/);
  const css = await read(DESK_CSS);
  const block = css.slice(css.indexOf('แผงบิลติดจอ (เจ้าของ 17 ธ.ค. 2569 รอบ 2)'));
  assert.match(block, /^[^]*?@media screen and \(min-width: 1101px\) \{/, 'wide screens only');
  assert.match(block, /\.solao\.pbd\[data-panel\] \.pbd-panel \{ position: fixed; z-index: 2; top: calc\(var\(--pbd-top-h, 92px\) \+ var\(--sg-space-3\)\); bottom: var\(--sg-space-3\);/);
  assert.match(block, /--pbd-panel-w: clamp\(360px, 28vw, 460px\)/, 'same width as before');
  assert.match(block, /\.solao\.pbd\[data-panel\] \{ padding-right: var\(--pbd-panel-room\); \}/, 'left side reserves the panel space');
  assert.match(block, /\.solao\.pbd\[data-panel\] \.pbd-top \{ margin-right: calc\(var\(--pbd-panel-room\) \* -1\); \}/, 'top bar keeps full width');
  assert.match(block, /\.pbd-panel-head \{ position: sticky;/);
  assert.match(block, /\.pbd-panel-actions \{ margin-top: auto; \}/);
  assert.doesNotMatch(block, /@media print|#[0-9a-f]{3,6}\b/i);
  for (const [, size] of block.matchAll(/font-size: (\d+)px/g)) assert.ok(Number(size) >= 14, `${size}px`);
  assert.match(css, /@media \(max-width: 1100px\) \{\n  \.solao\.pbd\[data-panel\] \.pbd-work \{ grid-template-columns: minmax\(0, 1fr\); \}\n  \.solao \.pbd-panel \{ position: static; max-height: none; \}/, 'small screens: panel under the list as before');
});

test('panel round 3: compact one-row summary while a bill is open; long bill numbers capped like notes; left-aligned field links', async () => {
  const css = await read(DESK_CSS);
  const wide = css.slice(css.indexOf('แผงบิลติดจอ (เจ้าของ 17 ธ.ค. 2569 รอบ 2)'));
  assert.match(wide, /\.solao\.pbd\[data-panel\] \.pbd-stats \{ display: flex; flex-wrap: wrap;/);
  assert.match(wide, /\.solao\.pbd\[data-panel\] \.pbd-stats strong \{ font-size: 22px; white-space: nowrap; \}/, 'numbers never break');
  assert.match(wide, /\.solao\.pbd\[data-panel\] \.pbd-stats small \{ display: none; \}/);
  assert.doesNotMatch(wide, /pbd-stats strong \{ overflow-wrap: anywhere/, 'no mid-number break any more');
  assert.match(wide, /@media screen \{\n  \.solao \.pbd-table td\.pbd-ref \{ white-space: normal; \}\n  \.solao \.pbd-table td\.pbd-ref > span \{ display: block; width: max-content; max-width: 12em; overflow-wrap: anywhere; \}/);
  assert.match(wide, /\.solao \.pbd-panel \.pbd-field \.pbd-link \{ text-align: left; \}/);
  for (const [, size] of wide.matchAll(/font-size: (\d+)px/g)) assert.ok(Number(size) >= 14, `${size}px`);
  assert.doesNotMatch(wide, /@media print|#[0-9a-f]{3,6}\b/i);
});

test('panel round 4: table cells get 6px side padding only while a bill is open on wide screens (room for real scrollbars at 1280)', async () => {
  const css = await read(DESK_CSS);
  const wide = css.slice(css.indexOf('แผงบิลติดจอ (เจ้าของ 17 ธ.ค. 2569 รอบ 2)'));
  const block = wide.slice(0, wide.indexOf('\n}\n'));
  assert.match(block, /\.solao\.pbd\[data-panel\] \.pbd-table-wrap > \.pbd-table :is\(th, td\) \{ padding-inline: 6px; \}/);
  assert.match(css, /\.pbd-table-wrap > \.pbd-table :is\(th, td\) \{ width: 1%; padding-inline: 8px; white-space: nowrap; \}/, 'panel closed keeps 8px');
});
