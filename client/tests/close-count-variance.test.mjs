// ส่วนต่างนับปิดร้าน (ระบบสต็อกเครื่องดื่ม 9 ธ.ค. 2569)
import test from 'node:test';
import assert from 'node:assert/strict';
import { groupVarianceByDepartment } from '../src/pages/inventory/close-variance.js';

test('close variance groups by branch·department and values only differences', () => {
  const groups = groupVarianceByDepartment([
    { stock_check_id: 1, branch_name: 'คันคลอง', department_name: 'บาร์น้ำ', product_name: 'Singha', variance: '-3', default_price: '52.5' },
    { stock_check_id: 2, branch_name: 'คันคลอง', department_name: 'บาร์น้ำ', product_name: 'โค้ก', variance: '0', default_price: '8' },
    { stock_check_id: 3, branch_name: 'คันคลอง', department_name: 'บาร์น้ำ', product_name: 'โซดา', variance: '2', default_price: '6' },
    { stock_check_id: 4, branch_name: 'สันกำแพง', department_name: 'ร้านกาแฟ', product_name: 'LEO', variance: '0', default_price: null }
  ]);
  assert.deepEqual(groups.map((g) => [g.key, g.items.length, g.diffCount, g.lossValue, g.gainValue]), [
    ['คันคลอง · บาร์น้ำ', 3, 2, -157.5, 12],
    ['สันกำแพง · ร้านกาแฟ', 1, 0, 0, 0]
  ]);
  assert.equal(groups[0].items[0].value, -157.5);
  assert.deepEqual(groupVarianceByDepartment(), []);
});
