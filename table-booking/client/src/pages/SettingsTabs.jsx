import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { useConfirmTap } from '../hooks.js';
import { Close, Minus, Plus } from '../components/Icons.jsx';
import Calendar, { thaiShortDate } from '../components/Calendar.jsx';

const DAYS = ['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'];
const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];
const step = (cap) => (cap > 10 ? 5 : 1);
const addDays = (date, n) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const shortDate = (date) => {
  const d = new Date(`${date}T00:00:00Z`);
  return `${DAYS[d.getUTCDay()]}. ${d.getUTCDate()}/${d.getUTCMonth() + 1}`;
};

export const Switch = ({ on, label, onChange }) => (
  <button type="button" role="switch" aria-checked={on} aria-label={label} className="switch" onClick={() => onChange(!on)} />
);

function Stepper({ value, min = 1, label, onChange }) {
  return (
    <span className="mini-stepper">
      <button type="button" className="icon-btn" aria-label={`ลด ${label}`} disabled={value <= min} onClick={() => onChange(Math.max(min, value - step(value - 1)))}><Minus size={16} /></button>
      <output>{value}</output>
      <button type="button" className="icon-btn" aria-label={`เพิ่ม ${label}`} onClick={() => onChange(Math.min(500, value + step(value)))}><Plus size={16} /></button>
    </span>
  );
}

// ---------- รายวัน: เปิด/ปิดทั้งวัน, ปิดบางรอบ, ปรับที่นั่ง, เพิ่มรอบพิเศษ ของวันเดียว ----------
export function DayTab({ b, code, showToast, reload }) {
  const today = b.today;
  const [date, setDate] = useState(today);
  const [day, setDay] = useState(null);
  const [newTime, setNewTime] = useState('');
  const [armed, tap] = useConfirmTap();

  const load = useCallback(async () => {
    try { setDay(await api('GET', `/api/admin/branches/${code}/day?date=${date}`)); } catch (e) { showToast(e.message, true); }
  }, [code, date, showToast]);
  useEffect(() => { setDay(null); load(); }, [load]);

  const saveRounds = async (rounds, ok = 'บันทึกแล้ว') => {
    setDay((d) => ({ ...d, rounds }));
    try {
      setDay(await api('PUT', `/api/admin/branches/${code}/day/${date}`, { rounds: rounds.map(({ time, capacity }) => ({ time, capacity })) }));
      showToast(ok);
      reload();
    } catch (e) { showToast(e.message, true); load(); }
  };
  const setClosed = async (closed) => {
    try {
      if (closed) await api('POST', `/api/admin/branches/${code}/closures`, { date });
      else await api('DELETE', `/api/admin/branches/${code}/closures/${date}`);
      showToast(closed ? 'ปิดรับจองแล้ว' : 'เปิดรับจองแล้ว');
      await load();
      reload();
    } catch (e) { showToast(e.message, true); }
  };
  const resetDay = async () => {
    try { setDay(await api('DELETE', `/api/admin/branches/${code}/day/${date}`)); showToast('กลับเป็นรอบปกติแล้ว'); reload(); } catch (e) { showToast(e.message, true); }
  };

  const tomorrow = addDays(today, 1);
  const quick = [{ date: today, text: 'วันนี้' }, { date: tomorrow, text: 'พรุ่งนี้' }];
  const special = b.specialDays.filter((d) => d.date !== today && d.date !== tomorrow);
  const isPreset = quick.some((q) => q.date === date) || special.some((d) => d.date === date);
  const changedDates = new Set(b.specialDays.map((d) => d.date));

  return (
    <>
      <div className="date-strip">
        {quick.map((q) => (
          <button key={q.date} type="button" className="chip" aria-pressed={q.date === date} onClick={() => setDate(q.date)}>
            {q.text}{changedDates.has(q.date) && <i className="mark" aria-label="ปรับพิเศษ" />}
          </button>
        ))}
        {special.map((d) => (
          <button key={d.date} type="button" className="chip" aria-pressed={d.date === date} onClick={() => setDate(d.date)}>
            {shortDate(d.date)}<i className="mark" aria-label="ปรับพิเศษ" />
          </button>
        ))}
        <label className={`chip date-pick${!isPreset ? ' on' : ''}`}>
          {!isPreset ? shortDate(date) : 'เลือกวัน'}
          <input type="date" min={today} value={date} aria-label="เลือกวันที่" onChange={(e) => e.target.value && setDate(e.target.value)} />
        </label>
      </div>

      {!day ? <div className="empty">…</div> : (
        <>
          <div className="sec-h">{day.label}{day.changed && <small className="tag-sun">ปรับพิเศษ</small>}</div>
          <div className="card">
            <div className="line"><span>เปิดรับจอง</span><Switch on={!day.closed} label={`เปิดรับจอง ${day.label}`} onChange={(on) => setClosed(!on)} /></div>
          </div>

          {!day.closed && (
            <>
              <div className="slot-list" style={{ marginTop: 12 }}>
                {day.rounds.length === 0 && <div className="slot-row"><span className="muted">ไม่มีรอบ</span></div>}
                {day.rounds.map((r, i) => {
                  const open = r.capacity > 0;
                  const update = (capacity) => saveRounds(day.rounds.map((x, j) => (j === i ? { ...x, capacity } : x)));
                  return (
                    <div className={`round-row${open ? '' : ' off'}`} key={r.time}>
                      <b>{r.time}</b>
                      <span className="round-meta">
                        {r.extra && <em className="tag-sun">รอบพิเศษ</em>}
                        <small>{open ? `จอง ${r.booked}/${r.capacity}` : r.booked ? `ปิด · มีจอง ${r.booked}` : 'ปิดรอบนี้'}</small>
                      </span>
                      {open && <Stepper value={r.capacity} label={`ที่นั่ง ${r.time}`} onChange={update} />}
                      <Switch on={open} label={`เปิดรอบ ${r.time}`} onChange={(on) => update(on ? (r.weekly || 20) : 0)} />
                    </div>
                  );
                })}
              </div>
              <div className="add-row">
                <input type="time" step="1800" value={newTime} onChange={(e) => setNewTime(e.target.value)} aria-label="เวลารอบพิเศษ" />
                <button type="button" className="chip" disabled={!newTime || day.rounds.some((r) => r.time === newTime && r.capacity > 0)}
                  onClick={() => {
                    const rest = day.rounds.filter((r) => r.time !== newTime);
                    saveRounds([...rest, { time: newTime, capacity: 20, booked: 0, extra: true }].sort((a, c) => a.time.localeCompare(c.time)), `เพิ่มรอบ ${newTime}`);
                    setNewTime('');
                  }}>+ รอบพิเศษ</button>
              </div>
            </>
          )}
          {day.changed && (
            <div style={{ padding: '18px 20px 0' }}>
              <button type="button" className="chip" onClick={() => tap('reset', resetDay)}>{armed === 'reset' ? 'แตะอีกครั้งเพื่อยืนยัน' : 'กลับเป็นรอบปกติ'}</button>
            </div>
          )}
        </>
      )}
    </>
  );
}

