# วางบิลเจ้าหนี้ (`payables`)

> status: adjacent · review: in-progress · อัปเดต: 2026-12-16

## หน้าที่
ฝ่ายบัญชีถ่าย/ส่งบิลของร้านค้า (เจ้าหนี้) ให้ AI อ่านยอด เลขที่ และวันที่บนบิล แล้วตรวจ บันทึก และทำเครื่องหมายว่าจ่ายแล้ว
ยอดของรอบจ่าย (1–15 จ่ายวันที่ 20, 16–สิ้นเดือน จ่ายวันที่ 5 เดือนถัดไป) นับเฉพาะบิลที่ "บันทึกแล้ว" ตามวันที่บนบิลและรอบวางบิลของร้าน (ดู "รอบวางบิลรายร้าน") · ไม่แตะใบรับของ สต็อก หรือคำสั่งซื้อ (อ่านใบรับของอย่างเดียวเพื่อเตือน)
หน้ามือถือ `/payables` (ถ่ายบิล) และหน้าคอม `/payables/desk` (ตาราง ตัวกรอง แก้หลายใบ ส่งออก CSV) ใช้ API ชุดเดียวกัน

## Flow
1. เข้า: PIN บัญชี `POST /api/payables/pin` → token scope `payables` 12 ชม. (ส่งใน header `X-Payables-Token`) หรือ session ระบบสั่งของที่เป็นแอดมิน/บัญชี (`Authorization`)
2. สร้างบิล `POST /bills` → แนบรูป `POST /bills/:id/pages` (ไม่เกิน 5 หน้า) → ขออ่าน `POST /bills/:id/read` (`keep_date`, `auto_save`)
3. ตัวอ่านบน iMac (`server/scripts/payables-ai-runner.mjs`, ดู [`docs/payables-imac-runner.md`](../payables-imac-runner.md)) จองคิวผ่าน `/runner/*` แล้วส่งผล · `PAYABLES_AI_READER=api` = อ่านด้วย API ทันทีแทน
4. ผลอ่าน → คำเตือน (`warnings_json`) → `auto_save` บันทึกเองเมื่อมียอดและมีแต่คำเตือนที่เป็นข้อมูล (`NO_REF`, `RECEIVED`)
5. ตรวจ/แก้ `PUT /bills/:id` (คำเตือนเรื่องบิลซ้ำ/ใบรับของคิดใหม่ทุกครั้ง) → ทำเครื่องหมายจ่าย `POST /bills/:id/pay` / ยกเลิก `DELETE /bills/:id/pay`
6. ลบ `DELETE /bills/:id` (ซ่อนเป็น `void` เก็บใครลบ เมื่อไร สถานะก่อนลบ) → ดูที่ลบ `GET /bills?deleted=1` (ไม่เกิน 500 ใบ) → กู้คืน `POST /bills/:id/restore`
7. ประวัติบิล `GET /bills/:id/history` (ใครทำอะไรเมื่อไร ทุกคนที่เข้าด้วย PIN ขึ้นชื่อ "บัญชี (PIN)")
8. ช่องทาง LINE OA: `POST /line/webhook` รับรูป → บิลร้าน `none` (ยังไม่รู้ร้าน) → AI อ่านชื่อร้านแล้วจับคู่ · ผลตอบให้ iMac พิมพ์ในแชท (คิว `receiving_payable_line_notices`) ไม่ใช้ push

