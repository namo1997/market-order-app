// PRD-10: พรีวิววัตถุดิบในหน้าแก้ไขต้องปัดเหมือน server
import test from 'node:test';
import assert from 'node:assert/strict';
import { scaleIngredientQuantity } from '../src/pages/production/transformEditScale.js';

test('ลดจำนวนผลิตครึ่งหนึ่ง วัตถุดิบลดครึ่งหนึ่ง', () => {
  assert.equal(scaleIngredientQuantity(4, 10, 5), 2);
  assert.equal(scaleIngredientQuantity(-1.5, 10, 5), 0.75);
});

test('เพิ่มจำนวนผลิต ปัด 2 ตำแหน่งเหมือน server', () => {
  assert.equal(scaleIngredientQuantity(4, 10, 13), 5.2);
  assert.equal(scaleIngredientQuantity(1.5, 10, 13), 1.95);
  assert.equal(scaleIngredientQuantity(1, 3, 1), 0.33);
});

test('ไม่ต่ำกว่า 0.01 และจำนวนไม่ถูกต้องคืนค่าเดิม', () => {
  assert.equal(scaleIngredientQuantity(0.01, 100, 1), 0.01);
  assert.equal(scaleIngredientQuantity(4, 0, 5), 4);
  assert.equal(scaleIngredientQuantity(4, 10, ''), 4);
});
