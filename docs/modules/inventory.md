# คลังสินค้า (`inventory`)

> status: candidate-split · review: in-progress · อัปเดต: 2026-10-07

## หน้าที่
เก็บยอดคงเหลือต่อ (สินค้า, แผนก) ใน `inventory_balance` และประวัติการเคลื่อนไหวใน `inventory_transactions` (ledger) ผู้ใช้ปลายทางคือแผนก/สาขา (ดูยอด, บัตรคุมสต็อก), แอดมิน (ปรับยอด, ตั้งยอดเริ่มต้น, รายงาน variance) และฝ่ายผลิต (แปรรูป) ระบบอื่นเขียนเข้าตารางนี้: รับสินค้า (`ordering`/`receiving`), PO คลัง, เช็คสต็อก (`stock-check`), ขายตามสูตรจาก POS และแปรรูป (`production`)

## Flow
1. รับสินค้า / PO / เบิก-โอน → `createTransaction` ต่อท้าย ledger ณ เวลาปัจจุบัน (ล็อกแถว `inventory_balance` ก่อนอ่านยอด)
2. เช็คสต็อก `POST /api/stock-check/my-check` บันทึก `stock_checks` → แอดมิน apply ที่ `POST /api/inventory/apply-adjustment` (`applyStockAdjustment`) สร้างรายการ `adjustment` `reference_type='stock_check'` ที่ `created_at` = เวลานับ
3. ดึงตัดสต็อกขายตามสูตร `POST /api/recipes/usage/sync` (`syncUsageToInventory`) แทรกรายการ `sale` / `recipe_sale` ที่ `created_at` = เวลาบิลจริง (ย้อนหลังได้) แล้ว reflow ledger
4. แปรรูป `POST /api/inventory/production/transform` แทรกรายการ `production_transform` ที่ `created_at` = วันที่แปรรูปที่เลือก แล้ว reflow ledger
5. รายงานส่วนต่าง `GET /api/inventory/variance-report` (`getStockVarianceReport`) เทียบยอดระบบ ณ เวลานับ กับยอดนับ

## ไฟล์และตาราง
ดู entry ใน [`modules.json`](modules.json) ตรรกะล้วนของ ledger อยู่ที่ `server/src/utils/stock-ledger.js` (ทดสอบใน `server/tests/stock-ledger.test.mjs`)

## กติกา (ห้ามผิด)
- `inventory_transactions.quantity` = ส่วนต่างมีเครื่องหมาย, `balance_before/after` เป็นผลของ reflow ตามลำดับ `created_at, id`; `created_at` เก็บเป็น **UTC** (MySQL บน Railway) ส่วนวันที่ทางธุรกิจเป็น **เวลาไทย**
- **รายการนับสต็อก (`adjustment` + `reference_type='stock_check'`) เป็นยอดสัมบูรณ์**: `balance_after` คือยอดนับจริงและห้ามถูก reflow เปลี่ยน ส่วน `quantity` ถูกคำนวณใหม่ = ยอดนับ − ยอดก่อนหน้า (`reflowLedgerRows`). ห้ามเขียนโค้ดใหม่ที่พึ่ง `quantity` ของรายการนี้เป็นค่าคงที่
- รายการใดที่แทรก **ย้อนหลัง** (created_at ไม่ใช่ปัจจุบัน) ต้องเรียก `recalculateLedgerForPairs` ใน transaction เดียวกันกับ INSERT/DELETE ห้ามอัปเดต `inventory_balance` แบบ relative อย่างเดียว
- ลำดับล็อกมาตรฐาน: `lockBalanceRow` (`inventory_balance ... FOR UPDATE` หลัง `INSERT IGNORE` แถวศูนย์) ก่อน แล้วค่อยแถว ledger; หลาย (สินค้า, แผนก) ให้ล็อกเรียง `department_id, product_id`
- `reference_id` ของ stock_check: ปัจจุบัน `date:id`, เก่า `date:id:<ts>`, apply ซ้ำ `date:id:reapply:<ms>` — ตรวจ "apply แล้ว" ด้วย `= 'date:id' OR LIKE 'date:id:%'`; ตรวจ "มีรายการวันหลังกว่า" ด้วย `reference_id >= <วันถัดไป>` (ห้ามเทียบกับ `date:`)
- กรองวันที่ของ ledger ต้องแปลงวันที่ไทยเป็นช่วง UTC (`bangkokDateRangeToUtc` / `buildBangkokDateRangeSql`) ห้ามใช้ `DATE(created_at) = <วันที่ไทย>`
- ห้ามลบ `stock_checks` ที่ถูก apply เข้า ledger แล้ว (จะเหลือรายการปรับยอดกำพร้า)
- `POST /api/inventory/init-balance` รับ `quantity` เป็นยอดเป้าหมาย (สัมบูรณ์) ไม่ใช่ส่วนต่าง

