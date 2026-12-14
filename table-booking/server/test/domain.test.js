import test from 'node:test';
import assert from 'node:assert/strict';
import { slotAvailability, validateBookingInput, assertCanBook, normalizePhone, isValidPhone } from '../src/domain/booking.js';
import { DEFAULT_BRANCHES, DEFAULT_BRANCH_SETTINGS, DEFAULT_SLOTS, normalizeTableNo } from '../src/domain/layout.js';
import { openTablesForBranch, reconcileDay } from '../src/domain/pos.js';
import { bangkokParts } from '../src/time.js';

const NOW = new Date('2026-12-10T11:05:00Z'); // 18:05 Bangkok
const KK = DEFAULT_BRANCHES[0];
const SK = DEFAULT_BRANCHES[1];
const S = { ...DEFAULT_BRANCH_SETTINGS };
const slots = DEFAULT_SLOTS.map((s) => ({ ...s, active: true }));

test('Bangkok clock is UTC+7', () => {
  assert.deepEqual(bangkokParts(NOW).date, '2026-12-10');
  assert.equal(bangkokParts(NOW).time, '18:05');
  assert.equal(bangkokParts(new Date('2026-12-10T17:30:00Z')).date, '2026-12-11');
});

test('public availability: past slots, lead time, full and not-enough', () => {
  const bookings = [
    { date: '2026-12-11', time: '18:00', party: 38, status: 'booked' },
    { date: '2026-12-11', time: '19:00', party: 30, status: 'arrived' },
    { date: '2026-12-11', time: '12:00', party: 40, status: 'cancelled' }
  ];
  const today = slotAvailability({ now: NOW, date: '2026-12-10', party: 2, slots, bookings: [], settings: S, closures: [] });
  assert.deepEqual(today.filter((s) => s.available).map((s) => s.time), ['19:00']);
  const tomorrow = slotAvailability({ now: NOW, date: '2026-12-11', party: 4, slots, bookings, settings: S, closures: [] });
  const by = Object.fromEntries(tomorrow.map((s) => [s.time, s]));
  assert.equal(by['18:00'].reason, 'not_enough');
  assert.equal(by['18:00'].left, 2);
  assert.equal(by['19:00'].reason, 'full');
  assert.equal(by['12:00'].available, true, 'cancelled bookings free their seats');
});

test('closures, advance window and online switch block public booking', () => {
  const closed = slotAvailability({ now: NOW, date: '2026-12-12', party: 2, slots, bookings: [], settings: S, closures: [{ date: '2026-12-12' }] });
  assert.ok(closed.every((s) => s.reason === 'closed'));
  const far = slotAvailability({ now: NOW, date: '2026-12-30', party: 2, slots, bookings: [], settings: S, closures: [] });
  assert.ok(far.every((s) => s.reason === 'out_of_range'));
  const off = slotAvailability({ now: NOW, date: '2026-12-11', party: 2, slots, bookings: [], settings: { ...S, onlineEnabled: false }, closures: [] });
  assert.ok(off.every((s) => s.reason === 'offline'));
  const staff = slotAvailability({ now: NOW, date: '2026-12-10', party: 2, slots, bookings: [], settings: { ...S, onlineEnabled: false }, closures: [], forPublic: false });
  assert.deepEqual(staff.filter((s) => s.available).map((s) => s.time), ['18:00', '19:00'], 'staff can still book a slot that just started');
});

test('input validation and phone rules', () => {
  assert.equal(normalizePhone('081-234 5567'), '0812345567');
  assert.ok(isValidPhone('0812345567'));
  assert.ok(isValidPhone('053270190'));
  assert.ok(!isValidPhone('812345567'));
  assert.throws(() => validateBookingInput({ name: '', phone: '12', party: 0, date: 'x', time: '' }, S), (err) => Boolean(err.fields.name && err.fields.phone && err.fields.party));
  const ok = validateBookingInput({ name: '  แอน  ', phone: '081-234-5567', party: '4', date: '2026-12-11', time: '18:00' }, S);
  assert.deepEqual(ok, { name: 'แอน', phone: '0812345567', party: 4, date: '2026-12-11', time: '18:00' });
});

