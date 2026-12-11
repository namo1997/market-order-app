import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { useConfirmTap } from '../hooks.js';
import { Check, Clock, MapPin, Minus, Phone, Plus } from '../components/Icons.jsx';

// Customer booking page, designed for older guests: one question per block in plain
// words, large type and targets, only bookable times shown, a call button always
// visible, name/phone remembered on this phone.

const LAST_KEY = 'tb_last_booking';
const GUEST_KEY = 'tb_guest';
const DAY_SHORT = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];
const DAY_FULL = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'];
const MONTH_SHORT = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const MONTH_FULL = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];

const d0 = (iso) => new Date(`${iso}T00:00:00Z`);
export const shortDate = (iso) => { const d = d0(iso); return `${DAY_SHORT[d.getUTCDay()]} ${d.getUTCDate()} ${MONTH_SHORT[d.getUTCMonth()]}`; };
export const fullDate = (iso) => { const d = d0(iso); return `วัน${DAY_FULL[d.getUTCDay()]}ที่ ${d.getUTCDate()} ${MONTH_FULL[d.getUTCMonth()]}`; };
const dayName = (iso) => `วัน${DAY_FULL[d0(iso).getUTCDay()]}`;
const tel = (phone) => `tel:${String(phone || '').replace(/\D/g, '')}`;

export const formatPhoneInput = (value) => {
  const d = String(value || '').replace(/\D/g, '').slice(0, 10);
  if (d.length <= 3) return d;
  if (/^0[689]/.test(d)) return d.length <= 6 ? `${d.slice(0, 3)}-${d.slice(3)}` : `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}`;
  return d.length <= 5 ? `${d.slice(0, 3)}-${d.slice(3)}` : `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}`;
};

export const hoursText = (info, iso) => {
  if (!info?.hours?.length || !iso) return '';
  const wd = d0(iso).getUTCDay();
  const h = info.hours.find((x) => x.days.includes(wd));
  if (!h) return 'วันนี้ร้านหยุด';
  return `เปิด ${h.open}–${h.close} น.${info.kitchenClose ? ` · ครัวปิด ${info.kitchenClose} น.` : ''}`;
};

const readJson = (key) => { try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; } };

function BranchInfo({ branch, date }) {
  const info = branch?.info;
  if (!info) return null;
  return (
    <section className="info" aria-label="ข้อมูลร้าน">
      <h2>{branch.fullName}</h2>
      {branch.pictures?.venue?.length > 0 && (
        <div className="venue">
          {branch.pictures.venue.map((src) => <img key={src} src={src} alt="บรรยากาศร้าน" loading="lazy" />)}
        </div>
      )}
      <ul className="facts">
        <li><Clock size={22} /><span>{hoursText(info, date)}</span></li>
        {info.address && <li><MapPin size={22} /><span>{info.address}</span></li>}
        <li><Phone size={22} /><a href={tel(branch.phone)}>{branch.phone}</a></li>
      </ul>
      {info.features.length > 0 && <p className="features">{info.features.map((f) => <span key={f}>{f}</span>)}</p>}
      {info.mapEmbed && (
        <a className="map" href={info.directions} target="_blank" rel="noopener noreferrer" aria-label="เปิดแผนที่นำทางไปร้าน">
          <iframe src={info.mapEmbed} title={`แผนที่ ${branch.fullName}`} loading="lazy" referrerPolicy="no-referrer-when-downgrade" tabIndex={-1} />
        </a>
      )}
      {info.directions && (
        <a className="btn-ghost big-btn" href={info.directions} target="_blank" rel="noopener noreferrer"><MapPin size={22} /> นำทางไปร้าน</a>
      )}
    </section>
  );
}