## บั๊กที่รู้แล้ว
ยืนยันจากการอ่านโค้ดเมื่อ 2026-10-07 · แก้ใน branch `inventory/stock-bugfix-2026-10-07` (Local ยังไม่ deploy) · test: `server/tests/stock-ledger.test.mjs` (ตรรกะล้วน: reflow, reference_id, ช่วงวันที่ไทย) ส่วนที่เป็น SQL ยังไม่ได้ทดสอบกับ MySQL จริง ต้อง smoke test บน DB จำลองใน SSD ก่อน deploy

| รหัส | ระดับ | ตำแหน่ง | อาการ | วิธีแก้ที่เสนอ | สถานะ |
|---|---|---|---|---|---|
| INV-01 | สูง | `recipe.controller.js` `syncUsageToInventory` · `inventory.model.js` `recalculateLedgerBalances` | แทรกรายการขายย้อนหลังก่อน stock_check ที่ apply แล้ว ทำให้ยอดถูกหักซ้ำ เพราะรายการนับเก็บส่วนต่างตายตัว และ sync ปรับ `inventory_balance` แบบ relative | รายการ stock_check เป็นยอดสัมบูรณ์ในการ reflow (เก็บยอดนับไว้ที่ `balance_after` ซึ่ง reflow ไม่แตะ แล้วคำนวณ `quantity` ใหม่); sync ขาย reflow ทุก (สินค้า, แผนก) ที่แตะใน transaction เดียวกัน | fixed (deploy `80d2e500`) |
| INV-02 | สูง | `inventory.model.js` `createProductionTransform` · `inventory.controller.js` `deleteSaleMovements` | แปรรูปย้อนหลังใช้ยอดปัจจุบันเป็น balance_before และไม่ reflow; ลบยอดขาย SELECT นอก transaction, ไม่ reflow, `last_transaction_id` ชี้แถวที่ถูกลบ | แปรรูป reflow ทุกสินค้าที่แตะ; ลบยอดขาย SELECT ... FOR UPDATE ใน transaction, ลบตาม id แล้ว reflow แทน UPDATE แบบ manual | fixed (deploy `80d2e500`) |
| INV-03 | สูง | `inventory.model.js` `createTransaction`, `createProductionTransform` | อ่าน `inventory_balance` โดยไม่ล็อกแล้วเขียนค่าสัมบูรณ์ → lost update เมื่อมี request พร้อมกัน | `lockBalanceRow` (INSERT … ON DUPLICATE KEY UPDATE แถวศูนย์ + SELECT FOR UPDATE; รุ่นแรกใช้ INSERT IGNORE แล้ว deadlock เมื่อเขียนพร้อมกัน แก้แล้วจาก smoke test) ก่อนคำนวณ; apply และ reflow ล็อกแถวเดียวกันก่อนเสมอ | fixed (deploy `80d2e500`) |
| INV-04 | กลาง | `inventory.model.js` `getStockVarianceReport` | `is_applied` ใช้ `LIKE 'date:id:%'` ไม่ตรงรูปแบบใหม่ `date:id`; `has_newer_applied` เทียบ `> 'date:'` จึงนับรายการวันเดียวกันของตัวเอง | `is_applied` = `'date:id' OR LIKE 'date:id:%'` (ใช้ `DATE_FORMAT`); `has_newer_applied` เทียบ `>=` วันถัดไป เหมือน `applyStockAdjustment`; ตรวจแล้ว `StockVariance.jsx` ไม่ต้องแก้ (ใช้ `!isApplied && has_newer_applied`) | fixed (deploy `80d2e500`) |
| INV-05 | กลาง | `getDashboardStats`, `getProductionTransformHistory`, `getTransactions`/`getProductStockCard` (ผ่าน `buildEffectiveTransactionDateExpr`), `deleteSaleMovements`, `applyAdjustment` (gate), `getRealtimeBalance`, `recipe.controller.js` `getUsageReport` | `DATE(created_at)` (UTC) เทียบกับวันที่ไทย ช่วง 00:00–07:00 ICT ตกวันก่อนหน้า | ช่วง `created_at >= start AND < nextDayStart` เป็น UTC จาก `bangkokDateRangeToUtc`; ฝั่ง effective date ใช้ `CONVERT_TZ(created_at,'+00:00','+07:00')` เฉพาะกิ่ง created_at (recipe_sale ที่อ่านจาก reference_id เป็นเวลาไทยอยู่แล้ว); `effective_at` ที่ส่งให้ client ไม่เปลี่ยน | fixed (deploy `80d2e500`) |
| INV-06 | กลาง | `inventory.model.js` CTE `system_qty_cte` | รายงานอ่าน `balance_after` ของแถวล่าสุด ≤ เวลานับ ขณะที่ apply ใช้ `SUM(quantity)` ทำให้ยอดระบบไม่ตรงกัน | ใช้ `SUM(quantity)` ≤ เวลานับ และ **ไม่นับรายการ stock_check ของการนับครั้งนี้เอง** ⇒ ยอดระบบ = ยอด "ก่อนปรับ" เสมอ ทั้งก่อนและหลัง apply; ส่วนต่างหลัง apply จึงยังเท่าเดิม เว้นแต่มีรายการย้อนหลังแทรกภายหลัง (ซึ่งแสดงส่วนต่างที่เป็นจริง) | fixed (deploy `80d2e500`) |
| INV-07 | ต่ำ | `inventory.model.js` `setInitialBalance` (เรียกจาก `initializeBalance`) · `stock-check.model.js` `clearStockChecksByDepartmentAndDate` | (a) `init-balance` บวก quantity เป็นส่วนต่างแทนที่จะตั้งยอด (b) ล้างเช็คสต็อกหลัง apply ทำให้รายการปรับยอดกำพร้า | (a) `delta = เป้าหมาย − ยอดปัจจุบัน(ล็อก)` บันทึก `initial`; ถ้า delta=0 ไม่สร้างรายการ ตอบ 200 `changed:false`; ค่าติดลบ → 400 (b) มีรายการ apply แล้ว → 409 ข้อความไทย (ยังไม่มีทางบังคับล้างสำหรับแอดมิน; client ปัจจุบันไม่มีหน้าที่เรียก `clearMyDepartmentCheck`) | fixed (deploy `80d2e500`) |

