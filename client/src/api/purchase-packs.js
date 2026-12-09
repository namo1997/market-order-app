import apiClient from './client';

// ขนาดบรรจุตอนซื้อ (ลัง/แพ็ค) ของสินค้าที่เก็บในสโตร์ — ผู้ดูแลตั้งเอง (2026-12-09)
export const purchasePacksAPI = {
  list: async (groupId) => (await apiClient.get('/purchase-packs', { params: groupId ? { group_id: groupId } : {} })).data,
  save: async (productId, packSize, packUnitLabel) => (
    await apiClient.put(`/purchase-packs/${productId}`, { pack_size: packSize, pack_unit_label: packUnitLabel })
  ).data
};
