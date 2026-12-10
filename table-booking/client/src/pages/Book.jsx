import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { useConfirmTap } from '../hooks.js';
import { Check, Minus, Phone, Plus } from '../components/Icons.jsx';

const LAST_KEY = 'tb_last_booking';
const tel = (phone) => `tel:${String(phone || '').replace(/\D/g, '')}`;
const TH_DAYS = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];
const TH_MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const thaiDate = (iso) => { const d = new Date(`${iso}T00:00:00Z`); return `${TH_DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${TH_MONTHS[d.getUTCMonth()]}`; };

const SLOT_TEXT = {
  full: () => 'เต็ม',
  not_enough: (s) => `เหลือ ${s.left} ที่`,
  closed: () => 'ปิด',
  offline: () => 'ปิดรับ',
  out_of_range: () => '—'
};

export default function Book() {
  const params = new URLSearchParams(window.location.search);
  const [branches, setBranches] = useState([]);
  const [branch, setBranch] = useState((params.get('b') || '').toUpperCase());
  const [date, setDate] = useState('');
  const [party, setParty] = useState(2);
  const [avail, setAvail] = useState(null);
  const [time, setTime] = useState('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [errors, setErrors] = useState({});
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null);
  const [armed, tapConfirm] = useConfirmTap();
  const [tick, setTick] = useState(0);

  useEffect(() => {
    api('GET', '/api/public/branches').then((list) => {
      setBranches(list);
      setBranch((b) => (list.some((x) => x.code === b) ? b : list[0]?.code || ''));
    }).catch((e) => setMessage(e.message));
    const last = JSON.parse(localStorage.getItem(LAST_KEY) || 'null');
    if (last?.code && last?.token) {
      api('GET', `/api/public/bookings/${last.code}?token=${encodeURIComponent(last.token)}`)
        .then(({ booking }) => { if (booking.status === 'booked') setDone({ booking, token: last.token }); })
        .catch(() => localStorage.removeItem(LAST_KEY));
    }
  }, []);

  useEffect(() => {
    if (!branch) return;
    let stop = false;
    const q = new URLSearchParams({ branch, party: String(party), ...(date ? { date } : {}) });
    api('GET', `/api/public/availability?${q}`).then((data) => {
      if (stop) return;
      setAvail(data);
      if (!date) setDate(data.date);
      setTime((t) => (data.slots.some((s) => s.time === t && s.available) ? t : ''));
    }).catch((e) => !stop && setMessage(e.message));
    return () => { stop = true; };
  }, [branch, date, party, tick]);

  const current = branches.find((b) => b.code === branch);
  const maxParty = avail?.maxParty || 20;
  const visibleSlots = useMemo(() => (avail?.slots || []).filter((s) => s.reason !== 'past'), [avail]);
  const dayClosed = visibleSlots.length > 0 && visibleSlots.every((s) => s.reason === 'closed');
  const offline = avail && !avail.onlineEnabled;
  const digits = phone.replace(/\D/g, '');
  const dateObj = avail?.dates.find((d) => d.date === date);

  let cta = 'เลือกเวลา';
  if (time && !name.trim()) cta = 'ใส่ชื่อ';
  else if (time && digits.length < 9) cta = 'ใส่เบอร์โทร';
  else if (time) cta = `จอง ${dateObj ? dateObj.label.replace(/ \S+$/, '') : ''} · ${time} · ${party} คน`;
  const ready = Boolean(time && name.trim() && digits.length >= 9 && !busy);

  const submit = async () => {
    if (!ready) return;
    setBusy(true); setErrors({}); setMessage('');
    try {
      const res = await api('POST', '/api/public/bookings', { branch, date, time, party, name, phone });
      localStorage.setItem(LAST_KEY, JSON.stringify({ code: res.booking.code, token: res.token }));
      setDone(res);
    } catch (e) {
      setErrors(e.fields || {});
      setMessage(e.message);
      if (['full', 'not_enough', 'past'].includes(e.code)) setTime('');
      setTick((t) => t + 1); // seats may have changed: reload availability
    } finally {
      setBusy(false);
    }
  };

  const cancel = async () => {
    try {
      await api('POST', `/api/public/bookings/${done.booking.code}/cancel`, { token: done.token });
      localStorage.removeItem(LAST_KEY);
      setDone(null); setTime(''); setTick((t) => t + 1);
      setMessage('ยกเลิกแล้ว');
    } catch (e) { setMessage(e.message); }
  };

  if (done) {
    const b = done.booking;
    const img = (branches.find((x) => x.code === b.branch?.code)?.image || 'kk').toLowerCase();
    const label = thaiDate(b.date);
    return (
      <main className="screen">
        <div className="done">
          <div className="check"><Check size={26} /></div>
          <h1 style={{ marginTop: 8 }}>จองแล้ว</h1>
          <span style={{ color: 'var(--muted)', fontSize: 15 }}>แสดงหน้านี้ที่ร้าน</span>
          <div className="ticket">
            <div className="photo"><img src={`/img/${img}-ticket.webp`} alt="" /></div>
            <div className="head"><b className="serif" style={{ fontSize: 22 }}>{b.time}</b><b style={{ fontSize: 15 }}>{label}</b></div>
            <div className="tear" />
            <div className="meta">
              <div><span>สาขา</span><b>{b.branch?.name}</b></div>
              <div><span>คน</span><b>{b.party}</b></div>
              <div><span>รหัส</span><b className="code">{b.code}</b></div>
            </div>
          </div>
          <div style={{ flex: 1, minHeight: 24 }} />
          <div style={{ width: '100%', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <a className="btn-ghost" href={tel(b.branch?.phone)}><Phone /> โทรร้าน</a>
            <button type="button" className="text-btn danger" onClick={() => tapConfirm('cancel', cancel)}>
              {armed === 'cancel' ? 'แตะอีกครั้งเพื่อยกเลิก' : 'ยกเลิกจอง'}
            </button>
          </div>
          <button type="button" className="text-btn" style={{ color: 'var(--muted)' }} onClick={() => { setDone(null); setTime(''); }}>จองเพิ่ม</button>
        </div>
      </main>
    );
  }

  return (
    <main className="screen">
      <div className="scroll">
        <div className="hero">
          {branches.map((b) => (
            <img key={b.code} src={`/img/${(b.image || 'kk').toLowerCase()}-hero.webp`} alt={b.fullName} style={{ opacity: b.code === branch ? 1 : 0 }} />
          ))}
        </div>
        <div className="sheet-top">
          <div className="kicker">SOLAO</div>
          <h1>จองโต๊ะ</h1>
        </div>
        <div className="tabs" role="tablist">
          {branches.map((b) => (
            <button key={b.code} type="button" role="tab" className="tab" aria-selected={b.code === branch}
              onClick={() => { setBranch(b.code); setTime(''); setMessage(''); }}>{b.name}</button>
          ))}
        </div>

        {offline ? (
          <div className="note">สาขานี้ปิดรับจองออนไลน์ โทร <a href={tel(current?.phone)}>{current?.phone}</a></div>
        ) : (
          <>
            <div className="days" role="group" aria-label="วัน">
              {(avail?.dates || []).map((d, i) => {
                const [wd, day] = d.label.split(' ');
                return (
                  <button key={d.date} type="button" className={`day${d.closed ? ' closed' : ''}`} aria-pressed={d.date === date}
                    onClick={() => { setDate(d.date); setTime(''); setMessage(''); }}>
                    <small>{i === 0 ? 'วันนี้' : wd}</small><b>{day}</b>
                  </button>
                );
              })}
            </div>

            {dayClosed ? (
              <div className="note">วันนี้ปิดรับจอง</div>
            ) : visibleSlots.length === 0 && avail ? (
              <div className="note">วันนี้หมดรอบจองแล้ว เลือกวันอื่น</div>
            ) : (
              <div className="grid3" role="group" aria-label="เวลา">
                {visibleSlots.map((s) => (
                  <button key={s.time} type="button" className="slot" disabled={!s.available} aria-pressed={s.time === time}
                    onClick={() => { setTime(s.time); setMessage(''); }}>
                    <b>{s.time}</b>
                    <small>{s.available ? `ว่าง ${s.left} ที่` : (SLOT_TEXT[s.reason]?.(s) || '')}</small>
                  </button>
                ))}
              </div>
            )}

            <div className="row">
              <span className="label">จำนวนคน</span>
              <div className="stepper">
                <button type="button" className="round" aria-label="ลดจำนวนคน" disabled={party <= 1} onClick={() => setParty((p) => Math.max(1, p - 1))}><Minus size={16} /></button>
                <output aria-live="polite">{party}</output>
                <button type="button" className="round solid" aria-label="เพิ่มจำนวนคน" disabled={party >= maxParty} onClick={() => setParty((p) => Math.min(maxParty, p + 1))}><Plus size={16} /></button>
              </div>
            </div>

            <div className="fields">
              <label className="field">ชื่อ
                <input type="text" autoComplete="name" placeholder="ชื่อเล่นก็ได้" value={name} maxLength={60}
                  onChange={(e) => setName(e.target.value)} enterKeyHint="next" />
                <span className="err">{errors.name || ''}</span>
              </label>
              <label className="field">เบอร์โทร
                <input type="tel" inputMode="tel" autoComplete="tel" placeholder="08x xxx xxxx" value={phone} maxLength={14}
                  onChange={(e) => setPhone(e.target.value)} enterKeyHint="done" onKeyDown={(e) => e.key === 'Enter' && submit()} />
                <span className="err">{errors.phone || ''}</span>
              </label>
            </div>
          </>
        )}
        {message && <div className="note" role="status">{message}</div>}
      </div>

      {!offline && (
        <div className="dock">
          <button type="button" className="btn" disabled={!ready} onClick={submit}>{busy ? 'กำลังจอง…' : cta}</button>
        </div>
      )}
    </main>
  );
}