### พบเพิ่มระหว่างแก้ (ยังไม่แก้)
| รหัส | ระดับ | ตำแหน่ง | อาการ | สถานะ |
|---|---|---|---|---|
| INV-08 | กลาง | `inventory.controller.js` `getRealtimeBalance` | เช็ค `transaction_type = 'recipe_sale'` แต่ค่า enum ไม่มี (รายการขายตามสูตรคือ `transaction_type='sale'`, `reference_type='recipe_sale'`) จึงนับได้ 0 เสมอ → `already_synced` เป็น false ตลอด และอาจหัก ClickHouse ซ้ำกับยอดที่ sync แล้ว (แก้ช่วงวันที่ INV-05 แล้ว แต่ไม่แตะเงื่อนไขนี้เพราะเปลี่ยนพฤติกรรมหน้าจอ) | open |
| INV-09 | ต่ำ | `getTransactions` / `getProductStockCard` ORDER BY | เรียงด้วย `effective_at` ที่ผสมเวลาไทย (recipe_sale) กับ UTC (อื่น ๆ) ลำดับในหน้า movement/stock card จึงเหลื่อม 7 ชม. ระหว่างชนิดรายการ | open |
| INV-10 | กลาง | ข้อมูลเดิมใน production | ตรวจบนสำเนา 2026-10-07: stock_check 57/1,775 แถว `balance_after` ≠ ยอดนับ (19 แถวเป็นแถวล่าสุดของการนับ); reflow ใหม่เปลี่ยนยอด 20 คู่ ส่วนใหญ่เป็นการแก้ตัดซ้ำจาก INV-01 | ใช้ `balance_after` ต่อ (ต่างจากใช้ยอดนับแค่ 2 คู่); ตอน deploy รัน `scripts/reflow-stock-ledger-absolute.mjs` (dry-run แล้ว `--apply`) ครั้งเดียว; ปิดสคริปต์ reflow เก่า | fixed (reflow รันแล้ว 2026-10-07) |
| INV-11 | สูง | `cron/syncJob.js` `runSalesSyncAttempt` (`sales_sync_retry_status`) | ตั้งแต่ 4 พ.ย. 2569 เก็บผลซิงค์ทั้งก้อนลง `system_settings.setting_value` (TEXT 64KB) เกินขนาด → `ER_DATA_TOO_LONG` ใน try เดียวกับการตัด → ตัดสำเร็จแต่บันทึก `pending` retry 14 รอบ/คืน และเช้าขึ้น `failed_window` ผิด (ไม่ตัดซ้ำเพราะข้าม `reference_id` เดิม) · แก้: เก็บสรุป `summarizeSyncResult`, เขียนสถานะผ่าน `writeStatusSafely` + สถานะ success แบบสั้นสำรอง; test `server/tests/sales-sync-status.test.mjs` (= A2 ในชุด `4e885293`) | fixed · Production 14 พ.ย. 2569 (deployment `0bf9f79f`, commit `9516b460`) · ยืนยันแล้วจากรอบ 23:30 น. 14 พ.ย.: สถานะ `success` 643 ตัวอักษร ตัด 192 รายการ ไม่มี retry |

