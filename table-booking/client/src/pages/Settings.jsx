import React, { useCallback, useEffect, useState } from 'react';
import { api, session } from '../api.js';
import { useToast } from '../hooks.js';
import { navigate } from '../router.js';
import { PinLogin } from './Staff.jsx';
import { PictureSettings, ShopInfoSettings } from './ShopSettings.jsx';
import { Back, Close, Minus, Plus } from '../components/Icons.jsx';

const NO_SHOW = [{ v: 15, t: '15 น.' }, { v: 30, t: '30 น.' }, { v: 60, t: '1 ชม.' }, { v: 0, t: 'ปิด' }];
const ADVANCE = [3, 7, 14, 30];

const Switch = ({ on, label, onChange }) => (
  <button type="button" role="switch" aria-checked={on} aria-label={label} className="switch" onClick={() => onChange(!on)} />
);

export default function Settings() {
  const [auth, setAuth] = useState(session.get());
  const [list, setList] = useState(null);
  const [code, setCode] = useState('KK');
  const [newTime, setNewTime] = useState('');
  const [newClosure, setNewClosure] = useState('');
  const [pin, setPin] = useState('');
  const [toast, showToast] = useToast();

  const load = useCallback(async () => {
    try { setList(await api('GET', '/api/admin/branches')); } catch (e) {
      if (e.status === 401 || e.status === 403) { session.clear(); setAuth(null); } else showToast(e.message, true);
    }
  }, [showToast]);
  useEffect(() => { if (auth?.role === 'admin') load(); }, [auth, load]);

  if (!auth || auth.role !== 'admin') {
    return <PinLogin title="ตั้งค่าจอง" branchPick={false} onDone={() => setAuth(session.get())} />;
  }
  const b = list?.find((x) => x.code === code);

  const save = async (fn, ok = 'บันทึกแล้ว') => {
    try { await fn(); showToast(ok); await load(); } catch (e) { showToast(e.message, true); await load(); }
  };
  const setSetting = (patch) => save(() => api('PATCH', `/api/admin/branches/${code}`, patch));
  const putSlots = (slots) => save(() => api('PUT', `/api/admin/branches/${code}/slots`, slots));
  const bookingLink = `${window.location.origin}/?b=${code.toLowerCase()}`;

  return (
    <main className="screen settings">
      {toast && <div className={`toast${toast.bad ? ' bad' : ''}`} role="status">{toast.text}</div>}
      <div className="bar appbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
          <button type="button" className="icon-btn" aria-label="กลับคิวจอง" style={{ marginLeft: -10 }} onClick={() => navigate('/staff')}><Back /></button>
          <h1>ตั้งค่าจอง</h1>
        </div>
        <div className="seg">
          {(list || []).map((x) => <button key={x.code} type="button" aria-pressed={x.code === code} onClick={() => setCode(x.code)}>{x.name}</button>)}
        </div>
      </div>
      {!b ? <div className="empty">…</div> : (
        <div style={{ paddingBottom: 40 }}>
          <div className="card">
            <div className="line"><span>รับจองผ่านลิงก์</span><Switch on={b.settings.onlineEnabled} label="รับจองผ่านลิงก์" onChange={(v) => setSetting({ onlineEnabled: v })} /></div>
            <div className="line">
              <span style={{ fontWeight: 400, fontSize: 14, color: 'var(--muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{bookingLink}</span>
              <button type="button" className="chip" onClick={() => navigator.clipboard?.writeText(bookingLink).then(() => showToast('คัดลอกลิงก์แล้ว'))}>คัดลอก</button>
            </div>
          </div>

          <div className="card">
            <div className="line"><i className="dot live" /><span>เปิดโต๊ะใน POS = มาแล้ว</span><Switch on={b.settings.posAutoArrive} label="เปิดโต๊ะใน POS แล้วขึ้นมาแล้วเอง" onChange={(v) => setSetting({ posAutoArrive: v })} /></div>
            <div className="line stack"><span>ไม่มา ถ้าเลยเวลาจอง</span>
              <div className="chips">{NO_SHOW.map((o) => <button key={o.v} type="button" className="chip" aria-pressed={b.settings.noShowMinutes === o.v} onClick={() => setSetting({ noShowMinutes: o.v })}>{o.t}</button>)}</div>
            </div>
          </div>

          <div className="sec-h">รอบเวลา <small>ที่นั่งต่อรอบ</small></div>
          <div className="slot-list">
            {b.slots.map((s, i) => {
              const change = (cap) => putSlots(b.slots.map((x, j) => (j === i ? { ...x, capacity: cap } : x)));
              return (
                <div className="slot-row" key={s.time}>
                  <b>{s.time}</b>
                  <button type="button" className="icon-btn" aria-label={`ลดที่นั่ง ${s.time}`} disabled={s.capacity <= 1} onClick={() => change(Math.max(1, s.capacity - 5))}><Minus size={16} /></button>
                  <output>{s.capacity}</output>
                  <button type="button" className="icon-btn" aria-label={`เพิ่มที่นั่ง ${s.time}`} onClick={() => change(Math.min(500, s.capacity + 5))}><Plus size={16} /></button>
                  <button type="button" className="icon-btn" aria-label={`ลบรอบ ${s.time}`} style={{ color: 'var(--muted-2)' }} onClick={() => putSlots(b.slots.filter((_, j) => j !== i))}><Close size={16} /></button>
                </div>
              );
            })}
          </div>
          <div className="add-row">
            <input type="time" step="1800" value={newTime} onChange={(e) => setNewTime(e.target.value)} aria-label="เวลารอบใหม่" />
            <button type="button" className="chip" disabled={!newTime || b.slots.some((s) => s.time === newTime)}
              onClick={() => { putSlots([...b.slots, { time: newTime, capacity: 30 }]); setNewTime(''); }}>+ เพิ่มรอบ</button>
          </div>

          <div className="sec-h">จองล่วงหน้าได้</div>
          <div className="chips" style={{ padding: '0 20px' }}>
            {ADVANCE.map((d) => <button key={d} type="button" className="chip" aria-pressed={b.settings.advanceDays === d} onClick={() => setSetting({ advanceDays: d })}>{d} วัน</button>)}
          </div>

          <div className="sec-h">ปิดรับจอง</div>
          <div className="chips" style={{ padding: '0 20px' }}>
            {b.closures.map((c) => (
              <span className="pill" key={c.date}>{c.date.split('-').reverse().slice(0, 2).join('/')}
                <button type="button" className="icon-btn" style={{ width: 32, height: 32 }} aria-label={`เปิดรับจองวันที่ ${c.date}`}
                  onClick={() => save(() => api('DELETE', `/api/admin/branches/${code}/closures/${c.date}`))}><Close size={14} /></button>
              </span>
            ))}
          </div>
          <div className="add-row">
            <input type="date" value={newClosure} onChange={(e) => setNewClosure(e.target.value)} aria-label="วันที่ปิดรับจอง" />
            <button type="button" className="chip" disabled={!newClosure} onClick={() => { save(() => api('POST', `/api/admin/branches/${code}/closures`, { date: newClosure })); setNewClosure(''); }}>+ ปิดวันนี้</button>
          </div>

          <PictureSettings b={b} code={code} reload={load} showToast={showToast} />
          <ShopInfoSettings b={b} code={code} save={save} />

          <div className="sec-h">PIN พนักงาน {b.name} <small>{b.hasStaffPin ? 'ตั้งแล้ว' : 'ยังไม่ตั้ง'}</small></div>
          <div className="add-row">
            <input type="password" inputMode="numeric" autoComplete="new-password" maxLength={8} placeholder="4–8 หลัก" value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} aria-label="PIN ใหม่" />
            <button type="button" className="chip" disabled={pin.length < 4} onClick={() => { save(() => api('PUT', `/api/admin/branches/${code}/pin`, { pin }), 'เปลี่ยน PIN แล้ว'); setPin(''); }}>ตั้ง PIN</button>
          </div>
          <div style={{ padding: '28px 20px 0' }}>
            <button type="button" className="text-btn" style={{ color: 'var(--muted)' }} onClick={() => { session.clear(); setAuth(null); }}>ออกจากระบบ</button>
          </div>
        </div>
      )}
    </main>
  );
}
