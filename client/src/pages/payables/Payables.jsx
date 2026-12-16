import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { payablesAPI, payablesSession } from '../../api/payables';
import { createWebBack } from '../receiving/web-back-guard';
import { compressImage } from '../receiving/image-utils';
import { ReceivingDialog } from '../receiving/ReceivingDialog';
import { GlassBar, PrimaryAction, IconButton, Icon, EmptyState, Toast, Segmented } from '../../design';
import { CYCLE_HINT, CYCLE_LABEL, DROP_MEMORY_KEY, DROP_PLACES, DROP_SECTIONS, NO_DROP_TEXT, deferredNote, dropOfRow, isShopKey, monthCycleTag, otherCycle, placeLabel,
  placeSplitLine, placeTable, readDropMemory, rememberDrop, rememberedDrop, validDrop, SETTINGS_FILTERS, monthlyCount, setByText, settingsRows,
  DROP_PAIRS, MULTI_DROP_TEXT, PORTION_NOTE, amountOf, choiceBody, dropDetail, dropLabel, hasPortions, multiReady, pairKey, pickedPairs, portionText, splitTag,
  startSplit, togglePair, BACK_DELETED, BACK_KEPT, BACK_LABEL, backFailed, backPlan, dropChanged, dropText, formProblem, moneyError, paidRow, restoreDrop, roundPay,
  shopPayText } from './payables-logic';
import { SplitEditor } from './payables-split';
import { ThemeButton } from './payables-theme';
import { usePayablesTheme } from './use-payables-theme';
import { MAX_BACK_DAYS, addDays, baht, groupByShop, payDue, roundOf, sharePercent, shiftRound, bangkokToday, batchBusy, batchState, batchTotal, groupRecent, dayRange, billState, canSave, dayStrip, formBody, formOf, NOTE_SHORTCUTS, NOTE_MAX, hasNote, toggleNote,
  inQueue, message, needsPin, pickable, rateLimited, thaiDay, dayTag, stepDay, PENDING_SHOP_KEY } from './payables-logic';
import '../receiving/receiving.css';
import './payables.css';

// วางบิลเจ้าหนี้ (เจ้าของสั่ง 11 ธ.ค. 2569): หน้าตาแบบหน้ารับสินค้า (/receiving) แต่เลือกวันย้อนหลังได้ด้วยแตะเดียว
// บิลทีละใบ: เลือกร้าน → ถ่ายบิล → AI อ่านยอด/เลขที่/วันที่ → ตรวจ → บันทึก (ยอดนับเข้าเดือนของวันที่บนบิล)
// เข้าด้วย PIN บัญชี ไม่แตะใบรับของ สต็อก หรือใบสั่ง
const MAX_PAGES = 5;
const DATE_WARNINGS = ['NO_DATE', 'DATE_ODD', 'DATE_DIFFERS'];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
// ช่องเลือกรูปที่กำลังรอกล้อง: ถือไว้ไม่ให้เบราว์เซอร์เก็บกวาดทิ้งระหว่างกล้องเปิด (15 ธ.ค. 69 ถ่ายหลายบิลใบที่ 5–6 กดแล้วเงียบ:
// ชีตที่ช่องนี้อยู่ถูกปิดไปก่อน ช่องเลยหลุดจากหน้า พอเครื่องเก็บกวาดหน่วยความจำ รูปที่ถ่ายก็ไม่ถูกส่งกลับมา)
const waitingInputs = new Set();

function BillPage({ id, page, onZoom }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    let alive = true; let made = '';
    payablesAPI.page(id, page).then(blob => { if (!alive) return; made = URL.createObjectURL(blob); setUrl(made); }).catch(() => {});
    return () => { alive = false; if (made) URL.revokeObjectURL(made); };
  }, [id, page]);
  // แตะรูป = ดูเต็มจอในหน้าเดิม (เดิมเปิดแท็บใหม่ กลับมายากบนมือถือ)
  return url ? <button type="button" className="pb-page" aria-label={`ดูบิลหน้า ${page} เต็มจอ`} onClick={() => onZoom({ url, page })}><img src={url} alt={`บิลหน้า ${page}`} /></button>
    : <span className="pb-page pb-page-empty">หน้า {page}</span>;
}

// ตัวเลื่อนวัน (เจ้าของ 15 ธ.ค. 69 "เลือกวันที่ ให้ใช้งานง่ายกว่านี้"): ลูกศรใหญ่ซ้าย/ขวา = ทีละวัน · แตะตรงกลาง = ปฏิทินของเครื่อง
function DayStepper({ value, today, minDate, onChange, label }) {
  const pick = next => { if (pickable(next, today) && next !== value) onChange(next); };
  return <div className="pb-stepper" role="group" aria-label={label}>
    <button type="button" className="pb-step sg-press" aria-label="วันก่อนหน้า" disabled={!value || value <= minDate} onClick={() => pick(stepDay(value, -1, today))}><Icon name="back" /></button>
    <span className="pb-date-pick" data-empty={!value || undefined}><Icon name="calendar" />
      <span className="pb-date-text"><strong>{value ? thaiDay(value) : 'ยังไม่ได้เลือกวันที่'}</strong><small>{dayTag(value, today)}</small></span>
      <input type="date" aria-label={value ? `${label} ตอนนี้ ${thaiDay(value)} แตะเพื่อเปิดปฏิทิน` : `${label} ยังไม่ได้เลือก แตะเพื่อเปิดปฏิทิน`} min={minDate} max={today} value={value || ''} onChange={event => pick(event.target.value)} />
    </span>
    <button type="button" className="pb-step pb-next sg-press" aria-label="วันถัดไป" disabled={!value || value >= today} onClick={() => pick(stepDay(value, 1, today))}><Icon name="back" /></button>
  </div>;
}

// การ์ดแบบประวัติ (เจ้าของ 14 ธ.ค. 69 "ต้องขึ้นเป็นการ์ดแบบประวัติเลย"): บิลที่ถ่ายขึ้นการ์ดทันที แบบเดียวกันทั้งหน้าแรกและถ่ายหลายบิล
// ระหว่าง AI อ่าน ป้ายสถานะหมุนรอ แล้วยอดขึ้นเองเมื่ออ่านเสร็จ · ชื่อร้าน+ยอดบรรทัดบน วันที่+สถานะบรรทัดล่าง (ไล่ดูเร็ว ไม่สูงเกิน)
// tone: ok = บันทึกแล้ว · busy = กำลังส่ง/อ่าน · check = ต้องตรวจ · deleted = ลบแล้ว
// ปัดการ์ดไปทางซ้าย = แท็บ "ลบ" โผล่ทางขวา แตะแท็บ = ลบบิลใบนั้น (เจ้าของ 15 ธ.ค. 69 "การ์ดสามารถกดเลื่อนซ้ายขึ้นแท็บลบ")
// ปัดขวาหรือแตะการ์ด = ปิดแท็บ · เลื่อนหน้าขึ้นลงตามปกติ (จับเฉพาะการปัดแนวนอน) · ไม่มี onDelete = ปัดไม่ได้
const SWIPE_TAB = 88;
function BillCard({ title, detail, state, tone, total, disabled, onOpen, onDelete }) {
  const busy = tone === 'busy';
  const [open, setOpen] = useState(false);
  const [drag, setDrag] = useState(null);
  const touch = useRef(null);
  const swiped = useRef(false);
  const shown = Boolean(onDelete) && open;
  const start = event => {
    if (!onDelete) return;
    const point = event.touches[0];
    touch.current = { x: point.clientX, y: point.clientY, base: shown ? -SWIPE_TAB : 0, way: null };
    swiped.current = false;
  };
  const move = event => {
    const from = touch.current;
    if (!from) return;
    const point = event.touches[0];
    const dx = point.clientX - from.x;
    const dy = point.clientY - from.y;
    if (!from.way) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      from.way = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
    }
    if (from.way !== 'x') return;
    swiped.current = true;
    setDrag(Math.max(-SWIPE_TAB, Math.min(0, from.base + dx)));
  };
  const end = () => {
    const from = touch.current;
    touch.current = null;
    if (from?.way === 'x' && drag != null) setOpen(drag < -SWIPE_TAB / 2);
    setDrag(null);
  };
  const tap = () => {
    if (swiped.current) { swiped.current = false; return; }
    if (shown) { setOpen(false); return; }
    onOpen();
  };
  const shift = onDelete ? (drag ?? (shown ? -SWIPE_TAB : 0)) : 0;
  return <div className="pb-swipe" data-open={shown || undefined} data-dragging={drag != null || undefined} onTouchStart={start} onTouchMove={move} onTouchEnd={end} onTouchCancel={end}>
    {onDelete && <button type="button" className="pb-swipe-delete" tabIndex={shown ? 0 : -1} aria-hidden={!shown} aria-label={`ลบบิล ${title} ${detail}`}
      onClick={() => { setOpen(false); onDelete(); }}><Icon name="delete" />ลบ</button>}
    <button type="button" className="rc-document-card pb-card" data-tone={tone} disabled={disabled} onClick={tap} aria-label={`เปิดบิล ${title} ${detail} ${state}`}
      style={shift ? { transform: `translateX(${shift}px)` } : undefined}>
      <span className="pb-card-top"><strong className="pb-card-name">{title}</strong>
        <span className="pb-card-money" data-empty={total == null || undefined}>{total == null ? (busy ? '…' : 'ยังไม่มียอด') : baht(total)}</span></span>
      <span className="pb-card-sub"><span>{detail}</span>
        <span className="pb-card-state">{busy && <span className="sg-spinner" aria-hidden="true" />}{state}</span></span>
    </button>
  </div>;
}
// การ์ดร้านบนหน้าแรก (เจ้าของ 15 ธ.ค. 69 "หน้านี้ขึ้นเป็นการ์ด ซัพ"): ร้านละใบ ยอดรวม จำนวนบิล ช่วงวันที่ · แตะเปิด/ปิดดูบิลข้างใน
function ShopGroup({ group, renderBill }) {
  const [open, setOpen] = useState(false);
  const tone = group.reading ? 'busy' : group.check ? 'check' : 'ok';
  const state = group.reading ? `AI อ่าน ${group.reading} ใบ` : group.check ? `ต้องตรวจ ${group.check} ใบ` : 'บันทึกแล้ว';
  const detail = `${group.bills.length} บิล · ${dayRange(group.from, group.to)}${group.missing && group.counted ? ` · ยังไม่มียอด ${group.missing}` : ''}`;
  return <div className="pb-group" data-open={open || undefined}>
    <button type="button" className="rc-document-card pb-card pb-group-card" data-tone={tone} aria-expanded={open} onClick={() => setOpen(value => !value)}
      aria-label={`${group.supplier_name} ${detail} ยอดรวม ${baht(group.total)} บาท ${state} แตะเพื่อ${open ? 'ปิด' : 'ดูบิล'}`}>
      <span className="pb-card-top"><strong className="pb-card-name">{group.supplier_name}</strong>
        <span className="pb-card-money" data-empty={group.total == null || undefined}>{group.total == null ? (group.reading ? '…' : 'ยังไม่มียอด') : baht(group.total)}</span></span>
      <span className="pb-card-sub"><span>{detail}</span>
        <span className="pb-card-state">{tone === 'busy' && <span className="sg-spinner" aria-hidden="true" />}{state}</span></span>
      <span className="pb-group-toggle" aria-hidden="true">{open ? 'ปิด' : `ดู ${group.bills.length} บิล`}</span>
    </button>
    {open && <div className="pb-group-bills">{group.bills.map(row => renderBill(row, true))}</div>}
  </div>;
}
const readingNow = row => inQueue(row) || row?.ocr_status === 'pending';
const rowTone = row => row.status === 'saved' ? 'ok' : readingNow(row) ? 'busy' : 'check';
const itemTone = item => item.state === 'saved' ? 'ok' : item.state === 'deleted' ? 'deleted' : ['check', 'failed'].includes(item.state) ? 'check' : 'busy';

