import React, { useEffect, useState } from 'react';
import { api, uploadImage } from '../api.js';
import { prepareImage } from '../image.js';
import { useConfirmTap } from '../hooks.js';
import { Close, MapPin, Plus } from '../components/Icons.jsx';

const DAYS = ['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'];

function FilePick({ label, onFile, className = 'chip', disabled }) {
  return (
    <label className={`${className}${disabled ? ' is-busy' : ''}`} style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}>
      {label}
      <input type="file" accept="image/*" className="visually-hidden" disabled={disabled}
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onFile(f); }} />
    </label>
  );
}

export function PictureSettings({ b, code, reload, showToast }) {
  const [busy, setBusy] = useState('');
  const [armed, tap] = useConfirmTap();
  const p = b.pictures;
  const upload = async (slot, file) => {
    setBusy(slot);
    try {
      const blob = await prepareImage(file, slot === 'logo' ? { max: 512, square: true } : { max: 1600 });
      await uploadImage(`/api/admin/branches/${code}/pictures/${slot}`, blob);
      showToast('อัปโหลดรูปแล้ว');
    } catch (e) { showToast(e.message || 'อัปโหลดไม่สำเร็จ', true); }
    setBusy('');
    reload();
  };
  const remove = async (path, ok) => {
    try { await api('DELETE', `/api/admin/branches/${code}/pictures/${path}`); showToast(ok); } catch (e) { showToast(e.message, true); }
    reload();
  };
  const rows = [
    { slot: 'hero', title: 'รูปหน้าจอง', hint: 'รูปบนสุดที่ลูกค้าเห็น', shape: 'wide' },
    { slot: 'ticket', title: 'รูปบนใบจอง', hint: 'แสดงหลังจองสำเร็จ', shape: 'wide' },
    { slot: 'logo', title: 'โลโก้', hint: 'ตัดเป็นวงกลมให้เอง', shape: 'round' }
  ];
  return (
    <>
      <div className="sec-h">รูปภาพร้าน <small>ย่อขนาดให้เองก่อนอัปโหลด</small></div>
      <div className="card">
        {rows.map((r) => (
          <div className="line pic-line" key={r.slot}>
            <img className={`pic-thumb ${r.shape}`} src={p[r.slot]} alt={r.title} />
            <span className="pic-text"><b>{r.title}</b><small>{r.hint}</small></span>
            <div className="pic-actions">
              <FilePick label={busy === r.slot ? 'กำลังอัปโหลด…' : 'เปลี่ยนรูป'} disabled={Boolean(busy)} onFile={(f) => upload(r.slot, f)} />
              {p.uploaded[r.slot] && <button type="button" className="chip" onClick={() => tap(`reset-${r.slot}`, () => remove(r.slot, 'ใช้รูปเดิมแล้ว'))}>{armed === `reset-${r.slot}` ? 'แตะอีกครั้ง' : 'ใช้รูปเดิม'}</button>}
            </div>
          </div>
        ))}
      </div>
      <div className="sec-h">รูปบรรยากาศ <small>{p.venue.length}/8 รูป</small></div>
      <div className="venue-edit">
        {p.venue.map((src, i) => (
          <div className="venue-tile" key={src}>
            <img src={src} alt={`รูปบรรยากาศ ${i + 1}`} />
            <button type="button" className="tile-x" aria-label={`ลบรูปบรรยากาศ ${i + 1}`} onClick={() => tap(`v-${i}`, () => remove(`venue/${i}`, 'ลบรูปแล้ว'))}>
              {armed === `v-${i}` ? 'ลบ?' : <Close size={16} />}
            </button>
          </div>
        ))}
        {p.venue.length < 8 && (
          <FilePick className="venue-add" disabled={Boolean(busy)} onFile={(f) => upload('venue', f)}
            label={busy === 'venue' ? 'กำลังอัปโหลด…' : <><Plus size={22} /><span>เพิ่มรูป</span></>} />
        )}
      </div>
    </>
  );
}

