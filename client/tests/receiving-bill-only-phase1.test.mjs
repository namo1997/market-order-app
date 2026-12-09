// ระบบรับบิลเฟสแรก (เจ้าของสั่ง 9 ธ.ค. 2569 "ยังไม่ผูกกับระบบสั่งของ"): หน้าแรกไม่มีคิวจากใบสั่ง ปุ่มหลักสแกนบิล ไม่เทียบ/ไม่ถามเหตุผลนอกใบสั่ง
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { harness } from './receiving-harness.mjs';
import { lineDiffersFromOrder, purchaseWithoutOrder, signSummaryText } from '../src/pages/receiving/review-a.js';
import { receivingOrderLinked } from '../src/pages/receiving/receiving-phase.js';

delete globalThis.__RECEIVING_ORDER_LINKED__;
const extra = { id: 2, product_name: 'น้ำแข็ง', unit_text: 'ถุง', quantity_received: '2', counted_quantity: '2', quantity_ordered: null, review_decision: 'missing_bill' };

test('phase 1 default: not linked to orders', () => {
  assert.equal(receivingOrderLinked(), false);
});

test('phase 1: a line without an order is never "ไม่ได้อยู่ในใบสั่ง"; the sign summary never mentions orders', () => {
  assert.equal(purchaseWithoutOrder(extra), true);
  assert.equal(lineDiffersFromOrder(extra), false);
  assert.equal(lineDiffersFromOrder({ ...extra, review_decision: 'not_received' }), true, 'a real decision still counts');
  assert.equal(signSummaryText({ kind: 'manual_receipt', lines: [extra] }), 'รับ 1 จาก 1 รายการ · ต้องขอบิล 1 ใบ');
});

test('phase 1: no "นอกใบสั่ง" reason is asked', async () => {
  const note = await readFile(new URL('../src/pages/receiving/LineNote.jsx', import.meta.url), 'utf8');
  assert.match(note, /const asksReason = receivingOrderLinked\(\) && !line\.order_item_id && !line\.stock_purchase;/);
});

test('phase 1 home: no order queue, no tabs or branch scope; the one main action is "สแกนบิล" and opens shop + scan', async () => {
  let queueCalls = 0;
  const h = await harness('Receiving', { chrome: 'standalone' }, { expected: async () => { queueCalls += 1; return []; } },
    { user: { id: 1, role: 'user', branch_id: 1, department_id: 1, name: 'ผู้รับ', branch: 'สาขา', department: 'ครัว', can_receive_branch: true } }, {}, { orderLinked: false });
  assert.equal(queueCalls, 0, 'the order queue is never requested');
  const heading = h.all().find(node => node.type === 'h1');
  assert.equal(h.text(heading), 'รับสินค้า');
  const screen = h.text(h.visible());
  for (const hidden of ['รอรับ', 'ทั้งสาขา', 'แผนกของฉัน']) assert.equal(screen.includes(hidden), false, `${hidden} hidden`);
  await h.click('สแกนบิล');
  const sheet = h.text(h.visible());
  assert.match(sheet, /ผู้ส่งของ/);
  assert.match(sheet, /มีบิล/);
  assert.match(sheet, /ไม่มีบิล/);
  h.unmount();
});

test('phase 1 options: no "รับสินค้าเพิ่ม (ไม่อ้างอิงใบสั่ง)" or lead-time settings (the main action already is that)', async () => {
  const src = await readFile(new URL('../src/pages/receiving/Receiving.jsx', import.meta.url), 'utf8');
  assert.match(src, /\{!billOnly && <button type="button" className="rc-text-action" disabled=\{!online \|\| \(branchScope && !additionalGroup\)/);
  assert.match(src, /\{!billOnly && isAdmin && <SupplierLeadSettings/);
});

test('phase 1: the receipt and issues pages go "กลับ" (there is no queue to go back to)', async () => {
  const editor = await readFile(new URL('../src/pages/receiving/DocumentEditor.jsx', import.meta.url), 'utf8');
  assert.match(editor, /onClick=\{back\}>\{receivingOrderLinked\(\) \? 'กลับคิว' : 'กลับ'\}<\/button>/);
  const issues = await readFile(new URL('../src/receiving-app/ReceivingIssues.jsx', import.meta.url), 'utf8');
  assert.match(issues, /\{receivingOrderLinked\(\)\?'กลับคิว':'กลับ'\}/);
});