function PinGate({ onDone, onBack }) {
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async event => {
    event.preventDefault();
    setBusy(true); setError('');
    try { await payablesAPI.pin(pin.trim()); onDone(); } catch (failure) { setError(message(failure)); setPin(''); } finally { setBusy(false); }
  };
  return <form className="rc-stack pb-pin" onSubmit={submit}>
    <div className="pb-bill-head"><IconButton icon="back" label="ย้อนกลับ" onClick={onBack} /><h1>วางบิลเจ้าหนี้</h1></div>
    <label>PIN บัญชี<input type="password" inputMode="numeric" autoComplete="off" autoFocus value={pin} onChange={event => { setPin(event.target.value); setError(''); }} /></label>
    {error && <Toast status="error">{error}</Toast>}
    <PrimaryAction type="submit" icon="check" busy={busy} busyLabel="กำลังเข้า" disabled={!pin.trim()}>เข้า</PrimaryAction>
  </form>;
}

function ShopSheet({ date, many, today, minDate, onDate, source, onSource, onPick, onClose }) {
  const [q, setQ] = useState('');
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    const timer = setTimeout(async () => {
      try { const next = await payablesAPI.suppliers(q.trim().slice(0, 100)); if (alive) { setResult(next); setError(''); } }
      catch (failure) { if (alive) setError(message(failure)); }
    }, q ? 250 : 0);
    return () => { alive = false; clearTimeout(timer); };
  }, [q]);
  // ไม่พิมพ์: ร้านที่วางล่าสุดก่อน แล้วตามด้วยร้านทั้งหมด
  const rows = result && (q.trim() ? result.items : [...(result.recent || []), ...(result.items || [])]);
  // ชีตสูงคงที่ (pb-shops): พิมพ์ค้นแล้วจำนวนร้านเปลี่ยน ชีตต้องไม่ยืดหด (เจ้าของ 15 ธ.ค. 69 "จังหวะพิมพ์ชื่อซัพ มันเด้งขึ้นลง")
  return <ReceivingDialog title={many ? 'ถ่ายหลายบิล' : 'เลือกร้าน'} className="pb-shops" onClose={onClose}>
    <div className="rc-stack">
      {/* หลายบิล (เจ้าของ 15 ธ.ค. 69 "ต้องเริ่มจากการเลือกวันที่ก่อน"): 1 วันที่ → 2 ร้าน → กล้องเปิด */}
      {many && <div className="pb-field"><span className="pb-step-label"><b>1</b>วันที่บนบิล</span>
        <DayStepper label="วันที่บนบิล" value={date} today={today} minDate={minDate} onChange={onDate} />
        {/* บิลแรกต้องเลือกวันที่เองเสมอ ระบบไม่ตั้งเป็นวันนี้ให้ (เจ้าของ 15 ธ.ค. 69 กันถ่ายบิลย้อนหลังแล้วลืมเปลี่ยนวัน) */}
        {!date && <div className="pb-chips" role="group" aria-label="เลือกวันที่เร็ว">
          <button type="button" className="pb-chip" onClick={() => onDate(today)}>วันนี้</button>
          <button type="button" className="pb-chip" onClick={() => onDate(addDays(today, -1))}>เมื่อวาน</button>
        </div>}</div>}
      <label>{many ? <span className="pb-step-label"><b>2</b>{date ? 'เลือกร้าน · แตะแล้วเลือกที่ลงของ' : 'เลือกร้าน · เลือกวันที่ข้อ 1 ก่อน'}</span> : 'ร้าน'}<input type="search" maxLength={100} value={q} autoFocus={!many} placeholder="ค้นหาชื่อร้านหรือรหัสซัพ" onChange={event => setQ(event.target.value)} /></label>
      {/* แตะร้าน = เปิดกล้องทันที หรือเปิดรูปในเครื่อง (รูปบิลที่มีคนส่งมาให้) ตามที่เลือกตรงนี้ */}
      {onSource && <Segmented label="รูปบิลมาจาก" value={source} onChange={onSource}
        options={[{ value: 'camera', label: 'ถ่ายรูป', icon: 'camera' }, { value: 'album', label: 'รูปในเครื่อง', icon: 'receipt' }]} />}
      {!many && date && <p className="pb-sheet-date"><Icon name="calendar" />{thaiDay(date)}{onSource && ' · แตะร้านแล้วเลือกที่ลงของ'}</p>}
      {error && <Toast status="error">{error}</Toast>}
      {rows && <div className="rc-search-results" aria-label="ร้าน">
        {rows.map(row => <button key={row.supplier_key} type="button" className="rc-option-card" disabled={many && !date} onClick={() => onPick(row)}>
          <span>{row.name}</span>{(row.code || row.inactive) && <small>{[row.code, row.inactive && 'ปิดใช้ในระบบสั่งของ'].filter(Boolean).join(' · ')}</small>}
        </button>)}
        {!rows.length && <p className="rc-muted">{q.trim() ? 'ไม่พบร้าน' : 'ยังไม่มีร้านในทะเบียน'}</p>}
      </div>}
    </div>
  </ReceivingDialog>;
}

// ถ่ายหลายบิลของร้านเดียว (เจ้าของ 15 ธ.ค. 69 "ต้องเริ่มจากการเลือกวันที่ก่อน"): วันที่ของใบต่อไป → กด "ถ่ายบิล" → ส่งทันทีด้วยวันนั้น ขึ้นเป็นการ์ด
// วันที่ค้างไว้ให้ใบถัดไป เปลี่ยนเมื่อบิลเป็นคนละวัน · ไม่มีรูปค้างรอ ไม่มีปุ่มวันที่แตะแล้วกล้องเด้ง
function BatchView({ batch, onNext, onFinish, onClose, onOpen, onDelete, busy, error }) {
  const saved = batch.items.filter(item => item.state === 'saved').length;
  const sent = batch.items.filter(item => item.state !== 'deleted').length;
  const working = batchBusy(batch.items);
  const sum = batchTotal(batch.items);
  return <section className="rc-stack" aria-labelledby="pb-batch-title">
    <div className="pb-bill-head">
      <IconButton icon="back" label="ย้อนกลับ (ยกเลิก)" onClick={onClose} />
      <h1 id="pb-batch-title">{batch.shop.name}</h1>
    </div>
    {/* ยอดรวมของชุดนี้ (เจ้าของ 15 ธ.ค. 69) — ใบที่ AI ยังอ่านไม่เสร็จยังไม่รวม บอกจำนวนไว้ */}
    <div className="pb-batch-sum" role="status" aria-live="polite">
      <span className="pb-batch-sum-label">ยอดรวม {sent} บิล</span>
      <strong className="pb-batch-sum-amount">{baht(sum.total)}<small>บาท</small></strong>
      <small>บันทึกแล้ว {saved}{sum.missing ? ` · ยังไม่มียอด ${sum.missing} ใบ (ยังไม่รวม)` : ''}{working ? ' · AI กำลังอ่าน' : ''}</small>
    </div>
    {error && <Toast status="error">{error}</Toast>}
    {/* กด "บิลถัดไป" (เดิม "ถ่ายบิล" เจ้าของเปลี่ยนชื่อ 15 ธ.ค. 69) = ถามวันที่ของใบนั้นก่อนทุกครั้ง แล้วกล้องค่อยเปิด (เจ้าของ 15 ธ.ค. 69 "เด้งขึ้นเลยให้เลือกวันก่อนเพื่อกันพลาด") */}
    <p className="pb-next-step"><Icon name="camera" />กด "บิลถัดไป" แล้วเลือกวันที่ของใบนั้น · หมดแล้วกด "เสร็จ"</p>
    {[...batch.items].reverse().map((item, index) => <BillCard key={item.key} title={batch.shop.name}
      detail={`บิลที่ ${batch.items.length - index} · ${thaiDay(item.bill?.doc_date || item.date)}${item.bill?.doc_ref ? ` · ${item.bill.doc_ref}` : ''}${item.bill?.note ? ` · หมายเหตุ: ${item.bill.note}` : ''}`}
      state={batchState(item)} tone={itemTone(item)} total={item.bill?.total}
      disabled={!item.id || ['sending', 'deleted'].includes(item.state)} onOpen={() => onOpen(item.id)}
      onDelete={item.id && !busy && !['sending', 'deleted'].includes(item.state) ? () => onDelete(item.id) : undefined} />)}
    <GlassBar label="ถ่ายหลายบิล" className="pb-actions">
      <IconButton icon="check" showLabel label="เสร็จ" disabled={busy} onClick={onFinish} />
      <PrimaryAction icon="camera" disabled={busy} onClick={onNext}>บิลถัดไป</PrimaryAction>
    </GlassBar>
  </section>;
}

