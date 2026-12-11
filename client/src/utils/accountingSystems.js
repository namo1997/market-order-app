// การ์ด "ระบบบัญชี" หน้า login (เจ้าของสั่ง 11 ธ.ค. 2569): แตะแล้วเลือกระบบ
// ระบบที่มี href เปิดแท็บใหม่ (login แยกของแต่ละระบบ) ส่วนที่ไม่มี href ยังไม่เปิดใช้ แสดง "เร็วๆ นี้"
export const ACCOUNTING_SYSTEMS = [
  {
    key: 'cashflow',
    title: 'General Cashflow',
    description: 'รายรับรายจ่าย กำไรขาดทุน',
    icon: '💰',
    href: 'https://general-cashflow-production.up.railway.app/'
  },
  {
    key: 'bill-capture',
    title: 'Bill Capture',
    description: 'บิลและสลิปจากกลุ่ม LINE',
    icon: '🧾',
    href: 'https://line-bill-capture-production.up.railway.app/admin'
  },
  {
    key: 'supplier-billing',
    title: 'วางบิลเจ้าหนี้',
    icon: '📑',
    href: null
  }
];
