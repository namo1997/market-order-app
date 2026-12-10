import { bangkokInstant, bangkokParts } from '../time.js';
import { normalizeTableNo, normalizeZone } from './layout.js';

// A POS table counts as "this booking arrived" only when it was opened close to the
// booking time, so a walk-in sitting at the reserved table an hour earlier is ignored.
export const ARRIVE_BEFORE_MINUTES = 20;
// Suggest tables opened in the last N minutes to bookings with no table yet.
export const SUGGEST_RECENT_MINUTES = 15;
export const SUGGEST_NEAR_MINUTES = 30;

const MINUTE = 60000;

// Raw POS rows -> open tables of one branch. Rows have { table, name, zone, openedAt, status }.
// Rows open longer than this are treated as stale leftovers (seen: a table stuck at
// status 2 from lunch until closing).
export const STALE_OPEN_HOURS = 6;
// Status 2 = bill printed, waiting for payment; that never lasts hours in practice.
export const STALE_PAYING_HOURS = 3;

export const openTablesForBranch = (rows, branch, now = new Date()) => {
  const zones = new Set((branch.posZones || []).map(normalizeZone));
  const known = new Set((branch.tableGroups || []).flatMap((g) => g.tables));
  const byTable = new Map();
  for (const row of rows || []) {
    if (!zones.has(normalizeZone(row.zone))) continue;
    if (![1, 2].includes(Number(row.status))) continue; // 1 open, 2 waiting for payment
    const table = normalizeTableNo(row.table || row.name);
    if (!table || (known.size && !known.has(table))) continue;
    const openedAt = new Date(row.openedAt);
    if (Number.isNaN(openedAt.getTime())) continue;
    const maxHours = Number(row.status) === 2 ? STALE_PAYING_HOURS : STALE_OPEN_HOURS;
    if (now - openedAt > maxHours * 3600000) continue;
    const prev = byTable.get(table);
    // Duplicate stale rows exist in tableinfo: keep the most recent opening.
    if (!prev || openedAt > prev.openedAt) byTable.set(table, { table, openedAt, status: Number(row.status) });
  }
  return [...byTable.values()];
};

// Pure decision step: which bookings change, plus per-booking table suggestions.
// Returns { changes: [{ id, patch }], suggestions: { [bookingId]: { table, openedAt } } }.
export const reconcileDay = ({ now, date, bookings, openTables, settings }) => {
  const today = bangkokParts(now).date;
  const changes = [];
  const suggestions = {};
  if (date !== today) return { changes, suggestions };

  const openByTable = new Map((openTables || []).map((t) => [t.table, t]));
  const assigned = new Set(bookings.filter((b) => b.tableNo && b.status !== 'cancelled' && b.status !== 'no_show').map((b) => b.tableNo));

  for (const b of bookings) {
    if (b.status !== 'booked') continue;
    const start = bangkokInstant(b.date, b.time);
    const open = b.tableNo ? openByTable.get(b.tableNo) : null;
    if (settings.posAutoArrive && open && open.openedAt >= new Date(start.getTime() - ARRIVE_BEFORE_MINUTES * MINUTE) && open.openedAt <= now) {
      changes.push({ id: b.id, patch: { status: 'arrived', arrivedVia: 'pos', posOpenedAt: open.openedAt.toISOString(), arrivedAt: open.openedAt.toISOString() } });
      continue;
    }
    if (settings.noShowMinutes > 0 && now > new Date(start.getTime() + settings.noShowMinutes * MINUTE)) {
      changes.push({ id: b.id, patch: { status: 'no_show', arrivedVia: 'auto' } });
      continue;
    }
    if (!b.tableNo && Math.abs(now - start) <= SUGGEST_NEAR_MINUTES * MINUTE) {
      const fresh = (openTables || [])
        .filter((t) => !assigned.has(t.table) && now - t.openedAt <= SUGGEST_RECENT_MINUTES * MINUTE && t.openedAt <= now)
        .sort((x, y) => y.openedAt - x.openedAt);
      if (fresh[0]) suggestions[b.id] = { table: fresh[0].table, openedAt: fresh[0].openedAt.toISOString() };
    }
  }
  return { changes, suggestions };
};
