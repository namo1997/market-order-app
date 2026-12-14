import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BookingError, ACTIVE_STATUSES, MAX_ADVANCE_DAYS, STATUSES, assertCanBook, bookableDates, formatPhone, newBookingCode,
  newCancelToken, overridesFor, publicBookingView, slotAvailability, slotsForDate, validateBookingInput, seatsUsed
} from './domain/booking.js';
import { DEFAULT_BRANCH_SETTINGS, normalizeTableNo } from './domain/layout.js';
import { openTablesForBranch, reconcileDay } from './domain/pos.js';
import { expandMapLink, parseMapLocation, MAX_UPLOAD_BYTES, MAX_VENUE_PHOTOS, PICTURE_SLOTS, mediaIdOf, pictureUrls, resolvePictures, sniffImage, validateInfoPatch } from './domain/branchInfo.js';
import { addDays, bangkokParts, daysBetween, isDateString, thaiDateLabel, toMinutes } from './time.js';
import { createAttemptLimiter, createRateLimiter, hashPin, isValidPinFormat, verifyPin } from './auth.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const POS_CACHE_MS = 15000;

const hhmm = (iso) => (iso ? bangkokParts(new Date(iso)).time : '');

const intIn = (value, min, max) => {
  const n = Number(value);
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
};

export const createApp = ({ store, pos, tokens, clock = () => new Date(), clientDist = null, log = console, limits = {}, resolveMapLink = null, openAccess = false }) => {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(express.json({ limit: '20kb' }));
  app.use((req, res, next) => {
    res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'X-Frame-Options': 'DENY' });
    next();
  });

  const loginLimiter = createAttemptLimiter({ max: 5, windowMs: 10 * 60000 });
  const bookingLimiter = createRateLimiter({ max: limits.bookingMax ?? 8, windowMs: 10 * 60000 });
  let posCache = { at: 0, rows: null, error: null };

  const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

  const branchCtx = async (code) => {
    const branch = await store.getBranch(String(code || '').toUpperCase());
    if (!branch) throw new BookingError('no_branch', 'ไม่พบสาขา', 404);
    const from = addDays(bangkokParts(clock()).date, -31);
    const [slots, closures, dayRounds] = await Promise.all([store.getSlots(branch.code), store.getClosures(branch.code), store.getDayRounds(branch.code, from)]);
    const settings = { ...DEFAULT_BRANCH_SETTINGS, ...(branch.settings || {}) };
    return { branch, slots, closures, dayRounds, settings };
  };

  const posRows = async () => {
    const now = clock().getTime();
    if (now - posCache.at < POS_CACHE_MS) return posCache;
    try {
      const rows = await pos.openTables();
      posCache = { at: now, rows, error: null };
    } catch (err) {
      log.warn?.(`[pos] ${err.message}`);
      posCache = { at: now, rows: null, error: 'unavailable' };
    }
    return posCache;
  };

  // Apply POS arrivals / no-shows for today and return suggestions.
  const reconcile = async (ctx, date) => {
    const now = clock();
    const isToday = date === bangkokParts(now).date;
    let posState = { status: 'off', openTables: [], updatedAt: null };
    if (isToday && pos.kind !== 'disabled') {
      const cached = await posRows();
      if (cached.rows) {
        posState = { status: 'ok', openTables: openTablesForBranch(cached.rows, ctx.branch, now), updatedAt: new Date(cached.at).toISOString() };
      } else {
        posState = { status: cached.error ? 'error' : 'off', openTables: [], updatedAt: null };
      }
    }
    let bookings = await store.listBookings(ctx.branch.code, date);
    const settings = { ...ctx.settings, posAutoArrive: ctx.settings.posAutoArrive && posState.status === 'ok' };
    const { changes, suggestions } = reconcileDay({ now, date, bookings, openTables: posState.openTables, settings });
    for (const change of changes) {
      try {
        await store.updateBooking(change.id, change.patch, (row) => {
          if (row.status !== 'booked') throw new BookingError('stale', 'changed');
        });
      } catch (err) {
        if (err.code !== 'stale') throw err;
      }
    }
    if (changes.length) bookings = await store.listBookings(ctx.branch.code, date);
    return { bookings, suggestions, posState, isToday, now };
  };

  // Without a PIN (openAccess) everyone acts as the owner.
  const OPEN_CLAIMS = { role: 'admin', branch: null, open: true };
  const auth = (req) => tokens.read((req.get('authorization') || '').replace(/^Bearer\s+/i, '')) || (openAccess ? OPEN_CLAIMS : null);

  const requireStaff = (getBranch) => wrap(async (req, res, next) => {
    const claims = auth(req);
    if (!claims) throw new BookingError('auth', 'กรุณาเข้าสู่ระบบ', 401);
    const branch = String(getBranch(req) || '').toUpperCase();
    if (claims.role !== 'admin' && (claims.role !== 'staff' || (branch && claims.branch !== branch))) {
      throw new BookingError('forbidden', 'ไม่มีสิทธิ์สาขานี้', 403);
    }
    req.claims = claims;
    next();
  });

  const requireAdmin = wrap(async (req, res, next) => {
    const claims = auth(req);
    if (!claims || claims.role !== 'admin') throw new BookingError('forbidden', 'เฉพาะผู้ดูแล', claims ? 403 : 401);
    req.claims = claims;
    next();
  });

  // Branch settings: the owner (admin) for every branch, staff for their own branch.
  const requireManage = requireStaff((req) => req.params.code);

  app.get('/health', (req, res) => res.json({ ok: true, store: store.kind, pos: pos.kind, pin: !openAccess }));
  app.get('/api/auth/mode', (req, res) => res.json({ pin: !openAccess }));

  // ---------- Public (customer link) ----------
  app.get('/api/public/branches', wrap(async (req, res) => {
    const branches = await store.getBranches();
    res.json(branches.map((b) => {
      const s = { ...DEFAULT_BRANCH_SETTINGS, ...(b.settings || {}) };
      const info = b.info || {};
      const hasPin = Number.isFinite(info.lat) && Number.isFinite(info.lng);
      return {
        code: b.code, name: b.name, fullName: b.fullName, phone: b.phone, image: b.image, onlineEnabled: s.onlineEnabled, maxParty: s.maxParty,
        pictures: pictureUrls(b),
        notice: s.notice || '',
        info: {
          address: info.address || '', hours: info.hours || [], kitchenClose: info.kitchenClose || '', features: info.features || [], photos: info.photos || [],
          lat: hasPin ? info.lat : null, lng: hasPin ? info.lng : null,
          mapEmbed: hasPin ? `https://maps.google.com/maps?q=${info.lat},${info.lng}&z=16&hl=th&output=embed` : null,
          directions: hasPin ? `https://www.google.com/maps/dir/?api=1&destination=${info.lat},${info.lng}` : null
        }
      };
    }));
  }));

  app.get('/api/public/availability', wrap(async (req, res) => {
    const ctx = await branchCtx(req.query.branch);
    const now = clock();
    const dates = bookableDates({ now, settings: ctx.settings, closures: ctx.closures, slots: ctx.slots, overrides: ctx.dayRounds })
      .map((d) => ({ ...d, label: thaiDateLabel(d.date) }));
    const date = isDateString(req.query.date) ? req.query.date : dates[0].date;
    const party = intIn(req.query.party, 1, ctx.settings.maxParty) || 2;
    const bookings = await store.listBookings(ctx.branch.code, date);
    const slots = slotAvailability({ now, date, party, slots: ctx.slots, overrides: ctx.dayRounds, bookings, settings: ctx.settings, closures: ctx.closures, forPublic: true })
      .map(({ time, left, available, reason }) => ({ time, left, available, reason }));
    // Lets the page skip "today" when every slot has passed or is full (older users then
    // land on tomorrow instead of an empty list).
    const today = dates[0].date;
    const todayBookings = date === today ? bookings : await store.listBookings(ctx.branch.code, today);
    const todayOpen = slotAvailability({ now, date: today, party, slots: ctx.slots, overrides: ctx.dayRounds, bookings: todayBookings, settings: ctx.settings, closures: ctx.closures, forPublic: true })
      .some((x) => x.available);
    res.json({ branch: ctx.branch.code, date, party, dates, slots, todayOpen, onlineEnabled: ctx.settings.onlineEnabled, maxParty: ctx.settings.maxParty });
  }));

  app.post('/api/public/bookings', wrap(async (req, res) => {
    if (!bookingLimiter(req.ip, clock().getTime())) throw new BookingError('rate', 'ขออภัย กรุณาลองใหม่อีกครั้งในอีกสักครู่', 429);
    const ctx = await branchCtx(req.body?.branch);
    const input = validateBookingInput(req.body || {}, ctx.settings);
    const now = clock();
    let created;
    for (let attempt = 0; attempt < 3 && !created; attempt += 1) {
      try {
        created = await store.createBooking(
          { ...input, branch: ctx.branch.code, code: newBookingCode(ctx.branch.code), source: 'link', status: 'booked', cancelToken: newCancelToken(), createdBy: 'link' },
          (dayBookings) => assertCanBook({ now, input, slots: ctx.slots, overrides: ctx.dayRounds, bookings: dayBookings, settings: ctx.settings, closures: ctx.closures, forPublic: true })
        );
      } catch (err) {
        if (err.code !== 'code_clash' && err.code !== 'ER_DUP_ENTRY') throw err;
      }
    }
    if (!created) throw new BookingError('retry', 'ขออภัย กรุณาลองใหม่อีกครั้ง', 503);
    res.status(201).json({ booking: publicBookingView(created, ctx.branch), token: created.cancelToken });
  }));

  const ownBooking = async (req) => {
    const booking = await store.findByCode(String(req.params.code || '').toUpperCase());
    const token = String(req.body?.token || req.query.token || '');
    if (!booking || !booking.cancelToken || token !== booking.cancelToken) throw new BookingError('not_found', 'ไม่พบการจอง', 404);
    return booking;
  };

  app.get('/api/public/bookings/:code', wrap(async (req, res) => {
    const booking = await ownBooking(req);
    const branch = await store.getBranch(booking.branch);
    res.json({ booking: publicBookingView(booking, branch) });
  }));

  app.post('/api/public/bookings/:code/cancel', wrap(async (req, res) => {
    const booking = await ownBooking(req);
    const updated = await store.updateBooking(booking.id, { status: 'cancelled' }, (row) => {
      if (row.status !== 'booked') throw new BookingError('locked', 'ขออภัย การจองนี้ยกเลิกไม่ได้แล้ว', 409);
    });
    const branch = await store.getBranch(booking.branch);
    res.json({ booking: publicBookingView(updated, branch) });
  }));

  // ---------- Login ----------
  app.post('/api/auth/login', wrap(async (req, res) => {
    const pin = String(req.body?.pin ?? '');
    const branchCode = String(req.body?.branch || '').toUpperCase();
    const key = `${req.ip}|${branchCode || 'admin'}`;
    if (loginLimiter.blocked(key)) throw new BookingError('locked', 'ใส่ PIN ผิดหลายครั้ง รอ 10 นาที', 429);
    let claims = null;
    const adminHash = await store.getAppSetting('admin_pin_hash');
    if (adminHash && verifyPin(pin, adminHash)) {
      claims = { role: 'admin', branch: branchCode || null };
    } else if (branchCode) {
      const branch = await store.getBranch(branchCode);
      if (branch?.staffPinHash && verifyPin(pin, branch.staffPinHash)) claims = { role: 'staff', branch: branch.code };
    }
    if (!claims) {
      loginLimiter.fail(key);
      throw new BookingError('bad_pin', 'PIN ไม่ถูกต้อง', 401);
    }
    loginLimiter.reset(key);
    res.json({ token: tokens.issue(claims), role: claims.role, branch: claims.branch });
  }));

  // ---------- Staff ----------
  app.get('/api/staff/day', requireStaff((req) => req.query.branch), wrap(async (req, res) => {
    const ctx = await branchCtx(req.query.branch);
    const today = bangkokParts(clock()).date;
    const date = isDateString(req.query.date) ? req.query.date : today;
    const { bookings, suggestions, posState, isToday, now } = await reconcile(ctx, date);
    const openMap = new Map(posState.openTables.map((t) => [t.table, t]));
    const slots = slotsForDate(ctx.slots, ctx.dayRounds, date)
      .map((s) => ({ time: s.time, capacity: s.capacity, closed: s.capacity === 0, used: seatsUsed(bookings, date, s.time) }));
    res.json({
      branch: { code: ctx.branch.code, name: ctx.branch.name, phone: ctx.branch.phone, tableGroups: ctx.branch.tableGroups },
      date, dateLabel: thaiDateLabel(date), isToday, now: bangkokParts(now).time, today,
      pos: {
        status: posState.status,
        openCount: posState.openTables.length,
        updatedAt: posState.updatedAt ? hhmm(posState.updatedAt) : null,
        openTables: posState.openTables.map((t) => ({ table: t.table, openedAt: hhmm(t.openedAt.toISOString()) }))
      },
      settings: { posAutoArrive: ctx.settings.posAutoArrive, noShowMinutes: ctx.settings.noShowMinutes, staffOverbook: ctx.settings.staffOverbook },
      slots,
      bookings: bookings
        .filter((b) => b.status !== 'cancelled')
        .sort((a, b) => toMinutes(a.time) - toMinutes(b.time) || a.id - b.id)
        .map((b) => ({
          id: b.id, code: b.code, time: b.time, party: b.party, name: b.name, phone: formatPhone(b.phone),
          source: b.source, status: b.status, tableNo: b.tableNo, arrivedVia: b.arrivedVia,
          posOpenedAt: hhmm(b.posOpenedAt),
          tableBusy: Boolean(b.tableNo && openMap.has(b.tableNo)),
          suggestion: suggestions[b.id] ? { table: suggestions[b.id].table, at: hhmm(suggestions[b.id].openedAt) } : null
        }))
    });
  }));

  app.post('/api/staff/bookings', requireStaff((req) => req.body?.branch), wrap(async (req, res) => {
    const ctx = await branchCtx(req.body?.branch);
    const input = validateBookingInput(req.body || {}, ctx.settings);
    const now = clock();
    const created = await store.createBooking(
      { ...input, branch: ctx.branch.code, code: newBookingCode(ctx.branch.code), source: 'phone', status: 'booked', cancelToken: '', createdBy: req.claims.role },
      (dayBookings) => assertCanBook({ now, input, slots: ctx.slots, overrides: ctx.dayRounds, bookings: dayBookings, settings: ctx.settings, closures: [], forPublic: false })
    );
    res.status(201).json({ id: created.id, code: created.code });
  }));

  app.patch('/api/staff/bookings/:id', wrap(async (req, res, next) => {
    const booking = await store.getBooking(req.params.id);
    if (!booking) throw new BookingError('not_found', 'ไม่พบการจอง', 404);
    req.bookingBranch = booking.branch;
    next();
  }), requireStaff((req) => req.bookingBranch), wrap(async (req, res) => {
    const body = req.body || {};
    const now = clock();
    const patch = {};
    if ('tableNo' in body) patch.tableNo = normalizeTableNo(body.tableNo);
    if ('status' in body) {
      if (!STATUSES.has(body.status)) throw new BookingError('invalid', 'สถานะไม่ถูกต้อง');
      patch.status = body.status;
      if (body.status === 'arrived') {
        patch.arrivedVia = body.via === 'pos' ? 'pos' : 'staff';
        patch.arrivedAt = now.toISOString();
        if (body.via === 'pos' && body.posOpenedAt) patch.posOpenedAt = String(body.posOpenedAt);
      } else {
        patch.arrivedVia = body.status === 'no_show' ? 'staff' : '';
        patch.arrivedAt = '';
        patch.posOpenedAt = '';
      }
    }
    if (body.via === 'pos' && patch.status === 'arrived') {
      // Accepting a POS suggestion: take the opening time from the live POS state.
      const ctx = await branchCtx(req.bookingBranch);
      const { posState } = await reconcile(ctx, bangkokParts(now).date);
      const open = posState.openTables.find((t) => t.table === patch.tableNo);
      patch.posOpenedAt = open ? open.openedAt.toISOString() : '';
      if (open) patch.arrivedAt = open.openedAt.toISOString();
    }
    const updated = await store.updateBooking(req.params.id, patch, (row, dayBookings) => {
      if (patch.tableNo) {
        const clash = dayBookings.find((b) => b.id !== row.id && b.time === row.time && b.tableNo === patch.tableNo && ACTIVE_STATUSES.has(b.status));
        if (clash) throw new BookingError('table_taken', `โต๊ะ ${patch.tableNo} มีคนจองรอบนี้แล้ว`, 409);
      }
    });
    res.json({ id: updated.id, status: updated.status, tableNo: updated.tableNo });
  }));

  // ---------- Admin ----------
  app.get('/api/admin/branches', requireStaff(() => ''), wrap(async (req, res) => {
    const branches = (await store.getBranches()).filter((b) => req.claims.role === 'admin' || b.code === req.claims.branch);
    const today = bangkokParts(clock()).date;
    const out = [];
    for (const b of branches) {
      const ctx = await branchCtx(b.code);
      const info = b.info || {};
      const refs = resolvePictures(b);
      out.push({
        code: b.code, name: b.name, fullName: b.fullName, phone: b.phone, settings: ctx.settings, slots: ctx.slots, closures: ctx.closures, hasStaffPin: Boolean(b.staffPinHash),
        today, tableGroups: b.tableGroups || [],
        specialDays: [...new Set([...ctx.dayRounds.map((d) => d.date), ...ctx.closures.map((c) => c.date)])]
          .filter((d) => d >= today).sort()
          .map((d) => ({ date: d, label: thaiDateLabel(d), closed: ctx.closures.some((c) => c.date === d), changed: ctx.dayRounds.some((x) => x.date === d) })),
        info: { address: info.address || '', hours: info.hours || [], kitchenClose: info.kitchenClose || '', features: info.features || [], lat: info.lat ?? null, lng: info.lng ?? null },
        pictures: { ...pictureUrls(b), uploaded: { hero: mediaIdOf(refs.hero) !== null, ticket: mediaIdOf(refs.ticket) !== null, logo: mediaIdOf(refs.logo) !== null } }
      });
    }
    res.json(out);
  }));

  app.patch('/api/admin/branches/:code', requireManage, wrap(async (req, res) => {
    const ctx = await branchCtx(req.params.code);
    const b = req.body || {};
    const patch = {};
    const bool = (k) => { if (k in b) { if (typeof b[k] !== 'boolean') throw new BookingError('invalid', k); patch[k] = b[k]; } };
    const int = (k, min, max) => { if (k in b) { const v = intIn(b[k], min, max); if (v === null) throw new BookingError('invalid', `${k} ${min}–${max}`); patch[k] = v; } };
    bool('onlineEnabled'); bool('posAutoArrive'); bool('staffOverbook');
    if ('notice' in b) patch.notice = String(b.notice ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
    int('advanceDays', 0, 60); int('leadMinutes', 0, 240); int('maxParty', 1, 60); int('noShowMinutes', 0, 240);
    if ('advanceUntil' in b) {
      const v = b.advanceUntil;
      const ahead = isDateString(v) ? daysBetween(bangkokParts(clock()).date, v) : NaN;
      if (v === null || v === '') patch.advanceUntil = null;
      else if (isDateString(v) && addDays(v, 0) === v && ahead >= 1 && ahead <= MAX_ADVANCE_DAYS) patch.advanceUntil = v;
      else throw new BookingError('invalid', 'กรุณาเลือกวันที่ในอีก 1 ปีข้างหน้า');
    }
    const updated = await store.updateBranchSettings(ctx.branch.code, patch);
    res.json({ settings: { ...DEFAULT_BRANCH_SETTINGS, ...updated.settings } });
  }));

  app.put('/api/admin/branches/:code/slots', requireManage, wrap(async (req, res) => {
    const ctx = await branchCtx(req.params.code);
    const list = Array.isArray(req.body) ? req.body : req.body?.slots;
    if (!Array.isArray(list) || list.length > 24) throw new BookingError('invalid', 'รอบเวลาไม่ถูกต้อง');
    const seen = new Set();
    const slots = list.map((s) => {
      const time = String(s.time || '');
      const m = toMinutes(time);
      const capacity = intIn(s.capacity, 1, 500);
      if (!/^\d{2}:\d{2}$/.test(time) || !(m >= 360 && m <= 1410) || capacity === null || seen.has(time)) {
        throw new BookingError('invalid', `รอบ ${time || '?'} ไม่ถูกต้อง`);
      }
      seen.add(time);
      const days = s.days == null ? null : [...new Set((Array.isArray(s.days) ? s.days : []).map(Number))].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6).sort();
      if (days && !days.length) throw new BookingError('invalid', `รอบ ${time} ต้องมีอย่างน้อย 1 วัน`);
      return { time, capacity, active: s.active !== false, days: days && days.length < 7 ? days : null };
    });
    res.json({ slots: await store.replaceSlots(ctx.branch.code, slots) });
  }));

  app.post('/api/admin/branches/:code/closures', requireManage, wrap(async (req, res) => {
    const ctx = await branchCtx(req.params.code);
    if (!isDateString(req.body?.date)) throw new BookingError('invalid', 'วันที่ไม่ถูกต้อง');
    res.json({ closures: await store.addClosure(ctx.branch.code, req.body.date, String(req.body.note || '').slice(0, 120)) });
  }));

  app.delete('/api/admin/branches/:code/closures/:date', requireManage, wrap(async (req, res) => {
    const ctx = await branchCtx(req.params.code);
    res.json({ closures: await store.removeClosure(ctx.branch.code, req.params.date) });
  }));

  // One date: its rounds (weekly rounds + that day's changes) with seats already booked.
  const dayView = async (ctx, date) => {
    const bookings = await store.listBookings(ctx.branch.code, date);
    const rounds = slotsForDate(ctx.slots, ctx.dayRounds, date);
    const times = new Set(rounds.map((x) => x.time));
    // A round closed or removed after people booked it still shows, so nobody is lost.
    for (const b of bookings) {
      if (ACTIVE_STATUSES.has(b.status) && !times.has(b.time)) { rounds.push({ time: b.time, capacity: 0, weekly: null, extra: true, changed: true }); times.add(b.time); }
    }
    rounds.sort((a, b) => toMinutes(a.time) - toMinutes(b.time));
    return {
      date, label: thaiDateLabel(date), closed: ctx.closures.some((c) => c.date === date),
      changed: ctx.dayRounds.some((x) => x.date === date),
      rounds: rounds.map((x) => ({ ...x, booked: seatsUsed(bookings, date, x.time) }))
    };
  };
  const editableDate = (date) => {
    const today = bangkokParts(clock()).date;
    if (!isDateString(date) || daysBetween(today, date) < 0 || daysBetween(today, date) > 366) throw new BookingError('invalid', 'เลือกวันนี้หรือวันข้างหน้า');
    return date;
  };

  app.get('/api/admin/branches/:code/day', requireManage, wrap(async (req, res) => {
    const ctx = await branchCtx(req.params.code);
    res.json(await dayView(ctx, editableDate(req.query.date)));
  }));

  app.put('/api/admin/branches/:code/day/:date', requireManage, wrap(async (req, res) => {
    const ctx = await branchCtx(req.params.code);
    const date = editableDate(req.params.date);
    const list = req.body?.rounds;
    if (!Array.isArray(list) || list.length > 24) throw new BookingError('invalid', 'รอบเวลาไม่ถูกต้อง');
    const seen = new Set();
    const rounds = list.map((x) => {
      const time = String(x.time || '');
      const m = toMinutes(time);
      const capacity = intIn(x.capacity, 0, 500);
      if (!/^\d{2}:\d{2}$/.test(time) || !(m >= 360 && m <= 1410) || capacity === null || seen.has(time)) throw new BookingError('invalid', `รอบ ${time || '?'} ไม่ถูกต้อง`);
      seen.add(time);
      return { time, capacity };
    });
    await store.replaceDayRounds(ctx.branch.code, date, overridesFor(ctx.slots, date, rounds));
    res.json(await dayView(await branchCtx(ctx.branch.code), date));
  }));

  app.delete('/api/admin/branches/:code/day/:date', requireManage, wrap(async (req, res) => {
    const ctx = await branchCtx(req.params.code);
    const date = editableDate(req.params.date);
    await store.replaceDayRounds(ctx.branch.code, date, []);
    res.json(await dayView(await branchCtx(ctx.branch.code), date));
  }));

  app.put('/api/admin/branches/:code/tables', requireManage, wrap(async (req, res) => {
    const ctx = await branchCtx(req.params.code);
    const groups = req.body?.groups;
    if (!Array.isArray(groups) || groups.length > 20) throw new BookingError('invalid', 'กลุ่มโต๊ะไม่ถูกต้อง');
    const seen = new Set();
    const clean = groups.map((g) => {
      const label = String(g.label ?? '').replace(/\s+/g, ' ').trim().slice(0, 20);
      if (!label || !Array.isArray(g.tables) || g.tables.length > 80) throw new BookingError('invalid', 'กลุ่มโต๊ะไม่ถูกต้อง');
      const tables = g.tables.map((t) => normalizeTableNo(t)).filter(Boolean);
      for (const t of tables) {
        if (!/^[A-Z0-9-]{1,6}$/.test(t)) throw new BookingError('invalid', `ชื่อโต๊ะ ${t} ยาวหรือมีอักษรพิเศษ`);
        if (seen.has(t)) throw new BookingError('invalid', `โต๊ะ ${t} ซ้ำ`);
        seen.add(t);
      }
      return { label, tables };
    });
    const updated = await store.updateTableGroups(ctx.branch.code, clean);
    res.json({ tableGroups: updated.tableGroups });
  }));

  app.put('/api/admin/branches/:code/pin', requireAdmin, wrap(async (req, res) => {
    const ctx = await branchCtx(req.params.code);
    if (!isValidPinFormat(req.body?.pin)) throw new BookingError('invalid', 'PIN ตัวเลข 4–8 หลัก');
    await store.setStaffPinHash(ctx.branch.code, hashPin(req.body.pin));
    res.json({ ok: true });
  }));

  app.patch('/api/admin/branches/:code/info', requireManage, wrap(async (req, res) => {
    const ctx = await branchCtx(req.params.code);
    const body = { ...(req.body || {}) };
    if ('map' in body && !parseMapLocation(body.map)) {
      const loc = await (resolveMapLink || expandMapLink)(body.map).catch(() => null);
      if (loc) body.map = `${loc.lat},${loc.lng}`;
    }
    const patch = validateInfoPatch(body, ctx.branch.info);
    await store.updateBranchInfo(ctx.branch.code, patch);
    res.json({ ok: true });
  }));

  // Pictures: raw image body (the settings page resizes to WebP first).
  const imageBody = express.raw({ type: ['image/*', 'application/octet-stream'], limit: MAX_UPLOAD_BYTES });
  app.post('/api/admin/branches/:code/pictures/:slot', requireManage, imageBody, wrap(async (req, res) => {
    const ctx = await branchCtx(req.params.code);
    const slot = req.params.slot;
    if (!PICTURE_SLOTS.includes(slot)) throw new BookingError('invalid', 'ตำแหน่งรูปไม่ถูกต้อง');
    const mime = sniffImage(req.body);
    if (!mime) throw new BookingError('invalid', 'ไฟล์นี้ไม่ใช่รูปภาพ (รองรับ JPG, PNG, WebP)');
    const refs = resolvePictures(ctx.branch);
    if (slot === 'venue' && refs.venue.length >= MAX_VENUE_PHOTOS) throw new BookingError('invalid', `รูปบรรยากาศได้ไม่เกิน ${MAX_VENUE_PHOTOS} รูป`);
    const { id } = await store.addMedia(ctx.branch.code, mime, req.body);
    const next = { ...refs };
    if (slot === 'venue') next.venue = [...refs.venue, `media:${id}`];
    else next[slot] = `media:${id}`;
    await store.updateBranchInfo(ctx.branch.code, { info: { ...(ctx.branch.info || {}), pictures: next } });
    if (slot !== 'venue' && mediaIdOf(refs[slot]) !== null) await store.deleteMedia(mediaIdOf(refs[slot]));
    res.status(201).json({ url: `/media/${id}` });
  }));

  // Remove a venue photo by position, or put hero/ticket/logo back to the built-in picture.
  app.delete('/api/admin/branches/:code/pictures/:slot/:index?', requireManage, wrap(async (req, res) => {
    const ctx = await branchCtx(req.params.code);
    const slot = req.params.slot;
    const refs = resolvePictures(ctx.branch);
    const pictures = { ...(ctx.branch.info?.pictures || {}) };
    let removed;
    if (slot === 'venue') {
      const i = intIn(req.params.index, 0, refs.venue.length - 1);
      if (i === null) throw new BookingError('not_found', 'ไม่พบรูปนี้', 404);
      removed = refs.venue[i];
      pictures.venue = refs.venue.filter((_, j) => j !== i);
    } else if (['hero', 'ticket', 'logo'].includes(slot)) {
      removed = refs[slot];
      delete pictures[slot]; // falls back to the built-in picture
    } else {
      throw new BookingError('invalid', 'ตำแหน่งรูปไม่ถูกต้อง');
    }
    await store.updateBranchInfo(ctx.branch.code, { info: { ...(ctx.branch.info || {}), pictures } });
    if (mediaIdOf(removed) !== null) await store.deleteMedia(mediaIdOf(removed));
    res.json({ ok: true });
  }));

  app.get('/media/:id', wrap(async (req, res) => {
    const id = intIn(req.params.id, 1, Number.MAX_SAFE_INTEGER);
    const media = id && await store.getMedia(id);
    if (!media) return res.status(404).end();
    res.set({ 'Content-Type': media.mime, 'Cache-Control': 'public, max-age=31536000, immutable' });
    return res.send(media.data);
  }));

  // ---------- Client ----------
  if (clientDist) {
    app.use(express.static(clientDist, { index: false, maxAge: '1h' }));
    app.get(/^\/(?!api\/|media\/|health$).*/, (req, res) => res.sendFile(path.join(clientDist, 'index.html')));
  }

  app.use('/api', (req, res) => res.status(404).json({ error: 'ไม่พบ', code: 'not_found' }));

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err instanceof BookingError) {
      return res.status(err.status).json({ error: err.message, code: err.code, fields: err.fields });
    }
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'ข้อมูลไม่ถูกต้อง', code: 'bad_json' });
    if (err.status && err.code) return res.status(err.status).json({ error: err.message, code: err.code });
    log.error?.(err);
    return res.status(500).json({ error: 'ขออภัย ระบบขัดข้อง กรุณาลองใหม่อีกครั้ง', code: 'server' });
  });

  return app;
};

export const defaultClientDist = path.resolve(here, '../../client/dist');