// ที่ลงของ 2 ขั้น (เจ้าของ 16 ธ.ค. 2569): 1 คันคลอง/สันกำแพง → 2 ผลิต/หน้าร้าน/ส่วนกลาง · เปลี่ยนที่ = ล้างส่วน (ต้องเลือกใหม่)
// uxfix1 (H07): แตะที่ที่เลือกอยู่ซ้ำ = กลับเป็น "ไม่ระบุ" (ทางถอยเมื่อเลือกที่แล้วไม่อยากเลือกส่วน)
function DropPicker({ value, onChange, compact = false }) {
  const place = value?.place || '', section = value?.section || '';
  return <div className="pb-drop" data-compact={compact || undefined}>
    <span className="pb-step-label"><b>1</b>ที่ลงของ{place && <small className="pb-drop-hint"> · แตะซ้ำ = ไม่ระบุ</small>}</span>
    <div className="pb-drop-row" role="group" aria-label="ที่ลงของ (แตะที่ที่เลือกอยู่ซ้ำ = ไม่ระบุ)">
      {DROP_PLACES.map(item => <button key={item.value} type="button" className="pb-drop-button sg-press" aria-pressed={place === item.value}
        onClick={() => onChange(place === item.value ? { place: '', section: '' } : { place: item.value, section: '' })}>{item.label}</button>)}
    </div>
    <span className="pb-step-label"><b>2</b>{place ? `ส่วน · ${placeLabel(place)}` : 'ส่วน · เลือกที่ลงของก่อน'}</span>
    <div className="pb-drop-row" role="group" aria-label="ส่วน">
      {DROP_SECTIONS.map(item => <button key={item.value} type="button" className="pb-drop-button sg-press" disabled={!place} aria-pressed={section === item.value}
        onClick={() => onChange({ place, section: item.value })}>{item.label}</button>)}
    </div>
  </div>;
}
// ค่าที่จำไว้ในเครื่อง (ต่อร้าน + ล่าสุด) — เก็บไม่ได้ (โหมดส่วนตัว) ก็ใช้ได้ แค่ไม่จำ
const loadDropMemory = () => { try { return readDropMemory(window.localStorage.getItem(DROP_MEMORY_KEY)); } catch { return readDropMemory(null); } };
const saveDropMemory = (shopKey, drop) => { try { window.localStorage.setItem(DROP_MEMORY_KEY, JSON.stringify(rememberDrop(loadDropMemory(), shopKey, drop))); } catch { /* ไม่จำก็ได้ */ } };

// รอบวางบิลของร้าน (นักบัญชีขอ 16 ธ.ค. 2569): สลับ เดือนละ 2 รอบ ↔ เดือนละครั้ง · แตะสองครั้ง (ครั้งแรกบอกว่าจะเกิดอะไร) แล้วโหลดรอบใหม่
function CycleSwitch({ shop, cycle, onChanged, onFail }) {
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!isShopKey(shop.supplier_key)) return null; // บิลที่ยังไม่รู้ร้าน = เดือนละ 2 รอบเสมอ
  const next = otherCycle(cycle);
  const change = async () => {
    if (!armed) { setArmed(true); return; }
    setBusy(true);
    try { await payablesAPI.setCycle(shop.supplier_key, next); setArmed(false); onChanged(`${shop.supplier_name} · วางบิล${CYCLE_LABEL[next]}แล้ว`); }
    catch (failure) { onFail(failure); } finally { setBusy(false); }
  };
  return <div className="pb-cycle">
    <span>รอบวางบิลของร้านนี้: <b>{CYCLE_LABEL[cycle]}</b> <small>({CYCLE_HINT[cycle]})</small></span>
    {armed && <small className="pb-cycle-confirm" role="alert">เปลี่ยนเป็น{CYCLE_LABEL[next]} ({CYCLE_HINT[next]}) · ทุกรอบที่เปิดดูจะคิดใหม่ตามนี้</small>}
    <span className="pb-cycle-actions">
      <button type="button" className="pb-chip" disabled={busy} onClick={change}>{busy ? 'กำลังเปลี่ยน…' : armed ? `แตะอีกครั้งเพื่อเปลี่ยนเป็น${CYCLE_LABEL[next]}` : `เปลี่ยนเป็น${CYCLE_LABEL[next]}`}</button>
      {armed && !busy && <button type="button" className="pb-chip" onClick={() => setArmed(false)}>ไม่เปลี่ยน</button>}
    </span>
  </div>;
}
const shopCycle = shop => ([...shop.saved, ...shop.drafts].some(row => row.cycle === 'month') ? 'month' : 'half');
function RoundShop({ shop, round, total, monthly, onOpen, onChanged, onFail }) {
  const cycle = shopCycle(shop);
  return <details className="pb-shop" data-cycle={cycle}>
    <summary>
      <span className="pb-shop-name">{shop.supplier_name}{cycle === 'month' && !monthly && <small className="pb-cycle-tag">{monthCycleTag(round)}</small>}</span>
      <strong className="pb-shop-total">{shop.saved.length ? baht(shop.total) : '—'}</strong>
      <span className="pb-share" aria-hidden="true"><i style={{ width: `${sharePercent(shop.total, total)}%` }} /></span>
      <small>{shop.saved.length} บิล{shop.drafts.length ? ` · ร่าง ${shop.drafts.length}` : ''}{shopPayText(shop) && <b className="pb-shop-pay" data-paid={shop.unpaid_count === 0 || undefined}> · {shopPayText(shop)}</b>}</small>
    </summary>
    <ul>{[...shop.saved, ...shop.drafts].map(row => <li key={row.id}>
      <button type="button" onClick={() => onOpen(row.id)} data-state={row.status} data-paid={paidRow(row) || undefined}>
        <span>{thaiDay(row.doc_date)}<small>{paidRow(row) && <b className="pb-paid-tag">จ่ายแล้ว · </b>}{row.doc_ref || 'ไม่มีเลขที่'}{row.status === 'saved' ? '' : ` · ${billState(row)}`} · {dropLabel(row) || NO_DROP_TEXT}{row.note ? ` · หมายเหตุ: ${row.note}` : ''}</small>
          {portionText(row) && <small className="pb-portion">{portionText(row)}</small>}</span>
        <strong>{amountOf(row) == null ? '—' : baht(amountOf(row))}</strong>
      </button>
    </li>)}</ul>
    <CycleSwitch shop={shop} cycle={cycle} onChanged={onChanged} onFail={onFail} />
  </details>;
}
const PLACE_SWITCH = [{ value: 'all', label: 'ทั้งหมด' }, ...DROP_PLACES];