## API (`/api/payables`)
| ทาง | ใคร | หมายเหตุ |
|---|---|---|
| `POST /pin` | ทุกคน | ผิด 5 ครั้ง/10 นาทีต่อเครื่อง หรือ 30 ครั้งรวม = รอ |
| `POST /agent/session` | Claude (ทดสอบ) | `Authorization: Bearer <PAYABLES_AGENT_TOKEN>` → session 2 ชม. ใช้ใน `X-Payables-Token` · ไม่ได้ตั้ง env = 404 |
| `GET /whoami` | ผู้ใช้ที่เข้าแล้ว | `{ name, agent }` (หน้าเว็บขึ้นป้าย "โหมดทดสอบ · Claude") |
| `GET /agent/log?limit=&writes=1&real=1` | session Claude เท่านั้น (คนอื่น 404) | บันทึกการเข้าของ Claude ใหม่สุดก่อน ไม่เกิน 500 · `writes=1` เฉพาะคำขอที่ไม่ใช่ GET · `real=1` เฉพาะคำขอเขียนที่ชี้บิลจริง · มีช่อง `real_bill`, `reason` |
| `GET /suppliers`, `GET /summary`, `GET /bills` | ผู้ใช้ | `summary`/`bills`: `from`+`to` (วันที่บนบิล) ไม่เกิน 62 วัน · ส่ง `supplier_key` ด้วย = ร้านเดียว ย้อนได้ถึง 366 วัน · `period`, `date`, `recent=1`, `deleted=1` · ตัวกรองที่ลงของ `drop_place` (`kk`/`sk`/`none`) `drop_section` (`production`/`front`/`central`/`none`) ไม่บังคับ (`deleted=1` ใช้ร่วมไม่ได้) · `summary` มี `by_place` (ดูด้านล่าง) |
| `GET /suppliers/cycles` | ผู้ใช้ (Claude อ่านได้) | `{ items: [{ supplier_key, cycle, updated_by_name, updated_at }] }` เฉพาะร้านที่เคยตั้ง ไม่มีแถว = `half` |
| `PUT /suppliers/:key/cycle` | ผู้ใช้ PIN/แอดมิน · Claude = 403 `AGENT_READ_ONLY` | body `{ cycle: 'half' \| 'month' }` · `key` ต้องเป็น `sm:<id>`/`pg:<id>` แบบปกติ (`none`, `sm:01` = 422) · ร้านไม่มีในทะเบียน = 404 · upsert แถวเดียวต่อร้าน คืนแถวที่บันทึก |
| `GET /round?round=YYYY-MM-1\|2` | ผู้ใช้ | ยอดรอบจ่ายตามรอบวางบิลของร้าน (หน้ามือถือ หน้าคอม "รอบนี้/รอบก่อน" และใบพิมพ์ใช้ทางนี้ทางเดียว) · ไม่บังคับ `supplier_key`, `drop_place`, `drop_section` · คืน `{ round, half, month, month_from, month_to, from, to, pay, totals: { total, bill_count, draft_count, paid_*, unpaid_*, shops: [{ supplier_key, supplier_name, total, bill_count, draft_count, cycle }], by_place }, items: [บิล + cycle], monthly }` · `monthly` (เฉพาะรอบ 1–15) = บิล 1–15 ของร้านเดือนละครั้ง `{ counts_in, from, to, total, bill_count, draft_count, shops, items }` ไม่รวมใน `totals` · รอบ 16–สิ้นเดือน `monthly` = null |
| `POST /bills`, `GET/PUT/DELETE /bills/:id` | ผู้ใช้ | บิลที่จ่ายแล้วแก้ร้าน/วันที่/ยอด และลบไม่ได้ (`PAID_LOCKED`) · `GET` คืนบิลที่ลบแล้วด้วย (หน้าคอมแสดงแบบอ่านอย่างเดียว) · `POST`/`PUT` รับ `drop_place`+`drop_section` (ครบคู่ หรือ null ทั้งคู่ = ล้าง; ส่งข้างเดียว/ค่าอื่น = 422) |
| `POST /bills/:id/pages`, `GET /bills/:id/pages/:page` | ผู้ใช้ | รูปบิล |
| `POST /bills/:id/read` | ผู้ใช้ | บิลทดสอบส่งให้ AI อ่านไม่ได้ (`AGENT_TEST_NO_READ`) · Claude ขอให้ AI อ่านบิลจริงไม่ได้ (`AGENT_NO_READ_REQUEST` 403) |
| `POST /bills/:id/restore` | ผู้ใช้ | กลับเป็นสถานะก่อนลบ (ข้อมูลไม่ครบ = ร่าง) คำเตือนคิดใหม่ |
| `GET /bills/:id/history` | ผู้ใช้ | |
| `POST/DELETE /bills/:id/pay` | ผู้ใช้ | เฉพาะบิลบันทึกแล้ว · `paid_at` (ไม่เกินวันนี้ ย้อนได้ 400 วัน), `method` transfer/cash/cheque/other, `note` ≤ 255 · เป็นเครื่องหมายในบัญชีเท่านั้น ระบบไม่ได้จ่ายเงิน |
| `/runner/*` | ตัวอ่าน iMac (`PAYABLES_RUNNER_TOKEN`) | status, claim, result, fail, release, pages, line-notices |
| `POST /line/webhook`, `GET /line/link` | LINE | |

