# CHANGELOG — market-order-app

บันทึกประวัติการแก้ไข (ภาษาไทย) ตามกติกาใน `AGENTS.md`



## 2026-12-08 — จัดของส่งสาขา: เริ่มนับจากของที่ผลิตตั้งแต่ 8 ธ.ค. (วันเริ่มใช้สติกเกอร์)

- **สถานะ:** Local — branch `claude/packing-integrity-20261201` ยังไม่ deploy (staging ยังเป็น `82387614`, Production ยังไม่มีงานชุดนี้); เจ้าของสั่ง 8 ธ.ค.: นับของที่ผลิตตั้งแต่วันนี้ เริ่มยิงออก 9 ธ.ค.
- สติกเกอร์ของล็อตที่ผลิตก่อน 8 ธ.ค. 2026 (วันไทย) ยิงจัดของ/เบิกไม่ได้ (`before_start`, `STICKER_BEFORE_START`) ไม่มีปุ่มยืนยันผ่าน ของเก่าให้แตะแถวใส่จำนวนเอง; ตั้งทับด้วย env `TRANSFORM_STICKER_START_DATE`
- ล็อตที่ผลิตตั้งแต่วันเริ่มแต่บันทึกก่อนโค้ดชุดนี้ขึ้น (ไม่มี snapshot แพ็ค) จะถูกเติม snapshot จากค่าแพ็คตอน deploy ครั้งแรก
- **เทสต์:** เพิ่ม 2 ข้อใน `server/tests/packing-integrity.test.mjs` + กรณีจอเตือนใน `client/tests/production-packing-flow.test.mjs`; ผล fastcheck ดูบรรทัดถัดไปของ commit
- **ค้าง:** ขึ้น Production ก่อนเริ่มยิง 9 ธ.ค. (ต้องเช็คฐาน Production, สำรองฐาน, กุญแจ `market-order/production`); ยังไม่ได้ลองมือถือ/เครื่องยิงจริง

## 2026-12-02 — จัดของส่งสาขา: แก้บั๊กข้อมูล + หน้าใหม่ ขึ้น Staging (ยังไม่ขึ้น Production)

- **สถานะ:** Staging `solao-receiving-staging` / `receiving-staging` deployment `cf7d30ac` SUCCESS 09:20 ICT จาก commit `82387614` (branch `claude/packing-integrity-20261201`, ฐาน `6aebd6cf`) — เจ้าของสั่ง "วางทับ staging เดิม"; ชุดรับสินค้าที่ค้างบน staging (จำแผนกตอน login, เจ้าหนี้ 0.7.6, หน้าเซ็น 0.7.8; deployment `6ff8dd51`) ไม่อยู่บน staging แล้วจนกว่าจะปล่อยกลับ
- รอบแรก `f1374b10` CRASHED ตอนบูต: staging ปิดซิงค์ยอดขายด้วย cron `0 0 31 2 *` ซึ่ง node-cron ของฐานนี้ไม่รับ → ตั้ง `SALES_SYNC_JOB_ENABLED=false` (`--skip-deploys`) แล้วปล่อย commit เดิมซ้ำ; ตัวแปร cron เดิมไม่ได้ลบ
- **ตรวจ:** `FASTCHECK OK 82387614` (SSD), remote ตรง, `/health/db` 200, hash `server/src`+`client/src` 513 ไฟล์ตรงกับ commit, ถือกุญแจ `market-order/staging` ตลอดและคืนแล้ว
- **ทดสอบกับ MySQL จริง (8.4.13, REPEATABLE-READ) ผ่านทุกข้อ:** ตารางใหม่ + คอลัมน์ `over_quantity` สร้างเอง; บันทึกแปรรูปซ้ำพร้อมกันได้แถวเดียว; ยิงสองดวงพร้อมกันช่องสุดท้าย = ok + over; ดวงเดียวสองคำขอ = ok + duplicate; ลดพร้อมกัน = ok + below_zero; ย้ายดวง/ส่งเกินบันทึกยอดเกิน; ปิดสาขาแล้วยิง/กด = branch_packed; แก้ล็อตต่ำกว่าดวงที่ใช้ถูกกัน; เบิก↔จัดของกันกันสองทาง; ลบเก็บประวัติ
- **หลักฐาน:** `/Volumes/SSD Files/SOLAO/market-order-system/tmp/packing-staging-smoke-20261202/` (`smoke.mjs`, `smoke-output.txt`)
- **ข้อมูลทดสอบที่เหลือบน staging:** `inventory_transactions` id 123494 (+12 มะม่วงสุก แผนก 2, notes `STAGING-TEST packing-integrity 20261202`) และรหัสกันซ้ำ 1 แถว; แถวจัดของ/เบิกทดสอบลบแล้ว
- **ค้าง:** ยังไม่ได้ลองหน้าใหม่บนมือถือ/เครื่องยิงจริง; staging ไม่มีใบสั่งกลุ่มผลิต ต้องสร้างใบสั่งทดสอบก่อนลองหน้า; PKG-13, ยกเลิกแปรรูป, จำนวนวันล็อตเก่า รอเจ้าของ

## 2026-12-01 (1 ธ.ค. 2026) — หน้า "จัดของส่งสาขา" แบบใหม่ (`/production/packing`) + ปิดสาขาใช้ล็อกเดียวกับสแกน — สถานะ: **Local — ยังไม่ deploy** (branch `claude/packing-integrity-20261201`)

- ทำหน้าใหม่ตามแบบที่อนุมัติ SSD `previews/packing-ux-20261201/packing-ux.html`: เปิดแล้วอยู่ในสาขาแรกที่ยังไม่จบทันที (เปลี่ยนวัน/สาขาได้จากหัวจอ, ไม่ใช่วันนี้หัวจอขึ้นแถบเหลือง "ไม่ใช่วันนี้"), หัวจอสีประจำสาขา ชื่อตัวใหญ่ + ความคืบหน้า + แท็บสาขา, แถบผลล่าสุดพร้อม "ยกเลิก" แตะเดียว และปุ่มกล้อง (กล้องเป็นแถบในหน้า จำว่าเปิดไว้), แถวไม่มีปุ่ม −/+ แตะแถวเปิดชีต "ครบ N" + ปุ่มตัวเลข (ทศนิยมได้), ของที่ขาดอยู่บน ที่ครบพับไว้ "ครบแล้ว N"
- ผิดทุกกรณีเป็นจอค้างเต็มจอ + เสียง/สั่นจอค้าง (`SCAN_TONES.alert`) ต้องกดเอง: ของสาขาอื่น → "ใส่ <สาขา>", ดวงอยู่สาขาอื่น → "ย้ายมา <สาขา>" (move-sticker), เกินที่สั่ง → "เอาออก"/"ส่งเกิน N", ล็อตเก่า → "เอาออก"/"ส่งต่อ", ไม่มีใครสั่ง/ไม่พบ/เกินล็อต/เบิกแล้ว/อ่านไม่ครบ 12 หลัก, สาขาปิดแล้ว → "เปิดแก้", เน็ตหลุด → "ยังไม่ได้บันทึก" + ลองอีกครั้ง; ดวงเดิมซ้ำสาขาเดิม = แจ้งเบาเท่านั้น
- คำขอทำทีละงานตามคิว ระหว่างจอค้าง/ชีตเปิด ดวงที่ยิงไม่ส่งและบอก "ยิงระหว่างนี้ N ดวง ไม่นับ"; แสดงว่านับแล้วเฉพาะเมื่อ server ตอบ `ok`; ครบทุกบรรทัด = ปิดสาขาเอง แล้วแตะเดียว "ต่อไป <สาขา>"; ส่งแบบขาดแสดงรายการที่ขาดก่อนยืนยัน; ไม่มี `alert`/`confirm`
- ตรรกะตัดสินใจแยกเป็น `client/src/pages/production/packingFlow.js` (เทสต์ `client/tests/production-packing-flow.test.mjs` 12 ข้อ); `CameraScanner` เพิ่ม `variant="inline"` + `paused` (แบบเต็มจอของหน้าเบิกยังเหมือนเดิม); `useWedgeScanner` เพิ่ม `onMisread` และกัน Enter จากเครื่องยิงไปกดปุ่มที่โฟกัสค้าง; API client เพิ่ม `moveSticker`, `adjust` ส่ง `{ quantity }`
- server: ผล `ok` ของสแกน/ย้ายดวง/กดเองคืน `entry_id` (ให้ปุ่มยกเลิกลบแถวนั้นตรง ๆ); `setBranchPacked` (ปิด/เปิดแก้สาขา) ใช้ `withPackingLocks` ล็อกสาขาเดียวกับสแกน กันดวงที่กำลังบันทึกเข้าไปหลังปิดสาขา — เทสต์ใหม่ 2 ข้อใน `server/tests/packing-integrity.test.mjs` (ข้อล็อกล้มเมื่อเอาการแก้ออก)
- ไม่ได้ใช้ `Layout` (หัว SOLAO/ออกจากระบบ) ในหน้านี้ เพื่อให้หัวสีสาขาเต็มจอและใช้ได้ที่ 390×450; แอปไม่มีธีมมืด จึงไม่มีภาพธีมมืด
- ทดสอบ: fastcheck `packing-integrity` เต็ม 2 รอบบน commit `ec37ec2b` → `FASTCHECK OK ec37ec2b` (server 787/787, client 891/891, pilot 55/55, vite build ok) log `reports/fastcheck/packing-integrity/`; ก่อนหน้านั้นมี 1 รอบที่ `backend-safety.test.mjs` ล้มด้วย "Unable to deserialize cloned data" ของตัวรัน node:test (ไฟล์นี้ไม่เกี่ยวกับงานนี้) รันซ้ำแล้วผ่านครบ
- ภาพหน้าจริง (client build จริง, mock API ทั้งหมดด้วย Playwright route ไม่มี DB/server จริง): SSD `previews/packing-ux-20261201/real/` 28 ภาพ (390×844 และ 390×450) รายการ `real/shots.txt`, สคริปต์ `previews/packing-ux-20261201/real-tool/shoot.mjs`
- ค้าง: ยังไม่ได้ลองบนมือถือจริง/เครื่องยิงจริง/กล้องจริง (ภาพกล้องเป็นวิดีโอจำลองของ Chromium), ยังไม่ deploy, สีสาขาจัดตามลำดับแท็บของวัน (สาขาที่ไม่มีใบสั่งวันนั้นทำให้สีเลื่อน), เรื่องรอเจ้าของจากรอบก่อนยังเหมือนเดิม (PKG-13, ยกเลิกรายการแปรรูป, จำนวนวันล็อตเก่า, PKG-05/06)

## 2026-12-01 (1 ธ.ค. 2026) — แก้บั๊กข้อมูล สติกเกอร์แปรรูป / จัดของส่งสาขา / เบิกด้วยสติกเกอร์ — สถานะ: **Local — ยังไม่ deploy** (branch `claude/packing-integrity-20261201` จากฐาน Production `6aebd6cf`)

- ที่มา: รายงานบั๊ก SSD `previews/packing-ux-20261201/packing-ux.html` และการทดลอง `tmp/packing-bughunt-20261201/verify.mjs`; รหัส PKG-01..13 ใน `docs/modules/inventory.md`
- กันบันทึกแปรรูปซ้ำ: client ส่ง `request_key` ต่อรายการ (คงเดิมเมื่อกดซ้ำรายการเดิม) → server คืนผลเดิม `replayed: true` ไม่รับเข้า/ตัดวัตถุดิบซ้ำ (ตาราง `production_transform_requests`)
- สติกเกอร์ไม่เปลี่ยนค่าหลังพิมพ์: จำแพ็ค/จำนวนดวงตอนบันทึก (`transform_sticker_batches`); แถวเก่าไม่มี snapshot ใช้แพ็คปัจจุบันเหมือนเดิม; พิมพ์ซ้ำจากประวัติใช้ snapshot
- ดวงเกินล็อต (`beyond_batch`) ถูกปฏิเสธทั้งจัดของและหน้าเบิก; แก้จำนวนแปรรูปต่ำกว่าดวงที่จัด/เบิกแล้ว → 409 ข้อความไทย
- จัดของ: สแกน/กดเอง/ลบ/ย้ายดวงอยู่ใน transaction ล็อกแถวล็อต → สาขา; เกินที่สั่งต้องยืนยัน (`over` → `allow_over`) ทั้งสแกนและกดเอง และบันทึก `over_quantity`; สาขาที่กด "จัดเสร็จ" แล้วได้ `branch_packed` (เปิดแก้ด้วยปุ่ม "แก้ไข" เดิม); หน้ารวมมี `needs_more`
- ลบรายการจัดของตรวจกลุ่มสินค้าและเก็บประวัติใน `production_packing_removed` (ใคร/เมื่อไร/ดวงไหน) แทนการลบทิ้ง
- เบิกด้วยสติกเกอร์: บันทึกรหัสดวงกับใบเบิก (`withdraw_sticker_uses`); ดวงที่เบิกแล้ว/จัดส่งสาขาแล้วเบิกซ้ำไม่ได้ และดวงที่เบิกแล้วจัดส่งสาขาไม่ได้; หน้าเบิกส่ง `sticker_codes`
- ล็อตเก่า: `old_lot` ต้องยืนยัน (`allow_old`); ค่าเริ่ม 7 วัน (`DEFAULT_TRANSFORM_STICKER_MAX_AGE_DAYS`, env `TRANSFORM_STICKER_MAX_AGE_DAYS`) — **เจ้าของยังไม่ได้กำหนดตัวเลขจริง**
- เตรียม endpoint ให้หน้าจัดของรุ่นใหม่: `not_in_order` บอกสาขาที่สั่ง (`ordered_by`), `duplicate` บอกสาขาที่ถือดวง, `POST /api/production/packing/branches/:id/move-sticker`, กดเองตั้งยอดทศนิยมได้ (`quantity`)
- client แก้เท่าที่จำเป็น: `ProductionTransform.jsx` (รหัสกันซ้ำ + แพ็ค snapshot ตอนพิมพ์), `ProductionPacking.jsx` (ข้อความสถานะใหม่ + ยืนยันส่งเกิน/ล็อตเก่า + ป้าย "มีของเพิ่ม"), `WithdrawStock.jsx` (ส่งรหัสดวง); ยังไม่ออกแบบหน้าจัดของใหม่
- ตารางใหม่/คอลัมน์ใหม่เป็นแบบเพิ่มอย่างเดียว สร้างเองตอนเรียกครั้งแรก ข้อมูล Production เดิมใช้ต่อได้โดยไม่ต้องทำอะไรเพิ่ม
- ทดสอบ: fastcheck `packing-integrity` เต็ม 2 รอบผ่าน (server 785/785, client 879/879, pilot 55/55, vite build ok); เทสต์ใหม่ `server/tests/packing-integrity.test.mjs` 15 ข้อ (รวม 6 กรณีจาก verify.mjs) รันกับโค้ดฐาน `6aebd6cf` ล้มครบ 15/15 — หลักฐาน SSD `tmp/packing-integrity-20261201/base-6aebd6cf/server/base-run.txt`, log `reports/fastcheck/packing-integrity/`
- ค้าง (รอเจ้าของตัดสิน): สาขารับ/รับอัตโนมัติ 23:30 ยังตัดสต็อกตามยอดสั่งไม่ใช่ยอดที่จัด (PKG-13), ยกเลิกรายการแปรรูป (PKG-01 ส่วนที่สอง), จำนวนวันล็อตเก่า, ของชั่งทศนิยมได้ดวงเดียว (PKG-05), เลขตรวจท้ายรหัส (PKG-06); หน้าจัดของรุ่นใหม่ (รอบถัดไป ฝั่ง client)

## 2026-11-28 — ปิดยอดค้างไก่บ้านสด 2 ใบ (ก.ย. 69) ออกจากคิวรับของ — สถานะ: **Production DB (ข้อมูล ไม่แก้โค้ด)**

- เจ้าของสั่ง "ใบสั่งไก่บ้านสดค้างนาน 2 ใบ ... เอาออกให้หน่อย": order_items 51260 (ORD-20260912-914655, 13 ก.ย., 98.90 กก.) และ 54697 (ORD-20260925-860832, 26 ก.ย., 87.90 กก.) แผนกครัว ผลิตสันกำแพง รับ 0 ทั้งคู่ (สต๊อกอ้างอิงสองแถวนี้รวมสุทธิ 0 อยู่แล้ว)
- ตั้ง `quantity = 0` และบันทึกยอดเดิมใน `receive_notes` ("ปิดยอดค้าง 28 พ.ย. 69 ตามเจ้าของ (เดิมสั่ง … กก. ไม่เคยรับ)") ไม่แตะสต๊อก/รายการอื่นในใบ; ระบบไม่มีปุ่มปิดยอดค้าง (สินค้า allow_pending_carryover ค้างได้ 90 วัน)
- ตรวจคิวหลังแก้: การ์ดเบทาโกรหายจากคิวแผนกครัว; สำรอง SSD `reports/queue-by-supplier-demo-20261127/stale-chicken-backup-*.json`, สคริปต์ `tmp/mo-readonly/close-stale-chicken.mjs`

## 2026-11-28 — เพิ่มซัพ "บจก.ดอกบัวฟู้ดส์ จำกัด" (SUP046) — สถานะ: **Production DB (ข้อมูล ไม่แก้โค้ด)**

- เจ้าของสั่ง "หน่อไม้ป้าบัว (ดอกบัวฟู้ดส์) เพิ่มซัพใหม่": สร้าง supplier_masters id 46 code SUP046 (ชื่อ+เบอร์ 062-682-2619 ตามบิล HS0006192, ไม่ใส่ที่อยู่/บัญชีธนาคาร) และย้ายสินค้า 964 "หน่อไม้ต้ม ป้าบัว" จาก ซีพีแอ็กซ์ตร้า (1) → 46 ทั้ง `products.supplier_master_id` และลิงก์ primary; คิวรับของกลุ่มซัพอื่นจะขึ้นการ์ด "ดอกบัวฟู้ดส์" แยก
- สำรองก่อนแก้: SSD `reports/queue-by-supplier-demo-20261127/dokbua-backup-*.json`, ผล `dokbua-applied-*.json`, สคริปต์ `tmp/mo-readonly/add-dokbua-supplier.mjs`

## 2026-11-27 — คิวรับของแยก "ซัพอื่น" เป็นร้านจริง + จัดหน้า "รอรับ" ใหม่ — สถานะ: **Production 27 พ.ย. 2569 23:56 (deployment `115f484c-8eee-400e-897c-6c4ec7c5356b`, commit `1efb2178`)**

- เจ้าของสั่ง "โอเคจัดการเลย": แก้ทะเบียนซัพสินค้าในกลุ่มซัพอื่นตามบิล พ.ย. ก่อนปล่อย 8 ตัว (สำรอง SSD `reports/queue-by-supplier-demo-20261127/supplier-links-backup-*.json`, สคริปต์ `tmp/mo-readonly/apply-supplier-links.mjs`): คอหมูย่าง เบทาโกร→ชัยพัฒนาฟาร์ม; ไส้อ่อนสด/สะโพกหมูซอย/เลือดสด→สุพร; ขาบี/ปีกบนไก่/น่องสะโพกไก่→เจ๊แวว; ข้าวเหนียวคั่ว→แม่ริม (ไม่แตะสินค้ากลุ่มตลาดสด/ผลิต เช่น สันคอหมู กระดูกข้อ ขาหมูตัดชิ้น อกไก่ติดหนัง; หน่อไม้ป้าบัว/เอ็นแก้วยังไม่มีซัพในทะเบียน)
- deployment ล่าสุดก่อนปล่อย = cd4077ba (ฐานเดียวกัน); ไม่มี schema เปลี่ยน; build สำเร็จครั้งแรก; hash server/src+client/src ใน container = worktree (`e8a7b11bdeda7b38`)
- ดูหน้าจอจริง (ผลิตสันกำแพง แผนกครัว ดูอย่างเดียว ไม่บันทึก): เบทาโกร (ไก่บ้านสด 2) / บาบาเบคอน / สุพร / สโตร์สันกำแพง / ชัยพัฒนาฟาร์ม; ภาพ `5-production.jpg`; ไก่บ้านสดค้าง 75 และ 62 วันยังอยู่ในคิว

