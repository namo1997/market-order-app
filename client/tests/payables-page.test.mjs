import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { addDays, bangkokToday, batchBusy, billState, inQueue, batchDayChips, batchState, billDateChoices, canSave, dayLabel, dayStrip, formBody, message, needsPin, parseMoney, pickable, thaiDay, thaiMonth } from '../src/pages/payables/payables-logic.js';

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

test('payables bill date: the date read from the bill is offered first, then today / yesterday / 2 days ago', () => {
  assert.deepEqual(billDateChoices('2026-11-28', TODAY).map(choice => [choice.date, choice.label]),
    [['2026-11-28', 'ตามบิล 28 พ.ย. 2569'], ['2026-12-11', 'วันนี้'], ['2026-12-10', 'เมื่อวาน'], ['2026-12-09', '2 วันก่อน']]);
  assert.deepEqual(billDateChoices('2026-12-10', TODAY).map(choice => choice.label), ['ตามบิล 10 ธ.ค. 2569', 'วันนี้', '2 วันก่อน'], 'no duplicate day');
  assert.deepEqual(billDateChoices(null, TODAY).map(choice => choice.label), ['วันนี้', 'เมื่อวาน', '2 วันก่อน']);
  assert.deepEqual(billDateChoices('2027-01-01', TODAY).map(choice => choice.label), ['วันนี้', 'เมื่อวาน', '2 วันก่อน'], 'a future misread is not offered');
});

test('payables save: needs a bill date and a total; money accepts commas and baht; 401/403 asks for the PIN', () => {
  assert.equal(parseMoney('1,234.50 บาท'), 1234.5); assert.equal(parseMoney(''), null); assert.ok(Number.isNaN(parseMoney('-5'))); assert.ok(Number.isNaN(parseMoney('abc')));
  assert.equal(canSave({ doc_date: TODAY, total: '0' }), true);
  assert.equal(canSave({ doc_date: TODAY, total: '' }), false);
  assert.equal(canSave({ doc_date: '', total: '100' }), false);
  assert.deepEqual(formBody({ doc_ref: ' INV-9 ', doc_date: TODAY, total: '1,500' }, 'saved'), { doc_ref: 'INV-9', doc_date: TODAY, total: 1500, status: 'saved' });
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
  assert.match(page, /payablesAPI\.bills\(\{ date \}\)/, 'bills of the picked day');
  assert.match(page, /payablesAPI\.summary\(periodOf\(date\)\)/, 'and the month of that day');
  assert.match(page, /payablesAPI\.create\(supplierKey, date\)/, 'a new bill starts on the picked day');
  assert.match(page, /const pickShop = shop => \{\s*const filePromise = capture\(\);/, 'camera opens within the tap');
  assert.match(page, /const save = next => \{\s*const filePromise = next \? capture\(\) : null;/);
  assert.match(page, /if \(file && saved\) startBill\(saved\.supplier_key, file\)/, 'the next bill starts only after this one is saved');
  assert.match(page, />บันทึก · ใบถัดไป</);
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
  assert.deepEqual(batchDayChips(TODAY, TODAY).map(day => day.label), ['วันนี้', 'เมื่อวาน', 'พ. 9', 'อ. 8', 'จ. 7', 'อา. 6', 'ส. 5']);
  assert.deepEqual(batchDayChips(TODAY, '2026-11-20')[0], { date: '2026-11-20', label: 'ศ. 20', month: 'พ.ย.' }, 'a calendar pick leads the chips');
  assert.equal(batchState({ state: 'check' }), 'ต้องตรวจ'); assert.equal(batchState({ state: 'saved' }), 'บันทึกแล้ว');
  assert.equal(batchBusy([{ state: 'saved' }, { state: 'reading' }]), true); assert.equal(batchBusy([{ state: 'saved' }, { state: 'check' }]), false);
  const page = await read('../src/pages/payables/Payables.jsx');
  assert.match(page, /label="หลายบิล"[^\n]*setShowShops\('many'\)/, 'its own button on the home bar');
  assert.match(page, /onClick=\{\(\) => onNext\(day\.date\)\}/, 'a day chip sends the photo with that day');
  assert.match(page, /const nextPhoto = docDate => \{\s*const filePromise = capture\(\);/, 'and opens the camera within the tap');
  assert.match(page, /payablesAPI\.read\(id, \{ keep_date: true, auto_save: true \}\)/);
  assert.match(page, /payablesAPI\.create\(shop\.supplier_key, docDate\)/, 'each bill is created with its own day');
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
  assert.match(page, /label="ย้อนกลับ \(ยกเลิก\)" disabled=\{busy \|\| reading\} onClick=\{cancelBill\}/, 'bill → cancel');
  assert.match(page, /<IconButton icon="back" label="ย้อนกลับ \(ยกเลิก\)" onClick=\{onClose\} \/>/, 'many bills → cancel, also while a photo is held');
  assert.match(page, /const fresh = target && freshBill\.current === target\.id && target\.status !== 'saved';/, 'a just-photographed unsaved bill is dropped');
  assert.match(page, /if \(fresh\) \{ payablesAPI\.remove\(target\.id\)/);
  assert.doesNotMatch(page, /payablesAPI\.update\(bill\.id, formBody\(form, bill\.status\)\)/, 'back never keeps edits');
  assert.match(page, /createWebBack\(window,/); assert.match(page, /want\(Boolean\(showShops \|\| bill \|\| batch\)\)/);
});
