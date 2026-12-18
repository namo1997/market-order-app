# 18 ธันวาคม 2026 — ปล่อยขึ้น Production: ช่องทาง agent ตรวจเงินขาด/เกิน (เจ้าของสั่ง "ทดสอบและปล่อยตามกติกากลางเลย")

- ปล่อย commit `84057c135037b6a43e9c624824724e0108826d97` (โค้ดเท่ากับ 0de1e8f ที่เทสต์แล้ว ต่างกันแค่เอกสาร) จาก clone สะอาดของ GitHub ด้วย `railway up` ถือกุญแจ `cashflow/production` ตลอด
- เทสต์ซ้ำบน commit ที่ปล่อย: server 507 ผ่าน 498 ไม่ผ่าน 0 ข้าม 9; client 63/63; build ผ่าน; Apps Script 17/17 เก็บที่ `/Volumes/ข้อมูล/ทดสอบระบบ/general-cashflow/84057c1/`
- ก่อนปล่อย: `/health` = e75fadc = `cashflow/production-base`; deployment e65eea65 SUCCESS; ส่วนต่างจากฐานคือ 13 ไฟล์ของงานนี้
- ตัวแปร (`--skip-deploys` ก่อน `railway up` รอบเดียว): `CASHFLOW_BUILD_COMMIT`, `CASHFLOW_AGENT_SCOPE=read`. `CASHFLOW_AGENT_TOKEN_SHA256` ด่านบอทห้ามตั้ง (ค่าเกี่ยวกับกุญแจ) ให้เจ้าของตั้งเองที่หน้าเว็บ Railway; กุญแจอยู่ที่ iMac `~/.config/cashflow-agent/token`
- ผล: deployment `d06f0564-848d-4065-a762-42ce3b116c77` SUCCESS; `/health` commit ตรง, `source_sha256` `7eb1e6749f827a0cbc55daf9338ee137bf30a03ba9fa753005c6009c17374503` / 113 ไฟล์ ตรงกับ clone; log ตอนเริ่ม 0 error
- ตรวจหลังปล่อย: `/api/agent/cash-variance` ไม่มี token 401, กุญแจ agent ตอบ 401 `agent_disabled` (ยังไม่ตั้ง hash = ปิดตามที่ออกแบบ), สรุปแคชเชียร์ไม่มี token 401, หน้าเว็บ 200
- เลื่อน `cashflow/production-base` ไป 84057c1 (fast-forward) และคืนกุญแจแล้ว

# 18 ธันวาคม 2026 — ช่องทาง agent ตรวจเงินขาด/เกิน (ยังไม่ปล่อย)

- เจ้าของสั่ง: ทำช่องทางให้ agent (Claude) อ่านและสั่งงานตรวจ แก้ไข ยืนยันเงินขาดเกินโดยตรง ใช้ endpoint เดิมเท่านั้น ไม่เพิ่มตาราง ทุกการเขียนต้องมีเหตุผลและบันทึกว่า agent ทำ ใช้กุญแจแยก ไม่ใช้ PIN แอดมิน
- ก่อนเริ่ม: ฐาน `cashflow/production-base` = e75fadc = commit ที่ปล่อย 16 ธ.ค. (deployment e65eea65 SUCCESS ตาม `solao status`); branch งาน `cashflow/variance-review-20261218` แตกจาก e75fadc
- เพิ่ม `server/src/agentAccess.js`, `server/src/domain/agentPolicy.js`, `server/src/agentCashVariance.js`; แก้เล็กน้อย `auth.js` (รับกุญแจ `cfagent_`, JWT อ้างเป็น agent ไม่ได้), `domain/permissions.js` (สิทธิ์ agent ตามระดับ), `config.js`, `server.js` (ด่านเขียนของ agent ก่อนสวิตช์ decision เดิม และ route อ่าน), `domain/cashierDailySummary.js` (export `realMoneyTotals` ให้หน้าอ่านใช้สูตรเดียวกับข้อความ LINE โดยไม่แตะ `daySection`)
- ไม่มีตารางหรือคอลัมน์ใหม่: ผู้ใช้ `agent_claude` เก็บเป็น role `auditor` (คอลัมน์เป็น ENUM) แต่บันทึก `actor_role = 'agent'` ใน audit_logs/decision_events; ปิดอยู่จนกว่าจะตั้ง `CASHFLOW_AGENT_TOKEN_SHA256`; ระดับเริ่มต้น `read`
- รายละเอียดและวิธีใช้: `docs/agent-cash-variance.md`
- เทสต์ commit `0de1e8f` บนสำเนาในเครื่อง เก็บที่ `/Volumes/ข้อมูล/ทดสอบระบบ/general-cashflow/0de1e8f/` (`logs/summary.log`)
  - server 507 เทสต์ ผ่าน 498 ไม่ผ่าน 0 ข้าม 9 (เพิ่ม 18 เทสต์); client 63/63; client build ผ่าน; Apps Script 17/17
  - preview: server จริง + MariaDB 10.11 ในกล่อง agent-box (เครื่องนี้ห้ามเรียก docker ตรง จึงใช้แทน `npm run preview`) ข้อมูลสมมติเท่านั้น ไม่แตะ Production: ระดับ review 25/25, ระดับ close 3/3, ไม่ตั้งกุญแจ = ปิด 1/1, log server 0 error (`logs/preview/`). รอบ 1–4 ล้มเพราะสคริปต์เทสต์เอง (อ่านผล seed ผิด, ข้อมูลสมมติไม่สมจริง, ลำดับเรียง) เก็บ log ไว้
- ยังไม่ได้ deploy และยังไม่ได้ตั้งตัวแปร รอเจ้าของเลือกระดับสิทธิ์และสั่งปล่อย

# 16 ธันวาคม 2026 — สรุปขาด/เกินแคชเชียร์: แก้คำ 3 จุดให้อ่านแล้วบวกลงตัว (ยังไม่ปล่อย)

- เจ้าของอ่านข้อความคันคลองที่ส่ง 16 ธ.ค. แล้วถามว่าตรรกะถูกไหม ตรวจกับข้อมูลจริงแล้วตัวเลขถูกทุกบรรทัด แต่มี 3 จุดที่ชวนสงสัย เจ้าของสั่ง "ปรับเลย"
- แก้ `server/src/domain/cashierDailySummary.js` ไฟล์เดียว ไม่เปลี่ยนวิธีคิดยอดรวม ไม่แตะฐานข้อมูล
  1. คำใบ้รายช่องทางต้องรวมได้เท่าบรรทัดหลักเสมอ: ส่วนที่เหลือขึ้นบรรทัด `  - เศษไม่ถึง 1 บาท ขาด/เกิน X` หรือ `  - ส่วนที่แยกช่องทางไม่ได้ ขาด/เกิน X` (ตั้งแต่ 1 บาท)
     - ต้นเหตุ: คันคลอง 15 ธ.ค. POS รวม 87,779.90 แต่ยอดแยกช่องทางของ POS เองรวมได้ 87,780.15 คำใบ้จึงรวมได้ 28.25 ใต้บรรทัดหลัก 28.50
  2. เงินสดที่ยังไม่มีใครนับซ้ำในระบบ ขึ้นหมายเหตุบรรทัดสุดท้าย `ℹ️ เงินสด 15 ธ.ค., 14 ธ.ค. ใช้ยอดที่แคชเชียร์นับ ยังไม่ได้ตรวจนับซ้ำ` (ไม่ตั้ง attention)
  3. หัวหมวดเมื่อวานซืนเปลี่ยนจาก `(หลังเงินบัตร SCB/Grab เข้า)` เป็น `(ตรวจซ้ำรอบสอง)` และ `• ยังรอเงินเข้า` เป็น `• ยังรอเงินเข้าหรือรายงาน` เพราะของเดิมขึ้นทุกวันแม้เงินยังไม่เข้า คันคลองรับบัตรทาง KTC และ Grab เช็คกับรายงานรายวัน
- เทสต์ commit `150f4ba` บนสำเนาในเครื่อง แล้วเก็บที่ `/Volumes/ข้อมูล/ทดสอบระบบ/general-cashflow/150f4ba/` (`logs/summary.log`)
  - server 489 เทสต์ ผ่าน 480 ไม่ผ่าน 0 ข้าม 9 (เพิ่ม 2 เทสต์: ข้อความคันคลอง 15 ธ.ค. จากตัวเลขจริง และเงินสดที่นับแล้วไม่ขึ้นหมายเหตุ)
  - Apps Script 17/17; client 63/63; client build ผ่าน
- เทียบกับข้อมูลจริง (`review/verify-wording.mjs`, `logs/review-verify-wording.log`): รันโค้ดเดิม (01efc35 = Production) กับโค้ดใหม่บนสำเนาข้อมูล Production ชุดเดิมของ 15 ธ.ค. ย้อนหลัง 7 เช้า 2 สาขา รวม 14 ข้อความ
  - นอกจาก 3 จุดที่ตั้งใจแก้ ข้อความเหมือนเดิมทุกบรรทัด และ attention ไม่เปลี่ยน
  - คำใบ้รวมได้เท่าบรรทัดหลักครบ 22 หมวด มีบรรทัดเศษ 8 บรรทัด (0.10–0.75 บาท) หมายเหตุเงินสดขึ้นทั้ง 14 ข้อความ
  - สำเนาข้อมูลชุดนั้นไม่มีวันที่ 15 ธ.ค. ข้อความของ 15 ธ.ค. เทียบจากเทสต์ที่ใส่ตัวเลขจริงของวันนั้น (อ่านผ่าน Business MCP)
- เทียบกับ Production: `/health` = 2b45fdf = `cashflow/production-base` ต่างกัน 5 ไฟล์ (โค้ดไฟล์เดียว, เทสต์, `docs/cashier-line-imac.md`, `AGENTS.md`, `CHANGELOG.md`)
- ข้อจำกัดที่รู้: หมายเหตุเงินสดจะขึ้นทุกวันจนกว่าจะมีการนับเงินสดซ้ำในระบบ
- เพิ่มรอบสอง (เจ้าของสั่ง "รวมขาด รวมเกิน เท่าไร ต้องสรุปด้วย"): คำใบ้ตั้งแต่ 2 บรรทัดปิดด้วย `  รวมเกิน A, รวมขาด B, สุทธิ ขาด/เกิน X` ถ้ามีบรรทัดมัดจำ แทรก `หักมัดจำ …` / `บวกมัดจำ …` ก่อนสุทธิ
  - คันคลอง 15 ธ.ค.: `รวมเกิน 38.50, รวมขาด 10.00, สุทธิ เกิน 28.50`; 14 ธ.ค.: `รวมเกิน 804.50, รวมขาด 776.00, สุทธิ เกิน 28.50`
  - เทสต์ commit `c7e69c2` เก็บที่ `/Volumes/ข้อมูล/ทดสอบระบบ/general-cashflow/c7e69c2/` (`logs/summary.log`): server 489 ผ่าน 480 ไม่ผ่าน 0 ข้าม 9; Apps Script 17/17; client 63/63; client build ผ่าน
  - เทียบกับสำเนาข้อมูล Production ชุดเดิม 14 ข้อความ (`logs/review-verify-wording.log`): มีบรรทัดรวม 16 บรรทัด ทุกบรรทัดรวมเกิน − รวมขาด ± มัดจำ = สุทธิ = บรรทัดหลัก นอกจากบรรทัดที่ตั้งใจเพิ่ม ข้อความเหมือนเดิมทุกบรรทัด
- ยังไม่ได้ deploy รอเจ้าของอนุมัติ

# 15 ธันวาคม 2026 — ปล่อยรอบสามขึ้น Production: ข้อความสรุปแคชเชียร์ตัดสินที่เงินเข้าจริง

- เจ้าของเลือก "แก้ให้ยึดเงินเข้าจริงก่อน" (ซึ่งรวมการปล่อยอีกรอบแล้วค่อยส่ง) จึงปล่อย commit `2b45fdfa9445d35c5ff41272a0f5a0117f46bf78` (โค้ดเท่ากับ 01efc35 ที่เทสต์แล้ว ต่างกันแค่ `CHANGELOG.md`) จาก clone สะอาดของ GitHub ด้วย `railway up` ถือกุญแจ `cashflow/production` ตลอด
- ก่อนปล่อย: Production `/health` = 6ea8bb6 = `cashflow/production-base`; ส่วนต่างจากฐาน 5 ไฟล์ (โค้ดไฟล์เดียว `server/src/domain/cashierDailySummary.js` + เทสต์ + เอกสาร)
- ตั้ง `CASHFLOW_BUILD_COMMIT` ด้วย `--skip-deploys` ก่อน `railway up` (รอบเดียว)
- ผล: deployment `6f3661e0-fdee-4b8e-8fbc-2afc259aea8f` สำเร็จ; `/health` commit ตรง, `source_sha256` `78ab881f288ffa477b2758c286f16b5560859cf92675d3fa998cad91d768d90e` / 110 ไฟล์ ตรงกับ clone; log ตอนเริ่ม 0 error; เรียกสรุปแคชเชียร์ไม่มี token/ผิด token ได้ 401
- ข้อความจริงจาก Production ตรงกับที่รันบนสำเนาข้อมูลก่อนปล่อยทุกบรรทัด: KK 14 ธ.ค. `เงินเข้าจริงเทียบ POS เกิน 28.50 (แคชเชียร์ลงไว้ เกิน 20.50)`, KK 13 ธ.ค. เกิน 129.80, SK 14 และ 13 ธ.ค. ตรง
- เลื่อน `cashflow/production-base` ไป 2b45fdf (fast-forward) และคืนกุญแจแล้ว

# 15 ธันวาคม 2026 — สรุปขาด/เกินแคชเชียร์: ตัดสินที่เงินเข้าจริง (เจ้าของสั่ง)

- เจ้าของสั่ง: "การสรุปขาดเกินคือต้องดูเงินเข้าจริงๆ" ของเดิมบรรทัดแรกเทียบตัวเลขที่แคชเชียร์ลงกับ POS จึงแก้ให้เทียบเงินเข้าจริงกับ POS (ยอดรวมยังเป็นตัวตัดสิน บรรทัดช่องทางเป็นแค่คำใบ้เหมือนเดิม)
- แก้ `server/src/domain/cashierDailySummary.js` ไฟล์เดียว (Opus เขียน อีกคนตรวจ) ไม่แตะหน้าภาพรวม ไม่แก้ข้อมูล รูปแบบที่ iMac ใช้ (`text`, `attention`) เหมือนเดิม
  - เงินจริงของแต่ละช่องทาง: เงินเข้าแล้ว = เงินเข้า + ค่าธรรมเนียม (รวมเงินสดที่นับแล้ว); ยังไม่เข้าแต่มีรายงานรายวัน (K SHOP ของ QR, รายงาน Grab) = ยอดรายงาน; ไม่มีหลักฐาน = ใช้ยอดที่ลงไว้ก่อนและขึ้น `• ยังรอเงินเข้า (ใช้ยอดที่ลงไว้ก่อน): …`
  - บรรทัดหลัก `• เงินเข้าจริงเทียบ POS ตรง ✓ / ขาด X / เกิน X` ต่อท้าย `(แคชเชียร์ลงไว้ …)` เมื่อต่างกันตั้งแต่ 1 บาท แล้วบอกช่องทางที่เงินจริงต่างจากที่ลง (`เงินเข้า/ตามรายงาน/นับได้ น้อยกว่า/มากกว่าที่ลง X`)
  - ใช้รูปแบบเดียวกันทั้งเมื่อวานและเมื่อวานซืน (`📅 13 ธ.ค. (หลังเงินบัตร SCB/Grab เข้า)`); KTC ที่เข้าขาดในวันขายถือว่ารออีกก้อน; บัตรกสิกร (รายเดือน) ขึ้นว่ารอเฉพาะเมื่อวาน; หมวดเงินค้างเกิน 3 วันเหมือนเดิม
- เทสต์ commit `01efc35` บนสำเนาในเครื่อง แล้วเก็บที่ `/Volumes/ข้อมูล/ทดสอบระบบ/general-cashflow/01efc35/` (`logs/summary.log`): server 487 เทสต์ ผ่าน 478 ไม่ผ่าน 0 ข้าม 9; Apps Script 17/17 (รอบแรกสั่งผิดโดยส่งชื่อโฟลเดอร์ให้ node จึงขึ้น rc=1 รันใหม่ด้วยรายชื่อไฟล์ผ่าน); client 63/63; client build ผ่าน
- เทียบกับข้อมูลจริง: ดึงข้อมูลที่หน้าสรุปใช้จาก Production แบบอ่านอย่างเดียว (24 พ.ย.–14 ธ.ค.) มารันโค้ดใหม่ย้อนหลัง 7 เช้า (9–15 ธ.ค.) 2 สาขา รวม 28 หมวดวัน ยอดรวมตรงกับที่ผู้ตรวจคิดแยกเองทุกหมวด บรรทัดช่องทางรวมได้เท่ายอดรวม (`review/verify-real.mjs`, `logs/review-verify-real.log`)
  - ข้อความของ 15 ธ.ค.: KK 14 ธ.ค. `เงินเข้าจริงเทียบ POS เกิน 28.50 (แคชเชียร์ลงไว้ เกิน 20.50)` เพราะรายงาน QR กสิกรมากกว่าที่ลง 8.00; KK 13 ธ.ค. เกิน 129.80; SK 14 และ 13 ธ.ค. ตรง (รอเงินบัตรกสิกร 7,420.00 และรายงาน Grab 14 ธ.ค.)
- ข้อจำกัดที่รู้: เงินสดไม่มีหลักฐานธนาคารรายวัน จึงถือยอดที่นับเป็นเงินจริง; บัตรกสิกรสันกำแพงและเงินโอน QR จริงมีแค่รายการเดินบัญชีรายเดือน (QR ใช้รายงาน K SHOP รายวันแทน); ช่องทางที่มีเงินเข้าแต่ระบบยังไม่รู้ยอดสุทธิที่ควรได้จะขึ้นเป็น "ยังรอเงินเข้า"
- ยังไม่ได้ deploy ในบันทึกนี้ (ดูบันทึกปล่อยด้านบนเมื่อปล่อยแล้ว)

# 15 ธันวาคม 2026 — ปล่อยรอบสองขึ้น Production: ข้อความสรุปแคชเชียร์ยึดยอดรวม (เจ้าของสั่ง "ปล่อยเลย")

- ปล่อย commit `6ea8bb654999d8f2101b2cf20e5106b21cf56fd0` (โค้ดเท่ากับ a4186f8 ที่เทสต์แล้ว ต่างกันแค่ `CHANGELOG.md`) จาก clone สะอาดของ GitHub ด้วย `railway up` ถือกุญแจ `cashflow/production` ตลอด
- ก่อนปล่อย: Production `/health` = 18365fe = `cashflow/production-base`; deployment ล่าสุดของ general-cashflow คือ b9e3d912 (รอบแรกของงานนี้); ส่วนต่างจากฐาน 5 ไฟล์ (โค้ดไฟล์เดียว `server/src/domain/cashierDailySummary.js` + เทสต์ + เอกสาร)
- ตั้ง `CASHFLOW_BUILD_COMMIT` ด้วย `--skip-deploys` ก่อน `railway up` (รอบเดียว)
- ผล: deployment `c9cec6ab-06d8-4bed-bda8-1431d35728ad` SUCCESS; `/health` commit ตรง, `source_sha256` `451404a0c33f8c581a2272d0f6e374db37fd2c95dc7d17852bdaffee5f69f159` / 110 ไฟล์ ตรงกับ clone; log ตอนเริ่ม 0 error; เรียกสรุปแคชเชียร์ไม่มี token/ผิด token ได้ 401
- ข้อความจริงจาก Production (ดูอย่างเดียว ไม่ได้ส่งเข้ากลุ่ม): KK 14 ธ.ค. `รวมเทียบ POS เกิน 20.50` แยกช่องทาง เงินสด เกิน 5.50 / โอน-QR ขาด 8.00 / บัตร ขาด 776.00 / Grab เกิน 799.00 (รวมได้ 20.50 พอดี); SK 14 ธ.ค. `แคชเชียร์ตรง POS ✓` บรรทัดเดียว
- เลื่อน `cashflow/production-base` ไป 6ea8bb6 (fast-forward) และคืนกุญแจแล้ว
- ตัวส่งบน iMac (`cashierSummaryRelay.enabled`) ยังปิดอยู่ ยังไม่ได้ส่งข้อความเข้ากลุ่มไหน