- เจ้าของ: "ไก่บ้าน คือของ เบทาโก" → เลือกแบบที่ 1 (แก้หน้ารับของ ไม่แตะหน้าสั่งของ)
- กลุ่มรวม `config/receiving-split-suppliers.js` (12, 15, 16, 17, 18 = กลุ่ม "ซัพอื่น") แยกคิวตาม `products.supplier_master_id` เป็น key `pg:<กลุ่ม>:sm:<ซัพ>` ชื่อร้าน = ชื่อในทะเบียนซัพ; สินค้าที่ยังไม่ผูกซัพอยู่ใต้ชื่อกลุ่มเดิม; กลุ่มอื่นไม่เปลี่ยน
- ใบรับที่สร้างจากร้านที่แยกได้ทั้ง `product_group_id` และ `supplier_master_id` (ชื่อย่อในบิลเรียนรู้ต่อซัพจริง `sm:`); lead time ใช้ของร้าน ถ้าไม่มีใช้ของกลุ่ม; ติดตาม/แจ้งเตือนกลุ่มไม่บังคับรับครอบ key ใหม่
- แก้: `receiving-queue-policy.js`, `receiving-branch-policy.js`, `receiving-documents-helpers.js` (join `supplier_masters`), `receiving-followups.controller.js` (regex), `receiving-followups-store.js`, `receiving-push.js`, client `start-receiving.js`, `draft-reuse.js`, `Receiving.jsx`; เทสต์ใหม่ `server/tests/receiving-split-suppliers.test.mjs`, `client/tests/receiving-split-suppliers.test.mjs`
- fastcheck `market-queue-by-supplier` เต็ม 2 รอบผ่าน (client 878/878, pilot 55/55 ×2); ตัวอย่างในเครื่องด้วยข้อมูลจริงวันนี้แบบอ่านอย่างเดียว ภาพ SSD `reports/queue-by-supplier-demo-20261127/`
- จัดหน้า "รอรับ" ใหม่ตามเจ้าของ "ขอจัดใหม่หน่อย ui": การ์ดร้านบรรทัดเดียว (วงเลือก/✓, ชื่อร้านตัด บจก./หจก./จำกัด, ป้ายสถานะ + ค้าง N รายการ), ร้านที่เลือกเปิดรายการในการ์ดเดิม 3 แถว (ค้างเกิน 7 วันสีเหลือง), ปุ่ม "ไม่มีบิล"/"ตามของ" อยู่ในการ์ด; เอาประโยคแนะนำ, ข้อความไม่บังคับรับซ้ำทุกการ์ด (เหลือบรรทัดเดียว), กล่องชื่อร้านซ้ำ+ภาพประกอบ และ "รอนับของจริง" ทุกแถวออก; ปุ่มล่าง "สแกนบิล <ชื่อสั้น>" — เทสต์ที่ตรวจหน้าตาเดิมปรับตามสัญญาใหม่ (ยังคุม blind/เลือกอย่างเดียว/เป้า 64px/token spacing); fastcheck เต็ม 2 รอบ server 770/770, client 878/878, pilot 55/55; ภาพ `3-new-ui-dark.jpg`, `4-new-ui-light.jpg`
- ค้าง: ใบสั่งไก่บ้านสดค้าง 75/62 วัน; หน่อไม้ป้าบัว (ดอกบัวฟู้ดส์) และเอ็นแก้ว (นิวสตาร์) ยังไม่มีซัพในทะเบียน

## 2026-11-27 — ปุ่ม "รับสินค้า (ระบบใหม่)" แยกจากปุ่มเดิม ทุกแผนกเห็น — สถานะ: **Production 27 พ.ย. 2569 (deployment `cd4077ba-c4ca-4dbb-9309-4c57053c1f2e`, commit `afda3ef1`)**

- เจ้าของสั่ง "ขึ้นเลย"; fastcheck `market-receiving-new-button-20261127` เต็ม 2 รอบ server 766/766, client 876/876, pilot 55/55
- deploy ครั้งแรก `4ff9827e` FAILED ใน Docker build: `backend-safety.test.mjs` "Unable to deserialize cloned data" (อาการสุ่มเดิมของ test runner เหมือน 24 พ.ย.) → ปล่อยซ้ำ commit เดิม สำเร็จ `cd4077ba`
- runtime hash `server/src`+`client/src` ตรงกับ worktree (`c6109e7f14069a54…`), bundle `FunctionSelect-BXaaup5S.js` มีการ์ดใหม่, หน้าแรก 200; ไม่มี schema เปลี่ยน จึงไม่ได้สำรองฐานก่อนปล่อย

- เจ้าของสั่ง "เพิ่มปุ่มระบบใหม่แยก": หน้าเลือกฟังก์ชั่นแสดงการ์ด "รับสินค้า" เดิม (`/order/receive`) ตามเดิม และเพิ่มการ์ด "รับสินค้า (ระบบใหม่)" (`/receiving`) ถัดไป ทุกบทบาท/แผนก
- `client/src/pages/user/FunctionSelect.jsx`: ตอน `LEGACY_RECEIVING_PRIMARY = true` ใส่ทั้งสองการ์ด (false = ระยะที่ 1 เหลือการ์ดใหม่การ์ดเดียวเหมือนเดิม); คำอธิบายการ์ดใหม่ตัด "(แทนเมนูรับสินค้าเดิม)" ออก
- ไม่แตะ server, ตาราง, สวิตช์ `LEGACY_RECEIVING_WRITES_ENABLED`; ระบบใหม่มีอยู่ใน Production แล้ว (ตาราง `receiving_*`, `RECEIVING_OCR_MODEL`) แต่ไม่มีการเรียก `/api/receiving-*` ตั้งแต่ 24 พ.ย. เพราะไม่มีปุ่ม
- เทสต์ `client/tests/legacy-receiving-hidden.test.mjs` เปลี่ยนจาก "ซ่อนการ์ดใหม่" เป็น "สองการ์ด เดิมอยู่ก่อน"; เอกสาร `docs/receiving-rollout.md`

## 2026-11-24 — ปล่อย Production: สติกเกอร์/สแกนเบิก/จัดของ/สรุปการผลิต + แก้สต็อก A1–A7 + เปิดยอดสต็อกเป็น 0 — สถานะ: **Production (deployment `5c439cba-672f-4f7b-a2d0-c889100d8266`, commit `94c4a674`)**

- เจ้าของสั่ง "ขึ้น Production เลย" (+ เพิ่มหน้าสรุปการผลิตก่อนขึ้น); รวม `market/transform-print-fix-20261113` (a7957549) เข้า `market/integration-20261124` จาก `market/production-base` 9c24dc5d (= Production 0bf9f79f / 9516b460 ตรวจ hash runtime 486 ไฟล์ตรงก่อนปล่อย); conflict แค่ CHANGELOG; ปรับเทสต์ 2 จุดให้เข้ากับ INV-11 (เขียนสถานะสั้นเมื่อสรุปเขียนไม่ได้) และ ORD-10 (fake DB ตอบ query เส้นทางรับของ A4); fastcheck `integration-1124` server 766 ×2, client 876 ×2, pilot 55 ×2
- สำรองฐานก่อนปล่อย: `/Volumes/SSD Files/SOLAO/market-order-system/backups/pre-release-market-20261124T0915Z/railway-market-order.sql.gz` (519,326,030 bytes, sha256 0390308d…, gzip ok, จบครบ 16:26:40, 141 ตาราง; manifest.json)
- deploy ครั้งแรก `d79d06d2` FAILED ใน Docker build: `backend-safety.test.mjs` ล้มด้วย "Unable to deserialize cloned data" (อาการสุ่มของตัวรันเทสต์ Node; เทสต์อื่นผ่าน 745) → ปล่อยซ้ำ commit เดิมได้ `5c439cba` SUCCESS; hash `server/src`+`client/src` บน runtime ตรง 94c4a674 (510 ไฟล์); หน้า `/`, `/production/summary` 200, API ใหม่ 401 เมื่อไม่ login, log มีรอบ catch-up 01:15
- ตารางใหม่สร้างเองตอนใช้ครั้งแรก: `product_pack_sizes`, `production_packing_scans`, `production_packing_status`
- เปิดยอดสต็อกเป็น 0 (เจ้าของเลือก 13 พ.ย.): `railway ssh` → `node scripts/reset-stock-balances-to-zero.mjs` dry-run 3,373 คู่ (ไม่เป็น 0 3,259 คู่, บวกรวม 538,293.92, ลบรวม -424,191.16) → `--apply --at "2026-11-24 10:29:59"` (UTC = 17:29:59 น.) label `go-live-zero:20261124102959` ผล `nonzero_without_later_rows: 0`; ตรวจแยก: แถวรีเซ็ต 3,373 เวลาเดียวกัน, รายการหลังรีเซ็ต 13 (รับของจริงของสาขา) → ยอดไม่เป็น 0 13 คู่ รวม 509.90, ยอดคงเหลือ = แถวล่าสุดทุกคู่
- ยังค้าง: ขั้นตอนรับของเข้าสโตร์ (สโตร์จะติดลบอีก), B1/B2/B4–B11 จากรายงานตรวจ, สูตร "ขาด" ในหน้าสรุปไม่นับของในคลัง, เรื่องสิทธิ์/เข้าระบบที่เจ้าของพักไว้

## 2026-11-24 — หน้าสรุปการผลิต (`/production/summary`) — สถานะ: **Production 24 พ.ย. 2569 (deployment `5c439cba-672f-4f7b-a2d0-c889100d8266`, commit `94c4a674`)**

- เจ้าของขอ "หน้าสรุปการผลิตสำหรับวันนี้" เลือกแบบ สั่ง / ผลิต / ขาด / จัดแล้ว: ต่อสินค้า สั่ง = ใบสั่งสาขาวันนั้น (ชุดเดียวกับหน้าจัดของ ซ่อนสาขาส่วนกลาง), ผลิต = รับเข้าจากการแปรรูปวันนั้นตามเวลาไทย, ขาด = สั่ง − ผลิต, จัดแล้ว = สแกน/กดในหน้าจัดของ; ใต้ตารางมีวัตถุดิบที่ใช้วันนั้น (แถวตัดวัตถุดิบของการแปรรูปชุดเดียวกัน); ขอบเขตกลุ่มสินค้าเหมือนหน้าจัดของ (ไม่มีกลุ่ม = ไม่เห็นอะไร); โหลดใหม่ทุก 1 นาที/เมื่อกลับมาที่หน้า; เมนู "สรุปการผลิต" สิทธิ์เดียวกับ "จัดของส่งสาขา"
- API `GET /api/production/packing/summary?date=` (`server/src/models/production-summary.model.js`)
- ลอง SQL จริงบนสำเนาฐาน SSD วันที่ 9 พ.ย.: 0.27 วิ 56 สินค้า วัตถุดิบ 4 รายการ; ภาพหน้าจอมือถือ 375 px ปกติ
- ข้อควรรู้: ครัวกลางบันทึกแปรรูปวันละ ~10–17 สินค้า แต่สาขาสั่ง ~56 สินค้า ของที่ผลิตเป็นล็อตไว้ก่อนหรือซื้อมาจะขึ้น "ขาด" ทั้งที่มีในคลัง จนกว่าจะบันทึกผลิตทุกรายการ หรือเปลี่ยนสูตรเป็น สั่ง − (ผลิต + คงเหลือ) เมื่อยอดสต็อกเชื่อถือได้

## 2026-11-24 — เครื่องยิงบาร์โค้ดบนแป้นพิมพ์ภาษาไทย — สถานะ: **Production 24 พ.ย. 2569 (deployment `5c439cba-672f-4f7b-a2d0-c889100d8266`, commit `94c4a674`)**

- พิมพ์สติกเกอร์ทดสอบ 3 ดวงเข้า `LABEL__9X00` (72×50 มม., ดวงปกติ + แพ็คไก่ย่าง ถุง 1/2, 2/2; `reports/sticker-test-20261124/`) เจ้าของยิงดวง `0014 6291 0002` บน Mac ที่ตั้งแป้นไทย ได้ข้อความ "จจๅภุ/ตๅจจจ/" = ตัวเลขถูกต้องแต่ออกเป็นตัวไทยตามตำแหน่งแป้นเกษมณี → หน้าเบิก/จัดของเดิมรับเฉพาะ 0–9 จะอ่านไม่ได้
- ใหม่ `client/src/components/scan/scanCode.js`: `normalizeScanCode` แปลงแถวตัวเลขแป้นเกษมณี (ๅ / - ภ ถ ุ ึ ค ต จ) และเลขไทย ๐–๙ เป็นตัวเลข (ตาราง / - ใช้เฉพาะเมื่อข้อความมีตัวไทย), `keyEventToDigit` ใช้ `event.code` (Digit/Numpad) ก่อนซึ่งไม่ขึ้นกับภาษาแป้น; ใช้ในช่องสแกนหน้าเบิก/จัดของ และตัวฟังเครื่องยิง (หน้าเบิก + `useWedgeScanner`)
- เทสต์ใน `client/tests/production-transform-print.test.mjs`; fastcheck server 755 ×2, client 876 ×2, pilot 55 ×2

## 2026-11-14 — ปล่อย Production: INV-11 + ORD-10 — สถานะ: **Production (deployment `0bf9f79f-9c3b-4ae4-a69f-3ea0ccdf01ee`, commit `9516b460`)**

- รวม `market/sales-sync-status-fix-20261114` (`3d790ad0`) และ `market/receiving-deadlock-retry-20261114` (`90efe54e`) บน `market/integration-20261114` จากฐาน `0d66235c`; conflict เดียวคือ CHANGELOG (เก็บทั้งสองหัวข้อ)
- เทสต์ SSD หลังรวม: fastcheck `market-integration-20261114` เต็ม 2 รอบ server 742/742, client 857/857, pilot 55/55 (`FASTCHECK OK 9516b460`)
- สำรองก่อนปล่อย: `/Volumes/SSD Files/SOLAO/market-order-system/backups/pre-release-market-20261114T0707Z/` (dump เต็ม schema `railway`, มี manifest; ยังไม่ทดสอบ restore) รอบนี้ไม่มีการเปลี่ยน schema
- ปล่อยด้วย `railway up` จาก worktree สะอาด 14 พ.ย. 2569 14:16 น.; predeploy 45/45; ตรวจ sha256 ไฟล์ runtime 5 ไฟล์ (`syncJob.js`, `deadlock-retry.js`, `order.model.js`, `orders.controller.js`, `server.js`) ตรง commit; `/health/db` 200, ไม่มี 5xx/error log หลังขึ้น
- ยืนยัน INV-11 แล้ว (ตรวจ 15 พ.ย. 2569): รอบ 23:30 น. 14 พ.ย. รันครั้งเดียว สถานะ `success` (643 ตัวอักษร, ตัด 192 รายการ), ไม่มี retry/`Sales sync failed`; ไม่มี 5xx ตั้งแต่ปล่อย; บันทึกรับของ 221 ครั้งไม่มีแจ้งเตือนล้มเหลว. ยังไม่ยืนยันด้วยงานจริง: ORD-10 จะเห็นผลเมื่อเกิด deadlock ครั้งถัดไป (ดู log `[deadlock retry]`)
- เจ้าของสั่งปิดแจ้งเตือนรับของขาด/เกิน (Discord webhook ตายตั้งแต่ 26 มี.ค. 2569): ล้าง `system_settings.discord_receiving_webhook_url` ใน Production 14 พ.ย. 13:42 น. ไม่ได้ลบโค้ด
- ข้อควรระวัง: Railway แจ้งว่า `railway.json` (healthcheck/preDeployCommand) จะเลิกใช้ 1 ธ.ค. 2569 ต้องย้ายเป็น `.railway/railway.ts` ก่อนวันนั้น

## 2026-11-14 — ตัดสต็อกขายอัตโนมัติสำเร็จแต่ขึ้น "ไม่สำเร็จ" ทุกเช้า (INV-11) — สถานะ: **Production 14 พ.ย. 2569 (deployment `0bf9f79f`, commit รวม `9516b460`; เดิม branch `market/sales-sync-status-fix-20261114` จาก `market/production-base` 0d66235c)**

- สาเหตุ: `server/src/cron/syncJob.js` เก็บผลซิงค์ทั้งก้อน (`last_result` มีเมนูไม่มีสูตรเป็นพันแถว) ลง `system_settings.setting_value` (TEXT 64KB) ใน try เดียวกับการตัดสต็อก ตั้งแต่ 4 พ.ย. 2569 เกินขนาด → `ER_DATA_TOO_LONG` → บันทึกเป็น `pending` → retry ทุก 30 นาทีถึง 06:00 (รวม 14 รอบ/คืน) และเช้าขึ้น `failed_window` `failure_count: 14` ทั้งที่ตัดสต็อกถูกแล้ว (sync ข้าม `reference_id` ที่มีแล้ว จึงไม่ตัดซ้ำ)
- แก้: เก็บเฉพาะสรุป (`summarizeSyncResult`: ตัวเลข + ชื่อเมนูไม่มีสูตรไม่เกิน 5 ชื่อ ชื่อละไม่เกิน 60 ตัวอักษร) และเขียนสถานะผ่าน `writeStatusSafely` ที่ไม่โยน error; ถ้าเขียนสถานะสำเร็จไม่ได้ ลองเขียนสถานะ success แบบไม่มีสรุปอีกครั้ง และยังถือว่าซิงค์สำเร็จ ไม่ retry; ซิงค์ล้มจริงยังเป็น `pending` / `failed_window` เหมือนเดิม
- ยกโค้ดจากชุด A2 ของ commit `4e885293` (ยังไม่ปล่อย) แบบตรงตัว ยกเว้นรอบ catch-up 01:15 ซึ่งเป็นงานแยก ไม่รวมในงานนี้
- ผู้อ่านสถานะ: `inventory.controller.js` ส่งต่อ `sales_sync_status` ให้ `InventoryDashboard.jsx` ซึ่งอ่านแค่ `state` / `target_date` ไม่มีใครอ่าน `last_result` จึงไม่กระทบ
- เทสต์: `server/tests/sales-sync-status.test.mjs` (จำลองคอลัมน์ TEXT 64KB, เขียนสถานะพลาด, ซิงค์ล้มจริง) ผ่าน fastcheck `sync-status-fix` (log บน SSD `reports/fastcheck/sync-status-fix/`)
- ปล่อยแล้ว 14 พ.ย. 2569 (ดูหัวข้อปล่อย Production ด้านบน); สถานะเดิมใน Production จะถูกเขียนทับเองเมื่อซิงค์รอบถัดไปสำเร็จ

## 2026-11-14 — บันทึกรับของ (หน้าเดิม) ตอบ 500 เพราะ MySQL deadlock (ORD-10) — สถานะ: **Production 14 พ.ย. 2569 (deployment `0bf9f79f`, commit รวม `9516b460`; เดิม branch `market/receiving-deadlock-retry-20261114`)**

