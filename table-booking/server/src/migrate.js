import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { createMysqlStore } from './store/mysqlStore.js';
import { DEFAULT_BRANCHES, DEFAULT_BRANCH_SETTINGS, DEFAULT_BRANCH_SLOTS } from './domain/layout.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const store = createMysqlStore(config.db);
try {
  await store.migrate(path.join(here, 'schema.sql'));
  await store.seed({ branches: DEFAULT_BRANCHES, slots: DEFAULT_BRANCH_SLOTS, settings: DEFAULT_BRANCH_SETTINGS });
  console.log('[table-booking] schema ready');
} finally {
  await store.close();
}
