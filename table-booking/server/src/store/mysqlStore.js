import fs from 'node:fs/promises';
import mysql from 'mysql2/promise';

// Production store. Capacity checks lock the branch row (SELECT ... FOR UPDATE) so two
// customers booking the last seats of a slot at the same moment cannot both succeed.

const json = (v, fallback) => {
  if (v == null || v === '') return fallback;
  if (typeof v === 'string') { try { return JSON.parse(v); } catch { return fallback; } }
  return v;
};

const branchRow = (r) => r && ({
  code: r.code,
  name: r.name,
  fullName: r.full_name,
  phone: r.phone,
  image: r.image,
  posZones: json(r.pos_zones, []),
  tableGroups: json(r.table_groups, []),
  settings: json(r.settings, {}),
  info: json(r.info, {}),
  staffPinHash: r.staff_pin_hash || ''
});

const bookingRow = (r) => r && ({
  id: Number(r.id),
  code: r.code,
  branch: r.branch_code,
  date: String(r.date).slice(0, 10),
  time: r.time,
  party: Number(r.party),
  name: r.name,
  phone: r.phone,
  source: r.source,
  status: r.status,
  tableNo: r.table_no,
  arrivedVia: r.arrived_via,
  arrivedAt: r.arrived_at,
  posOpenedAt: r.pos_opened_at,
  cancelToken: r.cancel_token,
  createdBy: r.created_by,
  createdAt: r.created_at,
  updatedAt: r.updated_at
});

const BOOKING_COLUMNS = {
  status: 'status', tableNo: 'table_no', arrivedVia: 'arrived_via', arrivedAt: 'arrived_at',
  posOpenedAt: 'pos_opened_at', party: 'party', name: 'name', phone: 'phone'
};