- อาการ (log Production `0d66235c`): `PUT /api/orders/receiving` ตอบ 500 `ER_LOCK_DEADLOCK` 3 ครั้งใน 10 วัน (7 พ.ย. 09:51, 10 พ.ย. 10:52 และ 19:03) ที่ SELECT … FOR UPDATE ใน `updateOrderItemReceivingWithInventory` ผู้ใช้ต้องกดบันทึกซ้ำ
- เพิ่ม `server/src/utils/deadlock-retry.js`: ลองทั้ง transaction ใหม่เมื่อเจอ 1213 สูงสุด 3 รอบ รอสั้นแบบสุ่ม (~20–60 / 40–120 ms) error อื่นโยนทันที ครบรอบแล้วโยน deadlock ตัวสุดท้าย; ไม่รวม lock wait timeout (1205) เพราะรอรอบละ ~50 วินาทีและไม่ใช่วงล็อก
- ครอบที่ขอบ export ของ `order.model.js` (ชื่อเดิม ภายในเปลี่ยนเป็น `…Once`): `updateReceivingItems` (ทั้ง mine และ branch), `autoReceivePendingItemsForNextDay` (cron), `bulkReceiveByDepartments`, `createManualReceivingItem` — ทุกรอบขอ connection ใหม่ BEGIN อ่านแถวใหม่ FOR UPDATE และ rollback เต็มก่อนลองใหม่ จึงคิด delta สต็อกใหม่ไม่ลงซ้ำ; แจ้งเตือนรับของ/response อยู่ที่ controller หลังสำเร็จครั้งเดียว ไม่ได้แก้ `updateOrderItemReceivingWithInventory` และ controller
- ยังไม่แก้ต้นเหตุลำดับล็อก (SELECT ที่ join หลายตารางล็อก products/branches ด้วย และวนตามลำดับใน request) และยังไม่ครอบ confirm/void ของเอกสารรับสินค้าใหม่ (`receiving-documents-settlement.js`)
- เทสต์ SSD: fastcheck `receiving-deadlock` เต็ม 2 รอบ (ผล/ log: `/Volumes/SSD Files/SOLAO/market-order-system/reports/fastcheck/receiving-deadlock/`); เทสต์ใหม่ `server/tests/receiving-deadlock-retry.test.mjs` (helper + controller→model จริงบนฐานจำลอง: deadlock รอบแรกแล้วสำเร็จ = commit 1 ครั้ง ลงสต็อกครั้งเดียว แจ้งเตือน 1 ครั้ง); ไม่ได้ทดสอบกับ MySQL จริง
## 2026-11-13 — เปิดยอดสต็อกวันแรก: ตั้งทุกคู่เป็น 0 — สถานะ: **Production 24 พ.ย. 2569 (deployment `5c439cba-672f-4f7b-a2d0-c889100d8266`, commit `94c4a674`)**

- เจ้าของเลือก "ตั้งเป็น 0 ก่อน" (แทนนับทุกแผนก) — สคริปต์ `server/scripts/reset-stock-balances-to-zero.mjs` (dry-run เป็นค่าเริ่มต้น, `--apply`, `--at "YYYY-MM-DD HH:mm:ss"` UTC ห้ามอนาคต, `--report`)
- ไม่ลบประวัติ: เพิ่มแถว `transaction_type='initial'`, `reference_type='stock_reset'`, `reference_id='go-live-zero:<เวลา>'` ยอดหลัง 0 ทุกคู่ (ทุกคู่ที่มีประวัติ + ยอดค้างที่ไม่มีประวัติ) ณ เวลาเดียวกัน แล้ว reflow ทีละ 50 คู่; รันซ้ำด้วย `--at` เดิมข้ามคู่ที่ทำแล้ว; จบแล้วตรวจว่าคู่ที่ไม่มีรายการหลังเวลารีเซ็ตเป็น 0 ทุกคู่
- ต้อง deploy commit 4e885293 (A5: initial เป็นยอดสัมบูรณ์) ก่อนรัน สคริปต์เช็คเองและไม่ยอมรันถ้าโค้ดยังไม่ใช่
- ลองบนสำเนาตาราง ledger แยก schema `market_reset_test` (SSD): dry-run 3,346 คู่ ยอดบวกรวม 520,486.63 ติดลบรวม -389,490.60 → apply 28 วิ เหลือ 0 ทุกคู่; รันซ้ำข้าม 3,346; บิลขายย้อนเวลาก่อนรีเซ็ตแทรกแล้วยังเป็น 0; รับ 12 หลังรีเซ็ต = 12; ยอดก่อน/หลังต่อกันทุกแถวและยอดคงเหลือตรง ledger ทุกคู่ (`tmp/stock-fixes-verify/after-reset.mjs`, รายงาน `reports/stock-audit-20261113/reset-zero-*.json`)

## 2026-11-13 — แก้บั๊กสต็อกก่อนเริ่มใช้จริง (A1–A7 + B3) — สถานะ: **Production 24 พ.ย. 2569 (deployment `5c439cba-672f-4f7b-a2d0-c889100d8266`, commit `94c4a674`)**

ที่มา: ตรวจบั๊กระบบสต็อกแบบละเอียด (`/Volumes/SSD Files/SOLAO/market-order-system/reports/stock-audit-20261113/REPORT.md`) เจ้าของสั่ง "แก้เลย" (เรื่องสิทธิ์/เข้าระบบพักไว้ก่อน)

- A1 แปรรูป: วัตถุดิบที่จะตัดเกินยอดที่มี (มักกรอกผิดหน่วย เช่น น้ำส้มสายชู -1,200 แกลลอน 28 ต.ค.) → server ตอบ 409 `INGREDIENT_OVER_STOCK` พร้อม ชื่อ/ต้องใช้/มี/หน่วย และไม่บันทึกอะไร; หน้าแปรรูปถาม "วัตถุดิบไม่พอ - คอหมูย่าง: ใช้ 1,200 กก. / มี 329.4 กก. หน่วยถูกต้อง บันทึกต่อ?" ยืนยันแล้วส่งซ้ำด้วย `confirm_over_stock: true` (ตัดติดลบได้), ยกเลิกแล้วรายการยังอยู่ในฟอร์ม; ตัด alert "ตัดติดลบให้แล้ว" หลังบันทึกออก
- B3 แปรรูป: วันที่อนาคตถูกปฏิเสธ (400 "วันที่แปรรูปต้องไม่เกินวันนี้") ช่องวันที่ `max` = วันนี้ (ไทย)
- A2 ซิงค์ขาย: เดิมเก็บผลซิงค์ทั้งก้อน (เมนูไม่มีสูตรเป็นพันแถว) ลง `system_settings` เกิน TEXT 64KB ใน try เดียวกับการตัด → ตัดสำเร็จแต่ถูกนับว่าล้ม retry 14 ครั้ง/วัน; ตอนนี้เก็บแค่ตัวเลขสรุป (+ชื่อเมนูไม่มีสูตร 5 ชื่อ) และเขียนสถานะพลาดไม่ทำให้ซิงค์ล้ม; เพิ่มรอบดึงวันก่อนซ้ำ 01:15 (`SALES_SYNC_CATCHUP_CRON`) เฉพาะเมื่อรอบ 23:30 สำเร็จ เพื่อเก็บบิล 23:30–24:00 (เดิมได้จาก retry ที่เกิดเพราะบั๊กนี้เท่านั้น)
- A3 ซิงค์ขาย: กันซิงค์ 2 รอบพร้อมกัน (ปุ่มกดเอง + cron / หลาย instance) ด้วย `GET_LOCK('recipe_sale_sync:<db>')` ก่อนเริ่ม transaction (รอ 120 วิ ไม่ได้ → 409)
- A6 ซิงค์ขาย: แผนกที่ถูกตัด = แผนกแรกที่ผูกสินค้านั้น (รายการนับ apply ก่อนสุด) แทนแผนกที่ id น้อยสุด; เช็คบิลที่ตัดแล้วแบบไม่ดูแผนก (reference_id เดิม ตัด `:deptN` ตอนเทียบ) → แผนกใหม่เริ่มนับ/ซิงค์วันเดิมซ้ำ ไม่ตัดซ้ำจากอีกแผนก
- A4 รับของ: แก้/ยกเลิกจำนวนรับ ย้อนที่แผนกเดิมที่ลงสต็อกไว้ (และต้นทางโอนเดิม) จากแถว `order_receiving` แรกของ order item แทนแผนกปัจจุบันของคนสั่ง/mapping ปัจจุบัน; ลดจำนวนรับของรายการที่ไม่เคยลงสต็อก → ไม่สร้างยอดติดลบลอย
- A5 ยอดตั้งต้น: แถว `initial` เป็นยอดสัมบูรณ์ใน reflow (เหมือนการนับ) และ `setInitialBalance` reflow หลังบันทึก → ซิงค์ขายย้อนเวลาแทรกก่อนเวลาตั้งไม่ทำให้ยอดเพี้ยน
- A7 นับสต็อก: เวลานับที่ลง ledger = เวลากรอกครั้งแรก (`stock_checks.created_at`) บีบให้อยู่ในวันที่นับ (กรอกย้อนหลัง → 23:59:59 ของวันนั้น) แทน `updated_at` ที่ขยับทุกครั้งที่บันทึกฟอร์ม/แก้ตัวเลข; รายงานส่วนต่างใช้สูตรเดียวกัน
- เทสต์: `server/tests/stock-golive-fixes.test.mjs`, เพิ่มใน `order-safety` (A4), `backend-simplification` (A2), client `production-transform-print` (ข้อความ A1); fastcheck `transform-print` server 753 ×2, client 875 ×2, pilot 55 ×2
- ลองกับ MySQL จริงบนสำเนาฐาน SSD (ClickHouse ปลอมในสคริปต์ `tmp/stock-fixes-verify/verify.mjs`): ซิงค์พร้อมกัน 2 รอบ applied 1/0, แผนกใหม่ id ต่ำกว่าเริ่มนับ → ไม่ตัดซ้ำ บิลใหม่ยังตัดแผนกเดิม, ตั้งยอด 10 + ขายย้อนเวลา → ยังเป็น 10, แก้ยอดนับแล้วกดใช้ใหม่ → เวลานับเดิม, แปรรูปเกินยอด → 409 ไม่มีแถว / ยืนยันแล้วบันทึก, วันที่พรุ่งนี้ → 400, ลดรับของหลังคนสั่งย้ายแผนก (ใน transaction แล้ว rollback) → ย้อนแผนกเดิม+สโตร์เดิม; หน้าแปรรูปในเบราว์เซอร์: กล่องยืนยันขึ้นถูก ยกเลิกแล้วไม่บันทึก

## 2026-11-13 — หน้าแปรรูป: วันที่บนสติกเกอร์ / พิมพ์บนมือถือ / บันทึกซ้ำ — สถานะ: **Production 24 พ.ย. 2569 (deployment `5c439cba-672f-4f7b-a2d0-c889100d8266`, commit `94c4a674`)**

- PRD-01: วันที่แปรรูปและวันที่ประวัติตั้งต้นใช้วันไทย (`bangkokDate`) เดิมใช้ UTC ก่อน 07:00 น. ได้เมื่อวาน
- PRD-02: บันทึกหลายรายการแล้วพังกลางทาง ตัดรายการที่บันทึกแล้วออกจากฟอร์ม แสดงสรุป/ปุ่มพิมพ์ของที่บันทึกแล้ว และแจ้งรายการที่ไม่สำเร็จ กันกดบันทึกซ้ำแล้วรับเข้าซ้ำ
- PRD-03: วันที่บนสติกเกอร์ใช้วันไทย (ของที่ทำ 00:00–07:00 น. เคยเป็นวันก่อนหน้า)
- PRD-04: ไม่ปิดหน้าต่างพิมพ์ทันทีหลัง `print()`; คอมปิดเองหลัง `afterprint`, มือถือ/แท็บเล็ตมีปุ่ม "พิมพ์" / "ปิด" (ซ่อนตอนพิมพ์)
- ย้ายโค้ดสร้าง/พิมพ์สติกเกอร์ไป `client/src/pages/production/transformStickerPrint.js` (เนื้อเดิม) เพื่อทดสอบได้; เทสต์ใหม่ `client/tests/production-transform-print.test.mjs`
- ตรวจหน้าตาสติกเกอร์ 3x2 ในเบราว์เซอร์จากสำเนาบน SSD (ปิด server แล้ว); เทสต์ fastcheck `transform-print` (logs: `/Volumes/SSD Files/SOLAO/market-order-system/reports/fastcheck/transform-print/`)
- PRD-07: ปุ่มพิมพ์ทั้งสองจุดเปลี่ยนจาก 3x2 นิ้ว (76.2×50.8 มม.) เป็นขนาดสติกเกอร์จริง 72×50 มม. แนวนอน (เจ้าของแจ้งว่าออกจากเครื่องด้านกว้าง) ป้ายปุ่มเหลือ "พิมพ์สติกเกอร์"; วัดในเบราว์เซอร์แล้ว ชื่อยาว 2 บรรทัดไม่ล้น บรรทัดล็อตเหลือขอบ 0.9 มม.
- พิมพ์ทดสอบจริง 1 ดวงจาก Mac เข้า `LABEL__9X00` (USB) ด้วย PDF จากโค้ดนี้ ขนาด 72×50 มม. + `PageSize=Custom.72x50mm` (ไดรเวอร์ค่าเริ่มต้นเป็น 100×150 มม. ซึ่งไม่ตรงสติกเกอร์); PDF/ภาพ: `/Volumes/SSD Files/SOLAO/market-order-system/reports/transform-print-20261113/`
- ดวงทดสอบแรก (ขอบ 2.2 มม.) ภาพเลื่อนข้างหนึ่ง ~2 มม. ตัวหนังสือฝั่งซ้ายโดนตัด → ขอบซ้าย/ขวาของ 72x50 เป็น 4 มม. แล้วพิมพ์ดวงที่ 2 (`sticker-72x50-test2.pdf`)
- ออกแบบสติกเกอร์ใหม่ให้สแกนง่าย (เจ้าของสั่ง): บาร์โค้ด/QR ใช้รหัสเดียวกัน = ตัวเลข 12 หลักท้ายของเลขอ้างอิงการแปรรูป (`PRD-<ms>`; ไม่มีเลขอ้างอิง → รหัสสินค้า+YYMMDD) แทน `PK001-261113-xxxxxx` และ QR ข้อความยาว; บาร์โค้ด CODE128 ชุด C แท่ง 4 จุด (0.5 มม.) กว้าง 60.5 มม. รวม quiet zone สูง 11 มม.; QR 21×21 ช่องละ 7 จุด 18.4 มม.; วาด SVG เองตามจุดเต็ม 203 dpi, ไม่ใช้ scale(0.98), ตัดกรอบ/เลขล็อตแยก (เลขใต้บาร์โค้ดคือรหัสล็อต)
- ตรวจถอดรหัสภาพ 8 จุด/มม. ด้วย BarcodeDetector ของ Chrome: อ่านได้ทั้งบาร์โค้ดและ QR รวมตอนย่อเหลือ 1/4 และเบลอ; พิมพ์จริงดวงที่ 3 (`sticker-72x50-v2.pdf`, ภาพ `sticker-v2-203dpi.png`)
- สแกนสติกเกอร์ตอนเบิก (`/withdraw`): รหัสสติกเกอร์เปลี่ยนเป็น id รายการรับเข้าจากการแปรรูป 8 หลัก + ลำดับดวง 4 หลัก (ไม่ซ้ำทุกดวง) แทนเลขอ้างอิง; API ใหม่ `GET /api/withdraw/sticker/:code` (สิทธิ์เดียวกับหน้าเบิก, เฉพาะแถว `reference_type='production_transform'` และ `quantity>0`) คืนสินค้าและจำนวนต่อดวง (จำนวนเต็ม = ดวงละ 1, ทศนิยม = ทั้งก้อน); หน้าเบิกรับได้ 3 ทาง: ช่องสแกน, เครื่องยิงบาร์โค้ดแบบคีย์บอร์ด (ตัวเลขรัว ≤100 ms + Enter รับได้แม้ไม่ได้แตะช่อง), กล้องมือถือ (`CameraScanner`: BarcodeDetector ในตัว ถ้าไม่มีโหลด `@zxing/browser` แยก chunk `zxing` เฉพาะตอนเปิดกล้อง); กันดวงเดิมซ้ำในใบเดียวกัน (ยังไม่กันข้ามใบเบิก — ต้องเก็บรหัสที่สแกนลงฐาน)
- ทดลองในเครื่อง: กู้ backup `pre-release-0d66235c-20261110T084058Z` ลง MySQL 9.5 ชั่วคราวบน SSD (`previews/withdraw-scan-20261113`, 141 ตาราง), ลบ token LINE/webhook Discord/อุปกรณ์ push ออกจากสำเนา, ปิดงานเบื้องหลัง; ทดสอบ API (ok/400/404/401), หน้าเบิก: ช่องสแกน, ดวงซ้ำ, เครื่องยิงแบบคีย์บอร์ด, กล้องทั้งทาง BarcodeDetector และ zxing (ป้อนภาพสติกเกอร์แทนกล้อง)
- ปรับการแจ้งผลสแกน (เจ้าของ: "ยังไม่รู้สึกว่าสแกนแล้ว"): เสียง (สำเร็จ ติ๊ด-ติ๊ด สูง / ซ้ำ ตึ๊ด / ผิด ตื๊ดต่ำยาว) + สั่น (Android), แถบผลใหญ่ลอยบนสุดของจอ (portal ไป body; สำเร็จหาย 2.5 วิ, ผิด 4.5 วิ + สั่นซ้ายขวา) บอกชื่อสินค้า "+1 ก.ล. · รวม 2 ก.ล.", สรุป "สแกนแล้ว N ดวง" + รายการรวมต่อสินค้าใต้ช่องสแกน; หน้ากล้องใหม่: ตัวนับดวง, แสงวาบตามสีผล, การ์ดผลล่าสุด, รายการที่สแกน, ปุ่ม "เสร็จ"; ถือกล้องค้างดวงเดิมไม่เตือนซ้ำ; ข้อความผิดพลาดแยก ไม่พบสติกเกอร์ / ไม่ใช่สติกเกอร์แปรรูป / เบิกจากแผนกนี้ไม่ได้; ภาพ `reports/transform-print-20261113/scan-ui-*.jpg`
- หน้าใหม่ "จัดของส่งสาขา" (`/production/packing`): เลือกวัน → สาขา (รายการเดียวกับใบส่งสินค้าในหน้าคำสั่งซื้อ รวมต่อสาขา/สินค้า ซ่อนสาขาส่วนกลาง) → สแกนสติกเกอร์ (ช่อง/เครื่องยิง/กล้อง) ผล: ตรงใบสั่ง / เกินที่สั่ง (ไม่บันทึก) / สแกนดวงนี้แล้ว (บอกสาขาที่ดวงนั้นไปแล้ว) / ไม่มีในใบสั่ง / ไม่พบ; กด +/− เองได้ (เกินได้ ติดลบไม่ได้), ลบรายการที่จัด, "จัดเสร็จ" (ถามยืนยันถ้ายังขาด) และ "แก้ไข" เปิดใหม่; บรรทัดเรียงคงที่ตามชื่อ ไม่ย้ายเมื่อครบ เลื่อนไปบรรทัดที่สแกน; ทดสอบกับใบสั่งจริง 10 พ.ย. (คันคลอง 44 รายการ, สันกำแพง 28) บนสำเนาฐาน; ยังไม่กันสแกนพร้อมกันหลายเครื่องให้เกินที่สั่งได้ (ตรวจทีละคำขอ ไม่ล็อก)
- แก้กล้องแจ้งผลรัว (เจ้าของลองบน iPhone: "ขึ้นแบบรัวๆ"): สติกเกอร์เป็นม้วน กล้องเห็นหลายดวงแล้วสลับ A,B ทุกเฟรม (เดิมกันซ้ำแค่ดวงติดกัน) → `cameraScanGate.js`: ดวงที่ยังอยู่ในภาพไม่ส่งซ้ำจนหายจากภาพ >2.5 วิ, เว้นระยะระหว่างผล ≥0.9 วิ, หลายดวงเลือกดวงใกล้กลางภาพ และไม่นับดวงที่จุดกลางอยู่นอก 70% กลางภาพ (ทั้ง BarcodeDetector และ zxing); ลองกล้องปลอม 2 ดวงในภาพ 7–8 วิ ส่งตรวจ 1 ครั้งทั้งสองทาง
- หน้าจัดของเร็วขึ้น (เจ้าของ: "กดจิ้มช้า"): กด +/− ตัวเลขเปลี่ยนทันที ไม่ล็อกปุ่ม รวมการกดต่อสินค้าแล้วส่งครั้งเดียวหลังหยุดแตะ 0.35 วิ, สแกนแล้วอัปเดตบรรทัดจากผลทันทีไม่โหลดทั้งหน้า (ประวัติโหลดตามหลัง 1.5 วิ), ส่งที่ค้างก่อน "จัดเสร็จ"/ออกจากสาขา, ปุ่มใหญ่ขึ้น + `touch-manipulation` กัน iOS ซูมตอนแตะรัว; server จำรายการใบสั่งของวัน 15 วิ (adjust จาก ~130 ms เหลือ ~2 ms ในเครื่อง); ลองแตะ + 10 ครั้ง: จอขึ้น 10/10 ใน 0.05 วิ ส่ง 1 คำขอ +10
- แพ็ค (เจ้าของ: "ผลิตไก่ย่าง 1 ถุงได้ 5 ตัว", ต้องตั้งค่าก่อน): ตารางใหม่ `product_pack_sizes` (product_id, pack_size, pack_unit_label) + `GET/PUT /api/production/pack-sizes` (อ่าน: ทุกคน, แก้: ฝ่ายผลิต/ผู้ดูแล), แท็บ "ตั้งค่าแพ็ค" ในหน้าแปรรูป; สินค้าที่ตั้งไว้พิมพ์สติกเกอร์ 1 ดวงต่อแพ็ค ดวงสุดท้ายนับเศษ (101 ตัว ถุงละ 5 = 21 ดวง: 20×5 + 1) บนสติกเกอร์ "5 ตัว · ถุง 1/21"; สแกน (เบิก/จัดของ) นับตามแพ็คของดวงนั้น; หน้าจัดของบอก "40 / 40 ตัว · 8/8 ถุง"; สูตรเดียวกัน client/server (เทสต์เทียบ); ลองจริง: คันคลองสั่ง 40 สแกน 8 ถุง = 40/40 ถุงที่ 9 เกิน, ถุงเศษ 1 ตัว; ข้อควรรู้: เปลี่ยนค่าแพ็คหลังพิมพ์ สติกเกอร์เก่าจะนับตามค่าใหม่
- แท็บตั้งค่าแพ็ค: สินค้าที่ยังไม่ตั้งไม่เติม "ถุง" ให้ทุกบรรทัดอีก (เจ้าของถาม "ทำไมทุกอันขึ้นต้นด้วยถุง") แสดงแค่ปุ่ม "ตั้งแพ็ค" กดแล้วจึงมีช่องกรอก
- ยังค้าง: ยังไม่ได้ลองผ่านหน้าเว็บจริง/มือถือ; ตอนพิมพ์จากเบราว์เซอร์ต้องเลือกกระดาษ 72×50 มม., ขอบไม่มี, มาตราส่วน 100%; PRD-05, PRD-06 ใน `docs/modules/inventory.md`

