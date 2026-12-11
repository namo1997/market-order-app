import { BookingError, isValidPhone, formatPhone, normalizePhone } from './booking.js';

// Shop details and pictures the owner edits on the settings page.
// A picture reference is either "img:<name>" (file shipped in client/public/img) or
// "media:<id>" (an image the owner uploaded, stored in tb_media).

export const PICTURE_SLOTS = ['hero', 'ticket', 'logo', 'venue'];
export const MAX_VENUE_PHOTOS = 8;
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;

export const defaultPictures = (branch) => {
  const code = String(branch.image || branch.code || 'kk').toLowerCase();
  return {
    hero: `img:${code}-hero`,
    ticket: `img:${code}-ticket`,
    logo: `img:logo-${code}`,
    venue: (branch.info?.photos || []).map((p) => `img:${p}`)
  };
};

export const resolvePictures = (branch) => ({ ...defaultPictures(branch), ...(branch.info?.pictures || {}) });

export const refUrl = (ref) => {
  const [kind, value] = String(ref || '').split(':');
  if (kind === 'media' && /^\d+$/.test(value)) return `/media/${value}`;
  if (kind === 'img' && /^[a-z0-9-]+$/.test(value)) return `/img/${value}.webp`;
  return null;
};

export const mediaIdOf = (ref) => {
  const m = /^media:(\d+)$/.exec(String(ref || ''));
  return m ? Number(m[1]) : null;
};

export const pictureUrls = (branch) => {
  const p = resolvePictures(branch);
  return { hero: refUrl(p.hero), ticket: refUrl(p.ticket), logo: refUrl(p.logo), venue: p.venue.map(refUrl).filter(Boolean) };
};

// Uploaded bytes must really be an image of an allowed type.
export const sniffImage = (buf) => {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  return null;
};

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const clean = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

// Accepts a Google Maps link (…/@18.76,98.94,17z, …!3d18.76!4d98.94, ?q=18.76,98.94) or "lat,lng".
export const parseMapLocation = (text) => {
  const s = decodeURIComponent(String(text || ''));
  const patterns = [/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/, /@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/, /[?&](?:q|query|destination|ll)=(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/, /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/];
  for (const re of patterns) {
    const m = re.exec(s);
    if (m) {
      const lat = Number(m[1]);
      const lng = Number(m[2]);
      if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180) return { lat, lng };
    }
  }
  return null;
};

// Returns { fullName?, phone?, info } — only the keys present in the request change.
export const validateInfoPatch = (body, current) => {
  const out = { info: {} };
  const bad = (msg) => { throw new BookingError('invalid', msg); };
  if ('fullName' in body) {
    const v = clean(body.fullName, 120);
    if (!v) bad('กรุณาใส่ชื่อร้าน');
    out.fullName = v;
  }
  if ('phone' in body) {
    const d = normalizePhone(body.phone);
    if (!isValidPhone(d)) bad('เบอร์โทรศัพท์ไม่ถูกต้อง');
    out.phone = formatPhone(d);
  }
  if ('address' in body) out.info.address = clean(body.address, 200);
  if ('kitchenClose' in body) {
    const v = String(body.kitchenClose || '');
    if (v && !HHMM.test(v)) bad('เวลาครัวปิดไม่ถูกต้อง');
    out.info.kitchenClose = v;
  }
  if ('hours' in body) {
    if (!Array.isArray(body.hours) || body.hours.length > 7) bad('เวลาเปิดไม่ถูกต้อง');
    const seen = new Set();
    out.info.hours = body.hours.map((h) => {
      const days = [...new Set((h.days || []).map(Number))].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6).sort();
      if (!days.length || !HHMM.test(h.open) || !HHMM.test(h.close)) bad('เวลาเปิดไม่ถูกต้อง');
      for (const d of days) { if (seen.has(d)) bad('มีวันซ้ำในเวลาเปิด'); seen.add(d); }
      return { days, open: h.open, close: h.close };
    });
  }
  if ('features' in body) {
    if (!Array.isArray(body.features) || body.features.length > 8) bad('จุดเด่นร้านได้ไม่เกิน 8 ข้อ');
    out.info.features = [...new Set(body.features.map((f) => clean(f, 40)).filter(Boolean))];
  }
  if ('map' in body) {
    const loc = parseMapLocation(body.map);
    if (!loc) bad('อ่านตำแหน่งจากลิงก์ไม่ได้ กรุณาวางลิงก์ Google Maps ของร้าน');
    out.info.lat = loc.lat;
    out.info.lng = loc.lng;
  }
  out.info = { ...(current || {}), ...out.info };
  return out;
};

// Phone "share" gives a short link (maps.app.goo.gl/…). Follow its redirects — only ever
// to Google hosts — and read the location from where it lands.
const GOOGLE_HOST = /(^|\.)(google\.[a-z.]+|goo\.gl|app\.goo\.gl)$/;
export const expandMapLink = async (text, fetchImpl = fetch) => {
  let url;
  try { url = new URL(String(text).trim()); } catch { return null; }
  for (let hop = 0; hop < 4; hop += 1) {
    if (url.protocol !== 'https:' || !GOOGLE_HOST.test(url.hostname)) return null;
    const direct = parseMapLocation(url.href);
    if (direct) return direct;
    const res = await fetchImpl(url.href, { redirect: 'manual', signal: AbortSignal.timeout(5000) });
    const next = res.headers.get('location');
    if (!next) return null;
    url = new URL(next, url);
  }
  return null;
};