test('duplicate phone on the same day is rejected for the public link only', () => {
  const input = { name: 'a', phone: '0812345567', party: 2, date: '2026-12-11', time: '12:00' };
  const bookings = [{ id: 1, date: '2026-12-11', time: '18:00', party: 2, phone: '0812345567', status: 'booked' }];
  assert.throws(() => assertCanBook({ now: NOW, input, slots, bookings, settings: S, closures: [], forPublic: true }), { code: 'duplicate' });
  assert.doesNotThrow(() => assertCanBook({ now: NOW, input, slots, bookings, settings: S, closures: [], forPublic: false }));
});

test('table names from POS', () => {
  assert.equal(normalizeTableNo('59 52'), '52');
  assert.equal(normalizeTableNo('006'), '6');
  assert.equal(normalizeTableNo('V 26'), 'V26');
  assert.equal(normalizeTableNo(' v20 '), 'V20');
});

test('open tables are split by zone, filtered to known tables and stale rows dropped', () => {
  const rows = [
    { table: '52', name: '59 52', zone: 'ZONE2', status: 1, openedAt: '2026-12-10T10:53:49Z' },
    { table: '71', zone: 'zone6', status: 1, openedAt: '2026-12-10T11:02:16Z' }, // takeaway zone, not KK seating
    { table: '9', zone: 'ZONE01', status: 1, openedAt: '2026-12-10T10:10:28Z' }, // บ้านเจ๊
    { table: '34', zone: 'ZONE4', status: 2, openedAt: '2026-12-10T05:33:36Z' }, // stuck since lunch
    { table: '43', zone: 'ZONE1', status: 3, openedAt: '2026-12-10T10:08:25Z' }, // paid
    { table: '22', zone: 'ZONE5', status: 1, openedAt: '2026-12-10T09:00:00Z' },
    { table: '22', zone: 'ZONE5', status: 1, openedAt: '2026-12-10T10:58:00Z' }
  ];
  const kk = openTablesForBranch(rows, KK, NOW);
  assert.deepEqual(kk.map((t) => t.table).sort(), ['22', '52']);
  assert.equal(kk.find((t) => t.table === '22').openedAt.toISOString(), '2026-12-10T10:58:00.000Z');
  assert.deepEqual(openTablesForBranch(rows, SK, NOW).map((t) => t.table), ['9']);
});

test('reconcile: POS arrival window, no-show, suggestions', () => {
  const open = (table, iso) => ({ table, openedAt: new Date(iso) });
  const openTables = [open('22', '2026-12-10T10:58:00Z'), open('45', '2026-12-10T11:04:00Z'), open('30', '2026-12-10T10:20:00Z')];
  const bookings = [
    { id: 1, date: '2026-12-10', time: '18:00', status: 'booked', tableNo: '22' }, // opened 17:58 -> arrived
    { id: 2, date: '2026-12-10', time: '18:00', status: 'booked', tableNo: '' }, // suggest 45
    { id: 3, date: '2026-12-10', time: '17:00', status: 'booked', tableNo: '' }, // 18:05 > 17:30 -> no show
    { id: 4, date: '2026-12-10', time: '19:00', status: 'booked', tableNo: '30' }, // 30 opened 17:20, too early for 19:00
    { id: 5, date: '2026-12-10', time: '18:00', status: 'arrived', tableNo: '45' }
  ];
  const { changes, suggestions } = reconcileDay({ now: NOW, date: '2026-12-10', bookings, openTables, settings: S });
  const by = Object.fromEntries(changes.map((c) => [c.id, c.patch]));
  assert.equal(by[1].status, 'arrived');
  assert.equal(by[1].arrivedVia, 'pos');
  assert.equal(by[3].status, 'no_show');
  assert.equal(by[4], undefined);
  assert.equal(suggestions[2], undefined, '45 is already assigned to booking 5');
  const again = reconcileDay({ now: NOW, date: '2026-12-10', bookings: bookings.filter((b) => b.id !== 5), openTables, settings: S });
  assert.equal(again.suggestions[2].table, '45');
  const off = reconcileDay({ now: NOW, date: '2026-12-10', bookings, openTables, settings: { ...S, posAutoArrive: false, noShowMinutes: 0 } });
  assert.equal(off.changes.length, 0);
  const otherDay = reconcileDay({ now: NOW, date: '2026-12-11', bookings, openTables, settings: S });
  assert.equal(otherDay.changes.length, 0);
});