## 2026-11-10 — หน้ายอดขาย (/sales-dashboard) ยอดรายวันไม่ตรงแอป POS — สถานะ: **Local (branch `market/sales-dashboard-tz-20261110`) ยังไม่ deploy**

- สาเหตุหลัก: ClickHouse POS ตั้ง timezone เป็น Asia/Bangkok อยู่แล้ว แต่รายงานใช้ `toDate(addHours(docdatetime, 7))` บิลหลัง 17:00 จึงไปตกวันถัดไป ต.ค. 2569 ผิดทุกวันทั้งสองสาขา (สันกำแพงทั้งเดือน −10,643.40, คันคลอง −32,714.30) และกราฟรายชั่วโมงขึ้น 17:00–04:00
- แก้ `reports.controller.js`: วัน/ชั่วโมง/วันในสัปดาห์ใช้ `toTimeZone(d.docdatetime, 'Asia/Bangkok')` แบบ general-cashflow; ยอดระดับบิลอ่านจาก `doc FINAL` หัวบิลอย่างเดียว (ไม่ join รายการ); สาขาใช้ guidbranch→branchid; รายการเมนู DISTINCT กันแถว docdetail ซ้ำ + productbarcode FINAL; เมนูไม่มีกลุ่มแสดงเป็น "ยังไม่จัดกลุ่ม"; เมนูช่วงก่อนหน้าดึงครบ 2000 รายการ
- แก้ `SalesReport.jsx` + `client/src/utils/salesReportDates.js`: ไม่ซ่อนเมนูที่ไม่มีกลุ่มอีก (ต.ค. ทุกสาขาเคยหาย 233 เมนู 1,308,917 บาท), ปุ่มวันที่ใช้วันไทยไม่ขึ้นกับเครื่อง, "3 เดือนย้อนหลัง" = 3 เดือนเต็ม (เดิมได้ 2 เดือน), ป้ายสั้น "วันนี้ยังขายไม่จบวัน" / "ค้นหาเฉพาะเมนู" / "ยอดเมนูก่อนหักส่วนลดท้ายบิล", เมนูใหม่/หายไปเทียบกับเมนูทั้งชุด
- ชุดแก้หน้ายอดขาย 5 ก.ย. 2569 (deploy แบบ overlay ไม่เคย merge อยู่แค่ Codex snapshot `b5db53cf`) หายจาก Production ตั้งแต่ release 6 ต.ค.; งานนี้แก้ตรงบนฐาน production ปัจจุบัน ไม่ได้ยกชุด menu-identity/SalesOverview ของ ก.ย. กลับมา
- ตรวจกับข้อมูลจริง (อ่านอย่างเดียว ClickHouse readonly=1) ต.ค. 2569: ทั้งสองสาขาและรวมทุกสาขา ตรงยอด POS ทุกวัน 31/31 ทั้งยอดและจำนวนบิล, สันกำแพงตรงภาพแอป POS ของเจ้าของ 31/31; daily/hourly/weekday/bill-dist/by-branch รวมได้เท่ายอดบิล 5,447,726.47; เมนู = กลุ่ม 5,483,114 (ก่อนส่วนลดท้ายบิล)
- เทสต์ SSD: fastcheck `sales-tz` (ผลอยู่ใน reports/fastcheck/sales-tz); ESLint ของ SalesReport.jsx เท่าเดิมกับ production (5 errors/2 warnings เดิม ไม่เพิ่ม); preview หน้าเว็บจริงอ่านอย่างเดียวบน 127.0.0.1:8000 ปิดแล้ว
- หลักฐาน: `/Volumes/SSD Files/SOLAO/market-order-system/reports/sales-dashboard-bugcheck-20261110.md`, `runs/sales-dashboard-bugcheck-20261110/verify-new.json`
- ยังค้าง: จุดอื่นที่ยังใช้ `addHours(docdatetime, CLICKHOUSE_TZ_OFFSET)` (discord, line-chatbot, ai, inventory, recipe; hrms-sales ใช้ orderdatetime) ยังไม่แก้; `/api/public/reports/sales` เปิดไม่ต้องล็อกอินเหมือนเดิม (รอเจ้าของตัดสิน)

## 2026-11-04 — แก้ HOLD และลดความซ้ำซ้อน — สถานะ: **Local candidate; ยังไม่ deploy/push**

- ต่อจาก d0786fa1 บนฐาน bbd5dfc0: แก้ PIN UI ทั้ง3หน้าให้ตรวจที่server, print-auditทุกสาขา0/0, readonlycopy/actions, ซ่อนplaceholderและลบcreate tabที่เข้าไม่ได้ โดยคงmanualitem/legacyreceivingหลัก
- PR/POโหลดsummaryครั้งละ30พร้อมtruecounts ไม่โหลดรูปก่อนเปิด; deep-linkเลือกเอกสาร, รับเสร็จเปลี่ยนเป็นhistory, clampหน้าสุดท้ายหลังบันทึก; คงitem-sumฐานยอดเดิม ไม่ใช้headerยอดที่อาจต่าง
- แก้เลขGPOอัตโนมัติด้วยMAXตามprefixจริง+transactionretryเฉพาะเลขชน; manualduplicate/samePRตอบ409 คงauditครั้งเดียว
- ลดschemaDDLซ้ำ, อ่านsettingsหลายkeyเป็นชุดแต่ค่าทันสมัย; กันjobเริ่มซ้ำ/รันซ้อนและเพิ่มoptionalworkerflags; คงauto-receivecatchupเดิม
- กระดิ่งพักเมื่อhidden/offlineและรวมคำขอซ้อน; salesreportใช้Paretoชุดเดียว,รวมinflightqueries,metadataTTL60sเท่านั้น,ช่วงไม่เกิน366วัน,กันstaleresponseและโหลดautocompleteเมื่อfocus
- ผลSSD Node22.23.4: server725/725สองรอบ; predeploy45/45; client756/756สองรอบ; browser39/39 + sales2/2; main+receivingbuildผ่าน ไม่มีskipในชุดเหล่านี้
- NativeMySQL9.5บนinstanceใหม่: inventory/order/PO7scenarios และ GP10scenariosผ่าน; ตรวจidentity/ปิดprocessครบ ไม่ใช้DBธุรกิจ
- หลักฐาน+parity: `/Volumes/SSD Files/SOLAO/market-order-system/reports/simplification-fixes-20261104/`; ขอบเขต/ไฟล์/API/envใน `docs/modules/simplification-20261104.md`
- แก้testharness offlineให้listenerแบบadditiveตามbrowser โดยคงassertionเดิม; รักษารอบกลางที่ไม่ผ่านเป็นหลักฐาน ไม่ลดเทสต์เพื่อผ่าน
- ยังไม่deploy/เปลี่ยนProductionconfig: JWTdefault/PINสองรายการยังต้องจัดการอย่างชัดเจน; Androidcriticalเดิมยังต้องทดสอบAPKแยก; Dockerไม่ได้รันเพราะstorageอยู่นอกSSD ใช้nativeNode22ไม่อ้างAlpineparity; batchingauto-receive/retirelegacyไม่ทำในงานนี้

## 2026-11-04 — พอร์ต audit บนฐาน Production ปัจจุบัน — สถานะ: **Local candidate เท่านั้น**

- ฐาน `bbd5dfc0` ตรง release 21 ต.ค. (runtime ตัวอย่างตรวจตรงโดยงานหลัก); พอร์ตจาก audit `7bdfe0b1` เฉพาะ market server/client ไม่รวม Cashflow และไม่ deploy/push
- ปิดช่องทางใช้ token ข้าม scope, ข้าม PIN เจ้าของ, อ่านรายชื่อพนักงาน/เรียก AI/chatbot test โดยไม่มีสิทธิ์ และออก PO/รับของด้วยสิทธิ์ readonly; คง role บัญชี `accounting`/`accountant` ที่ระบบรับสินค้าใช้อยู่
- ป้องกัน query write ถูก retry ซ้ำเมื่อ response หาย, อ่านสถานะรอบผ่าน connection ใน transaction เดิม, ล็อก submit, กันค่ารับ/ปรับคลังผิดและเขียนข้ามแผนก; กันเลข PO ซ้ำและ cancel ทับสถานะรับของ
- แยกตะกร้าตามบัญชี/สาขา/แผนก, ป้องกัน response เก่าทับ login ใหม่/Google/LINE, รักษาร่างใน StrictMode, ลดโหลดสินค้าซ้ำ, ส่ง min/max ให้ช่องตัวเลข และใช้วันไทยในกลุ่มประวัติรับของ
- คง UUID เลข order, normalizeOrderItems, order_items.id/ข้อเท็จจริงซื้อรับ, lockBalanceRow/ledger, ยอดเริ่มต้นแบบสัมบูรณ์, เมนู/ภาพบิลรับของ, Google/LINE login, Dockerfile Node 22 และ preDeployCommand เดิมทั้ง 3 ไฟล์; ไม่ยกไฟล์เก่าทับของใหม่
- ปรับ lockfile ตามช่วง version ของ manifest ปัจจุบันบน SSD; ลบ bcrypt ที่ไม่ถูก import ใน source server; คง tweetnacl และ native dependencies ที่ pin ไว้
- ตรวจจริงบน SSD (Node 23.11.0): server ทั้งหมด **707/707**, predeploy 3 ไฟล์ **45/45**, browser regression **15/15** (มี Google/LINE และ 360×800 / 390×844 / 412×915), fail/skip = 0 ทั้งหมด; main + receiving Vite build ผ่าน; ไม่มีการ build APK/Docker Node 22 หรือรัน manual MySQL integration รอบนี้
- **Config gate ก่อน release:** JWT ปัจจุบันเป็นค่าเอกสารที่ candidate จะปฏิเสธ; ยังไม่มี STOCK_ADJUSTMENT_PIN/GENERAL_PURCHASE_READONLY_PIN บนระบบจริง (ตรวจเฉพาะ metadata โดยงานหลัก ไม่แสดงค่า); ต้องมีแผนหมุน JWT/ตั้ง PIN และอนุมัติก่อน deploy ไม่มีการแก้ production ในงานนี้
- npm audit production: server 0, client 1 critical ที่ `@capacitor/android` 7.4.3 (GHSA-rvm3-566m-v7fv; ต้องแก้ native/APK แยกและทดสอบอุปกรณ์ ไม่เปลี่ยน pin เงียบ ๆ)
- หลักฐาน/รายละเอียดไฟล์/ข้อจำกัด: `/Volumes/SSD Files/SOLAO/market-order-system/reports/market-audit-port-2026-11-04/validation.md`; logs อยู่ใน run SSD ที่ระบุในรายงาน; browser/server ทดสอบปิดเมื่อจบ

## 2026-10-21 — ขึ้น Production: หน่วยไทยในหน้านับ (27bb14a) + ตัวกรอง "ดูของ" หน้าแรก (54dfe36) — สถานะ: **Production** deployment `c83e29bd-96ae-4735-a272-29365857f075`

- เจ้าของอนุมัติ "อนุมัติข้อ 3 ขึ้น Production ได้เลย" (2026-10-21)
- ฐาน: Production ก่อนหน้า `f382ebdb` = commit `e79a373` (ตรวจ `railway deployment list` ก่อนและก่อน `railway up` อีกครั้ง ไม่มีใคร deploy ทับ)
- สำรองก่อน deploy: `/Volumes/SSD Files/SOLAO/market-order-system/backups/market-pre-receiving-units-scope-20261021/market_order_db.sql.gz` 341,880,169 bytes sha256 `a1a71db8c77a8f2dff12493570ca222690e7c353d0691af52a05961ddc94216e` (140 ตาราง, gzip -t ผ่าน, "Dump completed")
- release: `/Volumes/SSD Files/SOLAO/market-order-system/releases/2026-10-21-receiving-54dfe36/release` (git archive 54dfe36) + `release-manifest.sha256` 838 ไฟล์ + `deploy.log`
- ทดสอบก่อน: fastcheck 2 รอบ `d98c08d` (ไฟล์ release เหมือน 54dfe36) server 675, client 852, pilot 55, vite builds
- ตรวจหลัง: /health, /health/db, /, /api/auth/branches, /receiving = 200; /api/receiving-documents ไม่มี token = 401; asset `index-CsRMW4fe.js` ตรงกับ build ใน deploy.log

## 2026-10-21 — หน้าแรก: ตัวเลือกขอบเขตเป็นตัวกรอง "ดูของ" แยกจากแท็บหลัก (072s ข้อ 21) — Local → Staging (รอเจ้าของดูก่อน Production)

- `Segmented` ขอบเขตรับสินค้าใช้ class `rc-scope-filter`: ชิปเล็กมีคำนำ "ดูของ" ไม่มีพื้นแถบ; แท็บ รอรับ/เอกสาร คงเป็นแถบหลักเต็มขนาดชุดเดียว (`reports/receiving-device-test-072s/g01.png`)
- เทสต์ `receiving-device-072s` #13

## 2026-10-21 — หน่วยภาษาอังกฤษจากบิลแสดงเป็นหน่วยไทยในหน้านับ + ทดสอบอ่านบิลจริงด้วย Codex — Local → Staging (ยังไม่ขึ้น Production)

- Codex อ่านบิล Makro จริง (pilot `--ocr=codex`, ไม่ใช้ API) บนมือถือ: อ่านก่อนนับแล้วขึ้น "ปลาแซลมอนสดนอร์เวย์ 5-6 กก." + ป้ายชื่อในบิล ไม่มีจำนวน/ราคา (`reports/receiving-device-test-072s/f03.png`)
- หน่วยที่อ่านจากบิลเป็นภาษาอังกฤษ ("Kilogram") → แสดง "กก." ในหน้านับ (`thaiUnit` ใน `receiving-utils.js`, แสดงผลเท่านั้น ไม่เปลี่ยน unit_text) · เทสต์ `receiving-device-072s` #12
- fastcheck 2 รอบ server 675, client 851, pilot 55

## 2026-10-21 — ขึ้น Production: ระบบรับสินค้าใหม่ (release-port e79a373) — สถานะ: **Production** deployment `f382ebdb-02ad-4669-b4bc-153515979cd9`

- เจ้าของอนุมัติ "ขึ้น Production อนุมัติ" (2026-10-21)
- ฐาน: Production ก่อนหน้า `68bee663` = commit `3daf3a5` (ตรวจ `railway deployment list` ก่อน deploy ไม่มีใคร deploy ทับ); release ต่อจากฐานนี้ 20+ commit
- สำรองก่อน deploy: `/Volumes/SSD Files/SOLAO/market-order-system/backups/market-pre-receiving-deploy-20261021/market_order_db.sql.gz` 340,784,524 bytes sha256 `982943fee06b5bdcf1a1065d1e5bc36e66df4e3013fcd3b7436e45246169f6f9` (140 ตาราง, gzip -t ผ่าน, "Dump completed") — ยังไม่ได้ทำ restore verify รอบนี้ (วิธีเดียวกับ backup 20261021b ที่ verify แล้ว)
- release: `/Volumes/SSD Files/SOLAO/market-order-system/releases/2026-10-21-receiving-e79a373/release` (.dockerignore .gitignore Dockerfile railway.json client server pilot เหมือนโครงสร้างครั้งก่อน) + `release-manifest.sha256` 838 ไฟล์ + `deploy.log`; `railway up -s market-order-app --ci -m "receiving app release e79a373 (owner approved 2026-10-21)"`
- ทดสอบก่อน: fastcheck เต็ม 4 รอบติด server 675, client 850, pilot 55, vite builds; Docker build server 675 pass 0 fail; preDeploy release-invariants/order-safety/hrms-sales ผ่าน
- ตรวจหลัง: /health 200, /health/db 200, / 200, /api/auth/branches 200, /receiving 200, /api/receiving-documents ไม่มี token = 401 (ไม่ใช่ 503); asset ที่ให้บริการ `index-ghkuc9KH.js` ตรงกับ build ใน deploy.log
- ค้าง: ตั้งค่า OCR ของ Production (คีย์/โมเดล — เจ้าของตั้งเอง ผมไม่อ่าน/ไม่ตั้งค่าลับ), `RECEIVING_EXPORT_TOKEN` + ฝั่ง Cashflow (`cashflow/integration-20261020` ยังไม่ deploy), Google login (ถ้าไม่ตั้งค่าจะปิดเอง)

