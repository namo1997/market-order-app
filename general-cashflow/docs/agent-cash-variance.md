# ช่องทาง agent ตรวจเงินขาด/เกิน (18 ธ.ค. 2569)

ช่องทางให้ AI agent (Claude บน iMac) อ่านวันที่เงินขาด/เกินที่ยังไม่ปิด แล้วตรวจ แก้ยอด และยืนยัน ผ่าน endpoint เดิมของใบรับเงินเท่านั้น
ไม่มีตารางใหม่ ไม่มี logic เขียนใหม่ ทุกการเขียนต้องมีเหตุผล และบันทึกว่า agent เป็นคนทำ

โค้ด: `server/src/agentAccess.js` (กุญแจ สิทธิ์ ด่านเขียน), `server/src/domain/agentPolicy.js` (ระดับสิทธิ์ เส้นทางที่อนุญาต ค่าตั้ง), `server/src/agentCashVariance.js` (หน้าอ่าน)
เทสต์: `server/test/agentAccess.test.js`, `server/test/agentCashVariance.test.js`

## กุญแจ

- รูปแบบ `cfagent_<สุ่ม 48 ตัว hex>` ส่งเป็น `Authorization: Bearer <กุญแจ>`
- Railway เก็บแค่ SHA-256 ของกุญแจ (`CASHFLOW_AGENT_TOKEN_SHA256`) ตัวแปรหลุดก็เอาไปใช้แทนกุญแจไม่ได้ ใส่ได้หลายค่าคั่นด้วย `,` (ไว้เปลี่ยนกุญแจโดยไม่ต้องหยุด)
- ไม่ตั้งตัวแปรนี้ = ช่องทาง agent ปิด (ตอบ 401 `agent_disabled`) ตั้งค่าผิดรูปแบบก็ปิดเหมือนกัน ไม่เปิดกว้างขึ้น
- ไม่ใช้ PIN แอดมินร่วม และ JWT ของคนอ้างเป็น agent ไม่ได้
- สร้างกุญแจบน iMac (เก็บไว้ที่ `~/.config/cashflow-agent/token` สิทธิ์ 600 ห้ามพิมพ์ค่าออกมา):

```bash
mkdir -p ~/.config/cashflow-agent && umask 077 && printf 'cfagent_%s' "$(openssl rand -hex 24)" > ~/.config/cashflow-agent/token
shasum -a 256 < ~/.config/cashflow-agent/token | cut -d' ' -f1   # ค่านี้ให้เจ้าของใส่ CASHFLOW_AGENT_TOKEN_SHA256 ที่หน้าเว็บ Railway
```

## ระดับสิทธิ์ (`CASHFLOW_AGENT_SCOPE`) — เจ้าของเลือก

| ระดับ | ทำได้ | ใช้ endpoint |
|---|---|---|
| `read` (ค่าเริ่มต้น) | อ่านรายการขาด/เกิน ใบรับเงิน รูป | `GET /api/agent/cash-variance`, `GET /api/daily-receipts/:id`, `GET /api/attachments/:id/file` |
| `report` | + แจ้งปัญหา (อธิบายส่วนต่าง) | `POST /api/daily-receipts/:id/issues` |
| `review` | + แก้ยอดแคชเชียร์/ยอดตรวจ, ยืนยันตรวจ, ส่งกลับให้แก้ | `PUT .../cashier-amounts`, `.../statement-amounts`, `.../check`, `.../request-correction` |
| `close` | + ปิดวัน | `PUT .../close` |

- นอกจาก 7 เส้นทางในตารางนี้ agent เรียกอะไรไม่ได้เลย (403 `agent_route_not_allowed`) เช่น ส่งยอดแทนแคชเชียร์ ปิดเรื่องปัญหา แก้หลังปิดวัน ตั้งค่า P&L
- ระดับไม่พอ = 403 `agent_scope_too_low`
- route เดิมยังเช็คสถานะเอกสารและสิทธิ์ของตัวเองเหมือนกับคน

ข้อจำกัดเสริม (ใช้กับทุกการเขียน):
- `CASHFLOW_AGENT_BRANCHES=KK,SK` แก้ได้เฉพาะสาขาที่ระบุ (ว่าง = ทุกสาขา) — 403 `agent_branch_not_allowed`
- `CASHFLOW_AGENT_MAX_AGE_DAYS=45` แก้ได้เฉพาะเอกสารย้อนหลังไม่เกินกี่วัน (0 = ไม่จำกัด) — 403 `agent_receipt_too_old`
- ปิดด่วน: ลบ `CASHFLOW_AGENT_TOKEN_SHA256` แล้ว redeploy หรือปิดผู้ใช้ `agent_claude` (is_active = 0) ซึ่งมีผลภายใน 1 นาทีโดยไม่ต้อง deploy

## ผู้ใช้ agent และ audit

