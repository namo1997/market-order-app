import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { payablesAgent, payablesAPI, payablesSession } from '../../api/payables';
import { compressImage } from '../receiving/image-utils';
import { Icon, Toast } from '../../design';
import { MAX_BACK_DAYS, addDays, bangkokToday, billState, canSave, formBody, formOf, hasNote, message, needsPin, NOTE_MAX, NOTE_SHORTCUTS,
  PENDING_SHOP_KEY, pickable, thaiDay, toggleNote, CYCLE_HINT, CYCLE_LABEL, DROP_PLACES, DROP_SECTIONS, isShopKey, otherCycle, SETTINGS_FILTERS, monthlyCount, setByText,
  settingsRows, PORTION_NOTE, hasPortions, portionText, splitSaveReason, splitText, startSplit, validDay, amountProblem, dropChanged, dropProblem, dropText, moneyError,
  restoreDrop } from './payables-logic';
import { SplitEditor } from './payables-split';
import { ThemeButton } from './payables-theme';
import { usePayablesTheme } from './use-payables-theme';
import { DELETED_LIMIT, EMPTY_FILTERS, LIST_LIMIT, PAID_NOTE_MAX, PAY_FILTERS, PAY_METHODS, RANGE_PRESETS, SHOP_KEY_RE, SOURCE_FILTERS, STATUS_FILTERS, VIEW_KEY, WARN_FILTERS, baht, bulkEditOf,
  bulkEditProblem, bulkEditReport, bulkEditStep, bulkEditSummary, bulkPayReport, bulkPaySummary, bulkSavable, bulkSaveSkips, bulkSkipText, csvName, deletedBy, deletedWhen, deskStatus, deskTotals, draftOk, filterRows,
  filterSummary, filtersActive, firstDir, historyLine, isDuplicate, isPaid, mergeBill, paidInfo, payBody, payFormOf, payFormProblem, payLabel, payState, payStep, payTotals, pickedTotal,
  catalogShops, deskStateLabel, listQuery, longRange, longRangeShop, mergeShops, presetRange, rangeError, rangeLabel, readView, receivingDoc, restoreNote, restoreReport, rowWarnings, sentFull, sentLabel, shopOptions, shopSummary, sortRows, toCsv, unpayReport, uploadNote, viewToStore, warningBillId,
  warnCounts, warningText, PLACE_FILTERS, SECTION_FILTERS, deskDrop, presetRound, roundKeyOf, roundNotice, sectionAllowed, withPortions,
  cycleText, dropNow, panelAmount, panelDate, panelMeta, restoreShop, shopChanged, shopWasText, showCycle } from './payables-desk-logic';
import { AGENT_REASON_MAX, reasonReady } from './payables-agent-logic';
import '../receiving/receiving.css';
import './payables.css';
import './payables-desk.css';

// วางบิลเจ้าหนี้แบบคอม (เจ้าของ 15 ธ.ค. 69 "สร้างหน้าเวอร์ชั่นคอมสำหรับจัดการได้หลากหลายหน่อย แยกจากแบบมือถือ")
// ตารางบิลตามช่วงวันที่บนบิล + ตัวกรอง/ค้นหา/เรียง · แผงขวาแก้บิล (รูป ร้าน วันที่ ยอด เลขที่ หมายเหตุ) · เลือกหลายใบบันทึก/ลบ
// · สรุปตามร้าน · เพิ่มบิลจากไฟล์ในเครื่อง · ส่งออก CSV · พิมพ์ — ใช้ API และ PIN เดียวกับหน้ามือถือ (/payables)
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function DeskPin({ onDone, onBack }) {
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async event => {
    event.preventDefault();
    setBusy(true); setError('');
    try { await payablesAPI.pin(pin.trim()); onDone(); } catch (failure) { setError(message(failure)); setPin(''); } finally { setBusy(false); }
  };
  return <form className="pbd-pin" onSubmit={submit}>
    <h1>วางบิลเจ้าหนี้ · แบบคอม</h1>
    <label>PIN บัญชี<input type="password" inputMode="numeric" autoComplete="off" autoFocus value={pin} onChange={event => { setPin(event.target.value); setError(''); }} /></label>
    {error && <Toast status="error">{error}</Toast>}
    <div className="pbd-row">
      <button type="button" className="pbd-btn" onClick={onBack}>ย้อนกลับ</button>
      <button type="submit" className="pbd-btn pbd-primary" disabled={busy || !pin.trim()}>{busy ? 'กำลังเข้า…' : 'เข้า'}</button>
    </div>
  </form>;
}

// รูปบิล (ต้องส่ง token จึงโหลดเป็น blob)
function DeskPage({ id, page }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    let alive = true, made = '';
    payablesAPI.page(id, page).then(blob => { if (!alive) return; made = URL.createObjectURL(blob); setUrl(made); }).catch(() => {});
    return () => { alive = false; if (made) URL.revokeObjectURL(made); };
  }, [id, page]);
  return url ? <a className="pbd-page" href={url} target="_blank" rel="noreferrer" title="เปิดรูปเต็มในแท็บใหม่"><img src={url} alt={`บิลหน้า ${page}`} /></a>
    : <span className="pbd-page pbd-page-wait">กำลังโหลดรูป…</span>;
}

// ค้นร้านจากทะเบียนซัพ (ใช้ทั้งเปลี่ยนร้านในบิล แก้หลายใบ และเพิ่มบิลจากไฟล์)
// แผงขวา (17 ธ.ค. 69): ชื่อร้านตอนนี้ขึ้นเป็นตัวหนังสือ กด "เปลี่ยนร้าน" แล้วจึงเปิดช่องนี้ (autoFocus = เปิดรายชื่อเลย)
// แผงขวา (17 ธ.ค. 69 รอบ 2): reveal = เลื่อนแผงให้เห็นรายชื่อทั้งก้อน · onEscape = Esc ตอนรายชื่อปิดแล้วทำเหมือน "ไม่เปลี่ยน" (ไม่ปิดทั้งแผง)
function ShopSearch({ onPick, autoFocus = false, reveal = false, onEscape }) {
  const [q, setQ] = useState('');
  const [rows, setRows] = useState([]);
  const [open, setOpen] = useState(autoFocus); // กล่องเพิ่มบิล: เปิดมาก็เห็นรายชื่อร้านเลย
  const list = useRef(null);
  useEffect(() => { if (reveal && open) list.current?.scrollIntoView({ block: 'nearest' }); }, [reveal, open, rows.length]);
  useEffect(() => {
    if (!open) return undefined;
    let alive = true;
    const timer = setTimeout(() => payablesAPI.suppliers(q.trim()).then(result => { if (alive) setRows([...(result.recent || []), ...(result.items || [])].slice(0, 40)); }).catch(() => {}), 200);
    return () => { alive = false; clearTimeout(timer); };
  }, [q, open]);
  return <div className="pbd-shop-search">
    <input type="search" maxLength={100} autoFocus={autoFocus} placeholder="พิมพ์ชื่อร้านหรือรหัสซัพ" value={q}
      onFocus={() => setOpen(true)} onChange={event => { setQ(event.target.value); setOpen(true); }}
      onKeyDown={event => { if (event.key === 'Escape' && open) { event.stopPropagation(); setOpen(false); } else if (event.key === 'Escape' && onEscape) { event.stopPropagation(); onEscape(); } }} aria-label="ค้นหาร้าน" />
    {open && <ul ref={list} className="pbd-shop-list" role="listbox">
      {rows.map(row => <li key={row.supplier_key}><button type="button" onClick={() => { onPick({ supplier_key: row.supplier_key, name: row.name }); setQ(''); setOpen(false); }}>
        {row.name}{row.code && <small>{row.code}</small>}{row.inactive && <small>ปิดใช้</small>}</button></li>)}
      {!rows.length && <li className="pbd-muted">ไม่พบร้าน</li>}
    </ul>}
  </div>;
}

function StatusTag({ row }) {
  const status = deskStatus(row);
  return <span className="pbd-tag" data-status={status}>{status === 'reading' && <span className="sg-spinner" aria-hidden="true" />}{deskStateLabel(row, billState)}</span>;
}

// เครื่องหมายคำเตือนในแถว: ไอคอน + จำนวน ข้อความเต็มอยู่ใน title และ aria-label
function WarnMark({ row }) {
  const count = rowWarnings(row).length;
  if (!count) return null;
  const text = warningText(row);
  return <span className="pbd-warn" data-dup={isDuplicate(row) || undefined} role="img" title={text} aria-label={`คำเตือน ${count} ข้อ: ${text}`}><Icon name="warning" />{count}</span>;
}

// ช่อง "การจ่าย" ในตาราง: จ่ายแล้ว (สีเขียว) / ยังไม่จ่าย / — (ยังไม่บันทึก)
function PayTag({ row, today }) {
  const state = payState(row);
  return <span className="pbd-pay" data-pay={state} title={state === 'paid' ? paidInfo(row, today) : undefined}>{payLabel(row, today)}</span>;
}

// ช่องวันที่จ่าย / วิธีจ่าย / หมายเหตุ (ใช้ทั้งแผงขวาและหลายใบ)
// stacked (แผงขวา 17 ธ.ค. 69): ป้ายอยู่เหนือช่องเหมือนช่องอื่นของบิล วันที่|วิธี คู่กัน หมายเหตุเต็มแถว · หลายใบใช้แบบแถวเดียวเดิม
function PayFields({ form, today, onChange, idPrefix, stacked = false }) {
  const day = <input type="date" min={addDays(today, -MAX_BACK_DAYS)} max={today} value={form.paid_at} onChange={event => onChange({ ...form, paid_at: event.target.value })} />;
  const method = <select value={form.method} onChange={event => onChange({ ...form, method: event.target.value })}>
    {PAY_METHODS.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}</select>;
  const note = extra => <input id={`${idPrefix}-note`} className="pbd-paynote" maxLength={PAID_NOTE_MAX} value={form.note} onChange={event => onChange({ ...form, note: event.target.value })} {...extra} />;
  if (stacked) return <div className="pbd-form pbd-payform">
    <label className="pbd-field"><span>วันที่จ่าย</span>{day}</label>
    <label className="pbd-field"><span>วิธี</span>{method}</label>
    <label className="pbd-field pbd-wide"><span>หมายเหตุการจ่าย</span>{note({ placeholder: 'ถ้ามี' })}</label>
  </div>;
  return <div className="pbd-row pbd-payfields">
    <label className="pbd-inline">วันที่จ่าย{day}</label>
    <label className="pbd-inline">วิธี{method}</label>
    {note({ placeholder: 'หมายเหตุ (ถ้ามี)', 'aria-label': 'หมายเหตุการจ่าย' })}
  </div>;
}

// ทำเครื่องหมายจ่ายแล้วหลายใบ (เป็นแค่บันทึกในบัญชี ระบบไม่ได้จ่ายเงิน) · กดครั้งแรกบอกว่าจะทำกี่ใบ รวมกี่บาท ข้ามกี่ใบเพราะอะไร กดอีกครั้งจึงส่ง
function BulkPayBox({ rows, today, busy, onRun, onClose }) {
  const [form, setForm] = useState(() => payFormOf(today));
  const [armed, setArmed] = useState('');
  const problem = payFormProblem(form, today);
  const plan = bulkPaySummary(rows, form);
  const key = JSON.stringify([rows.map(row => row.id), form]);
  const confirming = armed === key;
  const go = async () => {
    if (!confirming) { setArmed(key); return; }
    setArmed('');
    await onRun(form);
  };
  return <section className="pbd-bulkedit pbd-bulkpay" aria-labelledby="pbd-bulkpay-title">
    <div className="pbd-row pbd-bulkedit-head">
      <h2 id="pbd-bulkpay-title">ทำเครื่องหมายจ่ายแล้ว</h2>
      <span className="pbd-muted">บันทึกว่าร้านจ่ายบิลเหล่านี้แล้ว ระบบไม่ได้โอนเงินให้</span>
    </div>
    <PayFields form={form} today={today} onChange={setForm} idPrefix="pbd-bulkpay" />
    {problem ? <p className="pbd-muted">{problem}</p> : confirming && <p className="pbd-confirm" role="alert">{plan.text}</p>}
    <div className="pbd-row pbd-end">
      <button type="button" className="pbd-btn" disabled={busy} onClick={onClose}>ปิด</button>
      <button type="button" className="pbd-btn pbd-primary" disabled={busy || Boolean(problem) || !plan.send} onClick={go}>
        {busy ? 'กำลังทำ…' : confirming ? `กดอีกครั้งเพื่อทำเครื่องหมาย ${plan.send} ใบ` : `ทำเครื่องหมายจ่ายแล้ว ${plan.send} ใบ`}</button>
    </div>
    {!problem && !plan.send && <p className="pbd-muted">{plan.idle}</p>}
  </section>;
}