// หน้ารอบจ่าย (เจ้าของ 11 ธ.ค. 69 แบ่งรอบ 1–15 / 16–สิ้นเดือน ตามวันที่บนบิล · ยอดรายร้าน แตะดูบิล · พิมพ์ได้)
// 14 ธ.ค. 69 "การแสดงผลของรอบการจ่ายแยกออกมาเป็นอีกหน้าสวยๆ": ยอดใหญ่ + วันจ่าย/นับถอยหลัง · ร้านเรียงยอด แถบสัดส่วน
// 16 ธ.ค. 69: ยอด/รายการมาจาก GET /round (server คิดตามรอบวางบิลของร้าน) · ร้านเดือนละครั้งในรอบ 1–15 แยกกล่อง (ยังไม่รวม) · เลือกที่ลงของได้
function RoundSummary({ round, today, onRound, onBack, onOpen, onFail }) {
  const [state, setState] = useState(null);
  const [place, setPlace] = useState('all');
  const [tick, setTick] = useState(0);
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState('');
  // สลับรอบไม่สำเร็จ (เช่น Claude ถูกปฏิเสธ 403): ข้อความขึ้นในหน้านี้ · PIN หมดอายุ = ส่งให้หน้าหลัก (ออกไปใส่ PIN)
  const switchFailed = failure => { if (needsPin(failure)) onFail(failure); else { setNote(''); setProblem(message(failure)); } };
  useEffect(() => {
    let alive = true;
    setState(null);
    payablesAPI.round(round.key, place === 'all' ? {} : { drop_place: place })
      .then(data => { if (alive) setState({ data, shops: groupByShop(data.items), deferred: groupByShop(data.monthly?.items || []) }); })
      .catch(failure => { if (alive) onFail(failure); });
    return () => { alive = false; };
  }, [round.key, place, tick, onFail]);
  const changed = text => { setProblem(''); setNote(text); setTick(value => value + 1); };
  const totals = state?.data?.totals;
  const shops = state?.shops || [];
  const deferred = state?.deferred || [];
  const savedCount = totals?.bill_count ?? 0;
  const draftCount = totals?.draft_count ?? 0;
  const paidShops = shops.filter(shop => shop.saved.length).length;
  const due = payDue(round.pay, today);
  const isNow = round.from <= today && today <= round.to;
  const placeName = place === 'all' ? '' : placeLabel(place);
  const split = place === 'all' ? placeSplitLine(totals?.by_place) : '';
  const monthly = state?.data?.monthly;
  const tag = shop => (shopCycle(shop) === 'month' ? ` (${monthCycleTag(round)})` : '');
  // ภายใต้ที่ลงของที่เลือก: บิลแบ่งหลายที่นับเฉพาะส่วนของที่นี้ (server ส่ง drop_amount) — บอกให้รู้ว่ายอดเป็นส่วน
  const portions = place !== 'all' && hasPortions([...(state?.data?.items || []), ...(monthly?.items || [])]);
  // uxfix1 (H01): ตัวเลขใหญ่ = ยังต้องจ่าย (server summarize: unpaid_total) · จ่ายแล้วบางใบ/ครบ = บรรทัดรอง
  const pay = roundPay(totals);
  const monthPay = roundPay(monthly);
  return <section className="rc-stack pb-round" aria-labelledby="pb-summary-title">
    <div className="pb-noprint rc-stack">
      <div className="pb-bill-head">
        <IconButton icon="back" label="ย้อนกลับ" onClick={onBack} />
        <h1 id="pb-summary-title">รอบจ่าย</h1>
      </div>
      <div className="pb-round-nav" role="group" aria-label="เลือกรอบ">
        <IconButton icon="back" label="รอบก่อน" onClick={() => onRound(shiftRound(round, -1))} />
        <span><strong>{round.label.replace(/^รอบ /, '')}</strong>{isNow && <small>รอบนี้</small>}</span>
        <IconButton icon="back" className="pb-next" label="รอบถัดไป" onClick={() => onRound(shiftRound(round, 1))} />
      </div>
      <Segmented label="ที่ลงของ" value={place} onChange={setPlace} options={PLACE_SWITCH} />
      <div className="pb-round-hero" aria-live="polite">
        <span className="pb-round-due"><Icon name="calendar" />จ่าย {thaiDay(round.pay)}{due && <b>{due}</b>}</span>
        <strong className="pb-round-amount">{state ? baht(pay.owed) : '…'}<small>บาท · ยังต้องจ่าย{placeName ? ` · ${placeName}` : ''}</small></strong>
        {state && pay.note && <span className="pb-round-paid" data-state={pay.state}>{pay.state === 'all' && <Icon name="check" />}{pay.note}</span>}
        <span className="pb-round-stats"><span><b>{paidShops}</b> ร้าน</span><span><b>{savedCount}</b> บิล</span></span>
        {draftCount > 0 && <span className="pb-round-drafts"><Icon name="warning" />ร่าง {draftCount} ใบ ยังไม่นับ</span>}
        {/* uxfix1b: ตัวเลขใหญ่คือยังต้องจ่าย แต่บรรทัดนี้เป็นยอดบันทึกแล้วแยกตามที่ลงของ — บอกให้ชัด */}
        {split && <span className="pb-round-split">บันทึกแล้ว: {split}</span>}
        {portions && <span className="pb-round-split">{PORTION_NOTE}</span>}
      </div>
      {note && <Toast onDismiss={() => setNote('')}>{note}</Toast>}
      {problem && <Toast status="error" onDismiss={() => setProblem('')}>{problem}</Toast>}
      {state && !shops.length && <EmptyState title={placeName ? `ยังไม่มีบิลของ${placeName}ในรอบนี้` : 'ยังไม่มีบิลในรอบนี้'} icon="receipt" />}
      {shops.map(shop => <RoundShop key={shop.supplier_key} shop={shop} round={round} total={totals?.total} onOpen={onOpen} onChanged={changed} onFail={switchFailed} />)}
      {/* รอบ 1–15: ร้านเดือนละครั้งไม่นับในยอดรอบนี้ แต่ต้องเห็นว่ามีอยู่ (ไม่ให้เงินหายเงียบ) */}
      {deferred.length > 0 && <section className="pb-deferred" aria-labelledby="pb-deferred-title">
        <h2 id="pb-deferred-title">ร้านวางบิลเดือนละครั้ง · ยอดสะสมเดือนนี้</h2>
        <p>{deferredNote(round)} · รวม {baht(monthly.total)} บาท {monthly.bill_count} บิล{monthly.draft_count ? ` · ร่าง ${monthly.draft_count}` : ''}
          {monthPay.state === 'some' && ` · จ่ายแล้ว ${baht(monthPay.paid)} (${monthPay.paidCount} บิล) · ยังต้องจ่าย ${baht(monthPay.owed)}`}{monthPay.state === 'all' && ' · จ่ายครบแล้ว'}</p>
        {deferred.map(shop => <RoundShop key={shop.supplier_key} shop={shop} round={round} total={monthly.total} monthly onOpen={onOpen} onChanged={changed} onFail={switchFailed} />)}
      </section>}
      <GlassBar label="รอบจ่าย" className="pb-actions">
        <PrimaryAction icon="receipt" disabled={!state} onClick={() => window.print()}>พิมพ์</PrimaryAction>
      </GlassBar>
    </div>
    {/* print-document = กติกาพิมพ์กลางของแอป (index.css): ตอนพิมพ์เห็นเฉพาะส่วนนี้ */}
    {state && <div className="pb-print print-document" aria-hidden="true">
      <h2>สรุปวางบิลเจ้าหนี้ · {round.label} · {placeName || 'ทุกที่ลงของ'}</h2>
      <p>กำหนดจ่าย {thaiDay(round.pay)} · ยอดรวม {baht(totals.total)} บาท · จ่ายแล้ว {baht(pay.paid)} บาท ({pay.paidCount} บิล) · <b>ยังต้องจ่าย {baht(pay.owed)} บาท</b> · {savedCount} บิล{draftCount ? ` · ร่างยังไม่บันทึก ${draftCount} ใบ (ไม่รวมในยอด)` : ''}{portions ? ` · ${PORTION_NOTE}` : ''}</p>
      <table><thead><tr><th>ร้าน</th><th>บิล</th><th className="pb-num">ยอด (บาท)</th><th className="pb-num">จ่ายแล้ว</th><th className="pb-num">ยังต้องจ่าย</th></tr></thead>
        <tbody>{shops.filter(shop => shop.saved.length).map(shop => <tr key={shop.supplier_key}><td>{shop.supplier_name}{tag(shop)}</td><td>{shop.saved.length}</td><td className="pb-num">{baht(shop.total)}</td>
          <td className="pb-num">{baht(shop.paid_total)}</td><td className="pb-num">{baht(shop.unpaid_total)}</td></tr>)}</tbody>
        <tfoot><tr><td>รวม</td><td>{savedCount}</td><td className="pb-num">{baht(totals.total)}</td><td className="pb-num">{baht(pay.paid)}</td><td className="pb-num">{baht(pay.owed)}</td></tr></tfoot></table>
      {place === 'all' && <section>
        <h3>แยกตามที่ลงของ (ยอดบันทึกแล้ว บาท)</h3>
        <table><thead><tr><th>ที่ลงของ</th>{DROP_SECTIONS.map(item => <th key={item.value}>{item.label}</th>)}<th>ยังไม่ระบุส่วน</th><th>รวม</th></tr></thead>
          <tbody>{placeTable(totals.by_place).map(row => <tr key={row.key}><td>{row.label}</td>
            {row.cells.map((value, index) => <td key={index}>{value === null ? '' : baht(value)}</td>)}<td>{baht(row.total)}</td></tr>)}</tbody></table>
      </section>}
      {shops.filter(shop => shop.saved.length).map(shop => <section key={shop.supplier_key}>
        <h3>{shop.supplier_name}{tag(shop)} · {baht(shop.total)}{shopPayText(shop) ? ` · ${shopPayText(shop)}` : ''}</h3>
        <table><thead><tr><th>วันที่บิล</th><th>เลขที่</th><th>ที่ลงของ</th><th>จ่าย</th><th>ยอด (บาท)</th></tr></thead>
          <tbody>{shop.saved.map(row => <tr key={row.id}><td>{thaiDay(row.doc_date)}</td><td>{row.doc_ref || '—'}</td><td>{dropDetail(row) || 'ยังไม่ระบุ'}</td>
            <td>{paidRow(row) ? 'จ่ายแล้ว' : 'ยังไม่จ่าย'}</td>
            <td>{baht(amountOf(row))}{portionText(row) ? ` (จากบิล ${baht(row.total)})` : ''}</td></tr>)}</tbody></table>
      </section>)}
      {deferred.length > 0 && <section>
        <h3>ร้านวางบิลเดือนละครั้ง (ไม่รวมในยอดรอบนี้) · {deferredNote(round)}</h3>
        <table><thead><tr><th>ร้าน</th><th>บิล</th><th className="pb-num">ยอดสะสม (บาท)</th><th className="pb-num">จ่ายแล้ว</th><th className="pb-num">ยังต้องจ่าย</th></tr></thead>
          <tbody>{deferred.map(shop => <tr key={shop.supplier_key}><td>{shop.supplier_name}</td><td>{shop.saved.length}{shop.drafts.length ? ` (+ร่าง ${shop.drafts.length})` : ''}</td><td className="pb-num">{baht(shop.total)}</td>
            <td className="pb-num">{baht(shop.paid_total)}</td><td className="pb-num">{baht(shop.unpaid_total)}</td></tr>)}</tbody>
          <tfoot><tr><td>รวม</td><td>{monthly.bill_count}</td><td className="pb-num">{baht(monthly.total)}</td><td className="pb-num">{baht(monthPay.paid)}</td><td className="pb-num">{baht(monthPay.owed)}</td></tr></tfoot></table>
      </section>}
    </div>}
  </section>;
}

// หน้าตั้งค่าร้าน (เจ้าของ 16 ธ.ค. 2569 "หน้าตั้งค่าซัพพลายเออยู่ไหน"): รายชื่อร้าน + รอบวางบิล สลับได้แบบแตะสองครั้ง (ปุ่มเดียวกับในหน้ารอบจ่าย)
// ร้านจาก GET /suppliers (ร้านที่วางล่าสุด + ทะเบียน 200 ร้านแรก · พิมพ์ = ค้นทั้งทะเบียน) · รอบจาก GET /suppliers/cycles (มีชื่อร้านมาด้วย)
function ShopSettings({ onBack, onFail }) {
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState('all');
  const [catalog, setCatalog] = useState(null);
  const [cycles, setCycles] = useState(null);
  const [tick, setTick] = useState(0);
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState('');
  const failed = useCallback(failure => { if (needsPin(failure)) onFail(failure); else setProblem(message(failure)); }, [onFail]);
  useEffect(() => {
    let alive = true;
    payablesAPI.cycles().then(result => { if (alive) setCycles(result?.items || []); }).catch(failure => { if (alive) failed(failure); });
    return () => { alive = false; };
  }, [tick, failed]);
  useEffect(() => {
    let alive = true;
    const timer = setTimeout(() => {
      payablesAPI.suppliers(q.trim().slice(0, 100)).then(result => { if (alive) setCatalog(result); }).catch(failure => { if (alive) failed(failure); });
    }, q ? 250 : 0);
    return () => { alive = false; clearTimeout(timer); };
  }, [q, failed]);
  const changed = text => { setProblem(''); setNote(text); setTick(value => value + 1); };
  const ready = catalog && cycles;
  const rows = ready ? settingsRows({ catalog, cycles, q, filter }) : [];
  const monthly = monthlyCount(cycles);
  return <section className="rc-stack pb-settings" aria-labelledby="pb-settings-title">
    <div className="pb-bill-head"><IconButton icon="back" label="ย้อนกลับ" onClick={onBack} /><h1 id="pb-settings-title">ตั้งค่าร้าน</h1></div>
    <p className="rc-muted">รอบวางบิลของแต่ละร้าน · {CYCLE_LABEL.half} ({CYCLE_HINT.half}) หรือ {CYCLE_LABEL.month} ({CYCLE_HINT.month})</p>
    <Segmented label="แสดง" value={filter} onChange={setFilter}
      options={SETTINGS_FILTERS.map(item => ({ ...item, label: item.value === 'month' ? `${item.label} (${cycles ? monthly : '…'})` : item.label }))} />
    <label className="pb-field">ค้นหาร้าน<input type="search" maxLength={100} value={q} placeholder="ชื่อร้านหรือรหัสซัพ" onChange={event => setQ(event.target.value)} /></label>
    {note && <Toast onDismiss={() => setNote('')}>{note}</Toast>}
    {problem && <Toast status="error" onDismiss={() => setProblem('')}>{problem}</Toast>}
    {!ready && !problem && <p className="pb-reading" role="status" aria-busy="true"><span className="sg-spinner" aria-hidden="true" />กำลังโหลดร้าน</p>}
    {ready && !rows.length && <EmptyState title={filter === 'month' ? (q.trim() ? 'ไม่พบร้านเดือนละครั้งที่ตรงกับคำค้น' : 'ยังไม่มีร้านวางบิลเดือนละครั้ง') : 'ไม่พบร้าน'} icon="supplier" />}
    {rows.length > 0 && <ul className="pb-settings-list" aria-label="ร้าน">{rows.map(row => <li key={row.supplier_key} className="pb-settings-row" data-cycle={row.cycle}>
      <div className="pb-settings-name"><strong>{row.name}</strong>
        <small>{[row.code, row.inactive && 'ปิดใช้ในระบบสั่งของ'].filter(Boolean).join(' · ')}</small>
        {row.cycle === 'month' && <small className="pb-cycle-tag">{CYCLE_LABEL.month}</small>}</div>
      {row.set && <small className="pb-settings-by">{setByText(row)}</small>}
      <CycleSwitch shop={{ supplier_key: row.supplier_key, supplier_name: row.name }} cycle={row.cycle} onChanged={changed} onFail={failed} />
    </li>)}</ul>}
  </section>;
}

