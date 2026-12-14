import crypto from 'node:crypto';
import { addDays, bangkokParts, daysBetween, isDateString, toMinutes } from '../time.js';

export const ACTIVE_STATUSES = new Set(['booked', 'arrived']);
export const STATUSES = new Set(['booked', 'arrived', 'no_show', 'cancelled']);

export class BookingError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

export const normalizePhone = (value) => String(value ?? '').replace(/\D/g, '');

// Thai numbers: mobile 0[689]xxxxxxxx (10 digits) or landline 0xxxxxxxx (9 digits).
export const isValidPhone = (digits) => /^0\d{8,9}$/.test(digits);

export const cleanName = (value) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);

export const formatPhone = (digits) => {
  if (digits.length === 10) return `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}`;
  if (digits.length === 9) return `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}`;
  return digits;
};

const CODE_ALPHABET = 'ACDEFGHJKMNPQRTUVWXY34679';
export const newBookingCode = (branchCode) => {
  const bytes = crypto.randomBytes(4);
  let out = '';
  for (const b of bytes) out += CODE_ALPHABET[b % CODE_ALPHABET.length];
  return `${branchCode}-${out}`;
};

export const newCancelToken = () => crypto.randomBytes(18).toString('base64url');

export const seatsUsed = (bookings, date, time) => bookings
  .filter((b) => b.date === date && b.time === time && ACTIVE_STATUSES.has(b.status))
  .reduce((sum, b) => sum + Number(b.party || 0), 0);

export const weekdayOf = (date) => new Date(`${date}T00:00:00Z`).getUTCDay();

// The rounds of one date: weekly rounds that run on that weekday (days empty = every day),
// then that date's own changes. A change with capacity 0 closes the round for the day; a
// time that is not a weekly round adds a round for that day only.
export const slotsForDate = (slots, overrides, date) => {
  const wd = weekdayOf(date);
  const map = new Map();
  for (const s of slots || []) {
    if (s.active === false) continue;
    if (Array.isArray(s.days) && s.days.length && !s.days.includes(wd)) continue;
    map.set(s.time, { time: s.time, capacity: Number(s.capacity), weekly: Number(s.capacity), extra: false, changed: false });
  }
  for (const o of overrides || []) {
    if (o.date !== date) continue;
    const cur = map.get(o.time);
    if (cur) map.set(o.time, { ...cur, capacity: Number(o.capacity), changed: Number(o.capacity) !== cur.weekly });
    else if (Number(o.capacity) > 0) map.set(o.time, { time: o.time, capacity: Number(o.capacity), weekly: null, extra: true, changed: true });
  }
  return [...map.values()].sort((a, b) => toMinutes(a.time) - toMinutes(b.time));
};

// What to store for one date so that its rounds become `rounds` ({time, capacity}).
export const overridesFor = (slots, date, rounds) => {
  const weekly = slotsForDate(slots, [], date);
  const want = new Map(rounds.map((r) => [r.time, Number(r.capacity)]));
  const out = [];
  for (const w of weekly) {
    if (!want.has(w.time)) out.push({ time: w.time, capacity: 0 });
    else if (want.get(w.time) !== w.weekly) out.push({ time: w.time, capacity: want.get(w.time) });
  }
  for (const [time, capacity] of want) {
    if (!weekly.some((w) => w.time === time) && capacity > 0) out.push({ time, capacity });
  }
  return out;
};

export const MAX_ADVANCE_DAYS = 366;

// How many days ahead a customer may book: the rolling window (advanceDays), stretched to
// advanceUntil while that date is further out. Once the window passes it, the window rules.
export const advanceLimit = (settings, today) => {
  let days = Number(settings.advanceDays) || 0;
  if (isDateString(settings.advanceUntil)) days = Math.max(days, daysBetween(today, settings.advanceUntil));
  return Math.min(days, MAX_ADVANCE_DAYS);
};

// Dates a customer may pick: today .. the advance limit. A date is closed when the branch
// closed it or it has no open round (given slots).
export const bookableDates = ({ now, settings, closures, slots = null, overrides = [] }) => {
  const today = bangkokParts(now).date;
  const closed = new Set((closures || []).map((c) => c.date));
  return Array.from({ length: advanceLimit(settings, today) + 1 }, (_, i) => {
    const date = addDays(today, i);
    const noRound = Boolean(slots) && !slotsForDate(slots, overrides, date).some((s) => Number(s.capacity) > 0);
    return { date, closed: closed.has(date) || noRound };
  });
};