# 15 ธันวาคม 2026 — นำเข้าเงินเข้า SCB วันที่ 11 ธ.ค. ด้วยมือ (แก้ข้อมูล ไม่ได้แก้โค้ด ไม่ได้ deploy)

- เหตุ: ยอดบัตร SCB คันคลอง 10 ธ.ค. 21,773.00 ขึ้นว่าเงินยังไม่เข้า 5 วัน ตรวจแล้วระบบไม่ได้รับไฟล์ SCB Business Anywhere ของเช้า 12 ธ.ค. (รายการเดินบัญชีวันที่ 11 ธ.ค.) ไฟล์ของวันอื่นเข้าครบ ยังไม่รู้ว่าธนาคารไม่ส่งหรือตัวดึงอีเมลพลาด
- เจ้าของดาวน์โหลดรายการเดินบัญชีจาก SCB เอง (1–13 ธ.ค.) พบเงินเข้า 11 ธ.ค. 01:43 จำนวน 21,185.97 จาก CREDIT CARD DIVISION(EDC) และสั่งให้นำเข้าระบบ
- ที่ทำ: ตัดเฉพาะหัวตารางกับบรรทัดวันที่ 11 ธ.ค. (วันอื่นมีในระบบแล้ว ถ้านำเข้าทั้งไฟล์จะเกิดรายการซ้ำรอตรวจ 11 รายการ) ใส่ ZIP แล้วส่งเข้า `POST /api/inbox-imports/scb-business-anywhere` ซึ่งเป็นทางเดียวกับที่อีเมลรายวันใช้ เรียกจากในเครื่อง Production เอง ถือกุญแจ `cashflow/production` ตลอด
  - `message_id` = `manual-owner-20261215-scb-20261211` ชื่อไฟล์ `HISTSTMT_RPT2612151245148400_11DEC_MANUAL.ZIP`
- ลองก่อนทำจริง (สำเนาโค้ด 18365fe = Production): ตัวอ่านไฟล์ของระบบอ่านได้ 1 รายการ 21,185.97; ผลที่คาด `MATCHED_AUTO` หัก 587.03; บน Production (อ่านอย่างเดียว) มีบรรทัดรอจับคู่บรรทัดเดียวและยังไม่มียอดนี้ในระบบ
- ผลจริง: http 201, import id 2685 `AUTO_LINKED` 1/1; บรรทัด 5439 (ใบรับเงิน 329 คันคลอง 10 ธ.ค.) เป็น `BANK_SETTLEMENT` / `MATCHED_AUTO` เงินเข้า 21,185.97 วันที่ 11 ธ.ค. ค่าธรรมเนียม 587.03 (2.696%) มีไฟล์หลักฐานแนบ (attachment 2931); ช่วงนั้นมีรายการเงินเข้าถูกสร้างรายการเดียว ไม่มีรายการอื่นถูกแตะ; ข้อความสรุปแคชเชียร์คันคลองไม่มีรายการค้าง 10 ธ.ค. แล้ว
- หลักฐาน: `/Volumes/ข้อมูล/ทดสอบระบบ/general-cashflow/18365fe-scb-import-20261215/` (`logs/summary.log`)
- ข้อควรรู้: ถ้าอีเมล SCB ของเช้า 12 ธ.ค. โผล่มาทีหลัง ระบบจะรับเป็นรายการ "รอตรวจ" ซ้ำ 1 รายการ (ไม่จับคู่ซ้ำ เพราะยอดรวมจะเกินยอดขาย) ให้ลบหรือข้ามรายการนั้นได้ และยังไม่ได้หาสาเหตุที่อีเมลวันนั้นไม่เข้า

# 15 ธันวาคม 2026 — สรุปขาด/เกินแคชเชียร์: ยอดรวมเป็นตัวตัดสิน และกลุ่ม Grab เทียบยอด POS จริง (ยังไม่ deploy)

- เจ้าของสั่ง: ช่องทางจ่ายเงินใน POS อาจกดผิด หน้าที่เราคือหาว่ายอดรวมจริงเท่ายอดรวม POS ไหม → ยอดรวมเป็นตัวตัดสิน ส่วนต่างรายช่องทางเป็นแค่คำใบ้ (บันทึกหลักนี้ไว้บนสุดของ `AGENTS.md` แล้ว)
- ที่พบบน Production (ข้อความจริงของ 15 ธ.ค. สาขา KK): `รวมเทียบ POS เกิน 20.50` แต่บรรทัดกลุ่ม เงินสด เกิน 5.50 / โอน-QR ขาด 8.00 / บัตร ขาด 776.00 รวมได้ −778.50
  - สาเหตุ: ตอนนำเข้ารายงาน Grab รายวัน ระบบเขียนยอดรายงานทับ `daily_receipt_lines.expected_amount` (ยอด POS) ของช่อง Grab (`grabInboxRoute.js`, `server.js` ตัวดึงรายงาน Grab ใหม่ และปุ่มยืนยันรายงาน Grab) และดึง POS ใหม่ก็ไม่ทับคืนช่อง Grab ที่มีรายงานแล้ว กลุ่ม Grab จึงเทียบกับรายงานแทน POS ("Grab เกิน 799.00" หายไป; POS Grab จริง 11,112 รายงานและแคชเชียร์ 11,911)
- แก้ (`server/src/domain/cashierDailySummary.js` อย่างเดียว ไม่แตะหน้าภาพรวมและไม่แก้ข้อมูลในฐาน):
  1. ยอดรวมต่างไม่ถึง 1 บาท ขึ้นแค่ `• แคชเชียร์ตรง POS ✓` ไม่มีบรรทัดช่องทาง และช่องทางที่ต่างกันเองไม่ทำให้ต้องดูเพิ่ม (จบด้วย "ตรงครบ ✓" ได้ถ้าส่วนอื่นไม่มีปัญหา) เดิมเช่น SK 13 ธ.ค. ขึ้น "รวมเทียบ POS ตรง" พร้อมเงินสดเกิน 1,440.50 / QR ขาด 1,440.00
  2. ยอดรวมต่างตั้งแต่ 1 บาท ขึ้นบรรทัดกลุ่มเหมือนเดิมใต้หัว `แยกตามช่องทางใน POS (อาจกดช่องทางผิด)` (รวมบรรทัดมัดจำโต๊ะ) ถ้าไม่มีบรรทัดให้แสดงก็ไม่ขึ้นหัว
  3. ช่อง Grab ที่ถูกรายงานเขียนทับ (`settlement_source = 'GRAB_REPORT'`) ใช้ยอด POS = `gross_sales_expected` − ยอด POS ของช่องทางอื่นที่สาขารองรับ (ไม่นับจ่ายหน้าร้าน); ยังไม่มีรายงานใช้ยอดเดิม
  - ส่วนเงินเข้าธนาคาร/ต่างจากรายงาน เมื่อวานซืน และเงินค้างเกิน 3 วัน ไม่เปลี่ยน
- ผลกับวันจริง (บรรทัดกลุ่มรวมเท่ายอดรวมแล้ว): KK 14 ธ.ค. เกิน 20.50 = เงินสด +5.50, QR −8.00, บัตร −776.00, Grab +799.00; KK 13 ธ.ค. เกิน 129.80 = เงินสด −59.25, บัตร +50.00, Grab +139.05; SK 11 ธ.ค. ขาด 23.50 = เงินสด +76.50, Grab −100.00; SK 14 ธ.ค., KK 7 ธ.ค., SK 13 ธ.ค. → `แคชเชียร์ตรง POS ✓`
- เทสต์ใหม่/แก้ใน `server/test/cashierDailySummary.test.js` ด้วยตัวเลขจริงข้างบน ผ่าน overview builder + route และเทสต์ว่าช่อง Grab ที่ยังไม่มีรายงานใช้ยอดเดิม
- เขียนโดย Opus ตรวจโดย Fable: เทียบยอด POS ช่อง Grab ที่คำนวณกลับกับไฟล์ยอดขาย POS รายวันของ iMac (KK 11/13/14 ธ.ค. และ SK 11 ธ.ค. ตรง; KK 12 ธ.ค. ต่าง 0.70 จากเศษสตางค์ของ POS) และรันยอดจริง 16 วัน-สาขา 7–14 ธ.ค. ยอดรวมตรงหน้าใบส่งเงินครบ บรรทัดช่องทางรวมเท่ายอดรวม (ต่างได้ไม่เกินบรรทัดที่ไม่ถึง 1 บาทซึ่งไม่แสดง)
- เทสต์ commit `a4186f8` (iMac, 15 ธ.ค. 2026): สำเนาจาก `git archive` เทสต์ในเครื่อง เก็บผลที่ `/Volumes/ข้อมูล/ทดสอบระบบ/general-cashflow/a4186f8/` (`logs/`) ลบสำเนาในเครื่องแล้ว
  - server 483 ข้อ ผ่าน 474 / ไม่ผ่าน 0 / ข้าม 9 (ต้องใช้ MySQL จริงหรือไฟล์ตัวอย่างที่มีเฉพาะ MacBook), Apps Script 17/17, client 63/63, client build ผ่าน
  - `summary.log` มี `verify16 rc=1` รอบแรก: ตัวตรวจของผู้ตรวจตั้งเกณฑ์ผิด (ไม่ยอมให้ต่างจากบรรทัดไม่ถึง 1 บาทที่ไม่แสดง) แก้เกณฑ์แล้วรอบสองผ่าน โค้ดไม่ได้แก้
- ไม่มี schema/env change

# 15 ธันวาคม 2026 — ปล่อยสรุปขาด/เกินแคชเชียร์ขึ้น Production (เจ้าของสั่ง "ปล่อยเลย")

- ก่อนปล่อย: Production = deployment `7a9b54c0` commit 9359c0f ตรงกับ `cashflow/production-base`; งานนี้ต่างจากฐาน 11 ไฟล์ (เพิ่มอย่างเดียว) ถือกุญแจ `cashflow/production`
- ตั้งตัวแปรด้วย `--skip-deploys`: `CASHFLOW_CASHIER_SUMMARY_TOKEN` (ใหม่ ค่าเก็บที่ iMac `~/.config/cashier-line-sender/token`) และ `CASHFLOW_BUILD_COMMIT`
- `railway up` จาก clone สะอาดของ `18365fecc3aca7fde65de452e5cffd7522f0e1c5` (iMac `~/market-order-releases/18365fe-cashflow`, log `18365fe-cashflow-deploy.log`)
- Deployment `b9e3d912-c779-4d86-a7b3-f5218ceba2d7` SUCCESS; `/health` commit 18365fe, source SHA-256 `910160a4fbd4999aa8b855084e12eb800588dcfcc981eca9cee25f5aef56cfe3` / 110 ไฟล์ ตรงกับ commit; log ตอนเริ่มไม่มี error
- `/api/reports/cashier-daily-summary` ไม่มี token หรือ token ผิด = 401; ใช้ token จริงอ่านข้อความของ 15 ธ.ค. ได้ (คำสั่งอ่านมัดจำโต๊ะทำงานบนฐานจริง) ยอดรวม KK 14 ธ.ค. เกิน 20.50 และ SK ตรง ตรงกับหน้าใบส่งเงิน; เงินค้างขึ้นเฉพาะ SCB KK 10 ธ.ค. 21,773.00
- เลื่อน `cashflow/production-base` เป็น 18365fe แล้ว คืนกุญแจแล้ว; ตัวส่งบน iMac (`cashierSummaryRelay`) ยังปิด ยังไม่มีข้อความเข้ากลุ่ม
- พบสาเหตุที่บรรทัดกลุ่มรวมไม่เท่ายอดรวม: ตอนนำเข้ารายงาน Grab รายวัน ระบบเขียนยอดรายงานทับ `expected_amount` (ยอด POS) ของช่อง Grab (`grabInboxRoute.js`, `server.js`) หลังนั้นกลุ่ม Grab จึงเทียบกับรายงาน ไม่ใช่ POS เช่น KK 14 ธ.ค. POS Grab 11,112 รายงานและแคชเชียร์ 11,911 บรรทัด "Grab เกิน 799.00" หายไป ยังไม่แก้ รอเจ้าของตัดสินใจ

# 15 ธันวาคม 2026 — สรุปขาด/เกินแคชเชียร์: แก้ตัวเลขให้ตรงหน้าใบส่งเงิน (ยังไม่ deploy)

- เจ้าของอนุมัติแก้ 5 ข้อ (ตัวเลขในข้อความไม่ตรงกับที่พนักงานเห็นในหน้าใบส่งเงิน):
  1. ยอดรวมเทียบ POS นับช่อง "จ่ายหน้าร้าน" (OTHER_UNKNOWN) แล้ว = cashier_variance_latest + จ่ายหน้าร้าน (เดิมขาดเท่ายอดจ่ายหน้าร้าน เช่น KK 13 ธ.ค. เดิม "ขาด 436.20" ที่ถูกคือ "เกิน 129.80")
  2. กลุ่มเงินสดรวมจ่ายหน้าร้านและรายการอื่นๆ ป้ายบอกว่านับแล้ว เช่น `เงินสด (นับจ่ายหน้าร้าน 293.00 และรายการอื่นๆ 7,361.50 แล้ว) เกิน 76.50`; ตัดบรรทัด "อื่นๆ (ไม่ระบุช่องทาง)"
  3. มัดจำโต๊ะ: ระบบเก็บช่องทางที่รับมัดจำไว้ (`reservation_deposits.payment_channel_id`) จึงหักออกจากกลุ่มนั้น (KK 11 ธ.ค. QR ไม่ขึ้น "เกิน 8,405.00" แล้ว). มัดจำที่ใช้วันนี้ไม่มีช่องทาง ขึ้น `บวกมัดจำโต๊ะที่ใช้วันนี้ X` แยก; ถ้าหาช่องทางไม่ได้ขึ้น `หักมัดจำโต๊ะที่รับวันนี้ X`. VOID ไม่นับ. route อ่านมัดจำเพิ่มเอง (`loadReceiptDeposits`) ไม่แตะ loader ของหน้าภาพรวม
  4. เมื่อวานซืนที่ยัง "ยังไม่มีหลักฐาน" ไม่ขึ้น "ตรงครบ ✓" แล้ว; เพิ่มส่วน `⏳ เงินที่ยังไม่เข้าเกิน 3 วัน` (บัตร SCB/KTC และรายงาน Grab รายวัน ย้อนหลัง 14 วัน ไม่รวม QR/เงินสด/KBank) route จึงโหลดช่วง วันนี้−14 ถึง เมื่อวาน
  5. KTC โอนสองก้อน: วันขายที่เงินเข้าขาดเขียน `เงินเข้าแล้วบางส่วน ยังขาด X (รอดูอีกก้อน)`; เมื่อวานซืนขึ้น KTC เฉพาะเมื่อยังขาด/เกิน
- ไม่แก้: POS แยกช่องทางรวมไม่เท่ายอดขายรวม POS บางวัน (KK 13 ธ.ค. 139.05) บรรทัดกลุ่มจึงอาจรวมไม่เท่ายอดรวม
- เทสต์ใหม่ใช้ตัวเลขจริง KK 9/11/13 ธ.ค., SK 9/11/13 ธ.ค. และ SCB KK 10 ธ.ค. ที่ยังไม่เข้า ผ่าน overview builder + route
- เขียนโดย Opus ตรวจโดย Fable: อ่านโค้ดทั้งหมด และรันยอดจริง 16 วัน-สาขา (KK/SK 7–14 ธ.ค. อ่านจาก Business MCP แบบอ่านอย่างเดียว) ผ่าน overview builder + ข้อความใหม่ ยอดรวมตรงกับขาด/เกินหน้าใบส่งเงินครบ 16 วัน (`review/verify16.mjs`, `logs/review-verify16.log`)
- เทสต์ commit `f883004` (iMac, 15 ธ.ค. 2026): ทำสำเนาจาก commit ด้วย `git archive` เทสต์ในเครื่องแล้วเก็บผลที่ `/Volumes/ข้อมูล/ทดสอบระบบ/general-cashflow/f883004/` (log อยู่ใน `logs/`) ลบสำเนาในเครื่องแล้ว
  - server 480 ข้อ ผ่าน 471 / ไม่ผ่าน 0 / ข้าม 9 (ข้ามเพราะต้องใช้ MySQL จริงหรือไฟล์ตัวอย่างที่มีเฉพาะ MacBook; เดิม 470/461/0/9 เพิ่มใหม่ 10 ข้อ)
  - Apps Script 17/17, client 63/63, client build ผ่าน
- ยังไม่ได้ลองกับฐานข้อมูลจริง (คำสั่งอ่านมัดจำโต๊ะเทสต์ด้วยตัวจำลอง) ต้องดูข้อความจริงด้วย `booking-watch cashier-summary` หลัง deploy ก่อนเปิดส่ง
- ไม่มี schema/env change

# 15 ธันวาคม 2026 — สรุปขาด/เกินแคชเชียร์: เปลี่ยนวิธีส่งเป็น iMac พิมพ์ผ่านหน้าแชทในนาม OA การบัญชี (ยังไม่ deploy)

- เจ้าของสั่ง 15 ธ.ค.: "ทำระบบแจ้งเตือนเงินขาดเกิน ผ่านไลน์แบบพิมพ์เอาเพื่อไม่โดนตัดโควต้า" และ "ใช้ไลน์ของการบัญชีในการส่งแจ้งไปที่กลุ่ม" → ไม่ใช้แอป LINE/osascript ของแผน 14 ธ.ค.
- ฝั่ง server ไม่เปลี่ยนโค้ด (ยังเป็น `GET /api/reports/cashier-daily-summary` ของ a959001) แก้เฉพาะเอกสาร: `AGENTS.md`, `docs/cashier-line-imac.md`
- ตัวส่งย้ายไปเป็นขั้น `cashierSummaryRelay` ของ `~/line-booking-watch` บน iMac (นอก repo): กลุ่ม "แคชเชียรโซลาวคันคลอง" = KK, "แคชเชียร์ บ้านเจ๊" = SK (เจ้าของยืนยัน 15 ธ.ค.)
- `scripts/cashier-line-sender.mjs` ไม่ได้ติดตั้งและไม่ใช้ เก็บไว้อ้างอิง
- เทสต์บน iMac 15 ธ.ค. บนสำเนาในไดรฟ์ข้อมูล `/Volumes/ข้อมูล/ทดสอบระบบ/general-cashflow/4f09eb1/` (commit 4f09eb1 = a959001 + เอกสาร): server 470 ข้อ ผ่าน 461 / ไม่ผ่าน 0 / ข้าม 9 (ต้องใช้ MySQL จริงหรือไฟล์ PDF ตัวอย่างที่มีเฉพาะบน MacBook), Apps Script 17/17, client 63/63 + build ผ่าน
  - รอบแรก server ไม่ผ่าน 2 ไฟล์ (`accountingExportReceivables.contract/phase4`) เพราะไดรฟ์ exFAT สร้างไฟล์ `._*.json` ในโฟลเดอร์ fixtures แล้วเทสต์อ่านเป็น JSON ลบไฟล์ `._*` ในสำเนาแล้วรันใหม่ผ่าน (log รอบแรกเก็บไว้ที่ `server-test-run1-appledouble.log`) ไม่เกี่ยวกับโค้ด
- Production ก่อนปล่อย: deployment `7a9b54c0` commit 9359c0f (`/health`) ตรงกับ `cashflow/production-base`; งานนี้ต่างจากฐานแค่ a959001 + เอกสาร
- ตัวเฝ้า iMac: `~/line-booking-watch` เทสต์ 38/38 บน `/Volumes/ข้อมูล/ทดสอบระบบ/line-booking-watch/cashier-summary-20261215/`

# 14 ธันวาคม 2026 — สรุปขาด/เกินให้แคชเชียร์ทุกวัน 10:30 ผ่าน LINE ของ iMac (ยังไม่ deploy)

