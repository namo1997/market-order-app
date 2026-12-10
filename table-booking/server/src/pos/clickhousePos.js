// Read-only POS adapter. Open tables live in dedeorderonline.tableinfo (written by the
// cashier app within ~1-3 s of opening a table, row deleted after payment; checked
// 10 Dec 2026). Do NOT use dedetemp.ordertemplog for this: it only receives rows after
// a bill is paid. tableinfo has no branch column, so rows are split by zone per branch
// (see domain/layout.js) and filtered to the shop id.

const escapeValue = (value) => String(value ?? '').replace(/\\/g, '\\\\').replace(/'/g, "\\'");

export const createClickhousePos = (ch, { fetchImpl = fetch, timeoutMs = 8000 } = {}) => {
  const url = `${ch.secure ? 'https' : 'http'}://${ch.host}:${ch.port}/?database=dedeorderonline&readonly=1`;
  const auth = Buffer.from(`${ch.user}:${ch.password}`).toString('base64');

  return {
    kind: 'clickhouse',
    async openTables() {
      // tableopendatetime / create_datetime are DateTime instants; format as UTC ISO.
      const sql = `
        SELECT tablenumber AS table, tablename AS name, tablezone AS zone, tablestatus AS status,
               formatDateTime(toTimeZone(tableopendatetime, 'UTC'), '%Y-%m-%dT%H:%i:%SZ') AS openedAt
        FROM dedeorderonline.tableinfo
        WHERE shopid = '${escapeValue(ch.shopId)}'
          AND tablestatus IN (1, 2)
          AND tableopendatetime >= now() - INTERVAL 18 HOUR
        FORMAT JSON`;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await fetchImpl(url, {
          method: 'POST',
          headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'text/plain' },
          body: sql,
          signal: controller.signal
        });
        if (!res.ok) throw new Error(`ClickHouse ${res.status}`);
        const payload = await res.json();
        return (payload?.data || []).map((r) => ({ ...r, status: Number(r.status) }));
      } finally {
        clearTimeout(timer);
      }
    }
  };
};

// Used when ClickHouse is not configured (tests, local preview without credentials).
export const createStaticPos = (rows = []) => {
  let current = rows;
  return {
    kind: 'static',
    async openTables() { return current; },
    set(next) { current = next; }
  };
};

export const createDisabledPos = () => ({ kind: 'disabled', async openTables() { return null; } });
