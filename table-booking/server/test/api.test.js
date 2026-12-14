import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { createTokens, hashPin } from '../src/auth.js';
import { DEFAULT_BRANCHES, DEFAULT_BRANCH_SETTINGS, DEFAULT_BRANCH_SLOTS, DEFAULT_SLOTS } from '../src/domain/layout.js';
import { createMemoryStore } from '../src/store/memoryStore.js';
import { openTestStore } from './testStore.js';
import { createStaticPos } from '../src/pos/clickhousePos.js';

const NOW = new Date('2026-12-10T11:05:00Z'); // 18:05 Bangkok
const silent = { warn() {}, error() {} };

const boot = async ({ posRows = [], bookingMax = 1000, openAccess = false } = {}) => {
  const { store, dispose } = await openTestStore(createMemoryStore);
  await store.seed({ branches: DEFAULT_BRANCHES, slots: DEFAULT_SLOTS, settings: DEFAULT_BRANCH_SETTINGS });
  await store.setAppSetting('admin_pin_hash', hashPin('9999'));
  await store.setStaffPinHash('KK', hashPin('1111'));
  await store.setStaffPinHash('SK', hashPin('2222'));
  const pos = createStaticPos(posRows);
  const app = createApp({ store, pos, tokens: createTokens('test-secret-0123456789', 12), clock: () => NOW, log: silent, limits: { bookingMax }, openAccess });
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, body, token) => {
    const res = await fetch(base + url, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  const login = async (branch, pin) => (await call('POST', '/api/auth/login', { branch, pin })).body.token;
  const raw = async (method, url, body, token, type = 'image/webp') => {
    const res = await fetch(base + url, { method, headers: { 'Content-Type': type, ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body });
    return { status: res.status, body: res.headers.get('content-type')?.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer()), type: res.headers.get('content-type') };
  };
  return { store, pos, call, raw, base, login, close: async () => { await new Promise((r) => server.close(r)); await dispose(); } };
};

const guest = (over = {}) => ({ branch: 'KK', date: '2026-12-11', time: '18:00', party: 4, name: 'แอน', phone: '081-234-5567', ...over });

test('customer flow: availability, book, duplicate, view, cancel', async (t) => {
  const s = await boot();
  t.after(s.close);
  const branches = await s.call('GET', '/api/public/branches');
  assert.deepEqual(branches.body.map((b) => b.code), ['KK', 'SK']);
  const kkInfo = branches.body[0].info;
  assert.match(kkInfo.address, /คลองชลประทาน/);
  assert.match(kkInfo.directions, /^https:\/\/www\.google\.com\/maps\/dir\/\?api=1&destination=18\.766902,98\.9494076$/);
  assert.match(kkInfo.mapEmbed, /output=embed$/);
  assert.equal(kkInfo.photos.length, 3);
  assert.equal(branches.body[1].info.kitchenClose, '20:00');

  const today = await s.call('GET', '/api/public/availability?branch=KK&party=2');
  assert.equal(today.body.date, '2026-12-10');
  assert.deepEqual(today.body.slots.filter((x) => x.available).map((x) => x.time), ['19:00']);
  assert.equal(today.body.dates.length, 8);
  assert.equal(today.body.todayOpen, true);
  const big = await s.call('GET', '/api/public/availability?branch=KK&party=20&date=2026-12-11');
  assert.equal(big.body.todayOpen, true, '19:00 still has 30 seats');
  const huge = await s.call('GET', '/api/public/availability?branch=KK&party=20');
  assert.equal(huge.body.slots.find((x) => x.time === '19:00').available, true);

  const made = await s.call('POST', '/api/public/bookings', guest());
  assert.equal(made.status, 201);
  assert.match(made.body.booking.code, /^KK-[A-Z0-9]{4}$/);
  assert.ok(made.body.token);
  assert.equal(made.body.booking.branch.phone, '053-270190');

  const dup = await s.call('POST', '/api/public/bookings', guest({ time: '12:00' }));
  assert.equal(dup.status, 409);
  assert.equal(dup.body.code, 'duplicate');

  const bad = await s.call('POST', '/api/public/bookings', guest({ phone: '12', name: '' }));
  assert.equal(bad.status, 400);
  assert.ok(bad.body.fields.phone);

  const code = made.body.booking.code;
  assert.equal((await s.call('GET', `/api/public/bookings/${code}?token=nope`)).status, 404);
  assert.equal((await s.call('POST', `/api/public/bookings/${code}/cancel`, { token: 'nope' })).status, 404);
  const cancelled = await s.call('POST', `/api/public/bookings/${code}/cancel`, { token: made.body.token });
  assert.equal(cancelled.body.booking.status, 'cancelled');
  const after = await s.call('GET', '/api/public/availability?branch=KK&date=2026-12-11&party=4');
  assert.equal(after.body.slots.find((x) => x.time === '18:00').left, 40, 'cancel frees the seats');
});

test('capacity holds under parallel bookings', async (t) => {
  const s = await boot();
  t.after(s.close);
  const results = await Promise.all(Array.from({ length: 6 }, (_, i) => s.call('POST', '/api/public/bookings',
    guest({ time: '19:00', party: 10, phone: `08100000${10 + i}`, name: `ลูกค้า ${i}` }))));
  assert.equal(results.filter((r) => r.status === 201).length, 3, '19:00 holds 30 seats');
  assert.ok(results.filter((r) => r.status === 409).every((r) => ['full', 'not_enough'].includes(r.body.code)));
});

test('public booking is rate limited per IP', async (t) => {
  const s = await boot({ bookingMax: 2 });
  t.after(s.close);
  const codes = [];
  for (let i = 0; i < 3; i += 1) codes.push((await s.call('POST', '/api/public/bookings', guest({ phone: `08200000${10 + i}` }))).status);
  assert.deepEqual(codes, [201, 201, 429]);
});

test('PIN login, branch scoping and lockout', async (t) => {
  const s = await boot();
  t.after(s.close);
  const kk = await s.login('KK', '1111');
  assert.ok(kk);
  assert.equal((await s.call('GET', '/api/staff/day?branch=KK', undefined, kk)).status, 200);
  assert.equal((await s.call('GET', '/api/staff/day?branch=SK', undefined, kk)).status, 403);
  assert.equal((await s.call('GET', '/api/staff/day?branch=KK')).status, 401);
  assert.equal((await s.call('PUT', '/api/admin/branches/KK/pin', { pin: '4321' }, kk)).status, 403);
  const admin = await s.login('', '9999');
  assert.equal((await s.call('GET', '/api/staff/day?branch=SK', undefined, admin)).status, 200);
  for (let i = 0; i < 5; i += 1) assert.equal((await s.call('POST', '/api/auth/login', { branch: 'SK', pin: '0000' })).status, 401);
  assert.equal((await s.call('POST', '/api/auth/login', { branch: 'SK', pin: '2222' })).status, 429, 'locked after 5 wrong PINs');
});

test('staff day: POS arrival, suggestion accept, no-show, table clash', async (t) => {
  const s = await boot({
    posRows: [
      { table: '22', zone: 'ZONE5', status: 1, openedAt: '2026-12-10T10:58:00Z' },
      { table: '45', zone: 'ZONE1', status: 1, openedAt: '2026-12-10T11:04:00Z' },
      { table: '9', zone: 'ZONE01', status: 1, openedAt: '2026-12-10T11:00:00Z' }
    ]
  });
  t.after(s.close);
  const kk = await s.login('KK', '1111');
  const mk = async (over) => (await s.call('POST', '/api/staff/bookings', { branch: 'KK', date: '2026-12-10', time: '18:00', party: 3, name: 'มิว', phone: '0956601298', ...over }, kk));
  const mew = await mk({});
  assert.equal(mew.status, 201);
  const ton = await mk({ name: 'ต้น', phone: '0864470021', party: 4 });
  // a 17:00 booking made earlier in the day (insert directly: staff cannot create past slots)
  await s.store.createBooking({ branch: 'KK', code: 'KK-OLD1', date: '2026-12-10', time: '17:00', party: 2, name: 'บอส', phone: '0621189930', source: 'link', status: 'booked' }, () => {});
  assert.equal((await mk({ time: '17:00', phone: '0811111111' })).status, 409, 'staff cannot add a slot that ended');

  assert.equal((await s.call('PATCH', `/api/staff/bookings/${mew.body.id}`, { tableNo: '22' }, kk)).status, 200);
  const day = await s.call('GET', '/api/staff/day?branch=KK', undefined, kk);
  assert.equal(day.body.now, '18:05');
  assert.equal(day.body.pos.status, 'ok');
  assert.deepEqual(day.body.pos.openTables.map((x) => x.table).sort(), ['22', '45']);
  const by = Object.fromEntries(day.body.bookings.map((b) => [b.name, b]));
  assert.equal(by['มิว'].status, 'arrived');
  assert.equal(by['มิว'].posOpenedAt, '17:58');
  assert.equal(by['บอส'].status, 'no_show');
  assert.deepEqual(by['ต้น'].suggestion, { table: '45', at: '18:04' });

  const accept = await s.call('PATCH', `/api/staff/bookings/${ton.body.id}`, { tableNo: '45', status: 'arrived', via: 'pos' }, kk);
  assert.equal(accept.body.status, 'arrived');
  const day2 = await s.call('GET', '/api/staff/day?branch=KK', undefined, kk);
  const ton2 = day2.body.bookings.find((b) => b.name === 'ต้น');
  assert.equal(ton2.posOpenedAt, '18:04');
  assert.equal(ton2.suggestion, null);

  const third = await mk({ name: 'เจน', phone: '0973028841', party: 2 });
  const clash = await s.call('PATCH', `/api/staff/bookings/${third.body.id}`, { tableNo: '45' }, kk);
  assert.equal(clash.status, 409);
  assert.equal(clash.body.code, 'table_taken');

  const undo = await s.call('PATCH', `/api/staff/bookings/${third.body.id}`, { status: 'no_show' }, kk);
  assert.equal(undo.body.status, 'no_show');
});

test('POS failure does not break the staff page', async (t) => {
  const s = await boot();
  t.after(s.close);
  s.pos.openTables = async () => { throw new Error('timeout'); };
  const kk = await s.login('KK', '1111');
  const day = await s.call('GET', '/api/staff/day?branch=KK', undefined, kk);
  assert.equal(day.status, 200);
  assert.equal(day.body.pos.status, 'error');
});

test('admin settings: validation, slots, closures, staff PIN', async (t) => {
  const s = await boot();
  t.after(s.close);
  const admin = await s.login('', '9999');
  assert.equal((await s.call('PATCH', '/api/admin/branches/KK', { advanceDays: 99 }, admin)).status, 400);
  const patched = await s.call('PATCH', '/api/admin/branches/KK', { noShowMinutes: 15, onlineEnabled: false }, admin);
  assert.equal(patched.body.settings.noShowMinutes, 15);
  const off = await s.call('POST', '/api/public/bookings', guest());
  assert.equal(off.body.code, 'offline');
  await s.call('PATCH', '/api/admin/branches/KK', { onlineEnabled: true }, admin);

  assert.equal((await s.call('PUT', '/api/admin/branches/KK/slots', [{ time: '18:00', capacity: 10 }, { time: '18:00', capacity: 5 }], admin)).status, 400);
  const slots = await s.call('PUT', '/api/admin/branches/KK/slots', [{ time: '17:30', capacity: 12 }, { time: '19:30', capacity: 20 }], admin);
  assert.deepEqual(slots.body.slots.map((x) => x.time), ['17:30', '19:30']);

  await s.call('POST', '/api/admin/branches/KK/closures', { date: '2026-12-11' }, admin);
  const avail = await s.call('GET', '/api/public/availability?branch=KK&date=2026-12-11&party=2', undefined);
  assert.ok(avail.body.dates.find((d) => d.date === '2026-12-11').closed);
  assert.ok(avail.body.slots.every((x) => x.reason === 'closed'));
  await s.call('DELETE', '/api/admin/branches/KK/closures/2026-12-11', undefined, admin);

  assert.equal((await s.call('PUT', '/api/admin/branches/SK/pin', { pin: '12' }, admin)).status, 400);
  await s.call('PUT', '/api/admin/branches/SK/pin', { pin: '5678' }, admin);
  assert.ok(await s.login('SK', '5678'));
});

test('open booking up to a chosen date; dates without rounds are closed', async (t) => {
  const s = await boot();
  t.after(s.close);
  const admin = await s.login('', '9999');
  const set = (body) => s.call('PATCH', '/api/admin/branches/KK', body, admin);
  const dates = async () => (await s.call('GET', '/api/public/availability?branch=KK&party=2')).body.dates;

  for (const bad of ['2026-12-10', '2027-12-12', '2027-02-30', 'soon']) assert.equal((await set({ advanceUntil: bad })).status, 400, bad);
  assert.equal((await set({ advanceUntil: '2027-01-31' })).body.settings.advanceUntil, '2027-01-31');
  const far = await dates();
  assert.equal(far.length, 53, '10 Dec 2026 .. 31 Jan 2027');
  assert.equal(far.at(-1).date, '2027-01-31');
  assert.equal((await s.call('POST', '/api/public/bookings', guest({ date: '2027-01-31', time: '12:00' }))).status, 201);
  const beyond = await s.call('POST', '/api/public/bookings', guest({ date: '2027-02-01', time: '12:00', phone: '081-234-5568' }));
  assert.equal(beyond.body.code, 'out_of_range');

  await set({ advanceUntil: '2026-12-12' });
  assert.equal((await dates()).length, 8, 'a date inside the 7-day window changes nothing');
  await set({ advanceUntil: null });
  assert.equal((await s.call('GET', '/api/admin/branches', undefined, admin)).body[0].settings.advanceUntil, null);

  await s.call('PUT', '/api/admin/branches/KK/slots', [{ time: '12:00', capacity: 20, days: [1] }], admin);
  assert.deepEqual((await dates()).filter((d) => !d.closed).map((d) => d.date), ['2026-12-14'], 'Monday-only rounds');
  await s.call('PUT', '/api/admin/branches/KK/day/2026-12-14', { rounds: [] }, admin);
  assert.ok((await dates()).every((d) => d.closed), 'that Monday closed for the day');
});

const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([20, 0, 0, 0]), Buffer.from('WEBPVP8 '), Buffer.alloc(12, 7)]);

