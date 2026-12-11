import { useCallback, useEffect, useState } from 'react';
import { payablesAPI, payablesSession } from '../../api/payables';
import { compressImage } from '../receiving/image-utils';
import { ReceivingDialog } from '../receiving/ReceivingDialog';
import { GlassBar, PrimaryAction, IconButton, Icon, EmptyState, Toast } from '../../design';
import { MAX_BACK_DAYS, addDays, baht, bangkokToday, billDateChoices, billState, canSave, dayStrip, formBody, formOf, message, needsPin,
  periodOf, pickable, thaiDay, thaiMonth } from './payables-logic';
import '../receiving/receiving.css';
import './payables.css';

// วางบิลเจ้าหนี้ (เจ้าของสั่ง 11 ธ.ค. 2569): หน้าตาแบบหน้ารับสินค้า (/receiving) แต่เลือกวันย้อนหลังได้ด้วยแตะเดียว
// บิลทีละใบ: เลือกร้าน → ถ่ายบิล → AI อ่านยอด/เลขที่/วันที่ → ตรวจ → บันทึก (ยอดนับเข้าเดือนของวันที่บนบิล)
// เข้าด้วย PIN บัญชี ไม่แตะใบรับของ สต็อก หรือใบสั่ง
const MAX_PAGES = 5;
const DATE_WARNINGS = ['NO_DATE', 'DATE_ODD'];

function BillPage({ id, page }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    let alive = true; let made = '';
    payablesAPI.page(id, page).then(blob => { if (!alive) return; made = URL.createObjectURL(blob); setUrl(made); }).catch(() => {});
    return () => { alive = false; if (made) URL.revokeObjectURL(made); };
  }, [id, page]);
  return url ? <a className="pb-page" href={url} target="_blank" rel="noreferrer"><img src={url} alt={`บิลหน้า ${page}`} /></a>
    : <span className="pb-page pb-page-empty">หน้า {page}</span>;
}

function PinGate({ onDone }) {
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async event => {
    event.preventDefault();
    setBusy(true); setError('');
    try { await payablesAPI.pin(pin.trim()); onDone(); } catch (failure) { setError(message(failure)); setPin(''); } finally { setBusy(false); }
  };
  return <form className="rc-stack pb-pin" onSubmit={submit}>
    <div className="rc-morning"><h1>วางบิลเจ้าหนี้</h1></div>
    <label>PIN บัญชี<input type="password" inputMode="numeric" autoComplete="off" autoFocus value={pin} onChange={event => { setPin(event.target.value); setError(''); }} /></label>
    {error && <Toast status="error">{error}</Toast>}
    <PrimaryAction type="submit" icon="check" busy={busy} busyLabel="กำลังเข้า" disabled={!pin.trim()}>เข้า</PrimaryAction>
  </form>;
}

function ShopSheet({ date, onPick, onClose }) {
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
  const rows = q.trim() ? result?.items : result?.recent;
  return <ReceivingDialog title="เลือกร้าน" onClose={onClose}>
    <div className="rc-stack">
      <label>ร้าน<input type="search" maxLength={100} value={q} autoFocus placeholder="ค้นหาชื่อร้านหรือรหัสซัพ" onChange={event => setQ(event.target.value)} /></label>
      <p className="pb-sheet-date"><Icon name="calendar" />{thaiDay(date)}</p>
      {error && <Toast status="error">{error}</Toast>}
      {rows && <div className="rc-search-results" aria-label="ร้าน">
        {rows.map(row => <button key={row.supplier_key} type="button" className="rc-option-card" onClick={() => onPick(row)}>
          <span>{row.name}</span>{row.code && <small>{row.code}</small>}
        </button>)}
        {!rows.length && q.trim() && <p className="rc-muted">ไม่พบร้าน</p>}
      </div>}
    </div>
  </ReceivingDialog>;
}

