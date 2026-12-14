# ส่งสรุปขาด/เกินให้แคชเชียร์ทาง LINE จาก iMac

เจ้าของสั่ง 14 ธ.ค. 2569: ส่งทุกวัน 10:30 (พนักงานเริ่มงาน 11:00) เข้ากลุ่ม LINE แคชเชียร์ของแต่ละสาขา
โดยให้ iMac พิมพ์ส่งด้วยแอป LINE เหมือนคนส่ง (ไม่ใช้บอท LINE OA เพราะโควตาฟรี 300 ข้อความ/เดือนนับตามจำนวนคนในกลุ่ม)
กลุ่มเป็นกลุ่มใหม่ที่เจ้าของตั้งเอง ไม่ใช่กลุ่ม "บัญชี/การเงิน" เดิม

## ข้อความ

`GET /api/reports/cashier-daily-summary?date=YYYY-MM-DD` (Bearer `CASHFLOW_CASHIER_SUMMARY_TOKEN`, อ่านอย่างเดียว)
คืนข้อความหนึ่งข้อความต่อสาขา:

- **เมื่อวาน**: ยอดแคชเชียร์เทียบ POS รวม (ตามหน้าภาพรวม) และแยกกลุ่ม เงินสด(รวมเงินทอน)/โอน-QR/บัตร/Grab/อื่นๆ
  ที่ต่างตั้งแต่ 1 บาท; เงินที่เข้าแล้วแต่ไม่ตรงยอดที่ควรได้ (เช่น บัตร KTC) และยอดที่ต่างจากรายงาน (K SHOP/Grab)
- **เมื่อวานซืน**: บัตร SCB และ Grab ซึ่งหลักฐานมาช้ากว่า 1 วัน (Grab ใช้รายงาน Grab รายวัน เพราะเงินเข้าดูได้จากสเตทเม้นรายเดือน)
- บัตร KBank สาขาสันกำแพงมีแต่สเตทเม้นรายเดือน จึงไม่อยู่ในข้อความรายวัน
- วันที่ตรงทุกอย่างส่ง "ตรงครบ ✓"

เวลาหลักฐานเข้า (ข้อมูลจริง 10 พ.ย.–12 ธ.ค. 69): ส่งยอด ~21:00, K SHOP ภายใน 05:13, กรุงไทย KTC ภายใน 05:16,
SCB ภายใน D+2 07:12, Grab KK D+1 12:06 / SK D+2 00:03 — ดู `cashflow/reports/evidence-timing-20261214/` บน SSD

## ติดตั้งบน iMac (ทำผ่านแอป Claude บน iMac สภาพแวดล้อม "ข้อมูล")

1. คัดลอก `general-cashflow/scripts/cashier-line-sender.mjs` จาก GitHub ไปที่ `~/cashier-line-sender/cashier-line-sender.mjs`
2. `mkdir -p ~/.config/cashier-line-sender && chmod 700 ~/.config/cashier-line-sender`
3. token: `railway variables -p a7a9dbdd-f560-476f-98f4-119330c90e57 -s general-cashflow -e production --json`
   แล้วเขียนค่า `CASHFLOW_CASHIER_SUMMARY_TOKEN` ลง `~/.config/cashier-line-sender/token` (chmod 600) ห้ามพิมพ์ค่าออกจอ
4. `~/.config/cashier-line-sender/config.json`:
   ```json
   { "groups": { "KK": "<ชื่อกลุ่ม LINE แคชเชียร์คันคลอง>", "SK": "<ชื่อกลุ่ม LINE แคชเชียร์สันกำแพง>" } }
   ```
   (ตัวเลือก: `api`, `sendAfter` "10:30", `sendBefore` "18:00", `steps` ลำดับปุ่มของแอป LINE)
5. เจ้าของเปิดสิทธิ์ System Settings › Privacy & Security › Accessibility ให้ `osascript` และ `node` (Claude ห้ามกดแทน)
6. ดูอย่างเดียว: `node ~/cashier-line-sender/cashier-line-sender.mjs` (ไม่ส่ง แค่พิมพ์ข้อความออกจอ)
7. ปรับปุ่มแอป LINE (ได้รับอนุญาตจากเจ้าของก่อน เพราะส่งจริงเข้ากลุ่ม):
   `node ~/cashier-line-sender/cashier-line-sender.mjs --only KK --test-text "ทดสอบระบบ" --send`
   ถ้าไม่เข้ากลุ่มที่ถูก ให้แก้ `steps` ใน config.json แล้วลองใหม่
8. launchd `~/Library/LaunchAgents/com.solao.cashier-line-sender.plist` ให้รัน
   `node ~/cashier-line-sender/cashier-line-sender.mjs --send` ที่ 10:30, 11:00, 12:00, 14:00, 16:00
   (ครั้งแรกที่สำเร็จจะบันทึกใน `state.json` ครั้งหลังข้าม — ช่วยกรณี iMac หลับตอน 10:30)
   log `~/Library/Logs/cashier-line-sender.log`; `launchctl load -w` ไฟล์นั้น

ข้อควรรู้: ขณะส่ง สคริปต์จะสลับไปแอป LINE ไม่กี่วินาทีและใช้คลิปบอร์ด (คืนค่าเดิมหลังส่ง)
iMac ต้องเปิดอยู่ ล็อกอิน LINE ค้างไว้ และไม่อยู่หน้าล็อกจอ