### ตรวจก่อนเริ่มใช้จริง 2026-11-13 (รายงาน `/Volumes/SSD Files/SOLAO/market-order-system/reports/stock-audit-20261113/REPORT.md`)

| id | ระดับ | ตำแหน่ง | ปัญหา | การแก้ | สถานะ |
|---|---|---|---|---|---|
| A1 | สูง | `inventory.model.js` `createProductionTransform` · `ProductionTransform.jsx` | ตัดวัตถุดิบผิดหน่วยไม่มีด่านกัน (น้ำปลา -134,729 แกลลอน, น้ำส้มสายชู -1,200 แกลลอน) | เกินยอดที่มี → 409 `INGREDIENT_OVER_STOCK` + รายละเอียด/หน่วย ไม่บันทึก; ผู้ใช้ยืนยันแล้วส่ง `confirm_over_stock: true` | fixed (deploy `5c439cba`) |
| A2 | สูง | `cron/syncJob.js` | เก็บผลซิงค์ทั้งก้อนเกิน TEXT → ซิงค์สำเร็จแต่ถูกนับว่าล้ม retry ทั้งคืน | เก็บสรุป, เขียนสถานะพลาดไม่ล้ม, รอบ catch-up 01:15 เก็บบิล 23:30–24:00 | fixed (deploy `5c439cba`) |
| A3 | สูง | `recipe.controller.js` `syncUsageToInventory` | ซิงค์พร้อมกันตัดบิลซ้ำได้ (เช็คด้วย SELECT ธรรมดา, index ไม่ unique) | `GET_LOCK` ต่อฐานก่อน transaction | fixed (deploy `5c439cba`) |
| A4 | สูง | `order.model.js` `updateOrderItemReceivingWithInventory` | แก้/ยกเลิกรับของลงแผนกปัจจุบันของคนสั่ง ไม่ใช่แผนกที่รับจริง (265 รายการในข้อมูลจริง) | ย้อนตามแถว `order_receiving` แรก (ปลายทาง/ต้นทางเดิม); ไม่เคยลงสต็อก + ลดจำนวน → ไม่ลงอะไร | fixed (deploy `5c439cba`) |
| A5 | สูง | `stock-ledger.js` `reflowLedgerRows` · `setInitialBalance` | ยอดตั้งต้นเป็นส่วนต่าง รายการย้อนเวลาแทรกแล้วยอดเพี้ยน | แถว `initial` เป็นยอดสัมบูรณ์ + reflow หลังตั้ง | fixed (deploy `5c439cba`) |
| A6 | สูง | `recipe.controller.js` | แผนกที่ตัดขาย = id น้อยสุดที่เคยนับ → เปลี่ยนเมื่อแผนกอื่นเริ่มนับ และซิงค์ซ้ำตัดซ้ำจากแผนกใหม่ | แผนกที่ผูกก่อน (`MIN(id)` ของรายการนับ) + เช็คบิลซ้ำแบบไม่ดูแผนก | fixed (deploy `5c439cba`) |
| A7 | สูง | `applyStockAdjustment` · `getStockVarianceReport` | เวลานับ = `updated_at` → แก้ยอดแล้วกดใช้ใหม่ ยอดขายระหว่างนั้นถูกลบล้าง | `created_at` บีบให้อยู่ในวันที่นับ (`resolveStockCheckCountedAtUtc` / `stockCheckCountedAtSql`) | fixed (deploy `5c439cba`) |
| B3 | กลาง | `createProductionTransform` | วันที่แปรรูปอนาคตได้ | 400 + `max` ในช่องวันที่ | fixed (deploy `5c439cba`) |

