import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api, openSession, session } from '../api.js';
import { useConfirmTap, useToast } from '../hooks.js';
import { navigate } from '../router.js';
import { Close, Gear, Left, LinkIcon, Minus, Phone, Plus, Right } from '../components/Icons.jsx';

const BRANCHES = [{ code: 'KK', name: 'คันคลอง' }, { code: 'SK', name: 'บ้านเจ๊' }];
const NEXT = { booked: 'arrived', arrived: 'no_show', no_show: 'booked' };
const LABEL = { booked: 'รอ', arrived: 'มาแล้ว', no_show: 'ไม่มา' };
const toMin = (t) => { const [h, m] = String(t).split(':').map(Number); return h * 60 + m; };
const addDays = (iso, n) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

export function PinLogin({ title, branchPick = true, onDone }) {
  const [branch, setBranch] = useState(localStorage.getItem('tb_branch') || 'KK');
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (value = pin) => {
    if (value.length < 4 || busy) return;
    setBusy(true); setError('');
    try {
      const res = await api('POST', '/api/auth/login', { branch: branchPick ? branch : '', pin: value });
      localStorage.setItem('tb_branch', branch);
      session.set({ token: res.token, role: res.role, branch: res.branch || branch });
      onDone(res);
    } catch (e) {
      setError(e.message); setPin('');
    } finally { setBusy(false); }
  };
  const press = (d) => { setError(''); setPin((p) => (p.length < 8 ? p + d : p)); };
  return (
    <main className="screen login-screen">
      <div className="login">
        <img className="login-logo" src={`/img/logo-${branchPick ? branch.toLowerCase() : 'kk'}.webp`} alt="โลโก้ SOLAO" />
        <h1>{title}</h1>
        {branchPick && (
          <div className="seg">
            {BRANCHES.map((b) => <button key={b.code} type="button" aria-pressed={b.code === branch} onClick={() => setBranch(b.code)}>{b.name}</button>)}
          </div>
        )}
        <div className="pin-dots" aria-label={`ใส่ PIN แล้ว ${pin.length} หลัก`}>{Array.from({ length: Math.max(4, pin.length) }, (_, i) => <i key={i} className={i < pin.length ? 'on' : ''} />)}</div>
        <div className="pin-err" role="alert">{error}</div>
        <div className="keypad">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => <button key={d} type="button" onClick={() => press(d)}>{d}</button>)}
          <button type="button" aria-label="ลบ" onClick={() => setPin((p) => p.slice(0, -1))}>⌫</button>
          <button type="button" onClick={() => press('0')}>0</button>
          <button type="button" className="go" disabled={pin.length < 4 || busy} onClick={() => submit()}>เข้า</button>
        </div>
      </div>
    </main>
  );
}

function TableSheet({ booking, day, onPick, onCancel, onClose }) {
  const [armed, tap] = useConfirmTap();
  const busy = new Set(day.pos.openTables.map((t) => t.table));
  const taken = new Set(day.bookings.filter((b) => b.id !== booking.id && b.time === booking.time && b.tableNo && b.status !== 'no_show').map((b) => b.tableNo));
  return (
    <>
      <div className="scrim" onClick={onClose} />
      <div className="sheet" role="dialog" aria-label="เลือกโต๊ะ">
        <div className="sheet-h">
          <b style={{ fontSize: 17 }}>{booking.name} · {booking.party} คน · {booking.time}</b>
          <button type="button" className="icon-btn" aria-label="ปิด" onClick={onClose}><Close size={20} /></button>
        </div>
        {day.isToday && day.pos.status === 'ok' && (
          <div className="legend">
            <span><i className="dot" />มีลูกค้าตอนนี้ (POS)</span>
            <span><i className="sq" />จองแล้วรอบนี้</span>
          </div>
        )}
        <div className="sheet-body">
          {day.branch.tableGroups.map((g) => (
            <React.Fragment key={g.label}>
              <div className="zone-h">{g.label}</div>
              <div className="grid6">
                {g.tables.map((t) => {
                  const cur = booking.tableNo === t;
                  const isTaken = taken.has(t);
                  const isBusy = day.isToday && busy.has(t) && !cur;
                  return (
                    <button key={t} type="button" aria-pressed={cur} disabled={isTaken && !cur}
                      className={`tcell${isBusy ? ' busy' : ''}${isTaken ? ' taken' : ''}`}
                      aria-label={`โต๊ะ ${t}${isBusy ? ' มีลูกค้าตอนนี้' : ''}${isTaken ? ' จองแล้วรอบนี้' : ''}`}
                      onClick={() => onPick(t, isBusy)}>{t}</button>
                  );
                })}
              </div>
            </React.Fragment>
          ))}
          <div style={{ display: 'flex', gap: 10 }}>
            {booking.tableNo && <button type="button" className="text-btn" style={{ flex: 1 }} onClick={() => onPick('', false)}>เอาโต๊ะออก</button>}
            <button type="button" className="text-btn danger" style={{ flex: 1 }} onClick={() => tap('cancel', onCancel)}>
              {armed === 'cancel' ? 'แตะอีกครั้งเพื่อยกเลิก' : 'ยกเลิกการจอง'}
            </button>
          </div>
        </div>
      </div>
    </>
  );
}