test('admin shop info: edit details, hours, features, map link', async (t) => {
  const s = await boot();
  t.after(s.close);
  const admin = await s.login('', '9999');
  const staff = await s.login('KK', '1111');
  assert.equal((await s.call('PATCH', '/api/admin/branches/SK/info', { address: 'x' }, staff)).status, 403);
  assert.equal((await s.call('PATCH', '/api/admin/branches/KK/info', { phone: '12' }, admin)).status, 400);
  assert.equal((await s.call('PATCH', '/api/admin/branches/KK/info', { hours: [{ days: [1, 2], open: '10:00', close: '20:00' }, { days: [2], open: '11:00', close: '21:00' }] }, admin)).status, 400);
  assert.equal((await s.call('PATCH', '/api/admin/branches/KK/info', { map: 'ไม่ใช่ลิงก์' }, admin)).status, 400);
  const ok = await s.call('PATCH', '/api/admin/branches/KK/info', {
    fullName: '  โซลาว   คันคลอง ', phone: '0532701900', address: 'ที่อยู่ใหม่', kitchenClose: '20:30',
    hours: [{ days: [5, 6, 0], open: '10:00', close: '22:00' }], features: ['ห้องแอร์', 'ห้องแอร์', 'ที่จอดรถ'],
    map: 'https://www.google.com/maps/place/x/@18.7701,98.9502,17z/data=!3d18.7700!4d98.9500'
  }, admin);
  assert.equal(ok.status, 200);
  const pub = (await s.call('GET', '/api/public/branches')).body.find((b) => b.code === 'KK');
  assert.equal(pub.fullName, 'โซลาว คันคลอง');
  assert.equal(pub.phone, '053-270-1900');
  assert.equal(pub.info.address, 'ที่อยู่ใหม่');
  assert.deepEqual(pub.info.hours, [{ days: [0, 5, 6], open: '10:00', close: '22:00' }]);
  assert.deepEqual(pub.info.features, ['ห้องแอร์', 'ที่จอดรถ']);
  assert.equal(pub.info.lat, 18.77);
  assert.match(pub.info.directions, /18\.77,98\.95/);
  // other info (photos list) is kept
  assert.ok(pub.pictures.venue.length > 0);
});