เปิดยอดวันแรก (เจ้าของเลือก 13 พ.ย. 2569: ตั้งเป็น 0 ก่อน) — **ทำแล้ว 24 พ.ย. 2569 17:29:59 น.** (deployment `5c439cba`, 3,373 คู่, ดู CHANGELOG) ลำดับที่ใช้:
1. สำรองฐาน Production ลง SSD
2. deploy branch ที่มี 4e885293 ตามขั้นตอนปล่อยปกติ (ฐาน `market/production-base`)
3. `node scripts/reset-stock-balances-to-zero.mjs` (dry-run ดูจำนวนคู่/ยอดรวม) → `--apply --at "<เวลา UTC ที่ dry-run แสดง หรือเวลาที่ตกลง>"` → ผลต้องได้ `nonzero_without_later_rows: 0`
4. หลังจากนี้ยอดเริ่มจาก 0: รับของบวก ขาย/แปรรูป/โอนออกลบ; นับสต็อกเมื่อพร้อมเพื่อให้ยอดตรงของจริง (สโตร์จะติดลบอีกจนกว่าจะมีขั้นตอนรับของเข้าสโตร์)

ยังเปิด (จากรายงาน): B1 แก้ใบเบิกย้อนหลังลงเวลาปัจจุบัน, B2 ยกเลิกเอกสารรับแล้ว cron รับอัตโนมัติ, B4 ปัด 0.01, B5 รับ PO ไม่เช็ค is_countable, B6 ปัดแบ่งสัดส่วน, B7 ยกเลิกบิลขายหลังซิงค์, B8 realtime ไม่แปลงหน่วย, B9 สติกเกอร์ลำดับเกินจำนวนพิมพ์/แพ็คเปลี่ยนหลังพิมพ์ (fixed local 1 ธ.ค. 2026 = PKG-02/03), B10 deadlock, B11 bulk receive

