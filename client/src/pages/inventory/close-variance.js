// จัดกลุ่มรายงานส่วนต่างนับปิดร้านตามสาขา·แผนก (2026-12-09) ไม่มี React เพื่อเทสต์ได้
export const groupVarianceByDepartment = (items = []) => {
  const groups = new Map();
  for (const item of items) {
    const key = `${item.branch_name || ''} · ${item.department_name || ''}`;
    const group = groups.get(key) || { key, items: [], diffCount: 0, lossValue: 0, gainValue: 0 };
    const variance = Number(item.variance || 0);
    const value = variance * Number(item.default_price || 0);
    group.items.push({ ...item, variance, value });
    if (Math.abs(variance) > 0.0001) group.diffCount += 1;
    if (value < 0) group.lossValue += value; else group.gainValue += value;
    groups.set(key, group);
  }
  return [...groups.values()];
};