// ที่ลงของ 2 ขั้น (16 ธ.ค. 69): ที่ (คันคลอง/สันกำแพง) แล้วส่วน (ผลิต/หน้าร้าน/ส่วนกลาง) · เปลี่ยนที่ = ล้างส่วน
// uxfix1 (H07): กดที่ที่เลือกอยู่ซ้ำ = กลับเป็น "ไม่ระบุ"
// 17 ธ.ค. 69: แถว "ที่" กับแถว "ส่วน" แยกกันมีป้าย (เดิมเรียงต่อกันมีลูกศร) · ยังไม่เลือกที่ = ปุ่มส่วนกดไม่ได้ และบอก "เลือกที่ก่อน"
function DeskDrop({ value, onChange, label = 'ที่ลงของ' }) {
  const place = value?.place || '', section = value?.section || '';
  return <div className="pbd-drop" role="group" aria-label={`${label} (กดที่ที่เลือกอยู่ซ้ำ = ไม่ระบุ)`}>
    <div className="pbd-drop-step" role="group" aria-label="ที่"><span className="pbd-drop-key" aria-hidden="true">ที่</span>
      <span className="pbd-row">{DROP_PLACES.map(item => <button key={item.value} type="button" className="pbd-chip" aria-pressed={place === item.value}
        title={place === item.value ? 'กดซ้ำ = ไม่ระบุ' : undefined}
        onClick={() => onChange(place === item.value ? { place: '', section: '' } : { place: item.value, section: '' })}>{item.label}</button>)}</span></div>
    <div className="pbd-drop-step" role="group" aria-label="ส่วน"><span className="pbd-drop-key" aria-hidden="true">ส่วน</span>
      <span className="pbd-row">{DROP_SECTIONS.map(item => <button key={item.value} type="button" className="pbd-chip" disabled={!place} aria-pressed={section === item.value}
        onClick={() => onChange({ place, section: item.value })}>{item.label}</button>)}
        {!place && <span className="pbd-muted">เลือกที่ก่อน</span>}</span></div>
  </div>;
}
// รอบวางบิลของร้าน (16 ธ.ค. 69): ดู/เปลี่ยนจากแผงขวา · กดสองครั้ง · เปลี่ยนแล้วหน้าโหลดรอบใหม่ (onChanged)
// compact (แผงขวา 17 ธ.ค. 69): บรรทัดเดียว "วางบิล… (…) · เปลี่ยน" ไม่เป็นปุ่มใหญ่กลางช่องของบิล · กดแล้วยังยืนยันอีกครั้งเหมือนเดิม
function CycleBox({ shopKey, shopName, cycle, onChanged, onFail, compact = false }) {
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!isShopKey(shopKey)) return null;
  const next = otherCycle(cycle);
  const change = async () => {
    if (!armed) { setArmed(true); return; }
    setBusy(true);
    try { await payablesAPI.setCycle(shopKey, next); setArmed(false); onChanged(`${shopName} · วางบิล${CYCLE_LABEL[next]}แล้ว`); } catch (failure) { onFail(failure); } finally { setBusy(false); }
  };
  const confirm = armed && <small className="pbd-confirm" role="alert">เปลี่ยนเป็น{CYCLE_LABEL[next]} ({CYCLE_HINT[next]}) · รอบที่เปิดดูจะคิดใหม่ตามนี้ทุกรอบ</small>;
  if (compact) return <div className="pbd-cycle pbd-cycle-line"><span>{cycleText(cycle)}{!armed && <> · <button type="button" className="pbd-link" disabled={busy} onClick={change}
      aria-label={`เปลี่ยนรอบวางบิลของร้าน ${shopName}`}>เปลี่ยน</button></>}</span>
    {confirm}
    {armed && <span className="pbd-row"><button type="button" className="pbd-btn" autoFocus disabled={busy} onClick={change}>{busy ? 'กำลังเปลี่ยน…' : `กดอีกครั้งเพื่อเปลี่ยนเป็น${CYCLE_LABEL[next]}`}</button>
      {!busy && <button type="button" className="pbd-link" onClick={() => setArmed(false)}>ไม่เปลี่ยน</button>}</span>}</div>;
  return <div className="pbd-cycle"><span>รอบวางบิลของร้าน: <strong>{CYCLE_LABEL[cycle]}</strong> <small className="pbd-muted">({CYCLE_HINT[cycle]})</small></span>
    {confirm}
    <span className="pbd-row"><button type="button" className="pbd-btn" disabled={busy} onClick={change}>{busy ? 'กำลังเปลี่ยน…' : armed ? `กดอีกครั้งเพื่อเปลี่ยนเป็น${CYCLE_LABEL[next]}` : `เปลี่ยนเป็น${CYCLE_LABEL[next]}`}</button>
      {armed && !busy && <button type="button" className="pbd-link" onClick={() => setArmed(false)}>ไม่เปลี่ยน</button>}</span></div>;
}

// แก้หลายใบพร้อมกัน: เลือกเฉพาะที่จะเปลี่ยน (ช่องว่าง = ไม่แตะ) · กดครั้งแรกแสดงว่าจะแก้อะไรกี่ใบ กดอีกครั้งจึงส่ง
function BulkEditBox({ rows, today, busy, onRun, onClose }) {
  const [date, setDate] = useState('');
  const [shop, setShop] = useState(null);
  const [phrases, setPhrases] = useState([]);
  const [text, setText] = useState('');
  const [drop, setDrop] = useState(null);
  const [armed, setArmed] = useState('');
  const edit = bulkEditOf({ date, shop, phrases, text, drop });
  const problem = bulkEditProblem(edit, today);
  const plan = bulkEditSummary(edit, rows);
  // ยืนยันผูกกับ "บิลชุดนี้ + ที่จะแก้นี้" — เปลี่ยนอย่างใดอย่างหนึ่ง ต้องกดยืนยันใหม่
  const key = JSON.stringify([rows.map(row => row.id), edit]);
  const confirming = armed === key;
  const go = async () => {
    if (!confirming) { setArmed(key); return; }
    setArmed('');
    await onRun(edit);
  };
  return <section className="pbd-bulkedit" aria-labelledby="pbd-bulkedit-title">
    <div className="pbd-row pbd-bulkedit-head">
      <h2 id="pbd-bulkedit-title">แก้ {rows.length} ใบที่เลือกพร้อมกัน</h2>
      <span className="pbd-muted">เลือกเฉพาะที่จะเปลี่ยน ช่องที่เว้นไว้จะไม่ถูกแตะ</span>
    </div>
    <div className="pbd-bulkedit-grid">
      <label className="pbd-field"><span>วันที่บนบิล (ทุกใบ)</span>
        <span className="pbd-row"><input type="date" min={addDays(today, -MAX_BACK_DAYS)} max={today} value={date} onChange={event => setDate(event.target.value)} />
          {date && <button type="button" className="pbd-link" onClick={() => setDate('')}>ไม่เปลี่ยน</button>}</span></label>
      <div className="pbd-field"><span>ร้าน (ทุกใบ)</span>
        {shop ? <div className="pbd-row"><strong>{shop.name}</strong><button type="button" className="pbd-link" onClick={() => setShop(null)}>ไม่เปลี่ยน</button></div>
          : <ShopSearch onPick={setShop} />}</div>
      <div className="pbd-field pbd-wide"><span>ที่ลงของ (ทุกใบ · เลือกครบ 2 ขั้น · บิลที่จ่ายแล้วก็ตั้งได้)</span>
        <span className="pbd-row"><DeskDrop value={drop} onChange={setDrop} />{drop && <button type="button" className="pbd-link" onClick={() => setDrop(null)}>ไม่เปลี่ยน</button>}</span></div>
      <div className="pbd-field pbd-wide"><span>เพิ่มหมายเหตุ (ต่อท้ายของเดิม ไม่ลบของเดิม)</span>
        <div className="pbd-chips" role="group" aria-label="ปุ่มลัดหมายเหตุ">
          {NOTE_SHORTCUTS.map(phrase => <button key={phrase} type="button" className="pbd-chip" aria-pressed={phrases.includes(phrase)}
            onClick={() => setPhrases(current => (current.includes(phrase) ? current.filter(item => item !== phrase) : [...current, phrase]))}>{phrase}</button>)}
        </div>
        <input maxLength={NOTE_MAX} value={text} placeholder="หรือพิมพ์เอง" aria-label="หมายเหตุที่จะเพิ่ม" onChange={event => setText(event.target.value)} /></div>
    </div>
    {problem ? <p className="pbd-muted">{problem}</p> : confirming && <p className="pbd-confirm" role="alert">{plan.text}</p>}
    <div className="pbd-row pbd-end">
      <button type="button" className="pbd-btn" disabled={busy} onClick={onClose}>ปิด</button>
      <button type="button" className="pbd-btn pbd-primary" disabled={busy || Boolean(problem) || !plan.send} onClick={go}>
        {busy ? 'กำลังแก้…' : confirming ? `กดอีกครั้งเพื่อแก้ ${plan.send} ใบ` : `แก้ ${plan.send} ใบ`}</button>
    </div>
    {!problem && !plan.send && <p className="pbd-muted">{plan.idle}</p>}
  </section>;
}

function SortHead({ label, field, sort, onSort, className = '' }) {
  const active = sort.key === field;
  return <th className={className} aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
    <button type="button" className="pbd-sort" onClick={() => onSort(field)}>{label}<span aria-hidden="true">{active ? (sort.dir === 'asc' ? ' ▲' : ' ▼') : ''}</span></button>
  </th>;
}

// รายการประวัติจากคำตอบ (แยกนอกคอมโพเนนต์ ให้ตัวตรวจ eslint/React Compiler ยังตรวจแผงได้)
const historyItems = result => (Array.isArray(result?.items) ? result.items : []);