### หน้าแปรรูป `/production/transform` (ตรวจ 2026-11-13, branch `market/transform-print-fix-20261113` ยังไม่ deploy)
| รหัส | ระดับ | ตำแหน่ง | อาการ | สถานะ |
|---|---|---|---|---|
| PRD-01 | สูง | `ProductionTransform.jsx` วันที่ตั้งต้น | `toISOString()` (UTC) ทำให้ก่อน 07:00 น. วันที่แปรรูป/วันที่ประวัติตั้งต้นเป็นเมื่อวาน → รับสินค้าเข้าวันผิดถ้าไม่ได้เปลี่ยนเอง | fixed local: ใช้ `bangkokDate()` |
| PRD-02 | สูง | `ProductionTransform.jsx` `handleSubmit` | บันทึกทีละรายการ ถ้าพังกลางทาง รายการก่อนหน้าบันทึกแล้วแต่ฟอร์มไม่ล้าง กดซ้ำ = รับเข้าซ้ำ | fixed local: ตัดรายการที่บันทึกแล้วออก แจ้งรายการที่พัง |
| PRD-03 | กลาง | `transformStickerPrint.js` `extractYmd` | สติกเกอร์จากแท็บประวัติของที่ทำ 00:00–07:00 น.: ล็อต/บาร์โค้ด/QR เป็นวันก่อนหน้า แต่ "วันที่ผลิต" เป็นวันไทย | fixed local: แปลงเป็นวันไทย |
| PRD-04 | กลาง | `transformStickerPrint.js` `printTransformStickers` | สั่ง `close()` ทันทีหลัง `print()` มือถือ/แท็บเล็ตงานพิมพ์หายหรือได้หน้าว่าง | fixed local: ปิดเองเฉพาะคอมหลัง `afterprint`, มือถือมีปุ่ม พิมพ์/ปิด |
| PRD-07 | กลาง | `ProductionTransform.jsx` ปุ่มพิมพ์ | หน้ากระดาษ 3x2 นิ้ว (76.2×50.8 มม.) ไม่ตรงสติกเกอร์จริง 72×50 มม. → พิมพ์เลื่อน/โดนตัด | fixed local: layout `72x50` |
| PRD-08 | กลาง | `transformStickerPrint.js` | บาร์โค้ดยืดเต็มความกว้าง (แท่ง ~1.7 จุดที่ 203 dpi ไม่เป็นจุดเต็ม) + รหัสยาว 19 ตัว + QR ข้อความยาวช่องเล็ก → สแกนยาก | fixed local: รหัส 12 หลักเดียวกันทั้งสองแบบ, แท่ง 4 จุด, QR 21×21 ช่องละ 7 จุด |
| PRD-05 | ต่ำ | `ProductionTransform.jsx` | การ์ดสินค้าแสดงแค่ 120 รายการแรก ไม่มีข้อความบอกว่ามีอีก (ต้องค้นหา) | open |
| PRD-06 | ต่ำ | `transformStickerPrint.js` `getStickerCopies` | จำนวนดวง = จำนวนเต็มที่ผลิต ไม่ดูหน่วย (10 กก. = 10 ดวง, 2.5 กก. = 1 ดวง) ทุกดวงใช้ล็อตเดียวกัน | open (รอเจ้าของยืนยันว่าตั้งใจ) |

### สติกเกอร์แปรรูป → จัดของส่งสาขา → เบิก (ตรวจ 2026-12-01, branch `claude/packing-integrity-20261201` ยังไม่ deploy)
ที่มา: รายงาน SSD `previews/packing-ux-20261201/packing-ux.html` ("บั๊กข้อมูล") + ทดลอง `tmp/packing-bughunt-20261201/verify.mjs`; เทสต์ `server/tests/packing-integrity.test.mjs`