## Env (ชื่อและกติกาเท่านั้น ห้ามใส่ค่าในไฟล์)
- `PAYABLES_PIN` — PIN บัญชี Production ต้องตั้งเอง (ไม่มีค่าเริ่มต้น ไม่ตั้ง = 503)
- `PAYABLES_RUNNER_TOKEN` — ตัวอ่าน iMac อย่างน้อย 24 ตัว ไม่ตั้ง = `/runner/*` ตอบ 503
- `PAYABLES_AI_READER` — `imac` (ค่าเริ่มต้น) หรือ `api`
- `PAYABLES_AGENT_TOKEN` — ทางเข้าทดสอบของ Claude อย่างน้อย 32 ตัว ไม่มีค่าเริ่มต้น ไม่ตั้งหรือสั้นกว่า = ปิด (ทุกทางของ Claude ตอบ 404) · เปลี่ยนค่า = session เดิมใช้ไม่ได้ทันที (ผูกด้วย fingerprint `kid`) · ตั้งบน Railway ด้วย `--skip-deploys` ตามกติกาถือกุญแจ
- `X-Payables-Agent-Reason` (header ไม่ใช่ env) — เหตุผลที่ Claude แก้บิลจริง ส่งแบบ `encodeURIComponent` (ภาษาไทยได้) ยาว 3–200 ตัวหลังถอด · session PIN ส่งมาก็ไม่มีผลและไม่ถูกเก็บ · หน้าคอมโหมด Claude มีช่อง "เหตุผลที่แก้บิลจริง" (sessionStorage `payables_agent_reason`)
- ตัวช่วยขอ session: `node server/scripts/payables-agent-session.mjs https://<host>` (หรือ `PAYABLES_BASE_URL`) อ่าน token จากไฟล์ `PAYABLES_AGENT_TOKEN_FILE` (ค่าเริ่มต้น `~/.config/payables-agent/token` สิทธิ์ 600 เท่านั้น) พิมพ์เฉพาะ session ไม่พิมพ์ token · https เท่านั้น (http ได้แค่ localhost) ไม่ตาม redirect
- LINE: `PAYABLES_LINE_CHANNEL_SECRET`, `PAYABLES_LINE_CHANNEL_ACCESS_TOKEN`, `PAYABLES_LINE_ALLOWED_LOGIN_IDS`, `LINE_LOGIN_REDIRECT_URI`