export function ShopInfoSettings({ b, code, save }) {
  const [form, setForm] = useState({ fullName: b.fullName, phone: b.phone, address: b.info.address });
  const [hours, setHours] = useState(b.info.hours);
  const [feature, setFeature] = useState('');
  const [mapLink, setMapLink] = useState('');
  useEffect(() => { setForm({ fullName: b.fullName, phone: b.phone, address: b.info.address }); setHours(b.info.hours); }, [b]);
  const patch = (body, ok) => save(() => api('PATCH', `/api/admin/branches/${code}/info`, body), ok);
  const blurSave = (key, current) => () => { if (form[key] !== current) patch({ [key]: form[key] }); };
  const saveHours = (next) => { setHours(next); if (next.every((h) => h.days.length && h.open && h.close)) patch({ hours: next }); };
  const used = new Set(hours.flatMap((h) => h.days));
  const mapUrl = b.info.lat != null ? `https://www.google.com/maps/search/?api=1&query=${b.info.lat},${b.info.lng}` : null;

  return (
    <>
      <div className="sec-h">ข้อมูลร้าน <small>ลูกค้าเห็นในหน้าจอง</small></div>
      <div className="card form-card">
        <label className="field">ชื่อร้าน<input value={form.fullName} maxLength={120} onChange={(e) => setForm({ ...form, fullName: e.target.value })} onBlur={blurSave('fullName', b.fullName)} /></label>
        <label className="field">เบอร์โทรร้าน<input type="tel" inputMode="tel" value={form.phone} maxLength={14} onChange={(e) => setForm({ ...form, phone: e.target.value })} onBlur={blurSave('phone', b.phone)} /></label>
        <label className="field">ที่อยู่<textarea rows={3} value={form.address} maxLength={200} onChange={(e) => setForm({ ...form, address: e.target.value })} onBlur={blurSave('address', b.info.address)} /></label>
      </div>

      <div className="sec-h">เวลาเปิด–ปิด</div>
      <div className="card">
        {hours.map((h, i) => (
          <div className="line stack" key={i}>
            <div className="day-chips">
              {DAYS.map((d, wd) => {
                const on = h.days.includes(wd);
                const takenElsewhere = !on && used.has(wd);
                return (
                  <button key={d} type="button" className="day-chip" aria-pressed={on} disabled={takenElsewhere}
                    onClick={() => saveHours(hours.map((x, j) => (j === i ? { ...x, days: on ? x.days.filter((v) => v !== wd) : [...x.days, wd].sort() } : x)))}>{d}</button>
                );
              })}
            </div>
            <div className="time-row">
              <input type="time" value={h.open} aria-label="เวลาเปิด" onChange={(e) => setHours(hours.map((x, j) => (j === i ? { ...x, open: e.target.value } : x)))} onBlur={() => saveHours(hours)} />
              <span>ถึง</span>
              <input type="time" value={h.close} aria-label="เวลาปิด" onChange={(e) => setHours(hours.map((x, j) => (j === i ? { ...x, close: e.target.value } : x)))} onBlur={() => saveHours(hours)} />
              {hours.length > 1 && <button type="button" className="icon-btn" aria-label="ลบช่วงเวลานี้" onClick={() => saveHours(hours.filter((_, j) => j !== i))}><Close size={16} /></button>}
            </div>
          </div>
        ))}
        {used.size < 7 && (
          <div className="line">
            <button type="button" className="chip" onClick={() => setHours([...hours, { days: [], open: '10:30', close: '21:00' }])}>+ เพิ่มช่วงเวลา</button>
          </div>
        )}
        <div className="line">
          <span>ครัวปิด</span>
          <input type="time" className="time-input" value={b.info.kitchenClose} aria-label="เวลาครัวปิด" onChange={(e) => patch({ kitchenClose: e.target.value })} />
          {b.info.kitchenClose && <button type="button" className="chip" onClick={() => patch({ kitchenClose: '' })}>ไม่ระบุ</button>}
        </div>
      </div>

      <div className="sec-h">จุดเด่นร้าน <small>เช่น ห้องแอร์ ที่จอดรถ</small></div>
      <div className="chips" style={{ padding: '0 20px' }}>
        {b.info.features.map((f) => (
          <span className="pill" key={f}>{f}
            <button type="button" className="icon-btn" style={{ width: 32, height: 32 }} aria-label={`ลบ ${f}`} onClick={() => patch({ features: b.info.features.filter((x) => x !== f) })}><Close size={14} /></button>
          </span>
        ))}
      </div>
      <div className="add-row">
        <input value={feature} maxLength={40} placeholder="เพิ่มจุดเด่น" onChange={(e) => setFeature(e.target.value)} aria-label="จุดเด่นใหม่" />
        <button type="button" className="chip" disabled={!feature.trim() || b.info.features.length >= 8}
          onClick={() => { patch({ features: [...b.info.features, feature.trim()] }); setFeature(''); }}>+ เพิ่ม</button>
      </div>

      <div className="sec-h">ตำแหน่งบนแผนที่</div>
      <div className="card">
        <div className="line">
          <MapPin size={20} />
          <span style={{ fontWeight: 400 }}>{b.info.lat != null ? `${b.info.lat.toFixed(5)}, ${b.info.lng.toFixed(5)}` : 'ยังไม่ได้ตั้ง'}</span>
          {mapUrl && <a className="chip" href={mapUrl} target="_blank" rel="noopener noreferrer" style={{ display: 'inline-flex', alignItems: 'center', textDecoration: 'none' }}>ดูแผนที่</a>}
        </div>
      </div>
      <div className="add-row">
        <input value={mapLink} placeholder="วางลิงก์ Google Maps" onChange={(e) => setMapLink(e.target.value)} aria-label="ลิงก์ Google Maps" />
        <button type="button" className="chip" disabled={!mapLink.trim()} onClick={() => { patch({ map: mapLink.trim() }, 'บันทึกตำแหน่งแล้ว'); setMapLink(''); }}>บันทึก</button>
      </div>
    </>
  );
}