// ---------- รอบเวลา: รอบประจำสัปดาห์ เลือกวันที่มีรอบได้ ----------
export function RoundsTab({ b, code, save }) {
  const [newTime, setNewTime] = useState('');
  const [armed, tap] = useConfirmTap();
  const put = (slots, ok) => save(() => api('PUT', `/api/admin/branches/${code}/slots`, slots.map(({ time, capacity, days }) => ({ time, capacity, days }))), ok);
  return (
    <>
      <div className="sec-h">รอบประจำ <small>วันที่ขีดฆ่า = ไม่มีรอบ</small></div>
      <div className="slot-list">
        {b.slots.map((s, i) => {
          const days = s.days || ALL_DAYS;
          const change = (patch) => put(b.slots.map((x, j) => (j === i ? { ...x, ...patch } : x)));
          return (
            <div className="weekly-row" key={s.time}>
              <div className="weekly-top">
                <b>{s.time}</b>
                <Stepper value={s.capacity} label={`ที่นั่ง ${s.time}`} onChange={(capacity) => change({ capacity })} />
                <button type="button" className="icon-btn" aria-label={`ลบรอบ ${s.time}`} onClick={() => tap(`del-${s.time}`, () => put(b.slots.filter((_, j) => j !== i), `ลบรอบ ${s.time} แล้ว`))}>
                  {armed === `del-${s.time}` ? <small className="confirm">ลบ?</small> : <Close size={16} />}
                </button>
              </div>
              <div className="day-chips">
                {DAYS.map((d, wd) => {
                  const on = days.includes(wd);
                  return (
                    <button key={d} type="button" className="day-chip" aria-pressed={on} aria-label={`${s.time} วัน${d}`}
                      disabled={on && days.length === 1}
                      onClick={() => change({ days: on ? days.filter((x) => x !== wd) : [...days, wd].sort() })}>{d}</button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
      <div className="add-row">
        <input type="time" step="1800" value={newTime} onChange={(e) => setNewTime(e.target.value)} aria-label="เวลารอบใหม่" />
        <button type="button" className="chip" disabled={!newTime || b.slots.some((s) => s.time === newTime)}
          onClick={() => { put([...b.slots, { time: newTime, capacity: 30, days: null }], `เพิ่มรอบ ${newTime}`); setNewTime(''); }}>+ เพิ่มรอบ</button>
      </div>
    </>
  );
}

// ---------- กติกา ----------
const ADVANCE = [7, 14, 30];
const LEAD = [{ v: 0, t: 'ทันที' }, { v: 30, t: '30 น.' }, { v: 60, t: '1 ชม.' }, { v: 120, t: '2 ชม.' }];
const MAX_PARTY = [10, 15, 20, 30];
const NO_SHOW = [{ v: 15, t: '15 น.' }, { v: 30, t: '30 น.' }, { v: 60, t: '1 ชม.' }, { v: 0, t: 'ปิด' }];

export function RulesTab({ b, code, save, showToast }) {
  const st = b.settings;
  const [notice, setNotice] = useState(st.notice || '');
  const [pickUntil, setPickUntil] = useState(false);
  useEffect(() => { setNotice(st.notice || ''); }, [st.notice]);
  const set = (patch) => save(() => api('PATCH', `/api/admin/branches/${code}`, patch));
  // "Open until a date" only counts while it is past the rolling window.
  const rolling = addDays(b.today, st.advanceDays);
  const until = st.advanceUntil && st.advanceUntil > rolling ? st.advanceUntil : null;
  const advance = ADVANCE.includes(st.advanceDays) ? ADVANCE : [st.advanceDays, ...ADVANCE].sort((x, y) => x - y);
  const link = `${window.location.origin}/?b=${code.toLowerCase()}`;
  const Chips = ({ items, value, k }) => (
    <div className="chips">{items.map((o) => <button key={o.v} type="button" className="chip" aria-pressed={value === o.v} onClick={() => set({ [k]: o.v })}>{o.t}</button>)}</div>
  );
  return (
    <>
      <div className="card">
        <div className="line"><span>รับจองผ่านลิงก์</span><Switch on={st.onlineEnabled} label="รับจองผ่านลิงก์" onChange={(v) => set({ onlineEnabled: v })} /></div>
        <div className="line">
          <span className="link-text">{link}</span>
          <button type="button" className="chip" onClick={() => navigator.clipboard?.writeText(link).then(() => showToast('คัดลอกลิงก์แล้ว'))}>คัดลอก</button>
        </div>
      </div>

      <div className="sec-h">ประกาศบนหน้าจอง <small>{notice.length}/200</small></div>
      <div className="card form-card">
        <textarea rows={2} maxLength={200} value={notice} placeholder="เช่น 31 ธ.ค. เปิดถึง 23:00 น." aria-label="ประกาศบนหน้าจอง"
          onChange={(e) => setNotice(e.target.value)} onBlur={() => notice.trim() !== (st.notice || '') && set({ notice })} />
      </div>

      <div className="card">
        <div className="line stack">
          <span>จองล่วงหน้าได้</span>
          <div className="chips">
            {advance.map((d) => (
              <button key={d} type="button" className="chip" aria-pressed={!until && st.advanceDays === d}
                onClick={() => { setPickUntil(false); set({ advanceDays: d, advanceUntil: null }); }}>{d} วัน</button>
            ))}
            <button type="button" className="chip" aria-pressed={Boolean(until)} aria-expanded={pickUntil} onClick={() => setPickUntil((p) => !p)}>
              {until ? `ถึง ${thaiShortDate(until)}` : 'เลือกวันที่'}
            </button>
          </div>
          {pickUntil && (
            <Calendar className="small" label="เปิดจองถึงวันที่" value={until} min={addDays(rolling, 1)} max={addDays(b.today, 366)} today={b.today}
              onPick={(iso) => { setPickUntil(false); set({ advanceUntil: iso }); }} />
          )}
          {until && <small className="muted">พ้นวันนั้นแล้วกลับเป็น {st.advanceDays} วัน</small>}
        </div>
        <div className="line stack"><span>ต้องจองก่อนถึงเวลา</span><Chips k="leadMinutes" value={st.leadMinutes} items={LEAD} /></div>
        <div className="line stack"><span>จองได้สูงสุดต่อครั้ง</span><Chips k="maxParty" value={st.maxParty} items={MAX_PARTY.map((n) => ({ v: n, t: `${n} ท่าน` }))} /></div>
      </div>

      <div className="card">
        <div className="line"><i className="dot live" /><span>เปิดโต๊ะใน POS = มาแล้ว</span><Switch on={st.posAutoArrive} label="เปิดโต๊ะใน POS แล้วขึ้นมาแล้วเอง" onChange={(v) => set({ posAutoArrive: v })} /></div>
        <div className="line stack"><span>ไม่มา ถ้าเลยเวลาจอง</span><Chips k="noShowMinutes" value={st.noShowMinutes} items={NO_SHOW} /></div>
        <div className="line"><span>พนักงานรับจองเกินที่นั่งได้</span><Switch on={st.staffOverbook} label="พนักงานรับจองเกินที่นั่งได้" onChange={(v) => set({ staffOverbook: v })} /></div>
      </div>
    </>
  );
}

// ---------- โต๊ะ ----------
// "12", "10-19", "V1-V5" (or "V1-5") -> table names
const expandTables = (text) => text.toUpperCase().split(/[\s,]+/).filter(Boolean).flatMap((part) => {
  const m = /^([A-Z]*)(\d+)-([A-Z]*)(\d+)$/.exec(part);
  if (!m || (m[3] && m[3] !== m[1])) return [part];
  const [a, z] = [Number(m[2]), Number(m[4])];
  if (z < a || z - a > 79) return [part];
  return Array.from({ length: z - a + 1 }, (_, i) => `${m[1]}${a + i}`);
});
const byTable = (x, y) => x.localeCompare(y, 'en', { numeric: true });

export function TablesTab({ b, code, save }) {
  const [adds, setAdds] = useState({});
  const [labels, setLabels] = useState({});
  const [newGroup, setNewGroup] = useState('');
  const [armed, tap] = useConfirmTap();
  const groups = b.tableGroups;
  const put = (next, ok) => save(() => api('PUT', `/api/admin/branches/${code}/tables`, { groups: next }), ok);
  const count = groups.reduce((n, g) => n + g.tables.length, 0);
  return (
    <>
      <div className="sec-h">ผังโต๊ะ <small>{count} โต๊ะ</small></div>
      {groups.map((g, gi) => (
        <div className="card table-group" key={`${gi}-${g.label}`}>
          <div className="line">
            <input className="group-name" value={labels[gi] ?? g.label} maxLength={20} aria-label="ชื่อกลุ่มโต๊ะ"
              onChange={(e) => setLabels({ ...labels, [gi]: e.target.value })}
              onBlur={() => { const v = (labels[gi] ?? g.label).trim(); if (v && v !== g.label) put(groups.map((x, j) => (j === gi ? { ...x, label: v } : x))); setLabels({}); }} />
            <button type="button" className="icon-btn" aria-label={`ลบกลุ่ม ${g.label}`} onClick={() => tap(`g-${gi}`, () => put(groups.filter((_, j) => j !== gi), 'ลบกลุ่มแล้ว'))}>
              {armed === `g-${gi}` ? <small className="confirm">ลบ?</small> : <Close size={16} />}
            </button>
          </div>
          <div className="table-chips">
            {g.tables.map((t) => (
              <button key={t} type="button" className={`tchip${armed === `t-${t}` ? ' armed' : ''}`} aria-label={`ลบโต๊ะ ${t}`}
                onClick={() => tap(`t-${t}`, () => put(groups.map((x, j) => (j === gi ? { ...x, tables: x.tables.filter((y) => y !== t) } : x)), `ลบโต๊ะ ${t} แล้ว`))}>
                {armed === `t-${t}` ? 'ลบ?' : t}
              </button>
            ))}
          </div>
          <div className="add-row inset">
            <input value={adds[gi] || ''} placeholder="เช่น 12 หรือ 10-19 หรือ V1-V5" aria-label={`เพิ่มโต๊ะในกลุ่ม ${g.label}`} onChange={(e) => setAdds({ ...adds, [gi]: e.target.value })} />
            <button type="button" className="chip" disabled={!(adds[gi] || '').trim()}
              onClick={() => {
                const extra = expandTables(adds[gi]).filter((t) => !groups.some((x) => x.tables.includes(t)));
                put(groups.map((x, j) => (j === gi ? { ...x, tables: [...x.tables, ...extra].sort(byTable) } : x)), extra.length ? `เพิ่ม ${extra.length} โต๊ะ` : 'มีโต๊ะนี้แล้ว');
                setAdds({ ...adds, [gi]: '' });
              }}>+ เพิ่ม</button>
          </div>
        </div>
      ))}
      <div className="add-row">
        <input value={newGroup} maxLength={20} placeholder="ชื่อกลุ่มใหม่ เช่น สวน" aria-label="ชื่อกลุ่มโต๊ะใหม่" onChange={(e) => setNewGroup(e.target.value)} />
        <button type="button" className="chip" disabled={!newGroup.trim()} onClick={() => { put([...groups, { label: newGroup.trim(), tables: [] }], 'เพิ่มกลุ่มแล้ว'); setNewGroup(''); }}>+ กลุ่ม</button>
      </div>
      <p className="hint">แตะเลขโต๊ะ 2 ครั้งเพื่อลบ · เลขโต๊ะต้องตรงกับ POS</p>
    </>
  );
}