## ตาราง (สร้าง/เติมเองตอนเรียกครั้งแรก `ensurePayablesTables`)
- `receiving_payable_bills` — บิล · `status` draft/saved/void · คอลัมน์ที่เติมภายหลัง (ALTER ADD COLUMN ครั้งเดียว ตรวจ `INFORMATION_SCHEMA.COLUMNS` ก่อน): คิวอ่าน `read_keep_date`, `read_auto_save`, `ocr_claim`, `ocr_claimed_at`, `ocr_queued_at`, `ocr_attempts`, `ocr_error`; LINE `source`, `line_message_id`; `is_test` (บิลทดสอบของ Claude); ลบ/กู้คืน `voided_at`, `voided_by_name`, `status_before_void`; จ่ายแล้ว `paid_at`, `paid_method`, `paid_note`, `paid_by_name`, `paid_marked_at`
- `receiving_payable_bill_images` — รูปบิล (MEDIUMBLOB) + `sha256` · index `idx_payable_image_sha (sha256)` (15 ธ.ค. 2569 ใช้หา "รูปเดียวกัน"; ตารางเดิมสร้างครั้งเดียวแบบ online `ALGORITHM=INPLACE LOCK=NONE` ด้วย connection ที่รอ lock ไม่เกิน 5 วินาที สร้างไม่ได้ = ข้ามไป ลองใหม่ตอนเซิร์ฟเวอร์เริ่มครั้งหน้า)
- `receiving_payable_bill_events` — ประวัติบิล (`changes_json` เก็บแค่ช่องที่เปลี่ยน; Claude แก้บิลจริง = มี `agent_reason`, กู้คืนที่ไม่ส่งเข้าคิว AI = `read_skipped: 'agent'`) · `idx_payable_event_bill (bill_id, id)`
- `receiving_payable_agent_log` — ทุกคำขอของ session Claude (ทาง ชื่อ query ที่อนุญาต ผลตอบ เลขบิล; ไม่เก็บ token/ค่าใน query/body) ไม่มีหน้าให้ผู้ใช้ดู · คอลัมน์ที่เติมภายหลัง `real_bill` (1 = คำขอเขียนที่ชี้บิลจริง), `reason` (เหตุผลที่ส่งมา) · คำขอที่ถูกปฏิเสธก็บันทึกพร้อมรหัสผล
- `receiving_payable_line_users`, `receiving_payable_line_links`, `receiving_payable_line_notices` — ช่องทาง LINE OA
- `receiving_payable_supplier_cycles` (16 ธ.ค. 2569) — รอบวางบิลรายร้าน `supplier_key` (PK, `sm:`/`pg:` เท่านั้น), `cycle` (`half`/`month`), `updated_by_name`, `updated_at` · ไม่มีแถว = `half` · สลับกลับเป็น `half` = เก็บแถว `half` ไว้ (รู้ว่าใครเปลี่ยนเมื่อไร)
- `receiving_payable_bills.drop_place` (`kk` คันคลอง / `sk` สันกำแพง) + `drop_section` (`production` ผลิต / `front` หน้าร้าน / `central` ส่วนกลาง) (16 ธ.ค. 2569 เติมด้วย ALTER) — NULL = ยังไม่ระบุ (บิลเก่าทั้งหมด ไม่ backfill) · เป็นรายการตายตัวของโมดูลนี้ **ไม่ผูก** ตาราง `branches`/`departments`
- อ่านอย่างเดียว: `supplier_masters`, `product_groups`, `receiving_documents`

## คำเตือนของบิล (`warnings_json`)
| รหัส | ความหมาย | บันทึกเองได้ |
|---|---|---|
| `NO_REF` | ไม่พบเลขที่บิล | ได้ (ข้อมูล) |
| `RECEIVED` | มีใบรับของ (`receiving_documents` ยืนยันแล้ว ร้านเดียวกัน) เลขที่ตรงกัน · มี `document_id`, `doc_date`, `total` (และ `total_match` เมื่อเทียบยอดได้) | ได้ (ข้อมูล) |
| `RECEIVED_DIFF` | ใบรับของเลขที่ตรงกันแต่ยอดต่างกันตั้งแต่ 0.01 · มี `document_id`, `doc_date`, `total`, `bill_total` | ไม่ได้ |
| `DUPLICATE` | ร้านเดียวกัน เลขที่เดียวกับบิลอื่น (บันทึกแล้วหรือร่าง) · `bill_id` | ไม่ได้ |
| `SAME_IMAGE` | รูปหน้าใดหน้าหนึ่งเหมือนบิลอื่น (sha256) ไม่ว่าร้านไหน รวมบิลที่ยังไม่รู้ร้าน · `bill_id` | ไม่ได้ |
| `SAME_DAY_TOTAL` | "อาจซ้ำ": ร้าน วันที่บนบิล และยอดเท่ากัน และอย่างน้อยใบหนึ่งไม่มีเลขที่ · `bill_id` | ไม่ได้ |
| `NO_TOTAL`, `SUM_MISMATCH`, `TOTAL_FROM_LINES`, `NOT_A_BILL`, `NO_DATE`, `DATE_ODD`, `DATE_DIFFERS`, `NO_SHOP` | เรื่องยอด/วันที่/ร้าน | ไม่ได้ |

