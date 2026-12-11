import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { createTokens, hashPin } from '../src/auth.js';
import { DEFAULT_BRANCHES, DEFAULT_BRANCH_SETTINGS, DEFAULT_SLOTS } from '../src/domain/layout.js';
import { createMemoryStore } from '../src/store/memoryStore.js';
import { openTestStore } from './testStore.js';
import { createStaticPos } from '../src/pos/clickhousePos.js';

const NOW = new Date('2026-12-10T11:05:00Z'); // 18:05 Bangkok
const silent = { warn() {}, error() {} };

const boot = async ({ posRows = [], bookingMax = 1000 } = {}) => {
  const { store, dispose } = await openTestStore(createMemoryStore);
  await store.seed({ branches: DEFAULT_BRANCHES, slots: DEFAULT_SLOTS, settings: DEFAULT_BRANCH_SETTINGS });
  await store.setAppSetting('admin_pin_hash', hashPin('9999'));
  await store.setStaffPinHash('KK', hashPin('1111'));
  await store.setStaffPinHash('SK', hashPin('2222'));
  const pos = createStaticPos(posRows);
  const app = createApp({ store, pos, tokens: createTokens('test-secret-0123456789', 12), clock: () => NOW, log: silent, limits: { bookingMax } });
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
  return { store, pos, call, login, close: async () => { await new Promise((r) => server.close(r)); await dispose(); } };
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
  assert.equal((await s.call('GET', '/api/admin/branches', undefined, kk)).status, 403);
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
