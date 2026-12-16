import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dayTag, stepDay } from '../src/pages/payables/payables-logic.js';
import { addDays, bangkokToday, batchBusy, batchTotal, groupRecent, dayRange, groupByShop, payDue, roundOf, sharePercent, shiftRound, billState, inQueue, batchState, canSave, dayLabel, dayStrip, formBody, formOf, toggleNote, hasNote, NOTE_SHORTCUTS, message, needsPin, parseMoney, pickable, thaiDay, thaiMonth } from '../src/pages/payables/payables-logic.js';

// เจ้าของ 11 ธ.ค. 2569: "วางบิลอยากให้ทำคล้ายๆ /receiving แต่สามารถเลือกวันที่ย้อนหลังง่ายๆ"
// เลือก: บิลทีละใบ · วันที่บนบิล (AI เติม แก้ด้วยปุ่มลัด) · PIN บัญชี · หน้าแรก = บิลตามวัน + ยอดเดือน
const TODAY = '2026-12-11'; // ศุกร์
const read = path => readFile(new URL(path, import.meta.url), 'utf8');

test('payables days: one tap back — today, yesterday, then weekday + day for 14 days; older picks stay visible', () => {
  assert.equal(bangkokToday(new Date('2026-12-10T17:30:00Z')), '2026-12-11');
  const strip = dayStrip(TODAY, TODAY);
  assert.equal(strip.length, 14);
  assert.deepEqual(strip.slice(0, 4).map(day => day.label), ['วันนี้', 'เมื่อวาน', 'พ. 9', 'อ. 8']);
  assert.deepEqual(strip.at(-1), { date: '2026-11-28', label: 'ส. 28', month: 'พ.ย.' }, 'another month says which');
  assert.equal(strip[0].month, null);
  const old = dayStrip(TODAY, '2026-10-02');
  assert.equal(old.length, 15); assert.deepEqual(old.at(-1), { date: '2026-10-02', label: 'ศ. 2', month: 'ต.ค.' }, 'a calendar pick shows with its month');
  assert.equal(dayStrip('2027-01-03', '2026-12-30').at(-1).month, 'ธ.ค. 2569', 'the Thai year when it differs');
  assert.equal(dayLabel('2026-12-01', TODAY), 'อ. 1');
  assert.equal(thaiDay('2026-12-11'), '11 ธ.ค. 2569'); assert.equal(thaiMonth('2027-01'), 'ม.ค. 2570');
  assert.equal(pickable(TODAY, TODAY), true); assert.equal(pickable(addDays(TODAY, 1), TODAY), false); assert.equal(pickable('2025-11-05', TODAY), false, 'over 400 days');
});

test('payables bill date: the stepper sets the day; a date the AI read that differs is one button; the screen says what to do next', async () => {
  const page = await read('../src/pages/payables/Payables.jsx');
  assert.match(page, /<DayStepper label="วันที่บนบิล" value=\{form\.doc_date\}/);
  assert.match(page, /pickable\(readDate, today\) && readDate !== form\.doc_date && <button type="button" className="pb-use-bill-date sg-press"/, 'a future misread is not offered');
  assert.match(page, /ใช้วันที่ตามบิล \{thaiDay\(readDate\)\}/);
  assert.match(page, /ตรวจวันที่กับยอด แล้วกด "บันทึก"/);
  assert.doesNotMatch(page, /billDateChoices|batchDayChips/, 'no extra day chips beside the stepper (owner 15 Dec 69: too many buttons)');
});

test('payables save: needs a bill date and a total; money accepts commas and baht; 401/403 asks for the PIN', () => {
  assert.equal(parseMoney('1,234.50 บาท'), 1234.5); assert.equal(parseMoney(''), null); assert.ok(Number.isNaN(parseMoney('-5'))); assert.ok(Number.isNaN(parseMoney('abc')));
  assert.equal(canSave({ doc_date: TODAY, total: '0' }), true);
  assert.equal(canSave({ doc_date: TODAY, total: '' }), false);
  assert.equal(canSave({ doc_date: '', total: '100' }), false);
  assert.deepEqual(formBody({ doc_ref: ' INV-9 ', doc_date: TODAY, total: '1,500' }, 'saved'), { doc_ref: 'INV-9', doc_date: TODAY, total: 1500, status: 'saved', note: '' });
  assert.equal(message({ isAxiosError: true, message: 'Request failed with status code 404', response: { status: 404, data: {} } }), 'ทำรายการไม่สำเร็จ ลองอีกครั้ง', 'never English');
  assert.equal(message({ isAxiosError: true, message: 'Network Error' }), 'เชื่อมต่อไม่ได้ ลองอีกครั้ง');
  assert.equal(message({ response: { status: 422, data: { message: 'วันที่บิลไม่ถูกต้อง' } } }), 'วันที่บิลไม่ถูกต้อง');
  assert.equal(message(new Error('ย่อรูปไม่สำเร็จ')), 'ย่อรูปไม่สำเร็จ');
  assert.equal(needsPin({ response: { status: 401 } }), true); assert.equal(needsPin({ response: { status: 403 } }), true); assert.equal(needsPin({ response: { status: 422 } }), false);
});