test('admin pictures: upload, replace, serve, remove, reject non-images', async (t) => {
  const s = await boot();
  t.after(s.close);
  const admin = await s.login('', '9999');
  const before = (await s.call('GET', '/api/public/branches')).body.find((b) => b.code === 'SK');
  assert.equal(before.pictures.hero, '/img/sk-hero.webp');
  const venueCount = before.pictures.venue.length;

  assert.equal((await s.raw('POST', '/api/admin/branches/SK/pictures/hero', WEBP)).status, 401);
  assert.equal((await s.raw('POST', '/api/admin/branches/SK/pictures/hero', Buffer.from('<svg onload=alert(1)></svg>'), admin, 'image/svg+xml')).status, 400);
  assert.equal((await s.raw('POST', '/api/admin/branches/SK/pictures/menu', WEBP, admin)).status, 400);

  const up1 = await s.raw('POST', '/api/admin/branches/SK/pictures/hero', WEBP, admin);
  assert.equal(up1.status, 201);
  const served = await s.raw('GET', up1.body.url);
  assert.equal(served.type, 'image/webp');
  assert.ok(served.body.equals(WEBP));
  const up2 = await s.raw('POST', '/api/admin/branches/SK/pictures/hero', WEBP, admin);
  assert.equal((await s.raw('GET', up1.body.url)).status, 404, 'replaced picture is deleted');
  let adminView = (await s.call('GET', '/api/admin/branches', undefined, admin)).body.find((b) => b.code === 'SK');
  assert.equal(adminView.pictures.hero, up2.body.url);
  assert.equal(adminView.pictures.uploaded.hero, true);

  const v = await s.raw('POST', '/api/admin/branches/SK/pictures/venue', WEBP, admin);
  let pub = (await s.call('GET', '/api/public/branches')).body.find((b) => b.code === 'SK');
  assert.equal(pub.pictures.venue.length, venueCount + 1);
  assert.equal(pub.pictures.venue.at(-1), v.body.url);
  assert.equal(pub.pictures.hero, up2.body.url);

  await s.call('DELETE', `/api/admin/branches/SK/pictures/venue/${venueCount}`, undefined, admin);
  await s.call('DELETE', '/api/admin/branches/SK/pictures/venue/0', undefined, admin);
  await s.call('DELETE', '/api/admin/branches/SK/pictures/hero', undefined, admin);
  assert.equal((await s.raw('GET', v.body.url)).status, 404);
  pub = (await s.call('GET', '/api/public/branches')).body.find((b) => b.code === 'SK');
  assert.equal(pub.pictures.venue.length, venueCount - 1);
  assert.equal(pub.pictures.hero, '/img/sk-hero.webp');
  adminView = (await s.call('GET', '/api/admin/branches', undefined, admin)).body.find((b) => b.code === 'SK');
  assert.equal(adminView.pictures.uploaded.hero, false);
  // the other branch is untouched
  assert.equal((await s.call('GET', '/api/public/branches')).body.find((b) => b.code === 'KK').pictures.hero, '/img/kk-hero.webp');
});