## กติกา (ห้ามผิด)
- บิลทดสอบ (`is_test = 1`, สร้างจาก session Claude เท่านั้น): คนทั่วไป/ตัวอ่าน iMac/LINE ไม่เห็น ทุกคำสั่งรายการ/สรุป/คิวต่อท้าย `AND is_test = 0` · Claude อ่านได้ทุกบิล สร้างได้แค่บิลทดสอบ (เปลี่ยน `is_test` ไม่ได้ทั้งสองทาง) · บิลจริงไม่ถูกเทียบบิลซ้ำกับบิลทดสอบ แต่บิลทดสอบเทียบกับบิลจริงได้
- Claude แก้บิลจริง (เจ้าของสั่ง 16 ธ.ค. 2569 "ทางเข้าของผมสำหรับเทสต์ สามารถแก้ไขได้ด้วยแต่มี log บันทึก"): ได้เฉพาะ `PUT`/`DELETE /bills/:id`, `POST /bills/:id/pages`, `POST /bills/:id/restore`, `POST`/`DELETE /bills/:id/pay` ด้วยกติกาเดียวกับคน (`PAID_LOCKED`, `NOT_SAVED`, `NOT_PAID`, คำเตือนคิดใหม่) · ต้องมีเหตุผล ไม่มี/สั้น/ถอดไม่ได้ = 400 `AGENT_REASON_REQUIRED` ไม่เปลี่ยนอะไร · ทั้งคำขออยู่ใน transaction เดียวกับประวัติบิล ประวัติเขียนไม่ได้ = ย้อนทั้งหมด (500 `AGENT_EVENT_FAILED`) · คนบัญชีเห็น "Claude (ทดสอบ)" และเหตุผลในประวัติของบิลนั้น (ตั้งใจ: แก้บิลจริงต้องไม่มีวันมองไม่เห็น)
- Claude แก้บิลจริงต้องย้อนได้จากประวัติ: รูปบิลจริง **เพิ่มหน้าใหม่ได้ แทนหน้าเดิมไม่ได้** (409 `AGENT_NO_PAGE_REPLACE` รูปเดิมไม่หาย; UNIQUE `(bill_id, page_no)` กันสองคำขอพร้อมกัน) · แก้บิลเก็บ ก่อน→หลัง ทุกช่องที่เปลี่ยน รวม `supplier_key` และ `total_source` · ยกเลิกจ่ายเก็บหมายเหตุการจ่ายเดิม · เลขบิลใน path ต้องเป็นตัวเลขแบบปกติ (`%35`, `05`, `5%20` = 403 `AGENT_READ_ONLY`) ให้บันทึกของ Claude ชี้บิลถูกเสมอ
- Claude กับบิลจริงห้ามทำให้มีงานเข้าคิว iMac หรือข้อความ LINE: ขอให้ AI อ่านไม่ได้ (`AGENT_NO_READ_REQUEST`) · บิลที่รอ AI อ่าน/กำลังอ่านแก้ไม่ได้ (409 `AGENT_BILL_READING`) · กู้คืนบิลที่ลบระหว่างรออ่าน = ไม่เข้าคิวใหม่ (`ocr_status` 'none') · ทางเขียนอื่นทั้งหมด (ไม่ชี้บิล หรือทางใหม่ใต้ `/bills/:id`) = 403 `AGENT_READ_ONLY` "ทางนี้ Claude ใช้ไม่ได้"
- บิลซ้ำ: บิลที่ลบแล้ว (`void`) ไม่นับ · ใบอื่นใบเดียวขึ้นเตือนข้อเดียว (รูปเดียวกัน > เลขที่เดียวกัน > ร้าน/วัน/ยอด) แต่ละแบบไม่เกิน 3 ใบ · เลขที่เทียบแบบไม่สนช่องว่าง ขีด จุด # และตัวพิมพ์
- คำเตือนเป็นภาพตอนคิด: คิดใหม่เมื่ออ่านผล AI แก้บิล หรือกู้คืนเท่านั้น บิลที่วางก่อนไม่รู้ว่ามีใบใหม่มาซ้ำ และคำเตือนค้างแม้อีกใบถูกลบ/แก้ไปแล้ว (หน้าคอมเปิด "เปิดบิล #x" ได้แม้ใบนั้นถูกลบ แสดงว่า "ถูกลบแล้ว")
- ใบรับของ: เทียบยอดเฉพาะใบรับที่วันที่ (บนบิล ไม่มี = วันที่รับของ) ห่างจากวันที่บิลนี้ไม่เกิน 31 วัน และมียอดทั้งสองฝั่ง (เลขที่ของร้านวนใหม่ได้) · มีใบรับที่ยอดตรงอีกใบ = ไม่ขึ้นยอดไม่ตรง · ค้นใบรับไม่ได้ = ไม่มีเตือน การบันทึกไม่พัง
- `receiving_documents.total` = ยอดสุทธิที่ต้องจ่ายบนบิลร้าน (หลังส่วนลดและ VAT) จากคำสั่ง OCR ชุดเดียวกับวางบิล (`BILL_OCR_SYSTEM_PROMPT`) หรือคนแก้หัวบิล จึงเทียบกับยอดวางบิลได้ · ใบรับแบบไม่มีบิล/ใบสรุปยอด total เป็น NULL
- ลิงก์ใบรับ `/admin/receiving/:id` เปิดได้เฉพาะคนที่เข้าระบบสั่งของด้วยบทบาทแอดมิน/บัญชี (PIN อย่างเดียวจะถูกพาไปหน้า login)
- จ่ายแล้วแก้ร้าน วันที่ ยอด หรือลบไม่ได้ จนกว่าจะยกเลิกจ่าย · บิลที่ลบไม่นับว่าจ่ายแล้ว
- ห้ามเขียน `receiving_documents`, สต็อก หรือคำสั่งซื้อจากโมดูลนี้
- หน้าคอม ช่วงเกิน 62 วัน ("ทั้งปีของร้านนี้" หรือช่วงที่เลือกเอง): ตัวเลือกร้านใช้ `GET /suppliers` (ร้านที่วางบิลล่าสุด 8 ร้าน + ทะเบียนร้าน 200 ร้านแรก) รวมกับร้านที่เคยเห็นในรายการ โหลดครั้งเดียว · ช่วงปกติใช้ร้านในรายการที่โหลดเหมือนเดิม · บิลที่ลบเปิดในแผงขึ้นป้าย "ลบแล้ว"