export function Payables() {
  const today = bangkokToday();
  const [authed, setAuthed] = useState(() => !!payablesSession.get());
  const [theme, changeTheme, themeValue] = usePayablesTheme();
  const [settings, setSettings] = useState(false); // หน้าตั้งค่าร้านเปิดอยู่
  const [date, setDate] = useState(today);
  const [bills, setBills] = useState(null);
  const [showShops, setShowShops] = useState(false);
  const [picking, setPicking] = useState(false);
  const [bill, setBill] = useState(null);
  const [form, setForm] = useState(formOf(null));
  const [reading, setReading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  // ถ่ายหลายบิลของร้านเดียว (เจ้าของ 11 ธ.ค. 69): { shop, date (วันที่ของใบต่อไป), items: [] }
  const [batch, setBatch] = useState(null);
  const [round, setRound] = useState(null); // หน้ารอบจ่ายที่เปิดอยู่ (null = ไม่ได้เปิด)
  const [zoom, setZoom] = useState(null); // รูปบิลที่เปิดดูเต็มจอ { url, page }
  const [batchDate, setBatchDate] = useState(''); // หลายบิล: วันที่ของบิลแรก — ว่างไว้ให้คนเลือกเอง ไม่ตั้งเป็นวันนี้
  const [askDay, setAskDay] = useState(false); // หลายบิล: หน้าต่างถามวันที่ก่อนถ่ายใบต่อไป
  // ที่ลงของก่อนถ่าย (16 ธ.ค. 69): { shop, many, drop } — เลือกไว้ให้แล้วตามที่ร้านนี้ใช้ล่าสุดในเครื่องนี้ ปกติแตะยืนยันครั้งเดียว
  const [dropAsk, setDropAsk] = useState(null);
  // รูปบิลมาจากกล้อง หรือรูปในเครื่อง (15 ธ.ค. 69) — เลือกในชีตเลือกร้าน ใช้ต่อกับใบถัดไป/เพิ่มหน้าจนกว่าจะเปลี่ยน
  const [source, setSource] = useState('camera');
  const sourceRef = useRef('camera');
  const pickSource = value => { sourceRef.current = value; setSource(value); };
  const navigate = useNavigate();
  const [freshId, setFreshId] = useState(null); // บิลที่เพิ่งถ่ายในหน้านี้ (ย้อนกลับ = เก็บไว้รอ AI หรือยกเลิก ตาม backPlan)
  const [tick, setTick] = useState(0);
  const commits = useRef(Promise.resolve());
  const reads = useRef(Promise.resolve());

  const fail = useCallback(failure => {
    if (needsPin(failure)) { payablesSession.clear(); setAuthed(false); return; }
    setError(message(failure));
  }, []);
  // หน้าแรก = บิลที่เพิ่งถ่าย (ล่าสุด) ไม่ใช่ตามวันที่บนบิล — ถ่ายบิลย้อนหลังแล้วต้องเห็นการ์ดทันที; ยอดรอบอยู่หน้ารอบจ่าย
  const load = useCallback(async () => {
    try { setBills((await payablesAPI.bills({ recent: 1 })).items); } catch (failure) { fail(failure); }
  }, [fail]);
  useEffect(() => { if (authed && !bill && !batch && !round) load(); }, [authed, bill, batch, round, load, tick]);
  // การ์ดที่ AI ยังอ่านอยู่: โหลดใหม่ทุก 5 วิ จนยอดขึ้น
  const homeReading = Boolean(bills?.some(readingNow));
  useEffect(() => {
    if (!authed || bill || batch || round || !homeReading) return undefined;
    const timer = setTimeout(() => setTick(value => value + 1), 5000);
    return () => clearTimeout(timer);
  }, [authed, bill, batch, round, homeReading, bills]);

  // เปิดกล้องต้องเรียกในจังหวะที่แตะ (เบราว์เซอร์มือถือบล็อกถ้าเรียกทีหลัง). input ต้องอยู่ในหน้า และอยู่ในชีตที่เปิดอยู่
  // (นอกชีต modal = inert) แบบเดียวกับหน้ารับสินค้า; ปิดกล้องโดยไม่ถ่าย = ไม่มีรูป; ระหว่างรอรูปไม่ล็อกหน้าจอ
  const capture = (from = sourceRef.current) => new Promise(resolve => {
    const input = document.createElement('input');
    input.type = 'file'; input.accept = 'image/*'; input.tabIndex = -1;
    if (from !== 'album') input.setAttribute('capture', 'environment');
    input.className = 'pb-file';
    waitingInputs.add(input);
    const finish = file => { waitingInputs.delete(input); input.remove(); resolve(file); };
    input.addEventListener('change', () => finish(input.files?.[0] || null), { once: true });
    input.addEventListener('cancel', () => finish(null), { once: true });
    ([...document.querySelectorAll('dialog[open]')].at(-1) || document.body).appendChild(input);
    input.click();
  });

  const run = async fn => {
    setBusy(true); setError('');
    try { await fn(); } catch (failure) { fail(failure); } finally { setBusy(false); }
  };
  // บิลจากชุดถ่ายหลายบิล: อ่านใหม่/เพิ่มหน้า ยังใช้วันที่ที่คนระบุ
  const readOptions = batch ? { keep_date: true } : {};
  const showBill = next => { setBill(next); setForm(formOf(next)); setConfirmDelete(false); setZoom(null); };
  // AI บน iMac อ่านจากคิว: ถามผลซ้ำทุก 5 วิ จนอ่านเสร็จ (ไม่เกิน 30 นาที หรือจนออกจากหน้า)
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  const waitForRead = async current => {
    const until = Date.now() + 30 * 60 * 1000;
    let latest = current;
    while (alive.current && inQueue(latest) && Date.now() < until) {
      await sleep(5000);
      latest = await payablesAPI.get(latest.id);
    }
    return latest;
  };
  // บิลที่เปิดอยู่ยังรอ AI: พออ่านเสร็จเติมช่องให้ (ถ้ายังไม่ได้พิมพ์เอง)
  useEffect(() => {
    if (!bill || !inQueue(bill)) return undefined;
    let stop = false;
    const timer = setInterval(async () => {
      try {
        const latest = await payablesAPI.get(bill.id);
        if (stop || inQueue(latest)) return;
        setBill(latest);
        setForm(current => (JSON.stringify(current) === JSON.stringify(formOf(bill)) ? formOf(latest) : current));
      } catch { /* ลองรอบถัดไป */ }
    }, 5000);
    return () => { stop = true; clearInterval(timer); };
  }, [bill]);
  const sendAndRead = async (target, pageNo, file) => {
    setReading(true);
    try {
      const image = await compressImage(file);
      await payablesAPI.uploadPage(target.id, pageNo, image.dataUrl);
      try { showBill(await payablesAPI.read(target.id, readOptions)); }
      catch (failure) { showBill(await payablesAPI.get(target.id)); throw failure; }
    } finally { setReading(false); }
  };
  // บิลใหม่ของร้าน: ถ่ายก่อนแล้วค่อยสร้าง ปิดกล้องกลางทาง = ไม่มีอะไรค้าง; วันที่เริ่มจากวันที่เลือกบนหน้าแรก
  const startBill = (supplierKey, file, drop = null) => run(async () => {
    setPicking(true);
    try {
      const created = await payablesAPI.create(supplierKey, date, choiceBody(drop));
      setFreshId(created.id);
      showBill(created);
      await sendAndRead(created, 1, file);
    } finally { setPicking(false); }
  });
  // แตะร้าน → ถามที่ลงของ 2 ขั้น (เลือกไว้ให้แล้ว) → ปุ่มยืนยันในหน้าต่าง = ช่องรับรูปจริงของเครื่อง (นิ้วแตะเอง กล้องเปิดแน่นอน)
  const pickShop = shop => {
    setShowShops(false); setDone('');
    setDropAsk({ shop: { supplier_key: shop.supplier_key, name: shop.name }, many: false, drop: rememberedDrop(loadDropMemory(), shop.supplier_key) });
  };
  // ได้รูปแล้ว: เลือกครบ = จำไว้ให้ร้านนี้/ครั้งหน้า · "ไม่ระบุตอนนี้" = ส่งแบบยังไม่ระบุ (แก้ทีหลังในฟอร์มได้)
  const dropPhoto = (event, useDrop) => {
    const file = event.target.files?.[0] || null;
    event.target.value = '';
    const ask = dropAsk;
    if (!file || !ask) return;
    // "หลายที่" (16 ธ.ค. 69 แบ่งยอดในบิลเดียว): สร้างบิลแบบแบ่ง ยอดยังว่าง ใส่ในฟอร์มตรวจ · ไม่จำเป็นค่าเริ่มต้นของร้าน/เครื่อง
    const multi = useDrop && ask.multi && multiReady(ask.picked);
    const drop = multi ? { split: pickedPairs(ask.picked) } : useDrop && !ask.multi && validDrop(ask.drop) ? ask.drop : null;
    if (drop && !multi) saveDropMemory(ask.shop.supplier_key, drop);
    setDropAsk(null);
    if (!ask.many) { startBill(ask.shop.supplier_key, file, drop); return; }
    setBatch({ shop: ask.shop, date: batchDate, drop, items: [] });
    send(ask.shop, file, batchDate, drop);
  };
  // บันทึกแล้วกลับหน้าแรก (หรือกลับชุดหลายบิล) — ปุ่มเดียว (15 ธ.ค. 69: เดิมมี "บันทึก" กับ "บันทึก · ใบถัดไป" คู่กัน ทำให้งง)
  // ใบถัดไป: กด "สแกนบิล" ที่หน้าแรก หรือใช้ "หลายบิล" ถ้าร้านเดียวหลายใบ
  const save = () => run(async () => {
    const saved = await payablesAPI.update(bill.id, formBody(form, 'saved'));
    setFreshId(null);
    if (dropOfRow(saved) && isShopKey(saved.supplier_key)) saveDropMemory(saved.supplier_key, dropOfRow(saved));
    setDone(`บันทึกแล้ว · ${saved.supplier_name} ${baht(saved.total)} · ${thaiDay(saved.doc_date)}`);
    patchById(saved.id, { state: 'saved', bill: saved });
    // แก้วันที่แล้วกลับหน้าแรก (เจ้าของ 15 ธ.ค. 69 "หน้าแรกยังขึ้นวันที่เก่า"): การ์ดใบนี้เปลี่ยนทันทีไม่ต้องรอโหลด และวันที่บนหน้าแรกตามบิลที่เพิ่งบันทึก
    setBills(current => current && current.map(row => row.id === saved.id ? { ...row, ...saved } : row));
    if (pickable(saved.doc_date, today)) setDate(saved.doc_date);
    setBill(null);
  });
  const withPhoto = (from, fn) => { const target = bill; capture(from).then(file => { if (file) run(() => fn(target, file)); }); };
  const addPage = from => withPhoto(from, (target, file) => sendAndRead(target, (target.pages?.length || 0) + 1, file));
  const retake = from => withPhoto(from, (target, file) => sendAndRead(target, 1, file));
  const readAgain = () => run(async () => { setReading(true); try { showBill(await payablesAPI.read(bill.id, readOptions)); } finally { setReading(false); } });
  const remove = () => {
    if (!confirmDelete) { setConfirmDelete(true); return; }
    run(async () => { await payablesAPI.remove(bill.id); patchById(bill.id, { state: 'deleted' }); setDone('ลบบิลแล้ว'); setBill(null); });
  };
  // ย้อนกลับ = ยกเลิก (เจ้าของ 11 ธ.ค. 69): ไม่เก็บที่แก้; บิลที่เพิ่งถ่ายแล้วยังไม่บันทึกถูกลบทิ้ง
  // บิลเดิมที่เปิดจากรายการ (หรือจากชุดหลายบิล) แค่ปิด ไม่ลบ
  // uxfix1 (H05): บิลที่เพิ่งถ่ายแต่ยังรอ AI อ่าน = เก็บไว้ (ขึ้นการ์ดใน "ล่าสุด" ยอดขึ้นเองเมื่ออ่านเสร็จ) — เดิมลบทิ้งเงียบๆ
  // · ลบจริงเฉพาะใบที่ AI อ่านแล้วแต่ยังไม่บันทึก และบอก "ยกเลิกบิลแล้ว" หลังลบสำเร็จเท่านั้น (ไม่สำเร็จ = บอกว่าบิลยังอยู่)
  const cancelBill = () => {
    const target = bill;
    const plan = backPlan(target, freshId);
    setFreshId(null);
    setBill(null); setError(''); setConfirmDelete(false); setZoom(null);
    if (plan === 'keep') setDone(BACK_KEPT);
    if (plan === 'delete') {
      setDone('');
      payablesAPI.remove(target.id).then(() => setDone(BACK_DELETED), failure => { if (needsPin(failure)) fail(failure); else setError(backFailed(message(failure))); })
        .finally(() => setTick(value => value + 1));
    }
  };
  const backPlanNow = backPlan(bill, freshId);
  // ลบจากการ์ด (ปัดซ้ายแล้วแตะ "ลบ"): ในชุดหลายบิลการ์ดขีดฆ่าเป็น "ลบแล้ว" · หน้าแรกโหลดรายการใหม่
  const removeCard = id => run(async () => { await payablesAPI.remove(id); patchById(id, { state: 'deleted' }); setDone('ลบบิลแล้ว'); if (!batch) await load(); });
  const openBill = id => run(async () => { setDone(''); showBill(await payablesAPI.get(id)); });
  // บิลจาก LINE OA: เลือก/เปลี่ยนร้านในฟอร์ม (ไม่เปิดกล้อง) บันทึกพร้อมกดบันทึก
  const setShop = shop => { setForm(current => ({ ...current, supplier_key: shop.supplier_key, supplier_name: shop.name })); setShowShops(false); };

  // ---- ถ่ายหลายบิล: เลือกร้าน → ถ่าย → แตะวันที่ของใบนั้น (แตะแล้วกล้องเปิดใบต่อไป) → ส่ง+AI อ่านเบื้องหลังทีละใบ
  // วันที่ = ที่คนระบุ (บิลเขียนวันอื่น = เตือน); อ่านยอดได้และไม่มีเตือน = บันทึกเอง; ใบอื่นค้าง "ต้องตรวจ"
  const patchItem = (key, patch) => setBatch(current => current && { ...current, items: current.items.map(item => item.key === key ? { ...item, ...patch } : item) });
  const patchById = (id, patch) => setBatch(current => current && { ...current, items: current.items.map(item => item.id === id ? { ...item, ...patch } : item) });
  // ขออ่าน (AI บน iMac = เข้าคิว ตอบทันที) ทีละใบ แล้วรอผลแต่ละใบแยกกัน
  const readLater = (key, id) => {
    reads.current = reads.current.then(async () => {
      for (let attempt = 0; ; attempt += 1) {
        try {
          const queued = await payablesAPI.read(id, { keep_date: true, auto_save: true });
          patchItem(key, { state: inQueue(queued) ? 'queued' : 'reading', bill: queued });
          void waitForRead(queued).then(read => patchItem(key, { state: read.status === 'saved' ? 'saved' : inQueue(read) ? 'queued' : 'check', bill: read }))
            .catch(failure => patchItem(key, { state: 'check', error: message(failure) })).finally(() => setTick(value => value + 1));
          return;
        } catch (failure) {
          if (rateLimited(failure) && attempt < 3) { patchItem(key, { state: 'waiting' }); await sleep(20000); continue; }
          patchItem(key, { state: 'check', error: message(failure) });
          return;
        }
      }
    });
  };
  const send = (shop, file, docDate, drop = null) => {
    const key = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    setBatch(current => current && { ...current, items: [...current.items, { key, date: docDate, state: 'sending' }] });
    commits.current = commits.current.then(async () => {
      let created = null;
      try {
        const image = await compressImage(file);
        created = await payablesAPI.create(shop.supplier_key, docDate, choiceBody(drop));
        await payablesAPI.uploadPage(created.id, 1, image.dataUrl);
        patchItem(key, { id: created.id, state: 'queued' });
        setTick(value => value + 1); // กด "เสร็จ" ก่อนส่งครบ: หน้าแรกโหลดใหม่ให้การ์ดใบนี้ขึ้น
        readLater(key, created.id);
      } catch (failure) {
        if (created) await payablesAPI.remove(created.id).catch(() => {});
        patchItem(key, { state: 'failed', error: message(failure) });
        if (needsPin(failure)) fail(failure);
      }
    });
  };
  // เลือกวันที่ในชีตแล้วแตะร้าน = กล้องเปิดทันที; ถ่ายแล้วส่งเลยด้วยวันที่ที่เลือกไว้
  // หลายบิล: ถามที่ลงของครั้งเดียวทั้งชุด แล้วกล้องเปิดใบแรก
  const startBatch = shop => {
    if (!pickable(batchDate, today)) return;
    setShowShops(false); setDone(''); setError('');
    setDropAsk({ shop: { supplier_key: shop.supplier_key, name: shop.name }, many: true, drop: rememberedDrop(loadDropMemory(), shop.supplier_key) });
  };
  // "ถ่ายบิล" → หน้าต่างถามวันที่ (ค้างวันของใบก่อน) → ปุ่มถ่ายในหน้าต่าง = ช่องรับรูปจริงของเครื่อง (นิ้วแตะช่องนั้นเอง ไม่ได้สั่งเปิดด้วยโค้ด)
  // 15 ธ.ค. 69 iPhone: สั่งเปิดกล้องด้วยโค้ด (input.click()) ซ้ำหลายใบ พอใบที่ 5–6 "กดแล้วกล้องไม่เปิด" — แตะช่องตรงๆ เบราว์เซอร์เปิดให้เสมอ
  // ได้รูปแล้วปิดหน้าต่างและส่งด้วยวันที่ที่เพิ่งยืนยัน; ปิดกล้องโดยไม่ถ่าย = หน้าต่างยังอยู่ กดถ่ายอีกครั้งได้
  const nextPhoto = event => {
    const file = event.target.files?.[0] || null;
    event.target.value = '';
    if (!file || !batch) return;
    setAskDay(false);
    send(batch.shop, file, batch.date, batch.drop);
  };
  // "เสร็จ" / ย้อนกลับ = กลับหน้าแรก: บิลทุกใบส่งไปแล้ว ขึ้นเป็นการ์ดใน "ล่าสุด" และยอดขึ้นเองเมื่อ AI อ่านเสร็จ (ลบได้จากรายการ)
  const finishBatch = () => {
    const sent = (batch?.items || []).filter(item => !['deleted', 'failed'].includes(item.state)).length;
    if (sent && pickable(batch.date, today)) setDate(batch.date); // หน้าแรกขึ้นวันที่ล่าสุดที่ใช้ในชุดนี้ ไม่ค้างวันเก่า
    setAskDay(false); setBatch(null); setDone(sent ? `ส่งแล้ว ${sent} บิล` : '');
  };
  const closeBatch = finishBatch;
  // ปุ่ม Back ของมือถือ/เบราว์เซอร์ = ปุ่มย้อนกลับบนจอ (กลไกเดียวกับหน้ารับสินค้า); หน้าแรกปล่อยให้ออกตามปกติ
  const backAction = useRef(null);
  backAction.current = zoom ? () => setZoom(null) : dropAsk ? () => setDropAsk(null) : askDay ? () => setAskDay(false) : showShops ? () => setShowShops(false) : bill ? cancelBill : batch ? closeBatch : round ? () => setRound(null) : settings ? () => setSettings(false) : null;
  const webBack = useRef(null);
  useEffect(() => {
    webBack.current = createWebBack(window, () => { if (!busy && !reading) backAction.current?.(); });
    return () => { webBack.current.dispose(); webBack.current = null; };
  }, []);
  useEffect(() => { webBack.current?.want(Boolean(zoom || dropAsk || askDay || showShops || bill || batch || round || settings)); }, [zoom, dropAsk, askDay, showShops, bill, batch, round, settings]);
  const goLogin = () => navigate('/login');
  // คีย์บอร์ดมือถือ (กติกาเจ้าของ 24 ต.ค. 69): ยกแถบล่างขึ้นเหนือคีย์บอร์ด และเลื่อนช่องที่กำลังพิมพ์ให้อยู่เหนือแถบ
  const rootRef = useRef(null);
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return undefined;
    const viewport = window.visualViewport;
    const fit = () => {
      root.style.setProperty('--pb-keyboard', `${viewport ? Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop) : 0}px`);
      const field = document.activeElement;
      if (!field?.matches?.('input:not([type=date]):not([type=file])') || !root.contains(field) || field.closest('dialog')) return;
      const bar = root.querySelector('.sg-bar:not(.sg-bar-inline)');
      const visibleTop = (viewport?.offsetTop || 0) + 8;
      const visibleBottom = Math.min(bar ? bar.getBoundingClientRect().top - 12 : Infinity, (viewport?.offsetTop || 0) + (viewport?.height || window.innerHeight) - 12);
      const box = field.getBoundingClientRect();
      if (box.bottom > visibleBottom) window.scrollBy({ top: box.bottom - visibleBottom, behavior: 'instant' });
      else if (box.top < visibleTop) window.scrollBy({ top: box.top - visibleTop, behavior: 'instant' });
    };
    let timer;
    const onFocus = () => { clearTimeout(timer); timer = setTimeout(fit, 250); };
    root.addEventListener('focusin', onFocus);
    viewport?.addEventListener('resize', fit);
    window.addEventListener('resize', fit);
    return () => { clearTimeout(timer); root.removeEventListener('focusin', onFocus); viewport?.removeEventListener('resize', fit); window.removeEventListener('resize', fit); };
  }, [authed]);

  if (!authed) return <div ref={rootRef} className="solao rc-app pb-app" data-chrome="standalone" data-theme={themeValue} lang="th">
    <header className="rc-topbar"><div className="rc-identity"><span className="rc-brand">SOLAO</span></div><ThemeButton theme={theme} onChange={changeTheme} /></header>
    <main className="rc-main"><PinGate onDone={() => { setAuthed(true); setError(''); }} onBack={goLogin} /></main>
  </div>;

  // ปุ่ม "ตามบิล": วันที่ AI อ่านได้ หรือวันที่บนบิลที่ต่างจากที่ระบุ (ถ่ายหลายบิล) ให้แก้ได้แตะเดียว
  const differs = (bill?.warnings || []).find(warning => warning.code === 'DATE_DIFFERS' && warning.bill_date);
  const readDate = differs ? differs.bill_date
    : bill?.ocr_status === 'done' && !(bill.warnings || []).some(warning => DATE_WARNINGS.includes(warning.code)) ? bill.doc_date : null;
  const minDate = addDays(today, -MAX_BACK_DAYS);
  // การ์ดบิลบนหน้าแรก: เดี่ยว = ชื่อร้าน · ในการ์ดร้าน = วันที่บิลเป็นหัว (ชื่อร้านอยู่บนการ์ดร้านแล้ว)
  const homeCard = (row, inShop) => <BillCard key={row.id} title={inShop ? thaiDay(row.doc_date) : row.supplier_name}
    detail={[inShop ? (row.doc_ref || 'ไม่มีเลขที่') : `${thaiDay(row.doc_date)}${row.doc_ref ? ` · ${row.doc_ref}` : ''}`, row.source === 'line' ? 'LINE' : '', splitTag(row), row.note ? `หมายเหตุ: ${row.note}` : ''].filter(Boolean).join(' · ')}
    state={billState(row)} tone={rowTone(row)} total={row.total}
    disabled={busy} onOpen={() => openBill(row.id)} onDelete={busy ? undefined : () => removeCard(row.id)} />;
  return <div ref={rootRef} className="solao rc-app sg-with-bar pb-app" data-chrome="standalone" data-theme={themeValue} lang="th">
    <header className="rc-topbar"><div className="rc-identity"><span className="rc-brand">SOLAO</span></div><ThemeButton theme={theme} onChange={changeTheme} /></header>
    <main className="rc-main rc-stack">
      {bill || reading || picking ? <section className="rc-stack" aria-labelledby="pb-bill-title">
        <div className="pb-bill-head">
          <IconButton icon="back" label={BACK_LABEL[backPlanNow]} disabled={busy || reading} onClick={cancelBill} />
          <h1 id="pb-bill-title">{(bill && form.supplier_key !== PENDING_SHOP_KEY && form.supplier_name) || bill?.supplier_name || 'บิลใหม่'}</h1>
        </div>
        {error && <Toast status="error">{error}</Toast>}
        {reading || !bill ? <p className="pb-reading" role="status" aria-busy="true"><span className="sg-spinner" aria-hidden="true" />กำลังอ่านบิล</p> : <>
          {/* รูปบิล แตะดูเต็มจอ · ปุ่มแก้รูปย้ายไปพับไว้ล่างสุด ให้หน้านี้เหลือแค่ ตรวจ → บันทึก */}
          {bill.pages?.length > 0 && <div className="pb-pages">{bill.pages.map(page => <BillPage key={page.id} id={bill.id} page={page.page_no} onZoom={setZoom} />)}</div>}
          {!inQueue(bill) && <p className="pb-next-step"><Icon name="check" />ตรวจวันที่กับยอด แล้วกด "บันทึก"</p>}
          {inQueue(bill) && <p className="pb-queue" role="status"><span className="sg-spinner" aria-hidden="true" />{bill.ocr_status === 'reading' ? 'AI บน iMac กำลังอ่าน' : 'รอ AI บน iMac อ่าน'} · กลับไปถ่ายใบอื่นได้ บิลนี้เก็บไว้ ยอดขึ้นเองเมื่ออ่านเสร็จ</p>}
          {/* เลือกร้านแล้ว (บิลจาก LINE) = เตือน "ไม่รู้ร้าน" หายทันที ไม่ต้องรอบันทึก */}
          {(() => { const shown = (bill.warnings || []).filter(warning => warning.code !== 'NO_SHOP' || form.supplier_key === PENDING_SHOP_KEY);
            return shown.length > 0 && <ul className="pb-warnings">{shown.map((warning, index) => <li key={index} data-code={warning.code}><Icon name="warning" />{warning.message}</li>)}</ul>; })()}
          {bill.source === 'line' && <button type="button" className="pb-field pb-shop-pick" data-empty={form.supplier_key === PENDING_SHOP_KEY || undefined} onClick={() => setShowShops('set')}>
            <span className="pb-label">ร้าน · ส่งทาง LINE</span><strong>{form.supplier_key === PENDING_SHOP_KEY ? 'เลือกร้าน' : form.supplier_name}</strong>
          </button>}
          <div className="pb-field">
            <span className="pb-label">วันที่บนบิล</span>
            <DayStepper label="วันที่บนบิล" value={form.doc_date} today={today} minDate={minDate} onChange={value => setForm(current => ({ ...current, doc_date: value }))} />
            {/* วันที่ AI อ่านจากบิลได้ต่างจากที่ตั้งอยู่ = ปุ่มเดียวให้ใช้ตามบิล (เดิมมีปุ่ม วันนี้/เมื่อวาน/2 วันก่อน ซ้ำกับลูกศร) */}
            {pickable(readDate, today) && readDate !== form.doc_date && <button type="button" className="pb-use-bill-date sg-press" onClick={() => setForm(current => ({ ...current, doc_date: readDate }))}>
              <Icon name="receipt" />ใช้วันที่ตามบิล {thaiDay(readDate)}</button>}
          </div>
          <label className="pb-field">ยอดรวม (บาท)<input className="pb-amount" inputMode="decimal" value={form.total} aria-invalid={moneyError(form.total) ? true : undefined}
            aria-describedby={moneyError(form.total) ? 'pb-amount-error' : undefined} onChange={event => setForm({ ...form, total: event.target.value })} />
            {moneyError(form.total) && <small id="pb-amount-error" className="pb-field-error" role="alert">{moneyError(form.total)}</small>}</label>
          <label className="pb-field">เลขที่บิล<input maxLength={100} value={form.doc_ref} onChange={event => setForm({ ...form, doc_ref: event.target.value })} /></label>
          {/* ที่ลงของ (16 ธ.ค. 69): ไม่ระบุก็บันทึกได้ — ป้ายเตือนเบาๆ ไม่ใช่คำเตือนเรื่องเงิน */}
          {/* แบ่งหลายที่ (16 ธ.ค. 69): บิลเดียวของลงหลายที่ → แถวละที่พร้อมยอด รวมต้องเท่ายอดบิลจึงบันทึกได้ */}
          {form.drop_split ? <div className="pb-field"><SplitEditor form={form} lines={bill.lines} disabled={busy} onChange={setForm} /></div>
            : <div className="pb-field">{!(form.drop_place && form.drop_section) && <span className="pb-drop-none">{NO_DROP_TEXT}</span>}
              <DropPicker compact value={{ place: form.drop_place, section: form.drop_section }} onChange={drop => setForm(current => ({ ...current, drop_place: drop.place, drop_section: drop.section }))} />
              {/* uxfix1 (H07): เปลี่ยนจากที่เดิมแล้ว = คืนค่าเดิมได้แตะเดียว */}
              {dropChanged(form) && <button type="button" className="pb-chip pb-drop-restore" onClick={() => setForm(current => restoreDrop(current))}>
                คืนค่าเดิม: {dropText({ drop_place: form.had_place, drop_section: form.had_section })}</button>}
              <button type="button" className="pb-chip pb-split-start" onClick={() => setForm(current => startSplit(current))}>แบ่งหลายที่ (ของลงหลายที่ในบิลเดียว)</button></div>}
          {/* หมายเหตุ + ปุ่มลัด (เจ้าของ 15 ธ.ค. 69): บิลไม่ตรง ของไม่ครบ ฯลฯ — เก็บไปกับบิลตอนกด "บันทึก" */}
          <div className="pb-field"><label className="pb-field">หมายเหตุ (ถ้ามี)
            <textarea className="pb-note" rows={2} maxLength={NOTE_MAX} placeholder="เช่น ยอดไม่ตรงบิล ของขาด 2 ลัง" value={form.note} onChange={event => setForm({ ...form, note: event.target.value })} /></label>
            <div className="pb-chips" role="group" aria-label="ปุ่มลัดหมายเหตุ">
              {NOTE_SHORTCUTS.map(phrase => <button key={phrase} type="button" className="pb-chip pb-note-chip" aria-pressed={hasNote(form.note, phrase)}
                onClick={() => setForm({ ...form, note: toggleNote(form.note, phrase) })}>{phrase}</button>)}
            </div></div>
          {bill.lines?.length > 0 && <details className="pb-lines"><summary>รายการในบิล ({bill.lines.length})</summary>
            <ul>{bill.lines.map(line => <li key={line.line_no}><span>{line.bill_text || '—'}</span><strong>{baht(line.amount)}</strong></li>)}</ul>
          </details>}
          <details className="pb-more-box"><summary>แก้รูป · ลบบิล</summary>
            <div className="pb-more">
              {['none', 'failed'].includes(bill.ocr_status) && bill.pages?.length > 0 && <button type="button" className="pb-photo-button sg-press" disabled={busy} onClick={readAgain}><Icon name="retry" />อ่านบิลใหม่</button>}
              <button type="button" className="pb-photo-button sg-press" disabled={busy || (bill.pages?.length || 0) >= MAX_PAGES} onClick={() => addPage('camera')}><Icon name="camera" />ถ่ายเพิ่มหน้า</button>
              <button type="button" className="pb-photo-button sg-press" disabled={busy} onClick={() => retake('camera')}><Icon name="retry" />ถ่ายใหม่</button>
              <button type="button" className="pb-photo-button sg-press" disabled={busy || (bill.pages?.length || 0) >= MAX_PAGES} onClick={() => addPage('album')}><Icon name="plus" />เพิ่มรูปในเครื่อง</button>
              <button type="button" className="pb-photo-button pb-delete sg-press" disabled={busy} onClick={remove}><Icon name="delete" />{confirmDelete ? 'แตะอีกครั้งเพื่อลบ' : 'ลบบิล'}</button>
            </div>
          </details>
          <GlassBar label="บันทึกบิล" className="pb-actions">
            {formProblem(form) && <span className="pb-save-reason" role="status">{formProblem(form)}</span>}
            <PrimaryAction icon="check" busy={busy} busyLabel="กำลังบันทึก" disabled={!canSave(form)} onClick={save}>บันทึก</PrimaryAction>
          </GlassBar>
        </>}
      </section> : batch ? <BatchView batch={batch}
        onNext={() => { setError(''); setAskDay(true); }} onFinish={finishBatch} onClose={closeBatch} onDelete={removeCard} onOpen={openBill} busy={busy} error={error} />
      : round ? <RoundSummary round={round} today={today} onRound={setRound} onBack={() => setRound(null)} onOpen={openBill} onFail={fail} />
      : settings ? <ShopSettings onBack={() => setSettings(false)} onFail={fail} /> : <>
        <div className="rc-morning"><div className="pb-bill-head"><IconButton icon="back" label="ย้อนกลับ" onClick={goLogin} /><h1>วางบิลเจ้าหนี้</h1>
          {/* รอบจ่ายแยกเป็นอีกหน้า (เจ้าของ 14 ธ.ค. 69) เปิดที่รอบของวันที่เลือก */}
          {/* จอคอม: ลิงก์ไปหน้าแบบคอม /payables/desk (เจ้าของ 15 ธ.ค. 69) — ซ่อนบนมือถือ */}
          <a className="pb-desk-link" href="/payables/desk">แบบคอม</a>
          <button type="button" className="pb-round-link" onClick={() => { setDone(''); setRound(roundOf(date)); }}><Icon name="calendar" />รอบจ่าย</button>
          {/* ตั้งค่าร้าน (เจ้าของ 16 ธ.ค. 69 "หน้าตั้งค่าซัพพลายเออยู่ไหน"): รอบวางบิลของทุกร้านในหน้าเดียว */}
          <button type="button" className="pb-round-link pb-settings-link" onClick={() => { setDone(''); setSettings(true); }}><Icon name="supplier" />ตั้งค่าร้าน</button></div>
          {/* ลูกศร = เลื่อนทีละวัน · แตะวันที่ = ปฏิทินของเครื่อง (ย้อนได้ 400 วัน) · แถบด้านล่าง = ย้อน 14 วันแตะเดียว */}
          <DayStepper label="วันที่บิล" value={date} today={today} minDate={minDate} onChange={setDate} />
        </div>
        <div className="pb-days" role="group" aria-label="วันที่บิล">
          {dayStrip(today, date).map(day => <button key={day.date} type="button" className="pb-day" aria-pressed={day.date === date} onClick={() => setDate(day.date)}>
            {day.label}{day.month && <small>{day.month}</small>}
          </button>)}
        </div>
        {done && <Toast onDismiss={() => setDone('')}>{done}</Toast>}
        {error && <Toast status="error">{error}</Toast>}
        {bills?.length > 0 && <h2 className="pb-recent-title">ล่าสุด</h2>}
        {bills && !bills.length && <EmptyState title="ยังไม่มีบิล" icon="receipt" />}
        {bills && groupRecent(bills).map(group => group.bills.length === 1 ? homeCard(group.bills[0], false)
          : <ShopGroup key={`shop-${group.supplier_key}`} group={group} renderBill={homeCard} />)}
        <GlassBar label="วางบิล" className="rc-receiving-actions">
          <IconButton icon="retry" label="โหลดใหม่" disabled={busy} onClick={() => { setError(''); load(); }} />
          <IconButton icon="list" showLabel label="หลายบิล" disabled={busy} onClick={() => { setDone(''); setBatchDate(''); setShowShops('many'); }} />
          <PrimaryAction icon="scan" disabled={busy} onClick={() => { setDone(''); setShowShops('one'); }}>สแกนบิล</PrimaryAction>
        </GlassBar>
      </>}
    </main>
    {zoom && <ReceivingDialog title={`บิลหน้า ${zoom.page}`} className="pb-zoom" onClose={() => setZoom(null)}><img src={zoom.url} alt={`บิลหน้า ${zoom.page} เต็มจอ`} /></ReceivingDialog>}
    {askDay && batch && !bill && <ReceivingDialog title={`วันที่ของบิลที่ ${batch.items.filter(item => item.state !== 'deleted').length + 1}`} onClose={() => setAskDay(false)}>
      <div className="rc-stack">
        <DayStepper label="วันที่ของบิลใบนี้" value={batch.date} today={today} minDate={minDate} onChange={value => setBatch(current => current && { ...current, date: value })} />
        <label className="sg-primary sg-press pb-shoot"><Icon name="camera" /><span>{source === 'album' ? 'วันที่ถูกแล้ว · เลือกรูป' : 'วันที่ถูกแล้ว · ถ่ายรูป'}</span>
          <input type="file" accept="image/*" capture={source === 'album' ? undefined : 'environment'} aria-label={source === 'album' ? 'เลือกรูปบิล' : 'ถ่ายรูปบิล'} onChange={nextPhoto} />
        </label>
      </div>
    </ReceivingDialog>}
    {dropAsk && !bill && <ReceivingDialog title={`${dropAsk.shop.name} · ที่ลงของ`} className="pb-drop-sheet" onClose={() => setDropAsk(null)}>
      <div className="rc-stack">
        {/* ที่เดียว = 2 ขั้นเหมือนเดิม (เลือกไว้ให้แล้ว แตะยืนยันครั้งเดียว) · "หลายที่" = ติ๊ก 2 ที่ขึ้นไป บิลถูกสร้างแบบแบ่ง แล้วใส่ยอดของแต่ละที่ในฟอร์มตรวจ */}
        {!dropAsk.multi && <DropPicker value={dropAsk.drop} onChange={drop => setDropAsk(current => current && { ...current, drop })} />}
        {/* ปุ่มรอง (เส้นขอบ) ทั้งสองสถานะ: ป้ายบอกเองว่าแตะแล้วไปไหน ไม่ใช้ aria-pressed (ทำให้ดูเหมือนที่ที่ติ๊กหรือปุ่มหลัก) */}
        <button type="button" className="pb-chip pb-multi-toggle"
          onClick={() => setDropAsk(current => current && { ...current, multi: !current.multi, picked: current.picked || [] })}>{dropAsk.multi ? 'กลับไปเลือกที่เดียว' : `${MULTI_DROP_TEXT} · บิลนี้ของลงหลายที่`}</button>
        {dropAsk.multi && <div className="pb-multi" role="group" aria-label="เลือกที่ลงของทั้งหมดของบิลนี้">
          <span className="pb-step-label">ติ๊กทุกที่ที่ของบิลนี้ลง (อย่างน้อย 2 ที่) · ใส่ยอดของแต่ละที่ตอนตรวจบิล</span>
          <div className="pb-multi-grid">{DROP_PAIRS.map(pair => <button key={pairKey(pair)} type="button" className="pb-drop-button sg-press" aria-pressed={(dropAsk.picked || []).includes(pairKey(pair))}
            onClick={() => setDropAsk(current => current && { ...current, picked: togglePair(current.picked, pair) })}>{pair.label}</button>)}</div>
        </div>}
        {dropAsk.many && <p className="pb-sheet-date"><Icon name="calendar" />ใช้กับทุกบิลในชุดนี้ · {thaiDay(batchDate)}</p>}
        {(dropAsk.multi ? multiReady(dropAsk.picked) : validDrop(dropAsk.drop)) ? <label className="sg-primary sg-press pb-shoot"><Icon name="camera" />
          <span>{`${dropAsk.multi ? `${MULTI_DROP_TEXT} (${pickedPairs(dropAsk.picked).length})` : `${placeLabel(dropAsk.drop.place)} · ${DROP_SECTIONS.find(item => item.value === dropAsk.drop.section)?.label}`} · ${source === 'album' ? 'เลือกรูป' : 'ถ่ายรูป'}`}</span>
          <input type="file" accept="image/*" capture={source === 'album' ? undefined : 'environment'} aria-label={source === 'album' ? 'เลือกรูปบิล' : 'ถ่ายรูปบิล'} onChange={event => dropPhoto(event, true)} />
        </label> : <p className="pb-next-step"><Icon name="check" />{dropAsk.multi ? 'ติ๊กอย่างน้อย 2 ที่ แล้วปุ่มถ่ายรูปจะขึ้น' : 'เลือกให้ครบ 2 ขั้น แล้วปุ่มถ่ายรูปจะขึ้น'}</p>}
        <label className="pb-chip pb-drop-skip">ไม่ระบุตอนนี้ · {source === 'album' ? 'เลือกรูป' : 'ถ่ายรูป'}
          <input type="file" accept="image/*" capture={source === 'album' ? undefined : 'environment'} aria-label="ไม่ระบุที่ลงของ แล้วถ่ายรูปบิล" onChange={event => dropPhoto(event, false)} />
        </label>
      </div>
    </ReceivingDialog>}
    {showShops && <ShopSheet date={showShops === 'set' ? null : showShops === 'many' ? batchDate : date} many={showShops === 'many'} today={today} minDate={minDate} onDate={setBatchDate} source={source} onSource={showShops === 'set' ? null : pickSource} onPick={showShops === 'many' ? startBatch : showShops === 'set' ? setShop : pickShop} onClose={() => setShowShops(false)} />}
  </div>;
}