export const createMysqlStore = (dbConfig) => {
  const pool = mysql.createPool({
    host: dbConfig.host,
    port: dbConfig.port,
    user: dbConfig.user,
    password: dbConfig.password,
    database: dbConfig.database,
    connectionLimit: dbConfig.connectionLimit,
    waitForConnections: true,
    enableKeepAlive: true,
    dateStrings: true,
    charset: 'utf8mb4'
  });

  const inTx = async (fn) => {
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const out = await fn(conn);
      await conn.commit();
      return out;
    } catch (err) {
      await conn.rollback().catch(() => {});
      throw err;
    } finally {
      conn.release();
    }
  };

  const listBookingsWith = async (q, code, date) => {
    const [rows] = await q.query('SELECT * FROM tb_bookings WHERE branch_code = ? AND date = ? ORDER BY time, id', [code, date]);
    return rows.map(bookingRow);
  };

  return {
    kind: 'mysql',
    async migrate(schemaPath) {
      const sql = (await fs.readFile(schemaPath, 'utf8'))
        .split('\n')
        .filter((line) => !line.trim().startsWith('--'))
        .map((line) => line.replace(/\s--\s.*$/, '')) // trailing comments may contain ';'
        .join('\n');
      for (const stmt of sql.split(';').map((s) => s.trim()).filter(Boolean)) {
        await pool.query(stmt);
      }
    },
    async seed({ branches, slots, settings }) {
      for (const b of branches) {
        const [exists] = await pool.query('SELECT code FROM tb_branches WHERE code = ?', [b.code]);
        if (exists.length) continue;
        await inTx(async (c) => {
          await c.query(
            'INSERT INTO tb_branches (code, name, full_name, phone, image, pos_zones, table_groups, settings, info) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
            [b.code, b.name, b.fullName, b.phone, b.image, JSON.stringify(b.posZones), JSON.stringify(b.tableGroups), JSON.stringify(settings), JSON.stringify(b.info || {})]
          );
          const own = Array.isArray(slots) ? slots : slots[b.code] || [];
          for (const s of own) {
            await c.query('INSERT INTO tb_slots (branch_code, time, capacity, active, days) VALUES (?, ?, ?, 1, ?)',
              [b.code, s.time, s.capacity, Array.isArray(s.days) && s.days.length ? s.days.join(',') : null]);
          }
        });
      }
    },
    async getBranches() {
      const [rows] = await pool.query('SELECT * FROM tb_branches ORDER BY code');
      return rows.map(branchRow);
    },
    async getBranch(code) {
      const [rows] = await pool.query('SELECT * FROM tb_branches WHERE code = ?', [code]);
      return branchRow(rows[0]) || null;
    },
    async updateBranchSettings(code, patch) {
      return inTx(async (c) => {
        const [rows] = await c.query('SELECT settings FROM tb_branches WHERE code = ? FOR UPDATE', [code]);
        if (!rows.length) throw Object.assign(new Error('unknown branch'), { status: 404, code: 'no_branch' });
        const next = { ...json(rows[0].settings, {}), ...patch };
        await c.query('UPDATE tb_branches SET settings = ? WHERE code = ?', [JSON.stringify(next), code]);
        const [after] = await c.query('SELECT * FROM tb_branches WHERE code = ?', [code]);
        return branchRow(after[0]);
      });
    },
    async updateBranchInfo(code, { fullName, phone, info }) {
      const sets = [];
      const values = [];
      if (fullName !== undefined) { sets.push('full_name = ?'); values.push(fullName); }
      if (phone !== undefined) { sets.push('phone = ?'); values.push(phone); }
      if (info !== undefined) { sets.push('info = ?'); values.push(JSON.stringify(info)); }
      if (sets.length) await pool.query(`UPDATE tb_branches SET ${sets.join(', ')} WHERE code = ?`, [...values, code]);
      return this.getBranch(code);
    },
    async addMedia(code, mime, data) {
      const [res] = await pool.query('INSERT INTO tb_media (branch_code, mime, bytes, data, created_at) VALUES (?, ?, ?, ?, ?)', [code, mime, data.length, data, new Date().toISOString()]);
      return { id: Number(res.insertId) };
    },
    async getMedia(id) {
      const [rows] = await pool.query('SELECT branch_code, mime, data FROM tb_media WHERE id = ?', [id]);
      return rows[0] ? { mime: rows[0].mime, data: rows[0].data, branch: rows[0].branch_code } : null;
    },
    async deleteMedia(id) { await pool.query('DELETE FROM tb_media WHERE id = ?', [id]); },
    async setStaffPinHash(code, hash) {
      await pool.query('UPDATE tb_branches SET staff_pin_hash = ? WHERE code = ?', [hash, code]);
    },
    async getAppSetting(key) {
      const [rows] = await pool.query('SELECT v FROM tb_app_settings WHERE k = ?', [key]);
      return rows[0]?.v ?? null;
    },
    async setAppSetting(key, value) {
      await pool.query('INSERT INTO tb_app_settings (k, v) VALUES (?, ?) ON DUPLICATE KEY UPDATE v = VALUES(v)', [key, value]);
    },
    async getSlots(code) {
      const [rows] = await pool.query('SELECT time, capacity, active, days FROM tb_slots WHERE branch_code = ? ORDER BY time', [code]);
      return rows.map((r) => ({
        time: r.time, capacity: Number(r.capacity), active: Boolean(r.active),
        days: r.days ? String(r.days).split(',').map(Number) : null
      }));
    },
    async replaceSlots(code, slots) {
      await inTx(async (c) => {
        await c.query('SELECT code FROM tb_branches WHERE code = ? FOR UPDATE', [code]);
        await c.query('DELETE FROM tb_slots WHERE branch_code = ?', [code]);
        for (const s of slots) {
          await c.query('INSERT INTO tb_slots (branch_code, time, capacity, active, days) VALUES (?, ?, ?, ?, ?)',
            [code, s.time, s.capacity, s.active === false ? 0 : 1, Array.isArray(s.days) && s.days.length ? s.days.join(',') : null]);
        }
      });
      return this.getSlots(code);
    },
    async getDayRounds(code, fromDate) {
      const [rows] = await pool.query('SELECT date, time, capacity FROM tb_day_rounds WHERE branch_code = ? AND date >= ? ORDER BY date, time', [code, fromDate]);
      return rows.map((r) => ({ date: String(r.date).slice(0, 10), time: r.time, capacity: Number(r.capacity) }));
    },
    async replaceDayRounds(code, date, rounds) {
      await inTx(async (c) => {
        await c.query('SELECT code FROM tb_branches WHERE code = ? FOR UPDATE', [code]);
        await c.query('DELETE FROM tb_day_rounds WHERE branch_code = ? AND date = ?', [code, date]);
        for (const r of rounds) await c.query('INSERT INTO tb_day_rounds (branch_code, date, time, capacity) VALUES (?, ?, ?, ?)', [code, date, r.time, r.capacity]);
      });
    },
    async updateTableGroups(code, groups) {
      await pool.query('UPDATE tb_branches SET table_groups = ? WHERE code = ?', [JSON.stringify(groups), code]);
      return this.getBranch(code);
    },
    async getClosures(code) {
      const [rows] = await pool.query('SELECT date, note FROM tb_closures WHERE branch_code = ? ORDER BY date', [code]);
      return rows.map((r) => ({ date: String(r.date).slice(0, 10), note: r.note }));
    },
    async addClosure(code, date, note = '') {
      await pool.query('INSERT IGNORE INTO tb_closures (branch_code, date, note) VALUES (?, ?, ?)', [code, date, note]);
      return this.getClosures(code);
    },
    async removeClosure(code, date) {
      await pool.query('DELETE FROM tb_closures WHERE branch_code = ? AND date = ?', [code, date]);
      return this.getClosures(code);
    },
    async listBookings(code, date) { return listBookingsWith(pool, code, date); },
    async getBooking(id) {
      const [rows] = await pool.query('SELECT * FROM tb_bookings WHERE id = ?', [id]);
      return bookingRow(rows[0]) || null;
    },
    async findByCode(code) {
      const [rows] = await pool.query('SELECT * FROM tb_bookings WHERE code = ?', [code]);
      return bookingRow(rows[0]) || null;
    },
    async createBooking(record, check) {
      return inTx(async (c) => {
        await c.query('SELECT code FROM tb_branches WHERE code = ? FOR UPDATE', [record.branch]);
        check(await listBookingsWith(c, record.branch, record.date));
        const now = new Date().toISOString();
        const [res] = await c.query(
          `INSERT INTO tb_bookings (code, branch_code, date, time, party, name, phone, source, status, table_no, cancel_token, created_by, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [record.code, record.branch, record.date, record.time, record.party, record.name, record.phone, record.source,
            record.status || 'booked', record.tableNo || '', record.cancelToken || '', record.createdBy || '', now, now]
        );
        const [rows] = await c.query('SELECT * FROM tb_bookings WHERE id = ?', [res.insertId]);
        return bookingRow(rows[0]);
      });
    },
    async updateBooking(id, patch, check = null) {
      return inTx(async (c) => {
        const [rows] = await c.query('SELECT * FROM tb_bookings WHERE id = ?', [id]);
        const row = bookingRow(rows[0]);
        if (!row) return null;
        await c.query('SELECT code FROM tb_branches WHERE code = ? FOR UPDATE', [row.branch]);
        if (check) check(row, await listBookingsWith(c, row.branch, row.date));
        const sets = [];
        const values = [];
        for (const [key, column] of Object.entries(BOOKING_COLUMNS)) {
          if (key in patch) { sets.push(`${column} = ?`); values.push(patch[key] ?? ''); }
        }
        if (!sets.length) return row;
        sets.push('updated_at = ?');
        values.push(new Date().toISOString(), id);
        await c.query(`UPDATE tb_bookings SET ${sets.join(', ')} WHERE id = ?`, values);
        const [after] = await c.query('SELECT * FROM tb_bookings WHERE id = ?', [id]);
        return bookingRow(after[0]);
      });
    },
    async close() { await pool.end(); }
  };
};