## รอบวางบิลรายร้าน (นักบัญชีขอ 16 ธ.ค. 2569)
- ร้านส่วนใหญ่ = `half` (1–15 / 16–สิ้นเดือน) · บางร้านวางบิลเดือนละครั้ง = `month` ตั้งที่หน้ามือถือ (หน้ารอบจ่าย แตะร้าน → สลับ ยืนยันอีกครั้ง) หรือหน้าคอม (แผงบิล ใต้ช่องร้าน)
- ร้าน `month`: บิลทั้งเดือน (1–สิ้นเดือน) นับในรอบ 16–สิ้นเดือน จ่ายวันที่ 5 เดือนถัดไป (ธ.ค. → 5 ม.ค. ปีถัดไป) · ในรอบ 1–15 บิลของร้านนี้ **ไม่รวม** ในยอด แต่แสดงแยกเป็นกล่อง "ร้านวางบิลเดือนละครั้ง · ยอดสะสมเดือนนี้" (ไม่ซ่อนเงินเงียบๆ) · รอบ 16–สิ้นเดือน ร้านนี้ขึ้นป้าย "วางบิลเดือนละครั้ง · 1–30 พ.ย." (วันสุดท้ายจริงของเดือน)
- ร้านรอระบุ `none` (บิล LINE ที่ยังไม่รู้ร้าน) เป็น `half` เสมอ ตั้งไม่ได้ · บิลที่ย้ายร้านใช้รอบของร้านใหม่ทันที
- **รอบย้อนหลังคิดใหม่ด้วยค่าปัจจุบัน** (ไม่มี snapshot): เปลี่ยนร้านเป็น `month` แล้ว รอบเก่าที่ปิดไปแล้วของร้านนั้นจะแสดงตามกติกาใหม่ ยอดที่พิมพ์หรือจ่ายไปแล้วไม่เปลี่ยน แต่ตัวเลขบนจอของรอบเก่าอาจไม่ตรงใบที่พิมพ์ไว้
- `GET /round` คำนวณที่ server: คำสั่งเดียว `LEFT JOIN receiving_payable_supplier_cycles` (ไม่มี N+1, ไม่มี LIMIT เพราะช่วงไม่เกิน 1 เดือน) แล้วแบ่งด้วย `splitRound` · ยอด จำนวนบิล ร่าง แถบสัดส่วน และใบพิมพ์มาจากแถวชุดเดียวกัน · บิลทดสอบซ่อนจากคน · `void` ไม่นับ
- หน้าคอม: "รอบนี้"/"รอบก่อน" โหลดจาก `GET /round` (ช่วงร้านเดียวเกิน 62 วันยังใช้ทางเดิม) พร้อมข้อความบอกเรื่องร้านเดือนละครั้งเหนือตาราง · ปุ่มช่วงอื่นและวันที่ที่เลือกเอง = ช่วงวันที่ธรรมดาเหมือนเดิม · ขีดจำกัด 62/366 วันไม่เปลี่ยน