- ระบบสร้างผู้ใช้ `agent_claude` ชื่อ `Claude (AI agent)` ให้เองครั้งแรก เก็บในตาราง users เป็น role `auditor` (เพราะคอลัมน์ role เป็น ENUM และเจ้าของสั่งไม่แก้ฐาน) รหัสผ่านสุ่มที่ไม่มีใครรู้ เข้าระบบด้วยรหัสผ่าน PIN หรือ Google ไม่ได้
- ระหว่างคำขอ role คือ `agent` จึงบันทึก `audit_logs.actor_role = 'agent'` และ `decision_events.actor_role = 'agent'`
- ถ้ามีผู้ใช้ชื่อนี้อยู่แล้วแต่ไม่ใช่ของ agent (ชื่อหรือ role ไม่ตรง) ระบบไม่ยึดมา และปิดช่องทาง agent

## เขียน: ต้องมีเหตุผลทุกครั้ง

- header `X-Agent-Reason: <เหตุผล>` เข้ารหัสแบบ URI (`encodeURIComponent`) เพราะ header ส่งภาษาไทยตรงๆ ไม่ได้ ยาว 5–1000 ตัวอักษร ไม่มี = 422 `agent_reason_required`
- ระบบสร้าง `decision_events` ให้เอง: `reason_code = 'agent'`, `reason_text` = เหตุผล, `entity_type = 'daily_receipt'`, `entity_id` = เลขเอกสาร, `context_snapshot` (สาขา วันที่ สถานะก่อนแก้ ระดับสิทธิ์), payload ที่ส่ง และผลสำเร็จ/ล้มเหลว
- ทำทุกครั้งไม่ว่า `CASHFLOW_DECISION_REASON_REQUIRED` จะเป็นค่าอะไร ไม่ต้องเรียก `/api/decision-contexts` เอง
- ตัวอย่าง:

```bash
TOKEN=$(cat ~/.config/cashflow-agent/token)
curl -s -X PUT "$BASE/api/daily-receipts/123/check" \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -H "X-Agent-Reason: $(node -e 'process.stdout.write(encodeURIComponent(process.argv[1]))' 'นับเงินสดจากรูปได้ 26,700')" \
  -d '{"lines":[{"id":456,"statement_amount":26700,"variance_reason":"ทอนผิดโต๊ะ 4"}]}'
```

## อ่าน: `GET /api/agent/cash-variance`

ค่าเริ่มต้น 14 วันล่าสุด (รวมวันนี้) ทุกสาขา เฉพาะวันที่ยังไม่ปิดและมีส่วนต่าง

| พารามิเตอร์ | ความหมาย |
|---|---|
| `branch=KK,SK` | กรองสาขา (รหัสผิด = 400) |
| `days=14` | จำนวนวันย้อนหลัง 1–62 |
| `from`, `to` | ช่วงวันที่ YYYY-MM-DD ไม่เกิน 62 วัน |
| `receipt_id=123` | เอกสารเดียว ทุกสถานะ |
| `include_matched=1` | รวมวันที่ตรง |
| `include_closed=1` | รวมวันที่ปิดแล้ว |
| `include_history=0` | ไม่เอาประวัติ (เร็วขึ้น) |

แต่ละวัน (`data.days[]`):
- `receipt_id`, `date`, `branch_code`, `status`, `over_threshold` (ส่วนต่างเกิน 100 บาท)
- `amounts`: `pos_total` (ยอด POS ล่าสุด), `morning_float`, `should_have` (ยอดที่ควรมี = POS + เงินทอนตั้งต้น ± มัดจำ), `cashier_counted` (ยอดที่แคชเชียร์ลง), `real_money` (เงินเข้าจริง), `verified_received` (ยอดตรวจแล้ว)
- `variance`: `real` (เงินเข้าจริงรวมเทียบ POS รวม — ตัวตัดสินตามกติกาเจ้าของ 15 ธ.ค.), `cashier` (ตัวเลขแคชเชียร์), `decisive`, `direction` (SHORT/OVER/MATCH), `explained_by_issues`, `unexplained`, `by_group` (คำใบ้รายกลุ่ม POS อาจกดช่องทางผิด)
- `lines[]`: ยอด POS, ยอดแคชเชียร์, ยอดตรวจ (`verified_amount`), เงินเข้า, เงินจริง (`real_amount`, `real_basis`), สถานะเงิน, เหตุผลส่วนต่าง
- `waiting_channels`, `reasons`, `review_note`, `correction_note`, `issues`, `misc_items`
- `attachments[]` พร้อม `url` (เปิดด้วยกุญแจเดียวกัน)
- `history[]` (audit_logs: ใครทำอะไร ก่อน/หลัง `by_agent`), `decisions[]` (เหตุผลที่บันทึก `by_agent`)
- `actions`: endpoint ที่สถานะตอนนี้อนุญาต พร้อมรูปแบบ body
- `data.not_comparable[]`: วันที่ยังเทียบไม่ได้ (ไม่มีเอกสาร ยังไม่ส่งยอด ยังไม่ดึง POS)

คนที่มีสิทธิ์ `report:overview` (auditor/recorder/admin) อ่าน endpoint นี้ด้วย JWT ปกติได้ด้วย
