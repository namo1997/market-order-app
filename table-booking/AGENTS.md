# ระบบจองโต๊ะ (table-booking)

ระบบแยกของ SOLAO สำหรับให้ลูกค้าจองโต๊ะผ่านลิงก์ และให้ร้านดูคิวจอง/รับจองทางโทร/ใส่เลขโต๊ะ เชื่อม POS (ClickHouse) แบบอ่านอย่างเดียว เริ่มสร้าง 10 ธ.ค. 2569 ตามคำสั่งเจ้าของ (mockup อนุมัติแล้ว: https://claude.ai/artifact/3i2KvkQ7MQu3uitHrktMpU)

อ่าน `AGENTS.md` ที่ root ก่อนเสมอ (SSD, worktree, กติกา deploy) แล้วอ่านไฟล์นี้

## โครง

| ส่วน | ไฟล์ |
| --- | --- |
| API (Express, Node 22) | `server/src/app.js` (routes), `server/src/server.js` (เริ่มระบบ, seed, PIN ครั้งแรก) |
| กติกาจอง | `server/src/domain/booking.js` (ที่นั่งต่อรอบ, lead time, วันปิด, กันจองซ้ำเบอร์เดียววันเดียว) |
| POS | `server/src/domain/pos.js` (มาแล้วเอง/ไม่มา/แนะนำโต๊ะ), `server/src/pos/clickhousePos.js` (อ่าน `dedeorderonline.tableinfo`) |
| ผังโต๊ะ/โซน | `server/src/domain/layout.js` (เลขโต๊ะจริงจาก POS 30 วัน, โซน POS → สาขา) |
| ฐานข้อมูล | `server/src/schema.sql` (MySQL), `store/mysqlStore.js` (Production), `store/memoryStore.js` (เทสต์/พรีวิวเท่านั้น) |
| หน้าเว็บ (React/Vite) | `client/src/pages/Book.jsx` ลูกค้า `/` (`?b=kk` / `?b=sk` ซ่อนตัวเลือกสาขา; ออกแบบสำหรับผู้สูงอายุ: ตัวอักษร ≥16px ปุ่ม ≥48px ห้ามลด), `Staff.jsx` คิวจอง `/staff`, `Settings.jsx` ตั้งค่า `/staff/settings` แบบแท็บ รายวัน/รอบเวลา/กติกา/โต๊ะ/ร้าน (`SettingsTabs.jsx`, `ShopSettings.jsx`) |
| รูปอาหาร | `client/public/img/*` มาจากเพจ Facebook ของร้านเอง (โพสต์ ต.ค.–พ.ย. 2569) ครอปตัดตัวหนังสือออก; ต้นฉบับบน SSD `SOLAO/market-order/tmp/table-booking-mockup/photos/raw` |

## ดีไซน์ (ปรับ 10 ธ.ค. 2569 ตามคำสั่งเจ้าของ)

- สีแบรนด์อยู่ใน tokens ต้นไฟล์ `client/src/styles.css`: `--brand #7F0516` (แดงเลือดหมู วัดจากโลโก้จริง), `--on-brand/--bg` ครีม, `--sun #FFC94A`, `--leaf #1F7A4D` (สถานะมาแล้ว/POS/สวิตช์เปิด). ห้ามกลับไปใช้กรมท่า/ทองของระบบอื่น
- โลโก้: `client/public/img/logo-kk.webp` (คันคลอง) / `logo-sk.webp` (บ้านเจ๊) มาจากรูปโปรไฟล์เพจร้าน ใช้ในรูปหน้าจอง ใบจอง หน้า PIN; `favicon.png`, `apple-touch-icon.png`
- ฟอนต์: `--display` Kanit (หัวข้อ ตัวเลข ปุ่ม), `--body` IBM Plex Sans Thai Looped (เนื้อความ) โหลดจาก Google Fonts ใน `client/index.html`
- หน้าลูกค้า (`.big`): ตัวอักษร ≥16px, เป้ากด ≥48px, contrast AA, ตัวเลือกที่เลือกแล้วต้องมีป้ายติ๊ก — ตรวจด้วยสคริปต์ในเบราว์เซอร์ทุกครั้งที่แก้ CSS

## ตาราง (MySQL)

`tb_branches` (KK คันคลอง, SK บ้านเจ๊ สาขาต้นเปา สันกำแพง; settings JSON, info JSON = ที่อยู่/เวลาเปิด/พิกัด/รูปบรรยากาศ, ผังโต๊ะ, โซน POS, PIN พนักงานแบบ hash) · `tb_slots` (รอบเวลา + ที่นั่ง) · `tb_closures` (วันปิดรับ) · `tb_bookings` (status `booked/arrived/no_show/cancelled`, `arrived_via` `staff/pos/auto`) · `tb_day_rounds` (รอบของวันเดียว: capacity 0 = ปิดรอบวันนั้น, เวลาที่ไม่ใช่รอบประจำ = รอบพิเศษวันนั้น) · `tb_slots.days` (วันในสัปดาห์ที่มีรอบ, NULL = ทุกวัน) · `tb_media` (รูปที่เจ้าของอัปโหลด เก็บในฐาน MEDIUMBLOB, เสิร์ฟ `/media/<id>` แคชถาวร; `info.pictures` เก็บ `img:<ชื่อไฟล์ใน public/img>` หรือ `media:<id>`) · `tb_app_settings` (`admin_pin_hash`)

ทุก write ที่กระทบที่นั่งล็อกแถวสาขา (`SELECT … FOR UPDATE`) ก่อนนับที่นั่ง จองชนพร้อมกันจึงไม่เกินความจุ

## Routes

- ลูกค้า: `GET /api/public/branches` (รวม info + ลิงก์แผนที่/นำทาง), `GET /api/public/availability?branch&date&party`, `POST /api/public/bookings` (จำกัด 8 ครั้ง/10 นาที/IP), `GET|POST /api/public/bookings/:code[/cancel]` (ต้องมี token ที่ได้ตอนจอง)
- เข้าสู่ระบบ: `POST /api/auth/login {branch, pin}` — PIN พนักงานผูกสาขา, PIN ผู้ดูแลเข้าได้ทุกสาขา+ตั้งค่า; ผิด 5 ครั้งล็อก 10 นาที
- ร้าน: `GET /api/staff/day?branch&date` (รัน reconcile POS ทุกครั้งที่เปิด), `POST /api/staff/bookings`, `PATCH /api/staff/bookings/:id {status, tableNo, via}`
- ผู้ดูแล: `GET /api/admin/branches`, `PATCH /api/admin/branches/:code`, `PUT …/slots`, `POST|DELETE …/closures`, `PUT …/pin`

## POS (ClickHouse) — ข้อเท็จจริงที่ตรวจแล้ว 10 ธ.ค. 2569

- ใช้ `dedeorderonline.tableinfo` เท่านั้น: เข้า 1–3 วินาทีหลังเปิดโต๊ะ, ลบแถวเมื่อจ่ายเงิน, ไม่มีคอลัมน์สาขา → แยกด้วย `tablezone` (KK: ZONE1–ZONE5, บ้านเจ๊: ZONE01/ZONE02/ZONE002; zone6 ของ KK = โต๊ะพนักงาน/Grab/กลับบ้าน ไม่นับ)
- ห้ามใช้ `dedetemp.ordertemplog` หาโต๊ะที่นั่งอยู่: เขียนเฉพาะหลังจ่ายบิล (ทุกแถว ispaysuccess=1) และเวลาเก็บเป็น UTC
- แถวค้าง: status 2 เกิน 3 ชม. / status 1 เกิน 6 ชม. ถือว่าค้าง ไม่นับ
- กติกา: โต๊ะที่ใส่ให้คนจองเปิดใน POS ตั้งแต่ 20 นาทีก่อนเวลาจอง → `arrived` (via pos); เลยเวลาจอง + `noShowMinutes` (ค่าเริ่ม 30) → `no_show` (via auto, ร้านแตะคืนได้); คนจองที่ยังไม่มีโต๊ะ ±30 นาที → แนะนำโต๊ะที่เพิ่งเปิดใน 15 นาที
- POS ล่ม/ไม่ตอบ: หน้าคิวยังใช้ได้ แสดง "POS ไม่ตอบ" และไม่ทำ auto-arrive

## Env (ดู `server/.env.example`)

`BOOKING_DB_*`, `BOOKING_TOKEN_SECRET` (≥16 ตัว), `BOOKING_ADMIN_PIN`, `BOOKING_STAFF_PIN_KK`, `BOOKING_STAFF_PIN_SK` (ใช้ตั้งครั้งแรกเท่านั้น จากนั้นเก็บ hash ในฐาน), `CLICKHOUSE_HOST/PORT/USER/PASSWORD/SECURE/SHOP_ID` (user อ่านอย่างเดียว), `SERVE_CLIENT=true` ใน Docker. `BOOKING_DEMO`/`BOOKING_FAKE_NOW` ใช้ได้เฉพาะ memory store สำหรับพรีวิว

## ทดสอบ (บน SSD เท่านั้น)

```sh
node /Users/surachart/.solao-tools/ssd-workspace.mjs run --project market-order-system --source <worktree> -- bash -c 'cd table-booking/server && npm ci && npm test'
node /Users/surachart/.solao-tools/ssd-workspace.mjs run --project market-order-system --source <worktree> -- bash -c 'cd table-booking/client && npm ci && npm run build'
```

พรีวิว: รัน server ด้วย `BOOKING_STORE=memory SERVE_CLIENT=true BOOKING_DEMO=1 BOOKING_FAKE_NOW=2026-12-10T18:05:00+07:00` (ค่า PIN ตัวอย่างอยู่ใน `.env.example`) แล้วปิดด้วย `ssd-servers.mjs stop` ทุกครั้งที่ตรวจเสร็จ

## Deploy (ยังไม่เคย deploy — รอเจ้าของอนุมัติ)

การตัดสินใจของเจ้าของ (11 ธ.ค. 2569): **ยังไม่สร้าง service/ฐานข้อมูลบน Railway และยังไม่ deploy** (รอสั่งอีกครั้ง); เมื่อขึ้นจริงให้ใช้บัญชี ClickHouse เดียวกับ `market-order-app` (คัดลอก `CLICKHOUSE_*`); PIN ผู้ดูแล/พนักงาน KK/SK เจ้าของจะบอกเอง — ห้ามสุ่มหรือตั้งเอง

ต้องได้รับอนุมัติเจ้าของก่อนทุกครั้ง และทำตามข้อ 7 ของ `AGENTS.md` root + กุญแจ `table-booking/production` (`~/.solao-tools/deploy-locks/deploy-lock.mjs`)

เทสต์ก่อนปล่อย (บน SSD ทั้งสองชุด):

```sh
ssd-workspace.mjs run --project market-order-system --source <worktree> -- bash -c 'cd table-booking/server && npm ci && npm test'
ssd-workspace.mjs run --project market-order-system --source <worktree> -- bash -c 'cd table-booking/server && npm ci && bash scripts/test-mysql.sh'   # mysqld ชั่วคราวบน SSD
ssd-workspace.mjs run --project market-order-system --source <worktree> -- bash -c 'cd table-booking/client && npm ci && npm run build'
```

ครั้งแรก (Railway project market-order-system, env production):
1. ฐานข้อมูล: ใน service `MySQL` เดิม สร้าง schema `table_booking_db` + ผู้ใช้ `table_booking_app` สิทธิ์เฉพาะ schema นี้ (แบบเดียวกับ `cashflow_app`) — ไม่สร้าง MySQL ใหม่ (ประหยัดหน่วยความจำ); สำรอง/ไม่แตะ schema อื่น
2. service ใหม่ `table-booking` แบบไม่ผูก GitHub (ปล่อยด้วย `railway up` เท่านั้น จะได้ไม่ build เองเมื่อแก้ตัวแปร)
3. ตัวแปร (ตั้งด้วย `--skip-deploys`): `BOOKING_DB_HOST=mysql.railway.internal`, `BOOKING_DB_PORT=3306`, `BOOKING_DB_USER=table_booking_app`, `BOOKING_DB_PASSWORD`, `BOOKING_DB_NAME=table_booking_db`, `BOOKING_TOKEN_SECRET` (สุ่ม 48 ตัว), `BOOKING_ADMIN_PIN`, `BOOKING_STAFF_PIN_KK`, `BOOKING_STAFF_PIN_SK` (ใช้ครั้งแรกเท่านั้น), `CLICKHOUSE_*` (ผู้ใช้อ่านอย่างเดียว), `SERVE_CLIENT=true`
4. `railway up --ci -p a7a9dbdd-f560-476f-98f4-119330c90e57 -e production -s table-booking -m "<สรุป> <short sha>"` จากโฟลเดอร์ `table-booking/` ของ worktree สะอาดที่ตรง commit บน GitHub (Dockerfile + railway.json, healthcheck `/health`)
5. ตรวจหลังปล่อย: `/health` = `store:mysql`, `pos:clickhouse`; เปิด `/?b=kk` `/?b=sk` จองทดสอบ 1 รายการแล้วยกเลิก; ล็อกอิน `/staff`; ดูว่าโต๊ะ POS ขึ้นช่วงร้านเปิด
6. สร้าง branch `booking/production-base` ที่ commit ที่ปล่อยจริง + push; บันทึก deployment id ใน CHANGELOG; ปล่อยกุญแจ

## คำในหน้าลูกค้า (เจ้าของสั่ง 11 ธ.ค. 69: ให้สุภาพ)

หัวข้อ: เลือกสาขา / เลือกวันที่ / เลือกเวลา / จำนวนท่าน / ชื่อผู้จอง / เบอร์โทรศัพท์. ปุ่มที่ยังกดไม่ได้บอกสิ่งที่ขาดแบบ "กรุณา…" ปุ่มพร้อมคือ "ยืนยันการจอง". ข้อความผิดพลาดถึงลูกค้าขึ้นต้น "ขออภัย" และใช้ "ท่าน" ไม่ใช้ "คน". ข้อความใหม่ทุกจุดให้ใช้น้ำเสียงเดียวกัน.

## รูปภาพและข้อมูลร้าน (ตั้งค่าเอง ไม่ต้องแก้โค้ด)

- รูปหน้าจอง / รูปบนใบจอง / โลโก้ / รูปบรรยากาศ (สูงสุด 8) อัปโหลดจากมือถือในหน้าตั้งค่า. หน้าเว็บย่อเป็น WebP ก่อนส่ง (โลโก้ตัดสี่เหลี่ยม 512px, รูปอื่นด้านยาว ≤1600px); เซิร์ฟเวอร์รับเฉพาะ JPEG/PNG/WebP ที่ตรวจจาก byte จริง ≤4 MB.
- "ใช้รูปเดิม" ลบรูปที่อัปโหลดแล้วกลับไปใช้ไฟล์ใน `client/public/img`.
- ตำแหน่งแผนที่: วางลิงก์ Google Maps (รวมลิงก์แชร์ `maps.app.goo.gl` ที่เซิร์ฟเวอร์ตามไปหาพิกัด เฉพาะโดเมน Google) หรือพิมพ์ `lat,lng`.

## หน้าตั้งค่า: พนักงานใช้เองได้ (เจ้าของสั่ง 11 ธ.ค. 69 "ต้องยืดหยุ่นมากๆ สำหรับพนักงาน")

- PIN พนักงานสาขาเข้า `/staff/settings` ได้ เห็นและแก้ได้เฉพาะสาขาตัวเอง (API ใช้ `requireManage` = admin ทุกสาขา หรือ staff สาขานั้น). เฉพาะ PIN แอดมินเท่านั้นที่ตั้ง PIN พนักงานและสลับสาขาได้.
- รายวัน: เปิด/ปิดรับจองทั้งวัน, ปิดบางรอบ, ปรับที่นั่ง, เพิ่มรอบพิเศษ ของวันเดียว แล้ว "กลับเป็นรอบปกติ" ได้. รอบที่ปิดแต่มีคนจองแล้วยังแสดง "ปิด · มีจอง N" ไม่ให้ลูกค้าหาย.
- รอบเวลา: รอบประจำ + เลือกวันในสัปดาห์ที่มีรอบ (เช่น 20:00 เฉพาะ ศ.–อา.).
- กติกา: รับจองผ่านลิงก์, ประกาศบนหน้าจอง (≤200 ตัวอักษร), จองล่วงหน้า (`advanceDays` 7/14/30 หรือ `advanceUntil` วันที่จากปฏิทิน ≤1 ปี: ใช้วันที่ไกลกว่า), ต้องจองก่อนถึงเวลา, สูงสุดต่อครั้ง, POS มาแล้ว, ไม่มา, พนักงานรับจองเกินที่นั่งได้ (`staffOverbook`, ค่าเริ่ม ปิด).
- โต๊ะ: แก้ผังโต๊ะเอง เพิ่มแบบช่วง `10-19` / `V1-V5`, แตะ 2 ครั้งเพื่อลบ. เลขโต๊ะต้องตรง POS เพราะใช้จับคู่ POS.
- ตอนสร้างตาราง ตัดคอมเมนต์ท้ายบรรทัดของ schema ก่อนแยกคำสั่งด้วย `;` แล้ว (เคยพังเพราะมี `;` ในคอมเมนต์); `scripts/test-mysql.sh` มี time limit ต่อเทสต์ (`BOOKING_TEST_TIMEOUT`).

## เวอร์ชันทดสอบบน Railway (ขึ้น 11 ธ.ค. 69, ยังไม่ใช้งานจริง)

เจ้าของสั่ง "ขอลิงก์จริงบนเว็บ แต่ช่วงนี้ทดสอบ ยังไม่ใช้งานจริง" และเลือก: POS จริง ข้อมูลไม่ถาวร, ตั้ง PIN ทีหลัง

- service `table-booking` (id `766c87e8-34b8-456f-8b04-d591e1a97c9b`) ใน project market-order-system / production, ไม่ผูก GitHub, ปล่อยด้วย `railway up` จาก commit `2f879b33`
- ลิงก์: https://table-booking-production-75d0217a.up.railway.app (ลูกค้า `/`, ร้าน `/staff`, ตั้งค่า `/staff/settings`)
- `BOOKING_STORE=memory` → การจองหายทุกครั้งที่รีสตาร์ท/ปล่อยใหม่ (ตั้งใจสำหรับช่วงทดสอบ); `CLICKHOUSE_*` อ้างอิงตัวแปรของ `market-order-app` (`${{market-order-app.CLICKHOUSE_*}}`) ไม่ได้คัดลอกค่า; `BOOKING_TOKEN_SECRET` สุ่มแล้ว
- เจ้าของสั่ง "เอาระบบ PIN ออก" (11 ธ.ค. 69) → `BOOKING_OPEN_ACCESS=true`: ไม่มีหน้า PIN ทุกคนที่มีลิงก์เข้าหน้าร้าน/ตั้งค่าได้แบบเจ้าของ (เห็นทุกสาขา). โค้ด PIN ยังอยู่ ปิดสวิตช์นี้ก็กลับมาใช้ PIN ได้
- **ก่อนใช้งานจริงต้องคุยเรื่องนี้อีกครั้ง**: หน้าคิวแสดงชื่อ+เบอร์ลูกค้า และหน้าตั้งค่าเปลี่ยนรูป/ประกาศบนหน้าที่ใช้ชื่อ SOLAO ได้ (ทางเลือกที่ไม่ต้องพิมพ์ PIN: ลิงก์ลับสำหรับร้าน หรือจำเครื่องไว้นาน)
- ยังไม่ได้ตรวจการอ่าน POS จริงจาก Railway (ต้องเข้าหน้าร้านด้วย PIN ก่อน)
- ก่อนเปิดใช้จริง: เปลี่ยนเป็น MySQL ตามขั้นตอนด้านบน (`table_booking_db`) แล้วปล่อยใหม่
