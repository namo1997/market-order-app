// In-process store for tests and local preview. Production uses mysqlStore.js.
// Same async interface; per-branch writes are serialised with a promise queue so the
// capacity check and the insert happen as one step, like the MySQL row lock.

const clone = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

export const createMemoryStore = () => {
  const state = { branches: new Map(), slots: new Map(), closures: new Map(), bookings: [], app: {}, media: new Map(), dayRounds: [], nextId: 1, nextMediaId: 1 };
  const queues = new Map();

  const locked = (key, fn) => {
    const prev = queues.get(key) || Promise.resolve();
    const run = prev.then(fn, fn);
    queues.set(key, run.catch(() => {}));
    return run;
  };

  const branchOrThrow = (code) => {
    const b = state.branches.get(code);
    if (!b) throw Object.assign(new Error('unknown branch'), { status: 404, code: 'no_branch' });
    return b;
  };

  return {
    kind: 'memory',
    async seed({ branches, slots, settings }) {
      for (const b of branches) {
        if (state.branches.has(b.code)) continue;
        state.branches.set(b.code, { ...clone(b), settings: { ...settings }, staffPinHash: '' });
        const own = Array.isArray(slots) ? slots : slots[b.code] || [];
        state.slots.set(b.code, own.map((s) => ({ ...s, active: true })));
        state.closures.set(b.code, []);
      }
    },
    async getBranches() { return clone([...state.branches.values()]); },
    async getBranch(code) { return clone(state.branches.get(code) || null); },
    async updateBranchSettings(code, patch) {
      const b = branchOrThrow(code);
      b.settings = { ...b.settings, ...patch };
      return clone(b);
    },
    async setStaffPinHash(code, hash) { branchOrThrow(code).staffPinHash = hash; },
    async updateBranchInfo(code, { fullName, phone, info }) {
      const b = branchOrThrow(code);
      if (fullName !== undefined) b.fullName = fullName;
      if (phone !== undefined) b.phone = phone;
      if (info !== undefined) b.info = clone(info);
      return clone(b);
    },
    async addMedia(code, mime, data) {
      branchOrThrow(code);
      const id = state.nextMediaId++;
      state.media.set(id, { id, branch: code, mime, data: Buffer.from(data) });
      return { id };
    },
    async getMedia(id) { const m = state.media.get(Number(id)); return m ? { mime: m.mime, data: m.data, branch: m.branch } : null; },
    async deleteMedia(id) { state.media.delete(Number(id)); },
    async getAppSetting(key) { return state.app[key] ?? null; },
    async setAppSetting(key, value) { state.app[key] = value; },
    async getSlots(code) { return clone(state.slots.get(code) || []); },
    async replaceSlots(code, slots) { branchOrThrow(code); state.slots.set(code, clone(slots)); return clone(slots); },
    async getDayRounds(code, fromDate) {
      return clone(state.dayRounds.filter((r) => r.branch === code && r.date >= fromDate)
        .sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time))
        .map(({ date, time, capacity }) => ({ date, time, capacity })));
    },
    async replaceDayRounds(code, date, rounds) {
      branchOrThrow(code);
      state.dayRounds = state.dayRounds.filter((r) => !(r.branch === code && r.date === date))
        .concat(rounds.map((r) => ({ branch: code, date, time: r.time, capacity: r.capacity })));
    },
    async updateTableGroups(code, groups) { branchOrThrow(code).tableGroups = clone(groups); return clone(state.branches.get(code)); },
    async getClosures(code) { return clone(state.closures.get(code) || []); },
    async addClosure(code, date, note = '') {
      const list = state.closures.get(code) || [];
      if (!list.some((c) => c.date === date)) list.push({ date, note });
      list.sort((a, b) => a.date.localeCompare(b.date));
      state.closures.set(code, list);
      return clone(list);
    },
    async removeClosure(code, date) {
      state.closures.set(code, (state.closures.get(code) || []).filter((c) => c.date !== date));
      return clone(state.closures.get(code));
    },
    async listBookings(code, date) {
      return clone(state.bookings.filter((b) => b.branch === code && b.date === date));
    },
    async getBooking(id) { return clone(state.bookings.find((b) => b.id === Number(id)) || null); },
    async findByCode(code) { return clone(state.bookings.find((b) => b.code === code) || null); },
    // check(bookingsOfThatDay) must throw to reject; runs inside the branch lock.
    async createBooking(record, check) {
      return locked(record.branch, async () => {
        check(clone(state.bookings.filter((b) => b.branch === record.branch && b.date === record.date)));
        if (state.bookings.some((b) => b.code === record.code)) throw Object.assign(new Error('code clash'), { code: 'code_clash' });
        const now = new Date().toISOString();
        const row = { ...clone(record), id: state.nextId++, createdAt: now, updatedAt: now };
        state.bookings.push(row);
        return clone(row);
      });
    },
    async updateBooking(id, patch, check = null) {
      const row = state.bookings.find((b) => b.id === Number(id));
      if (!row) return null;
      return locked(row.branch, async () => {
        if (check) check(clone(row), clone(state.bookings.filter((b) => b.branch === row.branch && b.date === row.date)));
        Object.assign(row, clone(patch), { updatedAt: new Date().toISOString() });
        return clone(row);
      });
    },
    async close() {}
  };
};
