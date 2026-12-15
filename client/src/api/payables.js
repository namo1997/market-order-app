import apiClient from './client';

// วางบิลเจ้าหนี้ (11 ธ.ค. 69): ใช้ token จาก PIN บัญชี (เก็บแค่ในแท็บ) แยกจาก session ระบบสั่งของ
// skipAuthRedirect: 401 ของหน้านี้ = ใส่ PIN ใหม่ ไม่ใช่เด้งไปหน้า login ระบบสั่งของ
const TOKEN_KEY = 'payables_token';
export const payablesSession = {
  get: () => sessionStorage.getItem(TOKEN_KEY) || '',
  set: token => sessionStorage.setItem(TOKEN_KEY, token),
  clear: () => sessionStorage.removeItem(TOKEN_KEY),
};
const config = (extra = {}) => {
  const token = payablesSession.get();
  return { ...extra, skipAuthRedirect: true, headers: { ...(extra.headers || {}), ...(token ? { 'X-Payables-Token': token } : {}) } };
};
const data = async request => (await request).data.data;
const base = '/payables';
const bill = id => `${base}/bills/${encodeURIComponent(id)}`;

export const payablesAPI = {
  pin: async pin => {
    const result = await data(apiClient.post(`${base}/pin`, { pin }, { skipAuthRedirect: true }));
    payablesSession.set(result.token);
    return result;
  },
  suppliers: q => data(apiClient.get(`${base}/suppliers`, config({ params: { q } }))),
  // period 'YYYY-MM' หรือ { from, to } (หน้ารวมแบ่งรอบ)
  summary: range => data(apiClient.get(`${base}/summary`, config({ params: typeof range === 'string' ? { period: range } : range }))),
  bills: params => data(apiClient.get(`${base}/bills`, config({ params }))),
  create: (supplierKey, docDate) => data(apiClient.post(`${base}/bills`, { supplier_key: supplierKey, doc_date: docDate }, config())),
  get: id => data(apiClient.get(bill(id), config())),
  uploadPage: (id, pageNo, imageDataUrl) => data(apiClient.post(`${bill(id)}/pages`, { page_no: pageNo, image_data_url: imageDataUrl }, config())),
  // options: { keep_date, auto_save } สำหรับถ่ายหลายบิล (ใช้วันที่ที่คนระบุ, บันทึกเองเมื่ออ่านยอดได้)
  read: (id, options = {}) => data(apiClient.post(`${bill(id)}/read`, options, config({ timeout: 150000 }))),
  update: (id, body) => data(apiClient.put(bill(id), body, config())),
  remove: id => data(apiClient.delete(bill(id), config())),
  // บิลที่ลบ (ลบล่าสุดก่อน) / กู้คืน / ประวัติบิล (15 ธ.ค. 69)
  deleted: () => data(apiClient.get(`${base}/bills`, config({ params: { deleted: 1 } }))),
  restore: id => data(apiClient.post(`${bill(id)}/restore`, {}, config())),
  history: id => data(apiClient.get(`${bill(id)}/history`, config())),
  // ทำเครื่องหมายจ่ายแล้ว { paid_at, method, note? } / ยกเลิกจ่าย (15 ธ.ค. 69) — บันทึกในบัญชีเท่านั้น ไม่ได้โอนเงิน
  pay: (id, body) => data(apiClient.post(`${bill(id)}/pay`, body, config())),
  unpay: id => data(apiClient.delete(`${bill(id)}/pay`, config())),
  // ใครเข้าอยู่ ({ name, agent }) — agent = session ทดสอบของ Claude (15 ธ.ค. 69) ไม่มีทางเข้าจากหน้าเว็บ
  whoami: () => data(apiClient.get(`${base}/whoami`, config())),
  page: async (id, pageNo) => (await apiClient.get(`${bill(id)}/pages/${encodeURIComponent(pageNo)}`, config({ responseType: 'blob' }))).data,
};