| รหัส | ระดับ | ตำแหน่ง | อาการ | สถานะ |
|---|---|---|---|---|
| PKG-01 | สูง | `createProductionTransform` | เน็ตหลุดแล้วกดบันทึกซ้ำ รับเข้า/ตัดวัตถุดิบซ้ำ; ยกเลิกรายการแปรรูปไม่ได้ | fixed local: `request_key` ต่อรายการ (`production_transform_requests`) — ยกเลิกรายการ open (รอเจ้าของ) |
| PKG-02 | สูง | `updateProductionTransform` · สแกน | แก้ล็อต 10 → 6 แล้วดวง 7–10 ยังยิงได้ | fixed local: `beyond_batch` ทั้งจัดของ/เบิก; แก้ต่ำกว่าดวงที่ใช้แล้ว 409 |
| PKG-03 | สูง | `findTransformSticker` | แก้ "บรรจุแพ็คละ" หลังพิมพ์ ดวงเก่านับค่าใหม่ | fixed local: snapshot `transform_sticker_batches` (แถวเก่าไม่มี snapshot = เดิม) |
| PKG-04 | กลาง | สแกนจัดของ | ไม่เช็คอายุล็อต | fixed local: `old_lot` ต้องยืนยัน; ค่าเริ่ม 7 วัน **เจ้าของยังไม่กำหนด** |
| PKG-05 | กลาง | `getStickerCopies` | ของชั่งทศนิยมได้ดวงเดียวทั้งล็อต | open (นอกขอบเขต); กดเองตั้งยอดทศนิยมได้แล้ว (`quantity`) |
| PKG-06 | ต่ำ | รหัสสติกเกอร์ | ไม่มีเลขตรวจ | open (สติกเกอร์พิมพ์ไปแล้ว) |
| PKG-07 | สูง | `adjustPackedManually` | กด + เกินที่สั่งได้ไม่จำกัด | fixed local: `over` ต้อง `allow_over`, บันทึก `over_quantity` |
| PKG-08 | กลาง | `scanStickerForBranch` | ถุงสุดท้ายเกินที่สั่ง ยิงไม่ได้ | fixed local: `over` + `allow_over` บันทึกดวงได้ |
| PKG-09 | กลาง | สแกน/กด | สองเครื่องพร้อมกัน ยอดเกิน/ติดลบ | fixed local: transaction + ล็อกแถวล็อต → สาขา |
| PKG-10 | กลาง | สถานะจัดเสร็จ | จัดเสร็จแล้วยังยิง/ลบได้, ใบสั่งเพิ่มทีหลังป้ายไม่เปลี่ยน | fixed local: `branch_packed` (เปิดแก้ = PUT packed false), `needs_more` ในหน้ารวม; `setBranchPacked` ใช้ล็อกสาขาเดียวกับสแกน (ดวงที่กำลังบันทึกไม่ตกหลังปิดสาขา) |
| PKG-11 | กลาง | `removePackingEntry` | ลบไม่เหลือประวัติ ไม่ตรวจกลุ่มสินค้า | fixed local: ตรวจกลุ่ม + `production_packing_removed` |
| PKG-12 | สูง | เบิก | ดวงเดียวเบิกซ้ำได้ / ดวงที่จัดส่งแล้วยังเบิกได้ | fixed local: `withdraw_sticker_uses`, lookup 409, `POST /withdraw` ตรวจ `sticker_codes` |
| PKG-13 | สูง | สาขารับ / รับอัตโนมัติ | สต็อกตัดตามยอดสั่ง ไม่ใช่ยอดที่จัดจริง | open (เปลี่ยนการตัดสต็อก รอเจ้าของ) |

หน้าจัดของรุ่นใหม่ (`ProductionPacking.jsx` + ตรรกะล้วน `packingFlow.js`, เทสต์ `client/tests/production-packing-flow.test.mjs`) ตามแบบ SSD `previews/packing-ux-20261201/packing-ux.html` ("จุดน่ากังวล" 10 ข้อ): เปิดแล้วอยู่ในสาขาแรกที่ยังไม่จบ, หัวสีประจำสาขา, แถบผลล่าสุด + ยกเลิก (`entry_id` จาก scan/adjust), กล้องแถบในหน้า, แตะแถว → ชีต "ครบ N"/ปุ่มตัวเลข, ผิดทุกกรณี = จอค้างเต็มจอ ดวงที่ยิงระหว่างค้างไม่ส่ง, ครบ = ปิดสาขาเองแล้วแตะเดียวไปสาขาถัดไป, ส่งแบบขาดแสดงรายการที่ขาด; ไม่มี `alert`/`confirm`; ภาพจริง SSD `previews/packing-ux-20261201/real/`

## จุดเชื่อมระบบอื่น
- `ordering`/`receiving`, `store-po`, `withdraw`: เขียน ledger ผ่าน `createTransaction` หรือ SQL ของตัวเอง (ณ เวลาปัจจุบัน)
- `stock-check`: ต้นทางยอดนับ (`stock_checks`) และ safety gate ก่อน apply (ต้องมี recipe_sale ของวันนั้นหรือผ่าน ClickHouse)
- `production`: `recipe.controller.js` sync ขายตามสูตร, `createProductionTransform`/`updateProductionTransform`
