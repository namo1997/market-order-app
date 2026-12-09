// นับปิดร้าน: ลงยอดนับอัตโนมัติหลังตัดขาย POS (ระบบสต็อกเครื่องดื่ม 9 ธ.ค. 2569)
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';

async function loadCloseCount() {
  const context = vm.createContext({ console, Date });
  const mod = new vm.SourceTextModule(await readFile(new URL('../src/models/close-count.model.js', import.meta.url), 'utf8'), { context });
  const deps = {
    '../config/database.js': { default: { query: async () => { throw new Error('default pool must not be used in tests'); } } },
    './settings.model.js': { getSetting: async () => '' },
    './inventory.model.js': { applyStockAdjustment: async () => { throw new Error('default apply must not be used in tests'); } }
  };
  await mod.link((specifier) => {
    assert.ok(Object.hasOwn(deps, specifier), `Unexpected dependency: ${specifier}`);
    return new vm.SyntheticModule(Object.keys(deps[specifier]), function () {
      for (const [key, value] of Object.entries(deps[specifier])) this.setExport(key, value);
    }, { context });
  });
  await mod.evaluate();
  return mod.namespace;
}
const plain = (value) => JSON.parse(JSON.stringify(value));

test('close count: department list and dates', async () => {
  const m = await loadCloseCount();
  assert.deepEqual(plain(m.parseDepartmentIds(' 28, 27,28,x,0,-1, ')), [28, 27]);
  assert.deepEqual(plain(m.parseDepartmentIds('')), []);
  assert.deepEqual(plain(m.closeCountDates('2026-12-09')), ['2026-12-08', '2026-12-09']);
  assert.deepEqual(plain(m.closeCountDates('2026-03-01')), ['2026-02-28', '2026-03-01']);
  assert.deepEqual(plain(m.closeCountDates('bad')), []);
});

test('close count: nothing happens unless departments are switched on', async () => {
  const m = await loadCloseCount();
  let queries = 0;
  const summary = await m.applyCloseCountsAfterSalesSync({ targetDate: '2026-12-09', readSetting: async () => '',
    db: { query: async () => { queries++; return [[]]; } }, apply: async () => { throw new Error('must not apply'); } });
  assert.equal(queries, 0);
  assert.deepEqual(plain(summary.results), []);
});

test('close count: applies counted days of switched-on departments once (no reapply) and isolates failures', async () => {
  const m = await loadCloseCount();
  const applied = [];
  const db = { query: async (sql, params) => {
    assert.match(sql, /FROM stock_checks/);
    assert.deepEqual(plain(params), [[28, 27], ['2026-12-08', '2026-12-09']]);
    return [[{ department_id: 28, check_date: '2026-12-08', items: 3 }, { department_id: 27, check_date: '2026-12-09', items: 5 },
      { department_id: 28, check_date: '2026-12-09', items: 4 }]];
  } };
  const summary = await m.applyCloseCountsAfterSalesSync({ targetDate: '2026-12-09', userId: 1, db,
    readSetting: async (key) => { assert.equal(key, m.CLOSE_COUNT_DEPARTMENTS_KEY); return '28,27'; },
    apply: async (date, departmentId, userId, options) => {
      applied.push([date, departmentId, userId, options.allowReapply]);
      if (departmentId === 27) throw new Error('synthetic failure');
      return { total_adjustments: 2, skipped_already_applied_count: 1 };
    } });
  assert.deepEqual(applied, [['2026-12-08', 28, 1, false], ['2026-12-09', 27, 1, false], ['2026-12-09', 28, 1, false]]);
  assert.deepEqual(plain(summary.results), [
    { department_id: 28, date: '2026-12-08', applied: 2, skipped: 1 },
    { department_id: 27, date: '2026-12-09', error: 'synthetic failure' },
    { department_id: 28, date: '2026-12-09', applied: 2, skipped: 1 }
  ]);
});

test('sales sync calls close-count apply only after a successful sync and never fails the sync for it', async () => {
  const source = await readFile(new URL('../src/cron/syncJob.js', import.meta.url), 'utf8');
  const success = source.indexOf("await applyCloseCountsSafely({ targetDate, userId, source });");
  assert.ok(success > source.indexOf("state: 'success'"), 'after the success status write');
  assert.ok(success < source.indexOf('} catch (error) {\n        const { finalizeOnFail'), 'not in the failure path');
  assert.match(source, /const applyCloseCountsSafely = async[\s\S]*?try \{[\s\S]*?\} catch \(error\) \{[\s\S]*?console\.error/);
});
