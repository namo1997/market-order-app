import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config, posConfigured } from './config.js';
import { createApp, defaultClientDist } from './app.js';
import { createTokens, hashPin, isValidPinFormat } from './auth.js';
import { DEFAULT_BRANCHES, DEFAULT_BRANCH_SETTINGS, DEFAULT_BRANCH_SLOTS } from './domain/layout.js';
import { createMemoryStore } from './store/memoryStore.js';
import { createMysqlStore } from './store/mysqlStore.js';
import { createClickhousePos, createDemoPos, createDisabledPos } from './pos/clickhousePos.js';
import { seedDemoBookings } from './demo.js';

const here = path.dirname(fileURLToPath(import.meta.url));

const main = async () => {
  const store = config.store === 'mysql' ? createMysqlStore(config.db) : createMemoryStore();
  if (store.kind === 'mysql') await store.migrate(path.join(here, 'schema.sql'));
  await store.seed({ branches: DEFAULT_BRANCHES, slots: DEFAULT_BRANCH_SLOTS, settings: DEFAULT_BRANCH_SETTINGS });

  // First-run PINs from env; later changes are made in the settings page and stored hashed.
  if (!(await store.getAppSetting('admin_pin_hash')) && isValidPinFormat(config.adminPin)) {
    await store.setAppSetting('admin_pin_hash', hashPin(config.adminPin));
  }
  for (const [code, pin] of Object.entries(config.staffPins)) {
    const branch = await store.getBranch(code);
    if (branch && !branch.staffPinHash && isValidPinFormat(pin)) await store.setStaffPinHash(code, hashPin(pin));
  }

  // Preview-only fake clock (memory store only) so the queue can be shown mid-service.
  let clock = () => new Date();
  const fakeNow = process.env.BOOKING_FAKE_NOW;
  if (fakeNow && store.kind === 'memory') {
    const offset = Date.parse(fakeNow) - Date.now();
    clock = () => new Date(Date.now() + offset);
  }
  const demo = process.env.BOOKING_DEMO === '1' && store.kind === 'memory';
  if (demo) await seedDemoBookings(store, clock());
  const pos = demo ? createDemoPos(clock) : posConfigured() ? createClickhousePos(config.clickhouse) : createDisabledPos();
  const tokens = createTokens(config.tokenSecret, config.tokenHours);
  const clientDist = config.serveClient && fs.existsSync(defaultClientDist) ? defaultClientDist : null;
  const app = createApp({ store, pos, tokens, clientDist, clock, openAccess: config.openAccess });

  const server = app.listen(config.port, config.host, () => {
    console.log(`[table-booking] :${config.port} store=${store.kind} pos=${pos.kind} client=${clientDist ? 'on' : 'off'} pin=${config.openAccess ? 'off' : 'on'}`);
  });
  const stop = () => server.close(() => store.close().finally(() => process.exit(0)));
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
};

main().catch((err) => {
  console.error('[table-booking] failed to start:', err.message);
  process.exit(1);
});