test('staff manage their own branch settings, not others, not PINs', async (t) => {
  const s = await boot();
  t.after(s.close);
  const kk = await s.login('KK', '1111');
  const list = await s.call('GET', '/api/admin/branches', undefined, kk);
  assert.deepEqual(list.body.map((b) => b.code), ['KK']);
  assert.equal((await s.call('PATCH', '/api/admin/branches/KK', { maxParty: 12 }, kk)).status, 200);
  assert.equal((await s.call('PATCH', '/api/admin/branches/SK', { maxParty: 12 }, kk)).status, 403);
  assert.equal((await s.call('PUT', '/api/admin/branches/KK/pin', { pin: '4444' }, kk)).status, 403);
  assert.equal((await s.call('PUT', '/api/admin/branches/SK/day/2026-12-11', { rounds: [] }, kk)).status, 403);
  assert.equal((await s.call('GET', '/api/admin/branches', undefined)).status, 401);
});

test('weekly rounds by weekday, one-day changes, notice and overbooking', async (t) => {
  const s = await boot();
  t.after(s.close);
  const kk = await s.login('KK', '1111');
  await s.call('PATCH', '/api/admin/branches/KK', { advanceDays: 14 }, kk);
  const times = async (date) => (await s.call('GET', `/api/public/availability?branch=KK&date=${date}&party=2`)).body.slots.filter((x) => x.available).map((x) => x.time);

  // 20:00 only Fri–Sun (2026-12-11 is a Friday, 2026-12-14 a Monday)
  const slots = [{ time: '12:00', capacity: 10 }, { time: '18:00', capacity: 4 }, { time: '20:00', capacity: 10, days: [5, 6, 0] }];
  assert.equal((await s.call('PUT', '/api/admin/branches/KK/slots', [{ time: '20:00', capacity: 5, days: [] }], kk)).status, 400);
  await s.call('PUT', '/api/admin/branches/KK/slots', slots, kk);
  assert.deepEqual(await times('2026-12-11'), ['12:00', '18:00', '20:00']);
  assert.deepEqual(await times('2026-12-14'), ['12:00', '18:00']);

  // Friday only: close 12:00, 18:00 down to 2 seats, extra 21:00
  const day = await s.call('PUT', '/api/admin/branches/KK/day/2026-12-11', { rounds: [{ time: '18:00', capacity: 2 }, { time: '20:00', capacity: 10 }, { time: '21:00', capacity: 6 }] }, kk);
  assert.equal(day.status, 200);
  assert.deepEqual(day.body.rounds.map((r) => [r.time, r.capacity, r.extra]), [['12:00', 0, false], ['18:00', 2, false], ['20:00', 10, false], ['21:00', 6, true]]);
  assert.deepEqual(await times('2026-12-11'), ['18:00', '20:00', '21:00']);
  assert.deepEqual(await times('2026-12-18'), ['12:00', '18:00', '20:00'], 'next Friday untouched');
  const closedRound = await s.call('POST', '/api/public/bookings', guest({ date: '2026-12-11', time: '12:00', party: 2 }));
  assert.equal(closedRound.body.code, 'round_closed');
  assert.equal((await s.call('POST', '/api/public/bookings', guest({ date: '2026-12-11', time: '18:00', party: 2 }))).status, 201);

  // staff may not overbook until the switch is on
  const phone = { branch: 'KK', date: '2026-12-11', time: '18:00', party: 3, name: 'โทรมา', phone: '0899999999' };
  assert.equal((await s.call('POST', '/api/staff/bookings', phone, kk)).status, 409);
  await s.call('PATCH', '/api/admin/branches/KK', { staffOverbook: true, notice: '  วันศุกร์นี้   ปิดรอบเที่ยง ' }, kk);
  assert.equal((await s.call('POST', '/api/staff/bookings', phone, kk)).status, 201);
  const pub = (await s.call('GET', '/api/public/branches')).body.find((b) => b.code === 'KK');
  assert.equal(pub.notice, 'วันศุกร์นี้ ปิดรอบเที่ยง');

  // special days list, and reset brings the weekly rounds back
  const admin = (await s.call('GET', '/api/admin/branches', undefined, kk)).body[0];
  assert.deepEqual(admin.specialDays.map((d) => d.date), ['2026-12-11']);
  const reset = await s.call('DELETE', '/api/admin/branches/KK/day/2026-12-11', undefined, kk);
  assert.deepEqual(reset.body.rounds.map((r) => [r.time, r.booked]), [['12:00', 0], ['18:00', 5], ['20:00', 0]]);
  assert.equal((await s.call('GET', '/api/admin/branches/KK/day?date=2026-12-01', undefined, kk)).status, 400, 'past dates are not editable');
});