## ที่ลงของ (เจ้าของสั่ง 16 ธ.ค. 2569)
- "แบ่งเป็นแยกที่ลงของ 2 ที่ คันคลอง สันกำแพง พอเสร็จแล้วเป็น เลือกอีก 3 ที่ ผลิต หน้าร้าน ส่วนกลาง" · ต้องครบคู่ หรือไม่ระบุทั้งคู่
- หน้ามือถือ: บิลใหม่ แตะร้าน → ถามที่ลงของ (เลือกไว้ให้ตามที่เครื่องนี้เคยเลือกให้ร้านนี้ ไม่มี = ที่เลือกล่าสุดของเครื่อง ไม่มีเลย = ยังไม่เลือก) → ปุ่มยืนยันเปิดกล้อง · มีทาง "ไม่ระบุตอนนี้" · หลายบิลถามครั้งเดียวต่อชุด · จำใน localStorage `payables_drop_choice_v1` ไม่เกิน 300 ร้าน
- บิล LINE และบิลเก่า = "ยังไม่ระบุที่ลงของ" เป็นป้ายเฉยๆ ไม่ใช่คำเตือน ไม่กันการบันทึกหรือ AI บันทึกเอง · ตั้งทีหลังได้ทั้งมือถือ (ฟอร์มบิล) และหน้าคอม (แผงบิล, แก้หลายใบ)
- **ไม่ล็อกตามการจ่าย** (แก้ได้แม้จ่ายแล้ว) · ลงประวัติ "แก้ที่ลงของ … → …" · Claude แก้บิลจริงตามกติกาเดิม (ต้องมีเหตุผล)
- `by_place` ใน `summary`/`round` = `{ kk: { total, bill_count, draft_count, sections: { production, front, central, none } }, sk: {…}, none: { …, sections: { none } } }` มีครบทุกช่องเสมอ · ใน `round` คิดจากทั้งรอบ (ก่อนกรองที่ลงของ) ใช้ทำเส้นแบ่งและตารางที่ × ส่วนในใบพิมพ์
- บิลซ้ำ ใบรับของ การจ่าย และงานของตัวอ่าน iMac ไม่ดูที่ลงของ

## บั๊กที่รู้แล้ว
| รหัส | ระดับ | ตำแหน่ง | อาการ | วิธีแก้ที่เสนอ | สถานะ |
|---|---|---|---|---|---|

## จุดเชื่อมระบบอื่น
- อ่าน `receiving_documents` (receiving-app) เพื่อเตือน "รับของแล้ว/ยอดไม่ตรงใบรับ" · ใช้ตัวอ่าน OCR และคำสั่งกลางของระบบรับสินค้า
- LINE OA การบัญชี + ตัวเฝ้าบน iMac (พิมพ์ผลในแชท ไม่ใช้ push)