test('payables page: looks like receiving, opens the camera on the tap, saves then photographs the next bill; PIN token only in the tab', async () => {
  const page = await read('../src/pages/payables/Payables.jsx');
  assert.match(page, /className="solao rc-app sg-with-bar pb-app"/, 'same shell as /receiving');
  assert.match(page, /import '\.\.\/receiving\/receiving\.css'/);
  assert.match(page, /<PrimaryAction icon="scan"[^\n]*\}>สแกนบิล<\/PrimaryAction>/);
  assert.match(page, /dayStrip\(today, date\)/, 'the day strip on the home page');
  assert.match(page, /className="pb-date-pick"[\s\S]*?type="date"[\s\S]*?min=\{minDate\} max=\{today\}/, 'tap the date for the calendar, today at most');
  assert.match(page, /payablesAPI\.bills\(\{ recent: 1 \}\)/, 'latest bills (owner 14 Dec 69: history cards, not the picked day)');
  assert.match(page, /payablesAPI\.create\(supplierKey, date, choiceBody\(drop\)\)/, 'a new bill starts on the picked day');
  // 16 ธ.ค. 2569: แตะร้าน → ถามที่ลงของ (เลือกไว้ให้แล้ว) → ปุ่มยืนยันเป็นช่องรับรูปจริงที่นิ้วแตะ กล้องจึงเปิดในจังหวะแตะเหมือนเดิม
  assert.match(page, /const pickShop = shop => \{\s*setShowShops\(false\); setDone\(''\);\s*setDropAsk\(\{ shop: [^\n]*many: false, drop: rememberedDrop\(loadDropMemory\(\), shop\.supplier_key\) \}\);/, 'the shop tap asks where the goods go, preselected');
  assert.match(page, /<input type="file" accept="image\/\*" capture=\{source === 'album' \? undefined : 'environment'\}[^\n]*onChange=\{event => dropPhoto\(event, true\)\} \/>/, 'camera opens within the confirm tap');
  assert.match(page, /const save = \(\) => run\(async \(\) => \{/, 'one save button (owner 15 Dec 69: two save buttons were confusing)');
  assert.doesNotMatch(page, /ใบถัดไป</);
  assert.equal(page.match(/>บันทึก<\/PrimaryAction>/g).length, 1);
  assert.doesNotMatch(page, /window\.confirm|alert\(/);
  const api = await read('../src/api/payables.js');
  assert.match(api, /sessionStorage/); assert.doesNotMatch(api, /localStorage/);
  assert.match(api, /skipAuthRedirect: true/, 'a payables 401 never logs the ordering app out');
  assert.match(api, /'X-Payables-Token'/);
  const app = await read('../src/App.jsx');
  assert.match(app, /<Route path="\/payables" element=\{<Payables \/>\} \/>/);
});

// เจ้าของ 11 ธ.ค. 69 "เพิ่มคำสั่งใหม่เลือก 1 ซัพถ่ายรูปได้หลายใบ แต่ต้องระบุวันที่"
test('payables many bills: each photo gets a day chip (tap = that day + next photo); reads keep the day and save themselves', async () => {
  assert.equal(batchState({ state: 'check' }), 'ต้องตรวจ'); assert.equal(batchState({ state: 'saved' }), 'บันทึกแล้ว');
  assert.equal(batchBusy([{ state: 'saved' }, { state: 'reading' }]), true); assert.equal(batchBusy([{ state: 'saved' }, { state: 'check' }]), false);
  const page = await read('../src/pages/payables/Payables.jsx');
  assert.match(page, /label="หลายบิล"[^\n]*setShowShops\('many'\)/, 'its own button on the home bar');
  assert.match(page, /<PrimaryAction icon="camera" disabled=\{busy\} onClick=\{onNext\}>บิลถัดไป<\/PrimaryAction>/);
  // เจ้าของ 15 ธ.ค. 69: "มันต้องเริ่มจากการเลือกวันที่ก่อนถ้ากดหลายบิล"
  assert.match(page, /\{many && <div className="pb-field"><span className="pb-step-label"><b>1<\/b>วันที่บนบิล<\/span>\s*<DayStepper label="วันที่บนบิล" value=\{date\} today=\{today\} minDate=\{minDate\} onChange=\{onDate\} \/>/, 'many bills: the day comes first, on the shop sheet');
  assert.match(page, /<b>2<\/b>\{date \? 'เลือกร้าน · แตะแล้วเลือกที่ลงของ' : 'เลือกร้าน · เลือกวันที่ข้อ 1 ก่อน'\}/, 'then the shop, which says to pick the day first');
  assert.match(page, /const startBatch = shop => \{\s*if \(!pickable\(batchDate, today\)\) return;[\s\S]*?setDropAsk\(\{ shop: [^\n]*many: true,/, 'only once a day is picked; then one place question for the whole batch, and the camera opens within its confirm tap');
  // เจ้าของ 15 ธ.ค. 69: "ต้องบังคับเลือกวันที่บิลแรกก่อน ระบบจะไม่เลือกวันนี้โดยอัตโนมัติ"
  assert.match(page, /const \[batchDate, setBatchDate\] = useState\(''\);/, 'the first bill of many has no day until the person picks one');
  assert.match(page, /setDone\(''\); setBatchDate\(''\); setShowShops\('many'\);/, 'every many-bills run starts with no day');
  assert.match(page, /className="rc-option-card" disabled=\{many && !date\}/, 'shops cannot be tapped before the day');
  assert.match(page, /\{value \? thaiDay\(value\) : 'ยังไม่ได้เลือกวันที่'\}/);
  assert.match(page, /aria-label="วันก่อนหน้า" disabled=\{!value \|\| value <= minDate\}/, 'the arrows do nothing until a day is picked');
  assert.match(page, /setBatch\(\{ shop: ask\.shop, date: batchDate, drop, items: \[\] \}\);\s*send\(ask\.shop, file, batchDate, drop\);/, 'the photo is sent at once with the day picked first (and the batch place)');
  assert.match(page, /if \(!file \|\| !batch\) return;\s*setAskDay\(false\);\s*send\(batch\.shop, file, batch\.date, batch\.drop\);/, 'later photos use the day just confirmed; the day sheet stays until the photo is back');
  // เจ้าของ 15 ธ.ค. 69 (หน้าจริง): "พอกดถ่ายหลายอันมันไม่ตอบสนองอันที่ 5 หรือ 6"
  assert.match(page, /waitingInputs\.add\(input\);\s*const finish = file => \{ waitingInputs\.delete\(input\); input\.remove\(\); resolve\(file\); \};/, 'a file input waiting for the camera is never garbage collected');
  // เจ้าของ 15 ธ.ค. 69: "กดถ่ายบิลระบบจะเด้งขึ้นเลยให้เลือกวันก่อนเพื่อกันพลาด"
  assert.match(page, /onNext=\{\(\) => \{ setError\(''\); setAskDay\(true\); \}\}/, 'the photo button asks for the day first, every time');
  assert.match(page, /\{askDay && batch && !bill && <ReceivingDialog title=\{`วันที่ของบิลที่ /);
  // เจ้าของ 15 ธ.ค. 69 (iPhone หน้าจริง): 'กดปุ่ม "วันที่ถูกแล้ว · ถ่ายรูป" แล้วกล้องไม่เปิด' ที่ใบที่ 5–6 → ปุ่มเป็นช่องรับรูปจริง ไม่ใช้ input.click()
  assert.match(page, /<label className="sg-primary sg-press pb-shoot">[\s\S]*?<input type="file" accept="image\/\*" capture=\{source === 'album' \? undefined : 'environment'\}[^\n]*onChange=\{nextPhoto\} \/>/, 'the photo button in the day sheet is a real file input the finger taps');
  assert.match(page, /const nextPhoto = event => \{\s*const file = event\.target\.files\?\.\[0\] \|\| null;\s*event\.target\.value = '';/, 'and it can be used again for the next bill');
  assert.match(page, /backAction\.current = zoom \? \(\) => setZoom\(null\) : dropAsk \? \(\) => setDropAsk\(null\) : askDay \? \(\) => setAskDay\(false\)/, 'the phone Back key closes the day sheet');
  assert.doesNotMatch(page, /batch\.pending|holdPhoto/, 'no photo waits for a day any more');
  assert.doesNotMatch(page, /onNext\(day\.date\)/, 'no day chips that open the camera by surprise (owner 15 Dec 69)');
  assert.match(page, /payablesAPI\.read\(id, \{ keep_date: true, auto_save: true \}\)/);
  assert.match(page, /payablesAPI\.create\(shop\.supplier_key, docDate, choiceBody\(drop\)\)/, 'each bill is created with its own day');
  assert.match(page, /if \(rateLimited\(failure\) && attempt < 3\)/, 'reads wait for the AI quota instead of failing');
  assert.match(page, /const readOptions = batch \? \{ keep_date: true \} : \{\}/, 'rereading a batch bill keeps the given day');
});

// เจ้าของ 11 ธ.ค. 69 "ให้ใช้ของเครื่อง imac แบบรายเดือน": อ่านจากคิว หน้าเว็บรอผลแล้วเติมให้ ไม่ต้องรอหน้าจอ
test('payables iMac queue: queued bills say so, the page polls until read, and never overwrites what the person typed', async () => {
  assert.equal(inQueue({ ocr_status: 'queued' }), true); assert.equal(inQueue({ ocr_status: 'reading' }), true); assert.equal(inQueue({ ocr_status: 'done' }), false);
  assert.equal(billState({ status: 'draft', ocr_status: 'queued' }), 'รอ iMac อ่าน');
  assert.equal(billState({ status: 'draft', ocr_status: 'reading' }), 'กำลังอ่าน');
  assert.equal(batchState({ state: 'queued' }), 'รอ iMac อ่าน');
  const page = await read('../src/pages/payables/Payables.jsx');
  assert.match(page, /while \(alive\.current && inQueue\(latest\) && Date\.now\(\) < until\)/, 'polls every 5 s for at most 30 minutes');
  assert.match(page, /JSON\.stringify\(current\) === JSON\.stringify\(formOf\(bill\)\) \? formOf\(latest\) : current/, 'typed values stay');
  assert.match(page, /กลับไปถ่ายใบอื่นได้/);
});

test('payables shop sheet: without typing it lists recent shops then every shop', async () => {
  const page = await read('../src/pages/payables/Payables.jsx');
  assert.match(page, /q\.trim\(\) \? result\.items : \[\.\.\.\(result\.recent \|\| \[\]\), \.\.\.\(result\.items \|\| \[\]\)\]/);
});

// เจ้าของ 11 ธ.ค. 69 "ปุ่มย้อนกลับต้องมีทุกหน้า ย้อนกลับยกเลิก"
test('payables back: every screen has a back button, back cancels, and the phone Back key does the same', async () => {
  const page = await read('../src/pages/payables/Payables.jsx');
  assert.match(page, /<PinGate onDone=\{[^}]*\}\} onBack=\{goLogin\} \/>/, 'PIN screen → login');
  assert.match(page, /<IconButton icon="back" label="ย้อนกลับ" onClick=\{onBack\} \/><h1>วางบิลเจ้าหนี้<\/h1>/);
  assert.match(page, /<IconButton icon="back" label="ย้อนกลับ" onClick=\{goLogin\} \/><h1>วางบิลเจ้าหนี้<\/h1>/, 'home → login');
  // uxfix1 (16 ธ.ค. 69 H05): ป้ายปุ่มตามสิ่งที่จะเกิดจริง (ปิด / เก็บไว้รอ AI / ยกเลิกลบ) — ตรรกะอยู่ที่ backPlan (เทสต์ใน payables-uxfix1.test.mjs)
  assert.match(page, /label=\{BACK_LABEL\[backPlanNow\]\} disabled=\{busy \|\| reading\} onClick=\{cancelBill\}/, 'bill → cancel');
  assert.match(page, /<IconButton icon="back" label="ย้อนกลับ \(ยกเลิก\)" onClick=\{onClose\} \/>/, 'many bills → cancel, also while a photo is held');
  // uxfix1: บิลที่เพิ่งถ่ายและ AI อ่านแล้วยังลบเหมือนเดิม แต่ใบที่ยังรอ AI เก็บไว้ · "ยกเลิกบิลแล้ว" หลังลบสำเร็จเท่านั้น
  assert.match(page, /const plan = backPlan\(target, freshId\);/, 'a just-photographed unsaved bill is dropped (unless AI is still reading it)');
  assert.match(page, /if \(plan === 'delete'\) \{[\s\S]{0,80}payablesAPI\.remove\(target\.id\)\.then\(\(\) => setDone\(BACK_DELETED\)/);
  assert.doesNotMatch(page, /payablesAPI\.update\(bill\.id, formBody\(form, bill\.status\)\)/, 'back never keeps edits');
  assert.match(page, /createWebBack\(window,/); assert.match(page, /want\(Boolean\(zoom \|\| dropAsk \|\| askDay \|\| showShops \|\| bill \|\| batch \|\| round \|\| settings\)\)/);
});

// เจ้าของ 11 ธ.ค. 69 "วางบิล ต้องมีหน้ารวมด้วย" → แบ่งรอบ 1–15 / 16–สิ้นเดือน · ยอดรายร้าน แตะดูบิล · พิมพ์ได้
test('payables rounds: 1–15 pays on the 20th, 16–month end pays on the 5th of next month; rounds step back and forth', () => {
  assert.deepEqual(roundOf('2026-12-11'), { from: '2026-12-01', to: '2026-12-15', pay: '2026-12-20', key: '2026-12-1', label: 'รอบ 1–15 ธ.ค. 2569' });
  assert.deepEqual(roundOf('2026-12-16'), { from: '2026-12-16', to: '2026-12-31', pay: '2027-01-05', key: '2026-12-2', label: 'รอบ 16–31 ธ.ค. 2569' });
  assert.deepEqual(roundOf('2028-02-20'), { from: '2028-02-16', to: '2028-02-29', pay: '2028-03-05', key: '2028-02-2', label: 'รอบ 16–29 ก.พ. 2571' }, 'leap February');
  assert.equal(shiftRound(roundOf('2026-12-11'), -1).label, 'รอบ 16–30 พ.ย. 2569');
  assert.equal(shiftRound(roundOf('2026-12-20'), 1).label, 'รอบ 1–15 ม.ค. 2570');
});

test('payables round summary: shops by amount, saved bills counted, drafts apart, bills by date; page prints and opens bills', async () => {
  const shops = groupByShop([
    { id: 3, supplier_key: 'sm:1', supplier_name: 'ก', status: 'saved', total: 100, doc_date: '2026-12-05' },
    { id: 1, supplier_key: 'sm:1', supplier_name: 'ก', status: 'saved', total: '50.5', doc_date: '2026-12-02' },
    { id: 2, supplier_key: 'sm:2', supplier_name: 'ข', status: 'saved', total: 500, doc_date: '2026-12-03' },
    { id: 4, supplier_key: 'sm:1', supplier_name: 'ก', status: 'draft', total: null, doc_date: '2026-12-04' },
    { id: 5, supplier_key: 'sm:3', supplier_name: 'ค', status: 'void', total: 900, doc_date: '2026-12-04' },
  ]);
  assert.deepEqual(shops.map(shop => [shop.supplier_key, shop.total, shop.saved.map(b => b.id), shop.drafts.map(b => b.id)]), [['sm:2', 500, [2], []], ['sm:1', 150.5, [1, 3], [4]]]);
  const page = await read('../src/pages/payables/Payables.jsx');
  assert.match(page, /className="pb-round-link" onClick=\{\(\) => \{ setDone\(''\); setRound\(roundOf\(date\)\); \}\}><Icon name="calendar" \/>รอบจ่าย<\/button>/, 'home header opens the pay-round page');
  assert.match(page, /payablesAPI\.round\(round\.key, place === 'all' \? \{\} : \{ drop_place: place \}\)/, 'round totals and bills come from GET /round (16 Dec 2026)');
  assert.match(page, /onClick=\{\(\) => window\.print\(\)\}>พิมพ์</);
  assert.match(page, /<IconButton icon="back" label="ย้อนกลับ" onClick=\{onBack\} \/>\s*<h1 id="pb-summary-title">รอบจ่าย<\/h1>/, 'back on the pay-round page too');
  assert.match(page, /round \? \(\) => setRound\(null\)/, 'phone Back closes it');
  const css = await read('../src/pages/payables/payables.css');
  assert.match(css, /@media print \{[\s\S]*\.pb-print \{ display: block;/);
  assert.match(page, /className="pb-print print-document"/, 'the app-wide print rule shows only .print-document');
});

// ไล่ทดสอบแบบผู้ใช้ 11 ธ.ค. 69: คีย์บอร์ดบังช่องยอด, ข้อความชุดหลายบิล, วันที่บนบิลที่ต่างจากที่ระบุแก้ได้แตะเดียว
test('payables UX pass: keyboard keeps the field above the bar, batch says what a day tap does, a differing printed date is one tap', async () => {
  const page = await read('../src/pages/payables/Payables.jsx');
  assert.match(page, /root\.addEventListener\('focusin', onFocus\)/);
  assert.match(page, /if \(box\.bottom > visibleBottom\) window\.scrollBy/);
  assert.match(page, /--pb-keyboard/);
  assert.match(page, /กด "บิลถัดไป" แล้วเลือกวันที่ของใบนั้น · หมดแล้วกด "เสร็จ"/, 'the batch screen says what to press next');
  assert.match(page, /ยอดรวม \{sent\} บิล/);
  assert.match(page, /const readDate = differs \? differs\.bill_date/);
  const css = await read('../src/pages/payables/payables.css');
  assert.match(css, /bottom: calc\(var\(--sg-space-3\) \+ var\(--sg-safe-bottom\) \+ var\(--pb-keyboard, 0px\)\)/);
});

// เจ้าของ 14 ธ.ค. 69 (ลองบิลจริง): "ux ก็ทำได้ งง อยู่ครับ ต้องขึ้นเป็นการ์ดแบบประวัติเลย"
// → หน้าแรก = การ์ดบิลที่เพิ่งถ่าย (ไม่กรองตามวันที่บนบิล) · ถ่ายหลายบิลใช้การ์ดเดียวกัน · "เสร็จ" กลับหน้าแรกเลย
test('payables history cards: home lists the latest bills, batch shows the same card per photo, done goes home', async () => {
  const page = await read('../src/pages/payables/Payables.jsx');
  assert.match(page, /payablesAPI\.bills\(\{ recent: 1 \}\)/);
  assert.doesNotMatch(page, /payablesAPI\.bills\(\{ date \}\)/, 'a back-dated bill must not vanish from home');
  assert.match(page, /<h2 className="pb-recent-title">ล่าสุด<\/h2>/);
  assert.equal((page.match(/<BillCard /g) || []).length, 2, 'home and batch share one card');
  // เจ้าของ 15 ธ.ค. 69: "จังหวะพิมพ์ชื่อซัพ มันเด้งขึ้นลง" → ชีตเลือกร้านสูงคงที่
  assert.match(page, /className="pb-shops" onClose=\{onClose\}>/);
  assert.match(await read('../src/pages/payables/payables.css'), /\.solao \.pb-shops \{ height: 90vh; height: 90dvh; \}\n\.solao \.pb-shops \.sg-sheet-body \{ flex: 1 1 auto; \}\n\.solao \.pb-shops \.rc-search-results \{ max-height: none; overflow: visible; \}/, 'the shop sheet keeps one height while the list changes');
  // เจ้าของ 15 ธ.ค. 69: "การ์ดสามารถกดเลื่อนซ้ายขึ้นแท็บลบ"
  assert.match(page, /<div className="pb-swipe" data-open=\{shown \|\| undefined\} data-dragging=\{drag != null \|\| undefined\} onTouchStart=\{start\} onTouchMove=\{move\} onTouchEnd=\{end\} onTouchCancel=\{end\}>/, 'cards swipe');
  assert.match(page, /className="pb-swipe-delete" tabIndex=\{shown \? 0 : -1\} aria-hidden=\{!shown\}/, 'the delete tab is reachable only once swiped open');
  assert.match(page, /from\.way = Math\.abs\(dx\) > Math\.abs\(dy\) \? 'x' : 'y';/, 'only a sideways swipe moves the card, the page still scrolls');
  assert.match(page, /if \(shown\) \{ setOpen\(false\); return; \}\s*onOpen\(\);/, 'tapping an open card closes the tab instead of opening the bill');
  assert.match(page, /const removeCard = id => run\(async \(\) => \{ await payablesAPI\.remove\(id\); patchById\(id, \{ state: 'deleted' \}\); setDone\('ลบบิลแล้ว'\); if \(!batch\) await load\(\); \}\);/);
  assert.match(page, /onDelete=\{item\.id && !busy && !\['sending', 'deleted'\]\.includes\(item\.state\) \? \(\) => onDelete\(item\.id\) : undefined\}/, 'a bill still sending or already deleted cannot be swiped');
  assert.match(page, /className="rc-document-card pb-card"/, 'the receiving history card');
  assert.match(page, /setTimeout\(\(\) => setTick\(value => value \+ 1\), 5000\)/, 'cards still reading refresh until the total shows');
  assert.match(page, /setBatch\(null\); setDone\(sent \? `ส่งแล้ว \$\{sent\} บิล` : ''\);/);
  assert.doesNotMatch(page, />กลับหน้าแรก<|finished/);
  const css = await read('../src/pages/payables/payables.css');
  assert.doesNotMatch(css, /pb-batch-list/);
});

// เจ้าของ 14 ธ.ค. 69: "การแสดงผลของรอบการจ่ายแยกออกมาเป็นอีกหน้าสวยๆเลย" → หน้าแรกไม่มียอดรอบ มีปุ่ม "รอบจ่าย" เปิดหน้าแยก
test('payables pay-round page: own page from the home header, big total with pay day countdown, shops with a share bar', async () => {
  assert.equal(payDue('2026-12-20', '2026-12-14'), 'อีก 6 วัน');
  assert.equal(payDue('2026-12-20', '2026-12-20'), 'จ่ายวันนี้');
  assert.equal(payDue('2026-12-05', '2026-12-14'), '', 'a past pay day says nothing (paid or not is unknown)');
  assert.equal(sharePercent(250, 1000), 25); assert.equal(sharePercent(1, 3), 33.3); assert.equal(sharePercent(5, 0), 0); assert.equal(sharePercent(2000, 1000), 100);
  const page = await read('../src/pages/payables/Payables.jsx');
  assert.doesNotMatch(page, /pb-month|setSummary/, 'no round total on the home page any more');
  assert.match(page, /<strong className="pb-round-amount">/);
  assert.match(page, /จ่าย \{thaiDay\(round\.pay\)\}\{due && <b>\{due\}<\/b>\}/);
  assert.match(page, /className="pb-share" aria-hidden="true"><i style=\{\{ width: `\$\{sharePercent\(shop\.total, total\)\}%` \}\} \/>/);
  assert.match(page, /round \? <RoundSummary round=\{round\} today=\{today\}/);
  const css = await read('../src/pages/payables/payables.css');
  assert.match(css, /\.solao \.pb-round-hero \{[^}]*background: var\(--sg-action\); color: var\(--sg-on-action\);/);
  assert.doesNotMatch(css, /pb-month|pb-round-total/);
});

// เจ้าของ 14 ธ.ค. 69: ส่งรูปบิลเข้า LINE OA "ตอบได้แหละ" เป็นอีก 1 ช่องทาง คู่กับหน้าวางบิล — บิลขึ้นการ์ดเดียวกัน
test('payables LINE channel: bills with no shop cannot save until a shop is picked; the form sends the picked shop only', () => {
  const form = { doc_ref: '87', doc_date: '2026-12-11', total: '845.00' };
  assert.equal(canSave({ ...form, supplier_key: 'none' }), false, 'LINE bill before the shop is known');
  assert.equal(canSave({ ...form, supplier_key: 'sm:29' }), true);
  assert.equal(canSave(form), true, 'bills from the page are unchanged');
  assert.deepEqual(formBody({ ...form, supplier_key: 'sm:29' }, 'saved'), { doc_ref: '87', doc_date: '2026-12-11', total: 845, status: 'saved', note: '', supplier_key: 'sm:29' });
  assert.equal('supplier_key' in formBody({ ...form, supplier_key: 'none' }, 'draft'), false);
});

test('payables LINE channel: the review form picks a shop without the camera; cards say LINE; the link page only explains a failed link', async () => {
  const page = await read('../src/pages/payables/Payables.jsx');
  assert.match(page, /bill\.source === 'line' && <button type="button" className="pb-field pb-shop-pick"/);
  assert.match(page, /onClick=\{\(\) => setShowShops\('set'\)\}/);
  assert.match(page, /showShops === 'set' \? setShop : pickShop/, 'picking a shop for a LINE bill does not open the camera');
  assert.match(page, /row\.source === 'line' \? 'LINE' : ''/);
  assert.match(page, /warning\.code !== 'NO_SHOP' \|\| form\.supplier_key === PENDING_SHOP_KEY/, 'the no-shop warning goes once a shop is picked');
  // เจ้าของ 14 ธ.ค. 69 "ไม่ต้องใส่ pin เอาเป็นผมแค่คนเดียวก่อน": ไม่มีช่อง PIN หน้านี้บอกเหตุเมื่อยืนยันไม่สำเร็จเท่านั้น
  const link = await read('../src/pages/payables/PayablesLineLink.jsx');
  assert.doesNotMatch(link, /PIN|password|lineLinkStart/); assert.match(link, /get\('error'\)/);
  assert.doesNotMatch(await read('../src/api/payables.js'), /lineLinkStart/);
  const app = await read('../src/App.jsx');
  assert.match(app, /<Route path="\/payables\/line-link" element=\{<PayablesLineLink \/>\} \/>/);
  const css = await read('../src/pages/payables/payables.css');
  assert.match(css, /\.pb-shop-pick\[data-empty\]/);
});

// เจ้าของ 15 ธ.ค. 69: "แก้ไข ux ในมือถือ เลือกวันที่ ถ่ายรูป ให้ใช้งานง่ายกว่านี้หน่อย"
test('payables mobile UX: big arrows step one day (never past today), the middle opens the calendar, and it is the same picker on every screen', async () => {
  assert.equal(dayTag('2026-12-15', '2026-12-15'), 'อังคาร · วันนี้');
  assert.equal(dayTag('2026-12-14', '2026-12-15'), 'จันทร์ · เมื่อวาน');
  assert.equal(dayTag('2026-12-10', '2026-12-15'), 'พฤหัสบดี · 5 วันก่อน');
  assert.equal(dayTag('', '2026-12-15'), 'แตะเพื่อเลือกวัน');
  assert.equal(stepDay('2026-12-15', -1, '2026-12-15'), '2026-12-14');
  assert.equal(stepDay('2026-12-01', -1, '2026-12-15'), '2026-11-30', 'crosses the month');
  assert.equal(stepDay('2026-12-15', 1, '2026-12-15'), '2026-12-15', 'never past today');
  assert.equal(stepDay(addDays('2026-12-15', -400), -1, '2026-12-15'), addDays('2026-12-15', -400), 'never older than the server takes');
  assert.equal(stepDay('', -1, '2026-12-15'), '2026-12-15', 'no date yet starts from today');
  const page = await read('../src/pages/payables/Payables.jsx');
  assert.match(page, /function DayStepper\(\{ value, today, minDate, onChange, label \}\)/);
  assert.match(page, /aria-label="วันก่อนหน้า"[^\n]*stepDay\(value, -1, today\)/);
  assert.match(page, /aria-label="วันถัดไป" disabled=\{!value \|\| value >= today\}/);
  assert.equal(page.match(/<DayStepper /g).length, 4, 'home, bill review, the many-bills sheet and the many-bills screen use the same picker');
  assert.doesNotMatch(page, /pb-chip-calendar/, 'the small "pick a day" chip is gone');
  const css = await read('../src/pages/payables/payables.css');
  assert.match(css, /\.solao \.pb-step \{[^}]*width: 56px; min-height: 60px/, 'arrows are big enough for a thumb');
});

test('payables mobile UX: photos come from the camera or the phone gallery, the bill photo is big, opens full screen in the page, and photo buttons are real buttons', async () => {
  const page = await read('../src/pages/payables/Payables.jsx');
  assert.match(page, /const capture = \(from = sourceRef\.current\) => new Promise/);
  assert.match(page, /if \(from !== 'album'\) input\.setAttribute\('capture', 'environment'\)/, 'gallery = no capture attribute');
  assert.match(page, /<Segmented label="รูปบิลมาจาก" value=\{source\} onChange=\{onSource\}/, 'chosen on the shop sheet');
  assert.match(page, /onSource=\{showShops === 'set' \? null : pickSource\}/, 'picking a shop for a LINE bill takes no photo');
  assert.match(page, /<details className="pb-more-box"><summary>แก้รูป · ลบบิล<\/summary>/, 'photo fixes and delete are folded away under the form');
  assert.match(page, /className="pb-photo-button sg-press"[^\n]*addPage\('camera'\)[^\n]*ถ่ายเพิ่มหน้า/);
  assert.match(page, /className="pb-photo-button sg-press"[^\n]*retake\('camera'\)[^\n]*ถ่ายใหม่/);
  assert.match(page, /className="pb-photo-button sg-press"[^\n]*addPage\('album'\)[^\n]*เพิ่มรูปในเครื่อง/);
  assert.doesNotMatch(page, /target="_blank"/, 'the photo no longer opens another tab');
  assert.match(page, /backAction\.current = zoom \? \(\) => setZoom\(null\) :/, 'the phone Back key closes the full-screen photo first');
  const css = await read('../src/pages/payables/payables.css');
  assert.match(css, /\.solao \.pb-photo-button \{[^}]*min-height: 52px/);
});

// เจ้าของ 15 ธ.ค. 69: "เพิ่มช่องหมายเหตุเข้าไปหน่อย บางทีบิลไม่ตรง สร้างปุ่มลัดหมายเหตุด้วย"
test('payables note: a note field with shortcut chips, saved with the bill and shown on cards', async () => {
  assert.equal(formOf({ note: 'ยอดไม่ตรงบิล' }).note, 'ยอดไม่ตรงบิล');
  assert.equal(formOf({}).note, '');
  assert.equal(formBody({ doc_ref: '', doc_date: TODAY, total: '10', note: '  ของไม่ครบ  ' }, 'saved').note, 'ของไม่ครบ');
  assert.equal(formBody({ doc_ref: '', doc_date: TODAY, total: '10', note: 'ก'.repeat(600) }, 'saved').note.length, 500, 'the server keeps 500 characters');
  assert.ok(NOTE_SHORTCUTS.includes('ยอดไม่ตรงบิล'));
  assert.equal(toggleNote('', 'ยอดไม่ตรงบิล'), 'ยอดไม่ตรงบิล');
  assert.equal(toggleNote('ขาด 2 ลัง', 'ของไม่ครบ'), 'ขาด 2 ลัง · ของไม่ครบ', 'a shortcut adds to what was typed');
  assert.equal(toggleNote('ขาด 2 ลัง · ของไม่ครบ', 'ของไม่ครบ'), 'ขาด 2 ลัง', 'tapping again takes it out');
  assert.equal(hasNote('ขาด 2 ลัง · ของไม่ครบ', 'ของไม่ครบ'), true);
  assert.equal(hasNote('ของไม่ครบเลย', 'ของไม่ครบ'), false);
  const page = await read('../src/pages/payables/Payables.jsx');
  assert.match(page, /<textarea className="pb-note" rows=\{2\} maxLength=\{NOTE_MAX\}[^\n]*value=\{form\.note\} onChange=\{event => setForm\(\{ \.\.\.form, note: event\.target\.value \}\)\} \/>/);
  assert.match(page, /NOTE_SHORTCUTS\.map\(phrase => <button key=\{phrase\} type="button" className="pb-chip pb-note-chip" aria-pressed=\{hasNote\(form\.note, phrase\)\}/);
  assert.match(page, /onClick=\{\(\) => setForm\(\{ \.\.\.form, note: toggleNote\(form\.note, phrase\) \}\)\}/);
  assert.match(page, /row\.note \? `หมายเหตุ: \$\{row\.note\}` : ''/, 'the home card shows the note');
});

test('payables batch total and dates after an edit (owner 15 Dec 2026)', async () => {
  assert.deepEqual(batchTotal([]), { total: null, counted: 0, missing: 0 });
  assert.deepEqual(batchTotal([
    { state: 'saved', bill: { total: '120.50' } },
    { state: 'check', bill: { total: 79.5 } },
    { state: 'queued' },
    { state: 'deleted', bill: { total: 999 } },
    { state: 'failed' },
  ]), { total: 200, counted: 2, missing: 1 }, 'deleted and failed bills are left out; bills without a total are counted as missing');
  const page = await read('../src/pages/payables/Payables.jsx');
  assert.match(page, /const sum = batchTotal\(batch\.items\);/);
  assert.match(page, /className="pb-batch-sum-amount">\{baht\(sum\.total\)\}/);
  assert.match(page, /ยังไม่มียอด \$\{sum\.missing\} ใบ \(ยังไม่รวม\)/);
  assert.match(page, /thaiDay\(item\.bill\?\.doc_date \|\| item\.date\)/, 'a batch card shows the date the bill was saved with');
  assert.match(page, /setBills\(current => current && current\.map\(row => row\.id === saved\.id \? \{ \.\.\.row, \.\.\.saved \} : row\)\);/);
  assert.match(page, /if \(pickable\(saved\.doc_date, today\)\) setDate\(saved\.doc_date\);/, 'the home date follows the bill just saved');
  assert.match(page, /if \(sent && pickable\(batch\.date, today\)\) setDate\(batch\.date\);/, 'the home date follows the last batch date');
  const css = await read('../src/pages/payables/payables.css');
  assert.match(css, /\.pb-batch-sum \{/);
});

test('payables home: recent bills as one card per supplier (owner 15 Dec 2026)', async () => {
  const rows = [
    { id: 9, supplier_key: 'ice', supplier_name: 'น้ำแข็ง', doc_date: '2026-11-08', total: null, status: 'draft', ocr_status: 'queued' },
    { id: 8, supplier_key: 'veg', supplier_name: 'ผัก', doc_date: '2026-12-14', total: '500', status: 'saved', ocr_status: 'done' },
    { id: 7, supplier_key: 'ice', supplier_name: 'น้ำแข็ง', doc_date: '2026-11-04', total: '210', status: 'saved', ocr_status: 'done' },
    { id: 6, supplier_key: 'ice', supplier_name: 'น้ำแข็ง', doc_date: '2026-11-06', total: 90.5, status: 'draft', ocr_status: 'done' },
    { id: 5, supplier_key: 'ice', supplier_name: 'น้ำแข็ง', doc_date: '2026-11-05', total: 1, status: 'void', ocr_status: 'done' },
  ];
  const groups = groupRecent(rows);
  assert.deepEqual(groups.map(group => group.supplier_key), ['ice', 'veg'], 'shops keep the order of their latest bill');
  assert.deepEqual(groups[0].bills.map(row => row.id), [9, 7, 6]);
  assert.equal(groups[0].total, 300.5);
  assert.deepEqual([groups[0].counted, groups[0].missing, groups[0].reading, groups[0].check], [2, 1, 1, 1]);
  assert.deepEqual([groups[0].from, groups[0].to], ['2026-11-04', '2026-11-08']);
  assert.equal(groupRecent([{ id: 1, supplier_key: 'a', supplier_name: 'A', doc_date: '2026-12-01', total: null, status: 'draft', ocr_status: 'failed' }])[0].total, null);
  assert.equal(dayRange('2026-11-04', '2026-11-08'), '4–8 พ.ย. 2569');
  assert.equal(dayRange('2026-10-30', '2026-11-02'), '30 ต.ค. 2569 – 2 พ.ย. 2569');
  assert.equal(dayRange('2026-11-04', '2026-11-04'), '4 พ.ย. 2569');
  const page = await read('../src/pages/payables/Payables.jsx');
  assert.match(page, /groupRecent\(bills\)\.map\(group => group\.bills\.length === 1 \? homeCard\(group\.bills\[0\], false\)/, 'a shop with one bill stays a plain bill card');
  assert.match(page, /<ShopGroup key=\{`shop-\$\{group\.supplier_key\}`\} group=\{group\} renderBill=\{homeCard\} \/>/);
  assert.match(page, /aria-expanded=\{open\} onClick=\{\(\) => setOpen\(value => !value\)\}/, 'tap the shop card to open or close its bills');
  assert.match(page, /\{open && <div className="pb-group-bills">\{group\.bills\.map\(row => renderBill\(row, true\)\)\}<\/div>\}/);
  assert.match(page, /onDelete=\{busy \? undefined : \(\) => removeCard\(row\.id\)\}/, 'bills inside a shop card can still be swiped to delete');
  assert.match(page, /onClick=\{onNext\}>บิลถัดไป<\/PrimaryAction>/, 'the batch button is called next bill');
});
