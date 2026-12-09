// ใบรับเบิกภายใน (9 ธ.ค. 2569): ไม่รอบิล/ราคา ไม่ขอบิล ไม่ส่งเป็นเจ้าหนี้
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { internalTransferDocSql, isInternalTransferDocument } from '../src/models/stock-source.model.js';
import { receiptValue } from '../src/models/receiving-admin-values.js';

function db() {
  const sql = new DatabaseSync(':memory:');
  sql.exec(`CREATE TABLE product_groups(id INTEGER, is_internal INTEGER);
    CREATE TABLE product_group_withdraw_sources(product_group_id INTEGER, source_department_id INTEGER);
    CREATE TABLE receiving_documents(id INTEGER, product_group_id INTEGER, department_id INTEGER);
    INSERT INTO product_groups VALUES(13,1),(3,0),(8,1);
    INSERT INTO product_group_withdraw_sources VALUES(13,29),(8,20);
    INSERT INTO receiving_documents VALUES
      (1,13,28),  -- บาร์รับเบิกเครื่องดื่มจากสโตร์ 29 → ภายใน
      (2,13,29),  -- สโตร์ 29 รับกลุ่มของตัวเองจากซัพ → ซื้อเข้า
      (3,NULL,29),-- ใบซัพจากทะเบียน (ไม่มีกลุ่ม)
      (4,3,10),   -- กลุ่มซัพทั่วไป (ไม่ภายใน)
      (5,8,7);    -- ครัวรับของผลิตจากครัวกลาง 20 → ภายใน`);
  return { sql, query: async (q, args = []) => [sql.prepare(q).all(...args)] };
}

test('internal transfer: internal group received by a department other than its source store/kitchen', async () => {
  const d = db();
  const expected = { 1: true, 2: false, 3: false, 4: false, 5: true, 99: false };
  for (const [id, value] of Object.entries(expected)) assert.equal(await isInternalTransferDocument(d, Number(id)), value, `doc ${id}`);
  assert.equal(await isInternalTransferDocument({ query: async () => { throw new Error('no table'); } }, 1), false, 'failure keeps the normal receipt');
  assert.match(internalTransferDocSql('d'), /d\.product_group_id/);
  d.sql.close();
});

test('internal transfer: no value to check in the accounting ledger (never "รอราคา")', () => {
  const lines = [{ id: 1, quantity_received: '24.00', review_decision: 'missing_bill', unit_price: null, amount: null }];
  assert.equal(receiptValue({ internal_transfer: 1, kind: 'manual_receipt', lines }), null);
  assert.equal(receiptValue({ internal_transfer: true, kind: 'manual_receipt', lines }), null);
  assert.notEqual(receiptValue({ internal_transfer: 0, kind: 'manual_receipt', lines }), null, 'normal receipt still valued');
});

test('internal transfer: follow-up skips the bill request, AP export and ledger exclude it', async () => {
  const followup = await readFile(new URL('../src/services/receiving-issues-followup.js', import.meta.url), 'utf8');
  assert.match(followup, /const internal = await isInternalTransferDocument\(db, documentId\);/);
  assert.match(followup, /groupBillRequests\(internal \? found\.filter\(issue => !isBillRequest\(issue\)\) : found\)/);
  const ap = await readFile(new URL('../src/models/receiving-ap-export.model.js', import.meta.url), 'utf8');
  assert.match(ap, /`NOT \$\{internalTransferDocSql\('d'\)\}`/);
  const values = await readFile(new URL('../src/models/receiving-admin-values.js', import.meta.url), 'utf8');
  assert.match(values, /if \(Number\(doc\.internal_transfer\) === 1\) continue;/);
  const { isBillRequest } = await import('../src/services/receiving-issues-followup.js').catch(() => ({}));
  if (isBillRequest) {
    assert.equal(isBillRequest({ type: 'wrong_item', review_decision: 'missing_bill' }), true);
    assert.equal(isBillRequest({ type: 'wrong_item', note: 'ไม่มีในบิล · ให้บัญชีขอบิลจากร้าน' }), true);
    assert.equal(isBillRequest({ type: 'shortage' }), false);
  }
});
