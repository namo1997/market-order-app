import React, { useEffect, useState } from 'react';
import { Left, Right } from './Icons.jsx';

const WEEKDAYS = ['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'];
const DAY_FULL = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'];
const MONTHS = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
const MONTHS_SHORT = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];

const monthOf = (iso) => iso.slice(0, 7);
const shiftMonth = (key, n) => {
  const [y, m] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
};
const dayLabel = (iso) => {
  const d = new Date(`${iso}T00:00:00Z`);
  return `วัน${DAY_FULL[d.getUTCDay()]}ที่ ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
};

// "31 ม.ค. 70" (Buddhist year)
export const thaiShortDate = (iso) => {
  const d = new Date(`${iso}T00:00:00Z`);
  return `${d.getUTCDate()} ${MONTHS_SHORT[d.getUTCMonth()]} ${String((d.getUTCFullYear() + 543) % 100).padStart(2, '0')}`;
};

// Month calendar (Sunday first, Buddhist year). Days before `min`, after `max` or for
// which isOff(date) is true cannot be picked; isOff days inside the range are struck out.
export default function Calendar({ value, min, max, today, isOff = () => false, onPick, label = 'ปฏิทิน', className = '' }) {
  const [month, setMonth] = useState(monthOf(value || min));
  useEffect(() => { if (value) setMonth(monthOf(value)); }, [value]);

  const [y, m] = month.split('-').map(Number);
  const lead = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
  const count = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const days = Array.from({ length: count }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`);
  const canPrev = month > monthOf(min);
  const canNext = month < monthOf(max);
  const nav = canPrev || canNext;

  return (
    <div className={`cal ${className}`} role="group" aria-label={label}>
      <div className="cal-head">
        {nav && <button type="button" className="cal-nav" aria-label="เดือนก่อน" disabled={!canPrev} onClick={() => setMonth(shiftMonth(month, -1))}><Left size={22} /></button>}
        <b aria-live="polite">{MONTHS[m - 1]} {y + 543}</b>
        {nav && <button type="button" className="cal-nav" aria-label="เดือนถัดไป" disabled={!canNext} onClick={() => setMonth(shiftMonth(month, 1))}><Right size={22} /></button>}
      </div>
      <div className="cal-grid">
        {WEEKDAYS.map((w) => <span key={w} className="cal-wd" aria-hidden="true">{w}</span>)}
        {Array.from({ length: lead }, (_, i) => <span key={`lead-${i}`} />)}
        {days.map((iso) => {
          const inRange = iso >= min && iso <= max;
          const off = inRange && isOff(iso);
          return (
            <button key={iso} type="button" className={`cal-day${off ? ' off' : ''}`} disabled={!inRange || off}
              aria-pressed={iso === value} aria-current={iso === today ? 'date' : undefined} aria-label={dayLabel(iso)}
              onClick={() => onPick(iso)}>
              {Number(iso.slice(8))}
            </button>
          );
        })}
      </div>
    </div>
  );
}