- เจ้าของสั่ง: ส่งทุกวันเข้ากลุ่ม LINE แคชเชียร์ของแต่ละสาขา (กลุ่มใหม่) โดยให้ iMac พิมพ์ส่งด้วยแอป LINE ไม่ใช้บอท LINE OA (โควตาฟรี 300 ข้อความ/เดือนนับตามจำนวนคนในกลุ่ม)
- ใหม่ `GET /api/reports/cashier-daily-summary` (Bearer `CASHFLOW_CASHIER_SUMMARY_TOKEN`, อ่านอย่างเดียว) ใช้ข้อมูลชุดเดียวกับหน้าภาพรวม: เมื่อวาน = แคชเชียร์เทียบ POS รวม + แยกกลุ่ม (เงินสดรวมเงินทอน/โอน-QR/บัตร/Grab/อื่นๆ ≥ 1 บาท) + เงินเข้าที่ไม่ตรงยอดที่ควรได้/ต่างจากรายงาน; เมื่อวานซืน = บัตร SCB และ Grab (หลักฐานมาช้า). บัตร KBank สันกำแพงมีแต่รายเดือนจึงไม่รวม
- ตัวส่ง `scripts/cashier-line-sender.mjs` สำหรับ iMac: ค่าเริ่มต้นแค่พิมพ์ดู, ส่งจริงด้วย `--send`, วันละครั้งต่อสาขา (state.json), ช่วง 10:30–18:00, วางชื่อกลุ่ม/ข้อความผ่านคลิปบอร์ด (ไม่พิมพ์ตัวไทยผ่านคีย์บอร์ด) แล้วคืนคลิปบอร์ดเดิม. วิธีติดตั้ง `docs/cashier-line-imac.md`
- ลองสร้างข้อความจากข้อมูลจริงวันที่ 14 ธ.ค. (อ่านอย่างเดียว ไม่ส่ง): คันคลองเงินสดขาด 625.25 บัตรเกิน 50.00 อื่นๆ 566 และ KTC เข้าขาด 3,959.47; สันกำแพง QR ขาด 1,440 เงินสดเกิน 1,105.50 — `cashflow/reports/cashier-line-summary-20261214/` บน SSD
- เทสต์บนสำเนา SSD: server 465 pass/0 fail/5 skip (ใหม่ 10 ข้อ), Apps Script 17/17, client 63/63 + build
- env ใหม่ `CASHFLOW_CASHIER_SUMMARY_TOKEN` (ไม่ตั้ง = 503); ไม่มี schema change

# 14 ธันวาคม 2026 — จับคู่เงิน KTC ของบิลที่รูดหลังเครื่องตัดยอดเอง (ยังไม่ deploy)

- ที่มา: บิล KK 1,080 รูด 21:01 วันที่ 1 พ.ย. 69 KTC นับเป็นวันที่ 2 → วันที่ 1 ขาด 1,295.86 วันที่ 2 เกิน 1,052.27 ค่าธรรมเนียมเป็น 0. ตัวรวมเดิม `repairGroupedKrungthaiKtcSettlements` ข้ามเพราะวันที่ 2 ไม่มียอดแคชเชียร์ KTC และรันเฉพาะตอนเปิดเครื่อง
- ย้ายตรรกะไป `server/src/ktcSettlementGroups.js`: `findKtcSettlementGroups` (pure) + `groupKrungthaiKtcSettlements`. เพิ่มกรณี LATE_SWIPE: วัน D มียอดแต่เงินขาด, D+1 แคชเชียร์ KTC = 0 แต่มีเงินเข้า, รวมแล้ว fee 1.5–4% → รอบรวมเดียว fee ทั้งหมดอยู่ D. กรณีเดิม COMBINED_PAYMENT ผลเหมือนเดิม. ไม่ย้ายเงินย้อนวัน/ข้ามช่อง, ไม่แตะบรรทัดที่อยู่รอบรวมอื่น (รวมรอบที่แก้มือ), ไม่เขียนซ้ำเมื่อค่าเดิมตรงแล้ว (เดิมเขียน+audit ทุกครั้งที่เปิดเครื่อง)
- รันหลังนำเข้าสเตทเม้นกรุงไทยทุกครั้ง (หลัง commit; ล้มเหลวแค่ log ไม่ทำให้การนำเข้าล้ม) และยังรันตอนเปิดเครื่องเหมือนเดิม. ถ้ามีใบกำกับภาษี KTC (MDR) ของสองวันรวมเท่าค่าธรรมเนียม หมายเหตุจะระบุว่ายืนยันด้วยใบกำกับภาษี
- หน้าตรวจยอด: บรรทัดในรอบรวมเทียบใบกำกับภาษีทุกใบของรอบกับค่าธรรมเนียมรอบ ("ใบกำกับภาษีรอบรวม … ตรง/ต่าง") ผ่าน `client/src/ktcEtaxInvoice.js`
- เทสต์บนสำเนา SSD: server 455 pass/0 fail/5 skip (ใหม่ 9 ข้อ `test/ktcSettlementGroups.test.js`), Apps Script 17/17, client 63/63 + build
- ลองกับข้อมูล Production แบบอ่านอย่างเดียว (17 วันที่ยังไม่ปิด): พบเฉพาะ 1–2 พ.ย. ซึ่งตรงกับที่แก้มือไว้แล้ว → ปล่อยแล้วไม่มีการเขียนข้อมูลเพิ่ม; รอบ 27–28 พ.ย. เดิมไม่ถูกแตะ. ผล `cashflow/reports/ktc-late-swipe-20261214/dry-run-groups.json`
- ไม่มี schema/env change

# 14 ธันวาคม 2026 — นำเข้าใบกำกับภาษี KTC (ค่าธรรมเนียม MDR/เครื่อง EDC) จาก Gmail

- ที่มา: KTC ส่ง e-Tax Invoice ทุกวันที่มียอดรูด KTC (ค่า MDR) และเดือนละใบ (ค่าเช่าเครื่อง EDC 300+21) เป็น PDF/A-3 ล็อกด้วยเลขผู้เสียภาษีบริษัท มี XML ETDA ฝังอยู่. เจ้าของสั่งให้ต่อเข้า Cashflow อัตโนมัติ
- ใหม่ `POST /api/inbox-imports/ktc-etax` (Gmail token): ปลดรหัสด้วย `CASHFLOW_KTC_ETAX_PASSWORD` (qpdf เดิม) อ่านยอดจาก XML เท่านั้น; ปฏิเสธเมื่อผู้ออกไม่ใช่ KTC, ไม่ได้ออกให้บริษัท, ไม่ใช่ T02–T04 หรือฐาน+VAT ไม่เท่ายอดรวม. provider `KTC_ETAX` หนึ่งแถวต่อเลขที่ใบ
- ใบ MDR ผูกตามวันที่ใบกับบรรทัด `CREDIT_CARD_KTC` ของสาขาที่บัญชีรับ KTC ลงท้าย `x####` ในชื่อไฟล์ แนบ PDF ที่เปิดได้เข้าใบรับเงินวันนั้น หน้าตรวจยอดแสดง "ใบกำกับภาษี … ตรง/ต่าง" ข้างค่าธรรมเนียม. ไม่แก้ยอดแคชเชียร์/เงินเข้า/fee/net. ใบที่มาก่อนใบรับเงินรอ PENDING แล้วผูกตอนนำเข้าใบถัดไป (ย้อน 120 วัน). ใบ EDC บันทึกเป็น PROCESSED ไม่ผูกวันขาย
- Apps Script: แหล่ง `ktc` ใน `CashflowMailRuntime.gs` + `KtcEtaxGmailImport.gs` (ทริกเกอร์รายชั่วโมง ตั้งเองเท่านั้น). อีเมลเข้า Gmail ส่วนตัวของเจ้าของ ต้องมี filter ส่งต่อไป solao.acc ก่อน
- ตรวจกับใบจริง 32 ฉบับ (1 ต.ค.–12 ธ.ค. 69) ด้วยโค้ด parser ชุดเดียวกัน: อ่านได้ครบและ buyer ตรงบริษัท; 12 ธ.ค. 31.22 เท่ากับ fee ที่ระบบคิดจากเงินเข้ากรุงไทย. ยังไม่ได้ทดสอบ qpdf จริงกับไฟล์ KTC บนเครื่อง (ไม่มี qpdf/Docker ปิด) — ไฟล์แรกบน Production คือการทดสอบนั้น
- เทสต์บนสำเนา SSD: server 446 pass/0 fail/5 skip (ใหม่ 14 ข้อ `test/ktcEtax.test.js`), Apps Script 17/17, client 60/60 + build
- ไม่มี schema change; env ใหม่ `CASHFLOW_KTC_ETAX_PASSWORD` (ไม่ตั้ง = endpoint ตอบ 503)
- พบระหว่างงาน: KTC ตัดยอดราว 21:00 บิลที่รูดหลังจากนั้นถูกนับเป็นวันถัดไป. 1–2 พ.ย. 69 (บิล HL12611010143 1,080) แก้ข้อมูลเป็น settlement batch `KTC-KK-2026-11-01-2026-11-02` ตามที่เจ้าของสั่ง สคริปต์/ก่อน-หลังอยู่ SSD `cashflow/reports/ktc-split-20261101/`

# 8 ธันวาคม 2026 — แก้ตัวอ่านรายงาน Grab ที่เขียนยอดลบแบบมีช่องว่าง

- ที่มา: ตรวจเดือน พ.ย. 69 พบว่า Grab ของ KK วันที่ 15 และ 20 ไม่มีรายงานในระบบ ทั้งที่อีเมลใน solao.acc มีไฟล์ครบ. `/api/inbox-imports/grab` ตอบ 422 "จำนวนคอลัมน์และยอดเงินไม่ตรงกัน" เพราะ PDF เขียนโปรโมชันร้านเป็น `- 1,100.00` (มีช่องว่างหลังเครื่องหมายลบ) ตัวอ่านจึงนับเป็น 2 ค่า
- แก้ `grabSummaryFromText`: ต่อเครื่องหมายลบที่ยืนเดี่ยวเข้ากับตัวเลขที่ตามมาทันทีเท่านั้น. เครื่องหมายลบที่ไม่มีตัวเลขตามยังถูกปฏิเสธ 422 เหมือนเดิม
- เทสต์ใหม่ 2 ข้อใน `test/grab.test.js`. รันบนสำเนา SSD (Node 23.11): server 432 pass/0 fail/5 skip, client 60/60, vite build ผ่าน. ไฟล์จริงทั้ง 2 วันอ่านได้: 15 พ.ย. ยอด 13,967 สุทธิ 10,389.13; 20 พ.ย. ยอด 12,886 สุทธิ 9,525.42 (ตรงยอดแคชเชียร์และเงินเข้ากสิกร). หลักฐาน `/Volumes/SSD Files/SOLAO/cashflow/reports/grab-reimport-20261208/`
- ไม่มี schema/env/route change

# 9 พฤศจิกายน 2026 — Local: แก้ตัวเลขเงินจากหลักฐานธนาคาร (ยังไม่ deploy)

- ที่มา: ตรวจโค้ด Production 1b7e087e แบบละเอียด รายงาน `/Volumes/SSD Files/SOLAO/cashflow/reports/bugcheck-20261109.md`. เจ้าของสั่ง "แก้ตัวเลขเงินก่อน" และเตือนว่าบางวันเงินเข้าสองยอด/เข้าช้า
- บัตร: เดิมนับยอดที่ขาดทั้งหมดเป็นค่าธรรมเนียมแล้วตั้ง MATCHED_AUTO (รูด 10,000 เข้า 2,000 = fee 8,000). ตอนนี้ใช้ `evaluateCardSettlement` กลาง: รวมทุกยอดที่ผูกกับวันขาย (โอนแยก), ส่วนขาดไม่เกินเพดาน (กสิกร 3.5% เท่ากฎ overview, SCB 4% เท่ากฎจับคู่ KTC) จึงเป็นค่าธรรมเนียม. เกินเพดาน = EXCEPTION "ยอดเข้ายังไม่ครบ" fee 0. ไม่มีเงินเข้า = READY_FOR_STATEMENT ไม่ใช่ fee เต็มยอด. ใช้กับบัตรกสิกรรายเดือน, SCB รายวัน (auto-link), SCB รายเดือน และ SCB ใน statement-confirm (เลือกได้หลายแถวสำหรับยอดแยก)
- บัตรกสิกรรายเดือน: เลิกถือว่าวันเงินเข้า = วันขาย; ใช้ `matchDepositsToSales` แบบเดียวกับ overview (รวมยอดวันเดียวกัน, เงินเข้าช้าย้อน 4 วัน, ยอดวันเดียวกันที่ไม่ลงตัวยังอยู่วันนั้นให้เห็นส่วนต่าง). ยอดที่ไม่เข้ากับวันขายใด = bank_inbox PENDING และ import เป็น PENDING_REVIEW. แถว CLOSED_ZERO ใส่เฉพาะวันที่ไม่มียอดรูด
- statement-confirm ช่องทางตรง (QR/พร้อมเพย์): ผูกเฉพาะแถววันขายตามที่ preview แสดง (`directChannelConfirmHashes`) แทนทุกวันในไฟล์. ใช้ key ที่ตัดเหลือ 64 ตัวเหมือนที่ MySQL เก็บจริง (`statementTransactionHash`) ให้ยืนยันซ้ำหาแถวเดิมเจอ และ `repeatStatementRowAction` ห้ามย้ายเงินที่ผูกกับบรรทัดอื่น (ช่องทางตรงข้ามแถวนั้น, เลือกเองได้ 409)
- QR กสิกรรายเดือน: เช็คซ้ำไม่นับแถวอีเมล K SHOP (merchant_id+body) ซึ่งไม่ใช่หลักฐานธนาคาร. งาน startup `repairKasikornMonthlyQrComparisons` ไม่แตะใบ CLOSED และไม่ล้าง manual check เมื่อผลเทียบไม่เปลี่ยน
- hash แถว statement ที่ไม่มีเลขอ้างอิงรายการ (เช่น โอน 500 สองครั้งวันเดียว) แยกด้วยลำดับซ้ำ; แถวแรกคง hash เดิมเพื่อเข้ากับข้อมูลเก่า, เลขอ้างอิงเดียวกันยังถือเป็นรายการเดียว
- ปุ่มตรวจ: KTC ที่โอนรวมหลายวันใช้ `calculateStoredLineEvidence` เหมือนหน้ารายละเอียด. Startup: backfill คอลัมน์ส่วนต่างใน db.js ไม่แตะใบ CLOSED/บรรทัด batch; KTC auto-link replay ที่ไม่มีแถวใหม่ไม่รีเซ็ตบรรทัด (หมายเหตุผู้ตรวจ/batch คงอยู่)
- ทดสอบ Node20.20.2 บนสำเนา SSD: server 430 pass/0 fail (skip native gates เดิม 4 + gate ใหม่ 1). เทสต์ใหม่ 12 ข้อใน `moneyFixes20261109.test.js`. Native MySQL 9.5 NEW disposable บน SSD (`money-gate-cd7c0c1e`, ปิดแล้ว) 5/5 รวม boot server เต็มระบบ; red proof กับ server.js/db.js ของ 1b7e087e ล้มด้วยอาการจริง (ใบปิดถูกเขียน 123.45→-5000, manual check 1→0). Logs `/Volumes/SSD Files/SOLAO/cashflow/runs/money-fixes-20261109/`
- ไม่ได้: ทดสอบ route นำเข้าทั้งเส้นด้วยไฟล์ธนาคารจริง, แก้ข้อมูล Production ที่ผิดไปแล้ว (บรรทัด fee พอง/ผูกข้ามวัน/QR ที่ถูกข้าม ต้องตรวจและแก้แยกพร้อมอนุมัติ), SCB รายเดือนวันสุดท้ายของเดือน, statement ส่งซ้ำนับสองเท่า. ไม่มี schema/env/permission change. ไม่ deploy

## 2026-11-04 — Production: audit safeguards, ลดงานซ้ำ และคืนตัวกรองวันที่ KTC

- เจ้าของอนุมัติ deployพร้อมปิด CASHFLOW_SEED_DEMO_USERS=false; ไม่หมุนCashflowJWT/รหัสพนักงาน ไม่ลบหรือปิดบัญชีเดิม. ติดตามค่า demo=falseจากruntimeจริงแล้ว
- Final sourcecommit `1b7e087e8809d349167f75cd2be86387186931c3`, deployment `3e370775-305c-481b-a14f-ec007d01a754` SUCCESS; health/buildcommitตรง, sourceSHA256 `7efc2dcd48ac0f10319a8b9e15a1f62543c647424f89b1b13d034080ffaa3b7f` ครบ104ไฟล์
- อัปครั้งแรก06e40fe3หยุดก่อนruntimeเพราะuploadrootไม่มีgeneral-cashflowตามserviceconfig; จัดwrapperจากcanonicalexportและตรวจchecksumซ้ำโดยไม่เปลี่ยนrootDirectory
- รุ่น899a/deployment8bbf9eefขึ้นได้แต่logพบDATE_PATTERN undefinedในattachKrungthaiKtcEvidence. Narrowfixคืนregexเดิม3บรรทัด ไม่มีrepair/replayใหม่; actualhelperregression2กรณีแสดงredก่อนแก้และผ่านหลังแก้. Runtimeล่าสุดไม่มีDATE_PATTERNerrorในstartup log
- ก่อนปล่อยfinal Node20/nativeMySQL9.5 fixtureใหม่บนSSD436/436ไม่มีskip/failและปิดfixtureแล้ว. Sourceparity185ไฟล์+4package/locksตรง snapshot; clientไม่เปลี่ยนจาก60/60/buildและbrowserก่อนหน้า. CloudDockerNode20/Alpine/qpdfbuildผ่าน
- Live read-only smoke: existingactiveadmin_dotตรวจด้วยSELECTก่อนloginผ่านเส้นทางเดิม; auth/me200 และหน้าinboxโหลดAPI200จนเสร็จแล้ว. Browserไม่มีpageerror. ไม่สร้างบัญชีหรือธุรกรรมทดสอบ ไม่ปิดรอบหรือแก้เงินจริง. Startuprepairเดิมยังทำงานตามระบบ ไม่อ้างว่าDBทั้งก้อนไม่เปลี่ยน
- หลังruntimeidentityตรงจึงpushownbranchและcashflow/production-baseตามกติกา. เอกสารproductionติดตามเป็นcommitแยกจากdeployedsource
- หลักฐาน `/Volumes/SSD Files/SOLAO/market-order-system/reports/simplification-fixes-20261104/` และ production-20261104-160959. ข้อจำกัดAndroid/actualencryptedZIP/nativecrossdevice/liveexternalflowsยังตามขอบเขตauditเดิม

# 4 พฤศจิกายน 2026 — Local hotfix: คืน DATE_PATTERN สำหรับหลักฐาน Krungthai KTC

- แก้ regression จากการย้าย validateDate แล้วลบ constant ที่ helper เก่ายังอ้างถึง. DATE_PATTERN is not defined เกิดเมื่อประมวลผลวันที่ใน Krungthai KTC report; startup repair rollback เฉพาะ import ที่ error แล้วทำงานต่อได้ จึงไม่ใช้ health success เป็นหลักฐานว่า evidence flow ผ่าน.
- คืน regex เดิม 1 constant (ไม่เปลี่ยน helper body/financial semantics) และเพิ่ม actual-function VM regressions สำหรับ valid dates/dedup/fallback/no-date. ไม่ inject constant ทดแทนใน test; version899a60a6 พิสูจน์ error ก่อนแก้ได้จริงบนชุดทดสอบที่ไม่ติดต่อDB.
- Full Node20.20.2/nativeMySQL9.5 NEW fixture บนSSD:436pass/0skip/0fail; fixtureปิดเรียบร้อย. Log `/Volumes/SSD Files/SOLAO/cashflow/runs/2026-11-04T09-18-26-462Z-6eaaa5d7/reports/node20-native-full.log`, red proof `/Volumes/SSD Files/SOLAO/cashflow/reports/date-pattern-hotfix-20261104/before-proof.json`. Syntax/diff checksผ่าน. ไม่มีclient change จึงไม่รันclientซ้ำ; ไม่มีmanual replay/BusinessDB/config/Production mutation หรือdeployจากงานแก้แพตช์นี้.

# 4 พฤศจิกายน 2026 — Local: ลดงานซ้ำ/แยกโหลดหน้าและทำฐานรายงานให้ชัด