test('a closed round with bookings stays visible to staff', async (t) => {
  const s = await boot();
  t.after(s.close);
  const kk = await s.login('KK', '1111');
  await s.call('POST', '/api/public/bookings', guest({ time: '19:00' }));
  const day = await s.call('PUT', '/api/admin/branches/KK/day/2026-12-11', { rounds: [{ time: '11:00', capacity: 30 }] }, kk);
  const r19 = day.body.rounds.find((r) => r.time === '19:00');
  assert.equal(r19.capacity, 0);
  assert.equal(r19.booked, 4);
  const staffDay = await s.call('GET', '/api/staff/day?branch=KK&date=2026-12-11', undefined, kk);
  assert.equal(staffDay.body.bookings.length, 1);
  assert.ok(staffDay.body.slots.find((x) => x.time === '19:00').closed);
});

test('table list can be edited', async (t) => {
  const s = await boot();
  t.after(s.close);
  const kk = await s.login('KK', '1111');
  assert.equal((await s.call('PUT', '/api/admin/branches/KK/tables', { groups: [{ label: 'ใน', tables: ['1', '1'] }] }, kk)).status, 400);
  assert.equal((await s.call('PUT', '/api/admin/branches/KK/tables', { groups: [{ label: 'ใน', tables: ['โต๊ะยาวมาก'] }] }, kk)).status, 400);
  const ok = await s.call('PUT', '/api/admin/branches/KK/tables', { groups: [{ label: 'ในร้าน', tables: ['01', '2', 'v10'] }, { label: 'สวน', tables: ['S1'] }] }, kk);
  assert.deepEqual(ok.body.tableGroups, [{ label: 'ในร้าน', tables: ['1', '2', 'V10'] }, { label: 'สวน', tables: ['S1'] }]);
  const day = await s.call('GET', '/api/staff/day?branch=KK', undefined, kk);
  assert.deepEqual(day.body.branch.tableGroups[1].tables, ['S1']);
});