## 2026-10-21 — ค้นร้านด้วยรหัสที่ซ้ำ (SUP003) ให้ร้านในทะเบียนขึ้นก่อน — Local

- เจ้าของสั่ง "แก้ให้เลยแบบปลอดภัย": Production มี SUP003 ทั้ง supplier_masters (Asiamart) และ product_groups (ผลิตสันกำแพง) — **ไม่แก้รหัสในฐาน** (รหัสกลุ่มเดิมใช้กับฟีเจอร์สั่งของ/แจ้งเตือนอื่น) แต่ `searchReceivingSuppliers` เรียงผลตรงรหัสแบบเต็ม + ร้านในทะเบียนก่อนกลุ่มเดิม; ค้นด้วยชื่อยังเจอผลิตสันกำแพงตามปกติ
- เทสต์ `receiving-fix-n` +1 (SQL จริงบน SQLite)

## 2026-10-21 — สแกนบิลแล้วอ่านทันที แสดงชื่อสินค้าแต่ไม่แสดงจำนวน (early read) — Local → Staging

- **เจ้าของตัดสินใจ 2026-10-21:** "อยากให้ระบบแสกนบิลแล้วอ่านเลย" → เลือก "อ่านทันที แสดงชื่อสินค้าแต่ไม่แสดงจำนวน" (กฎนับก่อนเห็นตัวเลขบิลยังอยู่)
- **Server:** `runDocumentOcr` อนุญาตก่อนนับสำหรับใบ bill ขอบเขตแผนก (manual/สาขา ยัง 409); บริบทจับคู่ใช้สินค้าที่อยู่ในใบ (ยังไม่มีจำนวน); `redactBlindDocument` เพิ่ม `early_read` และ `bill_name` ของแถวที่ยังไม่จับคู่ และทำงานซ้ำได้ (redact 2 ชั้น) — `docs/receiving-documents-api.md`
- **App:** อัปรูปบิลระหว่าง blind แล้วเรียกอ่านทันทีเบื้องหลัง; รวมแถวจากบิลเข้ารายการนับโดยคงตัวเลขที่พิมพ์ไว้ (สินค้าที่เพิ่มเองซ้ำกับบิลย้ายตัวเลขไปแถวบิล); แถวไม่จับคู่แสดงชื่อในบิล + ป้าย "ชื่อในบิล"; ข้อความสถานะ กำลังอ่าน/อ่านแล้ว/อ่านไม่สำเร็จ; ปุ่มยืนยันการนับรอจนอ่านเสร็จ; เปิดใบใหม่ระหว่างอ่าน poll อ่านอย่างเดียว
- **ทดสอบบนมือถือ** กับ pilot ในเครื่อง (OCR จำลอง, ข้อมูล SYNTHETIC, ไม่ใช้ API): มีใบสั่ง → "อ่านบิลแล้ว · ใส่ชื่อสินค้าให้" ไม่มีตัวเลขบิล; ร้านไม่มีใบสั่ง → แถวชื่อในบิล นับ 2 → ทวนจำนวน → ขั้นตรวจเปิดบิลและให้จับคู่สินค้า (`reports/receiving-device-test-072s/e06–e08.png`)
- ปุ่ม "ไม่มา" ใช้ตัวอักษรขนาดปกติ
- เทสต์: server `receiving-blind` +2 (early read เห็นแค่ชื่อ, ไม่มีบิล 409; ข้อเดิมเอา runOcr ออกจากรายการที่ต้อง 409), client `receiving-scan-first` ปรับตามการอ่านทันที, `receiving-device-072s` +1

## 2026-10-21 — ทดสอบบนมือถือรอบ 3: แถบขั้น, หน้าสำเร็จ, เมนู, ลิงก์ปัญหา, การ์ดปัญหา, แนบบิลจริง (072s รอบ 3) — Local → Staging

- แถบ นับ/ตรวจ/สรุป/เซ็น: ขั้นที่ยังเปิดไม่ได้เป็นเส้นประโปร่ง ขั้นปัจจุบันสีเข้มเสมอแม้ถูกล็อก (เดิม "เซ็น" จาง)
- หน้าสำเร็จ: ตัดบรรทัด "ระบบยืนยันใบรับแล้ว" ที่ซ้ำ; เมนูแอป: "ตั้งค่า API" ย้ายเข้า "ข้อมูลแอป"; หน้าแรก: "ติดตามปัญหา / คืนของ" เป็นปุ่มมีกรอบ
- การ์ดปัญหา (มือถือ): คำขอบิลไม่แสดงบรรทัดสรุปซ้ำ; เปิดเรื่อง+กำหนดตามรวมบรรทัดเดียว
- ทดสอบบนเครื่อง: นำรูปบิลจริงจากชุดทดสอบเข้าตัวสแกน Google (นำเข้าจากแกลเลอรี) → แนบขึ้น staging สำเร็จ "แนบบิล 1 หน้าแล้ว" (หยุดก่อนนับ ไม่เรียก OCR ด้วย API ตามกติกา)
- `tools/fastcheck.sh` (SSD): แก้ glob รายการเทสต์ให้ขยายในโฟลเดอร์ของแต่ละแพ็กเกจ (เดิมเรียกจาก client/ แล้ว server รันแค่ไฟล์ชื่อซ้ำ 182/672)
- เทสต์ `receiving-device-072s` 10 ข้อ; fastcheck 2 รอบ server 672, client 849, pilot 55, APK

## 2026-10-21 — ทดสอบบนมือถือรอบ 2: ทวนจำนวนก่อนล็อก, เลือกใบรับในฟอร์มปัญหา, คำที่ชวนงง (072s รอบ 2) — Local → Staging

- **สถานะ:** branch `receiving/release-port-20261020`; รายงาน `reports/receiving-device-test-072s/REPORT.md` (หัวข้อ "รอบ 2")
- ขั้นนับ: กดยืนยันการนับ → แผ่นทวนจำนวนทุกรายการก่อนล็อก ("ถูกต้อง ยืนยันการนับ" / "กลับไปแก้"); ปุ่ม 0 → "ไม่มา" (คอลัมน์ 64px); คำอธิบายเหลือบรรทัดเดียว
- "โหลดเอกสารล่าสุด" ใช้กล่องไทยของแอปแทน window.confirm; ช่องเซ็นเหลือ "แตะเพื่อเซ็น"; ใบไม่มีบิลที่ไม่มีใบสั่งใช้หัวข้อ "ตรวจรายการ"; ยกเลิกสแกนเหลือข้อความบรรทัดเดียว ปุ่มสแกนมน
- การ์ดเอกสาร: ชนิด (มีบิล/ไม่มีบิล) และ "ยังไม่มีราคา"; ตัวเลือกร้าน: ไม่เสนอ "ใช้ชื่อ <รหัส> เป็นร้านใหม่" เมื่อรหัส/ชื่อตรงร้านในทะเบียน
- ฟอร์มเปิดเรื่องปัญหา: รายการใบรับยืนยันแล้วล่าสุด 8 ใบให้แตะเลือก (`GET /api/receiving-documents?status=confirmed` เดิม ไม่แก้ server), วันที่แบบไทย, คำ "สินค้าที่มีปัญหา" / "ต้องตามภายใน", ไม่แสดง "สาขา <id>"; หน้าปัญหา "กลับคิว"
- เครื่องมือ `tools/fastcheck.sh` (SSD): รันเต็มแล้วจำนวนเทสต์ลดจากครั้งก่อน = FAIL (เคยรายงาน server 182/182 แล้ว OK)
- เทสต์: `receiving-device-072s` เพิ่มเป็น 9 ข้อ; ปรับ fix-c/fix-e/fix-j/device-fixes-q/device-a1-a11/review-a ตามข้อความ/ขั้นทวนใหม่; fastcheck 2 รอบ server 672, client 848, pilot 55, APK

## 2026-10-21 — เดินทดสอบแอปรับสินค้าทุกหน้าบนมือถือจริง + แก้จุดที่ทำให้กรอกผิด (072s) — Local → Staging

- **สถานะ:** branch `receiving/release-port-20261020`; ทดสอบ SM-A075F บน staging; รายงาน `/Volumes/SSD Files/SOLAO/market-order-system/reports/receiving-device-test-072s/REPORT.md` (28 ข้อ: แก้ 9 / รอตัดสินใจ 19)
- ช่องนับ: แตะช่องที่มีตัวเลขแล้วเลือกทั้งช่อง (เดิมพิมพ์ 2 ในช่อง 25 ได้ 225); ข้อความเฉพาะเมื่อกดจุลภาคหรือจุดซ้ำ และค้างจนออกจากช่อง (`ReceivingNumberField.jsx`, `decimal-entry.js`)
- ขั้นเซ็น: ชื่อผู้ส่ง + ลายเซ็นผู้ส่ง (ไม่บังคับ) อยู่ก่อนผู้รับ จึงบันทึกชื่อได้โดยไม่ล้างลายเซ็นผู้รับ; ข้อความแถบล่างบอกตรงสถานการณ์; ไม่มีป้าย ⚠ บนช่องไม่บังคับ; ลบ "บันทึกลายเซ็นแล้ว" ที่ค้างเมื่อเซิร์ฟเวอร์ล้างลายเซ็น; ภาพลายเซ็นเก็บตามสัดส่วนกรอบที่วาด (`SignaturePad.jsx`, `DocumentEditor.jsx`)
- สรุปใบไม่มีบิล: "ไม่ได้อยู่ในใบสั่ง" บรรทัดเดียว (`ManualReceiptSummary.jsx`); ปุ่มเพิ่มเติมชื่อเดียว "โหลดเอกสารล่าสุด"
- เทสต์: ใหม่ `client/tests/receiving-device-072s.test.mjs` (5); ปรับ `receiving-harness.mjs` armPad ให้ index 0 = ผู้รับเสมอ (ปุ่มเซ็นมี `data-role`), `receiving-fix-j` / `receiving-review-a` / `review-a-ports-signatures` ตามข้อความ/ลำดับใหม่ — ไม่มีการลดเงื่อนไขอื่น
- fastcheck 2 รอบ: server 672, client 844, pilot 55, vite builds

## 2026-10-21 — แก้แถวนับถูกแถบล่างบังหลังเลือกสินค้าจากชีตค้นหา (ทดสอบบนมือถือจริง) — Local → Staging