- S13/S18 complete: แยก lazy entry/demo/P&L/Overview/mobilecalendar/mobilecashreview; มีloading/error/reloadfallback คงSWและcalendar stateเมื่อกลับ. ถอดเมนูMoreมือถือที่ไม่มีทางเข้าปัจจุบันโดยไม่ขยายphonescope. Buildแยก initialentry195.88kB+App246.52kB จากentryเดิม609.29kB; รายงาน/demo/mobilechunksโหลดเมื่อใช้. เป็นขนาดไฟล์ ไม่ใช่ตัวเลขproductionlatency.
- S14 complete: metadatacacheเฉพาะกฎ/ซัพเครดิต5นาที ไม่ cacheยอด, refreshหลังmetadatachanges, abortfetchเก่า, metadataerrorไม่ทำรายงานหาย. ดึงเดือนก่อนเฉพาะcomparison. Browserยืนยันเปลี่ยนเดือนในโหมดแยกสาขา=1reportrequest/0metadatarequests และunopenedviewchunksไม่ถูกโหลด; บังคับmetadata503แล้วยังแสดงรายงานพร้อมwarning.
- S15 complete: รายงานยอดบันทึกเดิมระบุฐานทุกสถานะ/ไม่ใช่confirmedclose/postclose และลิงก์ไปOverview. สูตร/endpoint/permissionsไม่เปลี่ยน. S16 complete: opt-inpaginationพร้อมจำนวนจริงตามprovider/source-datefilters, pageboundedและSQLbound; nativelegacyarrayยัง100ล่าสุด. UIระบุยอดเฉพาะหน้า/ไม่ใช่เงินจริง; detailfetchabortป้องกันไฟล์เก่าทับไฟล์ที่เลือกใหม่. Browserfixture125ไฟล์เปิดครบ3หน้า50/50/25 และfilter62ไฟล์ได้50/12.
- S17 partial by design: เฉพาะ3preflightsที่ใช้identity/status/date/branchลดจากfullhydrate11SQL+helperreadsเหลือ1SELECT (connectionspyยืนยัน1query). ยังไม่optimizeส่วนmutation/serializerอื่นหรือเปลี่ยนlocking; ต้องมีprofiling/fixturesเฉพาะก่อนขยาย.
- Node20.20.2/nativeMySQL9.5 guardedNEWfixture: server434pass/0skip/0fail. Log `/Volumes/SSD Files/SOLAO/cashflow/runs/2026-11-04T08-27-49-590Z-f6f99f9a/reports/node20-native-full.log`. ClientNode20:60/60+build, log `/Volumes/SSD Files/SOLAO/cashflow/runs/2026-11-04T08-37-12-074Z-7d54ab55/reports/final-client-node20.log`. source-test-parity.jsonในrunclientเทียบ203source/test/packagefilesกับsnapshotที่ทดสอบตรงทั้งหมด และbrowserใช้สำเนาbuild31filesที่hashตรง.
- Final browser smoke ผ่าน entry loading/Admin dot, cashier branch login, mobile cash review/กลับวันเดิม/no overflow, inbox pagination, metadata503ยังคงรายงาน และ failed lazy chunk มี reload recovery. ภาพ `mobile-calendar.png`, `mobile-cash-review.png`, `inbox-page3.png` และ `browser-proof.json` อยู่ใน browser reports; console503 เป็นการจำลองที่ตั้งใจ.
- BrowserCLI/harness/ภาพทั้งหมดอยู่ `/Volumes/SSD Files/SOLAO/cashflow/runs/2026-11-04T08-25-50-688Z-1498fccf/reports/`; ใช้synthetic API/บัญชี/จำนวนเงินเท่านั้น ไม่อ่านProduction. ไม่มีproduction/config/datachange/push/deploy. Dockerimageไม่ได้buildเพราะDockerstorageอยู่นอกSSD; ยังต้องตรวจcloudimage/health/runtimeidentity/Productionread-onlyacceptanceตามreleasegateเดิม.

# 4 พฤศจิกายน 2026 — Local: ปิด dependency audit และล็อกการติดตั้งสำหรับ candidate

- Auditก่อนแก้ server9 (critical1/high5/moderate3), client6 (high5/moderate1). แก้ภายในช่วงเวอร์ชันเดิมแบบไม่ force; อัปเกรดตรงสองตัว `adm-zip` ^0.6.1 และ `csv-parse` ^7.0.3 หลังตรวจ constructor/getEntries/getData(password) และ parse sync ที่ใช้อยู่. Fresh final audit server0/client0 ไม่เหลือ advisories ณเวลาตรวจ; ไม่อ้างว่าจะไม่มี advisoryใหม่ในอนาคต.
- ติดตั้งสะอาดด้วย npm ci บน SSD แล้วทดสอบ full server415 (413pass/2skip nativeเดิม/0fail), client57/57, production buildผ่านบนNode23.11.0. เพิ่ม reserved CSV headers regression ทั้ง object-cast prototype และ actual statement import date/cents. Existing bank ZIP/statement/PDF/Grab checksum/auth/monthly close/P&L mocksผ่าน; ไม่เปลี่ยน parser/source amounts/raw evidence.
- Dockerเปลี่ยน installเป็นci ทั้งสองฝั่ง คงqpdf/Node20/image/build-marker เดิม. Client npmci ครั้งแรก ETIMEDOUT; retryprefer-offlineสำเร็จและทดสอบบน clean installจริง. ผลล็อกและ manifestนำกลับ source หลังทุกgateผ่านเท่านั้น.
- หลักฐาน `/Volumes/SSD Files/SOLAO/cashflow/runs/2026-11-04T04-54-11-022Z-31c4172c/reports/dependency-major-gates.log` และ `npm-audit-{server,client}-final.json`. ยังไม่รันnative MySQL/cloud Node20 image/actual encryptedZIP/Production browser/API/postdeploy release-check; ไม่มีdeploy/push/config/data change.

# 4 พฤศจิกายน 2026 — Local: เตรียม audit candidate บนฐานที่ปล่อยจริง

- ใช้ฐาน `ff92daef` ตาม release ที่บันทึก deployment c5a590bd; ไม่ปล่อยโค้ดเก่า 95c46d1 ทับระบบใหม่. ปฏิเสธวันที่ที่ไม่มีจริงและยอดกรอกผิดรูปแบบก่อนบันทึก, คงการล้างช่องแคชเชียร์/เงินทอนเป็นศูนย์และ verified ว่างเป็นค่าเดิม. รายงานใช้เดือนและวันกรุงเทพแม้ UTC ยังเป็นวัน/เดือนก่อน.
- แก้ busy button ถูก props.disabled ทับ และป้องกันคำตอบ request ของสาขา/วันเก่าทับหน้าปัจจุบัน. ClickHouse escape backslash และจำกัด request 30 วินาทีโดยคง caller abort; ไม่แก้ฐานยอด/branch/date query หรือ FINAL.
- Production ต้องมี JWT secret >=32 ที่ไม่ใช่ default และต้องระบุรหัสผ่านเมื่อสร้าง admin ครั้งแรก; existing users ไม่เปลี่ยน. Demo default เป็น false เฉพาะเมื่อไม่มี explicit config. Production เดิมมี explicit true และไม่ได้แก้ flag นี้. Seed สาขา/ช่องทางสร้างเฉพาะที่ขาดโดยไม่เขียนทับ label/mapping/สถานะที่ admin ตั้งไว้.
- เลื่อน locking/hash/statement parser/dependency updates และ CLOSED evidence rules เพื่อทดสอบกับ flow ล่าสุดแยก; คง auth, Gmail checkpoints/dedup, Grab importer, monthly close, closing snapshots, issue/post-close evidence, P&L และ startup เดิม. ไม่มี schema/permission/credential change หรือข้อมูล Production ถูกเขียนจากงานเตรียมนี้.
- Validation บน verified SSD/Node23.11.0: server413 tests ผ่าน411/skip2 native MySQL gates เดิม/fail0; client57/57 และ build ผ่าน. รวม auth/admin_dot/Google/PIN, Grab PDF SHA-pinned และ existing closing/monthly/P&L mock suite. Dependencies ที่สำเนาตรง package-lock ทุก installed version. git diff --check และ syntax source ที่แก้ผ่าน. Log: `/Volumes/SSD Files/SOLAO/cashflow/runs/2026-11-04T04-54-11-022Z-31c4172c/reports/command.log`. ไม่อ้างว่าผ่าน native MySQL, cloud Node20 image หรือ browser/API Production; ยังไม่มี deploy/push.

# 29 ตุลาคม 2026 — Local: เตรียมตัวนำเข้าอีเมล incremental และ backfill ตามอนุมัติ

- ตัวจริงรับหลักฐานใหม่47รายการในรอบนำเข้าแล้ว; Krungsri43ฉบับค้างHTTP400. ตรวจต้นฉบับหนึ่งZIPพบเฉพาะ SUMMARY ที่แสดงทุกช่องทางและยอดรวม0ครบ จึงเพิ่ม server opt-in เพื่อเก็บรายงาน zero-activity เป็น PENDING_REVIEW โดยไม่สร้างธุรกรรมเงิน/จับคู่วัน. Parserยืนยัน merchant/date/header/ช่องทาง/ยอดครบก่อนรับ; เอกสารหาย/ยอดบวก/ขัดแย้งยังปฏิเสธ. Target tests20/20ผ่านบนSSD; ยังไม่ deploy server ส่วนนี้และยังไม่อ้างนำเข้าครบ.
- Full server407 tests: ผ่าน405/skip2 native-MySQL gates เดิม/fail0 บน Node23.11.0 โดยใช้ PDFต้นฉบับ SHA-pinned บนSSD. Runtime/audit/rewrite mock16/16ผ่าน; ไม่อ้างว่ารอบนี้รัน native MySQL หรือ Node20 test matrix. หลักฐาน full run `runs/2026-10-29T05-45-04-409Z-2e116286/reports/command.log` ใต้SSD Cashflow.

- Gmail API v1 เปิดตามผู้ใช้ยอมรับข้อกำหนดแล้ว; probe12:19:38ไทย READY/mailboxตรง. เปลี่ยน5handlersในโครงการเดิมเป็นruntimeใหม่และโหลดจากGoogleตรวจ Main/runtime ตรงไฟล์หลังsave. เริ่มbackfillแบบbounded; ยังมีKrungsriที่ปลายทางปฏิเสธ จึงยังไม่อ้างครบ. เพิ่มตัวauditอ่านอย่างเดียวที่ whitelist proof/failure metadata เพื่อเทียบ checksumและตรวจcheckpoint โดยไม่เปิดเผยconfig/credential.

- Commit d87eb0d ผ่าน12/12รอบสุดท้ายและบันทึก CashflowMailRuntime ลง live Head แล้ว หลังตรวจ regex ตรงทั้งไฟล์ SHA256 `2c7af7f38b7129fefd3dea21839056fb8d7a73d1935cea2b43d3df6d32c244e5`. ยังไม่เปลี่ยน handlers และไม่อ้าง ingestion สำเร็จ. Probe12:17:34ไทยตอบ GMAIL_API_403_accessNotConfigured; ผู้ใช้ยืนยันยอมรับข้อกำหนดและเปิด Gmail API v1 แล้ว. เตรียม dependency fragment สำหรับโครงการเดิม ไม่เพิ่ม OAuth scope/credential. ต้อง save/readback/probe ต่อ.
- แก้สาเหตุอ่านเธรดย้อนหลังซ้ำ: เพิ่ม CashflowMailRuntime ใช้ Gmail REST แบบราย message, checkpoint ทุกข้อความ/page, watermark + overlap, success markers และ failure retry แยก พร้อม shared quota backoff. คง token/config, merchant/จำนวนเงิน, API รับหลักฐาน และตาราง trigger เดิม.
- ผู้ใช้อนุมัติแก้ตัวจริงและนำเข้าหลักฐานค้าง. ตรวจ inventory 331 อีเมลในช่วงย้อนหลัง45วันครบทุกหน้า และอ่าน baseline inbox2215/CLOSED148 แบบ read-only บน Production. ไม่ใช้ candidate/unmatched เป็นหลักฐานรับเงินจริง.
- ชุดทดสอบแรก12/12ผ่านบน SSD snapshot; ครอบคลุม pagination/partial resume, shared-thread messages, no repeated MIME reads, quota, incomplete evidence, malformed acknowledgements และ attachment retry. จะรันรุ่นสุดท้ายก่อนบันทึก Head.
- สำรอง source live ที่ตรวจ regex ตรงทั้งไฟล์ใน `/Volumes/SSD Files/SOLAO/cashflow/backups/mail-import-live-20261029/`; inventory/baseline/แผนและผลทดสอบอยู่ `/Volumes/SSD Files/SOLAO/cashflow/reports/email-import-repair-20261029/`. สถานะยัง Local ไม่ claim ว่านำเข้าแล้ว; บันทึกผล Google API probe/readback/ingestion หลังทำจริง.

# 24 ตุลาคม 2026 — Local: ผ่าน Node20 และ native MySQL Grab gate


## 26 ตุลาคม 2026 — เตรียมรอบ Grab เที่ยงคืน/เที่ยงวันตามอนุมัติใหม่ (Local)

- เพิ่มGrabTriggerSchedule.gsเฉพาะhandlerGrab สร้าง0/12Asia/Bangkok nearMinute0 (คลาดได้ประมาณ15นาที) และตรวจไม่แตะIDtriggerอื่น. รองรับpartial-create cleanupและไม่เรียกGmailในsetup; legacycreateGrabFiveMinuteTriggerเปลี่ยนเป็นwrapperของรอบใหม่. livecreateAllจะปรับเฉพาะGrabโดยคงงานธนาคารอื่น; combinedSheetคนละprojectไม่เปลี่ยน.
- Mocktests16/16ผ่านบนSSD; syntaxรวมและส่วนโค้ดอื่นตรงต้นฉบับ. ยังไม่saveHeadหรือตั้งtriggerจริงในcheckpointนี้. ผู้ใช้ให้รอตรวจนำเข้า27ต.ค.เมื่อพบquota วันนี้ไม่runimportวน. แผน/hash/รายงานที่ `backups/grab-live-script-20261026/twice-daily-prepared.json` บนSSD.



## 26 ตุลาคม 2026 — ปล่อย Grab server แล้ว; Apps Script และ acceptance ยังรอ

- **Production เฉพาะ server:** commit `3c105e05`, deployment `30d779fa-0a04-4915-80db-41f14befb03a` SUCCESS; `/health` ready และ source SHA256 `19a1a39d7f2239ccb1a56213652927b737ca1b22cb430be7a593de0758e016b9` /98files ตรง commit. Cloud Docker Node20 Alpine build ผ่าน. แพ็กเกจเป็น immutable Git export เฉพาะ general-cashflow257files ตรง committed blobs ทุกไฟล์ ไม่ใช่สำเนาจำลอง. Push branch งาน/integration และ production-base ตรง3c105e05แล้ว. เก็บ failed build037733f1 (rootDirectoryไม่ตรง) และ CLI prefix failure ไว้; ไม่เปลี่ยน config เพื่อแก้ และไม่ accept patch business-mcp เดิม.
- สำรอง source ของ Apps Script เดิม297บรรทัด/11185bytes บน SSDสิทธิ์ส่วนตัว; คัดลอกจาก live ซ้ำได้ hash ตรง `09009bf5392ac4ede50ba38b44c2fa7fc07641a2efdb5f20b47be738d8218537`. เตรียมเฉพาะ Grab config/entry + shared runtime ตรวจsyntax/names/unrelated bytesแล้ว. **ยังไม่ได้แก้ Head หรือเพิ่ม runtime file** เพราะ Macล็อก; manifestJSONยังไม่ได้export.
- ตรวจสด5time/Head triggers และ cadenceGrabทุก5นาที; ไม่เปลี่ยนtrigger. Execution Grab12:39เวลาไทยล้มด้วย dailyGmailquota ที่ getOrCreateLabel_. ต้องรอquotaกลับมาก่อนยืนยัน ingestion; ไม่ใช้ parser/tests/deploy success เป็นหลักฐานรับเงินจริงหรือปิดวัน.
- ทดสอบใหม่ SSD: Grab35/35,client57/57/buildผ่าน; PDFเดิม28ไฟล์checksum/netตรง. Native406/406เป็นผลเดิมของcandidateเดียวกัน ไม่ใช่ production acceptance; exactMySQLparityยังไม่พิสูจน์. ยังไม่สังเกตรายงานเข้าใหม่/ทดสอบซ้ำบนlive/coverage45วัน/เปรียบเทียบการเงินหลังrelease.
- คำขอ login PINว่างและอ่านรายละเอียด148CLOSEDถูกauto-reviewปฏิเสธ ไม่ได้ทำงานและไม่retry. ใช้baselineเดิม05:14UTC (148rows/136storedsnapshots) โดยไม่อนุมานinvariantจากจำนวน. ขั้นต่ำภายหลังคือGETCLOSEDlistเดิมผ่านowner sessionที่อนุญาตถูกต้องเพื่อเทียบprotectedsummaries/snapshot hashes ไม่ต้องอ่านdetail/attachments/BLOBทั้งหมด. ไม่runmigration/manualreplay/แก้ยอด/ปิดวัน/เปลี่ยนcredentialsหรือOAuth.
- หลักฐานและขั้นค้างครบ: `/Volumes/SSD Files/SOLAO/cashflow/reports/grab-release-20261026/release-result.json`. งานยังไม่ครบend-to-end; ต้องปลดล็อกMacแล้วอัปเดต/อ่านกลับHead และตรวจscheduledingestionหลังquotaฟื้น.


- ต่อจาก candidate1ca07923 (เก็บ backup เดิม): แยก actual HTTP handler/financial payload และ shared statement recalculation เป็นโมดูลเพื่อทดสอบ native โดยตรวจ byte-for-byte parity กับ logic/SQL เดิม. ไม่แก้ auth, merchant mapping, สูตรบัญชี หรือ schema Production.
- Instance MySQL9.5.0 NEW บน SSD/127.0.0.1:52557 ตรวจ datadir/port/server UUID/ไม่มีฐานผู้ใช้ก่อน fixture DDL; หยุด child process แล้ว ไม่ใช้ credentials/.env/ฐานเดิม. ผู้ใช้อนุมัติ disposable fixture create/drop/migrate เฉพาะงานนี้อย่างชัดเจน.
- **Full Node20.20.2/native suite406: ผ่าน406, fail0, skip0**, exit0. รวม actual Grab HTTP/parser/SQL/audit, exact original PDF/blob/cents, repeat/multiattachment/concurrent imports, audit rollback, lock contention, bank proof/date, CLOSED immutability, legacy/FAILED history, disconnect recovery และ release-schema test เดิมที่เคยskip.
- Initial native attempt404pass/2failเป็น leaf+parent ของ immediate lock assertion. เก็บ logเดิม; bounded native pollingไม่สั่งปล่อยlockเอง วัด threadหายที่0ms/lockหาย22ms (<2s bound, <5s GET_LOCK wait). rollbackยืนยันไม่มีrowค้าง, keyเดิมกู้ได้ครั้งเดียวแล้วduplicate, CLOSEDคงเดิม. ไม่พบ lock leakที่ต้องแก้implementation.
- หลักฐาน final `/Volumes/SSD Files/SOLAO/cashflow/runs/2026-10-24T13-10-09-808Z-b9b47adf/reports/node20-native-full.log`; identity/shutdown/lock timing `/Volumes/SSD Files/SOLAO/cashflow/tmp/grab-gate-e8b2fb2d/`. ตัวรันและ exact command อยู่คู่มือ/SSD report.
- Docker/Alpine build **ยังไม่ได้รัน**: SSD guardรายงาน Docker diskนอกapprovedSSD และdaemonปิด; ไม่bypass/ย้าย/เปิดDocker. Node20macOS binaryมาจากnodejs.org/checksumผ่าน; ไม่ใช่Alpine proof. Native9.5ไม่ใช่recordedProduction9.7.2 (ไม่reconnectProductionในgateนี้). Apps Scriptยังmock/ไม่saveHead. ไม่มีpush/deploy/live ingestion/financial closure.

# 24 ตุลาคม 2026 — Local: ซ่อม Grab PDF และความทนทานของ Gmail importer