test('no-PIN mode opens staff and settings pages; PIN mode stays locked', async (t) => {
  const locked = await boot();
  t.after(locked.close);
  assert.deepEqual((await locked.call('GET', '/api/auth/mode')).body, { pin: true });
  assert.equal((await locked.call('GET', '/api/staff/day?branch=KK')).status, 401);
  assert.equal((await locked.call('GET', '/api/admin/branches')).status, 401);

  const open = await boot({ openAccess: true });
  t.after(open.close);
  assert.deepEqual((await open.call('GET', '/api/auth/mode')).body, { pin: false });
  assert.equal((await open.call('GET', '/api/staff/day?branch=SK')).status, 200);
  assert.deepEqual((await open.call('GET', '/api/admin/branches')).body.map((b) => b.code), ['KK', 'SK']);
  assert.equal((await open.call('PATCH', '/api/admin/branches/KK', { maxParty: 10 })).status, 200);
  assert.equal((await open.call('POST', '/api/staff/bookings', { branch: 'KK', date: '2026-12-11', time: '18:00', party: 2, name: 'โทรมา', phone: '0899999999' })).status, 201);
  // a stale token from PIN days still works as the owner
  assert.equal((await open.call('GET', '/api/staff/day?branch=KK', undefined, 'not-a-token')).status, 200);
});

