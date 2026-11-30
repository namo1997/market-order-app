# กติกาสำหรับ AI ที่ทำงานใน repo นี้ (Claude, Codex และอื่น ๆ)

## ทดสอบก่อน deploy ทุกครั้ง → ขึ้น GitHub → deploy (เจ้าของสั่ง 30 พ.ย. 2569)

ใช้กับทุกเครื่องและทุก session บน Cloud

1. **ทดสอบก่อนทุกครั้ง:** ก่อน deploy ขึ้น Railway ต้อง build และรันชุดเทสต์ของระบบที่แก้ โดยใช้สำเนาที่แยกจาก checkout ที่ใช้ทำงาน
   - บนเครื่องของเจ้าของ: ใช้สำเนาบน external SSD
   - บน Cloud หรือเครื่องอื่น: ใช้ clone สะอาดของ commit ที่จะปล่อย ในโฟลเดอร์ชั่วคราว

   บันทึกผลเทสต์ไว้ใน `CHANGELOG.md` ของระบบนั้น
2. **ขึ้น GitHub ก่อน deploy:** พอเทสต์ผ่านแล้ว ให้ commit แล้ว push branch งานขึ้น GitHub (ห้าม force push) จากนั้นเช็คว่าบน GitHub เป็น commit นั้นจริง แล้วค่อย deploy จาก commit นั้น โค้ดที่อยู่บน Production ต้องหาเจอบน GitHub เสมอ
3. **ห้าม deploy ของที่ไม่ผ่านข้อ 1–2:** ห้าม deploy โค้ดที่ยังไม่ผ่านเทสต์ หรือยังไม่อยู่บน GitHub ถ้าเทสต์ไม่ผ่านหรือ push ไม่ได้ ให้หยุดแล้วแจ้งเจ้าของ ห้ามหาทางข้าม
4. **branch ฐาน:** แต่ละระบบมี branch ฐานที่ตรงกับ Production ได้แก่ `market/production-base`, `cashflow/production-base`, `lbc/production-base` และ `business/production-base`
   - แตก branch งานจาก branch ฐานของระบบนั้น
   - ห้ามแก้ branch ฐานโดยตรง
   - เลื่อน branch ฐานได้หลัง deploy สำเร็จแล้วเท่านั้น
   - ก่อนปล่อย ให้เช็ค deployment ล่าสุดบน Railway ก่อนทุกครั้ง
5. **ระวัง auto-deploy:** branch `codex/สำหรับรวมระบบ` ผูก auto-deploy ของ Cashflow (service `general-cashflow`) บน Railway ไว้ push เข้า branch นี้ = deploy Cashflow ขึ้น Production ทันที
   - ห้าม push เข้า branch นี้ เว้นแต่ตั้งใจ deploy และผ่านข้อ 1–3 แล้ว
   - service อื่นใน repo นี้ deploy ด้วย `railway up` จากไฟล์ ไม่ได้ deploy อัตโนมัติจาก GitHub
6. **repo นี้เป็น public:** ห้าม commit `.env`, token, รหัสผ่าน, ไฟล์ฐานข้อมูล หรือข้อมูลลูกค้า/พนักงาน/บิล