- ทำซ้ำ 422 ด้วย PDF จริง KK23ต.ค./SK13ต.ค.: pdf-parse สกัด `V A T` แต่ parser เดิมค้น `VAT`. Normalize เฉพาะหัวนี้ คงข้อความหลักฐาน ตรวจ column count/เงิน/date/net ให้ครบ และคืน worker เมื่อ parse ล้มเหลว; ไม่แต่งยอดหรือขยาย merchant mapping.
- เปลี่ยน Grab API เป็น attachment/checksum idempotency โดยไม่ migrate/แก้ legacy history; คง Gmail ID ใน raw payload/audit. Advisory checksum lock และ receipt FOR UPDATE ป้องกันคำขอชน โดยคง SQL บัญชี/closing เดิมและ rollback เมื่อผิดพลาด.
- Apps Script candidate แยกความล้มเหลวรายไฟล์, bounded retry/backoff/Retry-After, lock, pagination ที่ตรึงช่วงเวลา, success markers ราย checksum และ durable sanitized failure ledger/label. คง legacy markers; ไฟล์ที่ล้มเหลวไม่ถูกนับสำเร็จ. Source ไม่มี credential ใหม่.
- สถานะ **Local candidate เท่านั้น**: ไม่มีบันทึก live Head, เปลี่ยน trigger/OAuth, push, deploy, live import, migration หรือยืนยัน/ปิดรอบการเงิน. Card acquirer fee/VAT/net mapping ไม่เปลี่ยน. คู่มือและลำดับอนุมัติ `docs/grab-import-reliability.md`.
- Final full server **391 tests: ผ่าน390, fail0, skip1** (native MySQL release-schema เดิม; ไม่ตั้ง CASHFLOW_DOT_FIXTURE_PORT), exit0 บน Node23.11.0/macOS. PDFจริง2ไฟล์ถูก SHA-256 pin และเทียบภาพหน้าแรก; DB/Apps Script services ใช้ mocks. ยังไม่รัน Node20 Alpine/container build หรือ native MySQL integration. หลักฐาน final `/Volumes/SSD Files/SOLAO/cashflow/runs/2026-10-24T12-46-29-634Z-458acac3/reports/command.log`; ชุดต้นฉบับ/ภาพ/รายงาน `/Volumes/SSD Files/SOLAO/cashflow/reports/grab-import-repair-20261024/`.
- หยุดการเรียก legacy Grab refresh ตอน startup ซึ่งเขียน historical/CLOSED values และ match states โดยไม่มี audit ใหม่; ไม่ทำ historical repair ระหว่าง deploy. เพิ่ม recovery ของ failure ledger เมื่อ success ถูกบันทึกแล้วแต่อัปเดต RESOLVED สะดุด โดยไม่โพสต์ซ้ำ. ตรวจ diff/syntax/auth boundary: ไม่มี schema/env credential/card-fee changes. Server release ทำให้ trigger เดิมเริ่มนำเข้าต่อทันที จึงต้องอนุมัติ expected automatic ingestion พร้อม release; manual/expanded replay และ closures เป็นสิทธิ์แยก.

# 14 ตุลาคม 2026 — เพิ่มผู้ดูแลระบบ dot โดยไม่ใช้ PIN

- ตามคำขอเจ้าของ เพิ่ม dot (`admin_dot`) ให้เลือกชื่อแล้วเข้า Admin ได้ทันที; อีกห้าชื่อยังตรวจ PIN เดิม และบัญชีที่ปิดใช้งานยังเข้าไม่ได้. ไม่เปลี่ยน schema.
- สถานะ: Local ผ่าน server 363/skip 1, client 57 และ Vite build; เตรียมปล่อย Production; รายงานและผลทดสอบเก็บ `/Volumes/SSD Files/SOLAO/cashflow/reports/dot-no-pin-20261014/`. จะบันทึก deployment และผลยืนยันหลังปล่อย.

## 13 ตุลาคม 2026 — Production: ปล่อยตัวเลือกฐาน Grab ตามการอนุมัติเฉพาะรายการ

- เจ้าของอนุมัติ deploy และบันทึกฐานตามชีทเฉพาะ Grab สันกำแพง25ก.ย.; คงชีทต้นฉบับ/ธนาคาร/HRMS/closing snapshot. Code7de5f7b ผ่านชุดLocalและpeer reviewเดิม; ไม่แก้runtimeเพิ่มเติม.
- Fresh snapshot44ตาราง/5193BLOBs รวม2,496,360,938bytes หลังล็อกผู้เขียน172.43วินาทีแล้วปลดล็อก; restoreNativeMySQL9.5 บนSSDตรวจcount/integrity/plain valuesและUTCtimestamps/BLOBshaครบ. ขั้นบันทึกผลrestoreครั้งแรกติดสิทธิ์manifestอ่านอย่างเดียว แก้และตรวจสำเนาเดิมผ่าน; เก็บattemptเดิมไว้.
- Deployment3ceea76e-8057-4f04-9122-03b23e884e4c SUCCESS และruntimehash9477fc4382bec9b2ca047e2dfeb1e2163b345feb494f5619782682e2cc83ea35/95filesตรง source; empty basis ไม่มีผลต่อรายรับ/ค่าใช้จ่าย/กำไรและprotected receipt177/187/188. Buildmarkerเก่ายังf20ec57 จึงปรับCASHFLOW_BUILD_COMMITและปล่อยsourceพร้อมบันทึกreleaseนี้เพื่อยืนยันidentityสุดท้ายก่อนsave. Attemptc6c4119c-9f6d-40c1-8946-5c25d662304f SKIPPEDเพราะuploadชุดเดิม.
- Sourcefile-only7pathsเดิม/10referencesยัง404ตามnativeAPIก่อนrelease ไม่ใช่ไฟล์ที่สูญจากrestore; SSHfilesystemarchiveทำไม่ได้เพราะไม่มีkey จึงยืนยันเฉพาะทุกDB-referenced livefileที่อยู่ในBLOBsnapshotและบันทึกข้อจำกัดนี้. ไม่สร้างสิทธิ์SSHใหม่.
- Pending native preference3045 `before_adjustment`: fee1195.28+card269.20=1464.48 เทียบเดิม1337.38; projectionexpense3,632,967.44/profit942,415.99. บันทึกผลจริง/deploymentสุดท้ายต่อในหัวข้อถัดไปหลังตรวจเสร็จ. Evidence `/Volumes/SSD Files/SOLAO/market-order-system/reports/grab-fee-release-20261013-1791864376848/`.

## 13 ตุลาคม 2026 — Local: เลือกฐานค่าธรรมเนียม Grab รายวันตามหลักฐานชีท

- **Local พร้อมทดสอบ ไม่มี deploy/push/migration Production:** แยกทะเบียน `pnl_grab_fee_basis` พร้อม PUT/DELETE `/api/pnl/cashflow-fees/:receiptLineId/sheet-basis` สำหรับเลือกสุทธิหรือก่อนปรับรายได้จากยอดที่ระบบคำนวณเท่านั้น. บันทึกเหตุผล ช่องอ้างอิง fingerprint ของ source และ version ผ่าน permission/decision/audit เดิม; ไม่เปิดช่องกรอกค่าธรรมเนียมหรือเปลี่ยนยอดธนาคาร/ใบรับเงิน/closing snapshot/HRMS.
- หลักฐานชีทสันกำแพง 17/18 ส.ค. หักยอดปรับในค่าคอมมิชชัน แต่ 25 ก.ย. บวก 127.10 เข้า R30 และคง DV30 เป็นค่าธรรมเนียมเต็ม. จึงไม่เปลี่ยนทั้งสาขาหรือเดาจากเดือน/เครื่องหมายของยอดปรับ. เก็บ legacy defaults เพื่อรักษายอดเดิม พร้อมเตือนรายการปรับรายได้ที่ยังไม่ตรวจฐาน; เลือกตามหลักฐานต่อรายการมีลำดับเหนือ default เฉพาะโหมดชีท.
- Fingerprint รวม line/date/branch/cents พร้อม ID import/transaction และ checksum ของรายงานล่าสุด. Source เปลี่ยนแล้วหยุดใช้ค่าที่เลือก คืนฐานสุทธิพร้อมแจ้ง partial; หลักฐานหาย/เสียแจ้งทุกสาขาและคงรายการให้ตรวจได้. Soft delete เพิ่ม version ต่อเนื่องกันการคืนค่าจาก client เก่า; audit ล้มเหลว rollback ทั้งรายการ. ชีทภายนอกไม่ได้ถูกเฝ้าหรือแก้ไขโดยตัวเลือกนี้.
- เพิ่มฟอร์ม `GrabFeeBasis.jsx` ในแหล่งข้อมูล มีเหตุผล/ช่องชีทและผลต่อค่าใช้จ่ายกับกำไรทั้งเดือนก่อนบันทึก. ตรวจการบันทึก/คืนค่า desktop และบันทึกบนความกว้าง CSS โทรศัพท์ที่สังเกตจริง 433px (ขอตั้ง 390px แต่ Chrome จำกัดความกว้างจริง); ไม่มี overflow. ปุ่มถูกปิดใน preview อ่านอย่างเดียว.
- SSD final suite Node24: server **362 ผ่าน / 1 skip เดิม**, client **57 ผ่าน**, build ผ่าน; native **MySQL 9.5 จำลองแยกบน SSD/socket ไม่มี TCP** ตรวจ migrate ซ้ำ, HTTP CRUD, concurrent version ได้ 200 หนึ่งครั้ง/409 หนึ่งครั้ง, audit failure rollback, soft-delete/restore, replacement source checksum และ query report จริงผ่าน. จำนวนนี้ไม่ใช่การตรวจ migration บน Production MySQL9.7.2.
- Local คำนวณจาก snapshot อ่านอย่างเดียวพร้อม source identity สด: กันยายนค่าใช้จ่าย 3,632,967.44 / กำไร **942,415.99** / ค่าธรรมเนียม113,530.68 หากเลือกฐานตามหลักฐาน25ก.ย. (+ค่าใช้จ่าย127.10). **Production ยัง 3,632,840.34 / กำไร942,543.09**; ค่าธรรมเนียมสันกำแพงสิงหาคมทั้งเดือนคง58,865.83. ไม่มี ID/เดือน/จำนวนเงินจริงฝังเป็นกฎธุรกิจหรือ seed.
- บันทึกงานบัญชี Production ที่ทำก่อนแพตช์ Local นี้: native manual42 เงินช่วยเหลืองานฌาปนกิจคันคลอง23ก.ย.3,000; check/close สันกำแพง25ก.ย.จากเงินสดจริง9,348. OTHER170ยังไม่พิสูจน์และ ClosingSnapshot−88.80คงเดิม ไม่เติมรายจ่ายชดเชย. ชีทใหม่494แถว/audit416รายการอัปเดตแล้ว; ไม่แก้ชีทต้นฉบับ. ใบรับเงิน30ก.ย.คันคลอง/สันกำแพงยังรอหลักฐาน Grabจริง10,418.39 ไม่เรียกว่าเงินขาด.
- หลักฐานส่วนตัวทั้งหมด: `/Volumes/SSD Files/SOLAO/market-order-system/reports/september-closeout-20261012/`; final checks `/Volumes/SSD Files/SOLAO/market-order-system/runs/2026-10-12T17-57-44-135Z-02d14bb7/`; native MySQL/UI `/Volumes/SSD Files/SOLAO/market-order-system/runs/2026-10-12T17-53-05-637Z-a366b880/`. รายงาน handoff `grab-fee-basis-local-handoff-20261013.md`; ก่อน release ใหม่ต้องได้อนุมัติขอบเขตนี้และ consistent baseline สด ไม่ใช้ backup เก่าก่อน native416รายการ.

## 12 ตุลาคม 2026 — พัก deploy และแก้รายจ่ายจริงผ่าน native UI

- คำสั่งล่าสุดให้พัก deploy: ไม่มี push/migrate/deploy ในรอบนี้. Source fee/tips/SSO ยัง Local; ยังไม่สร้าง SSOledger52,520 และไม่ exclude LINE2791ก่อนแยก TAX80,659 ด้วย codeใหม่. ตัวเลขด้านล่างแทน checkpointก่อนหน้าสำหรับการเทียบล่าสุด.
- Production recurringผ่อนเจ๊50,000/เดือนKK เริ่ม2026-08 id1/audit25977; ไม่ซ้ำ LINE2099ที่จ่ายผู้ขาย. ไม่นับรายรับขายน้ำมันเก่าLINE2048=5,500 และ720=8,260ในรายจ่าย (25978–25979); คงต้นฉบับและไม่เพิ่มรายรับใหม่. LINE3634=55,775.56ถูกแยกรายรับนอกexportอยู่แล้ว ไม่ตัดซ้ำ.
- บันทึกเงินสด8รายการตามชีทKKรวม4,679 manualid4–11/audits25983–25990: BG9=1,000, BG15=2,000, BB17=420, BJ17=379, BB23=393, BB25=133, BI31=125, BH33=229. มีชื่อ/วันที่/เซลล์ในหมายเหตุ ตรวจไม่ซ้ำLINE/manual/HRMS. ไม่เพิ่มยอดเบ็ดเตล็ดที่ไม่มีรายละเอียด.
- ย้าย periodเดือนนับเข้าAugเฉพาะLINE2931ไฟ46,047.38/3643น้ำSK12,087.26/2533ไทยน้ำทิพย์3,664.95 (25991–25993); จัดUTILITIES/UTILITIES/COGS_FOOD (25994–25996). คงวันจ่ายกันยายน/ยอดสลิป/คู่เดิม. ค่าไฟภาพระบุ08/2569; Thaiต้นฉบับระบุ1–31Aug; น้ำอ้างชีทCH36 ไม่อ้างว่าinvoiceระบุเดือน. ไม่แก้ชีท.
- ตลาด1330/1356ใช้chat18,127;1702/1726ใช้12,645;966/515ใช้11,256 หลังตรวจเงินตั้งต้น32,978/33,500/40,000และต้นฉบับ. คงยอดซื้อ21,112/16,159/21,299. ปิดKK18/23/3/2 และSK23ที่เปิดใหม่ตามคู่ข้ามกลุ่ม; syncล่าสุด25997.
- กำไรจริงProduction904,868.84 ณ12Oct14:23Bangkok; เป้าหมายชีทหลังตัดทิปKK13,700และเจ้าของยืนยันทับทิม39,358=935,565.855261682 →ต่ำกว่า30,697.02. Localfee/tips/SSOที่ไม่ซ้ำ2791ให้975,097.84 →สูงกว่า39,531.98; ห้ามอ้างเป็นยอดdeploy. ส่วนต่างLocal: รายได้1,438.810738318, พนักงาน1,930, ค่าเช่า0, fee0.294, รายจ่ายอื่นเมื่อปรับเป้าหมายทับทิม36,162.88.
- เหลือKK9 (767ขาดวันที่/หน้ายอด),KK30 (2237กยศ960ไม่มีบิลกรกฎาคม/ไม่มีnative non-purchaseflow),SK6 (645จับคู่613แล้วแต่AIfailed/รูป404). ไม่สร้างใบแทนด้วยคำยืนยันสินค้าเท็จ ไม่retryAIรอบเต็มเพราะอาจเปลี่ยนยอด/ประเภทคู่confirmed. แยกเงินสดSK9,904.50/เครดิต1,991รายช่องแล้วแต่ยังไม่มีใบต้นฉบับ/รายละเอียดเพียงพอ.
- ถอนข้อเสนอเปลี่ยนตลาดเป็นยอดซื้อสำหรับ1924/2117/2159: ยอดโอนตรงกับชีทอยู่แล้ว. น้ำKK17,403.28/Aqua1,494ยังไม่ตรงยอดชีท19,758.89 ไม่ย้ายเพิ่ม.
- ตรวจstablekeys: financialfieldsรายการเดิมคงเดิม; SK23rowidsเปลี่ยนจากsyncแทนsnapshotตามปกติ. receipts/fees/branches/categories/rules/creditSuppliers/monthlycloses และHRMSrawทั้ง3ชุดไม่เปลี่ยน. 8manualใหม่+5overridekeysตรงขอบเขต. ทุกการเขียนP&Lมีaudit; รายละเอียด/เหตุผลอยู่ SSD adjustment-ledger-20261012-private.csv และ august-reconciliation-final.md.
- Backupconsistent43tables/5165BLOB2,472,076,507bytes ณ06:47UTCผ่านrestoreMySQL9.5บนSSDทุกcounts/nonbinary/timestamps/hash/integrity. ชุดcashflow-final-hash-snapshot-1791787631464ยังคงhold; มี7fileเดิม404ที่ไม่มีBLOB ไม่อ้างว่ากู้ได้. ก่อนreleaseอนาคตต้องrefreshbaselineหลังnativeactions. SSDsuiteหลังmerge7b40588ผ่าน355server/skip1เดิม,57client/build; หลังsuiteเปลี่ยนเอกสารเท่านั้น.

## 12 ตุลาคม 2026 — รวมฐาน Production ล่าสุดและคำยืนยันเพิ่มเติม

- รวมมือถือ Production `7b40588` ใน branch การเงินก่อน release; ตรวจ health runtime source SHA `bac46aba…` /91 files. รัน SSD suite ใหม่หลัง merge.
- เจ้าของยืนยันยอดทับทิมสดต้องเป็น39,358บาท (ชีทER36=3,958); เทียบเป้าหมายที่ยืนยันเพิ่มรายจ่าย35,400 โดยคงชีทดิบ.
- LINEคันคลอง#3634 ยอด55,775.56 เวลา22/9/2569 11:25:52 เป็นรายรับ; UIเงินโอนเข้าและ exportไม่รวมเป็นรายจ่ายอยู่แล้ว คงนอก P&L ตามคำสั่ง ไม่เพิ่มรายได้ใหม่.
- เจ้าของยืนยัน “ผ่อนเจ๊” คันคลอง50,000บาททุกเดือน ไม่มีบิล; เตรียม native recurring ตั้งแต่ส.ค.2569 พร้อมหมายเหตุ/ประวัติ หลังตรวจไม่ซ้ำ LINE. ห้ามแก้ชีท.
- backup รอบTCPและ snapshotที่ไฟล์เปลี่ยนยังไม่ผ่าน restore; ชุดใหม่เก็บ hash/lengthทุกไฟล์จากtransactionเดียวและตรวจไฟล์ที่ดึงมาใหม่ให้ตรง ก่อน migrate/deploy. ไม่มีการปล่อยก่อนหลักฐานกู้คืนผ่าน.

## 12 ตุลาคม 2026 — อนุมัติปล่อยกติกาค่าธรรมเนียม ทิป และประกันสังคม

- เจ้าของอนุมัติ deploy fee ตามชีท, ทิปเป็นเงินผ่านนอกค่าใช้จ่าย และยอดนำส่งประกันสังคมจริง พร้อมบันทึก 52,520 บาทของเงินเดือนกรกฎาคมในเดือนจ่ายสิงหาคม; ห้ามแก้ Google Sheets และ HRMS. รวมฐานมือถือ Production `8e0b394` แล้ว; ปล่อยเฉพาะ general-cashflow จาก committed worktree นี้.
- ตรวจต้นฉบับ LINE คันคลอง 25 ส.ค. บิล #2791/สลิป #1922: ยอดโอนค่าภาษี/บัญชี 133,179 บาทรวมประกันสังคม 52,520 บาทอยู่แล้ว. หลังปล่อยจะแยกรายงานเป็น TAX 80,659 บาทและ SSO 52,520 บาทผ่าน native manual/override/SSO ledger พร้อม audit; คงยอดบิล สลิป และคู่จับต้นฉบับ. ตัวเลข Local checkpoint 11 ต.ค. ยังไม่ได้แยกส่วนนี้ จึงมี SSO ซ้ำใน LINE ต้องใช้ผลหลังการแก้ล่าสุดแทน.
- สดจากชีท 08.69: รายได้ต่าง 1,438.810738318 บาท = ร้านเนื้อ 48,260 − รายได้อื่นคันคลอง 10,961 − ร้านเนื้อสุทธิพร้อม 10% 27,601.389261682 − รายได้อื่นสันกำแพง 8,260 + เศษยอดขาย 1.20 (คันคลอง 20 ส.ค. 0.80 / 27 ส.ค. 0.40). แยกวิธีนับให้ตรวจได้ ไม่แก้ชีทหรือเติมยอดชดเชย.
- สำรอง consistent transactional DB รวม BLOB/restore บน SSD ก่อน schema additive; Production DB ที่ตรวจจริงเป็น MySQL 9.7.2. หลักฐาน release และการไล่ส่วนต่างอยู่ `/Volumes/SSD Files/SOLAO/market-order-system/reports/financial-release-20261012-1791778007970/`. บันทึก deployment/hash/audits/ยอดหลังแก้ในหัวข้อถัดไปเมื่อเสร็จ.
- แพตช์ source ตรงกับ SSD suite ที่ผ่าน server 355/skip 1 เดิม, client 57 และ build; MySQL 9.5 isolated CRUD/audit rollback ผ่าน. ไม่มีการเปลี่ยน source หลัง suite; มีเฉพาะเอกสารอนุมัติและผลตรวจใหม่ใน commit เตรียมปล่อยนี้.

