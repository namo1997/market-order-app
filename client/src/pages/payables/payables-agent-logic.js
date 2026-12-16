// ---- เหตุผลที่ Claude แก้บิลจริง (เจ้าของสั่ง 16 ธ.ค. 2569 "ทางเข้าของผมสำหรับเทสต์ สามารถแก้ไขได้ด้วยแต่มี log บันทึก")
// เก็บในแท็บ (sessionStorage) · ส่งเป็น header เฉพาะคำขอเขียนใน session ของ Claude และเมื่อยาว 3–200 ตัว · ส่งแบบ encodeURIComponent (ภาษาไทย)
export const AGENT_REASON_KEY = 'payables_agent_reason';
export const AGENT_REASON_HEADER = 'X-Payables-Agent-Reason';
export const AGENT_REASON_MAX = 200;
export const cleanReason = text => String(text ?? '').replace(/\s+/g, ' ').trim();
export function reasonReady(text) {
  const length = [...cleanReason(text)].length;
  return length >= 3 && length <= AGENT_REASON_MAX;
}
export const agentReasonHeaders = ({ agent = false, write = false, reason = '' } = {}) => (agent === true && write === true && reasonReady(reason)
  ? { [AGENT_REASON_HEADER]: encodeURIComponent(cleanReason(reason)) } : {});
// server ตอบว่าแก้บิลจริงต้องมีเหตุผล (หน้าคอมพาไปที่ช่องเหตุผล)
export const reasonMissing = failure => failure?.response?.data?.code === 'AGENT_REASON_REQUIRED';