// คำเตือน 1 ข้อในแผงขวา: บิลซ้ำทุกแบบมีปุ่ม "เปิดบิล #x" (ผ่านตัวกันที่แก้ค้างของหน้า) · ใบรับของมีลิงก์เปิดแท็บใหม่
function WarningItem({ warning, selfId, onOpenBill }) {
  const other = warningBillId(warning, selfId);
  const doc = receivingDoc(warning);
  return <li data-code={warning.code}><Icon name="warning" /><span>{warning.message}
    {other && onOpenBill && <> <button type="button" className="pbd-link" onClick={() => onOpenBill(other)}>เปิดบิล #{other}</button></>}
    {doc && <> <a className="pbd-link" href={doc.href} target="_blank" rel="noopener noreferrer" aria-label={doc.label}
      title="เปิดใบรับของในแท็บใหม่ (ต้องเข้าระบบสั่งของด้วยบัญชีแอดมินหรือบัญชี)">เปิดใบรับ ↗</a></>}</span></li>;
}

// แผงขวา: แก้บิลใบที่เลือก
function BillPanel({ id, today, leave, cycles, onCycle, onClose, onChanged, onRemoved, onFail, onDirty, onDiscard, onStay, onOpenBill }) {
  const [bill, setBill] = useState(null);
  const [form, setForm] = useState(formOf(null));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  // จ่ายแล้ว / ยังไม่จ่าย (15 ธ.ค. 69): ฟอร์มเล็กสำหรับบิลที่บันทึกแล้วยังไม่จ่าย · ยกเลิกจ่ายกดสองครั้ง
  const [payForm, setPayForm] = useState(() => payFormOf(today));
  const [confirmUnpay, setConfirmUnpay] = useState(false);
  // เปลี่ยนร้าน (17 ธ.ค. 69): เปิดช่องค้นร้านเมื่อกด "เปลี่ยนร้าน" เท่านั้น
  const [shopOpen, setShopOpen] = useState(false);
  const shopButton = useRef(null);
  const focusShopButton = () => requestAnimationFrame(() => shopButton.current?.focus());
  // ประวัติ (15 ธ.ค. 69): โหลดตอนเปิดส่วน "ประวัติ" และโหลดใหม่หลังทำรายการในแผงนี้ถ้าเปิดอยู่
  const [historyOpen, setHistoryOpen] = useState(false);
  const [history, setHistory] = useState(null);
  const [historyError, setHistoryError] = useState('');
  const loadHistory = useCallback(async () => {
    try { const result = await payablesAPI.history(id); setHistory(historyItems(result)); setHistoryError(''); } catch (failure) { if (needsPin(failure)) onFail(failure); else setHistoryError(message(failure)); }
  }, [id, onFail]);
  const toggleHistory = event => {
    const open = event.currentTarget.open;
    setHistoryOpen(open);
    if (open) loadHistory();
  };
  const load = useCallback(async () => {
    try { const next = await payablesAPI.get(id); setBill(next); setForm(formOf(next)); setError(''); } catch (failure) { if (needsPin(failure)) onFail(failure); else setError(message(failure)); }
  }, [id, onFail]);
  useEffect(() => { load(); }, [load]); // แผงนี้สร้างใหม่ทุกครั้งที่เปลี่ยนบิล (key = id) จึงไม่ต้องล้างค่าเอง
  const dirty = Boolean(bill) && JSON.stringify(form) !== JSON.stringify(formOf(bill));
  // ที่แก้ค้างยังไม่บันทึก: หน้าแม่ใช้กันไม่ให้เปลี่ยนบิล/ปิดแผง/ปิดแท็บแล้วที่พิมพ์หายเงียบ
  useEffect(() => { onDirty(dirty); return () => onDirty(false); }, [dirty, onDirty]);
  // AI ยังอ่าน: ถามซ้ำทุก 5 วิ พออ่านเสร็จเติมช่องให้ถ้ายังไม่ได้แก้
  useEffect(() => {
    if (!bill || !['queued', 'reading', 'pending'].includes(bill.ocr_status) || bill.status === 'saved') return undefined;
    const timer = setInterval(async () => {
      try {
        const latest = await payablesAPI.get(id);
        if (['queued', 'reading', 'pending'].includes(latest.ocr_status)) return;
        setBill(latest); onChanged(latest);
        setForm(current => (JSON.stringify(current) === JSON.stringify(formOf(bill)) ? formOf(latest) : current));
      } catch { /* รอบถัดไป */ }
    }, 5000);
    return () => clearInterval(timer);
  }, [bill, id, onChanged]);
  const run = async fn => {
    setBusy(true); setError('');
    try { await fn(); } catch (failure) { if (needsPin(failure)) onFail(failure); else setError(message(failure)); } finally { setBusy(false); }
  };
  const save = status => run(async () => {
    const saved = await payablesAPI.update(id, formBody(form, status));
    setBill(saved); setForm(formOf(saved)); onChanged(saved, status === 'saved' ? `บันทึกแล้ว · ${saved.supplier_name} ${baht(saved.total)}` : 'เก็บเป็นร่างแล้ว');
    if (historyOpen) loadHistory();
  });
  const remove = () => {
    if (!confirmDelete) { setConfirmDelete(true); return; }
    run(async () => { await payablesAPI.remove(id); onRemoved(id); });
  };
  const readAgain = () => run(async () => { const next = await payablesAPI.read(id, {}); setBill(next); setForm(formOf(next)); onChanged(next); if (historyOpen) loadHistory(); });
  // จ่าย/ยกเลิกจ่ายไม่แตะฟอร์ม (ช่องในฟอร์มไม่มีเรื่องจ่าย) — แต่ทำเครื่องหมายจ่ายต้องไม่มีที่แก้ค้าง ไม่งั้นที่แก้จะติดล็อกตอนบันทึก
  const markPaid = () => run(async () => {
    const next = await payablesAPI.pay(id, payBody(payForm));
    setBill(next); onChanged(next, `ทำเครื่องหมายจ่ายแล้ว · ${next.supplier_name} ${baht(next.total)}`);
    if (historyOpen) loadHistory();
  });
  const unpay = () => {
    if (!confirmUnpay) { setConfirmUnpay(true); return; }
    setConfirmUnpay(false);
    run(async () => { const next = await payablesAPI.unpay(id); setBill(next); onChanged(next, 'ยกเลิกจ่ายแล้ว'); if (historyOpen) loadHistory(); });
  };
  const minDate = addDays(today, -MAX_BACK_DAYS);
  const pendingShop = form.supplier_key === PENDING_SHOP_KEY;
  const paid = isPaid(bill);
  const payProblem = payFormProblem(payForm, today);
  const differs = (bill?.warnings || []).find(warning => warning.code === 'DATE_DIFFERS' && warning.bill_date);
  // บิลที่ถูกลบ (เปิดมาจากคำเตือน "บิลซ้ำ" ของอีกใบ): ดูได้อย่างเดียว กู้คืนที่ "ที่ลบ"
  const gone = bill?.status === 'void';
  const amount = panelAmount(bill);
  const drop = dropNow(form);
  // เปลี่ยนร้าน (17 ธ.ค. 69): ชื่อร้านเป็นตัวหนังสือ กด "เปลี่ยนร้าน" จึงเปิดช่องค้น · ปิดช่องแล้วโฟกัสกลับปุ่มเดิม
  const pickShop = shop => { setForm(current => ({ ...current, supplier_key: shop.supplier_key, supplier_name: shop.name })); setShopOpen(false); focusShopButton(); };
  const keepShop = () => { setShopOpen(false); focusShopButton(); };
  return <aside className="pbd-panel" aria-labelledby="pbd-panel-title" onKeyDown={event => {
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && !gone && canSave(form) && !busy) { event.preventDefault(); save('saved'); }
  }}>
    {/* หัวแผง (17 ธ.ค. 69): ร้าน · ยอดและวันที่ที่บันทึกไว้ (ตัวใหญ่) · สถานะ การจ่าย และที่มาของบิล */}
    <header className="pbd-panel-head">
      <div className="pbd-panel-titlerow">
        <h2 id="pbd-panel-title">{bill ? (pendingShop ? 'บิลจาก LINE · ยังไม่รู้ร้าน' : form.supplier_name || bill.supplier_name) : 'กำลังโหลด…'}</h2>
        <button type="button" className="pbd-icon" aria-label="ปิดแผง (Esc)" title="ปิด (Esc)" onClick={onClose}><Icon name="close" /></button>
      </div>
      {bill && <p className="pbd-panel-sum">{amount ? <strong className="pbd-panel-amount">{amount} <small>บาท</small></strong> : <span className="pbd-panel-noamount">ยังไม่มียอด</span>}
        {panelDate(bill) && <span className="pbd-panel-date"> · {panelDate(bill)}</span>}</p>}
      {bill && <p className="pbd-panel-meta"><StatusTag row={bill} />{bill.status === 'saved' && <PayTag row={bill} today={today} />}<span className="pbd-muted">{panelMeta(bill)}</span></p>}
    </header>
    {error && <Toast status="error">{error}</Toast>}
    {leave && <div className="pbd-leave" role="alertdialog" aria-label="ยังไม่ได้บันทึก">
      <strong>ยังไม่ได้บันทึกที่แก้ในบิลนี้</strong>
      <div className="pbd-row">
        <button type="button" className="pbd-btn pbd-primary" autoFocus onClick={onStay}>แก้ต่อ</button>
        <button type="button" className="pbd-btn pbd-danger" onClick={onDiscard}>ทิ้งที่แก้</button>
      </div>
    </div>}
    {bill && <div className="pbd-panel-body">
      {bill.pages?.length > 0 ? <div className="pbd-photo">
        <div className="pbd-pages">{bill.pages.map(page => <DeskPage key={page.id} id={bill.id} page={page.page_no} />)}</div>
        <p className="pbd-muted pbd-photo-hint">กดที่รูปเพื่อเปิดรูปเต็ม</p></div>
        : <p className="pbd-muted">ไม่มีรูปบิล</p>}
      {gone && <p className="pbd-gone" role="note">บิลนี้ถูกลบแล้ว{bill.voided_by_name ? ` โดย ${bill.voided_by_name}` : ''}{sentLabel(bill.voided_at, today) ? ` ${sentLabel(bill.voided_at, today)}` : ''} · ดูได้อย่างเดียว กู้คืนได้ที่ "ที่ลบ"</p>}
      {(bill.warnings || []).length > 0 && <ul className="pb-warnings">{bill.warnings.filter(warning => warning.code !== 'NO_SHOP' || pendingShop)
        .map((warning, index) => <WarningItem key={index} warning={warning} selfId={bill.id} onOpenBill={onOpenBill} />)}</ul>}
      {/* ข้อมูลบิล: เรียงตามที่อ่านบิล ร้าน → วันที่|ยอด → เลขที่ → ที่ลงของ → หมายเหตุ */}
      {!gone && <div className="pbd-form">
        <h3 className="pbd-section-title pbd-wide">ข้อมูลบิล</h3>
        {paid && <p className="pbd-muted pbd-locked pbd-wide">จ่ายแล้ว: ร้าน วันที่บนบิล และยอดรวมแก้ไม่ได้ ถ้าต้องแก้ ให้ยกเลิกจ่ายก่อน</p>}
        <div className="pbd-field pbd-wide"><span>ร้าน</span>
          {paid ? <strong className="pbd-readonly">{bill.supplier_name}</strong>
            : pendingShop || shopOpen ? <div className="pbd-shop-pick">
              <ShopSearch autoFocus={shopOpen} reveal onPick={pickShop} onEscape={shopOpen ? keepShop : undefined} />
              {shopOpen && <button type="button" className="pbd-link" onClick={keepShop}>ไม่เปลี่ยน</button>}</div>
              : <div className="pbd-shop-row"><strong className="pbd-shop-name">{form.supplier_name}</strong>
                <button ref={shopButton} type="button" className="pbd-btn pbd-small" onClick={() => setShopOpen(true)}>เปลี่ยนร้าน</button></div>}
          {!paid && !pendingShop && shopChanged(form, bill) && <small className="pbd-changed">{shopWasText(bill)}
            {' '}<button type="button" className="pbd-link" onClick={() => setForm(current => restoreShop(current, bill))}>คืนร้านเดิม</button></small>}
          {!shopOpen && showCycle(form, bill) && <CycleBox compact key={bill.supplier_key} shopKey={bill.supplier_key} shopName={bill.supplier_name} cycle={cycles[bill.supplier_key] === 'month' ? 'month' : 'half'} onChanged={onCycle} onFail={onFail} />}</div>
        <label className="pbd-field"><span>วันที่บนบิล</span>
          <input type="date" min={minDate} max={today} value={form.doc_date || ''} readOnly={paid} onChange={event => setForm({ ...form, doc_date: event.target.value })} />
          {!paid && differs && pickable(differs.bill_date, today) && differs.bill_date !== form.doc_date
            && <button type="button" className="pbd-link" onClick={() => setForm({ ...form, doc_date: differs.bill_date })}>ใช้วันที่ตามบิล {thaiDay(differs.bill_date)}</button>}</label>
        <label className="pbd-field"><span>ยอดรวม (บาท)</span>
          <input className="pbd-money" inputMode="decimal" value={form.total} readOnly={paid} aria-invalid={moneyError(form.total) ? true : undefined}
            onChange={event => setForm({ ...form, total: event.target.value })} />
          {moneyError(form.total) && <small className="pbd-field-error" role="alert">{moneyError(form.total)}</small>}</label>
        <label className="pbd-field pbd-wide"><span>เลขที่บิล</span>
          <input maxLength={100} value={form.doc_ref} onChange={event => setForm({ ...form, doc_ref: event.target.value })} /></label>
        {/* ที่ลงของ (16 ธ.ค. 69): ไม่ล็อกตามเครื่องหมายจ่าย · ไม่ระบุก็บันทึกได้ · ค่าที่เลือกอยู่ขึ้นบนบรรทัดหัวข้อ */}
        {/* แบ่งหลายที่ (16 ธ.ค. 69): บิลเดียวของลงหลายที่ → แถวละที่พร้อมยอด รวมต้องเท่ายอดบิลจึงบันทึกได้ (จ่ายแล้วก็จัดใหม่ได้ แต่ต้องเท่ายอดที่ล็อก) */}
        {form.drop_split ? <div className="pbd-field pbd-wide"><SplitEditor form={form} lines={bill.lines} disabled={busy} onChange={setForm} /></div>
          : <div className="pbd-field pbd-wide pbd-dropfield"><span>ที่ลงของ: {drop.text && <strong className="pbd-drop-now">{drop.text}</strong>}
            {drop.rest && <span className="pbd-drop-none">{drop.text ? ' · ' : ''}{drop.rest}</span>}</span>
            <DeskDrop value={{ place: form.drop_place, section: form.drop_section }} onChange={next => setForm(current => ({ ...current, drop_place: next.place, drop_section: next.section }))} />
            <div className="pbd-row"><button type="button" className="pbd-btn pbd-small" onClick={() => setForm(current => startSplit(current))}>แบ่งหลายที่</button>
              {dropChanged(form) && <button type="button" className="pbd-link" onClick={() => setForm(current => restoreDrop(current))}>
                คืนค่าเดิม ({dropText({ drop_place: form.had_place, drop_section: form.had_section })})</button>}</div>
            {dropProblem(form) && <small className="pbd-field-error" role="alert">{dropProblem(form)}</small>}</div>}
        <label className="pbd-field pbd-wide"><span>หมายเหตุ</span>
          <textarea rows={2} maxLength={NOTE_MAX} value={form.note} placeholder="เช่น ยอดไม่ตรงบิล ของขาด 2 ลัง" onChange={event => setForm({ ...form, note: event.target.value })} /></label>
        <div className="pbd-chips pbd-wide" role="group" aria-label="ปุ่มลัดหมายเหตุ">
          {NOTE_SHORTCUTS.map(phrase => <button key={phrase} type="button" className="pbd-chip" aria-pressed={hasNote(form.note, phrase)}
            onClick={() => setForm({ ...form, note: toggleNote(form.note, phrase) })}>{phrase}</button>)}
        </div>
      </div>}
      {/* การจ่าย (15 ธ.ค. 69) อยู่หลังข้อมูลบิล (17 ธ.ค. 69): ดูรูป → ตรวจช่อง → ค่อยทำเครื่องหมายจ่าย · ยกเลิกจ่ายกดสองครั้ง */}
      {bill.status === 'saved' && <section className="pbd-paybox" aria-labelledby={`pbd-pay-title-${id}`}>
        <h3 id={`pbd-pay-title-${id}`} className="pbd-section-title pbd-pay-title">การจ่าย{!paid && <> <PayTag row={bill} today={today} /></>}</h3>
        {paid ? <div className="pbd-paid-box">
          <p className="pbd-paid-info">{paidInfo(bill, today)}</p>
          <div className="pbd-row">
            <button type="button" className="pbd-btn" disabled={busy} onClick={unpay}>{confirmUnpay ? 'กดอีกครั้งเพื่อยกเลิกจ่าย' : 'ยกเลิกจ่าย'}</button>
            {confirmUnpay && <button type="button" className="pbd-link" onClick={() => setConfirmUnpay(false)}>ไม่ยกเลิก</button>}
          </div>
        </div> : <>
          <PayFields stacked form={payForm} today={today} onChange={setPayForm} idPrefix={`pbd-pay-${id}`} />
          <div className="pbd-row">
            <button type="button" className="pbd-btn pbd-primary" disabled={busy || dirty || Boolean(payProblem)} onClick={markPaid}
              title="บันทึกว่าร้านจ่ายบิลนี้แล้ว (ระบบไม่ได้โอนเงินให้)">ทำเครื่องหมายจ่ายแล้ว</button>
            {dirty ? <span className="pbd-muted">บันทึกหรือทิ้งที่แก้ก่อน</span> : payProblem && <span className="pbd-muted">{payProblem}</span>}
          </div>
          <p className="pbd-muted pbd-pay-note">เป็นแค่บันทึกว่าจ่ายแล้ว ระบบไม่ได้โอนเงินให้</p>
        </>}
      </section>}
      {bill.lines?.length > 0 && <details className="pbd-lines"><summary>รายการในบิล ({bill.lines.length})</summary>
        <table><tbody>{bill.lines.map(line => <tr key={line.line_no}><td>{line.bill_text || '—'}</td><td className="pbd-num">{baht(line.amount)}</td></tr>)}</tbody></table>
      </details>}
      <details className="pbd-history" onToggle={toggleHistory}>
        <summary>ประวัติ</summary>
        {historyError ? <p className="pbd-muted" role="alert">{historyError}</p>
          : history === null ? <p className="pbd-muted">กำลังโหลด…</p>
            : history.length ? <ol className="pbd-history-list">{history.map(event => {
              const line = historyLine(event, today);
              return <li key={event.id}><time title={line.full}>{line.when}</time><span className="pbd-history-who">{line.who}</span><span>{line.what}</span>
                {line.reason && <span className="pbd-history-reason">{line.reason}</span>}</li>;
            })}</ol>
              : <p className="pbd-muted">ยังไม่มีประวัติ (บิลที่ทำก่อน 15 ธ.ค. 2569 ไม่มีบันทึก)</p>}
        <p className="pbd-muted pbd-history-pin">ทุกคนที่เข้าด้วย PIN บัญชีขึ้นชื่อเดียวกัน "บัญชี (PIN)"</p>
      </details>
      {/* แถบปุ่มล่าง (ติดล่างแผง): เหตุที่บันทึกไม่ได้อยู่ในแถบ เหนือปุ่ม · ลบบิลแยกไปขวาสุด ห่างจากปุ่มบันทึก */}
      {!gone && <div className="pbd-row pbd-panel-actions">
        {/* uxfix1: เหตุที่บันทึก/เก็บร่างไม่ได้ เรียงตามที่ควรแก้ก่อน — ที่ลงของครึ่งๆ และยอดผิดรูปแบบ (รวมยอดแถวแบ่งหลายที่) กันทั้งบันทึกและเก็บร่าง */}
        {!canSave(form) && <p className="pbd-muted pbd-save-reason" role="status">{pendingShop ? 'เลือกร้านก่อนบันทึก' : dropProblem(form) || amountProblem(form)
          || (splitSaveReason(form) && validDay(form.doc_date) && form.total.trim() ? splitSaveReason(form) : 'ใส่วันที่และยอดรวมก่อนบันทึก')}</p>}
        <button type="button" className="pbd-btn pbd-primary" disabled={busy || !canSave(form)} onClick={() => save('saved')} title="บันทึก (Ctrl/⌘ + Enter)">{busy ? 'กำลังทำ…' : 'บันทึก'}</button>
        <button type="button" className="pbd-btn" disabled={busy || paid || !draftOk(form) || !dirty && bill.status !== 'saved'} onClick={() => save('draft')}
          title={paid ? 'จ่ายแล้ว ยกเลิกจ่ายก่อน' : 'เก็บที่แก้ไว้ แต่ยังไม่นับเข้ายอด'}>{bill.status === 'saved' ? 'ย้ายกลับเป็นร่าง' : 'เก็บร่าง'}</button>
        {['none', 'failed'].includes(bill.ocr_status) && bill.pages?.length > 0 && <button type="button" className="pbd-btn" disabled={busy} onClick={readAgain}>ให้ AI อ่านใหม่</button>}
        <button type="button" className="pbd-btn pbd-danger pbd-delete" disabled={busy || paid} title={paid ? 'จ่ายแล้วลบไม่ได้ ยกเลิกจ่ายก่อน' : undefined} onClick={remove}>{confirmDelete ? 'กดอีกครั้งเพื่อลบ' : 'ลบบิล'}</button>
      </div>}
    </div>}
  </aside>;
}