## 11 ตุลาคม 2026 — บันทึกการปรับเงินพนักงานสิงหาคมและยอดนำส่งประกันสังคม

- **Production ผ่าน UI ปกติ:** ไม่นับ LINE ทิปคันคลอง #1103 13,700 และสันกำแพง #1133 8,674 รวม 22,374 บาท; audits #25905/#25852. ไม่นับเงินเบิกซ้ำ #1105 11,000, #1129 12,000, #1131 4,000 รวม 27,000 บาท หลังตรวจต้นฉบับตรงกับ HRMS ทั้ง 15 คน; audits #25906–25908. คงยอดเอกสาร/คู่จับ/ประวัติจ่ายเดิม และคงเงินต้นใน HRMS ครั้งเดียว.
- **Production:** เพิ่ม Part Time คันคลอง 4,375 บาทเป็นรายจ่ายกรอกเอง STAFF id3, audit #25909 ตาม BN36 และคำยืนยันว่าแยกจ่ายนอก HRMS. ปิดรอบคันคลอง1ส.ค.ที่พร้อมปิด/sync #25901, จัด STAFF #2115/#1999/#1101 (#25902–25904); รายการที่นับจาก LINE/ขนส่งอยู่แล้วรวม13,967บาทไม่เพิ่มซ้ำ. Syncสะท้อนรอบ3ส.ค.ที่ต้นทางเปิดอยู่ก่อนแล้ว (−34,985.56บาทจากแคช); งานนี้ไม่ได้เปิดรอบ3ส.ค.
- **Local ยังไม่ deploy:** เพิ่มตาราง `pnl_social_security_payments` และ GET/PUT/DELETE `/api/pnl/social-security-payment` แบบ admin/decision guard/audit transaction. ยอดนำส่งจริงที่ยืนยันของเดือนจ่ายมาแทนประกันสังคม HRMS ทั้งสองส่วนในรายงานเดือนนั้น โดยคงเงินเดือนสุทธิ/เงินเบิก. ยอดทั้งบริษัทอยู่ส่วนกลาง; ลบแบบ soft-delete กลับไปใช้ฐาน HRMS ได้. ไม่มี HRMS write หรือการโอนเงิน.
- เจ้าของยืนยัน SSO52,520ในชีทเป็นเงินเดือนก.ค.; Localเสนอเดือนจ่ายส.ค./วันที่25ส.ค.ตาม A30/DM30 แทน HRMSส.ค.50,670 (+ค่าใช้จ่าย1,850). วันที่เป็นวันที่อ้างอิงชีท ยังไม่ได้ยืนยันวันโอนธนาคาร. **ยังไม่สร้างแถว SSO หรือ migrate Production** และไม่บันทึกส่วนต่าง1,850เป็นค่าใช้จ่ายลอย ๆ.
- หลัง native actions: Productionกำไร1,106,749.99. Localรวม feeตามชีท/ทิปนอกกำไร/SSOนำส่งจริงได้1,124,458.99 เทียบชีทหลังแยกKKทิป970,965.855261682 ต่าง153,493.134738318. เงินพนักงานเหลือ1,930 = กยศ.1,920ในรอบ30ส.ค.ที่ยังปิดไม่ได้ + ค่าแรงSK10ที่ยังไม่พบรายละเอียด. รายจ่ายอื่น/รอบเปิดเหลือ150,124.03ต้องตรวจต่อ; ไม่เติมยอดเพื่อให้ตรง. ตัวเลขส่วนก่อนหน้าเป็น checkpoint ก่อนรายการล่าสุด.
- SSD full suite: server355ผ่าน/skip1เดิม, client57/buildผ่าน; MySQL9.5จริงบนSSD/loopback ตรวจ migrationซ้ำ, uniqueเดือน, DECIMAL, HTTP CRUD/soft-delete/restore และ audit failure rollback ผ่าน. ไม่ใช้หรือแก้ ProductionMySQL8.4. รวมฐานมือถือ runtime8e0b394ที่ตรวจhashแล้ว (merge05e1f07); ไม่มี push/deployแพตช์การเงิน.
- ประวัติที่เก็บใน source: `docs/employee-reconciliation-2026-08.md`. รายงานและตารางเหตุผล/ยอดก่อน–หลัง/audit: `/Volumes/SSD Files/SOLAO/market-order-system/reports/employee-aug-reconciliation-20261011-1791714550564/result.md` และ `adjustment-ledger.csv`; final `comparison-final.json`. ทดสอบที่ `/Volumes/SSD Files/SOLAO/market-order-system/runs/2026-10-11T12-54-56-376Z-a65ae995/`. ชีทไม่ถูกแก้; protected Cashflow source amounts และ HRMS payloadsตรงก่อน–หลัง.

## 11 ตุลาคม 2026 — Local: ไม่นับทิปเป็นค่าใช้จ่ายตามคำยืนยันล่าสุด

- แยก FINALIZED tips เป็นเงินผ่านจาก HRMS โดยคงการตรวจ pools/allocations และประวัติการจ่ายเดิม. กำไรทั้งเดือน/matched และค่าแรงไม่นับทิป; หน้าข้อมูลประกอบแสดงยอดเงินผ่านตามสาขา. ไม่มี HRMS/Sheet write, schema change หรือ release.
- ส.ค. HRMS expense ใหม่ 1,112,932 บาท; ทิป 22,374 บาทอยู่นอกกำไร. Native P&L แยก LINE บิล #1133 สันกำแพง 8,674 บาทตามหลักฐานกองทิป/สลิป/ข้อความ ผ่าน UI ปกติและ audit #25852. ปิดรอบ1ส.ค.ที่พร้อมปิด/syncเข้าเงินเดือนแยก4,257 และจัดSTAFF #2115/#1999/#1101 audits25902–25904. หลังหักรายการที่LINEนับแล้ว ส่วนพนักงานยังต่าง8,155; ไม่สร้างยอดชดเชย13,448เหมารวม.
- SSD server351 ผ่าน/skip1 เดิม, client57/build ผ่าน; code อยู่ branch codex/cashflow-aug-fee-sheet ต่อจากแพตช์ fee f06874b ที่ยังไม่ได้ deploy. ต้องได้รับอนุมัติ release ใหม่; ไม่มี push/deploy ในงานนี้.
- หลักฐาน: /Volumes/SSD Files/SOLAO/market-order-system/reports/employee-aug-reconciliation-20261011-1791714550564/result.md และ verification-final.json. รวมฐาน runtime8e0b394 ที่ตรวจ hash แล้วโดยคงหน้า mobile Production; ไม่มีการปล่อยแพตช์การเงิน. ข้อมูลส่วนบุคคล/ต้นฉบับเก็บ private บน SSD.

## 11 ตุลาคม 2026 — Local: แยกฐานค่าธรรมเนียมเพื่อเทียบชีทสิงหาคม

- เพิ่ม GET `/api/pnl/report?fee_basis=settlement|sheet` และตัวเลือกในหน้า P&L. ค่าเริ่มต้นคงยอดสุทธิ; ฐานชีทใช้ Grab คันคลองก่อนปรับรายได้และสันกำแพงสุทธิ พร้อมเปิดรายละเอียดรายได้ปรับที่แยกไว้นอกกำไร. ไม่อ่านหรือเขียนชีทขณะสร้างรายงาน.
- รายงาน SCB ที่มียอดแคชเชียร์เปลี่ยนหลังจับคู่ ใช้แคชเชียร์ลบเงินเข้าเฉพาะ BANK_SETTLEMENT ที่มี Statement หนึ่งรายการตรงกับยอดสุทธิ/ยอดจับคู่ครบ; ไม่แก้ใบรับเงิน, ประวัติปิด, เงินเข้า หรือการจับคู่เดิม. การชำระเป็นชุดคง allocation เดิม; รายงาน Grab ไม่ครบ/ไม่ตรงใช้ยอดเดิมและเตือน.
- ฐาน Production `381a59c` / branch `codex/cashflow-aug-fee-sheet`. SELECT-only ตรวจเดือนสิงหาคม: ค่าธรรมเนียมฐานชีท Local 133,534.83 เทียบชีท 133,535.124; กำไร Local 1,083,891.43 ยังสูงกว่าชีท 126,625.57. ส่วนต่างค่าธรรมเนียมเดิม 2,815.294 = ปรับรายได้ KK 2,825 − SCB ค้าง 10 + ตัวเลข/สูตรชีท 0.294.
- Server350 ผ่าน/skip1 เดิม, client57 ผ่าน/build ผ่าน บน SSD; ตรวจ UI ฐานชีท, รายละเอียด Grab/SCB, สลับสาขา/ฐาน, และเทียบกับข้อมูลจริงแบบอ่านอย่างเดียว. ไม่ push/deploy; ต้องขออนุมัติปล่อยครั้งนี้ตามกติกา root.
- หลักฐาน `/Volumes/SSD Files/SOLAO/market-order-system/reports/kk-aug-fee-reconciliation-20261011-1791712279773/result.md`; test run `/Volumes/SSD Files/SOLAO/market-order-system/runs/2026-10-11T10-09-54-436Z-ed9f6a70/`. ค้างรายได้/เงินพนักงาน/รายจ่ายอื่นและ LINE7รอบที่ยังมีปัญหาหลักฐาน.

## 12 ตุลาคม 2026 — Local: หน้าตรวจเงินสดมือถือเวอร์ชัน Claude (เขียนใหม่)

- ผู้ใช้สั่ง "ให้คุณเขียนเวอชั่นของคุณขึ้นมาเองเลย". เพิ่ม `client/src/MobileCashReview.jsx` + `mobileCashReview.css` เป็นหน้าตรวจของแอดมินมือถือ (view `mobile-review`) แทนการใช้ Dashboard/ReconciliationMatrix บนมือถือ. Desktop ไม่เปลี่ยน.
- หน้าเดียวเรียงบนลงล่าง: สาขา/วัน/สถานะ → สรุปยอดแคชเชียร์ (ผลต่างตัวใหญ่, กรอก/ต้องได้, เงินสด/ไม่ใช่เงินสด/เงินทอนเช้า, รายการอื่นๆ/มัดจำเมื่อไม่ศูนย์) → การ์ดเงินสด (แคชเชียร์ส่ง, ช่องกรอกยอดนับ, ยืนยัน, แก้ยอดนับ, รูปสลิปเงินสด) → ช่องทางอื่นแบบอ่านอย่างเดียว + ใบสรุปแคชเชียร์ → ปัญหาที่แจ้งไว้ → แถบล่าง (ยืนยันตรวจทั้งวัน / ปิดเอกสาร / ส่งกลับแก้ไข).
- ใช้ API เดิมทั้งหมด: `manualCheckWithoutReference` (ส่ง statement_amount; ถ้าไม่ตรงต้องใส่เหตุผล, ไม่ล้างเหตุผลเดิม), `checkReceipt` (ถามเหตุผลทีละช่องทางที่มีส่วนต่าง), `closeReceipt` (missing_evidence ถามเหตุผล), `requestCorrection` (บังคับเหตุผล). ไม่มีพิมพ์/บันทึกรูป/ปรับยอดหลังปิด/แจ้งปัญหาบนมือถือ (ทำบนคอม).
- Browser Local (QA `mobile_audit`): นับไม่ตรง+เหตุผล → ขาด 8.00, คืนค่า, เปิดรูป/ใบสรุป, ส่งกลับว่างถูกกัน, ยืนยันทั้งวันขอเหตุผล QR/Grab, ปิดเอกสารพร้อมเหตุผล → อ่านอย่างเดียว, ย้อนกลับแล้วแถบวันเป็น "ปิดแล้ว". 320/375px ไม่ล้น. SSD client/server ผ่าน (server 344/skip 1), build ผ่าน (`/Volumes/SSD Files/SOLAO/cashflow/runs/2026-10-12T06-02-20-099Z-1b0ed06a`). ภาพ `/Volumes/SSD Files/SOLAO/cashflow/reports/claude-mobile-cash-review-v2-20261012.jpg`. รอผู้ใช้อนุมัติ deploy.

## 11 ตุลาคม 2026 — Local: สรุปยอดแบบย่อบนมือถือ แทนสรุปยอด/เอกสาร และบันทึกกันลืม

- ผู้ใช้สั่ง "สรุปยอด / เอกสาร และ บันทึกกันลืม · มีข้อความ เอาออกเลย". ซ่อนเฉพาะมือถือแอดมิน (CSS ≤760px); Desktop ยังมีทั้งสองส่วน ข้อมูลบันทึกกันลืมไม่ถูกลบ.
- ผู้ใช้ขอให้กลับมามีสรุปยอดเพื่อดูภาพรวม จัดใหม่ตัดส่วนไม่สำคัญ: กล่องสรุปใต้การ์ดวัน แสดงผลต่างแคชเชียร์ตัวใหญ่, แคชเชียร์กรอก/ต้องได้, เงินสด/ไม่ใช่เงินสด/เงินทอนเช้า; รายการอื่นๆ และมัดจำแสดงเมื่อไม่เป็นศูนย์; ตัดคำอธิบายใต้ตัวเลข. ผลต่างแคชเชียร์ไม่ซ้ำในการ์ดวันแล้ว (ใบปิดแล้วยังแสดงผลต่างยืนยัน).
- ตัดส่วนที่ซ้ำกับกล่องสรุปบนมือถือ: รายการอื่นๆ, ยอดรวมทุกช่องทาง, วิธีคำนวณ 3 ขั้น, ไฟล์นำเข้าและประวัติ (Desktop คงเดิม). เหลือปัญหาเงินขาด/เกิน. การ์ดเงินสดแสดงเฉพาะแคชเชียร์ส่ง (ไม่ซ้ำควรรับหลังหัก) และไม่แสดง "เงินทอนแยกแสดงด้านล่าง".
- Client 57 ผ่าน, build ผ่าน; browser 375px ไม่ล้น, Desktop 1280px ไม่แสดงกล่องใหม่และคงสรุป/บันทึกกันลืมเดิม. รอผู้ใช้อนุมัติ deploy.

## 11 ตุลาคม 2026 — Production: มือถือหน้าเดียว เน้นเงินสด

- ผู้ใช้ขอ "ลดปุ่มมากที่สุด เอาหน้าหลักออก แสดงวันที่ไว้เลย", "เน้นไปที่เงินสด", "ข้อความง่ายๆ แสดงไปเลย" และสั่งเอาขึ้น. ต่อจาก release `23de8c5` (deployment `eca0764f`).
- มือถือแอดมินเหลือหน้าเดียว "รับเงิน": เดือน + แถบวันที่เห็นตลอดพร้อมคำสถานะ (รอตรวจ/ตรวจแล้ว/ปิดแล้ว) + การ์ดแต่ละสาขาแสดงเงินสดที่แคชเชียร์ส่งและ รอนับเงิน/นับแล้ว ตรง/ขาด-เกิน. ตัดหน้าหลัก, แถบเมนูล่าง, ช่องเดือน/สาขา/โหลดใหม่, ทั้งหมด/ต้องตรวจ, แบ่งหน้า. อ่านข้อมูลด้วย GET `/api/daily-receipts` (ทั้งเดือน) และ `/api/reports/receipts-overview` (วันที่เลือก) เดิม ไม่สร้างใบรับเงิน.
- หน้าตรวจ: เปิดที่เงินสด, ช่องทางอื่นเป็นแถวข้อความแสดงทันที, การ์ดวันเป็นข้อมูลอย่างเดียว (เปลี่ยนวันจากหน้ารับเงิน), ซ่อนแถบความคืบหน้าและปุ่มช่องทางที่ไม่มียอดบนมือถือ, หลังยืนยันเงินสดไม่กระโดดไปช่องทางอื่น.
- SSD: client 57, server 344/skip 1 เดิม, build ผ่าน (`/Volumes/SSD Files/SOLAO/cashflow/runs/2026-10-11T10-40-37-910Z-41ff3d5f`). Browser Local: เลือกวัน/เดือน, เปิดสาขา, ย้อนกลับคงวันเดิม, 375px ไม่ล้น, Desktop 1280px คงเดิม. ภาพ `/Volumes/SSD Files/SOLAO/cashflow/reports/claude-mobile-cash-*.jpg`.
- Railway deployment `8cb54c12-de83-45ba-85c3-3f4d5f412344` SUCCESS; `/health` commit `8e0b394979db2a2c55ae7186018cda492e2e808b`, source SHA-256 `716b83f7a124fa1d9c435904c634ed8250a14770484553cd19a079f9bc33bb12` / 89 files ตรงกับ commit; bundle มีโค้ดใหม่, API ไม่มี token = 401.
- ข้อจำกัด: คำสถานะบนแถบวันมาจากสถานะใบรับเงินทั้งใบ ไม่ใช่เฉพาะเงินสด; หน้าแรกไม่มีตัวกรองสาขา (แสดงทุกสาขา).

## 11 ตุลาคม 2026 — Production: จัดหน้าตรวจรับเงินมือถือใหม่ + แก้หน้าขาวตอนพิมพ์

- ผู้ใช้ขอให้หน้า `?date=2026-10-01` ใช้บนมือถือดีขึ้น ทดสอบทุกปุ่ม และอนุญาตเปลี่ยนการวางหน้าได้ทั้งหมด; อนุมัติ "ดีพลอยเลย". Claude ทำต่อจากงาน Codex ที่ค้างใน branch `codex/cashflow-mobile-admin` บนฐาน Production `381a59c`. ไม่มีการเปลี่ยน server/src หรือ schema.
- แก้บั๊ก Production: `ReceiptPrintSheet` อ้าง `mobileReceipt` ที่ไม่มีใน scope ทำให้กด "พิมพ์สรุป/พิมพ์รายละเอียด" ของใบที่ปิดแล้วจอขาวทั้งแอป (ทั้งมือถือและคอม).
- มือถือแอดมิน: การ์ดวัน (สาขา/วันที่/สถานะ/ผลต่าง), ช่องทางรับเงินเป็นรายการพร้อมสถานะและแถบความคืบหน้าแทน dropdown, เปิดที่ช่องทางแรกที่ยังไม่ตรวจและเลื่อนไปช่องถัดไปหลังยืนยัน, แถบขั้นตอนของวันติดล่างจอพร้อมข้อความผิดพลาด/สำเร็จ, ส่วนเสริมใช้สไตล์เดียวกัน.
- แก้พฤติกรรม: ปุ่มยืนยันช่องทางบนมือถือกดไม่ได้เมื่อยังไม่กรอกยอดรับจริง (ช่องว่างถูกเก็บเป็น 0); ส่งกลับแก้ไขต้องมีเหตุผล; ปุ่มบันทึกยอดปรับปรุงไม่ค้าง "บันทึกแล้ว" หลังแก้ใหม่; ข้อความบันทึกสำเร็จแสดงจริง (หายเองใน 5 วินาที); ตัวนับช่องทางนับการยืนยันทั้งวัน และช่องที่ยืนยันพร้อมเหตุผลแต่เงินยังไม่เข้าแสดงสีเหลือง; ป้ายหน้าหลักเลือกวันเดียวเป็น "วันขาย"; ประวัติการแก้ไขเป็นภาษาไทยพร้อมเวลา; ปุ่มที่กำลังทำงานไม่ถูกซ่อน; ปรับยอดหลังปิดเข้าถึงได้จากปุ่มในการ์ด. Desktop คงเดิม ยกเว้นแก้พิมพ์, ข้อความ empty state, เหตุผลส่งกลับ และป้ายประวัติ.
- SSD: client 57 ผ่าน, server 344 ผ่าน/skip 1 เดิม, build ผ่าน (`/Volumes/SSD Files/SOLAO/cashflow/runs/2026-10-11T10-18-58-039Z-6a34a48a`). Browser Local ทดสอบทุกปุ่มบน QA DB `mobile_audit` (ส่ง/ส่งกลับ/ตรวจทั้งวัน/ปิด/ปรับยอดหลังปิด/แจ้งปัญหา+แนบไฟล์/พิมพ์/บันทึกรูป), 320/375px ไม่ล้น, 1280px คงเดิม. ภาพ `/Volumes/SSD Files/SOLAO/cashflow/reports/claude-mobile-redesign-*.jpg`.
- Railway deployment `eca0764f-005a-4b95-990e-f1eec30989f2` SUCCESS; `/health` commit `23de8c508e56fbaf50038c5a31922a7d9fffeeb9`, source SHA-256 `7073f8f8637dd7874cb24864c71265ce8165606d7697cf6400d423d934a45c12` / 89 files ตรงกับ commit. Bundle ที่ให้บริการมีโค้ดใหม่, API ไม่มี token ยังได้ 401. ตรวจ Production ได้เฉพาะหน้า login (ไม่ใช้ PIN จริง); manifest `/Volumes/SSD Files/SOLAO/cashflow/reports/claude-mobile-redesign-release-20261011/`.
- ข้อจำกัด: บัตร/QR/Grab บนมือถือยังยืนยันไม่ได้จนกว่าจะมี Statement/รายงาน Grab (กติกาเดิมของ server); หน้าแคชเชียร์ไม่ได้ทดสอบครบทุกปุ่ม.