import { expandMapLink, parseMapLocation, sniffImage } from '../src/domain/branchInfo.js';

test('map links and image sniffing', () => {
  assert.deepEqual(parseMapLocation('18.766902, 98.9494076'), { lat: 18.766902, lng: 98.9494076 });
  assert.deepEqual(parseMapLocation('https://www.google.com/maps/@18.76,98.94,15z'), { lat: 18.76, lng: 98.94 });
  assert.deepEqual(parseMapLocation('https://maps.google.com/?q=18.761113,99.0600312'), { lat: 18.761113, lng: 99.0600312 });
  assert.equal(parseMapLocation('https://maps.app.goo.gl/abc'), null);
  assert.equal(parseMapLocation('200,10'), null);
  assert.equal(sniffImage(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0])), 'image/jpeg');
  assert.equal(sniffImage(Buffer.from('<html><body>hello</body></html>')), null);
});

test('short map links follow redirects only to Google', async () => {
  const hops = { 'https://maps.app.goo.gl/abc': 'https://www.google.com/maps/place/x/@18.7669,98.9494,17z', 'https://maps.app.goo.gl/evil': 'https://evil.example/@1,2,3z' };
  const fake = async (url) => ({ headers: { get: () => hops[url] || null } });
  assert.deepEqual(await expandMapLink('https://maps.app.goo.gl/abc', fake), { lat: 18.7669, lng: 98.9494 });
  assert.equal(await expandMapLink('https://maps.app.goo.gl/evil', fake), null);
  assert.equal(await expandMapLink('http://maps.app.goo.gl/abc', fake), null);
  assert.equal(await expandMapLink('https://example.com/@1,2,3z', fake), null);
});

import { overridesFor, slotsForDate } from '../src/domain/booking.js';

test('rounds for a date and the changes needed to reach a wanted list', () => {
  const slots = [{ time: '12:00', capacity: 10 }, { time: '20:00', capacity: 8, days: [5, 6] }, { time: '13:00', capacity: 5, active: false }];
  assert.deepEqual(slotsForDate(slots, [], '2026-12-14').map((x) => x.time), ['12:00']); // Monday
  assert.deepEqual(slotsForDate(slots, [], '2026-12-12').map((x) => x.time), ['12:00', '20:00']); // Saturday
  const want = [{ time: '12:00', capacity: 10 }, { time: '21:00', capacity: 4 }];
  const ov = overridesFor(slots, '2026-12-12', want);
  assert.deepEqual(ov, [{ time: '20:00', capacity: 0 }, { time: '21:00', capacity: 4 }]);
  const after = slotsForDate(slots, ov.map((o) => ({ ...o, date: '2026-12-12' })), '2026-12-12');
  assert.deepEqual(after.map((x) => [x.time, x.capacity]), [['12:00', 10], ['20:00', 0], ['21:00', 4]]);
  assert.deepEqual(overridesFor(slots, '2026-12-12', [{ time: '12:00', capacity: 10 }, { time: '20:00', capacity: 8 }]), []);
});

import { advanceLimit, bookableDates } from '../src/domain/booking.js';

test('advance limit: rolling window stretched to a chosen date', () => {
  const st = { ...DEFAULT_BRANCH_SETTINGS };
  assert.equal(advanceLimit(st, '2026-12-10'), 7);
  assert.equal(advanceLimit({ ...st, advanceUntil: '2026-12-31' }, '2026-12-10'), 21);
  assert.equal(advanceLimit({ ...st, advanceUntil: '2026-12-31' }, '2026-12-28'), 7, 'window already past the date');
  assert.equal(advanceLimit({ ...st, advanceUntil: '2030-01-01' }, '2026-12-10'), 366);
  const dates = bookableDates({ now: new Date('2026-12-10T05:00:00Z'), settings: { ...st, advanceUntil: '2026-12-31' }, closures: [{ date: '2026-12-25' }] });
  assert.equal(dates.length, 22);
  assert.deepEqual(dates.filter((d) => d.closed).map((d) => d.date), ['2026-12-25'], 'without slots only closures count');
});