// บิลที่ลบ (15 ธ.ค. 69): ลบล่าสุดก่อน ไม่ขึ้นกับช่วงวันที่/ตัวกรอง · กู้คืนทีละใบ หรือเลือกหลายใบ (ส่งทีละใบ แจ้งผลตามจริง)
function DeletedView({ today, onFail, onDone, onRestored }) {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  const [picked, setPicked] = useState(() => new Set());
  const [busy, setBusy] = useState(false);
  const [rev, setRev] = useState(0);
  useEffect(() => {
    let alive = true;
    payablesAPI.deleted().then(result => { if (alive) { setRows(result.items || []); setError(''); } })
      .catch(failure => { if (!alive) return; if (needsPin(failure)) onFail(failure); else { setRows([]); setError(message(failure)); } });
    return () => { alive = false; };
  }, [rev, onFail]);
  const reload = () => { setRows(null); setPicked(new Set()); setRev(current => current + 1); };
  const list = rows || [];
  const pickedRows = list.filter(row => picked.has(row.id));
  const allPicked = list.length > 0 && list.every(row => picked.has(row.id));
  const toggle = id => setPicked(current => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const restore = async targets => {
    setBusy(true); setError(''); onDone('');
    const tally = { saved: 0, draft: 0, left: 0 }; const failed = []; const retry = new Set(); let last = null;
    for (const [index, row] of targets.entries()) {
      let bill;
      try {
        bill = await payablesAPI.restore(row.id);
      } catch (failure) {
        if (needsPin(failure)) { tally.left = targets.length - index; targets.slice(index).forEach(item => retry.add(item.id)); onFail(failure); break; }
        failed.push(`#${row.id} ${row.supplier_name}: ${message(failure)}`); retry.add(row.id);
        continue;
      }
      last = bill;
      tally[bill?.status === 'saved' ? 'saved' : 'draft'] += 1;
      setRows(current => current && current.filter(item => item.id !== row.id));
    }
    setBusy(false); setPicked(retry);
    if (tally.saved + tally.draft) onRestored();
    onDone(targets.length === 1 && last ? restoreNote(last) : restoreReport({ ...tally, failed: failed.length }));
    if (failed.length) setError(`กู้คืนไม่สำเร็จ ${failed.length} ใบ: ${failed.join(' · ')}`);
  };
  return <div className="pbd-deleted">
    <div className="pbd-row pbd-deleted-bar">
      <span className="pbd-muted">บิลที่ลบ ลบล่าสุดก่อน (ไม่เกิน {DELETED_LIMIT} ใบ) · ไม่ขึ้นกับช่วงวันที่และตัวกรอง · กู้คืนแล้วบิลกลับไปอยู่ในรายบิล</span>
      <button type="button" className="pbd-link pbd-noprint" disabled={busy || rows === null} onClick={reload}>โหลดใหม่</button>
    </div>
    {pickedRows.length > 0 && <div className="pbd-row pbd-bulk pbd-noprint" role="group" aria-label="ทำกับบิลที่ลบที่เลือก">
      <strong>เลือก {pickedRows.length} ใบ</strong>
      <button type="button" className="pbd-btn pbd-primary" disabled={busy} onClick={() => restore(pickedRows)}>กู้คืนที่เลือก</button>
      <button type="button" className="pbd-link" disabled={busy} onClick={() => setPicked(new Set())}>ยกเลิกเลือก</button>
      {busy && <span className="sg-spinner" aria-hidden="true" />}
    </div>}
    {error && <Toast status="error" onDismiss={() => setError('')}>{error}</Toast>}
    {rows === null ? <p className="pbd-muted">กำลังโหลด…</p> : <div className="pbd-table-wrap"><table className="pbd-table">
      <thead><tr>
        <th className="pbd-check"><input type="checkbox" aria-label="เลือกบิลที่ลบทั้งหมด" checked={allPicked} disabled={!list.length || busy} onChange={() => setPicked(allPicked ? new Set() : new Set(list.map(row => row.id)))} /></th>
        <th>วันที่บนบิล</th><th>ร้าน</th><th>เลขที่บิล</th><th className="pbd-num">ยอดรวม</th><th>ลบเมื่อ</th><th>ลบโดย</th><th className="pbd-noprint"><span className="sr-only">กู้คืน</span></th>
      </tr></thead>
      <tbody>
        {list.map(row => <tr key={row.id} data-picked={picked.has(row.id) || undefined}>
          <td className="pbd-check"><input type="checkbox" aria-label={`เลือกบิลที่ลบ ${row.supplier_name} ${thaiDay(row.doc_date)}`} checked={picked.has(row.id)} disabled={busy} onChange={() => toggle(row.id)} /></td>
          <td className="pbd-date">{thaiDay(row.doc_date)}</td>
          <td>{row.supplier_name}{row.source === 'line' && <span className="pbd-src">LINE</span>}{row.is_test === true && <span className="pbd-src pbd-test">ทดสอบ</span>}</td>
          <td className="pbd-ref">{row.doc_ref ? <span>{row.doc_ref}</span> : <span className="pbd-muted">—</span>}</td>
          <td className="pbd-num">{row.total == null ? <span className="pbd-muted">—</span> : baht(row.total)}</td>
          <td className="pbd-date" title={sentFull(row.voided_at)}>{deletedWhen(row, today)}</td>
          <td className="pbd-by">{deletedBy(row)}</td>
          <td className="pbd-noprint"><button type="button" className="pbd-btn" disabled={busy} onClick={() => restore([row])}>กู้คืน</button></td>
        </tr>)}
        {!list.length && <tr><td colSpan={8} className="pbd-empty">ไม่มีบิลที่ลบ</td></tr>}
      </tbody>
    </table></div>}
  </div>;
}

// เพิ่มบิลจากไฟล์ในเครื่อง: เลือกร้าน + วันที่ + รูปหลายไฟล์ (1 ไฟล์ = 1 บิล) → ส่ง แล้วให้ AI อ่านโดยใช้วันที่ที่ระบุ
function UploadBox({ today, onClose, onDone, onFail }) {
  const [shop, setShop] = useState(null);
  const [date, setDate] = useState('');
  const [files, setFiles] = useState([]);
  const [progress, setProgress] = useState(null);
  const [error, setError] = useState('');
  const dialog = useRef(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  const ready = shop && pickable(date, today) && files.length > 0 && !progress;
  const send = async () => {
    setError(''); let sent = 0, unread = 0; const failed = []; const sentIds = new Set();
    for (const [index, file] of files.entries()) {
      setProgress({ at: index + 1, of: files.length });
      let created = null;
      try {
        const image = await compressImage(file);
        created = await payablesAPI.create(shop.supplier_key, date);
        await payablesAPI.uploadPage(created.id, 1, image.dataUrl);
        // รูปขึ้นแล้ว = บิลอยู่ในรายการแล้ว; ขออ่านไม่สำเร็จ ลองอีกครั้งเดียว แล้วนับเป็น "ยังไม่ได้เข้าคิวอ่าน" (กด "ให้ AI อ่านใหม่" ในบิลได้)
        sent += 1; sentIds.add(created.id);
        try { await payablesAPI.read(created.id, { keep_date: true, auto_save: true }); }
        catch (first) {
          if (needsPin(first)) throw first;
          await sleep(1500);
          try { await payablesAPI.read(created.id, { keep_date: true, auto_save: true }); } catch (second) { if (needsPin(second)) throw second; unread += 1; }
        }
      } catch (failure) {
        if (needsPin(failure)) { onFail(failure); return; }
        if (created && !sentIds.has(created.id)) await payablesAPI.remove(created.id).catch(() => {});
        failed.push(`${file.name}: ${message(failure)}`);
      }
    }
    setProgress(null);
    if (failed.length) { setError(`ส่งไม่สำเร็จ ${failed.length} ไฟล์ — ${failed.join(' · ')}`); setFiles([]); if (sent) onDone(uploadNote(sent, unread), false); return; }
    onDone(uploadNote(sent, unread), true);
  };
  return <dialog ref={dialog} className="pbd-dialog" aria-labelledby="pbd-upload-title" onCancel={event => { event.preventDefault(); if (!progress) onClose(); }}>
    <h2 id="pbd-upload-title">เพิ่มบิลจากไฟล์</h2>
    <p className="pbd-muted">1 ไฟล์ = 1 บิล · ส่งแล้ว AI บน iMac อ่านยอดให้ และใช้วันที่ที่เลือกที่นี่</p>
    <div className="pbd-field"><span>1. ร้าน</span>
      {shop ? <div className="pbd-row"><strong>{shop.name}</strong><button type="button" className="pbd-link" onClick={() => setShop(null)}>เปลี่ยน</button></div>
        : <ShopSearch autoFocus onPick={setShop} />}</div>
    <label className="pbd-field"><span>2. วันที่บนบิล</span>
      <input type="date" min={addDays(today, -MAX_BACK_DAYS)} max={today} value={date} onChange={event => setDate(event.target.value)} /></label>
    <label className="pbd-field"><span>3. รูปบิล (เลือกได้หลายไฟล์)</span>
      <input type="file" accept="image/*" multiple onChange={event => setFiles([...event.target.files])} /></label>
    {files.length > 0 && <p className="pbd-muted">{files.length} ไฟล์</p>}
    {progress && <p role="status"><span className="sg-spinner" aria-hidden="true" /> กำลังส่ง {progress.at}/{progress.of}</p>}
    {error && <Toast status="error">{error}</Toast>}
    <div className="pbd-row pbd-end">
      <button type="button" className="pbd-btn" disabled={Boolean(progress)} onClick={onClose}>ปิด</button>
      <button type="button" className="pbd-btn pbd-primary" disabled={!ready} onClick={send}>ส่ง {files.length || ''} บิล</button>
    </div>
  </dialog>;
}

// ตั้งค่าร้าน (เจ้าของ 16 ธ.ค. 2569 "หน้าตั้งค่าซัพพลายเออยู่ไหน"): หน้าต่างรายชื่อร้าน + รอบวางบิล · สลับด้วยปุ่มเดียวกับแผงขวา (กดสองครั้ง)
// เปลี่ยนแล้ว: โหลดรายการในหน้าต่างนี้ใหม่ และบอกหน้าหลัก (onChanged) ให้โหลดรอบ/ตาราง/แผงขวาใหม่ด้วย
function ShopSettingsBox({ onClose, onChanged, onFail }) {
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState('all');
  const [catalog, setCatalog] = useState(null);
  const [cycles, setCycles] = useState(null);
  const [tick, setTick] = useState(0);
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState('');
  const dialog = useRef(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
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
  const changed = text => { setProblem(''); setNote(text); setTick(value => value + 1); onChanged(text); };
  const ready = catalog && cycles;
  const rows = ready ? settingsRows({ catalog, cycles, q, filter }) : [];
  return <dialog ref={dialog} className="pbd-dialog pbd-settings" aria-labelledby="pbd-settings-title" onCancel={event => { event.preventDefault(); onClose(); }}>
    <h2 id="pbd-settings-title">ตั้งค่าร้าน</h2>
    <p className="pbd-muted">รอบวางบิลของแต่ละร้าน · {CYCLE_LABEL.half} ({CYCLE_HINT.half}) หรือ {CYCLE_LABEL.month} ({CYCLE_HINT.month})</p>
    <div className="pbd-row">
      <div className="pbd-row" role="group" aria-label="แสดง">
        {SETTINGS_FILTERS.map(item => <button key={item.value} type="button" className="pbd-chip" aria-pressed={filter === item.value} onClick={() => setFilter(item.value)}>
          {item.value === 'month' ? `${item.label} (${cycles ? monthlyCount(cycles) : '…'})` : item.label}</button>)}
      </div>
      <input type="search" className="pbd-search" maxLength={100} value={q} placeholder="ค้นหาชื่อร้านหรือรหัสซัพ" aria-label="ค้นหาร้าน" onChange={event => setQ(event.target.value)} />
    </div>
    {note && <Toast onDismiss={() => setNote('')}>{note}</Toast>}
    {problem && <Toast status="error" onDismiss={() => setProblem('')}>{problem}</Toast>}
    {!ready && !problem && <p role="status"><span className="sg-spinner" aria-hidden="true" /> กำลังโหลดร้าน…</p>}
    {ready && <div className="pbd-settings-list">
      {!rows.length && <p className="pbd-muted">{filter === 'month' ? (q.trim() ? 'ไม่พบร้านเดือนละครั้งที่ตรงกับคำค้น' : 'ยังไม่มีร้านวางบิลเดือนละครั้ง') : 'ไม่พบร้าน'}</p>}
      {rows.length > 0 && <table className="pbd-table"><thead><tr><th>ร้าน</th><th>รหัส</th><th>รอบวางบิล</th></tr></thead>
        <tbody>{rows.map(row => <tr key={row.supplier_key} data-cycle={row.cycle}>
          <td><strong>{row.name}</strong>{row.inactive && <small className="pbd-muted"> · ปิดใช้ในระบบสั่งของ</small>}
            {row.set && <small className="pbd-muted pbd-settings-by">{setByText(row)}</small>}</td>
          <td>{row.code || '—'}</td>
          <td><CycleBox shopKey={row.supplier_key} shopName={row.name} cycle={row.cycle} onChanged={changed} onFail={failed} /></td>
        </tr>)}</tbody></table>}
    </div>}
    <div className="pbd-row pbd-end"><button type="button" className="pbd-btn" onClick={onClose}>ปิด</button></div>
  </dialog>;
}

export function PayablesDesk() {
  const today = bangkokToday();
  const navigate = useNavigate();
  const [authed, setAuthed] = useState(() => !!payablesSession.get());
  const [theme, changeTheme, themeValue] = usePayablesTheme();
  const [settings, setSettings] = useState(false); // หน้าต่างตั้งค่าร้าน
  // มุมมองที่จำไว้จากครั้งก่อน (อ่านครั้งเดียวตอนเปิดหน้า; อ่านไม่ได้ = ค่าเริ่มต้น)
  const [saved] = useState(() => { try { return readView(window.localStorage.getItem(VIEW_KEY), today); } catch { return readView(null, today); } });
  const [preset, setPreset] = useState(saved.preset);
  const [range, setRange] = useState(saved.range);
  // rows ของช่วง/ร้านที่ขอล่าสุดเท่านั้น: รายการที่โหลดไว้ของช่วงหรือร้านอื่น (loadedKey ไม่ตรง) ไม่แสดง ขึ้น "กำลังโหลด…" แทน
  const [loadedRows, setRows] = useState(null);
  const [loadedKey, setLoadedKey] = useState('');
  const [knownShops, setKnownShops] = useState([]); // ร้านที่เคยเห็นในรายการ: ใช้เลือกร้านอื่นตอนดูทั้งปีของร้านเดียว
  // ทะเบียนร้าน (GET /suppliers ตัวเดียวกับช่องค้นร้านในแผง) โหลดครั้งเดียวเมื่อเข้าช่วงยาวครั้งแรก · null = ยังไม่โหลด · โหลดไม่ได้ = [] ใช้ร้านที่เคยเห็นแทน
  const [catalog, setCatalog] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const [filters, setFilters] = useState(saved.filters);
  const [sort, setSort] = useState(saved.sort);
  const [view, setView] = useState(saved.view);
  const [picked, setPicked] = useState(() => new Set());
  const [activeId, setActiveId] = useState(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [confirmBulk, setConfirmBulk] = useState(false);
  const [bulkEditing, setBulkEditing] = useState(false);
  const [bulkPaying, setBulkPaying] = useState(false);
  const [confirmUnpay, setConfirmUnpay] = useState(false);
  const [panelRev, setPanelRev] = useState(0); // แก้หลายใบโดนบิลที่เปิดอยู่: เปลี่ยน key ให้แผงโหลดบิลใหม่
  const [upload, setUpload] = useState(false);
  // รอบวางบิลของร้าน (16 ธ.ค. 69): { รหัสร้าน: 'month' | 'half' } โหลดครั้งเดียว แล้วโหลดใหม่หลังเปลี่ยน · รอบ (GET /round) ล่าสุดที่โหลด
  const [cycles, setCycles] = useState({});
  const [roundData, setRoundData] = useState(null);
  // session ทดสอบของ Claude (เจ้าของสั่ง 15 ธ.ค. 2569): ป้ายในหัวหน้า + ป้ายบิลทดสอบ — คนที่เข้าด้วย PIN/บัญชีไม่เห็นอะไรเพิ่ม และไม่มีปุ่ม/ลิงก์เข้า
  // ผูกคำตอบกับ session ที่ถาม: ออก/เข้าใหม่ด้วย PIN ป้ายหายทันทีโดยไม่ต้องรอคำตอบใหม่
  const [who, setWho] = useState({ token: '', agent: false });
  useEffect(() => {
    if (!authed) return undefined;
    const token = payablesSession.get();
    let alive = true;
    payablesAPI.whoami().then(me => { if (alive) setWho({ token, agent: me?.agent === true }); }).catch(() => { if (alive) setWho({ token, agent: false }); });
    return () => { alive = false; };
  }, [authed]);
  const agent = authed && who.agent && who.token === payablesSession.get();
  // เหตุผลที่ Claude แก้บิลจริง (16 ธ.ค. 2569): ช่องนี้มีเฉพาะโหมด Claude · API ส่งเป็น header เฉพาะคำขอเขียนของ token ที่ยืนยันแล้วว่าเป็น Claude
  // server ตอบว่าต้องมีเหตุผล = ข้อความผิดพลาดขึ้นตามปกติ และพาไปที่ช่องนี้
  const [reason, setReason] = useState(() => payablesAgent.reason());
  const reasonRef = useRef(null);
  useEffect(() => { payablesAgent.set(agent ? who.token : ''); return () => payablesAgent.set(''); }, [agent, who.token]);
  useEffect(() => { payablesAgent.onReasonMissing(() => reasonRef.current?.focus()); return () => payablesAgent.onReasonMissing(null); }, []);
  useEffect(() => {
    const text = viewToStore({ preset, range, filters, sort, view });
    if (!text) return;
    try { window.localStorage.setItem(VIEW_KEY, text); } catch { /* เก็บไม่ได้ (โหมดส่วนตัว/เต็ม) ก็ใช้หน้าได้ตามปกติ */ }
  }, [preset, range, filters, sort, view]);
  // บิลที่เปิดอยู่มีที่แก้ค้าง: จะเปลี่ยนบิล/ปิดแผง ต้องถามก่อน (leave = { to: บิลถัดไป หรือ null = ปิดแผง })
  const dirtyRef = useRef(false);
  const [leave, setLeave] = useState(null);
  const onDirty = useCallback(value => { dirtyRef.current = value; if (!value) setLeave(null); }, []);
  const activeRef = useRef(null);
  useEffect(() => { activeRef.current = activeId; }, [activeId]);
  const openBill = useCallback(id => {
    if (activeRef.current === id) return;
    if (activeRef.current && dirtyRef.current) { setLeave({ to: id }); return; }
    setActiveId(id);
  }, []);
  const discard = () => { dirtyRef.current = false; setActiveId(leave?.to ?? null); setLeave(null); };
  useEffect(() => {
    const warn = event => { if (dirtyRef.current) { event.preventDefault(); event.returnValue = ''; } };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);

  const fail = useCallback(failure => {
    if (needsPin(failure)) { payablesSession.clear(); setAuthed(false); return; }
    setError(message(failure));
  }, []);
  // ช่วงเกิน 62 วันใช้ได้เฉพาะร้านจริงร้านเดียว (โหลดเฉพาะร้านนั้นจาก server) · ไม่มีร้าน = ขึ้นข้อความเตือนแทนตาราง
  const badRange = rangeError(range.from, range.to, filters.shop);
  const longShop = longRangeShop(range, filters.shop);
  // "รอบนี้"/"รอบก่อน" = รอบตามรอบวางบิลของร้าน (server คิด) · ช่วงอื่น = ช่วงวันที่ธรรมดาเหมือนเดิม
  const roundKey = roundKeyOf(preset, range, today);
  const queryKey = `${roundKey}|${range.from}|${range.to}|${longShop}`;
  const rows = loadedKey === queryKey ? loadedRows : null;
  const loadSeq = useRef(0);
  const load = useCallback(async () => {
    const seq = ++loadSeq.current; // เปลี่ยนช่วง/ร้านเร็วๆ: คำตอบของช่วงเก่าที่มาช้ากว่า ไม่ทับช่วงใหม่
    if (rangeError(range.from, range.to, longShop)) { setRows(null); return; }
    setLoading(true);
    try {
      const round = roundKey && !longShop ? await payablesAPI.round(roundKey) : null;
      const items = round ? round.items : (await payablesAPI.bills(listQuery(range, longShop))).items;
      if (seq === loadSeq.current) { setRows(items); setRoundData(round); setError(''); }
      if (seq === loadSeq.current) { setLoadedKey(`${roundKey}|${range.from}|${range.to}|${longShop}`); setKnownShops(current => mergeShops(current, shopOptions(items))); }
    } catch (failure) { if (seq === loadSeq.current) fail(failure); } finally { if (seq === loadSeq.current) setLoading(false); }
  }, [range, roundKey, longShop, fail]);
  const loadCycles = useCallback(() => payablesAPI.cycles()
    .then(result => setCycles(Object.fromEntries((result?.items || []).map(item => [item.supplier_key, item.cycle]))))
    .catch(failure => { if (needsPin(failure)) fail(failure); }), [fail]);
  useEffect(() => { if (authed) loadCycles(); }, [authed, loadCycles]);
  const cycleChanged = useCallback(note => { setDone(note); loadCycles(); load(); }, [loadCycles, load]);
  const notice = rows && roundKey ? roundNotice(roundData, presetRound(preset, today)) : '';
  useEffect(() => { if (authed) load(); }, [authed, load]);
  // บิลที่ AI ยังอ่าน: โหลดใหม่ทุก 10 วิจนเสร็จ
  const anyReading = Boolean(rows?.some(row => deskStatus(row) === 'reading'));
  useEffect(() => {
    if (!authed || !anyReading) return undefined;
    const timer = setTimeout(load, 10000);
    return () => clearTimeout(timer);
  }, [authed, anyReading, rows, load]);

  // ตัวกรองที่ลงของ: บิลแบ่งหลายที่นับเฉพาะส่วนของที่ที่กรอง (drop_amount) ในยอดรวม/ร้าน/ค้างจ่าย
  const filtered = useMemo(() => sortRows(withPortions(filterRows(rows || [], filters), filters), sort), [rows, filters, sort]);
  const portions = hasPortions(filtered);
  const totals = useMemo(() => deskTotals(filtered), [filtered]);
  const pays = useMemo(() => payTotals(filtered), [filtered]);
  const shops = useMemo(() => shopSummary(withPortions(filterRows(rows || [], { ...filters, shop: '' }), filters)), [rows, filters]);
  // ช่วงยาว (ดูทั้งปีของร้านเดียว หรือล้างร้านจนขึ้นข้อความเตือน): ตัวเลือกร้าน = ทะเบียนร้าน + ร้านที่เคยเห็น (เลือกแล้วโหลดปีของร้านนั้น)
  // ช่วงปกติ: ร้านในรายการที่โหลด พร้อมจำนวน เหมือนเดิม
  const longMode = longRange(range);
  useEffect(() => {
    if (!authed || !longMode || catalog !== null) return undefined;
    let alive = true;
    payablesAPI.suppliers('').then(result => { if (alive) setCatalog(catalogShops(result)); })
      .catch(failure => { if (!alive) return; if (needsPin(failure)) { fail(failure); return; } setCatalog([]); }); // PIN หมด = ใส่ PIN ใหม่แล้วลองอีกครั้ง
    return () => { alive = false; };
  }, [authed, longMode, catalog, fail]);
  const shopList = useMemo(() => (longMode ? mergeShops(mergeShops(catalog || [], knownShops), shopOptions(rows || [])) : shopOptions(rows || [])),
    [rows, longMode, knownShops, catalog]);
  const pickedRows = filtered.filter(row => picked.has(row.id));
  const savable = pickedRows.filter(bulkSavable);
  // uxfix1 (H03): ใบที่ไม่บันทึกแบบหลายใบ (มีคำเตือน/ยังไม่ครบ/AI ยังอ่าน) บอกก่อนกด — ใบที่บันทึกอยู่แล้วไม่ต้องบอก
  const skipNote = bulkSkipText(bulkSaveSkips(pickedRows), { saved: false });
  const pickedSum = pickedTotal(pickedRows);
  const pickedPaid = pickedRows.filter(isPaid);
  const warned = useMemo(() => warnCounts(filterRows(rows || [], { ...filters, warn: 'all' })), [rows, filters]);
  useEffect(() => { setConfirmBulk(false); setConfirmUnpay(false); if (!picked.size) { setBulkEditing(false); setBulkPaying(false); } }, [picked]);

  const choosePreset = value => { setPreset(value); setRange(presetRange(value, today)); setPicked(new Set()); };
  const setDay = (key, value) => { setPreset('custom'); setRange(current => ({ ...current, [key]: value })); setPicked(new Set()); };
  const onSort = field => setSort(current => ({ key: field, dir: current.key === field && current.dir === 'desc' ? 'asc' : current.key === field ? 'desc' : firstDir(field) }));
  const toggle = id => setPicked(current => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const allPicked = filtered.length > 0 && filtered.every(row => picked.has(row.id));
  const toggleAll = () => setPicked(allPicked ? new Set() : new Set(filtered.map(row => row.id)));

  const changed = useCallback((bill, note) => {
    setRows(current => current && current.map(row => row.id === bill.id ? mergeBill(row, bill) : row));
    if (note) setDone(note);
  }, []);
  const removed = useCallback(id => {
    setRows(current => current && current.filter(row => row.id !== id));
    setPicked(current => { const next = new Set(current); next.delete(id); return next; });
    setActiveId(null); setDone('ลบบิลแล้ว · กู้คืนได้ที่ "ที่ลบ"');
  }, []);

  const bulk = async action => {
    if (action === 'remove' && !confirmBulk) { setConfirmBulk(true); return; }
    // จ่ายแล้วลบไม่ได้ (server ปฏิเสธ) → ข้ามและบอกเหตุผล ไม่ส่งไปให้ล้มทีละใบ
    const targets = action === 'save' ? savable : pickedRows.filter(row => !isPaid(row));
    const paidSkipped = action === 'remove' ? pickedRows.length - targets.length : 0;
    setBulkBusy(true); setError(''); setDone('');
    let ok = 0; const failed = [];
    for (const row of targets) {
      try {
        if (action === 'save') changed(await payablesAPI.update(row.id, { status: 'saved' }));
        else { await payablesAPI.remove(row.id); setRows(current => current && current.filter(item => item.id !== row.id)); }
        ok += 1;
      } catch (failure) {
        if (needsPin(failure)) { fail(failure); break; }
        failed.push(`#${row.id} ${message(failure)}`);
      }
    }
    setBulkBusy(false); setPicked(new Set()); setConfirmBulk(false);
    if (action === 'remove' && targets.some(row => row.id === activeId)) setActiveId(null);
    const skipped = action === 'save' ? bulkSkipText(bulkSaveSkips(pickedRows)) : ''; // แยกเหตุ: มีคำเตือน / ยังไม่ครบ / AI ยังอ่าน / บันทึกอยู่แล้ว
    setDone(`${action === 'save' ? 'บันทึก' : 'ลบ'}แล้ว ${ok} ใบ${skipped ? ` · ${skipped}` : ''}${paidSkipped ? ` · ข้าม ${paidSkipped} ใบที่จ่ายแล้ว (ยกเลิกจ่ายก่อนจึงลบได้)` : ''}${action === 'remove' && ok ? ' · กู้คืนได้ที่ "ที่ลบ"' : ''}`);
    if (failed.length) setError(`ทำไม่สำเร็จ ${failed.length} ใบ: ${failed.join(' · ')}`);
  };

  // แก้หลายใบ: ทีละใบ อ่านบิลล่าสุดก่อนทุกใบ (หมายเหตุต่อท้ายของล่าสุด และข้ามใบที่ AI เพิ่งเริ่มอ่าน) แล้วส่งเฉพาะช่องที่เลือก
  const bulkEdit = async edit => {
    const targets = pickedRows;
    if (activeId && dirtyRef.current && targets.some(row => row.id === activeId)) { setError('บิลที่เปิดอยู่ยังไม่ได้บันทึก บันทึกหรือทิ้งที่แก้ก่อน แล้วค่อยแก้หลายใบ'); return; }
    setBulkBusy(true); setError(''); setDone('');
    const tally = { ok: 0, reading: 0, same: 0, full: 0, paid: 0, gone: 0 }; const failed = []; const retry = new Set(); let left = 0;
    for (const [index, row] of targets.entries()) {
      if (deskStatus(row) === 'reading') { tally.reading += 1; continue; }
      try {
        const fresh = await payablesAPI.get(row.id);
        const step = bulkEditStep(fresh, edit);
        if (step.skip === 'gone') { setRows(current => current && current.filter(item => item.id !== row.id)); tally.gone += 1; continue; }
        changed(fresh);
        if (step.skip) { tally[step.skip] += 1; continue; }
        changed(await payablesAPI.update(row.id, step.body));
        tally.ok += 1;
      } catch (failure) {
        if (needsPin(failure)) { left = targets.length - index; targets.slice(index).forEach(item => retry.add(item.id)); fail(failure); break; }
        failed.push(`#${row.id} ${row.supplier_name}: ${message(failure)}`); retry.add(row.id);
      }
    }
    setBulkBusy(false);
    setPicked(retry); // ใบที่ยังไม่สำเร็จเลือกค้างไว้ ลองใหม่ได้ทันที
    if (!retry.size) setBulkEditing(false);
    if (activeId && targets.some(row => row.id === activeId) && !dirtyRef.current) setPanelRev(current => current + 1);
    setDone(bulkEditReport({ ...tally, failed: failed.length, left }));
    if (failed.length) setError(`แก้ไม่สำเร็จ ${failed.length} ใบ: ${failed.join(' · ')}`);
  };

  // ทำเครื่องหมายจ่ายแล้วหลายใบ: ทีละใบ อ่านบิลล่าสุดก่อน ข้ามใบที่ยังไม่บันทึก/จ่ายแล้ว/AI กำลังอ่าน/ถูกลบ · ใบที่ไม่สำเร็จเลือกค้างไว้
  const bulkPay = async form => {
    const targets = pickedRows;
    if (activeId && dirtyRef.current && targets.some(row => row.id === activeId)) { setError('บิลที่เปิดอยู่ยังไม่ได้บันทึก บันทึกหรือทิ้งที่แก้ก่อน แล้วค่อยทำเครื่องหมายจ่าย'); return; }
    setBulkBusy(true); setError(''); setDone('');
    const tally = { ok: 0, draft: 0, paid: 0, reading: 0, gone: 0 }; const failed = []; const retry = new Set(); let left = 0;
    for (const [index, row] of targets.entries()) {
      try {
        const fresh = await payablesAPI.get(row.id);
        const skip = payStep(fresh);
        if (skip === 'gone') { setRows(current => current && current.filter(item => item.id !== row.id)); tally.gone += 1; continue; }
        changed(fresh);
        if (skip) { tally[skip] += 1; continue; }
        changed(await payablesAPI.pay(row.id, payBody(form)));
        tally.ok += 1;
      } catch (failure) {
        if (needsPin(failure)) { left = targets.length - index; targets.slice(index).forEach(item => retry.add(item.id)); fail(failure); break; }
        failed.push(`#${row.id} ${row.supplier_name}: ${message(failure)}`); retry.add(row.id);
      }
    }
    setBulkBusy(false);
    setPicked(retry);
    if (!retry.size) setBulkPaying(false);
    if (activeId && targets.some(row => row.id === activeId) && !dirtyRef.current) setPanelRev(current => current + 1);
    setDone(bulkPayReport({ ...tally, failed: failed.length, left }));
    if (failed.length) setError(`ทำเครื่องหมายจ่ายไม่สำเร็จ ${failed.length} ใบ: ${failed.join(' · ')}`);
  };
  // ยกเลิกจ่ายหลายใบ (เฉพาะใบที่จ่ายแล้ว) · กดสองครั้ง
  const bulkUnpay = async () => {
    if (!confirmUnpay) { setConfirmUnpay(true); return; }
    const targets = pickedPaid;
    setBulkBusy(true); setError(''); setDone(''); setConfirmUnpay(false);
    let ok = 0, left = 0; const failed = []; const retry = new Set();
    for (const [index, row] of targets.entries()) {
      try { changed(await payablesAPI.unpay(row.id)); ok += 1; } catch (failure) {
        if (needsPin(failure)) { left = targets.length - index; targets.slice(index).forEach(item => retry.add(item.id)); fail(failure); break; }
        failed.push(`#${row.id} ${row.supplier_name}: ${message(failure)}`); retry.add(row.id);
      }
    }
    setBulkBusy(false);
    setPicked(retry);
    if (activeId && targets.some(row => row.id === activeId) && !dirtyRef.current) setPanelRev(current => current + 1);
    setDone(unpayReport({ ok, failed: failed.length, left }));
    if (failed.length) setError(`ยกเลิกจ่ายไม่สำเร็จ ${failed.length} ใบ: ${failed.join(' · ')}`);
  };

  const exportCsv = () => {
    const blob = new Blob([toCsv(filtered, { portion: filters.place !== 'all' && filters.place !== 'none' })], { type: 'text/csv;charset=utf-8' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob); link.download = csvName(range.from, range.to, longShop ? shopList.find(shop => shop.key === longShop)?.name || '' : '');
    document.body.appendChild(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  };

  // คีย์ลัด: ↑/↓ เลื่อนบิลที่เปิด, Esc ปิดแผง, / ไปช่องค้นหา (ไม่ทำงานตอนพิมพ์ในช่อง)
  const searchRef = useRef(null);
  const keys = useRef(null);
  useEffect(() => { keys.current = event => {
    const typing = event.target.closest?.('input, textarea, select, dialog');
    if (event.key === 'Escape' && activeId && !event.target.closest?.('dialog')) { openBill(null); return; }
    if (typing) return;
    if (event.key === '/') { event.preventDefault(); searchRef.current?.focus(); return; }
    if (view !== 'bills' || !filtered.length || !['ArrowDown', 'ArrowUp', 'j', 'k'].includes(event.key)) return;
    event.preventDefault();
    const index = filtered.findIndex(row => row.id === activeId);
    const step = event.key === 'ArrowDown' || event.key === 'j' ? 1 : -1;
    const next = filtered[Math.max(0, Math.min(filtered.length - 1, index < 0 ? 0 : index + step))];
    openBill(next.id);
    document.getElementById(`pbd-row-${next.id}`)?.scrollIntoView({ block: 'nearest' });
  }; });
  useEffect(() => {
    const handler = event => keys.current(event);
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  // แผงบิลติดจอ (17 ธ.ค. 69 รอบ 2): วัดความสูงแถบบนจริง (ปุ่มตกบรรทัดเมื่อจอแคบ) ใส่ --pbd-top-h ให้แผงเริ่มใต้แถบพอดี
  const pageRef = useRef(null);
  const topRef = useRef(null);
  useEffect(() => {
    const page = pageRef.current, top = topRef.current;
    if (!page || !top || typeof ResizeObserver === 'undefined') return undefined;
    const write = () => page.style.setProperty('--pbd-top-h', `${Math.ceil(top.getBoundingClientRect().height)}px`);
    write();
    const observer = new ResizeObserver(write);
    observer.observe(top);
    return () => observer.disconnect();
  }, [authed]);

  if (!authed) return <div className="solao pbd" data-theme={themeValue} lang="th"><div className="pbd-pin-theme"><ThemeButton theme={theme} onChange={changeTheme} /></div><main className="pbd-main"><DeskPin onDone={() => { setAuthed(true); setError(''); }} onBack={() => navigate('/login')} /></main></div>;

  // print-document = กติกาพิมพ์กลางของแอป (index.css): เดิมหน้านี้ไม่มี จึงพิมพ์ออกมาเป็นหน้าว่าง (uxfix1 H11) · ส่วนที่ไม่ต้องพิมพ์ซ่อนใน payables-desk.css
  return <div className="solao pbd print-document" lang="th" data-theme={themeValue} data-panel={activeId ? 'open' : undefined} ref={pageRef}>
    <header ref={topRef} className="pbd-top">
      <div className="pbd-title"><span className="rc-brand">SOLAO</span><h1>วางบิลเจ้าหนี้ <small>แบบคอม</small></h1>
        {agent && <span className="pbd-agent" role="status">โหมดทดสอบ · Claude</span>}
        {agent && <label className="pbd-agent-reason">เหตุผลที่แก้บิลจริง
          <input ref={reasonRef} type="text" maxLength={AGENT_REASON_MAX} value={reason} placeholder="เช่น ทดสอบแก้ยอดตามที่เจ้าของสั่ง" aria-describedby="pbd-agent-reason-hint"
            onChange={event => { setReason(event.target.value); payablesAgent.setReason(event.target.value); }} />
          <small id="pbd-agent-reason-hint" className="pbd-muted">{reasonReady(reason) ? 'ส่งไปกับทุกการแก้บิลจริง และขึ้นในประวัติบิล' : 'ต้องมีอย่างน้อย 3 ตัว จึงแก้บิลจริงได้'}</small>
        </label>}</div>
      <div className="pbd-row">
        <button type="button" className="pbd-btn pbd-primary" onClick={() => { setDone(''); setUpload(true); }}><Icon name="plus" />เพิ่มบิลจากไฟล์</button>
        <button type="button" className="pbd-btn" disabled={!filtered.length || view === 'deleted'} onClick={exportCsv}><Icon name="receipt" />ส่งออก CSV</button>
        <button type="button" className="pbd-btn" onClick={() => window.print()}>พิมพ์</button>
        <button type="button" className="pbd-btn" disabled={loading} onClick={() => { setDone(''); load(); }}><Icon name="retry" />{loading ? 'กำลังโหลด…' : 'โหลดใหม่'}</button>
        <button type="button" className="pbd-btn" onClick={() => { setDone(''); setSettings(true); }}><Icon name="supplier" />ตั้งค่าร้าน</button>
        <a className="pbd-btn" href="/payables">แบบมือถือ</a>
        <ThemeButton theme={theme} onChange={changeTheme} className="pbd-btn" />
      </div>
    </header>

    {/* หน้า "ที่ลบ" ไม่ใช้ช่วงวันที่/ตัวกรอง/ยอดสรุป จึงซ่อนไว้ */}
    {view !== 'deleted' && <section className="pbd-filters" aria-label="ตัวกรอง">
      <div className="pbd-row" role="group" aria-label="ช่วงวันที่">
        {RANGE_PRESETS.map(item => <button key={item.value} type="button" className="pbd-chip" aria-pressed={preset === item.value} onClick={() => choosePreset(item.value)}
          disabled={item.needsShop && !SHOP_KEY_RE.test(filters.shop)} title={item.needsShop ? 'บิล 365 วันล่าสุดของร้านที่เลือก (เลือกร้านก่อน)' : undefined}>{item.label}</button>)}
        <label className="pbd-inline">ตั้งแต่<input type="date" value={range.from} max={today} onChange={event => setDay('from', event.target.value)} /></label>
        <label className="pbd-inline">ถึง<input type="date" value={range.to} onChange={event => setDay('to', event.target.value)} /></label>
        <span className="pbd-muted">{badRange || rangeLabel(range.from, range.to)}</span>
      </div>
      <div className="pbd-row">
        <input ref={searchRef} type="search" className="pbd-search" placeholder="ค้นหา ร้าน เลขที่บิล ยอด หมายเหตุ  ( / )" value={filters.q} onChange={event => setFilters({ ...filters, q: event.target.value })} aria-label="ค้นหา" />
        <select value={filters.shop} onChange={event => setFilters({ ...filters, shop: event.target.value })} aria-label="ร้าน">
          <option value="">{longMode ? 'ทุกร้าน (ดูได้ไม่เกิน 62 วัน)' : `ทุกร้าน (${shopList.length})`}</option>
          {shopList.map(shop => <option key={shop.key} value={shop.key}>{shop.name}</option>)}
          {filters.shop && !shopList.some(shop => shop.key === filters.shop) && <option value={filters.shop}>ร้านที่เลือกไว้ (ไม่มีบิลในช่วงนี้)</option>}
        </select>
        <div className="pbd-row" role="group" aria-label="สถานะ">
          {STATUS_FILTERS.map(item => <button key={item.value} type="button" className="pbd-chip" aria-pressed={filters.status === item.value} onClick={() => setFilters({ ...filters, status: item.value })}>{item.label}</button>)}
        </div>
        <select value={filters.source} onChange={event => setFilters({ ...filters, source: event.target.value })} aria-label="ช่องทาง">
          {SOURCE_FILTERS.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
        </select>
        <select value={filters.warn} onChange={event => setFilters({ ...filters, warn: event.target.value })} aria-label="คำเตือน">
          {WARN_FILTERS.map(item => <option key={item.value} value={item.value}>{item.label}{item.value !== 'all' ? ` (${warned[item.value]})` : ''}</option>)}
        </select>
        <select value={filters.pay} onChange={event => setFilters({ ...filters, pay: event.target.value })} aria-label="การจ่าย">
          {PAY_FILTERS.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
        </select>
        <select value={filters.place} onChange={event => setFilters({ ...filters, place: event.target.value, section: 'all' })} aria-label="ที่ลงของ">
          {PLACE_FILTERS.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
        </select>
        {sectionAllowed(filters.place) && <select value={filters.section} onChange={event => setFilters({ ...filters, section: event.target.value })} aria-label="ส่วน">
          {SECTION_FILTERS.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
        </select>}
        {filtersActive(filters) && <button type="button" className="pbd-link" onClick={() => setFilters({ ...EMPTY_FILTERS })}>ล้างตัวกรอง</button>}
      </div>
    </section>}

    {view !== 'deleted' && <section className="pbd-stats" aria-label="สรุป" aria-live="polite">
      <div><span>ยอดบันทึกแล้ว</span><strong>{baht(totals.savedTotal)}</strong><small>{totals.saved} บิล</small></div>
      <div data-tone="owe"><span>ค้างจ่าย</span><strong>{baht(pays.unpaidTotal)}</strong><small>{pays.unpaid} บิล · จ่ายแล้ว {baht(pays.paidTotal)} ({pays.paid} บิล)</small></div>
      <div data-tone="check"><span>ต้องตรวจ</span><strong>{totals.check}</strong><small>ร่างรวม {baht(totals.draftTotal)}</small></div>
      <div data-tone="busy"><span>AI กำลังอ่าน</span><strong>{totals.reading}</strong><small>{totals.noTotal ? `ยังไม่มียอด ${totals.noTotal} ใบ` : 'ทุกใบมียอดแล้ว'}</small></div>
      <div><span>ทั้งหมด</span><strong>{totals.count}</strong><small>{rows ? `จาก ${rows.length} บิลในช่วงนี้` : ''}</small></div>
    </section>}

    <p className="pbd-print-head">{view === 'deleted' ? 'บิลที่ลบ' : <>{rangeLabel(range.from, range.to)}{filterSummary(filters, shopList) && ` · ${filterSummary(filters, shopList)}`}</>} · พิมพ์ {thaiDay(today)}</p>
    {view !== 'deleted' && rows && rows.length >= LIST_LIMIT && <Toast status="error">ช่วงนี้มีบิลเกิน {LIST_LIMIT.toLocaleString('th-TH')} ใบ รายการและยอดรวมจึงไม่ครบ เลือกช่วงวันที่ให้สั้นลง</Toast>}
    {view !== 'deleted' && notice && <p className="pbd-round-notice" role="note">{notice}</p>}
    {done && <Toast onDismiss={() => setDone('')}>{done}</Toast>}
    {error && <Toast status="error" onDismiss={() => setError('')}>{error}</Toast>}

    <div className="pbd-work">
      <section className="pbd-list" aria-label="รายการบิล">
        <div className="pbd-row pbd-listbar">
          <div className="pbd-row" role="group" aria-label="มุมมอง">
            <button type="button" className="pbd-chip" aria-pressed={view === 'bills'} onClick={() => setView('bills')}>รายบิล</button>
            <button type="button" className="pbd-chip" aria-pressed={view === 'shops'} onClick={() => setView('shops')}>รวมตามร้าน</button>
            <button type="button" className="pbd-chip" aria-pressed={view === 'deleted'} onClick={() => setView('deleted')}>ที่ลบ</button>
          </div>
          {view === 'bills' && pickedRows.length > 0 && <div className="pbd-row pbd-bulk" role="group" aria-label="ทำกับบิลที่เลือก">
            <strong>เลือก {pickedRows.length} ใบ</strong>
            <span className="pbd-picked-sum">รวม {baht(pickedSum.total)} บาท{pickedSum.missing ? ` · ไม่มียอด ${pickedSum.missing} ใบ (ไม่ได้รวม)` : ''}</span>
            <button type="button" className="pbd-btn pbd-primary" disabled={bulkBusy || !savable.length} onClick={() => bulk('save')}
              title="บันทึกเฉพาะใบที่มีร้าน วันที่ ยอด และไม่มีคำเตือน (ใบที่มีคำเตือน เช่น บิลซ้ำ เปิดตรวจทีละใบ)">บันทึก {savable.length} ใบ</button>
            {skipNote && <span className="pbd-muted pbd-skip-note" role="status">{skipNote}</span>}
            <button type="button" className="pbd-btn" disabled={bulkBusy} aria-expanded={bulkEditing} onClick={() => { setBulkPaying(false); setBulkEditing(current => !current); }}
              title="เปลี่ยนวันที่ ร้าน หรือเพิ่มหมายเหตุ ทุกใบที่เลือก">แก้ที่เลือก</button>
            <button type="button" className="pbd-btn" disabled={bulkBusy} aria-expanded={bulkPaying} onClick={() => { setBulkEditing(false); setBulkPaying(current => !current); }}
              title="บันทึกว่าร้านจ่ายบิลที่เลือกแล้ว (ระบบไม่ได้โอนเงินให้)">ทำเครื่องหมายจ่ายแล้ว</button>
            {pickedPaid.length > 0 && <button type="button" className="pbd-btn" disabled={bulkBusy} onClick={bulkUnpay}>
              {confirmUnpay ? `กดอีกครั้งเพื่อยกเลิกจ่าย ${pickedPaid.length} ใบ` : `ยกเลิกจ่าย ${pickedPaid.length} ใบ`}</button>}
            <button type="button" className="pbd-btn pbd-danger" disabled={bulkBusy} onClick={() => bulk('remove')}>{confirmBulk ? `กดอีกครั้งเพื่อลบ ${pickedRows.length - pickedPaid.length} ใบ${pickedPaid.length ? ` (ข้าม ${pickedPaid.length} ใบที่จ่ายแล้ว)` : ''}` : 'ลบที่เลือก'}</button>
            <button type="button" className="pbd-link" disabled={bulkBusy} onClick={() => setPicked(new Set())}>ยกเลิกเลือก</button>
            {bulkBusy && <span className="sg-spinner" aria-hidden="true" />}
          </div>}
        </div>
        {view === 'bills' && bulkEditing && pickedRows.length > 0 && <BulkEditBox rows={pickedRows} today={today} busy={bulkBusy} onRun={bulkEdit} onClose={() => setBulkEditing(false)} />}
        {view === 'bills' && bulkPaying && pickedRows.length > 0 && <BulkPayBox rows={pickedRows} today={today} busy={bulkBusy} onRun={bulkPay} onClose={() => setBulkPaying(false)} />}
        {view === 'deleted' ? <DeletedView today={today} onFail={fail} onDone={setDone} onRestored={load} />
          : rows === null ? <p className={badRange ? 'pbd-range-error' : 'pbd-muted'} role={badRange ? 'alert' : undefined}>{badRange || 'กำลังโหลด…'}</p> : view === 'bills' ? <div className="pbd-table-wrap"><table className="pbd-table">
          <thead><tr>
            <th className="pbd-check"><input type="checkbox" aria-label="เลือกทั้งหมด" checked={allPicked} onChange={toggleAll} disabled={!filtered.length} /></th>
            <SortHead label="วันที่บนบิล" field="doc_date" sort={sort} onSort={onSort} />
            <SortHead label="ร้าน" field="supplier_name" sort={sort} onSort={onSort} />
            <SortHead label="เลขที่บิล" field="doc_ref" sort={sort} onSort={onSort} />
            <SortHead label="ยอดรวม" field="total" sort={sort} onSort={onSort} className="pbd-num" />
            <SortHead label="สถานะ" field="status" sort={sort} onSort={onSort} />
            <SortHead label="การจ่าย" field="pay" sort={sort} onSort={onSort} />
            <th>หมายเหตุ</th>
            <SortHead label="ส่งโดย" field="created_by_name" sort={sort} onSort={onSort} className="pbd-col-sent" />
            <SortHead label="ส่งเมื่อ" field="created_at" sort={sort} onSort={onSort} className="pbd-col-sent" />
          </tr></thead>
          <tbody>
            {filtered.map(row => <tr key={row.id} id={`pbd-row-${row.id}`} aria-selected={row.id === activeId} data-picked={picked.has(row.id) || undefined} onClick={event => { if (!event.target.closest('input')) openBill(row.id); }}>
              <td className="pbd-check"><input type="checkbox" aria-label={`เลือกบิล ${row.supplier_name} ${thaiDay(row.doc_date)}`} checked={picked.has(row.id)} onChange={() => toggle(row.id)} /></td>
              <td className="pbd-date">{thaiDay(row.doc_date)}</td>
              <td><button type="button" className="pbd-open" onClick={event => { event.stopPropagation(); openBill(row.id); }}>{row.supplier_name}</button>{row.source === 'line' && <span className="pbd-src">LINE</span>}{row.is_test === true && <span className="pbd-src pbd-test">ทดสอบ</span>}
                {cycles[row.supplier_key] === 'month' && <span className="pbd-src pbd-cycle-tag" title="ร้านนี้วางบิลเดือนละครั้ง (นับทั้งเดือนในรอบ 16–สิ้นเดือน)">เดือนละครั้ง</span>}
                {deskDrop(row) && <span className="pbd-src pbd-drop-tag" title={splitText(row.drop_split) || undefined}>{deskDrop(row)}</span>}<WarnMark row={row} /></td>
              <td className="pbd-ref">{row.doc_ref ? <span>{row.doc_ref}</span> : <span className="pbd-muted">—</span>}</td>
              <td className="pbd-num">{portionText(row) ? <>{row.drop_amount == null ? <span className="pbd-muted">—</span> : baht(row.drop_amount)}{row.total != null && <small className="pbd-portion">จากบิล {baht(row.total)}</small>}</>
                : row.total == null ? <span className="pbd-muted">—</span> : baht(row.total)}</td>
              <td><StatusTag row={row} /></td>
              <td className="pbd-date"><PayTag row={row} today={today} /></td>
              <td className="pbd-note">{row.note ? <span>{row.note}</span> : ''}</td>
              <td className="pbd-col-sent pbd-by">{row.created_by_name || <span className="pbd-muted">—</span>}</td>
              <td className="pbd-col-sent pbd-date" title={sentFull(row.created_at)}>{sentLabel(row.created_at, today) || <span className="pbd-muted">—</span>}</td>
            </tr>)}
            {!filtered.length && <tr><td colSpan={10} className="pbd-empty">{rows.length ? 'ไม่มีบิลที่ตรงตัวกรอง' : 'ยังไม่มีบิลในช่วงวันที่นี้'}</td></tr>}
          </tbody>
          {filtered.length > 0 && <tfoot><tr><td className="pbd-check" /><td colSpan={3}>รวม {totals.count} บิล (บันทึกแล้ว {totals.saved}){portions && <small className="pbd-portion">{PORTION_NOTE}</small>}</td>
            <td className="pbd-num">{baht(totals.savedTotal)}</td><td className="pbd-muted">{totals.draftTotal ? `+ ร่าง ${baht(totals.draftTotal)}` : ''}</td>
            <td className="pbd-date">{pays.unpaid ? `ค้าง ${baht(pays.unpaidTotal)}` : ''}</td><td />
            <td className="pbd-col-sent" colSpan={2} /></tr></tfoot>}
        </table></div> : <div className="pbd-table-wrap"><table className="pbd-table">
          <thead><tr><th>ร้าน</th><th>ช่วงวันที่</th><th className="pbd-num">บิล</th><th className="pbd-num">ยอดบันทึกแล้ว</th><th className="pbd-num">จ่ายแล้ว</th>
            <th className="pbd-num">ค้างจ่าย ▼</th><th className="pbd-num">ร่าง</th><th className="pbd-num">ยอดร่าง</th></tr></thead>
          <tbody>
            {shops.map(shop => <tr key={shop.supplier_key} onClick={() => { setFilters({ ...filters, shop: shop.supplier_key }); setView('bills'); }} title="แตะเพื่อดูบิลของร้านนี้">
              <td><button type="button" className="pbd-open">{shop.supplier_name}</button></td>
              <td>{shop.from ? rangeLabel(shop.from, shop.to) : '—'}</td>
              <td className="pbd-num">{shop.count}</td><td className="pbd-num">{baht(shop.savedTotal)}</td>
              <td className="pbd-num">{shop.paid ? baht(shop.paidTotal) : ''}</td><td className="pbd-num pbd-owe">{shop.unpaid ? baht(shop.unpaidTotal) : ''}</td>
              <td className="pbd-num">{shop.drafts || ''}</td><td className="pbd-num">{shop.drafts ? baht(shop.draftTotal) : ''}</td>
            </tr>)}
            {!shops.length && <tr><td colSpan={8} className="pbd-empty">ยังไม่มีบิล</td></tr>}
          </tbody>
          {shops.length > 0 && <tfoot><tr><td>รวม {shops.length} ร้าน</td><td /><td className="pbd-num">{shops.reduce((sum, shop) => sum + shop.count, 0)}</td>
            <td className="pbd-num">{baht(shops.reduce((sum, shop) => sum + shop.savedTotal, 0))}</td>
            <td className="pbd-num">{baht(shops.reduce((sum, shop) => sum + shop.paidTotal, 0))}</td><td className="pbd-num pbd-owe">{baht(shops.reduce((sum, shop) => sum + shop.unpaidTotal, 0))}</td>
            <td className="pbd-num">{shops.reduce((sum, shop) => sum + shop.drafts, 0) || ''}</td>
            <td className="pbd-num">{baht(shops.reduce((sum, shop) => sum + shop.draftTotal, 0))}</td></tr></tfoot>}
        </table></div>}
        <p className="pbd-muted pbd-keys">คีย์ลัด: ↑ ↓ เลื่อนบิล · Esc ปิดแผง · / ค้นหา · Ctrl/⌘ + Enter บันทึก</p>
      </section>
      {activeId && <BillPanel key={`${activeId}:${panelRev}`} id={activeId} today={today} leave={leave} cycles={cycles} onCycle={cycleChanged} onClose={() => openBill(null)} onChanged={changed} onRemoved={removed} onFail={fail}
        onDirty={onDirty} onDiscard={discard} onStay={() => setLeave(null)} onOpenBill={openBill} />}
    </div>
    {settings && <ShopSettingsBox onClose={() => setSettings(false)} onChanged={cycleChanged} onFail={fail} />}
    {upload && <UploadBox today={today} onClose={() => setUpload(false)} onFail={fail}
      onDone={(note, close) => { setDone(note); if (close) setUpload(false); load(); }} />}
  </div>;
}
