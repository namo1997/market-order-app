import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';
import { createMysqlStore } from '../src/store/mysqlStore.js';

// Tests use the in-memory store by default. Set BOOKING_TEST_DB_HOST (plus _PORT, _USER,
// _PASSWORD) to run the same API tests against a real MySQL server: every test gets
// its own throw-away database, created here and dropped on close. Never point this at
// a server that holds business data.
const here = path.dirname(fileURLToPath(import.meta.url));

export const openTestStore = async (createMemoryStore) => {
  const host = process.env.BOOKING_TEST_DB_HOST;
  if (!host) return { store: createMemoryStore(), dispose: async () => {} };
  const base = {
    host,
    port: Number(process.env.BOOKING_TEST_DB_PORT || 3306),
    user: process.env.BOOKING_TEST_DB_USER || 'root',
    password: process.env.BOOKING_TEST_DB_PASSWORD ?? ''
  };
  const database = `tb_test_${crypto.randomBytes(6).toString('hex')}`;
  const admin = await mysql.createConnection(base);
  await admin.query(`CREATE DATABASE \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
  const store = createMysqlStore({ ...base, database, connectionLimit: 8 });
  await store.migrate(path.join(here, '../src/schema.sql'));
  return {
    store,
    dispose: async () => {
      await store.close();
      await admin.query(`DROP DATABASE \`${database}\``);
      await admin.end();
    }
  };
};