export function Payables() {
  const today = bangkokToday();
  const [authed, setAuthed] = useState(() => !!payablesSession.get());
  const [date, setDate] = useState(today);
  const [summary, setSummary] = useState(null);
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

  const fail = useCallback(failure => {
    if (needsPin(failure)) { payablesSession.clear(); setAuthed(false); return; }
    setError(message(failure));
  }, []);
  const load = useCallback(async () => {
    try {
      const [month, day] = await Promise.all([payablesAPI.summary(periodOf(date)), payablesAPI.bills({ date })]);
      setSummary(month); setBills(day.items);
    } catch (failure) { fail(failure); }
  }, [date, fail]);
  useEffect(() => { if (authed && !bill) load(); }, [authed, bill, load]);

  // เปิดกล้องต้องเรียกในจังหวะที่แตะ (เบราว์เซอร์มือถือบล็อกถ้าเรียกทีหลัง). input ต้องอยู่ในหน้า และอยู่ในชีตที่เปิดอยู่
  // (นอกชีต modal = inert) แบบเดียวกับหน้ารับสินค้า; ปิดกล้องโดยไม่ถ่าย = ไม่มีรูป; ระหว่างรอรูปไม่ล็อกหน้าจอ
  const capture = () => new Promise(resolve => {
    const input = document.createElement('input');
    input.type = 'file'; input.accept = 'image/*'; input.setAttribute('capture', 'environment'); input.tabIndex = -1;
    input.className = 'pb-file';
    const finish = file => { input.remove(); resolve(file); };
    input.addEventListener('change', () => finish(input.files?.[0] || null), { once: true });
    input.addEventListener('cancel', () => finish(null), { once: true });
    ([...document.querySelectorAll('dialog[open]')].at(-1) || document.body).appendChild(input);
    input.click();
  });

  const run = async fn => {
    setBusy(true); setError('');
    try { await fn(); } catch (failure) { fail(failure); } finally { setBusy(false); }
  };
  const showBill = next => { setBill(next); setForm(formOf(next)); setConfirmDelete(false); };
  const sendAndRead = async (target, pageNo, file) => {
    setReading(true);
    try {
      const image = await compressImage(file);
      await payablesAPI.uploadPage(target.id, pageNo, image.dataUrl);
      try { showBill(await payablesAPI.read(target.id)); }
      catch (failure) { showBill(await payablesAPI.get(target.id)); throw failure; }
    } finally { setReading(false); }
  };
  // บิลใหม่ของร้าน: ถ่ายก่อนแล้วค่อยสร้าง ปิดกล้องกลางทาง = ไม่มีอะไรค้าง; วันที่เริ่มจากวันที่เลือกบนหน้าแรก
  const startBill = (supplierKey, file) => run(async () => {
    setPicking(true);
    try {
      const created = await payablesAPI.create(supplierKey, date);
      showBill(created);
      await sendAndRead(created, 1, file);
    } finally { setPicking(false); }
  });
  const pickShop = shop => {
    const filePromise = capture();
    setShowShops(false); setDone('');
    filePromise.then(file => { if (file) startBill(shop.supplier_key, file); });
  };
  // "บันทึก · ใบถัดไป": เปิดกล้องทันทีที่แตะ แล้วบันทึกใบนี้ระหว่างถ่าย; บิลใบถัดไปเริ่มเมื่อบันทึกสำเร็จเท่านั้น
  const save = next => {
    const filePromise = next ? capture() : null;
    const saving = (async () => {
      setBusy(true); setError('');
      try {
        const saved = await payablesAPI.update(bill.id, formBody(form, 'saved'));
        setDone(`บันทึกแล้ว · ${saved.supplier_name} ${baht(saved.total)} · ${thaiDay(saved.doc_date)}`);
        setBill(null);
        return saved;
      } catch (failure) { fail(failure); return null; } finally { setBusy(false); }
    })();
    filePromise?.then(async file => { const saved = await saving; if (file && saved) startBill(saved.supplier_key, file); });
  };
  const withPhoto = fn => { const target = bill; capture().then(file => { if (file) run(() => fn(target, file)); }); };
  const addPage = () => withPhoto((target, file) => sendAndRead(target, (target.pages?.length || 0) + 1, file));
  const retake = () => withPhoto((target, file) => sendAndRead(target, 1, file));
  const readAgain = () => run(async () => { setReading(true); try { showBill(await payablesAPI.read(bill.id)); } finally { setReading(false); } });
  const remove = () => {
    if (!confirmDelete) { setConfirmDelete(true); return; }
    run(async () => { await payablesAPI.remove(bill.id); setDone('ลบบิลแล้ว'); setBill(null); });
  };
  const leaveBill = () => run(async () => {
    // กลับโดยไม่กดบันทึก: เก็บที่แก้ไว้เป็นร่าง
    if (bill && JSON.stringify(form) !== JSON.stringify(formOf(bill)) && pickable(form.doc_date, today)) await payablesAPI.update(bill.id, formBody(form, bill.status));
    setBill(null);
  });
  const openBill = id => run(async () => { setDone(''); showBill(await payablesAPI.get(id)); });

  if (!authed) return <div className="solao rc-app pb-app" data-chrome="standalone" lang="th">
    <header className="rc-topbar"><div className="rc-identity"><span className="rc-brand">SOLAO</span></div></header>
    <main className="rc-main"><PinGate onDone={() => { setAuthed(true); setError(''); }} /></main>
  </div>;

  const readDate = bill?.ocr_status === 'done' && !(bill.warnings || []).some(warning => DATE_WARNINGS.includes(warning.code)) ? bill.doc_date : null;
  const minDate = addDays(today, -MAX_BACK_DAYS);
  return <div className="solao rc-app sg-with-bar pb-app" data-chrome="standalone" lang="th">
    <header className="rc-topbar"><div className="rc-identity"><span className="rc-brand">SOLAO</span></div></header>
    <main className="rc-main rc-stack">
      {bill || reading || picking ? <section className="rc-stack" aria-labelledby="pb-bill-title">
        <div className="pb-bill-head">
          <IconButton icon="back" label="กลับ" disabled={busy || reading} onClick={leaveBill} />
          <h1 id="pb-bill-title">{bill?.supplier_name || 'บิลใหม่'}</h1>
        </div>
        {error && <Toast status="error">{error}</Toast>}
        {reading || !bill ? <p className="pb-reading" role="status" aria-busy="true"><span className="sg-spinner" aria-hidden="true" />กำลังอ่านบิล</p> : <>
          {bill.pages?.length > 0 && <div className="pb-pages">{bill.pages.map(page => <BillPage key={page.id} id={bill.id} page={page.page_no} />)}</div>}
          {bill.warnings?.length > 0 && <ul className="pb-warnings">{bill.warnings.map((warning, index) => <li key={index} data-code={warning.code}><Icon name="warning" />{warning.message}</li>)}</ul>}
          <div className="pb-field">
            <span className="pb-label">วันที่บนบิล</span>
            <strong className="pb-date">{thaiDay(form.doc_date)}</strong>
            <div className="pb-chips" role="group" aria-label="เลือกวันที่บิล">
              {billDateChoices(readDate, today).map(choice => <button key={choice.date} type="button" className="pb-chip" aria-pressed={form.doc_date === choice.date}
                onClick={() => setForm({ ...form, doc_date: choice.date })}>{choice.label}</button>)}
              <span className="pb-chip pb-chip-calendar"><Icon name="calendar" />เลือกวัน
                <input type="date" aria-label="เลือกวันที่บิล" min={minDate} max={today} value={form.doc_date || ''} onChange={event => { if (pickable(event.target.value, today)) setForm({ ...form, doc_date: event.target.value }); }} />
              </span>
            </div>
          </div>
          <label className="pb-field">ยอดรวม (บาท)<input className="pb-amount" inputMode="decimal" value={form.total} onChange={event => setForm({ ...form, total: event.target.value })} /></label>
          <label className="pb-field">เลขที่บิล<input maxLength={100} value={form.doc_ref} onChange={event => setForm({ ...form, doc_ref: event.target.value })} /></label>
          {bill.lines?.length > 0 && <details className="pb-lines"><summary>รายการในบิล ({bill.lines.length})</summary>
            <ul>{bill.lines.map(line => <li key={line.line_no}><span>{line.bill_text || '—'}</span><strong>{baht(line.amount)}</strong></li>)}</ul>
          </details>}
          <div className="pb-more">
            {['none', 'failed'].includes(bill.ocr_status) && bill.pages?.length > 0 && <button type="button" className="rc-text-action" disabled={busy} onClick={readAgain}>อ่านบิล</button>}
            <button type="button" className="rc-text-action" disabled={busy || (bill.pages?.length || 0) >= MAX_PAGES} onClick={addPage}>เพิ่มหน้า</button>
            <button type="button" className="rc-text-action" disabled={busy} onClick={retake}>ถ่ายใหม่</button>
            <button type="button" className="rc-text-action pb-delete" disabled={busy} onClick={remove}>{confirmDelete ? 'แตะอีกครั้งเพื่อลบ' : 'ลบบิล'}</button>
          </div>
          <GlassBar label="บันทึกบิล" className="pb-actions">
            <IconButton icon="check" showLabel label="บันทึก" disabled={busy || !canSave(form)} onClick={() => save(false)} />
            <PrimaryAction icon="camera" busy={busy} busyLabel="กำลังบันทึก" disabled={!canSave(form)} onClick={() => save(true)}>บันทึก · ใบถัดไป</PrimaryAction>
          </GlassBar>
        </>}
      </section> : <>
        <div className="rc-morning"><h1>วางบิลเจ้าหนี้</h1>
          {/* แตะวันที่ = ปฏิทินของเครื่อง (ย้อนได้ 400 วัน); แถบด้านล่าง = ย้อน 14 วันแตะเดียว */}
          <span className="pb-date-pick"><Icon name="calendar" /><strong>{thaiDay(date)}</strong>
            <input type="date" aria-label={`เลือกวันที่ ตอนนี้ ${thaiDay(date)}`} min={minDate} max={today} value={date} onChange={event => { if (pickable(event.target.value, today)) setDate(event.target.value); }} />
          </span>
        </div>
        <div className="pb-days" role="group" aria-label="วันที่บิล">
          {dayStrip(today, date).map(day => <button key={day.date} type="button" className="pb-day" aria-pressed={day.date === date} onClick={() => setDate(day.date)}>
            {day.label}{day.month && <small>{day.month}</small>}
          </button>)}
        </div>
        {done && <Toast onDismiss={() => setDone('')}>{done}</Toast>}
        {error && <Toast status="error">{error}</Toast>}
        <details className="pb-month">
          <summary><span>ยอด {thaiMonth(periodOf(date))}</span><strong>{baht(summary?.total ?? 0)}</strong>
            <small>{summary?.bill_count ?? 0} บิล{summary?.draft_count ? ` · ร่าง ${summary.draft_count}` : ''}</small></summary>
          {summary?.shops?.length ? <ul>{summary.shops.map(shop => <li key={shop.supplier_key}><span>{shop.supplier_name}<small>{shop.bill_count} บิล{shop.draft_count ? ` · ร่าง ${shop.draft_count}` : ''}</small></span><strong>{shop.bill_count ? baht(shop.total) : '—'}</strong></li>)}</ul>
            : <p className="rc-muted">ยังไม่มีบิลเดือนนี้</p>}
        </details>
        {bills && !bills.length && <EmptyState title="ยังไม่มีบิลวันนี้" icon="receipt" />}
        {bills?.map(row => <button key={row.id} type="button" className="rc-document-card" disabled={busy} onClick={() => openBill(row.id)}
          aria-label={`เปิดบิล ${row.supplier_name} ${billState(row)}`}>
          <span className="rc-document-heading"><Icon name="receipt" /><strong>{row.supplier_name}</strong><span>{billState(row)}</span></span>
          {row.doc_ref && <span className="rc-muted">{row.doc_ref}</span>}
          <span className="rc-money">{row.total == null ? 'ยังไม่มียอด' : `${baht(row.total)} บาท`}</span>
        </button>)}
        <GlassBar label="วางบิล" className="rc-receiving-actions">
          <IconButton icon="retry" label="โหลดใหม่" disabled={busy} onClick={() => { setError(''); load(); }} />
          <PrimaryAction icon="scan" disabled={busy} onClick={() => { setDone(''); setShowShops(true); }}>สแกนบิล</PrimaryAction>
        </GlassBar>
      </>}
    </main>
    {showShops && <ShopSheet date={date} onPick={pickShop} onClose={() => setShowShops(false)} />}
  </div>;
}
