import apiClient from './client';

// จัดของตามใบสั่ง (ครัวกลาง → สาขา)
const withDate = (date) => `date=${encodeURIComponent(date)}`;
const branchUrl = (branchId, path, date) => `/production/packing/branches/${branchId}/${path}?${withDate(date)}`;

export const productionPackingAPI = {
  getOverview: async (date) => (await apiClient.get(`/production/packing?${withDate(date)}`)).data,
  getSummary: async (date) => (await apiClient.get(`/production/packing/summary?${withDate(date)}`)).data,
  getBranch: async (date, branchId) => (await apiClient.get(`/production/packing/branches/${branchId}?${withDate(date)}`)).data,
  // options: { allow_over, allow_old } เมื่อผู้ใช้ยืนยันแล้ว
  scan: async (date, branchId, code, options = {}) => (
    await apiClient.post(branchUrl(branchId, 'scan', date), { code, ...options })
  ).data,
  // ย้ายดวงที่จัดไว้สาขาอื่นมาสาขานี้ (ผลเหมือนสแกน + moved_from)
  moveSticker: async (date, branchId, code, options = {}) => (
    await apiClient.post(branchUrl(branchId, 'move-sticker', date), { code, ...options })
  ).data,
  // change: { quantity } = ตั้งยอดรวมบรรทัด (ทศนิยมได้) หรือ { delta } / ตัวเลข = เพิ่ม/ลด
  adjust: async (date, branchId, productId, change, options = {}) => {
    const body = typeof change === 'number' ? { delta: change } : change;
    return (await apiClient.post(branchUrl(branchId, 'adjust', date), { product_id: productId, ...body, ...options })).data;
  },
  removeEntry: async (date, branchId, entryId) => (
    await apiClient.delete(`/production/packing/branches/${branchId}/entries/${entryId}?${withDate(date)}`)
  ).data,
  setPacked: async (date, branchId, packed) => (
    await apiClient.put(branchUrl(branchId, 'packed', date), { packed })
  ).data
};