- **สถานะ:** branch `receiving/release-port-20261020`; ทดสอบบน SM-A075F ผ่าน staging (ใบรับ #6 ของ staging, ซัพอื่น(ครัวคันคลอง), ไม่มีบิล)
- **อาการ:** เลือกสินค้าในชีตแล้วคีย์บอร์ดตัวเลขขึ้น แต่แถวที่เพิ่งเพิ่มอยู่ใต้แถบ "ยืนยันการนับ" มองไม่เห็นว่ากำลังนับอะไร — ภาพ `reports/receiving-device-test-072s/s07.png`
- **สาเหตุ:** ปิดชีตเรียก `history.back()` ของรายการ history ที่ชีตเพิ่มไว้ เบราว์เซอร์คืนตำแหน่ง scroll เดิม (บนสุด) หลังจากจัดแถวแล้ว และคีย์บอร์ดเปิดค้างจากชีตจึงไม่มี resize มาจัดใหม่
- **แก้:** effect จัดแถวขั้นนับ (`DocumentEditor.jsx`) ฟัง `popstate` เพิ่ม; เว้นระยะคำแนะนำใต้ช่องค้นหาไม่ให้ชนกรอบโฟกัส (`review-a.css`); เทสต์ S12 ใน `receiving-search-ux`
- **ตรวจบนเครื่อง:** หลังแก้แถว "เต้าหู้ไข่" อยู่เหนือแถบและคีย์บอร์ด โฟกัสช่องนับ (`s09.png`); Back ครั้งแรกปิดคีย์บอร์ด ครั้งที่สองปิดชีต อยู่ในใบเดิม

## 2026-10-21 — Staging ระบบรับสินค้า รอบ search-ux + แผนที่ไฟล์ (c57a8f8)

- **สถานะ:** Staging (`solao-receiving-staging` / receiving-staging) — ไม่แตะ Production; `railway up -s receiving-staging --ci -m "receiving staging search-ux + codemap c57a8f8"` จาก `git archive` ที่ `/Volumes/SSD Files/SOLAO/market-order-system/releases/receiving-staging-c57a8f8`
- ก่อน deploy: fastcheck 2 รอบ server 672/672, client 838/838, pilot 55/55, vite builds, APK; image build ใน Railway server 672 pass 0 fail
- ตรวจหลัง deploy: `/health` 200, `/receiving` เสิร์ฟ `assets/index-BJALzGub.js` → chunk `Receiving-Cf1ftIwX.js` มีข้อความชีตค้นหาใหม่; APK debug ติดตั้งบน SM-A075F แล้ว

## 2026-10-21 — แผนที่ไฟล์ระบบรับสินค้า (docs เท่านั้น) — Local

- **สถานะ:** Local — branch `receiving/release-port-20261020`; ไม่ deploy ไม่แตะฐาน; คำขอเจ้าของ "เพิ่มโครงสร้างของไฟล์เพื่อให้ค้นหาง่ายหน่อย"
- เพิ่ม `docs/modules/receiving-codemap.md`: หน้าจอพนักงาน/บัญชีตามลำดับ flow → component, logic, CSS, เทสต์; endpoint server → route/controller/model/service/เทสต์; ตารางแปลชื่อเทสต์ตามรอบ (fix-c…n, device-r2…r4, ux-060…064) เป็นเรื่อง
- เทสต์ `client/tests/receiving-codemap.test.mjs` (3 ข้อ): ทุกไฟล์ใน pages/receiving, receiving-app, admin/receiving ต้องถูกกล่าวถึง; path ที่อ้างต้องมีจริง; ชื่อเทสต์ในตารางต้องมีไฟล์จริง
- ลิงก์จาก `AGENTS.md` และ `docs/modules/receiving-app.md`
## 2026-10-21 — หน้าค้นหา/เพิ่มสินค้าที่มาส่งในแอปรับของ เป็นชีตเต็มจอ (search-ux) — Local

- **สถานะ:** Local — branch `receiving/search-ux` (ฐาน `4f8788d`) ยังไม่ commit / ไม่ push / ไม่ deploy / ไม่แตะฐานจริง; ที่มา: เจ้าของใช้มือถือ Android จริง พิมพ์ "บด" ขณะคีย์บอร์ดเปิด เห็นผลค้นหาเป็นชิปเล็กโดนตัด เหลือแถวเดียว, แถบล่างกินที่, บรรทัดช่วยเหลือ 3 บรรทัดดันช่องค้นหาลง, หน้าไม่เลื่อนช่องค้นหาขึ้นบน
- **ทำอะไร:** กด "เพิ่มสินค้าที่มาส่ง" (ขั้นนับ) หรือ "เพิ่มรายการหลังเปิดบิล" (ขั้นเทียบบิล) เปิดชีตเต็มความสูงเหนือคีย์บอร์ด (`ProductSearchSheet` ใช้ `ReceivingDialog`/`rc-back-dismiss` ปุ่ม Back ปิดชีตก่อน): ช่องค้นหาปักบนสุด + โฟกัสอัตโนมัติ, บรรทัดช่วยเหลือเดียว "ค้นหาหรือเลือกจากสินค้าที่ร้านนี้เคยส่ง", ผลค้นหาเป็นรายการแนวตั้งเต็มความกว้าง (แถว ≥56px ชื่อ 2 บรรทัด หน่วย ป้าย "เคยส่ง" เรียงของเคยส่งขึ้นก่อน) เลื่อนได้ในพื้นที่เหนือคีย์บอร์ด, ไม่พบ → "ไม่พบ “…” · เพิ่มเป็นสินค้าใหม่ได้ที่หน้าร้านค้า", เลือกแล้วปิดชีต โฟกัสช่องนับของแถวนั้น (ซ้ำกับที่มี → ไปช่องนับเดิม), แถบล่างซ่อนระหว่างค้นหาแล้วกลับมา
- **ลบ:** บรรทัด "ยังไม่มีสินค้า · กด เพิ่มสินค้าที่มาส่ง", "สินค้าที่ร้านนี้เคยส่ง / ชื่อย่อ… แตะเพิ่มแล้วนับเอง", "ยังไม่มีประวัติสินค้า…" และชิปสินค้าแนะนำบนหน้านับ (ย้ายเข้าชีต) — กฎนับก่อนเปิดบิลคงเดิม: รายการประวัติมีเฉพาะ id/ชื่อ/หน่วย ไม่มีจำนวน/ราคา, ช่องนับว่างจนกรอกเอง; ใบรับทั้งสาขา (scope branch) ยังไม่มีปุ่มเพิ่มสินค้าเหมือนเดิม
- ไฟล์: `client/src/pages/receiving/{ProductSearchSheet.jsx (ใหม่), ProductPicker.jsx (variant sheet), SupplierProductSuggestions.jsx (hook useSupplierProducts), DocumentEditor.jsx, review-a.css}`; เทสต์ `client/tests/receiving-search-ux.test.mjs` (ใหม่ 11) และปรับ `receiving-fix-m.test.mjs` (M2/M3, M2) ให้ตรงขั้นตอนใหม่ (เปิดชีตก่อนเลือก; ข้อยืนยันเดิมเรื่อง identity-only/ช่องว่าง/ไม่ซ้ำ/ไม่เรียก count-ocr คงอยู่)
- ผลทดสอบ: fastcheck server 672/672, client 835/835, pilot 55/55, vite build ทั้งสองตัวผ่าน; ตรวจหน้าตาด้วยพรีวิวคงที่ 360×780 + คีย์บอร์ดจำลอง 300px (เห็น 4 แถว, แถว 56px, ปุ่มปิด 48px)
- รายงาน/หลักฐาน: `/Volumes/SSD Files/SOLAO/market-order-system/reports/integration-2026-10-20/search-ux/`
- ค้าง: ยังต้องลองบนมือถือจริง (`adb`) ว่าชีตพอดีกับคีย์บอร์ด Samsung/Gboard และ Back ปิดชีตถูกต้อง; ตัวเลือกสินค้าระดับแถว (แก้สินค้าในขั้นเทียบบิล, LineEditor) ยังใช้ตัวเลือกแบบ inline เดิม

## 2026-10-21 — สร้างตารางรับสินค้าบน Production DB (เพิ่มอย่างเดียว, สถานะ: Production DB เท่านั้น — ไม่ deploy โค้ด)

- เจ้าของอนุมัติ ("อนุมัติทั้งหมดเลย") หลังแก้ collation ที่ 36d5ba7; รัน `migrate-receiving-documents.js`, `migrate-receiving-issues.js`, `migrate-receiving-push.js` จาก source สะอาดที่ 1f0a3b9 (สำเนา SSD) ผ่าน `railway run -s MySQL` ได้ exit 0 ทั้งสามตัว
- Backup ก่อนรัน: `/Volumes/SSD Files/SOLAO/market-order-system/backups/market-pre-receiving-tables-20261021b/market_order_db.sql.gz` 340,103,242 bytes sha256 `8f87445bb55eec8c456d89c46cd1c17834a4f8f35687b8d9ff99605963d6ef2f` · restore ตรวจบน SSD ครบ 117 ตาราง จำนวนแถวไม่น้อยกว่า backup (ต่าง inventory_transactions +10 จากการเขียนปกติ) · hold
- สร้างตารางใหม่ 23 ตาราง (InnoDB, utf8mb4_unicode_ci, ว่าง): receiving_documents/_document_lines/_document_images/_document_audits/_document_notifications, receiving_supplier_{product_guard,product_imports,profiles,branch_codes,admin_audits}, supplier_product_aliases, supplier_product_alias_events, receiving_issues/_issue_{evidence,history,reminders,scans,stock_returns}, receiving_followups/_followup_locks/_supplier_leads, receiving_push_{devices,deliveries}
- ตรวจ: information_schema ของตารางเดิม 117 ตาราง (columns/indexes/FKs/engine/collation) เหมือนก่อน migrate ทุกบรรทัด; ไม่มีตารางเดิมแถวลด; /health, /health/db, /, /api/auth/branches ของ Production = 200; **ไม่ deploy โค้ด ไม่ push ไม่แตะ Railway variables**
- รายงาน/หลักฐาน: `/Volumes/SSD Files/SOLAO/market-order-system/reports/integration-2026-10-20/prod-db-receiving-tables/REPORT.md` (+ schema-before-migrate.json, schema-after.json, migrate-logs/)
- ค้าง: โค้ดรับสินค้ายังไม่ถูก deploy ขึ้น Production (ต้องขออนุมัติแยก); ตั้งค่า env ที่เกี่ยวข้อง (เช่น RECEIVING_EXPORT_TOKEN) ตอน deploy
## 2026-10-21 — Flow รับของ "เลือกซัพแล้วสแกนบิลเลย" (scan-first) — Local

- **สถานะ:** Local — branch `receiving/flow-scan-first` (ฐาน `1f0a3b9`) ยังไม่ commit / ไม่ push / ไม่ deploy / ไม่แตะฐานจริง; คำขอเจ้าของ: "เลือกซัพแล้วให้แสกนเลย"
- **Flow ใหม่:** คิว → แตะร้าน → ปุ่มล่าง "สแกนบิล <ร้าน>" สร้างใบ `bill` ด้วยค่าเริ่มต้น (ทุกรายการค้าง, `resume_draft`, รหัส `client_uuid` เดิมเมื่อลองซ้ำ) แล้วเปิดสแกนเนอร์ทันที (แอป Android = Document Scanner, เว็บ = file/camera input) → ภาพขึ้นเซิร์ฟเวอร์แล้วเข้าขั้นนับโดยตรงพร้อมข้อความ "แนบบิล N หน้าแล้ว · จะอ่านหลังนับครบ" (ภาพและ OCR ยังซ่อน/ไม่ทำงานจนนับครบ ตามกฎ blind)
- ยกเลิกสแกน: อยู่ในใบร่างเดิมที่ขั้นรูปบิล มีปุ่ม "สแกนบิลอีกครั้ง" (หลัก), "รับแบบไม่มีบิล" และ "กลับคิว"; มีใบร่างของร้านนั้นอยู่แล้ว = เปิดใบเดิม (ไม่สร้างซ้ำ) แล้วสแกนเฉพาะเมื่อยังไม่มีหน้า (มีหน้าแล้วไปขั้นนับ)
- ไม่มีบิล: ลิงก์ "ไม่มีบิล · <ร้าน>" ใต้คำแนะนำในคิว สร้าง `manual_receipt` แล้วไปนับ (แถบล่างยังมี 1 ปุ่มหลัก + 2 รอง ตามงบ UI เดิม); ใบร่างบิลเดิม = สลับชนิด
- รับสินค้าเพิ่มไม่อ้างอิงใบสั่ง (เลือกซัพ): ปุ่มในใบเปลี่ยนเป็น "สแกนบิล" (ไม่มีบิล = "เริ่มนับของ") แล้วสร้างใบและเปิดสแกนเนอร์; ตัวเลือก → "ตั้งค่าใบรับเอง" เปิดใบตั้งค่าเดิม (เลือกรายการ/แก้ชื่อร้าน, เหมือนเดิมทั้งหมด); "รับสินค้าเพิ่มจากร้านนี้" คงเดิม
- **Server (เล็ก):** `PUT /:id` ก่อนนับครบรับเฉพาะ `{kind:'manual_receipt'}` ตัวเดียวเพื่อสลับเป็นไม่มีบิล (เดิมถูกบล็อก 409 ทั้งหมด ทำให้ "รับแบบไม่มีบิล" หลังยกเลิกสแกนทำไม่ได้) + audit `switch_to_manual` — ดู `docs/receiving-documents-api.md`
- ไฟล์: `client/src/pages/receiving/{start-receiving.js (ใหม่), Receiving.jsx, DocumentEditor.jsx, ImagePages.jsx, CreateDocument.jsx, ShopWorkspace.jsx, receiving.css, review-a.css}`, `server/src/models/receiving-documents-update.js`, เทสต์ใหม่ `client/tests/receiving-scan-first.test.mjs` + 2 เทสต์ server; เทสต์ client เดิม 18 ข้อที่เข้ารหัสขั้น "เริ่มรับของ → ใบตั้งค่า" ถูกปรับให้ตามขั้นใหม่ (label และทางเข้าใบตั้งค่าผ่านตัวเลือก) และ e2e spec 3 ไฟล์ปรับข้อความ (ยังไม่ได้รัน Playwright)
- ค้าง/ความเสี่ยง: เว็บบางเบราว์เซอร์ (iOS Safari) บล็อกการเปิดตัวเลือกไฟล์อัตโนมัติหลังรอ API จึงเห็นปุ่ม "สแกนบิลอีกครั้ง" ให้แตะเอง; สแกนเนอร์แอปยังรับครั้งละ 1 หน้า (เดิม) ยังไม่ได้ตรวจบนเครื่องจริง/ภาพหน้าจอมือถือ 360–412
- รายงาน/หลักฐาน: `/Volumes/SSD Files/SOLAO/market-order-system/reports/integration-2026-10-20/flow-scan-first/`

## 2026-10-21 — Staging ระบบรับสินค้า รอบ 2 (36d5ba7)

- Railway `solao-receiving-staging` / `receiving-staging` deployment `5ac85ff7` SUCCESS 10:39 ICT ด้วย `railway up -m "staging: receiving release-port + collation fix + clock-independent tests 36d5ba7"`
- Docker build tests 670/670; `/api/receiving-admin/suppliers` 200 (เดิม 500 collation); asset หน้าเว็บ `index-IiVKDTrw.js` (ไม่เปลี่ยนจากรอบก่อน — แก้เฉพาะ server)
- ตั้งตัวแปร staging: `RECEIVING_OCR_MODEL=gpt-6-luna` (Claude) และ `OPENAI_API_KEY` (เจ้าของใส่เอง) เพื่อทดลองอ่านบิลบน staging · deployment ก่อนหน้า daaecb9f/db2885a5 FAILED เพราะเทสต์ผูกวันที่ (แก้แล้ว 36d5ba7)
- ยังไม่ push รอบนี้ · Production ยังไม่ deploy · ตารางบนฐานจริงยังไม่สร้าง

## 2026-10-21 — แก้เทสต์ server ที่ผูกกับวันที่จริง (ล้มทุกวันหลัง 2026-10-20) — Local

- **สถานะ:** Local — branch `receiving/release-port-20261020` ยังไม่ deploy / ไม่ push; ไม่แก้พฤติกรรม production (กฎ void คงเดิม: แอดมินเมื่อไรก็ได้, ฝ่ายบัญชีภายใน 7 วัน, เจ้าของเอกสารวันเดียวกัน)
- **อาการ:** 14 เทสต์ใน `server/tests` ผ่านเฉพาะเมื่อวันที่จริงเป็น 2026-10-20 (Asia/Bangkok) ส่วนใหญ่เป็น flow void; Dockerfile รัน `server/tests/*.test.mjs` ก่อน build จึงทำให้ deploy ล้มตั้งแต่วันถัดไป
- **สาเหตุ:** harness `server/tests/helpers/receiving-fake-db.mjs` ตรึง `getBangkokDateKey` ด้วย `testDate` แต่ตั้ง `confirmed_at/created_at/voided_at/counted_at` ด้วยนาฬิกาจริง ทำให้ `mayVoid` เห็นวัน -1 หรือเกิน 7 วัน; อีกข้อ `receiving-review-v2` ใช้วันส่งตามนาฬิกาจริงกับบิลลงวันที่ 17/10/2569 ซึ่งหลุดหน้าต่าง OCR 180 วันเมื่อเลย ~2027-04
- **แก้ (เฉพาะเทสต์):** harness มี business clock — เมื่อระบุ `testDate` เวลาแถวทั้งหมดอยู่ในวันนั้น (เที่ยงเวลาไทย เดินตามเวลาจริงเพื่อคงลำดับ) ไม่ระบุก็ใช้นาฬิกาจริงเหมือนเดิม; `receiving-review-v2` ตรึง `testDate: '2026-10-18'`; เพิ่ม `server/tests/receiving-clock-independence.test.mjs` กันถอยหลัง (ตรึงวันอดีต/อนาคต แล้วต้อง confirm + void ในวันเดียวกันได้)
- **ทดสอบ:** server 670 / client 808 / pilot 48 ผ่านทั้งหมด 2 รอบ ที่นาฬิกาจริง, faketime +3d, +40d; สำรวจเพิ่ม -400d ถึง +800d, ข้ามเที่ยงคืนไทย/ปีใหม่, TZ=UTC (แบบ Railway) ผ่านครบ
- รายงาน/หลักฐาน: `/Volumes/SSD Files/SOLAO/market-order-system/reports/integration-2026-10-20/clock-tests/`

## 2026-10-21 — สำรอง Production DB ก่อนสร้างตารางรับสินค้า (หยุดก่อน migrate)

- เจ้าของอนุมัติ backup + สร้างตารางใหม่แบบเพิ่มอย่างเดียว; ทำ backup สำเร็จ แต่ **ยังไม่ migrate** เพราะ Claude สั่งหยุดหลัง staging พบ collation ชน (ตารางใหม่เป็น utf8mb4_unicode_ci; `supplier_masters` และกลุ่ม product_group_*/purchase_order* เป็น utf8mb4_0900_ai_ci) — ต้องแก้โค้ดก่อน
- Backup: `/Volumes/SSD Files/SOLAO/market-order-system/backups/market-pre-receiving-tables-20261021/market_order_db.sql.gz` 340,101,858 bytes sha256 `399c565376ddfd0d54e66bb43e468f316e0bfe2fa4f9f2ab098c41addd93423a` (mysqldump --single-transaction 117 ตาราง) · restore ตรวจบน SSD (MySQL 9.5 port 3318) ครบ 117 ตาราง จำนวนแถวตรงกับ Production (ต่าง line_group_message_archive +1 จากการเขียนปกติ)
- Production: ยังไม่มีตารางรับสินค้าตาม migration (ตรวจแล้วไม่มีตารางเป้าหมายใดอยู่); **ไม่มีการเขียน/แก้/ลบใด ๆ บน Production, ไม่ deploy, ไม่ push**
- รายงาน/หลักฐาน (รวมข้อเท็จจริง collation): `/Volumes/SSD Files/SOLAO/market-order-system/reports/integration-2026-10-20/prod-db-receiving-tables/REPORT.md`
- ค้าง: แก้ collation แล้วทดสอบ, ขออนุมัติเจ้าของอีกครั้งก่อนรัน migrate-receiving-documents/issues/push

## 2026-10-21 — แก้ ER_CANT_AGGREGATE_2COLLATIONS ของทะเบียนร้าน (receiving-admin/suppliers) — Local

- **สถานะ:** Local — branch `receiving/release-port-20261020` ยังไม่ deploy / ไม่ push / ไม่แตะฐานจริง (staging 58e637fc ยังเป็นโค้ดเดิม; ต้อง deploy ใหม่ก่อนตรวจซ้ำ)
- **อาการ:** `GET /api/receiving-admin/suppliers` ตอบ 500 `Illegal mix of collations (utf8mb4_unicode_ci,IMPLICIT) and (utf8mb4_0900_ai_ci,IMPLICIT) for operation '='`
- **สาเหตุ:** Production/staging collation ปนกัน (ข้อเท็จจริงจาก preflight แบบอ่านอย่างเดียว): `branches/departments/users/units/products/product_groups/orders/order_items` เป็น `utf8mb4_unicode_ci` แต่ `supplier_masters`, `product_supplier_master_links`, `product_group_*` เป็น `utf8mb4_0900_ai_ci` (ค่าเริ่มต้นของฐานคือ 0900) คำสั่ง `TRIM(pg.name) = TRIM(sm.name)` (หาร้านคู่แฝด master/group) และ UNION ของ `sm.name/sm.code` กับ `pg.name/pg.code` จึงล้ม ตารางรับสินค้าเองเป็น unicode_ci ถูกต้องแล้ว **ไม่แก้ DDL และไม่แปลง collation ของตารางใด**
- **แก้:** ใส่ `COLLATE utf8mb4_unicode_ci` ชัดเจนฝั่ง `supplier_masters` ใน `receiving-suppliers-admin.model.js` (`twinPairs` + UNION ของ `listSuppliers`) และ `receiving-supplier-catalog.js` (ค้นร้าน 2 จุด + UNION) ใช้ได้ไม่ว่าตารางฝั่งไหนจะเป็น collation ใด (explicit ชนะ implicit, charset เดียวกัน) ส่วน SQL อื่นของระบบรับสินค้าเทียบกับตารางเดิมด้วย id (INT) หรือคอลัมน์ unicode_ci เหมือนกัน ตรวจแล้วไม่ต้องแก้
- **Pilot/fixture ให้เหมือน Production:** ฐานทดลอง (`pilot/start-server.mjs`, `server/scripts/run-receiving-mysql-it.mjs`) สร้างด้วย default `utf8mb4_0900_ai_ci`; `LEGACY_FIXTURE_DDL` ใช้ unicode_ci กับตารางแกนเก่า และ 0900 กับ `supplier_masters`, `product_supplier_master_links`, `product_group_links/scopes`; `pilot/seed.mjs` สร้าง `supplier_masters` เป็น 0900
- **ทดสอบใหม่:** `server/tests/receiving-collation.test.mjs` (DDL รับสินค้าทุกตารางต้องเป็น unicode_ci, fixture เป็นแบบ Production, ตัวสแกน SQL ห้าม compare/UNION `supplier_masters` โดยไม่มี COLLATE) และ `pilot/collation.test.mjs` (MySQL จริงบน SSD: ยืนยัน collation ของตาราง, คำสั่งแบบเดิมล้มด้วย error เดิมบนฐานนี้, `GET /api/receiving-admin/suppliers` และ catalog ตอบ 200 ในฐานะบัญชี SYNTHETIC) — ก่อนแก้เทสต์ HTTP ล้ม 2 ข้อ หลังแก้ผ่าน
- รายงาน/หลักฐาน: `/Volumes/SSD Files/SOLAO/market-order-system/reports/integration-2026-10-20/collation-fix/`

## 2026-10-21 — Staging ระบบรับสินค้า (release-port 4e88466)

- Deploy ขึ้น Railway โปรเจค `solao-receiving-staging` service `receiving-staging` deployment `58e637fc` (SUCCESS 2026-10-20 23:57 ICT) ด้วย `railway up -m "staging: receiving release-port (production-base 3daf3a5 + receiving system) 4e88466"` จาก snapshot `releases/receiving-staging-4e88466`
- ตรวจ: server tests ใน Docker build 662/662; เว็บ 200, `/api/auth/branches` 200, `/api/receiving-export/ap/v1/documents` 503 (ยังไม่ตั้ง token ตามตั้งใจ); asset ที่ให้บริการ `index-IiVKDTrw.js` ตรงกับ build ของ commit 4e88466
- **ยังไม่ push** (เจ้าของสั่งห้าม git push) · Production ยังไม่ deploy / ยังไม่ migrate · Cashflow ยังไม่ขึ้น staging

## 2026-10-20 — ตัวกันลบหน่วยนับนับการใช้ในตารางระบบรับสินค้า (UNIT-07 ต่อเนื่อง, Local)

- **สถานะ:** Local — branch `receiving/release-port-20261020` ยังไม่ deploy / ไม่ push / ไม่ได้แตะฐานจริง
- **ปัญหา:** ตัวกันลบหน่วย (`usageQueries` ใน `unit-usage.model.js`) ไม่นับ `unit_id` ในตารางที่ระบบรับสินค้าเพิ่มเข้ามา (ไม่มี FK) หน่วยที่ใช้เฉพาะที่นั่นจึงลบได้และทำให้ unit_id ค้าง
- **แก้:** เพิ่ม query 3 ตาราง `receiving_document_lines` (รายการรับสินค้า), `supplier_product_aliases` (ชื่อบิลที่ระบบจำไว้), `supplier_product_alias_events` (ประวัติชื่อบิลที่ระบบจำไว้) — เป็นตารางเดียวในระบบรับสินค้าที่มีคอลัมน์ unit_id; ยังข้ามตาราง/คอลัมน์ที่ไม่มีด้วย try/catch เดิม; เพิ่มคีย์ใน `emptyUnitUsage`, ป้ายไทยใน `server/src/utils/unit-master-rules.js` และ `client/src/utils/unit-management.js` (หน้าจัดการหน่วยแสดงในคอลัมน์ "ใช้อยู่" และเหตุผลปุ่มลบโดยไม่ต้องแก้คอมโพเนนต์)
- **ทดสอบ:** เพิ่ม `server/tests/unit-usage-receiving.test.mjs` (4 เทสต์: หน่วยที่ใช้เฉพาะตารางรับสินค้าลบไม่ได้, ตารางรับสินค้ายังไม่ถูกสร้างไม่พัง, ขาดคอลัมน์ข้าม/ข้อผิดพลาดอื่นโยนต่อ, ป้าย server/client ตรงกัน) ผลรันเต็มบนสำเนา SSD 2 รอบ: server ทั้งหมด 662/662, release-invariants+order-safety 43/43, client 808/808, vite build หลัก+`build:receiving` ผ่าน, pilot 51/51 (ผลเท่ากันทั้ง 2 รอบ; ไม่ได้รัน e2e/gradle/MySQL จริง) หลักฐาน `/Volumes/SSD Files/SOLAO/market-order-system/reports/integration-2026-10-20/unit-guard/` (REPORT.md, verify.sh)
- **เอกสาร:** `docs/modules/master-data.md`, `docs/modules/modules.json`
- **หมายเหตุ:** ประวัติชื่อบิล (`supplier_product_alias_events`) นับเป็นการใช้งานด้วย เพื่อกัน unit_id ค้างในหลักฐาน; หากเจ้าของต้องการให้ลบหน่วยได้เมื่อเหลือแค่ประวัติ ให้เอา query นี้ออก

## 2026-10-20 — ย้ายระบบรับสินค้า (receiving) ขึ้น production-base (Local release candidate, ยังไม่ deploy)

- **สถานะ:** Local release candidate — branch `receiving/release-port-20261020` ต่อจาก `main/production-base` (3daf3a5 = Production deployment `68bee663`, release `2026-10-20-units-usage`) **ยังไม่ deploy / ยังไม่ push / ไม่ได้แตะฐานจริง**
- **ที่มา:** `receiving/integration-20261020` @ `8f22c87` (ประวัติแยก ราก `f372771` = snapshot release `2026-10-08-super-admin-line`) นำ delta `f372771..8f22c87` มาแบบ 3-way (`git apply --3way`) ตัดไฟล์ `client/tests/*.browser.mjs` 4 ไฟล์ (เครื่องมือเปิดดูด้วยมือ ไม่ใช่ source ที่ปล่อย)
- **รวมอะไรบ้าง:** แอปรับสินค้า (เว็บ `/receiving` + Android Capacitor), OCR/blind-count/เซ็นรับ, หน้าบัญชี (ใบรับของ ร้านค้า ชื่อย่อ รหัสเจ้าหนี้ตามสาขา นำเข้าสินค้า CSV), ติดตามปัญหา/คืนของ/push, ส่งออก AP (`/api/receiving-export/ap/v1/documents`), ซ่อนเมนูรับสินค้าเดิมระยะที่ 1, `pilot/` + `e2e/`, Dockerfile Node 22 + COPY/rm pilot ตอน build. Production ที่ปล่อยแล้ว (หน่วยนับ + หน่วยใช้ UNIT-07..13) อยู่ครบ — ไฟล์ร่วมที่ production แก้และ receiving แก้ซ้ำกันมีเพียง `.gitignore`, `AGENTS.md`, `CHANGELOG.md` (แก้ conflict แล้ว)
- **ทดสอบบนสำเนา SSD (2 รอบ ผลเท่ากัน, Node 23.11 ในเครื่อง):** server `tests/*.test.mjs` 658/658 (ชุดเดิมของ production 12 ไฟล์ 101/101 ผ่านครบ), release-invariants+order-safety 43/43, client `tests/*.test.mjs src/receiving-app/*.test.mjs` 808/808, pilot `pilot/*.test.mjs` 51/51, vite build หลัก + `build:receiving` ผ่าน; เปิด pilot `--port=8846 --ocr=mock --seed=all` บน MySQL จริงบน SSD (ข้อมูล SYNTHETIC) สร้างตาราง receiving_* ได้ 10 ตารางแล้วปิด. ไม่ได้รัน: e2e Playwright, gradle/APK
- **ผลทดสอบ / หลักฐาน:** `/Volumes/SSD Files/SOLAO/market-order-system/reports/integration-2026-10-20/release-port/REPORT.md`
- **ต้องทำก่อนปล่อยจริง:** รันสคริปต์สร้างตาราง `server/scripts/migrate-receiving-*.js` ในขั้น release ที่อนุมัติ (production ไม่สร้างตารางรับสินค้าอัตโนมัติ), ตั้ง env ตาม AGENTS.md หัวข้อระบบรับสินค้า, เจ้าของอนุมัติ deploy

## 2026-10-20 — ปล่อยชุดหน่วยนับ + หน่วยใช้ (UNIT-07..13) (Production)

- **ฐาน Production:** deployment ล่าสุด `e4a28baa` (14 ต.ค.) เป็น *redeploy* ของ `557b0769` (release `2026-10-08-super-admin-line`) ยืนยันจากชื่อ asset ที่ให้บริการตรงกับ build ใน deploy.log; release นั้นต่างจาก commit `c8c8884` 43 ไฟล์ (Discord, LINE group capture, order-safety ฯลฯ ที่ไม่เคย commit) → commit `ef18db1` sync ไฟล์เหล่านั้นจาก release ยกเว้นไฟล์ที่ชุดนี้แก้ (Production = c8c8884 ทุกไฟล์ที่แก้ จึงไม่ทับงานใคร)
- **Release:** `/Volumes/SSD Files/SOLAO/market-order-system/releases/2026-10-20-units-usage/` = release เดิม + 24 ไฟล์ server/client ของชุดนี้ (256 ไฟล์) hash ตรงกับ commit ทุกไฟล์ (`release-manifest.sha256`)
- **ทดสอบ release (SSD):** server tests ทั้งหมด 101/101, preDeploy tests 45/45, client build ผ่าน (`tests.log`); server จาก release กับ DB สำเนา: หน่วยนับ 18/18, หน่วยใช้ 13/13, แท็บแปรรูป 11/11
- **Backup ก่อนเปลี่ยน schema (ตาราง `product_usage_units` ใหม่):** `/Volumes/SSD Files/SOLAO/market-order-system/backups/market-pre-units-usage-20261020/` mysqldump --single-transaction (336 MB gz), gzip -t ผ่าน, SHA256SUMS; **กู้คืนลง MySQL บน SSD ผ่าน** ครบ 116 ตาราง จำนวนแถวตรงกับ Production ทุกตาราง (`row-counts.tsv`, `manifest.json` hold=true)
- **Production:** SUCCESS `68bee663-3106-4188-9b00-fc8cfba45151` (20 ต.ค. 2026 17:50) ผู้ใช้อนุมัติ; จุด rollback `e4a28baa` (= 557b0769); `railway up . --path-as-root --ci -m "หน่วยนับ+หน่วยใช้แปรรูป db2c156"` จาก release directory; healthcheck `/health/db` ผ่าน, `/health` 200; asset ที่ให้บริการ (index-Cp-Mkfuc.js, index-CPRZQrt0.css, vendor, react-vendor) ตรงกับ build ใน `deploy.log` และ chunk ProductionTransform มีแท็บ "ตั้งค่าแปลงหน่วย"; route ใหม่ตอบ 401 เมื่อไม่มี token
- **ตั้งค่าหลัง deploy (Production DB):** สร้างตาราง `product_usage_units` ด้วย DDL เดียวกับโค้ด, เพิ่มหน่วย มิลลิลิตร (มล.) id 40, ตั้ง น้ำปลาทิพรส (229) และ น้ำปลาจันเพชร (706) หน่วยใช้ มล. ×4500 ใน transaction เดียว
- **ค้างอยู่:** ผู้ใช้ต้องการเริ่มสต๊อกใหม่ทั้งหมด (งานแยก ต้องอนุมัติแผน); หน่วยใช้ของ น้ำปรุงรสยำ 4.5 ลิตร / น้ำส้มสายชู / กระเทียมเจียว 300 กรัม รอตัวเลขจากผู้ใช้; รวมหน่วยซ้ำ (ข้อ 3) รออนุมัติ

 ในหน้าแปรรูป (UNIT-13)

- **สถานะ:** Local (ยังไม่ deploy) — branch `units/usage-unit-20261020` (ต่อจาก UNIT-12)
- **สิ่งที่ทำ:** `/production/transform` เพิ่มแท็บที่ 3 "ตั้งค่าแปลงหน่วย" แสดงเฉพาะวัตถุดิบ active ที่อยู่ในสูตรแปรรูปของแผนกผู้ใช้ (พร้อม "ใช้ใน" สินค้าปลายทาง) ค้นหาได้ ตั้ง/ยกเลิกหน่วยใช้ + จำนวนต่อ 1 หน่วยฐาน; บันทึกแล้วหน้าสร้างการแปรรูปโหลดค่าใหม่ทันที
- **API ใหม่:** `GET /api/inventory/production/usage-units?department_id=`, `PUT /api/inventory/production/usage-units/:productId` — แอดมินเลือกแผนกได้, ผู้ใช้ฝ่ายผลิตใช้ได้เฉพาะแผนกตัวเอง (แผนกอื่น 403), สินค้าที่ไม่อยู่ในสูตรแผนก 404; ใช้ตาราง `product_usage_units` เดียวกับหน้าตั้งค่าหน่วยสินค้า (ค่าเป็นของสินค้า ใช้ร่วมทุกแผนก)
- **ไฟล์:** `server/src/controllers/production-usage-unit.controller.js`, `client/src/pages/production/ProductionUsageUnitTab.jsx` (ใหม่); `server/src/models/product-usage-unit.model.js`, `server/src/routes/inventory.routes.js`, `server/src/controllers/inventory.controller.js` (export `canUseProductionTransform`), `client/src/api/inventory.js`, `client/src/pages/production/ProductionTransform.jsx`
- **ทดสอบบน SSD:** node:test 41/41; build ผ่าน; API สิทธิ์/ขอบเขตแผนกกับ DB สำเนา 11/11 (`previews/unit-mgmt-20261020/logs/usage-tab-scenarios.log`): แผนก 20 เห็น 41 รายการตรงกับสูตร; UI มือถือ 375 ไม่เลื่อนแนวนอน, 1440 ตรวจแล้ว

## 2026-10-20 — หน่วยใช้ต่อสินค้า: หน้าแปรรูปกรอกวัตถุดิบเป็น มล. ได้ (UNIT-12)

- **สถานะ:** Local (ยังไม่ deploy) — branch `units/usage-unit-20261020` ต่อจาก `units/unit-management-safety-20261020` (ต้องปล่อยพร้อมกัน)
- **ปัญหา (Production อ่านอย่างเดียว 20 ต.ค.):** น้ำปลาทิพรส/จั่นเพชรเก็บสต๊อกเป็นแกลลอน แต่ครัวกรอกวัตถุดิบเป็น มล. ในหน้าแปรรูป ช่วง มี.ค.–ส.ค. มีรายการกรอก 2,000–12,800 ลงช่องแกลลอน (ทิพรส 16 ครั้ง, จั่นเพชร 18 ครั้ง) ยอดแผนก 20 ติดลบ -109,898.70 / -134,495.90 แกลลอน; พบรูปแบบเดียวกับ น้ำปรุงรสยำ 4.5 ลิตร, น้ำส้มสายชู, กระเทียมเจียว 300 กรัม
- **สิ่งที่ทำ:** ตารางใหม่ `product_usage_units` (หน่วยใช้ + `usage_per_base` = 1 หน่วยฐานเท่ากับกี่หน่วยใช้) ตั้งที่ `/admin/settings/product-units` คอลัมน์ "หน่วยใช้ (แปรรูป)"; `GET /api/inventory/production/configs` ส่ง `required_ingredients[].usage_unit`; `POST /api/inventory/production/transform` รับ `ingredients[].input_unit_id` แล้ว server แปลงเป็นหน่วยฐาน ปัดทศนิยม 2 ตำแหน่ง (คอลัมน์สต๊อก DECIMAL(10,2) ตามที่ผู้ใช้เลือก) ต่ำกว่า 0.01 หรือหน่วยไม่ตรงคืน 400; ไม่ส่ง `input_unit_id` ทำงานเหมือนเดิม; หน้าแปรรูปแสดง "1 แกลลอน = 4,500 มล. → ตัดสต๊อก X" และสรุป "(ตัด X แกลลอน)"; หน่วยที่เป็นหน่วยใช้ถูกนับใน usage ของหน้าจัดการหน่วยนับ (ลบไม่ได้)
- **ไฟล์:** `server/src/utils/usage-unit-rules.js`, `server/src/models/product-usage-unit.model.js`, `server/tests/usage-unit-rules.test.mjs` (ใหม่); `server/src/controllers/inventory.controller.js`, `server/src/models/production-transform-config.model.js`, `server/src/models/product-unit-settings.model.js`, `server/src/controllers/product-unit-settings.controller.js`, `server/src/models/unit-usage.model.js`, `server/src/utils/unit-master-rules.js`, `client/src/utils/usage-unit.js` (ใหม่), `client/src/pages/production/ProductionTransform.jsx`, `client/src/pages/admin/masters/ProductUnitSettings.jsx`, `client/src/utils/unit-management.js`
- **ทดสอบบน SSD:** node:test ทั้งหมด 41/41; client build ผ่าน; scenario กับ DB สำเนา Production (backup 7 ต.ค.) 13/13 (`previews/unit-mgmt-20261020/logs/usage-scenarios.log`): 9000 มล. → -2.00, 3200 มล. → -0.71, payload เก่าไม่เปลี่ยน, 10 มล. 400, หน่วยผิด 400, ลบหน่วยใช้แล้วส่ง มล. 400, client เก่าบันทึกตั้งค่าไม่ลบหน่วยใช้; UI หน้าแปรรูปบันทึกจริงในสำเนาได้ -2.00 แกลลอน
- **ค้างอยู่:** ตั้งหน่วยใช้บน Production (เพิ่มหน่วย มิลลิลิตร แล้วตั้ง ทิพรส/จั่นเพชร ×4500) หลัง deploy; ผู้ใช้ต้องการเริ่มสต๊อกใหม่ทั้งหมด (งานแยก ต้อง backup + อนุมัติ); สูตรเมนูขายหน้าร้านยังใช้ตารางแปลงหน่วยสากลเหมือนเดิม

## 2026-10-20 — หน้าจัดการหน่วยนับ: กันลบหน่วยที่ใช้อยู่ + ปรับหน้า (UNIT-07..11)

- **สถานะ:** Local (ยังไม่ deploy) — branch `units/unit-management-safety-20261020`; รอบแก้ตามผลตรวจ Claude แก้ source ใน worktree เท่านั้น ไม่ build/install/เชื่อม DB/เปลี่ยน schema/commit/push
- **สิ่งที่ทำ:** กันลบหน่วยที่มีข้อมูลอ้างอิงทุกตารางที่กำหนดรวมสินค้าปิดใช้ (409 พร้อม usage); เพิ่ม query ดูการใช้งาน/หน่วยที่ลบแล้วและ route กู้คืนเฉพาะแอดมิน; ตรวจชื่อ/ตัวย่อและความยาว 50/10 code point คืน 400/404/409; ดักชื่อซ้ำรวมหน่วยที่ลบแล้ว
- **หน้าใช้งาน:** ค้นหา/จำนวนที่แสดง/สรุปการใช้งาน ปิดปุ่มลบพร้อมเหตุผล สวิตช์หน่วยที่ลบแล้วและปุ่มกู้คืน ลิงก์ไปตั้งค่าหน่วยสินค้า/แปลงหน่วย error ภาษาไทย; CSV นำเข้าตามลำดับ ข้ามชื่อซ้ำและสรุปเลขแถวพร้อมเหตุผล; แก้สินค้าเก็บ unit_id เดิมเมื่อหน่วยถูกลบ ไม่จับคู่ชื่อบางส่วน
- **ไฟล์:** `server/src/utils/unit-master-rules.js`, `server/src/models/unit-usage.model.js`, `server/src/models/unit.model.js`, `server/src/controllers/units.controller.js`, `server/src/routes/units.routes.js`, `server/tests/unit-master-rules.test.mjs`, `client/src/api/master.js`, `client/src/utils/unit-management.js`, `client/src/pages/admin/masters/UnitManagement.jsx`, `client/src/pages/admin/masters/ProductManagement.jsx`, `docs/modules/master-data.md`, `docs/modules/modules.json`, `AI_GUIDE.md`
- **รอบแก้ตามผลตรวจ Claude:** คอลัมน์จัดการเหลือปุ่มแก้ไข/ลบบรรทัดเดียวชิดขวา gap เท่ากันทุกแถว ย้ายเหตุผลเป็นคำอธิบายรวมสีเทา คง tooltip และเพิ่ม aria-disabled/aria-label พร้อมเหตุผล; การนับ usage รองรับทั้งตารางที่ยังไม่มีและคอลัมน์ lazy ที่ยังไม่ถูก ensure (`ER_BAD_FIELD_ERROR`/1054)
- **ผลตรวจที่ Claude รายงานก่อนรอบแก้นี้:** node:test 3 ไฟล์ที่เกี่ยวข้อง (`unit-master-rules`, `unit-rules`, `stock-ledger`) ผ่าน; `super-admin-line-login.test.mjs` ล้มใน SSD runner เพราะสำเนาไม่มี `server/node_modules` (`jsonwebtoken`) ไม่เกี่ยวกับงานนี้; client build บน SSD ผ่าน; API scenario กับ DB สำเนา Production (backup 7 ต.ค. 2026) บน SSD ผ่าน 18/18
- **ผลตรวจ UI ที่ Claude รายงานก่อนรอบแก้นี้:** desktop 1440 / มือถือ 375 ไม่มี horizontal scroll; แอปไม่มี dark mode ทั้งระบบ; ลบ/กู้คืน/สวิตช์หน่วยที่ลบแล้ว/ปุ่มลบ disabled ทำงาน และ UNIT-08 แสดง “ตัว (ถูกลบแล้ว)” ไม่เปลี่ยนเป็น “ตัวนับ”; หน่วยที่ไม่มีการใช้เลยในสำเนา = กรัม, ฝอง
- **ทดสอบหลังแก้รอบนี้ (Claude รันบน SSD):** node:test `unit-master-rules`, `unit-rules`, `stock-ledger` ผ่าน 29/29; client build ผ่าน; API scenario กับ DB สำเนา Production บน SSD ผ่าน 18/18 (`logs/api-scenarios-v2.log`); UI 1440 คอลัมน์จัดการปุ่มตรงแนวทุกแถว, มือถือ 375 หน้าไม่เลื่อนแนวนอน (ตารางเลื่อนในกรอบเหมือนหน้าแอดมินอื่น); `git diff --check` ผ่าน
- **หลักฐาน/รายงาน:** `/Volumes/SSD Files/SOLAO/market-order-system/previews/unit-mgmt-20261020/` (`api-scenarios.mjs`, `logs/api-scenarios.log`); ผล node:test รอบแก้แสดงในแชต ไม่มีไฟล์ผลลัพธ์ใหม่
- **ค้างอยู่:** Production มี deployment `e4a28baa` (14 ต.ค. 2026) ที่ไม่มีบันทึก ต้องเทียบฐานก่อน deploy งานนี้; รวมหน่วยซ้ำ เช่น กก./กิโลกรัม ยังไม่ทำ — รออนุมัติข้อ 3; การตรวจอ้างอิงก่อนลบยังไม่ได้ล็อกร่วมกับ writer ทุกโมดูล ต้องประเมิน concurrent writes ก่อนปล่อยจริง

## 2026-10-08 — Super Admin เข้าสู่ระบบด้วย LINE + ปิด PIN 1997 (Production)

- **สถานะ:** Production `557b0769-045e-4fb6-8714-a42cfee181c1` (rollback `0af75d5f`), branch `auth/super-admin-line-2026-10-08`
- **สิ่งที่ทำ:** ตั้ง `SUPER_ADMIN_PIN` สุ่มใน Railway (PIN 1997 ใช้ไม่ได้แล้ว); ลบปุ่ม PIN จากหน้า login; เพิ่ม LINE Login สำหรับ Super Admin ใช้ channel เดียวกับ HRMS อนุญาตเฉพาะ LINE userId ใน `SUPER_ADMIN_LINE_USER_IDS`; env/route ใหม่ดู `docs/releases/2026-10-08-super-admin-line.md`
- **ผลทดสอบ:** tests 85/85, build ผ่าน, ทดสอบ endpoint บน server จริงกับ DB สำเนา SSD, Production health 200
- **หลักฐาน:** `/Volumes/SSD Files/SOLAO/market-order-system/releases/2026-10-08-super-admin-line/`
- **ค้างอยู่ (ผู้ใช้):** เพิ่ม Callback URL ใน LINE Developers และใส่ `LINE_LOGIN_CHANNEL_SECRET` ใน Railway; `STORE_PIN`/`GENERAL_PURCHASE_READONLY_PIN` ยังเป็น 1997

## 2026-10-08 — แก้บั๊กแปลงหน่วย UNIT-01..06 + UX ตัวคูณ (Production)

- **สถานะ:** Production `27ab75c3` — branch `units/conversion-ux-fixes-2026-10-08` (ไม่ push, ไม่แตะ schema)
- **สิ่งที่ทำ:** UNIT-01 แก้ `saveProductUnitSettings` (500 หลังเขียนข้อมูล) และทำให้ atomic ด้วย transaction เดียว; UNIT-02 สูตรใช้หน่วยฐานของสินค้าที่เลือกเสมอ + server คืน 400 เมื่อหน่วยไม่ตรงและไม่มีตัวแปลง; UNIT-03 รายการตั้งค่าหน่วยโหลดได้ถึง 2000 พร้อม `total` และข้อความ "แสดง X จาก Y"; UNIT-04 ประโยค "1 หน่วย = N หน่วยฐาน" + เตือนเมื่อ N<1 + หัวคอลัมน์ภาษาไทยบอกทิศ + คำอธิบายหน้าแปลงหน่วย; UNIT-05 กันเปลี่ยนหน่วยฐานของสินค้าที่มีข้อมูลอ้างอิง (409, override ด้วย `force_unit_change`)
- **API:** `GET /api/product-unit-settings` เพิ่ม `total`; `PUT /api/product-unit-settings/:id` และ `PUT /api/products/:id` ตอบ 409 (`code: BASE_UNIT_CHANGE_BLOCKED`, `references`) และคืน `warning` เมื่อ force; `POST /api/recipes/:id/items`, `PUT /api/recipes/items/:itemId` ตอบ 400 (`code: RECIPE_UNIT_MISMATCH`)
- **ผลทดสอบ:** node:test 18/18 (เพิ่ม `server/tests/unit-rules.test.mjs` 4 รายการ), client build ผ่าน, import โมดูล server ผ่าน (ไม่มีการทดสอบกับ DB จริง)
- **หลักฐาน:** `/Volumes/SSD Files/SOLAO/market-order-system/reports/units-ux-fixes-2026-10-08.md`, `docs/modules/master-data.md`
- **ค้างอยู่:** snapshot ตัวคูณหน่วยซื้อใน PO, หน่วยนับสต๊อกแยกตามแผนก, ผลข้างเคียงที่การตั้งหน่วยซื้อเขียน `unit_conversions` สากล, ทดสอบ flow จริงกับ MySQL ก่อน deploy
- **ตรวจเพิ่มบน DB สำเนา (SSD):** ลบการเขียนทับ `unit_conversions` สากลจากการตั้งหน่วยซื้อ (UNIT-06); แก้ save ค้าง lock wait timeout ตอนเรียกครั้งแรกหลัง restart (ensure/backfill schema ใช้ pool แยกระหว่าง transaction) โดยเตรียม schema ก่อนเปิด transaction; แก้ `updateTemplate` อ้าง `db` ที่ไม่มี (พารามิเตอร์ connection ใส่ผิดฟังก์ชัน); scenario กับ MySQL 8/8 ผ่าน (`logs/units-scenarios.log` ใน previews/inv-bugfix-20261007T151025)

- **Production:** SUCCESS `27ab75c3-0729-4b20-9eee-e452d883a745` (8 ต.ค. 12:03) ฐาน release discord-format `7a9826b4`; รอบแรก `36cb15fe` ใช้ฐานเก่าทำงาน Discord หาย ~2 นาที ไม่มีออเดอร์ช่วงนั้น ดู `docs/releases/2026-10-08-units-ux.md`
## 2026-10-08 — แก้ชื่อสินค้าซ้ำ/สะกดผิด (Production, แก้ข้อมูล)

- **สถานะ:** Production (แก้ข้อมูลโดยตรง ไม่ลบ/ไม่รวมสินค้า)
- **สิ่งที่ทำ:** เปลี่ยนชื่อ 82 รายการ: สินค้าชื่อเดียวกันคนละกลุ่มเติม "(กลุ่มสินค้า)" เช่น ไข่ไก่ (ตลาดสด)/(ผลิตคันคลอง); คนละหน่วยเติม "(หน่วย)"; แก้สะกด ตะไคร์→ตะไคร้, ฮวด→หวดนึ่งข้าว, เบคกิ้ง→เบกกิ้งโซดา, เขียงพพลาสติก→เขียงพลาสติก, เครติต→เครดิต; ตัดช่องว่างเกิน/เว้นวรรคก่อนวงเล็บ
- **ผลทดสอบ:** ซ้อมบนสำเนา SSD แล้วรันจริงพร้อม guard ชื่อเดิม (ไม่ตรง 0) เปลี่ยน 82 แถว; ไม่มีระบบใดจับคู่สินค้าด้วยชื่อ
- **หลักฐาน:** `docs/releases/2026-10-08-product-names.sql`, `/Volumes/SSD Files/SOLAO/market-order-system/releases/2026-10-08-product-names/` (pre-products.sql.gz)
- **ค้างอยู่:** ชื่อซ้ำจริงกลุ่มเดียวกัน 2 คู่: หวดนึ่งข้าว (id 609, 886), น้ำมันพริกเผายกเลิก (id 366, 374)

## 2026-10-08 — ล้างหน่วยนับซ้ำ + ตัวย่อภาษาไทย (Production, แก้ข้อมูล)

- **สถานะ:** Production (แก้ข้อมูลโดยตรง ไม่มี deploy)
- **สิ่งที่ทำ:** รวมหน่วยซ้ำ 5 คู่ (กิโลกรัม, กระป๋อง, แกลลอน, ปี๊บ, ตัว), ตัวย่ออังกฤษเป็นไทย, แก้สูตรโค้กซีโร่ให้ใช้หน่วยกระป๋อง ทำให้สูตรขายปลาทับทิม 9 เมนูและโค้กซีโร่ 2 เมนูตัดสต็อกได้
- **ผลทดสอบ:** ซ้อมบนสำเนา SSD แล้วรันจริงใน transaction เดียว ตรวจ: อ้างอิงหน่วยเลิกใช้ 0, สูตรหน่วยไม่ตรง 0, ตัวย่ออังกฤษ 0, health/db 200
- **หลักฐาน:** `docs/releases/2026-10-08-units-cleanup.md`, `/Volumes/SSD Files/SOLAO/market-order-system/releases/2026-10-08-units-cleanup/`
- **ค้างอยู่:** ทำให้ทุกหน้าใช้รูปแบบแสดงหน่วยเดียวกัน (ต้องแก้โค้ด)

## 2026-10-07 — Deploy ชุดแก้คลัง + ตั้งยอดจากการนับล่าสุด (Production)

- **สถานะ:** Production `80d2e500-494a-47be-b84f-d15304bde15e` SUCCESS, rollback `bbf8d57f-4079-441b-971f-0d302fabcff3`
- **สิ่งที่ทำ:** deploy ไฟล์ชุด INV-01..07 บนฐาน release 2026-10-06; สำรอง DB ลง SSD และทดสอบ restore; รัน reflow (32 คู่) และปรับยอดจากการนับล่าสุด 237 รายการ (`server/scripts/apply-latest-stock-checks.mjs`)
- **ผลทดสอบ:** tests 61/61, client build ผ่าน, health/db 200, ตรวจซ้ำไม่มีการนับค้างและ reflow เหลือ 0
- **หลักฐาน:** `docs/releases/2026-10-07-inventory-ledger.md`, `/Volumes/SSD Files/SOLAO/market-order-system/releases/2026-10-07-inventory-ledger/`
- **ค้างอยู่:** ยอดติดลบ 526 คู่ของสินค้าที่ยังไม่เคยนับ; INV-08, INV-09

## 2026-10-07 — SQL smoke test ชุดแก้คลังบนสำเนา DB + แก้ deadlock + สคริปต์ reflow (Local, ยังไม่ deploy)

- **สถานะ:** Local — branch `inventory/stock-bugfix-2026-10-07` ยังไม่ push/ไม่ deploy
- **สิ่งที่ทำ**
  - ดึงสำเนา Production แบบอ่านอย่างเดียวลง SSD แล้วรันโค้ดใหม่กับ MySQL ชั่วคราวบน SSD
  - แก้ `lockBalanceRow` จาก INSERT IGNORE เป็น INSERT … ON DUPLICATE KEY UPDATE (deadlock เมื่อเขียนพร้อมกัน พบจาก smoke test)
  - เพิ่ม `server/scripts/reflow-stock-ledger-absolute.mjs` (dry-run เป็นค่าเริ่มต้น, `--apply`, `--report`) สำหรับรันครั้งเดียวตอน deploy
  - ปิด `server/scripts/reflow-transaction-balances.js` (ต้องใส่ `--legacy-running-sum`) เพราะคำนวณแบบเก่าจะทับยอดนับ
  - ตรวจ INV-10: ยอดเปลี่ยน 20/2,996 คู่หลัง reflow ส่วนใหญ่เป็นการแก้ตัดซ้ำจาก INV-01
- **ผลทดสอบ:** scenario 8 กรณี (sync ขาย, แปรรูปย้อนวัน, ลบยอดขาย, init-balance, ล้างเช็ค, เขียนพร้อมกัน 20 ครั้ง, apply+variance, วันที่ไทย) ผ่านทั้งหมดหลังแก้ deadlock และรัน reflow; สคริปต์ reflow รันซ้ำได้ผล 0 คู่ (idempotent)
- **หลักฐาน:** `/Volumes/SSD Files/SOLAO/market-order-system/reports/inventory-sql-smoke-2026-10-07.md`
- **ค้างอยู่:** INV-08, INV-09; ขั้นตอน deploy ต้องรัน reflow script หลังปล่อยโค้ด

## 2026-10-07 — แก้บั๊กระบบคลัง INV-01..INV-07 (Local, ยังไม่ deploy)

- **สถานะ:** Local — branch `inventory/stock-bugfix-2026-10-07` ฐาน commit `265abf4` ยังไม่ push/ไม่ deploy
- **สิ่งที่ทำ**
  - INV-01/02: รายการ stock_check เป็นยอดสัมบูรณ์ใน reflow (`server/src/utils/stock-ledger.js`, `recalculateLedgerBalances`); sync ขายตามสูตร, แปรรูป, ลบยอดขาย reflow ledger ใน transaction เดียวกัน
  - INV-03: ล็อกแถว `inventory_balance` (`lockBalanceRow`) ใน `createTransaction`, แปรรูป, apply, reflow
  - INV-04/06: แก้ `is_applied`/`has_newer_applied` และ `system_quantity` ในรายงาน variance
  - INV-05: กรองวันที่ไทยเป็นช่วง UTC (dashboard, ประวัติแปรรูป, ลบยอดขาย, gate ของ apply, usage report, realtime balance, effective date ของ movement/stock card)
  - INV-07: `init-balance` ตั้งยอดสัมบูรณ์ (`setInitialBalance`); ล้างเช็คสต็อกที่ apply แล้วตอบ 409
  - เอกสาร: `docs/modules/inventory.md` (บั๊กที่รู้แล้ว + บั๊กที่พบเพิ่ม INV-08..10), `docs/modules/modules.json`
- **ผลทดสอบ (รันผ่านตัวรัน SSD):** `node --test server/tests/*.test.mjs` 14 ผ่าน/0 ล้มเหลว ทั้ง TZ=UTC และ TZ=Asia/Bangkok; import controllers/models ที่แก้ได้ทั้ง 5 ไฟล์; `vite build` ของ client สำเร็จ; SQL ยังไม่ได้ทดสอบกับ MySQL จริง
- **หลักฐาน:** `/Volumes/SSD Files/SOLAO/market-order-system/reports/inventory-stock-bugfix-2026-10-07.md`
- **ค้างอยู่ก่อน deploy**
  - SQL ที่แก้ยังไม่เคยรันกับ MySQL จริง ต้อง smoke test บน DB สำเนาใน SSD (variance report, sync ขาย, ลบยอดขาย, แปรรูป)
  - ตรวจ INV-10 (stock_check เก่าที่ `balance_after` อาจไม่ใช่ยอดนับ) เทียบกับ `stock_checks.stock_quantity` ก่อน deploy
  - INV-08, INV-09 ยังไม่แก้
  - ยังไม่ได้แก้ `AGENTS.md` (ไม่มี route/ตาราง/enum ใหม่) ค่าความหมายของ `init-balance` เปลี่ยนเป็นสัมบูรณ์ ต้องแจ้งผู้ใช้หน้าจอที่เรียก

# ประวัติงานรับสินค้า (ยกมาจาก CHANGELOG ของ branch receiving/integration-20261020)

### 2026-10-20 — แก้ UX จากการทดสอบมือถือจริง 072q (branch receiving/ui-device-fixes-q, ยังไม่ commit)
- Q3 หน้านับ: แถวเดียวต่อสินค้า (ชื่อ | ช่องนับ | ปุ่ม 0 ขนาด 44px) คำอธิบาย "ว่าง = ยังไม่นับ" แสดงครั้งเดียวด้านบน; 360×800 เห็น 4 รายการ (เดิม 1)
- Q2 หมายเหตุรายการ: ปุ่ม "+ หมายเหตุ" แล้วค่อยเปิดช่อง (เปิดเองเมื่อมีหมายเหตุ); เหตุผลของนอกใบสั่งยังแสดงเสมอ
- Q1 สรุปใบไม่มีบิล: บรรทัดเดียว "ไม่มีบิล · บัญชีขอบิลและตรวจราคา" รายละเอียดมูลค่าพับไว้
- Q4 คิว: การ์ดร้านใช้เลือกร้านอย่างเดียว ปุ่มเริ่มรับของมีปุ่มเดียวด้านล่าง
- ทดสอบบน SSD 2 รอบ: server 642 · client 808 · pilot 51 · vite build ทั้งสองผ่าน (ไม่มีการเปลี่ยน server/API)

### 2026-10-20 — รวมงานรับสินค้า + เชื่อมบัญชีเจ้าหนี้ + สต๊อก + ออกแบบ UI (สถานะ: Local / Staging บางส่วน)

ผู้ทำ: Codex gpt-6.1-sol (A1, B, C, D, UI-1..UI-5), Sonnet subagents (แก้/รวม), Claude ตรวจ/รวม/ทดสอบ
ผลทดสอบล่าสุด (int-r4, 2 รอบบน SSD): server 642/642 · client 797/797 · pilot 51/51 · vite build ทั้งสองผ่าน · APK `reports/receiving-int-r4/receiving-debug.apk`

#### งานที่รวมใน branch นี้
- **ฐาน receiving/apk 0e9cda5** (งาน 20 ต.ค. ก่อนหน้า): คิวรวมร้านไม่บังคับรับ, หน้าร้านค้าและชื่อย่อ (1 แถว/ร้าน, รหัสเจ้าหนี้ตามสาขา, ลิงก์ไปหน้าซัพเดิม), เตือนจำนวนผิดปกติ, หมายเหตุต่อบรรทัด, void ข้ามวันโดยบัญชี 7 วัน, ใบวางบิล/ใบสรุปรอบ (statement), ส่วนลดบรรทัดติดลบ, จับคู่ด้วยรหัสสินค้าในบิล, แผ่นเซ็นเต็มจอ, รับของค้าง (รับก่อนหน้า/ยังขาด), 11ข (ยืนยันรับไม่เขียน actual_price), 10ข (ซ่อนเมนูรับสินค้าเดิม + สวิตช์ LEGACY_RECEIVING_WRITES_ENABLED), Dockerfile Node 22
- **A1** `fa6d38c` endpoint ส่งออกใบรับของให้บัญชีเจ้าหนี้ `GET /api/receiving-export/ap/v1/documents` (env `RECEIVING_EXPORT_TOKEN`, ไม่ตั้ง = 503) + `receiving_supplier_branch_codes.branch_id` + index — สัญญา `reports/integration-2026-10-20/CONTRACT-receiving-ap-export-v1.md`
- **B** `78283c1` สต๊อก: ล็อกยอดคงคลังร่วม, คืนของลดสต๊อกแบบระบุจำนวนหน่วยฐาน (ตาราง `receiving_issue_stock_returns`), กันลดซ้ำตอน void, ลิงก์ที่มาใบรับใน StockMovements/StockCheck
- **C** `5509367` + `b6426c4` เพิ่มสินค้าให้ร้าน/นำเข้า CSV พร้อม preview + ชื่อย่อ/รหัสในบิล ใน transaction + audit; pilot seed แม่ริม SYNTHETIC; แก้ DDL pilot ที่ MODIFY คอลัมน์ FK บน MySQL จริง
- **UI-1** `7e96f09` คิว: แยกว่าง/ผิดพลาด, CTA ตามร้าน, ฟอร์มนับ/IME
- **UI-2** `4b5d303` เทียบบิล/สรุป/เซ็น/สำเร็จ: ป้าย blocker, ledger ที่ทราบ/ไม่ทราบ, ลำดับขั้น 4 ช่อง (นับ·ตรวจ·สรุป·เซ็น), AI provenance
- **UI-3** `cd2f0f6` โทเคนดีไซน์ร่วม + หน้าแอดมินรับของ/ร้านค้า + เลือกสาขาจริงให้รหัสเจ้าหนี้
- **UI-4** `6dfc11f` ลำดับชั้นหน้าติดตามปัญหา
- รวม/แก้หลังรวม: `10d0e5a`, `0627ea1`, `62c2266`, `01434cf` (เทสต์ class shell ตามพฤติกรรม), `d8315ef`

#### งานคู่ใน general-cashflow (branch แยก ยังไม่รวม)
- **A2** `cashflow/ap-receiving-import` `a1ebcc8` นำเข้าใบรับของเป็นหลักฐานซื้อใน AP ledger (ไม่สร้างยอดจ่าย), กันซ้ำกับ LBC, env `MARKET_RECEIVING_EXPORT_URL`/`MARKET_RECEIVING_EXPORT_TOKEN` — server 398 · client 81
- **UI-5** `cashflow/ap-ui-redesign` `f626b02` หน้า AP ledger/ใบรับของตามโทเคนร่วม — server 398 · client 83

#### Deploy / สถานะ
- Staging `solao-receiving-staging`: deployment `1216ff56` (commit 4631bd0 ของ receiving/apk) SUCCESS 2026-10-20 17:35 — **deploy ครั้งนั้นไม่ได้ใส่ `-m` และยังไม่ได้ตรวจ hash runtime** (ผิดข้อ 7 AGENTS.md — รอบหน้าทำครบ)
- Production: **ยังไม่ deploy / ยังไม่ migrate / ยังไม่ push** — รอเจ้าของอนุมัติ; ต้องประกอบ branch รวมจาก production-base ก่อนปล่อย
- Schema ใหม่ (additive) ที่ต้องมีก่อนปล่อย: ดู `reports/receiving-overnight-2026-10-18/RELEASE-PLAN.md` + ตาราง `receiving_issue_stock_returns`, คอลัมน์ `receiving_supplier_branch_codes.branch_id`, index `idx_receiving_documents_export`, `uq_receiving_supplier_branch`

#### ค้าง
- ตรวจภาพหน้าจอ 375/1440 สว่าง/มืด ของ UI ใหม่ และทดสอบบนมือถือจริงกับ build int-r4
- รหัสเจ้าหนี้ตามสาขาที่บันทึกก่อนมี branch_id ต้องผูกสาขาใหม่ในหน้าร้านค้า
- MODIFY COLUMN เก่าใน supplier.model.js:87, purchase-order.model.js:37 (นอกเส้นทางงานนี้)
- โทรศัพท์ทดสอบต่อ Wi-Fi ที่ไม่มีอินเทอร์เน็ต — ใช้ proxy ผ่าน USB (127.0.0.1:8842 → staging) ชั่วคราว
