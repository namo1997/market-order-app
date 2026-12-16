import apiClient from './client';
import { AGENT_REASON_KEY, agentReasonHeaders, reasonMissing } from '../pages/payables/payables-agent-logic.js';

// วางบิลเจ้าหนี้ (11 ธ.ค. 69): ใช้ token จาก PIN บัญชี (เก็บแค่ในแท็บ) แยกจาก session ระบบสั่งของ
// skipAuthRedirect: 401 ของหน้านี้ = ใส่ PIN ใหม่ ไม่ใช่เด้งไปหน้า login ระบบสั่งของ
const TOKEN_KEY = 'payables_token';
export const payablesSession = {
  get: () => sessionStorage.getItem(TOKEN_KEY) || '',
  set: token => sessionStorage.setItem(TOKEN_KEY, token),
  clear: () => sessionStorage.removeItem(TOKEN_KEY),
};
// session ทดสอบของ Claude (16 ธ.ค. 2569): หน้าคอมบอกว่า token ไหนเป็นของ Claude (จาก whoami) · เหตุผลที่แก้บิลจริงเก็บในแท็บ
// header เหตุผลส่งเฉพาะคำขอเขียน และเฉพาะเมื่อ token ตอนนี้คือ token ที่ยืนยันแล้วว่าเป็น Claude — session PIN ไม่มีวันส่ง
let agentFor = '';
let onReasonMissing = null;
const readReason = () => { try { return sessionStorage.getItem(AGENT_REASON_KEY) || ''; } catch { return ''; } };
export const payablesAgent = {
  set: token => { agentFor = typeof token === 'string' ? token : ''; },
  reason: readReason,
  setReason: text => { try { if (text) sessionStorage.setItem(AGENT_REASON_KEY, text); else sessionStorage.removeItem(AGENT_REASON_KEY); } catch { /* เก็บไม่ได้ก็ใช้ได้ในหน้านี้ */ } },
  // server ตอบ AGENT_REASON_REQUIRED: หน้าคอมพาไปที่ช่องเหตุผล (ข้อความผิดพลาดยังขึ้นตามปกติ)
  onReasonMissing: fn => { onReasonMissing = typeof fn === 'function' ? fn : null; },
};
const config = (extra = {}, write = false) => {
  const token = payablesSession.get();
  const agent = Boolean(token) && token === agentFor;
  return { ...extra, skipAuthRedirect: true, headers: { ...(extra.headers || {}), ...(token ? { 'X-Payables-Token': token } : {}),
    ...agentReasonHeaders({ agent, write, reason: agent && write ? readReason() : '' }) } };
};
const writeConfig = (extra = {}) => config(extra, true);
const data = async request => (await request).data.data;
const written = async request => {
  try { return await data(request); } catch (failure) { if (reasonMissing(failure) && onReasonMissing) onReasonMissing(); throw failure; }
};
const base = '/payables';
const bill = id => `${base}/bills/${encodeURIComponent(id)}`;

export const payablesAPI = {
  pin: async pin => {
    const result = await data(apiClient.post(`${base}/pin`, { pin }, { skipAuthRedirect: true }));
    payablesSession.set(result.token);
    agentFor = '';
    return result;
  },
  suppliers: q => data(apiClient.get(`${base}/suppliers`, config({ params: { q } }))),
  // period 'YYYY-MM' หรือ { from, to } (หน้ารวมแบ่งรอบ)
  summary: range => data(apiClient.get(`${base}/summary`, config({ params: typeof range === 'string' ? { period: range } : range }))),
  bills: params => data(apiClient.get(`${base}/bills`, config({ params }))),
  // drop = { drop_place, drop_section } ที่ลงของ (16 ธ.ค. 69) — ไม่ส่ง = ยังไม่ระบุ
  create: (supplierKey, docDate, drop = {}) => written(apiClient.post(`${base}/bills`, { supplier_key: supplierKey, doc_date: docDate, ...drop }, writeConfig())),
  // รอบจ่ายตามรอบวางบิลของร้าน (16 ธ.ค. 69): key 'YYYY-MM-1' | 'YYYY-MM-2' · params: drop_place / drop_section
  round: (key, params = {}) => data(apiClient.get(`${base}/round`, config({ params: { round: key, ...params } }))),
  cycles: () => data(apiClient.get(`${base}/suppliers/cycles`, config())),
  setCycle: (supplierKey, cycle) => data(apiClient.put(`${base}/suppliers/${encodeURIComponent(supplierKey)}/cycle`, { cycle }, config())),
  get: id => data(apiClient.get(bill(id), config())),
  uploadPage: (id, pageNo, imageDataUrl) => written(apiClient.post(`${bill(id)}/pages`, { page_no: pageNo, image_data_url: imageDataUrl }, writeConfig())),
  // options: { keep_date, auto_save } สำหรับถ่ายหลายบิล (ใช้วันที่ที่คนระบุ, บันทึกเองเมื่ออ่านยอดได้)
  read: (id, options = {}) => written(apiClient.post(`${bill(id)}/read`, options, writeConfig({ timeout: 150000 }))),
  update: (id, body) => written(apiClient.put(bill(id), body, writeConfig())),
  remove: id => written(apiClient.delete(bill(id), writeConfig())),
  // บิลที่ลบ (ลบล่าสุดก่อน) / กู้คืน / ประวัติบิล (15 ธ.ค. 69)
  deleted: () => data(apiClient.get(`${base}/bills`, config({ params: { deleted: 1 } }))),
  restore: id => written(apiClient.post(`${bill(id)}/restore`, {}, writeConfig())),
  history: id => data(apiClient.get(`${bill(id)}/history`, config())),
  // ทำเครื่องหมายจ่ายแล้ว { paid_at, method, note? } / ยกเลิกจ่าย (15 ธ.ค. 69) — บันทึกในบัญชีเท่านั้น ไม่ได้โอนเงิน
  pay: (id, body) => written(apiClient.post(`${bill(id)}/pay`, body, writeConfig())),
  unpay: id => written(apiClient.delete(`${bill(id)}/pay`, writeConfig())),
  // ใครเข้าอยู่ ({ name, agent }) — agent = session ทดสอบของ Claude (15 ธ.ค. 69) ไม่มีทางเข้าจากหน้าเว็บ
  whoami: () => data(apiClient.get(`${base}/whoami`, config())),
  page: async (id, pageNo) => (await apiClient.get(`${bill(id)}/pages/${encodeURIComponent(pageNo)}`, config({ responseType: 'blob' }))).data,
};