export default function Book() {
  const params = new URLSearchParams(window.location.search);
  const locked = (params.get('b') || '').toUpperCase();
  const guest = readJson(GUEST_KEY) || {};
  const [branches, setBranches] = useState([]);
  const [branch, setBranch] = useState(locked);
  const [date, setDate] = useState('');
  const [party, setParty] = useState(2);
  const [avail, setAvail] = useState(null);
  const [time, setTime] = useState('');
  const [name, setName] = useState(guest.name || '');
  const [phone, setPhone] = useState(formatPhoneInput(guest.phone || ''));
  const [moreDates, setMoreDates] = useState(false);
  const [errors, setErrors] = useState({});
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null);
  const [tick, setTick] = useState(0);
  const [armed, tapConfirm] = useConfirmTap();

  useEffect(() => {
    api('GET', '/api/public/branches').then((list) => {
      setBranches(list);
      setBranch((b) => (list.some((x) => x.code === b) ? b : list[0]?.code || ''));
    }).catch((e) => setMessage(e.message));
    const last = readJson(LAST_KEY);
    if (last?.code && last?.token) {
      api('GET', `/api/public/bookings/${last.code}?token=${encodeURIComponent(last.token)}`)
        .then(({ booking }) => { if (booking.status === 'booked') setDone({ booking, token: last.token }); else localStorage.removeItem(LAST_KEY); })
        .catch(() => localStorage.removeItem(LAST_KEY));
    }
  }, []);

  useEffect(() => {
    if (!branch) return undefined;
    let stop = false;
    const q = new URLSearchParams({ branch, party: String(party), ...(date ? { date } : {}) });
    api('GET', `/api/public/availability?${q}`).then((data) => {
      if (stop) return;
      if (!date && !data.todayOpen && data.dates[1]) { setDate(data.dates[1].date); return; }
      setAvail(data);
      if (!date) setDate(data.date);
      setTime((t) => (data.slots.some((s) => s.time === t && s.available) ? t : ''));
    }).catch((e) => !stop && setMessage(e.message));
    return () => { stop = true; };
  }, [branch, date, party, tick]);

  const current = branches.find((b) => b.code === branch);
  const maxParty = avail?.maxParty || 20;
  const open = useMemo(() => (avail?.slots || []).filter((s) => s.available), [avail]);
  const dates = avail?.dates || [];
  const offline = avail && !avail.onlineEnabled;
  const digits = phone.replace(/\D/g, '');
  const dateIdx = dates.findIndex((d) => d.date === date);

  let hint = 'กรุณาเลือกเวลา';
  if (time && !name.trim()) hint = 'กรุณากรอกชื่อ';
  else if (time && digits.length < 9) hint = 'กรุณากรอกเบอร์โทรศัพท์';
  const ready = Boolean(time && name.trim() && digits.length >= 9 && !busy);

  const pickBranch = (code) => { setBranch(code); setDate(''); setTime(''); setMoreDates(false); setMessage(''); };
  const pickDate = (iso) => { setDate(iso); setTime(''); setMessage(''); };

  const submit = async () => {
    if (!ready) return;
    setBusy(true); setErrors({}); setMessage('');
    try {
      const res = await api('POST', '/api/public/bookings', { branch, date, time, party, name, phone });
      localStorage.setItem(LAST_KEY, JSON.stringify({ code: res.booking.code, token: res.token }));
      localStorage.setItem(GUEST_KEY, JSON.stringify({ name: name.trim(), phone: digits }));
      window.scrollTo(0, 0);
      setDone(res);
    } catch (e) {
      setErrors(e.fields || {});
      setMessage(e.message);
      if (['full', 'not_enough', 'past'].includes(e.code)) setTime('');
      setTick((t) => t + 1);
    } finally {
      setBusy(false);
    }
  };

  const cancel = async () => {
    try {
      await api('POST', `/api/public/bookings/${done.booking.code}/cancel`, { token: done.token });
      localStorage.removeItem(LAST_KEY);
      setDone(null); setTime(''); setTick((t) => t + 1);
      setMessage('ยกเลิกการจองแล้ว');
    } catch (e) { setMessage(e.message); }
  };

  if (done) {
    const b = done.booking;
    const br = branches.find((x) => x.code === b.branch?.code);
    return (
      <main className="screen big done-screen">
        <div className="done">
          <div className="check"><Check size={30} /></div>
          <h1>จองเรียบร้อยแล้ว</h1>
          <p className="lead">ขอบคุณที่จองกับเรา กรุณาแสดงหน้านี้ที่ร้าน</p>
          <div className="ticket">
            <div className="photo">
              <img src={br?.pictures?.ticket} alt="" />
              <img className="ticket-logo" src={br?.pictures?.logo} alt="โลโก้ SOLAO" />
            </div>
            <div className="t-body">
              <div className="t-when">{fullDate(b.date)}</div>
              <div className="t-time">เวลา {b.time} น. · {b.party} ท่าน</div>
              <div className="t-where">{br?.fullName || b.branch?.name}</div>
              <div className="tear" />
              <div className="t-code">รหัสจอง <b className="code">{b.code}</b></div>
            </div>
          </div>
          <div className="done-actions">
            {br?.info?.directions && <a className="btn big-btn" href={br.info.directions} target="_blank" rel="noopener noreferrer"><MapPin size={22} /> นำทางไปร้าน</a>}
            <a className="btn-ghost big-btn" href={tel(b.branch?.phone)}><Phone size={22} /> โทรหาร้าน</a>
            <button type="button" className="text-btn danger" onClick={() => tapConfirm('cancel', cancel)}>
              {armed === 'cancel' ? 'แตะอีกครั้งเพื่อยกเลิก' : 'ยกเลิกการจอง'}
            </button>
            <button type="button" className="text-btn quiet" onClick={() => { setDone(null); setTime(''); setTick((t) => t + 1); }}>จองอีกโต๊ะ</button>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="screen big book">
      <div className="book-media">
        <div className="hero">
          {branches.map((b) => (
            <img key={b.code} src={b.pictures?.hero} alt={b.fullName} style={{ opacity: b.code === branch ? 1 : 0 }} />
          ))}
          {current && <img className="brand-logo" src={current.pictures?.logo} alt={`โลโก้ ${current.fullName}`} />}
          {current && <a className="call-pill" href={tel(current.phone)}><Phone size={20} /> โทรจอง</a>}
        </div>
      </div>
      <div className="book-body">
        <div className="sheet-top">
          <h1>จองโต๊ะ</h1>
          <p className="lead">{current?.fullName || ' '}</p>
          {current?.notice && <p className="notice-box" role="note">{current.notice}</p>}
        </div>

        {!locked && branches.length > 1 && (
          <div className="q">
            <h2>เลือกสาขา</h2>
            <div className="choice2">
              {branches.map((b) => <button key={b.code} type="button" className="choice" aria-pressed={b.code === branch} onClick={() => pickBranch(b.code)}>{b.name}</button>)}
            </div>
          </div>
        )}

        {offline ? (
          <div className="note">ขออภัย สาขานี้ปิดรับจองออนไลน์ กรุณาโทรจองที่ <a href={tel(current?.phone)}>{current?.phone}</a></div>
        ) : (
          <>
            <div className="q">
              <h2>เลือกวันที่</h2>
              <div className="choice3">
                {dates.slice(0, 2).map((d, i) => {
                  const disabled = (i === 0 && avail && !avail.todayOpen) || d.closed;
                  return (
                    <button key={d.date} type="button" className="choice" disabled={disabled} aria-pressed={d.date === date} onClick={() => { pickDate(d.date); setMoreDates(false); }}>
                      <b>{i === 0 ? 'วันนี้' : 'พรุ่งนี้'}</b>
                      <small>{disabled ? (d.closed ? 'ปิดรับจอง' : 'เต็มแล้ว') : shortDate(d.date)}</small>
                    </button>
                  );
                })}
                <button type="button" className="choice" aria-pressed={dateIdx >= 2} aria-expanded={moreDates} onClick={() => setMoreDates((m) => !m)}>
                  <b>{dateIdx >= 2 ? dayName(date) : 'วันอื่น'}</b>
                  <small>{dateIdx >= 2 ? shortDate(date) : 'เลือกวัน'}</small>
                </button>
              </div>
              {moreDates && (
                <div className="more-dates">
                  {dates.slice(2).map((d) => (
                    <button key={d.date} type="button" className="choice row-choice" disabled={d.closed} aria-pressed={d.date === date}
                      onClick={() => { pickDate(d.date); setMoreDates(false); }}>
                      <b>{dayName(d.date)}</b><span>{d.closed ? 'ปิดรับจอง' : shortDate(d.date)}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="q">
              <h2>เลือกเวลา</h2>
              {avail && open.length === 0 ? (
                <p className="note" style={{ margin: 0 }}>ขออภัย วันนี้โต๊ะเต็มแล้ว กรุณาเลือกวันอื่น หรือ <a href={tel(current?.phone)}>โทรสอบถามร้าน</a></p>
              ) : (
                // Split long lists into lunch / evening so older eyes can find a time fast.
                [{ label: 'กลางวัน', list: open.filter((s) => s.time < '16:00') }, { label: 'เย็น', list: open.filter((s) => s.time >= '16:00') }]
                  .filter((g) => g.list.length)
                  .map((g, i, all) => (
                    <div key={g.label} className="time-group">
                      {all.length > 1 && <h3 className="time-label">{g.label}</h3>}
                      <div className="choice3">
                        {g.list.map((s) => (
                          <button key={s.time} type="button" className="choice time" aria-pressed={s.time === time} onClick={() => { setTime(s.time); setMessage(''); }}>
                            <b>{s.time}</b><small>น.</small>
                          </button>
                        ))}
                      </div>
                    </div>
                  ))
              )}
            </div>

            <div className="q q-row">
              <h2>จำนวนท่าน</h2>
              <div className="stepper">
                <button type="button" className="round" aria-label="ลดจำนวนท่าน" disabled={party <= 1} onClick={() => setParty((p) => Math.max(1, p - 1))}><Minus size={22} /></button>
                <output aria-live="polite">{party}</output>
                <button type="button" className="round solid" aria-label="เพิ่มจำนวนท่าน" disabled={party >= maxParty} onClick={() => setParty((p) => Math.min(maxParty, p + 1))}><Plus size={22} /></button>
              </div>
            </div>
            {party >= maxParty && <p className="hint-line">มากกว่า {maxParty} ท่าน กรุณา<a href={tel(current?.phone)}>โทรจองกับร้าน</a></p>}

            <div className="q">
              <label className="field">ชื่อผู้จอง
                <input type="text" autoComplete="name" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} enterKeyHint="next" />
                {errors.name && <span className="err">{errors.name}</span>}
              </label>
            </div>
            <div className="q">
              <label className="field">เบอร์โทรศัพท์
                <input type="tel" inputMode="numeric" autoComplete="tel" value={phone} maxLength={12}
                  onChange={(e) => setPhone(formatPhoneInput(e.target.value))} enterKeyHint="done" onKeyDown={(e) => e.key === 'Enter' && submit()} />
                {errors.phone && <span className="err">{errors.phone}</span>}
              </label>
            </div>
          </>
        )}
        {message && <div className="note" role="status">{message}</div>}

        <BranchInfo branch={current} date={date || dates[0]?.date} />

      {!offline && (
        <div className="dock">
          {time && <p className="dock-sum">{dateIdx >= 0 ? `${dayName(date)} ${shortDate(date).replace(/^\S+ /, '')}` : ''} · {time} น. · {party} ท่าน</p>}
          <button type="button" className="btn big-btn" disabled={!ready} onClick={submit}>{busy ? 'กำลังจอง…' : ready ? 'ยืนยันการจอง' : hint}</button>
        </div>
      )}
      </div>
    </main>
  );
}
