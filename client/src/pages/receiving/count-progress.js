// Blind count in progress: merge the server's rows without losing typed counts, and keep the
// typed counts on the device until the count is saved. Only what staff typed or picked is
// stored (row ids, counts, products they added) — never anything read from the bill.
const KEY = 'solao.receiving.count.v1';
const MAX_AGE_MS = 3 * 24 * 60 * 60 * 1000;
const MAX_DOCUMENTS = 8;

// localStorage in try/catch ครอบคลุม browser ที่ไม่ยอมให้เข้าถึง storage
export const countStorage = {
  getItem: key => window.localStorage.getItem(key),
  setItem: (key, value) => window.localStorage.setItem(key, value),
  removeItem: key => window.localStorage.removeItem(key),
};

export const isCounting = doc => doc?.status === 'draft' && !doc.counted_complete_at;
const isLocal = line => !(line.id > 0);
const sameProduct = (a, b) => !!a.product_id && Number(a.product_id) === Number(b.product_id);

export const localCountLine = (product, id, lineNo) => ({ product_id: product.product_id, product_name: product.product_name,
  unit_id: product.unit_id, unit_text: product.unit_text || '', unit_multiplier: 1, match: { source: 'manual', confidence: 1 },
  remember_alias: false, id, bill_text: '', line_no: lineNo });

// True when the server's rows are not the rows on screen (a bill read added rows, or it now
// lists a product that was added by hand).
export function countLinesDiffer(current, fresh) {
  const mine = current.lines.filter(line => !isLocal(line));
  return mine.length !== fresh.lines.length || mine.some(line => !fresh.lines.some(row => row.id === line.id))
    || current.lines.some(line => isLocal(line) && fresh.lines.some(row => sameProduct(row, line)));
}

// Server rows replace the receipt rows, typed counts stay by row id, and a locally added product
// that the server also lists moves its typed count to the server row. Counts of rows that no
// longer exist are dropped.
export function mergeCountDocument(current, fresh, counts = {}) {
  const moved = [];
  const local = current.lines.filter(isLocal).filter(line => {
    const twin = fresh.lines.find(row => sameProduct(row, line));
    if (twin) moved.push([line.id, twin.id]);
    return !twin;
  });
  const lines = [...fresh.lines, ...local];
  const next = Object.fromEntries(lines.map(line => [line.id, counts[line.id] ?? '']));
  for (const [from, to] of moved) if (!next[to] && counts[from]) next[to] = counts[from];
  return { doc: { ...fresh, lines }, counts: next };
}

export const countKey = (user, doc) => `${KEY}:${user?.id ?? ''}:${doc.branch_id ?? ''}:${doc.department_id ?? ''}`;
const readAll = (key, storage) => {
  try { const value = JSON.parse(storage.getItem(key)); return value && typeof value === 'object' && !Array.isArray(value) ? value : {}; }
  catch { return {}; }
};
const writeAll = (key, all, storage) => {
  try { if (Object.keys(all).length) storage.setItem(key, JSON.stringify(all)); else storage.removeItem(key); }
  catch { /* the count stays usable in this page */ }
};

// Called on every change. Nothing typed, or a document that is no longer being counted, removes the entry.
export function saveCountProgress(user, doc, counts = {}, storage = countStorage, now = Date.now()) {
  const key = countKey(user, doc);
  const all = readAll(key, storage);
  const before = JSON.stringify(all);
  const typed = Object.fromEntries(doc.lines.filter(line => !isLocal(line) && counts[line.id]).map(line => [line.id, String(counts[line.id])]));
  const added = doc.lines.filter(isLocal).map(line => ({ product_id: line.product_id, product_name: line.product_name,
    unit_id: line.unit_id, unit_text: line.unit_text || '', count: String(counts[line.id] ?? '') }));
  if (isCounting(doc) && (Object.keys(typed).length || added.length)) {
    const entry = { uuid: doc.client_uuid, counts: typed, added };
    const old = all[doc.id];
    all[doc.id] = old && JSON.stringify({ ...old, at: 0 }) === JSON.stringify({ ...entry, at: 0 }) ? old : { ...entry, at: now };
  } else delete all[doc.id];
  for (const id of Object.keys(all)) if (!(now - Number(all[id]?.at) < MAX_AGE_MS)) delete all[id];
  for (const id of Object.keys(all).sort((a, b) => all[b].at - all[a].at).slice(MAX_DOCUMENTS)) delete all[id];
  if (JSON.stringify(all) !== before) writeAll(key, all, storage);
}

export const clearCountProgress = (user, doc, storage = countStorage) => saveCountProgress(user, { ...doc, lines: [] }, {}, storage);

// Opening a receipt: put the stored counts back when it is the same uncounted draft. Counts go
// only onto rows that still exist; anything else (counted, confirmed, another receipt) is dropped.
export function restoreCountProgress(user, doc, storage = countStorage) {
  const counts = Object.fromEntries(doc.lines.map(line => [line.id, '']));
  const none = { doc, counts, restored: false, nextLocalId: -1 };
  const key = countKey(user, doc);
  const all = readAll(key, storage);
  const entry = all[doc.id];
  if (!entry) return none;
  if (!isCounting(doc) || !entry.uuid || entry.uuid !== doc.client_uuid) { delete all[doc.id]; writeAll(key, all, storage); return none; }
  let restored = false;
  for (const line of doc.lines) {
    const value = entry.counts?.[line.id];
    if (typeof value === 'string' && value !== '') { counts[line.id] = value; restored = true; }
  }
  const lines = [...doc.lines];
  let nextLocalId = -1;
  if (doc.scope !== 'branch') for (const item of Array.isArray(entry.added) ? entry.added : []) {
    if (!item?.product_id) continue;
    const twin = lines.find(line => sameProduct(line, item));
    const id = twin ? twin.id : nextLocalId--;
    if (!twin) lines.push(localCountLine(item, id, lines.length + 1));
    if (!counts[id]) counts[id] = typeof item.count === 'string' ? item.count : '';
    restored = true;
  }
  return { doc: lines.length === doc.lines.length ? doc : { ...doc, lines }, counts, restored, nextLocalId };
}