test('branch default rounds: every 30 minutes, KK later on Fri–Sun', async (t) => {
  const { store, dispose } = await openTestStore(createMemoryStore);
  t.after(dispose);
  await store.seed({ branches: DEFAULT_BRANCHES, slots: DEFAULT_BRANCH_SLOTS, settings: DEFAULT_BRANCH_SETTINGS });
  const app = createApp({ store, pos: createStaticPos([]), tokens: createTokens('test-secret-0123456789', 12), clock: () => new Date('2026-12-10T02:00:00Z'), log: silent });
  const server = await new Promise((resolve) => { const sv = app.listen(0, '127.0.0.1', () => resolve(sv)); });
  t.after(() => new Promise((r) => server.close(r)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const times = async (b, date) => (await (await fetch(`${base}/api/public/availability?branch=${b}&date=${date}&party=2`)).json()).slots.map((x) => x.time);
  const thu = await times('KK', '2026-12-10');
  const fri = await times('KK', '2026-12-11');
  const sk = await times('SK', '2026-12-11');
  assert.equal(thu[0], '11:00'); assert.equal(thu[1], '11:30'); assert.equal(thu.at(-1), '20:00'); assert.equal(thu.length, 19);
  assert.equal(fri.at(-1), '21:00'); assert.equal(fri.length, 21);
  assert.equal(sk.at(-1), '19:30'); assert.equal(sk.length, 18);
});