## 11 ตุลาคม 2026 — Production: แอดมินมือถือแนว LINE Bill

- ผู้ใช้สั่ง “อัพเลยครับ ขอลิงค์ด้วย” หลังตรวจหน้าทดลอง; ปล่อยเฉพาะ Cashflow บนฐาน Production `dfc282a`. ไม่มีการเปลี่ยนโค้ด server/src หรือ schema.
- Railway deployment `5858d57d-1319-4d59-b4dd-9cfa8516cb8a` SUCCESS; runtime commit `381a59c3bd27266064888f2ee7a6282366d10b04`, source SHA-256 `a8b1f95f1ab6180c9d078b91532b13c92211fabf4296b612d244553c2ef32b70` / 89 files ตรงกับ committed source.
- Full SSD release checks: server344 ผ่าน/skip1 เดิม, client57 ผ่าน, build ผ่าน. Protected read-only DB comparison หลังปล่อย: schema ไม่เปลี่ยน, 11 ตารางข้อมูลเงินไม่เปลี่ยน, day1 summary ตรง; unauthorized overview ยังคง401.
- Production browser: named Admin login, มือถือ389px ไม่ล้น, หน้าหลัก/รับเงินสองเมนู, วันที่1ทุกสาขา, เปลี่ยนปฏิทิน1→2→1 และเปิดรายละเอียดรับเงิน. การบันทึกเงินทดสอบใน Local QA แยกตามรายการด้านล่าง.
- หลักฐาน release: `/Volumes/SSD Files/SOLAO/cashflow/reports/mobile-release-2026-10-11T07-57-12.414Z`; test log `/Volumes/SSD Files/SOLAO/cashflow/runs/2026-10-11T07-57-29-577Z-de3c5417/reports/command.log`. ลิงก์ https://general-cashflow-production.up.railway.app/?date=2026-10-01 .
- เหลือเมนูมือถือ หน้าหลัก/รับเงิน; เลือกช่องทางจากคิว ดูหลักฐานภาพ/PDF แล้วกรอกหรือยืนยันทีละช่องทาง พร้อมปุ่มหลักด้านล่าง. คงปฏิทิน วัน สาขา ยอด unknown และ API เดิม.
- พับปัญหา/ประวัติ/วิธีคำนวณ; เพิ่มกล่องยืนยันและกรอกเหตุผลในหน้าแทน native prompt; แก้เปิดไฟล์ปัญหาและการส่งยอดใหม่ให้ใช้ acknowledgement เดิมครบถ้วน. Desktop/cashier ยังคงช่องทางใช้งานเดิม.
- Client57 ผ่านและ build ผ่าน; server344 ผ่าน/skip1 เดิม. Browser Local ตรวจกรอก/สลับช่องทาง/บันทึก/โหลดใหม่บน QA DB แยก, ภาพ/PDF, ปฏิทินและสองสาขา, viewport320/390 ไม่ล้น.
- สำเนาข้อมูลจริง 1 ต.ค. มี 2 สาขาและไฟล์เดิม12ไฟล์ตรง; ไม่นำข้อมูล QA ขึ้น Production. รายงาน `/Volumes/SSD Files/SOLAO/cashflow/runs/2026-10-11T06-29-29-574Z-eb5fc064/reports/line-bill-design-review-20261011.md`. บันทึก deployment/hash หลังปล่อย; งานนำเข้า Statement/พิมพ์ครบทุกแบบยังไม่รวมในการตรวจนี้.

## 11 ตุลาคม 2026 — Local: ข้อมูลจริงวันขาย 1 ตุลาคม ทุกสาขาในหน้าทดลองมือถือ

- ตามคำขอผู้ใช้ ใช้ existing overview loader อ่าน Production ด้วย REPEATABLE READ / READ ONLY transaction ครั้งเดียว แล้วบันทึก snapshot เฉพาะวันที่ 2026-10-01 ทุกสาขาบน SSD. ไม่เปิด server startup, ไม่ refresh POS, ไม่แก้ข้อมูล Production.
- Snapshot ได้ 2 วัน–สาขา; คง unknown เป็น null. Local preview พอร์ต 5289 อ่าน snapshot เท่านั้น ไม่มี upstream connection/credential; ปิด mutation และยังไม่สำเนาภาพหลักฐาน.
- UI รองรับ optional `preview_snapshot` เพื่อแสดงวันที่จริงแทนเดือน, ป้ายสำเนาอ่านอย่างเดียว และปิดปุ่มแก้ไข/ไฟล์ที่ไม่ได้สำเนา. หน้าใช้งานจริงที่ไม่ส่ง metadata นี้คงพฤติกรรมเดิม.
- SSD tests 56 ผ่าน, build ผ่าน; ตรวจ API เทียบ rows/summary กับ snapshot, filter แต่ละสาขาเก็บ null, ปิด local writes (405), browser แสดงวันที่/ยอดทั้งสองสาขาถูกต้อง. แก้กรอบ `/phone` ให้แสดงเต็มความสูง.
- หลักฐานและ manifest: `/Volumes/SSD Files/SOLAO/cashflow/previews/mobile-real-2026-10-01/`; รูป `mobile-admin-real-day.jpg`. Snapshot เป็นสำเนารายงาน ไม่ใช่ full DB backup. Local เท่านั้น ยังไม่ push/deploy.

## 11 ตุลาคม 2026 — Local: หน้าแอดมินมือถือแบบปุ่มน้อย

- Branch `codex/cashflow-mobile-admin` จาก `cashflow/production-base` (`fec9d4a`; health Production ยืนยัน source `dfc282a` ก่อนเริ่ม). ยังไม่ push/deploy.
- เพิ่มหน้าหลักมือถือ ยอดรับยืนยัน งานต้องตรวจ การ์ดรับเงินที่ขยายรายละเอียด/หลักฐานได้ และแถบล่าง 4 เมนู. รวมเครื่องมือเดิมในเพิ่มเติม; ใช้ GET receipts-overview เดิม ไม่มี schema/server/auth change.
- Admin จอไม่เกิน 760px เริ่มที่หน้าหลัก; Desktop/แคชเชียร์คงเมนูเดิม. เลือกวันที่บนมือถือแทนปฏิทินเต็ม; รักษาตัวกรองระหว่างเปิดตรวจและกลับรายการ. คง unsaved-note guard และ audited actions เดิม.
- เดือนปัจจุบันแสดงถึงวันไทยปัจจุบัน ไม่เอาวันอนาคตขึ้นก่อน; ยอด unknown แสดง —; ระบุวัน–สาขาและจำนวนอาจซ้ำกัน. โหลดผิดพลาดมี retry และไม่แสดงยอดเก่า.
- SSD client tests 56 ผ่าน + build ผ่าน (Vite chunk-size warning เดิม); browser fixture ตรวจ 320/390/430px ไม่ล้นแนวนอน, Desktop 1280px ใช้ nav เดิม, การ์ด/ตัวกรอง/แบ่งหน้า/empty/error/retry/ทางกลับ/logout.
- หลักฐาน `/Volumes/SSD Files/SOLAO/cashflow/reports/mobile-admin-review.md` และภาพ mobile-admin-home.jpg / mobile-admin-receipts.jpg. Preview ใช้ข้อมูลสมมติ ปิดการบันทึก ไม่มีข้อมูลจริง. ยังต้องตรวจ authenticated Production flows หลังอนุมัติ release.

## 11 ตุลาคม 2026 — Production: กฎแนะนำย้ายเดือนตามสมุดรับจ่าย (Google Sheets)

- ผู้ใช้สั่ง "เปลี่ยนให้ตรงกับ Google ชีตเลยครับ ใช้หลักเกณฑ์ใน Google ชีตเป็นหลัก"; deployment `19f4b2ca-7643-48d2-af71-dbd5e0067e77` SUCCESS จาก `dfc282a` บนฐาน `4ba1912`/deployment `9c78df15` (redesign จากแชตอื่น)
- กฎใหม่: ค่าน้ำค่าไฟจ่ายวันที่ 1–7 → เดือนก่อน (หลังวันที่ 7 อยู่เดือนที่จ่าย); ซัพเครดิตและบิลรวมจ่ายซัพ "ชุดรวม … ≥5 สลิป" จ่ายวันที่ 1–15 (ไม่ใช่เงินสด) → เดือนก่อน เพราะสมุดลงซัพรอบ 1–15 วันที่ 15 และรอบ 16–31 วันที่ 31 ของเดือนรับของ
- เหตุผลจากการเทียบ ส.ค. 2569: กฎเดิมย้ายค่าไฟสันกำแพง 48,863.05 (จ่าย 9 ส.ค.) ไป ก.ค. ผิดจากสมุด และไม่จับบิลรวม 6 ส.ค. 516,081.76 (ซัพ ก.ค. รอบ 16–31 ในสมุด 522,206.31); จำลองกฎใหม่: สันกำแพงต่างจากสมุด ~23k, คันคลองที่เหลือส่วนใหญ่คือซัพรอบ 1–15 ส.ค. 406,088 ในรอบ LINE 20 ส.ค. ที่ยังไม่ปิด
- SSD tests: server 344 ผ่าน/skip 1 (ปรับ expectation ช่วงวันเดิมตามคำสั่ง), client 54, build ผ่าน; หลังปล่อย /health commit ตรง, /api/pnl/report ไม่มี token = 401; รายงาน `/Volumes/SSD Files/SOLAO/market-order-system/reports/pnl-v0/aug-2569-gap-review-20261011.md`

## 11 ตุลาคม 2026 — Production: แนะนำเดือนอัตโนมัติ (A) + หมวดภาษี (B) + ประกันสังคม HRMS (C)

- ผู้ใช้อนุมัติ "ดีพลอยเลยครับ"; deployment `cb333e87-c09f-4d40-aba9-aa0ca58a859a` SUCCESS จาก `bb42d93` (branch `cashflow/pnl-month-tax-sso`: 9935152 A/B, 8837eef C cherry-pick จาก cf2e72d, c78f237 + bb42d93 Claude แก้กฎภาษี/เงินสด/ค่าสาธารณูปโภค) บนฐาน `26b3270`/deployment `bddcdc2f`
- ที่มา: ตรวจ ส.ค. 2569 เทียบสมุดรับจ่ายพบหลุด ~932k (`/Volumes/SSD Files/SOLAO/market-order-system/reports/pnl-v0/aug-2569-gap-review-20261011.md`)
- หลังปล่อย: `/health` commit `bb42d935…`, source_sha256 `9e5467da…` (84 ไฟล์); `/api/pnl/credit-suppliers`, `/api/pnl/report`, POST `/api/pnl/items/period-month/bulk` ไม่มี token = 401; bundle มี "กำไรหลังภาษี", "ย้ายทั้งหมดที่เลือก", "ส่วนนายจ้างสมทบ"; startup ไม่มี error (migrate pnl_seed_versions, pnl_credit_suppliers, pnl_categories.pnl_group, seed ซัพเครดิต 27 + กฎภาษี)
- ก่อนปล่อย Claude ทดสอบ MySQL 8.4 tmpfs + LINE preview + HRMS จำลอง: แนะนำ 13 รายการ 681,462.98, bulk/audit ถูกต้อง, ยอดสองเดือนคงเดิม, TAX แยกแถว, SSO 2,225+2,225; SSD tests server 341/skip 1, client 51, build ผ่าน
- ไม่ได้ login Admin Production; ผู้ใช้กดยืนยันย้ายเดือนเอง ส่วน กยศ. 960 ถูกจัดเป็น TAX ตามกฎสรรพากร ผู้ใช้อาจเปลี่ยนเป็น STAFF

## 11 ตุลาคม 2026 — Local: แนะนำย้ายเดือนและแยกหมวดภาษี (A/B)

- เพิ่มทะเบียนซัพเครดิต 28 คำค้น พร้อม API admin/audit และ UI เพิ่ม/ลบ/เมนูร้าน; seed version ครั้งเดียวไม่เติมรายการที่คนลบกลับมา. แนะนำเดือนตามข้อความก่อน ซัพเครดิตวันที่ 1–10 และค่าสาธารณูปโภควันที่ 1–15 พร้อมเหตุผล; ไม่แนะนำรายการไม่นับหรือมี period override. คนต้องกดยืนยันเสมอ.
- เพิ่มย้ายเดือนหลายรายการ (สูงสุด 200) ใช้ validation/override/audit เดิมใน transaction เดียว ล้มเหลวรายการเดียว rollback ทั้งชุด. คงหมวด/excluded/note.
- เพิ่ม TAX/pnl_group และกฎภาษี priority50 แบบ seed ครั้งเดียว; แยก opex/operating_profit/tax/net_profit_after_tax ทั้งเดือน/matched/สาขา. net_profit เป็น alias หลังภาษี; manual/recurring ใช้ TAX ได้. UI แสดงก่อนและหลังภาษี.
- Full SSD: server334 ผ่าน + skip1 เดิม, client51 ผ่าน, build ผ่าน. UI fixture 1440/1024/768/390 ไม่มี page horizontal overflow, visible text >=12px, inputs มี labels; bulk selection/create/delete/menu ผ่าน. Log/ภาพ/ผลตรวจและ commit ใน `/Volumes/SSD Files/SOLAO/market-order-system/reports/pnl-v0/month-tax-handoff.md`.
- ทำเฉพาะ A/B ไม่แก้ hrms.js/ไม่ทำ C; ไม่อ่านหรือเขียน Production, ไม่ push/deploy. รอ Claude ตรวจ MySQL 8.4 tmpfs และรวมงาน C จาก cashflow/pnl-hrms-sso. npm vulnerability warnings และ Vite chunk warning เดิมยังคงอยู่.
## 2026-10-11 — Local: ประกันสังคมจาก HRMS (หัวข้อ C)

- รวมส่วนพนักงานที่หักไว้และนายจ้างสมทบจำนวนเท่ากันจาก payroll LOCKED ต่อสาขา ใน STAFF/เดือน payroll. Field ขาด → missing/ยอด null และไม่นับประกันสังคมทั้งรอบ; UI เตือนและแสดงสองส่วนกับหมายเหตุยอดนำส่ง.
- ขยาย overlap LINE/manual ด้วย ประกันสังคม|สปส; เทสต์ต่อสาขา/buckets/cents/zero/missing/unlocked/overlap. ไม่แก้ HRMS source/schema หรือคำนวณ A/B; ไม่มี push/deploy. ผลตรวจและหลักฐานอยู่ SSD reports/pnl-v0/hrms-sso-handoff.md.

## 11 ตุลาคม 2026 — Production: รายจ่ายประจำยอดคงที่ + ปรับ UX หน้ากำไรขาดทุน

- ผู้ใช้สั่ง "ทำให้ครบเลยครับ ให้คุณตรวจงาน และอย่าลืมตรวจ ux ui"; deployment `bddcdc2f-a209-4ac5-8257-736694b0348b` SUCCESS จาก `9b9ba77` (branch `cashflow/pnl-recurring` = 304d8af รายจ่ายประจำ + e48c629 UX + 9b9ba77 หัวคอลัมน์) บนฐาน `193548a`/deployment `194febf6`; ตั้ง `CASHFLOW_BUILD_COMMIT` ก่อน upload จาก root ของ worktree
- หลังปล่อย: `/health` ready, commit `9b9ba77…`, source_sha256 `42d1ff86…` (84 ไฟล์); `/api/pnl/recurring` ไม่มี token = 401; bundle มีฟอร์มรายจ่ายประจำ; startup ไม่มี error (migrate pnl_recurring_* ผ่าน)
- Claude ตรวจก่อนปล่อยกับ MySQL 8.4 tmpfs + LINE Bill preview + POS ก.ย. จริง: create/skip/version/stop/STAFF reject/ช่วงเดือนผิด, ยอดรายเดือน ก.ค.–ม.ค. ถูกต้อง, audit int; UX ที่ 1024/390: หน้ายาวลดจาก 19,281 เป็น 4,933px, รอจัดหมวดเรียงยอด 15 แถว+ค้นหา, ตารางชิดขวา/≈ เฉลี่ย/ยุบหมวด 0, ไม่มี horizontal scroll; หลักฐาน `/Volumes/SSD Files/SOLAO/market-order-system/reports/pnl-v0/claude-e2e-review-20261010.md`
- ไม่ได้ login Admin Production (ไม่ใช้ PIN จริงของผู้ใช้); ผู้ใช้ตั้งรายจ่ายประจำจริงเอง

## 2026-10-11 — Local: P&L UX review fixes

- Reorder P&L into totals/completeness/statement, actionable categorization, movement/exclusion, recurring/manual expenses, rules and collapsed source details. Source summaries retain totals, connection state and critical warnings.
- Sort uncategorized items by amount, search supplier/description, show 15 initially, and expose all items on demand. Compact desktop rows, mobile cards, accessible action disclosures and inline suggested-month actions preserve existing override payloads.
- Right-align tabular amounts, group all-zero categories, hide all-zero special branch columns, emphasize profit totals and sign colors, and annotate monthly prorated contributions with ≈. Recurring cards show full-month and counted-mode values; server calculations remain unchanged.
- Verified on SSD with a 63-item fictional fixture at 1440/1024/768/390px, existing server/client suites, new presentation helper tests and client build. Full evidence and commit: `/Volumes/SSD Files/SOLAO/market-order-system/reports/pnl-v0/pnl-ux-fix-handoff.md`.
- Local only; no push/deploy or Production access.

# ประวัติ General Cashflow

## 2026-10-10 — รายจ่ายประจำยอดคงที่สำหรับ P&L (Local)

- เพิ่ม schema/API/admin UI รายจ่ายประจำ ตั้งครั้งเดียว นับอัตโนมัติทุกเดือน; แก้แบบมีผลตั้งแต่เดือน/ประวัติเวอร์ชัน/หยุด/ข้ามพร้อมเหตุผลและ audit. STAFF ปฏิเสธและใช้ decision guard เดิม.
- รวมค่าใช้จ่าย/COGS/สาขา/ส่วนกลางใน report พร้อม matched proration ตามวันเหมือน manual; เตือน LINE ยอดใกล้กัน ±5% โดยไม่หักเอง. HRMS/POS fallback/ค่าธรรมเนียมคงเดิม.
- Full SSD: server327 pass + skip1 เดิม, client48 pass, build ผ่าน; browser fixture 768px/form/loading/history ผ่าน. รายงาน `/Volumes/SSD Files/SOLAO/market-order-system/reports/pnl-v0/recurring-expenses-handoff.md` พร้อม path log และภาพ.
- Local เท่านั้น ไม่มี push/deploy/Production writes; Claude ตรวจ MySQL 8.4 tmpfs ต่อ. npm dependency vulnerabilities และ Vite chunk warning เดิมยังคงอยู่.

## 2026-10-10 — Production: HRMS ยอดจ่ายจริง + ทิป + POS + ค่าธรรมเนียม

- ผู้ใช้อนุมัติตั้งค่าเชื่อมและ deploy; integration จาก source Production 4c0f1d9 ของ deployment 7d7fce05 คง cashier issue UI แล้ว merge POS/HRMS scope ไม่รวม source dirty อื่น
- HRMS GET-only net LOCKED + APPROVED advance principal + FINALIZED separate tips; ส.ค. 1,084,636 ก.ย. 990,457 ต.ค.ร่างจึง 0 ตามคำยืนยันเจ้าของว่าจ่ายครบ; ตรวจ IDs/ยอดรวมทุกแหล่ง ไม่บวกดอกเบี้ย/หักคืน/ทิป INFO ซ้ำ
- Production audited overrides: #2283 โอนระหว่างบัญชีบริษัท 330,000 ไม่นับซ้ำ; #1299 2,520 + #1374 เงินสด 360 นอก HRMS นับเพิ่ม STAFF พร้อมเหตุผลและประวัติ คง LINE ต้นฉบับและ HRMS ทั้งหมด; #1862 กระดาษการตลาด740 จัด MARKETING และ #1061 ค่าเดินทาง Grab1,500 จัด TRANSPORT จากข้อความต้นทาง ไม่ซ้ำ platform fees
- ค่าธรรมเนียม ส.ค.124,167.37 ก.ย.61,634.84 จาก CLOSED receipts; ใช้ batch allocation ครั้งเดียว และการตลาดรวมใน gross-to-net ไม่บวกซ้ำ ไม่มี schema migration
- เพิ่ม /health source SHA256 จาก runtime source จริง และ build commit argument สำหรับ CLI deployment; JWT ปกติ 90 วันเก็บเฉพาะ server secret ต้องต่ออายุก่อนหมดอายุ
- หลักฐาน read-only/audit ที่ SSD reports/pnl-v0/production-*.json (private files permission600), full SSD server318 pass/1 skip เดิม + client48 pass + Vite build ผ่าน: /Volumes/SSD Files/SOLAO/market-order-system/runs/2026-10-10T05-42-16-732Z-82159604/reports/command.log; deployment verification บันทึกตาม release ด้านล่าง