// Per-slot availability for one branch/day. `forPublic` applies lead time and the
// online switch; staff may still book any slot with seats (e.g. a phone call at 11:55).
export const slotAvailability = ({ now, date, party, slots, overrides = [], bookings, settings, closures, forPublic = true }) => {
  const nowParts = bangkokParts(now);
  const dayOffset = daysBetween(nowParts.date, date);
  const closed = (closures || []).some((c) => c.date === date);
  const overbook = !forPublic && settings.staffOverbook;
  return slotsForDate(slots, overrides, date)
    .map((slot) => {
      const left = Math.max(0, Number(slot.capacity) - seatsUsed(bookings, date, slot.time));
      let reason = null;
      if (forPublic && !settings.onlineEnabled) reason = 'offline';
      else if (closed) reason = 'closed';
      else if (forPublic && Number(slot.capacity) === 0) reason = 'round_closed';
      else if (dayOffset < 0 || (forPublic && dayOffset > advanceLimit(settings, nowParts.date))) reason = 'out_of_range';
      else if (dayOffset === 0 && toMinutes(slot.time) < nowParts.minutes + (forPublic ? settings.leadMinutes : -30)) reason = 'past';
      else if (overbook) reason = null;
      else if (left === 0) reason = 'full';
      else if (left < party) reason = 'not_enough';
      return { time: slot.time, capacity: Number(slot.capacity), left, available: reason === null, reason };
    });
};

export const validateBookingInput = (input, { maxParty }) => {
  const errors = {};
  const name = cleanName(input.name);
  const phone = normalizePhone(input.phone);
  const party = Number(input.party);
  if (!name) errors.name = 'กรุณากรอกชื่อ';
  if (!isValidPhone(phone)) errors.phone = 'กรุณาตรวจเบอร์โทรศัพท์อีกครั้ง';
  if (!Number.isInteger(party) || party < 1 || party > maxParty) errors.party = `จำนวน 1–${maxParty} ท่าน`;
  if (!isDateString(input.date)) errors.date = 'กรุณาเลือกวันที่';
  if (!/^\d{2}:\d{2}$/.test(String(input.time || ''))) errors.time = 'กรุณาเลือกเวลา';
  if (Object.keys(errors).length) {
    const err = new BookingError('invalid', Object.values(errors)[0]);
    err.fields = errors;
    throw err;
  }
  return { name, phone, party, date: input.date, time: input.time };
};

// Final capacity / rule check inside the store's write lock or transaction.
export const assertCanBook = ({ now, input, slots, overrides = [], bookings, settings, closures, forPublic, excludeId = null }) => {
  const others = bookings.filter((b) => b.id !== excludeId);
  const slot = slotAvailability({ now, date: input.date, party: input.party, slots, overrides, bookings: others, settings, closures, forPublic })
    .find((s) => s.time === input.time);
  if (!slot) throw new BookingError('no_slot', 'ขออภัย ไม่มีรอบเวลานี้');
  if (!slot.available) {
    const messages = {
      offline: 'ขออภัย สาขานี้ปิดรับจองออนไลน์',
      closed: 'ขออภัย วันนี้ปิดรับจอง',
      round_closed: 'ขออภัย รอบเวลานี้ปิดรับจอง',
      out_of_range: 'ขออภัย วันที่เลือกเกินช่วงที่รับจอง',
      past: 'ขออภัย รอบเวลานี้เลยเวลาจองแล้ว',
      full: 'ขออภัย รอบนี้เต็มแล้ว',
      not_enough: `ขออภัย รอบนี้เหลือ ${slot.left} ที่นั่ง`
    };
    throw new BookingError(slot.reason, messages[slot.reason] || 'ขออภัย ไม่สามารถจองได้', 409);
  }
  if (forPublic) {
    const dup = others.find((b) => b.date === input.date && b.phone === input.phone && ACTIVE_STATUSES.has(b.status));
    if (dup) throw new BookingError('duplicate', `เบอร์นี้มีการจองในวันนี้แล้ว (เวลา ${dup.time} น.)`, 409);
  }
  return slot;
};

export const publicBookingView = (b, branch) => ({
  code: b.code,
  branch: branch ? { code: branch.code, name: branch.name, phone: branch.phone } : undefined,
  date: b.date,
  time: b.time,
  party: b.party,
  name: b.name,
  status: b.status
});
