# ส่งสรุปขาด/เกินให้แคชเชียร์ทาง LINE จาก iMac

เจ้าของสั่ง 14 ธ.ค. 2569: ส่งทุกวัน 10:30 (พนักงานเริ่มงาน 11:00) เข้ากลุ่ม LINE แคชเชียร์ของแต่ละสาขา
เจ้าของสั่ง 15 ธ.ค. 2569 (แทนแผนพิมพ์ด้วยแอป LINE ของ 14 ธ.ค.): ให้ iMac พิมพ์ผ่านหน้าแชท chat.line.biz
ในนาม OA "การบัญชี" (@874dlayx) เพราะพิมพ์ผ่านหน้าแชทไม่นับโควตาฟรี 300 ข้อความ/เดือน ห้ามใช้ push หรือ broadcast
กลุ่มปลายทางคือกลุ่มแคชเชียร์ของแต่ละสาขา (OA การบัญชีอยู่ในกลุ่มแล้ว) ไม่ใช่กลุ่ม "บัญชี/การเงิน" เดิม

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

## ตัวส่งบน iMac

ตัวส่งคือขั้น `cashierSummaryRelay` ของตัวเฝ้า `~/line-booking-watch` (launchd `com.solao.line-booking-watch`)
ซึ่งใช้ Chrome โปรไฟล์แยกที่ล็อกอิน chat.line.biz ค้างไว้ ตัวเดียวกับที่แจ้งบิลซ้ำและตอบผลอ่านบิลเจ้าหนี้ โค้ดอยู่นอก repo นี้
(`~/line-booking-watch/lib/cashier-summary.mjs`, บันทึกใน `~/line-booking-watch/CHANGELOG.md`)

- ตั้งค่าที่ `~/line-booking-watch/config.json > cashierSummaryRelay`:
  `enabled`, `baseUrl` (ระบบนี้), `tokenFile`, `botId` (OA การบัญชี), `groups` { "KK": id ห้อง, "SK": id ห้อง }, `sendAfter` "10:30", `sendBefore` "18:00", `retryMinutes` 10
- id ห้องกลุ่มเป็น id ของหน้าแชท (คนละชุดกับ Messaging API) ดูด้วย `booking-watch cashier-groups`
  กลุ่มจะขึ้นในรายชื่อเมื่อมีข้อความใหม่ในกลุ่มหลัง OA เข้าไปเท่านั้น
- token: ค่า `CASHFLOW_CASHIER_SUMMARY_TOKEN` ของ service general-cashflow เขียนลง `~/.config/cashier-line-sender/token` (chmod 600) ห้ามพิมพ์ค่าออกจอ
- OA การบัญชีต้องตั้งวิธีตอบเป็น "แชทแบบแมนนวล" ไม่งั้น LINE ตอบ `not_manual_chat_mode`
- ดูข้อความที่จะส่ง (ไม่ส่ง): `booking-watch cashier-summary [YYYY-MM-DD]`
- ส่งทดสอบ (ต้องได้รับอนุญาตจากเจ้าของก่อน): `booking-watch cashier-test-send KK "ทดสอบระบบ"`
- ส่งวันละครั้งต่อสาขา จำใน `state/state.json`; Cash Flow ล่ม, iMac ปิด หรือหลุดล็อกอิน = ลองใหม่ทุก 10 นาทีจนถึง 18:00
  ส่งแล้วแต่ยืนยันไม่ได้ว่าขึ้นในกลุ่ม = ไม่ส่งซ้ำ และจดใน `~/Library/Logs/line-booking-watch.log`

## แผนเดิม 14 ธ.ค. (ไม่ใช้แล้ว)

`scripts/cashier-line-sender.mjs` พิมพ์ด้วยแอป LINE บน Mac ผ่าน osascript ไม่ได้ติดตั้งบน iMac เก็บไว้อ้างอิงเท่านั้น