function PhoneSheet({ day, onSaved, onClose }) {
  const nowMin = toMin(day.now);
  const times = day.slots.filter((s) => !s.closed || day.settings.staffOverbook).map((s) => s.time).filter((t) => !day.isToday || toMin(t) >= nowMin - 30);
  const [time, setTime] = useState(times[0] || '');
  const [party, setParty] = useState(2);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const digits = phone.replace(/\D/g, '');
  const ready = time && name.trim() && digits.length >= 9 && !busy;
  const save = async () => {
    if (!ready) return;
    setBusy(true); setError('');
    try {
      await api('POST', '/api/staff/bookings', { branch: day.branch.code, date: day.date, time, party, name, phone });
      onSaved(`บันทึก ${name.trim()} ${time}`);
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  const left = (t) => { const s = day.slots.find((x) => x.time === t); return s ? s.capacity - s.used : 0; };
  return (
    <>
      <div className="scrim" onClick={onClose} />
      <div className="sheet" role="dialog" aria-label="รับจองทางโทร">
        <div className="sheet-h">
          <b className="serif" style={{ fontSize: 22 }}>{day.dateLabel}</b>
          <button type="button" className="icon-btn" aria-label="ปิด" onClick={onClose}><Close size={20} /></button>
        </div>
        <div className="sheet-body">
          {times.length === 0 ? <div className="note" style={{ margin: 0 }}>วันนี้หมดรอบแล้ว</div> : (
            <div className="grid6">
              {times.map((t) => (
                <button key={t} type="button" className="chip-time" aria-pressed={t === time} onClick={() => setTime(t)}
                  aria-label={`${t} เหลือ ${left(t)} ที่`}>{t}</button>
              ))}
            </div>
          )}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span className="label">จำนวนคน {time && <small style={{ color: 'var(--muted-2)', fontWeight: 400 }}>· เหลือ {left(time)} ที่</small>}</span>
            <div className="stepper">
              <button type="button" className="round" aria-label="ลดจำนวนคน" onClick={() => setParty((p) => Math.max(1, p - 1))}><Minus size={16} /></button>
              <output style={{ fontSize: 24, minWidth: 44 }}>{party}</output>
              <button type="button" className="round solid" aria-label="เพิ่มจำนวนคน" onClick={() => setParty((p) => Math.min(30, p + 1))}><Plus size={16} /></button>
            </div>
          </div>
          <div className="fields" style={{ padding: 0 }}>
            <label className="field">ชื่อ<input type="text" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} enterKeyHint="next" /></label>
            <label className="field">เบอร์โทร<input type="tel" inputMode="tel" value={phone} maxLength={14} onChange={(e) => setPhone(e.target.value)} enterKeyHint="done" onKeyDown={(e) => e.key === 'Enter' && save()} /></label>
          </div>
          {error && <div className="note" style={{ margin: 0 }} role="alert">{error}</div>}
          <button type="button" className="btn" disabled={!ready} onClick={save}>
            {!name.trim() ? 'ใส่ชื่อ' : digits.length < 9 ? 'ใส่เบอร์โทร' : `บันทึก ${time} · ${party} คน`}
          </button>
        </div>
      </div>
    </>
  );
}

export default function Staff() {
  const [auth, setAuth] = useState(session.get());
  const [checked, setChecked] = useState(Boolean(session.get()));
  const [branch, setBranchState] = useState(auth?.branch || localStorage.getItem('tb_branch') || 'KK');
  const setBranch = (code) => { setBranchState(code); localStorage.setItem('tb_branch', code); };
  const [date, setDate] = useState('');
  const [day, setDay] = useState(null);
  const [sheet, setSheet] = useState(null);
  const [dismissed, setDismissed] = useState({});
  const [toast, showToast] = useToast();

  const load = useCallback(async () => {
    if (!session.get()) return;
    try {
      const q = new URLSearchParams({ branch, ...(date ? { date } : {}) });
      const data = await api('GET', `/api/staff/day?${q}`);
      setDay(data);
      if (!date) setDate(data.date);
    } catch (e) {
      if (e.status === 401 || e.status === 403) { session.clear(); setAuth(null); }
      else showToast(e.message, true);
    }
  }, [branch, date, showToast]);

  useEffect(() => { if (auth) load(); }, [auth, load]);
  useEffect(() => { if (!auth) openSession().then((s) => { if (s) setAuth(s); setChecked(true); }); }, [auth]);
  useEffect(() => {
    if (!auth || !day?.isToday) return undefined;
    const id = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 30000);
    return () => clearInterval(id);
  }, [auth, day?.isToday, load]);

  const groups = useMemo(() => {
    if (!day) return [];
    const by = new Map();
    for (const b of day.bookings) { if (!by.has(b.time)) by.set(b.time, []); by.get(b.time).push(b); }
    let nowPlaced = false;
    return [...by.entries()].sort((a, b) => toMin(a[0]) - toMin(b[0])).map(([time, rows]) => {
      const slot = day.slots.find((s) => s.time === time);
      const nowBefore = day.isToday && !nowPlaced && toMin(time) > toMin(day.now);
      if (nowBefore) nowPlaced = true;
      return { time, rows, nowBefore, meta: `${rows.filter((r) => r.status !== 'no_show').length} โต๊ะ · ${slot ? `${slot.used}/${slot.capacity}` : rows.reduce((s, r) => s + r.party, 0)} ที่` };
    });
  }, [day]);

  if (!auth && !checked) return <main className="screen" />;
  if (!auth) return <PinLogin title="คิวจอง" onDone={(res) => { setBranch(res.branch || 'KK'); setAuth(session.get()); }} />;

  const patch = async (b, body, okText) => {
    try {
      await api('PATCH', `/api/staff/bookings/${b.id}`, body);
      if (okText) showToast(okText);
      await load();
    } catch (e) { showToast(e.message, true); await load(); }
  };

  const live = day ? day.bookings.filter((b) => b.status !== 'no_show') : [];
  const isAdmin = auth.role === 'admin';
  const sheetBooking = sheet?.type === 'table' ? day?.bookings.find((b) => b.id === sheet.id) : null;

  return (
    <main className="screen wide">
      {toast && <div className={`toast${toast.bad ? ' bad' : ''}`} role="status">{toast.text}</div>}
      <div className="bar appbar">
        <h1>คิวจอง</h1>
        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          {isAdmin ? (
            <div className="seg">
              {BRANCHES.map((b) => <button key={b.code} type="button" aria-pressed={b.code === branch} onClick={() => { setBranch(b.code); setDismissed({}); }}>{b.name}</button>)}
            </div>
          ) : <b className="branch-tag">{BRANCHES.find((b) => b.code === branch)?.name}</b>}
          <button type="button" className="icon-btn" aria-label="ตั้งค่า" onClick={() => navigate('/staff/settings')}><Gear size={20} /></button>
        </div>
      </div>

      <div className="datebar">
        <div style={{ display: 'flex', alignItems: 'center' }}>
          <button type="button" className="icon-btn" aria-label="วันก่อน" onClick={() => day && setDate(addDays(day.date, -1))}><Left /></button>
          <button type="button" className="date-btn"
            onClick={() => day && setDate(day.today)}>{day ? (day.date === day.today ? `วันนี้ ${day.dateLabel.replace(/^\S+ /, '')}` : day.dateLabel) : '…'}</button>
          <button type="button" className="icon-btn" aria-label="วันถัดไป" onClick={() => day && setDate(addDays(day.date, 1))}><Right /></button>
        </div>
        <span className="day-total"><b>{live.length}</b> โต๊ะ · <b>{live.reduce((s, b) => s + b.party, 0)}</b> คน</span>
      </div>

      <div className="posbar">
        {day?.isToday && day.pos.status === 'ok' && <><i className="dot live" /><span><b className="pos">POS</b> เปิดอยู่ {day.pos.openCount} โต๊ะ</span><span style={{ marginLeft: 'auto' }}>ล่าสุด {day.pos.updatedAt || day.now}</span></>}
        {day?.isToday && day.pos.status === 'error' && <><i className="dot off" /><span>POS ไม่ตอบ · กดมาแล้วเอง</span></>}
        {day?.isToday && day.pos.status === 'off' && <><i className="dot off" /><span>ยังไม่เชื่อม POS</span></>}
      </div>

      <div className="scroll">
        {day && groups.length === 0 && (
          <div className="empty"><img src="/img/empty.webp" alt="" /><span>ยังไม่มีจอง</span></div>
        )}
        {groups.map((g) => (
          <React.Fragment key={g.time}>
            {g.nowBefore && <div className="now"><span>ตอนนี้ {day.now}</span><i /></div>}
            <section className="slot-card">
            <div className="group-h"><b>{g.time}</b><small>{g.meta}</small></div>
            {g.rows.map((b) => (
              <div className="bk" key={b.id}>
                <div className={`bk-main${b.status === 'no_show' ? ' dim' : ''}`}>
                  <div className="bk-who">
                    <span className="bk-name"><span className="nm">{b.name}</span><em>· {b.party} คน</em></span>
                    <span className="bk-sub">
                      {b.source === 'phone' ? <Phone size={13} aria-label="จองทางโทร" /> : <LinkIcon size={13} aria-label="จองผ่านลิงก์" />}
                      <a href={`tel:${b.phone.replace(/\D/g, '')}`}>{b.phone}</a>
                      {b.posOpenedAt && <span className="pos">POS {b.posOpenedAt}</span>}
                    </span>
                  </div>
                  <button type="button" className={`tbl${b.tableNo ? '' : ' none'}`} onClick={() => setSheet({ type: 'table', id: b.id })}>
                    {b.tableNo ? `โต๊ะ ${b.tableNo}` : 'โต๊ะ'}
                  </button>
                  <button type="button" className={`st ${b.status}`} aria-label={`สถานะ ${LABEL[b.status]} แตะเพื่อเปลี่ยน`}
                    onClick={() => patch(b, { status: NEXT[b.status] })}>{LABEL[b.status]}</button>
                </div>
                {b.suggestion && !dismissed[b.id] && b.status === 'booked' && (
                  <div className="sug">
                    <i className="dot live" />
                    <span>โต๊ะ <b>{b.suggestion.table}</b> เปิดใน POS {b.suggestion.at}</span>
                    <button type="button" className="yes" onClick={() => patch(b, { tableNo: b.suggestion.table, status: 'arrived', via: 'pos' }, `${b.name} มาแล้ว · โต๊ะ ${b.suggestion.table}`)}>ใช่</button>
                    <button type="button" className="icon-btn" aria-label="ไม่ใช่โต๊ะนี้" onClick={() => setDismissed((d) => ({ ...d, [b.id]: true }))}><Close size={16} /></button>
                  </div>
                )}
              </div>
            ))}
            </section>
          </React.Fragment>
        ))}
      </div>

      <div className="dock">
        <button type="button" className="btn" disabled={!day} onClick={() => setSheet({ type: 'phone' })}><Phone /> รับจองทางโทร</button>
      </div>

      {sheetBooking && (
        <TableSheet booking={sheetBooking} day={day} onClose={() => setSheet(null)}
          onPick={(t, isBusy) => {
            setSheet(null);
            const near = day.isToday && Math.abs(toMin(sheetBooking.time) - toMin(day.now)) <= 30;
            const body = t && isBusy && near && sheetBooking.status === 'booked' ? { tableNo: t, status: 'arrived', via: 'pos' } : { tableNo: t };
            patch(sheetBooking, body, t ? `โต๊ะ ${t}` : 'เอาโต๊ะออกแล้ว');
          }}
          onCancel={() => { setSheet(null); patch(sheetBooking, { status: 'cancelled' }, 'ยกเลิกแล้ว'); }} />
      )}
      {sheet?.type === 'phone' && day && (
        <PhoneSheet day={day} onClose={() => setSheet(null)} onSaved={(text) => { setSheet(null); showToast(text); load(); }} />
      )}
    </main>
  );
}