- Deployment สุดท้าย `194febf6-f412-4d60-8889-49ca0362a23e` SUCCESS, source `af749b6b0c5305e9a275cda087fd64f649bdb81f`; รอบแรก `d2d6ee7f` SUCCESS แล้วแทนด้วยรอบสุดท้ายเพื่อให้ Docker ใช้ Git commit ก่อน CLI fallback เมื่อมี Git metadata
- `/health` ready/commit ตรง และ source_sha256 `3fea60805a00bddfa33f5158e8386bc572a28927dfd9934aa81a6f75cec17bf4` ตรง 82 source files กับ worktree; report ไม่มี auth ตอบ401; API ส.ค.–ต.ค. + branch filter KK511,758/SK357,329 ผ่าน, Browser Admin โม แสดง ส.ค.1,084,636/ก.ย.990,457 และตัด330,000 จริง
- เปรียบเทียบ HRMS LOCKED ส.ค./ก.ย.และ approved advance payloads ไม่เปลี่ยน, payroll financial fields ต.ค.ไม่เปลี่ยน (attendance/freshness ต.ค.รับ scan ใหม่จาก live usage); P&L LINE378/manual0 คงเดิม, overrides5รายการตาม audit. Native startup repair เดิมเขียน timestamp/attachment และ audit94รายการ ทำให้ full receipt/line/reconciliation hashes เปลี่ยน; ตรวจ gross/status ของใบรับเงินและ fee allocations ในขอบเขต ส.ค.–ต.ค.ไม่เปลี่ยน ไม่อ้างว่าทุกคอลัมน์ทั่วฐาน byte-identical
- หลักฐาน `/Volumes/SSD Files/SOLAO/market-order-system/reports/pnl-v0/production-pnl-verification-summary.json`, production-branch-verification.json, hrms-protected-deltas.json และ production-startup-audit-private.json. JWT หมดอายุ 8 ม.ค.2570 12:35 ICT ต้องต่ออายุก่อนวันนั้น; เมื่อ token/upstreamเสีย UI แสดง incomplete
- POS ส่วนเสริมไม่มีวันที่ต้องใช้ในข้อมูล Production ปัจจุบัน (มีใบรับเงินทุกวันแล้ว แม้บางวันยังไม่ CLOSED). ไม่แสดงยอด POS ที่ไม่เกิดขึ้นว่าเป็นรายรับใหม่. ทิป ก.ย./ต.ค.ยัง DRAFT ไม่นับ; post-payment corrections ปัจจุบัน0 และยังไม่ import โดยอัตโนมัติ. คำเตือนค่าแรง LINE2,880 ส.ค.เป็นความเสี่ยงแบบกว้าง; ตรวจแล้วเป็นค่าแรงนอก HRMS ตามหลักฐาน/คำยืนยันเจ้าของ

## 2026-10-10 — Local: เสริมรายรับ POS สำหรับวันที่ไม่มีใบรับเงิน

- ตามตัวเลือกที่ผู้ใช้อนุมัติ เพิ่ม read-only POS fallback เฉพาะวันก่อนวันนี้ที่ไม่มี daily_receipts; ใบรับเงินทุกสถานะ/ยอดศูนย์ชนะเสมอ ไม่สร้างหรือแก้ใบรับเงิน
- แยกยอดใบรับเงิน/POS ส่วนเสริม พร้อมวันที่/สถานะ และความครบของใบรับเงินที่ยังไม่ปิด; matched mode ยอมรับ POS + LINE ปิดโดยไม่อ้างว่าตรวจใบรับเงินแล้ว
- ป้องกันนับซ้ำ/ต่างเดือน/วันปัจจุบัน/ต่างสาขา; POS error timeout20s หรือไม่มี mapping แสดงคำเตือน ไม่เติมศูนย์ ไม่เปิดเผย upstream error
- SSD full server311 pass/1 skip เดิม, client48/build ผ่าน. Log: /Volumes/SSD Files/SOLAO/market-order-system/runs/2026-10-10T01-47-47-919Z-d2b64d42/reports/command.log
- Browser component กับ API fixture สมมติ: matched/month/drill-down/POS fail ผ่าน และ 768px scrollWidth=768; ภาพอยู่ reports/pnl-v0/.playwright-cli/ บน SSD ไม่ใช่ Production UI
- รายงาน /Volumes/SSD Files/SOLAO/market-order-system/reports/pnl-v0/pos-fallback-20261010-handoff.md; ไม่มี migration/new env/Production writes/push/deploy รอ Claude ตรวจและผู้ใช้อนุมัติปล่อย


## 10 ตุลาคม 2026 — Production: หน้ากำไรขาดทุน P&L v0

- สถานะ: Production ตามอนุมัติผู้ใช้ “ดีพลอยได้เลยครับ”; deployment `b04bfda1-553f-4915-9600-7a45f2ab060a` SUCCESS จาก source commit `61a032e` (branch `cashflow/pnl-v0` บนฐาน `d1d7fdb` = deployment เดิม `55b6cf9a`)
- ความพยายามแรก `a386ccac` FAILED ตอน build เพราะอัปโหลดด้วย `--path-as-root` จากโฟลเดอร์ general-cashflow ขณะที่ service ตั้ง root directory = `general-cashflow`; ไม่มีผลกับ runtime เดิม แก้โดยอัปโหลดจาก root ของ worktree
- env ใหม่: `PNL_LINE_BILL_BASE_URL`, `PNL_LINE_BILL_EXPORT_TOKEN` (ค่าเดียวกับ token export ของ LINE Bill), `PNL_LINE_GROUP_BRANCH_MAP` (สันกำแพง→SK, คันคลอง→KK) ตั้งด้วย `--skip-deploys` ก่อน upload
- ตรวจหลังปล่อย: `/health` ready, `/api/pnl/report` ไม่มี token ตอบ 401, client bundle มีหน้า P&L, server เริ่มทำงานหลัง migrate ตาราง pnl_* โดยไม่มี error; Claude ไม่ได้ login Admin Production (ไม่ใช้ PIN จริงของผู้ใช้) ผู้ใช้เป็นผู้กดดึงรายจ่ายครั้งแรก
- ก่อนปล่อย Claude ตรวจ E2E กับ MySQL 8.4 จริง + LINE Bill งาน A + ยอด POS ก.ย. จริง: `/Volumes/SSD Files/SOLAO/market-order-system/reports/pnl-v0/claude-e2e-review-20261010.md`
- ค้าง: ผู้ใช้ดึงรายจ่าย ส.ค.–ต.ค., ย้ายบิลสรุปเจ้าหนี้ ส.ค. (467,281.73) ไปเดือน ส.ค., กรอกรายจ่ายที่ไม่ผ่าน LINE (เงินเดือน ค่าเช่า ฯลฯ)

## 10 ตุลาคม 2026 — P&L v0 fix2 (G1 ย้ายเดือนรับรู้รายจ่าย LINE, Local)

- เพิ่ม period_month DATE NULL ทั้ง DDL และ information_schema ensure column ที่รันซ้ำได้. Override รับ YYYY-MM/null, ย้อนหลังได้ไม่เกิน 3 เดือน, ห้ามเดือนอนาคต, เดือนเดียวกับวันจ่ายเก็บ NULL; audit ใช้ item ID integer และรักษาหมวด/การไม่นับเดิม.
- Report โหลดรายการตามวันที่พร้อมรายการย้ายเข้าที่รอบปิดแล้ว และ overrides ครบทั้งสองกลุ่ม. ทั้งเดือนนับเต็มในเดือนปลายทาง; matched เฉลี่ยรายการย้ายเข้าตามวันครบของสาขา/วันเดือน ปัด cents ต่อรายการ และตัดไม่ระบุสาขา. เพิ่ม moved_in/moved_out พร้อมรายการ ยอดเต็ม และยอดหลังตัดไม่นับ.
- คำแนะนำชื่อเดือนไทยเต็ม/ย่อ + ปี พ.ศ. หรือไม่มีปี เป็น pure function และ suggested_period_month เท่านั้น. UI ต้องกดเอง มีช่องเดือน/ย้ายเดือนทั้งรอจัดหมวดและ drill-down, กล่องย้ายเข้า/ออก, วันจ่ายจริง, ย้ายกลับ พร้อมจัดหมวด/ไม่นับได้ตามเดิม; เดือนแสดงไทย + พ.ศ.
- Full SSD suite: server 306 ผ่าน / 1 skip เดิม (opt-in DB), client 48 ผ่าน, Vite build ผ่าน. รวม invariant ยอดสองเดือนคงเดิม และต้นทางลดเท่าปลายทางเพิ่ม. ไม่สร้าง MySQL บน Mac ไม่ push/deploy.
- Log `/Volumes/SSD Files/SOLAO/market-order-system/runs/2026-10-10T01-07-17-615Z-e4225fe8/reports/command.log`; handoff `/Volumes/SSD Files/SOLAO/market-order-system/reports/pnl-v0/cashflow-pnl-v0-fix2-handoff.md`. รอ Claude ตรวจ MySQL 8 จริงและ browser/integration; ไม่มีการย้ายบิลจริงในงานนี้.

## 10 ตุลาคม 2026 — P&L v0 fix1 ตาม Claude (F1–F6, Local)

- F1–F2: override audit ใช้ expense item ID; rule audit อ่าน ID หลัง upsert, stable_key อยู่ payload. ทุก mutation มี fake audit ตรวจ integer/null. Public error เฉพาะ pnlError; unexpected error ตอบ PNL_REQUEST_FAILED และ log ข้อความปลอดข้อมูลลับ; permission ยังคง 403.
- F3–F4: ดึงล่าสุดแสดง UTC DATETIME เป็นเวลาไทยตาม Cashflow. UI เริ่มที่เฉพาะวันที่ข้อมูลครบ; POS CLOSED/LINE ปิดรอบตรงกันต่อสาขา, manual เฉลี่ยรายเดือนด้วย cents, ส่วนกลางใช้วันที่ทุกสาขาครบ, ไม่รวมไม่ระบุสาขาพร้อมแสดงยอด. โหมดทั้งเดือนเตือนกำไรสูงเกินจริงเมื่อมีรายรับ CLOSED แต่รายจ่ายไม่ครบ. กล่องจัดหมวด/รายการยังแสดงทั้งเดือน.
- F5: เพิ่ม TRANSPORT/ADMIN และกฎตั้งต้น normalized 14 กฎเมื่อสร้าง rules table ครั้งแรกเท่านั้น; created_by NULL แสดงระบบ พร้อม ALTER MODIFY ที่รันซ้ำได้. ลบกฎแล้ว migrate ซ้ำไม่เติมกลับ.
- F6: vendor frozen consumer/fixtures 20 assets byte-identical กับ manifest รอบก่อนพร้อม provenance, เปลี่ยนเฉพาะ path ของเทสต์เดิมและเลิกใช้ helper เตรียม dependency.
- Full SSD command ตรงตามผู้ใช้ ไม่มี prepare: server 299 ผ่าน / 1 skip เดิม (opt-in DB), client 47 ผ่าน, Vite build ผ่าน. ไม่สร้าง MySQL บน Mac ไม่ push/deploy.
- Log `/Volumes/SSD Files/SOLAO/market-order-system/runs/2026-10-09T19-33-38-665Z-199998f5/reports/command.log`; handoff `/Volumes/SSD Files/SOLAO/market-order-system/reports/pnl-v0/cashflow-pnl-v0-fix1-handoff.md`. รอบแรกพบ permission error 500 และแก้จน rerun ผ่าน; Claude ต้องตรวจ fix1 กับ MySQL 8.4/LINE preview/POS จริงอีกครั้ง.

## 10 ตุลาคม 2026 — กำไรขาดทุนเบื้องต้น v0 (B1–B7)

- สถานะ Local เท่านั้นใน `cashflow/pnl-v0`; เพิ่ม schema/cache sync/report/API Admin และหน้ากำไรขาดทุนภาษาไทย ไม่ push/deploy/ต่อ Production.
- ยึด export v2 งาน A: list fingerprint แยก snapshot fingerprint, dedupe บิลครั้งเดียว, counts คืนเงิน/เงินเข้าไม่นับยอด, รองรับ payments_without_bill; override/rules/manual ไม่ถูกลบโดย sync.
- การคำนวณใช้ integer cents, แยกไม่ระบุสาขา/ส่วนกลาง และความครบถึงเมื่อวานเวลาไทย; mutation มี audit และคง decision reason flow เดิม.
- ผล full SSD suite: server 294 ผ่าน / 1 skip เดิม (opt-in DB), client 45 ผ่าน, Vite build ผ่าน. Pure functions + fake query/fetch ไม่สร้าง MySQL. Browser fixture 768px ไม่มี horizontal scroll ทั้งหน้า, negative แดง, category rule payload และ copy previous month ไม่บันทึกอัตโนมัติผ่านการสังเกต.
- Log `/Volumes/SSD Files/SOLAO/market-order-system/runs/2026-10-09T19-11-28-110Z-924f1d0e/reports/command.log`; รายงาน `/Volumes/SSD Files/SOLAO/market-order-system/reports/pnl-v0/cashflow-pnl-v0-handoff.md`.
- ข้อจำกัด: worktree ฐานไม่มี frozen accounting test dependencies; copy 20 ไฟล์แบบ read-only ลง SSD snapshot พร้อม hashes ก่อน full test ไม่แก้ต้นฉบับ. Schema ยังไม่ทดสอบกับ MySQL จริง; รอ Claude ตรวจ integration และ preview snapshot จริงก่อน release.

## 9 ตุลาคม 2026 — เพิ่มผู้ใช้งาน Admin เพ็ญและจุ๋ม

- เพิ่ม เพ็ญ (`admin_pen`) และ จุ๋ม (`admin_jum`) ในตัวเลือก Admin และ allowlist ฝั่ง server โดยใช้การตรวจ PIN 6 หลักเดิม; บัญชีแยกถูกสร้างเมื่อเข้าสู่ระบบสำเร็จครั้งแรก ไม่ต้องเปลี่ยน schema.
- สถานะ: Production ตามอนุมัติผู้ใช้; deployment `55b6cf9a-3863-4bfd-8b1a-85bbbbc17ba8` SUCCESS จาก source commit `dc8f956` ผ่าน branch รวม `cashflow/integration-20261009-admin-pen-jum`.
- ผลทดสอบบน SSD: auth/domain 4/4, client 44/44 และ Vite build ผ่าน; browser แสดงรายชื่อครบห้าคน เลือกทั้งสองชื่อเปิดช่อง PIN ได้ และเปลี่ยนชื่อแล้วล้าง PIN เดิม.
- หลักฐาน: `/Volumes/SSD Files/SOLAO/cashflow/runs/2026-10-09T08-08-38-333Z-bfc4cc46/reports/command.log`; รายงาน `/Volumes/SSD Files/SOLAO/cashflow/reports/admin-pen-jum-local-20261009.md`; ภาพ `/Volumes/SSD Files/SOLAO/cashflow/reports/admin-pen-jum-local-20261009.jpg`.
- ตรวจ Production: `/health` ready, หน้าเลือกผู้ใช้งานมีครบห้าชื่อ, เพ็ญ/จุ๋มเข้าได้ด้วย PIN เดิมและ `/auth/me` คืนตัวตน Admin แยกกัน; PIN ผิด/ไม่กรอกถูกปฏิเสธ 401. หลักฐาน `/Volumes/SSD Files/SOLAO/cashflow/reports/admin-pen-jum-production-20261009.json` และภาพชื่อเดียวกัน `.jpg`.
- ตรวจฐานก่อน release: deployment เดิม `630c9563` ยังเป็นตัวออนไลน์ล่าสุด ตรง release `066d515` ที่มีรายงาน runtime hash ยืนยันไว้; diff executable source มีเพียงสองรายการรายชื่อ. Upload จาก canonical worktree โดย service root เป็น `general-cashflow`, ไม่ใช้ SSD simulation deploy; Railway staged changes 11 รายการของงานอื่นคงเดิม.
- ข้อจำกัด: `/health` รายงาน commit `unknown` สำหรับ CLI upload จึงอ้าง source commit, deployment id/message, image digest และผลตรวจพฤติกรรมจริง; ไม่ได้อ้างว่าอ่าน runtime hash ใหม่หรือเทียบข้อมูลรับจ่ายทั้งหมด.

## 7 ตุลาคม 2026 — token อ่านแยกสำหรับ Business MCP

- เพิ่ม `CASHFLOW_DOT_EXTRA_TOKENS_JSON` ให้ endpoint reconciliation ตรวจ token hash และสิทธิ์สาขา/วันหมดอายุแยกกัน โดยไม่เปลี่ยน token เดิมและยังอ่านอย่างเดียว.
- สถานะ: Local ยังไม่ deploy Production.
- ผลทดสอบ: `dotReconciliation.test.js` ผ่านบน SSD 22/22 รวม token ใหม่/เดิม, สิทธิ์สาขา, GET-only และข้อมูลที่ไม่รู้ต้องคง null.
- หลักฐาน: `/Volumes/SSD Files/SOLAO/cashflow/runs/2026-10-07T14-37-44-802Z-941486ea/source` และรายงาน `/Volumes/SSD Files/SOLAO/market-order-system/reports/business-mcp-local-2026-10-07.md`.
- ค้าง: ตั้ง token ใหม่ใน secret store, ผูก Gateway, ตรวจ live ครบ และขออนุมัติ deploy.

### Local — 10 ต.ค. 2026 เงินจ่ายพนักงาน HRMS และค่าธรรมเนียม

- เจ้าของยืนยันว่า HRMS ถือว่าจ่ายครบ: เพิ่มตัวอ่าน GET เงินเดือนสุทธิรอบ LOCKED + เงินต้นเบิกกลางเดือน APPROVED; ไม่บวกดอกเบี้ย/ยอดหักคืนซ้ำ และไม่แก้ข้อมูล HRMS.
- แยกสาขาผลิต/ส่วนกลาง คืนเฉพาะยอดรวม ปกปิดข้อมูลรายคน; เตือนเชื่อมไม่ได้/สาขาไม่ตรง/ค่าแรง LINE หรือกรอกเองที่อาจซ้ำ. เงินเดือนใช้เดือนรอบเพราะไม่มีวันที่โอนทั้งรอบ; matched เก็บยอด HRMS เต็มพร้อมคำเตือน.
- รวมค่าธรรมเนียมและการตลาดจากใบรับเงิน CLOSED ครั้งเดียว; ชำระเป็นชุดใช้ allocated fee ต่อวัน. รายการอื่นในใบรับเงินยังไม่เหมารวมเป็นรายจ่ายเงินสด.
- ทดสอบ SSD: server 316 ผ่าน + 1 skip เดิม, client 48 ผ่าน, build ผ่าน (มีคำเตือน bundle ขนาดเดิม); browser สมมติตรวจยอด 12,000 + 3,000 = 15,000, ค่า fee, หมวดค่าแรง และ upstream failure.
- หลักฐาน: /Volumes/SSD Files/SOLAO/market-order-system/reports/pnl-v0/hrms-paid-expenses-20261010-handoff.md; full run 2026-10-10T02-18-20-697Z-0f61aed4.
- ค้างก่อน release: ตั้ง HRMS ADMIN read bearer/branch map อย่างปลอดภัย, ตรวจยอดจริงและ MySQL integration, ตรวจซ้ำข้าม LINE/manual. ทิปจ่ายแยกและ post-payment corrections ยังไม่ดึงอัตโนมัติ. ยังไม่ push/deploy.
