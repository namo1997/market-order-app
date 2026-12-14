// PRD-10: แก้จำนวนที่ผลิต → วัตถุดิบที่ตัดปรับตามสัดส่วนเดียวกัน
// ต้องปัดเหมือน server (inventory.model.js updateProductionTransform): 2 ตำแหน่ง ไม่ต่ำกว่า 0.01
export const scaleIngredientQuantity = (quantity, oldOutput, newOutput) => {
  const before = Math.abs(Number(quantity) || 0);
  const from = Number(oldOutput);
  const to = Number(newOutput);
  if (!(from > 0) || !(to > 0)) return before;
  return Math.max(Math.round(before * (to / from) * 100) / 100, 0.01);
};
