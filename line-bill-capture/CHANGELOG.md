## 2026-12-15 — เทสต์ข้อมูลจริงแบบจำลองในเครื่อง: เจอว่าตัวที่ปล่อยยังไม่ทำงาน แก้แล้ว (ยังไม่ปล่อย)

เจ้าของสั่ง "เทสข้อมูลจริง แบบจำลองในเครื่องหน่อย" หลังปล่อย a2563c53

- **วิธีเทสต์:** สำเนาฐานข้อมูล Production แบบอ่านอย่างเดียว และรูปจริง 5 ใบ ไว้ที่ `/Volumes/ข้อมูล/ทดสอบระบบ/line-bill-capture/a925e13-realdata/` (ดู result.md)
  - เปิดเซิร์ฟเวอร์ในเครื่องโดยไม่มี token LINE (ส่งอะไรออกไม่ได้)
  - ใช้ตัวอ่านบิลตัวจริงของ iMac (Codex) อ่าน 5 รูปใหม่
- **รอบ 1 (โค้ดที่ปล่อยแล้ว f0cbbfd):** ไม่ผ่าน AI ตอบ `post_intent=unknown` ทุกใบ รวมรูปที่น้าจุ่มวงที่อยู่ (#8943) ระบบจริงจึงยังเตือนเหมือนเดิม
  - สาเหตุ: ตัวอ่านบน iMac บังคับตอบตาม `BILL_CAPTURE_ANALYSIS_SCHEMA` แต่ยังไม่มี `post_intent` ใน schema
  - เทสต์เดิมไม่เจอ เพราะใช้ AI จำลองที่ไม่ผ่าน schema
- **แก้ (7ae2486):** เพิ่ม `post_intent` (enum submit/discussion/unknown) ใน schema และ required เพิ่มเทสต์ใน `ai-rules-test.mjs` ว่า schema ต้องมีช่องนี้และทุกช่องต้อง required
- **รอบ 2 (7ae2486) ผ่าน:**
  - #8943 น้าจุ่มส่งบิลนิวสตาร์ 00085 ซ้ำเพื่อวงที่อยู่ → `discussion` ยังจัดเป็นซ้ำ แต่ไม่เตือน (log `skipped (discussion_repost)`)
  - #7174 J. ส่งบิล CP 3,049.50 ซ้ำวันรุ่งขึ้นพร้อมแจ้งยอด → `submit` เตือน
  - #8937 (บิลนิวสตาร์ใบแรก) และ #7502, #8710 (ถ่ายซ้ำพร้อมกัน) → `submit`
  - เลขที่และยอดที่อ่านได้ตรงกับของเดิมทุกใบ
- **ผลเทสต์ commit 7ae2486** (สำเนาที่ `/Volumes/ข้อมูล/ทดสอบระบบ/line-bill-capture/7ae2486/`)
  - `npm run check` ผ่าน: duplicate-chat-alert 100 ข้อ, duplicate-alert 57 ข้อ, AI rules, mobile3 25 ข้อ และ build ได้
  - `npm run smoke` ผ่าน
  - ปรับเงื่อนไขที่อยู่เทสต์แบบเดียวกับรอบก่อน ดู guard-adjusted.txt
- **Deploy แล้ว 15 ธ.ค. 2569 ราว 21:55 (เวลาไทย)** เจ้าของสั่ง "ปล่อยเลย"
  - Railway deployment `a1d2339b-4f7d-49ed-bfcf-3ba07ece22b3` SUCCESS จาก commit 3ee9ffe (โค้ดเท่ากับ 7ae2486 ที่เทสต์) ก่อนหน้านี้คือ `a2563c53`
  - ถือกุญแจ `lbc/production` แล้วปล่อยแล้ว ไม่ได้แก้ค่าตั้ง Railway
  - หลังปล่อย: `/health` 200, เริ่มระบบปกติ log ไม่มี error, `/api/chat-relay` ไม่มี token 401
  - hash ไฟล์บน Production ตรงกับ commit 4/4 และ ai-worker.js บน Production มี post_intent ใน schema แล้ว
  - ยังไม่ได้เห็นกับบิลจริงบน Production: รอมีคนส่งบิลเดิมซ้ำเพื่อคุยในกลุ่ม แล้วดู log `discussion_repost`

## 2026-12-15 — อ่านแชทก่อนเตือนบิลซ้ำ (เจ้าของสั่ง "ให้อ่านแชทก่อนเตือนด้วย")

- **Deploy แล้ว 15 ธ.ค. 2569 ราว 20:49 (เวลาไทย)** จาก iMac เจ้าของสั่ง "ให้อ่านแชทก่อนเตือนด้วย" หลังรู้ว่าต้องปล่อยใหม่ 1 รอบ
  - Railway deployment `a2563c53-bd3e-4dba-8b3c-d2e3d5b84620` SUCCESS จาก commit f0cbbfd (branch `claude/lbc-dup-chat-context-20261215` บน GitHub) ก่อนหน้านี้คือ `003545a7`
  - ปล่อยจาก worktree ที่สะอาดตรง commit ด้วย `railway up . --path-as-root --no-gitignore` ถือกุญแจ `lbc/production` แล้วปล่อยแล้ว ไม่ได้แก้ค่าตั้ง Railway
  - หลังปล่อย: `/health` 200, เริ่มระบบปกติ log ไม่มี error, `/api/chat-relay` ไม่มี token 401 มี token 200 คิวว่าง
  - hash ไฟล์บน Production ตรงกับ commit 4/4 (`src/duplicate-alert.js`, `src/ai-worker.js`, `src/db.js`, `src/external-ai.js`)
  - `lbc/production-base` ไม่ใช่ต้นทางของ branch นี้ (ค้างที่ 29 ต.ค.) จึงเลื่อนแบบ fast-forward ไม่ได้ ไม่ได้แตะ
  - ยังไม่ได้เห็นกับบิลจริง: รอมีคนส่งบิลเดิมซ้ำเพื่อคุยในกลุ่ม แล้วดู log `discussion_repost`

- **ที่มา:** 15 ธ.ค. 19:03 น้าจุ่มส่งบิลนิวสตาร์ ฟู้ดเซอร์วิส เลขที่ 00085 ยอด 6,413 (ใบเดียวกับที่ J. ส่ง 18:15) ซ้ำเข้ากลุ่มสันกำแพง
  - ส่งมาเพื่อวงที่อยู่แล้วพิมพ์ "ให้แจ้งเปลี่ยนที่อยู่ตามสถานที่ส่งของจริงค่ะ" ไม่ได้ส่งมาเบิก
  - ระบบจัดเป็นซ้ำถูกต้อง (item 8943 ซ้ำกับ 8937) แต่เตือนในกลุ่มและแท็กน้าจุ่มเอง ซึ่งไม่จำเป็น
  - เดิม AI อ่านแชทรอบรูปตอนอ่านบิลอยู่แล้ว แต่ขั้นเตือนบิลซ้ำไม่ได้ใช้
- **แก้:** ตอนอ่านบิล AI ตอบเพิ่ม `post_intent` (`submit` / `discussion` / `unknown`) จากแชทรอบรูปและรอยวงบนรูป เก็บใน `ai_result_json`
  - รูปใหม่เป็น `discussion` (ส่งบิลเดิมซ้ำเพื่อคุยหรือขอแก้) → ไม่ใส่คิวเตือน log `duplicate chat alert skipped (discussion_repost)`
  - บิลยังถูกจัดเป็น `duplicate` เหมือนเดิม ยอดไม่ถูกนับหรือจ่ายซ้ำ
  - ขอให้โอนหรือทวงโอนนับเป็น `submit` เสมอ ส่วน `unknown` หรืออ่านผลไม่ได้ ยังเตือนเหมือนเดิม
  - ใช้กับทั้ง "น่าจะซ้ำ" และ "อาจซ้ำ" ดูเฉพาะรูปใหม่ ไม่ดูว่าบิลเดิมส่งมาเพื่ออะไร
  - ไม่เปลี่ยนตาราง ไม่เปลี่ยนค่าตั้ง Railway ตัวอ่านบน iMac ไม่ต้องแก้ (รับ prompt จากเซิร์ฟเวอร์)
  - ข้อจำกัด: ถ้าคนส่งพิมพ์อธิบายหลัง AI อ่านรูปเสร็จแล้ว AI จะไม่เห็นข้อความนั้น และจะเตือนตามเดิม
- **ไฟล์:** `src/ai-worker.js` (prompt, normalizeAnalysis, mock), `src/duplicate-alert.js` (`postIntentOf`, เหตุผล `discussion_repost`), `src/db.js` (`getDuplicateAlertOriginal` ดึง `ai_result_json`), เทสต์ `scripts/duplicate-chat-alert-test.mjs`, `scripts/ai-rules-test.mjs`
- **ผลเทสต์ commit a7ced01 บน iMac** (สำเนาที่ `/Volumes/ข้อมูล/ทดสอบระบบ/line-bill-capture/a7ced01/`)
  - `npm run check` ผ่านทุกขั้นฝั่งเซิร์ฟเวอร์
    - duplicate-chat-alert-test 100 ข้อ (เพิ่มกรณีส่งมาคุย ทั้งกติกาและรันเซิร์ฟเวอร์จำลองจริง)
    - duplicate-alert-test 57 ข้อ, AI rules, external AI runner ผ่าน
  - mobile3 25 ข้อ และ build ได้ (ต้อง `npm ci` ใน `mobile-admin-v3` ของสำเนาก่อน)
  - `npm run smoke` ผ่าน
  - ปรับเงื่อนไขที่อยู่เทสต์แบบเดียวกับรอบก่อน ดู guard-adjusted.txt และตั้ง `SOLAO_TEST_OUTPUT_DIR` เป็นโฟลเดอร์ reports ของสำเนา
- **เทียบ Production:** ต่างจาก commit ที่ปล่อยล่าสุด (beeb5ee, deployment `003545a7`) เฉพาะไฟล์ข้างบนกับเอกสาร

## 2026-12-14 — เปิดแจ้งบิลซ้ำให้กลุ่มสันกำแพง (เจ้าของสั่ง "เปิดสันกำแพงเลย")

- ราว 14:35 (เวลาไทย) จาก iMac ถือกุญแจ `lbc/production` แล้วปล่อยแล้ว
- ตั้ง `LINE_BILL_CAPTURE_DUPLICATE_ALERT_GROUPS` ด้วย `--stdin --skip-deploys` ให้มี 2 กลุ่ม แท็ก Jum ทั้งคู่
  - คันคลอง `C92c8a7b…` (เดิม)
  - สันกำแพง `C987d13b…` (ใหม่)
- deploy ใหม่ให้ค่าตั้งมีผล: Railway deployment `003545a7-bf8c-4b29-9687-105c47b8dbb4` SUCCESS จาก commit beeb5ee
  - ต่างจาก be39c6c ที่เทสต์ไว้แค่ CHANGELOG.md ก่อนหน้านี้คือ `16265f23`
- หลังปล่อย: เริ่มระบบปกติ log ไม่มี error `/api/chat-relay` ตอบ 200 ingest ไม่มีรูปค้าง
- เครื่องร้านจับคู่ห้องแชทสันกำแพงไว้แล้วตั้งแต่แรก (`C2c7cd3d…`) ยังไม่มีบิลซ้ำจริงในกลุ่มนี้ให้เห็นผล
- เจ้าของสั่งยกเลิกข้อความเตือนทดสอบในกลุ่มคันคลอง (14:19) ทำไม่ได้
  - หน้าแชท LINE OA ตอบ 403 `unavailable_region` ตอนเรียก `messages/{id}/unsend`
  - Messaging API ก็ไม่มีคำสั่งยกเลิกข้อความ ข้อความจึงยังอยู่ในกลุ่ม

## 2026-12-14 — ขึ้น "อ่านแล้ว" ให้ข้อความในกลุ่มบิล และแจ้ง "อาจซ้ำ" ให้บิลที่ไม่มีเลขที่

เจ้าของลองส่งบิลเก่าจากอัลบั้มเข้ากลุ่มคันคลองหลัง deploy ชั้น 2 (#8816 เวลา 13:56) แล้วถาม "รอบนี้ทำไมบิลไม่ขึ้นอ่านแล้ว"

- **Deploy แล้ว 14 ธ.ค. 2569 ราว 14:11 (เวลาไทย)** จาก iMac เจ้าของสั่ง "แก้เลย"
  - Railway deployment `16265f23-eb9f-468c-b7b8-d5873e397484` SUCCESS จาก commit be39c6c ก่อนหน้านี้คือ `81bc9330` (496673b)
  - ถือกุญแจ `lbc/production` ตอน deploy แล้วปล่อยแล้ว ไม่ได้เปลี่ยนค่าตั้ง Railway
  - หลังปล่อย: เริ่มระบบปกติ log ไม่มี error
    - `/api/chat-relay` ตอบ 200 คิวว่าง
    - ingest ไม่มีรูปค้าง
    - ตัวพิมพ์บน iMac หมดเวลารอ 1 รอบ (14:11:26) ช่วงระบบเริ่มใหม่
  - **ลองกับของจริงแล้ว 14:14–14:19:** เจ้าของส่งบิล CardX ใบเดิมจากอัลบั้ม (#8818)
    - AI อ่านเสร็จ 14:18 ระบบใส่คิว `item 8818 possible duplicate of 8798`
    - iMac พิมพ์เข้ากลุ่มคันคลองในนามบอทบิลตอน 14:19:44 แท็ก Jum ติด (LINE ตอบกลับมามี mentionees)
    - ไม่มี log `mark as read failed` ส่วนที่ขึ้น "อ่านแล้ว" ในมือถือ รอเจ้าของยืนยัน

- **ทำไมไม่ขึ้นอ่านแล้ว:** 13:23 เปิดแชทของบอทบิลเพื่อให้เครื่องร้านพิมพ์เข้ากลุ่มได้
  - LINE เขียนไว้ว่าเปิดแชทแล้วจะไม่ขึ้นอ่านแล้วให้เอง ตอนปิดแชทจะขึ้นให้ทุกข้อความ
  - แก้แล้ว: ระบบบิลสั่ง markAsRead ทุกข้อความที่เก็บแล้ว (`src/read-receipt.js`)
    - ใช้ `markAsReadToken` ที่ LINE ส่งมากับ webhook (มีทั้งในกลุ่มและแชทส่วนตัว)
    - ไม่ใช่การส่งข้อความ ไม่นับโควตา
    - ปิดได้ด้วย `LINE_BILL_CAPTURE_MARK_AS_READ=0`
  - ลองเรียก API นี้จริงแล้วกับข้อความทดสอบของเจ้าของ (#8816 "ทดสอบ") ได้ 200
- **ทำไมบอทไม่เตือนบิลซ้ำ:** บิลบริษัท คาร์ด เอกซ์ 16,628.35 (#8816 กับ #8798 ที่ส่งตอน 10:48) ไม่มีเลขที่ทั้งคู่
  - กติกาเดิมของ AI ต้องมีเลขที่ จึงจับไม่ได้
  - เพิ่มกติกา "อาจซ้ำ" สำหรับแจ้งเตือนอย่างเดียว ไม่เปลี่ยนสถานะบิล:
    - กลุ่มเดียวกัน
    - ผู้ขายเดียวกัน: เลขผู้เสียภาษีตรงกัน หรือชื่อตรงกันเมื่อตัดคำว่า บริษัท/จำกัด
    - ยอดเท่ากันถึงสตางค์
    - ส่งก่อนหน้าไม่เกิน 14 วัน
    - มีอย่างน้อย 1 ใบที่ไม่มีเลขที่
  - ข้อความขึ้นต้น "⚠️ บิลนี้อาจซ้ำกับบิลที่เคยส่งแล้ว" และมีบรรทัด "บิลไม่มีเลขที่ให้เทียบ แต่ร้านเดียวกันและยอดเท่ากัน"
  - ยังใช้ทุกกติกาเดิมของชั้น 2: เว้น 30 นาที ไม่แจ้งบิลที่ส่งมาเกิน 3 ชม. และเฉพาะกลุ่มที่เปิด
  - ลองกับบิลจริงย้อนหลัง 80 วันแบบอ่านอย่างเดียว: 889 ใบ (ไม่มีเลขที่ 296 ใบ) เข้ากติกา 2 คู่
    - #8816/#8798 คือบิลที่เจ้าของลอง
    - #7144/#6766 พี่ม่อน 4,900 ห่างกัน 7 วัน
- ผลเทสต์บนไดรฟ์ข้อมูล (รอบพัฒนา): duplicate-chat-alert-test ผ่าน 90 ข้อ (เพิ่มเรื่องอาจซ้ำและอ่านแล้ว) และ duplicate-alert-test ผ่าน 57 ข้อ
- ผลเทสต์ commit eac3b60 บน iMac (สำเนาจาก `git archive` ที่ `/Volumes/ข้อมูล/ทดสอบระบบ/line-bill-capture/eac3b60/`)
  - `npm run check` ผ่านทุกขั้น
    - duplicate-chat-alert-test 90 ข้อ
    - duplicate-alert-test 57 ข้อ
    - mobile3 25 ข้อ และ build ได้
  - `npm run smoke` ผ่าน
  - ปรับเงื่อนไขที่อยู่เทสต์แบบเดียวกับรอบก่อน ดู guard-adjusted.txt

## 2026-12-14 — แจ้งบิลซ้ำชั้น 2: AI เจอบิลเดิมที่เป็นไฟล์ใหม่ → เครื่องร้านพิมพ์เตือนในกลุ่ม

- **Deploy แล้ว 14 ธ.ค. 2569 ราว 13:47 (เวลาไทย)** จาก iMac
  - Railway deployment `81bc9330-d868-4733-938a-0eb04971d2f2` SUCCESS จาก commit 496673b ก่อนหน้านี้คือ `bc16cfdb` (49354af)
  - ถือกุญแจ `lbc/production` ตอน deploy แล้วปล่อยแล้ว
  - ตั้ง `LINE_BILL_CAPTURE_CHAT_RELAY_TOKEN` ด้วย `--stdin --skip-deploys` ค่าอยู่ใน iMac ที่ `~/.config/line-bill-capture-relay/token`
  - กลุ่มที่เปิดยังเป็นคันคลองกลุ่มเดียว (ค่าเดิม)
  - หลังปล่อย: เริ่มระบบปกติ log ไม่มี error
    - `/api/chat-relay` ไม่มี token ตอบ 401 มี token ตอบ 200 คิวว่าง
    - ingest ไม่มีรูปค้างหรือโหลดพลาด
    - ตั้งแต่ 13:17 ยังไม่มีข้อความใหม่เข้ากลุ่มบิล หน้าแชทก็ไม่มีเหมือนกัน แปลว่ากลุ่มเงียบเอง
  - เปิดตัวพิมพ์บน iMac (`~/line-booking-watch`, `billDuplicateRelay.enabled`) ตอน 13:49 ทำงานปกติ
  - ยังไม่ได้ลองกับรูปจริง

- ทำไม: เจ้าของลองส่งบิลเก่าจากอัลบั้มมือถือ (14 ธ.ค. 13:15, รูป #8814) ไฟล์ไม่ตรงรูปเดิม บอทชั้นแรกเลยเงียบ
  เจ้าของสั่ง "ทำทั้ง 2 ชั้น แต่ใช้การให้เราพิมพ์ตอบในกลุ่ม"
- ลองเทียบหน้าตารูปกับบิลจริง 485 ใบ (20 ต.ค.–14 ธ.ค. อ่านอย่างเดียวผ่าน railway ssh แล้ว) ใช้ไม่ได้ จึงไม่ทำ
  - บิลคนละใบของร้านเดียวกันหน้าตาเหมือนกันจนแยกไม่ออก ทั้งภาพย่อหยาบและละเอียด 64×64
    เช่น KSM 6,545 กับ 6,830 ซานต้าคิง 11,635 กับ 12,800
  - บิลซ้ำจริงที่ถ่ายใหม่กลับต่างกันมาก
  - ถ้าใช้วิธีนี้ระบบจะเตือนผิด แล้วคนโอนอาจไม่จ่ายบิลจริง
- ทำแทน: ตอน AI อ่านแล้วจัดบิลเป็นซ้ำ (เลขที่ ยอด และผู้ขายหรือเลขภาษีตรงบิลเดิมในกลุ่มเดียวกัน ใช้กติกาเดิม)
  ระบบใส่คิว `duplicate_chat_alerts` 1 แถวต่อรูป
  - เครื่องร้าน (iMac) มารับคิวผ่าน `/api/chat-relay` ด้วย `LINE_BILL_CAPTURE_CHAT_RELAY_TOKEN`
  - แล้วพิมพ์เข้ากลุ่มผ่านหน้าแชท LINE OA ในนามบอทบิล ซึ่งไม่นับโควตา
  - ไม่มี push
- กติกา: ใช้กลุ่ม คนที่แท็ก และระยะห่าง 30 นาทีเดียวกับชั้นแรก (`LINE_BILL_CAPTURE_DUPLICATE_ALERT_GROUPS`)
  - บิลเดิมต้องเป็นบิล
  - รูปที่ส่งมาเกิน 3 ชม. ไม่แจ้ง (กันกรณีกดอ่านซ้ำย้อนหลัง)
  - คิวที่ค้างเกิน 3 ชม. หมดอายุ ไม่ส่ง
  - ไม่ตั้ง token = ไม่ทำงาน
- ข้อความ: "⚠️ บิลนี้น่าจะซ้ำกับบิลที่เคยส่งแล้ว" ตามด้วย
  - รูปใหม่ ส่งเมื่อไหร่ โดยใคร
  - บิลเดิม ส่งเมื่อไหร่ โดยใคร
  - ร้าน เลขที่ ยอด
  - สถานะการจ่ายในระบบ
  - แท็กคนโอน
- ฐานข้อมูล: เพิ่มตาราง `duplicate_chat_alerts` อย่างเดียว ไม่แก้ตารางเดิม ไม่เปลี่ยนสถานะรูป
- เทสต์ `scripts/duplicate-chat-alert-test.mjs` (อยู่ใน `npm run check`)
  - กติกาตัดสิน
  - token: ไม่มี token, token ผิด และ cookie ผู้ดูแล ต้องถูกปฏิเสธ
  - เซิร์ฟเวอร์จริงกับ AI จำลอง: บิลเดิมที่เป็นไฟล์ใหม่ต้องเข้าคิว 1 ครั้ง ส่วนรูปเก่าเกิน 3 ชม. และกลุ่มที่ไม่ได้เปิดต้องไม่เข้าคิว
  - จอง → ส่งไม่ได้ชั่วคราว → จองใหม่ → ส่งแล้ว ไม่ออกมาซ้ำ
  - AI อ่านซ้ำทั้งรอบต้องไม่เข้าคิวเพิ่ม
  - ไม่มี push หรือ reply ออกไป
  - รอบพัฒนาบนไดรฟ์ข้อมูล: ผ่าน 56 ข้อ และ duplicate-alert-test เดิมยังผ่าน 57 ข้อ
- ผลเทสต์ commit d23795f บน iMac (สำเนาจาก `git archive` ที่ `/Volumes/ข้อมูล/ทดสอบระบบ/line-bill-capture/d23795f/`)
  - `npm run check` ผ่านทุกขั้น
    - duplicate-chat-alert-test 56 ข้อ
    - duplicate-alert-test 57 ข้อ
    - mobile3 25 ข้อ และ build ได้
  - `npm run smoke` ผ่าน
  - ข้อยกเว้นของสภาพแวดล้อมเทสต์เหมือนรอบก่อน ดู guard-adjusted.txt

## 2026-12-14 — บอทตอบในกลุ่มเมื่อมีรูปบิลเดิมถูกส่งซ้ำ (branch claude/lbc-duplicate-alert-20261214)

- **Deploy แล้ว 14 ธ.ค. 2569 12:57 (เวลาไทย)** จาก iMac
  - Railway deployment `bc16cfdb-b769-4941-85c8-d46bdfc51b3f` SUCCESS จาก commit 49354af ก่อนหน้านี้คือ `4150fdb7` (a64566c)
  - ถือกุญแจ `lbc/production` ตอน deploy แล้วปล่อยแล้ว
  - ตั้ง `LINE_BILL_CAPTURE_DUPLICATE_ALERT_GROUPS` ด้วย `--skip-deploys` ให้เปิดเฉพาะกลุ่มคันคลอง แท็ก Jum
  - หลังปล่อย: เริ่มระบบปกติ log ไม่มี error ข้อความใหม่เข้าและถูกเก็บครบ (pending 0 / failed 0)
  - `lbc/production-base` ไม่ได้เลื่อน เพราะไม่ใช่ต้นทางของ branch นี้ (ค้างที่ 29 ต.ค.) ต้องให้เจ้าของตัดสินใจ

- ที่มา: เจ้าของสั่ง 14 ธ.ค. 2569 กรณีจริงคือ 13 ธ.ค. 18:31 ในกลุ่มสันกำแพง มีคนส่งรูปบิลของวันที่ 11 ธ.ค. ซ้ำ (#8756→#8642 ซึ่งจ่ายแล้ว และ #8758→#8644) ระบบจับได้ทันทีแต่ไม่มีใครรู้ Jum มาเห็นเองตอน 19:26
- รูปที่เหมือนบิลเก่าในกลุ่มเดียวกันทุกจุด และส่งห่างจากของเดิมเกิน 30 นาที บอทจะตอบกลับรูปนั้นในกลุ่ม บอกว่าเคยส่งเมื่อไหร่ ใครส่ง ร้านอะไร ยอดเท่าไหร่ จ่ายแล้วหรือยัง และแท็กคนที่ตั้งไว้
- ใช้ reply API อย่างเดียว ซึ่งไม่นับโควตา ต้องตอบภายใน 1 นาที ถ้าเลยเวลาให้เงียบ ไม่มี push
- รูปเดิมเป็นสลิปหรือรูปอื่น ให้เงียบ กดส่งซ้ำภายใน 30 นาทีก็เงียบ
- บิลที่ถ่ายรูปใหม่ (ซ้ำแบบเลขบิลตรงกัน) ยังไม่แจ้ง เพราะ AI อ่านเสร็จเกิน 1 นาทีเสมอ
- ค่าตั้งใหม่ `LINE_BILL_CAPTURE_DUPLICATE_ALERT_GROUPS` ถ้าไม่ตั้งไว้คือปิด เป็นข้อยกเว้นเดียวของโหมดเงียบ ส่วน "ตรวจบิล" และ "แจ้งให้โอน" ยังปิดเหมือนเดิม
- ไม่แตะฐานข้อมูล: ไม่มีตารางหรือคอลัมน์ใหม่ และไม่เขียนข้อมูล มีแค่ฟังก์ชันอ่าน `getDuplicateAlertOriginal`
- ทดสอบ: `scripts/duplicate-alert-test.mjs` (ใหม่ อยู่ใน `npm run check`) เปิดเซิร์ฟเวอร์แบบจำลอง LINE พร้อมเปิดโหมดเงียบ ครอบคลุมกรณีตอบ ส่งซ้ำทันที รูปเดิมเป็นสลิป เลย 1 นาที และกลุ่มที่ไม่ได้เปิด
- ผลเทสต์ 14 ธ.ค. บน iMac commit 81a5e9e สำเนาอยู่ที่ `/Volumes/ข้อมูล/ทดสอบระบบ/line-bill-capture/81a5e9e/` (ไม่มี SSD ใช้ไดรฟ์ข้อมูลแทนตามกติกาเครื่อง)
  - `npm run check` ผ่านทุกขั้น รวม duplicate-alert-test ผ่าน 57 ข้อ และ mobile3 test 25 ข้อพร้อม build
  - `npm run smoke` ผ่าน (smoke ok)
  - เทสต์ 14 ไฟล์มีเงื่อนไขบังคับให้ไฟล์ชั่วคราวอยู่ที่ `/Volumes/SSD Files/SOLAO/` เฉพาะในสำเนาเทสต์ เปลี่ยนเงื่อนไขนี้เป็นไดรฟ์ข้อมูล และลบไฟล์ `._*` ที่ไดรฟ์ exFAT สร้างเอง ซึ่ง vitest เข้าใจผิดว่าเป็นเทสต์ รายละเอียดอยู่ใน `guard-adjusted.txt` ข้างสำเนา ไม่ได้แก้โค้ดที่ deploy
- ลองกติกากับเคสจริง 13 ธ.ค. (อ่านข้อมูลจาก Production อย่างเดียว):
  - #8756 ซ้ำกับ #8642 ซึ่งเป็นบิลบริษัท ซานต้าคิง 11,635 บาทที่จ่ายแล้ว → บอทจะตอบ
  - #8758 ซ้ำกับ #8644 ซึ่ง AI จัดเป็นรูปอื่น → บอทเงียบ

## 2026-12-11 — รูปที่ AI อ่านไม่ได้ต้องให้คนจัดการเองได้ (branch claude/lbc-ai-failed-manual-20261211, ยังไม่ deploy)

- ที่มา: Production #8437 (สันกำแพง 7 ธ.ค.) ล้มเหลวถาวรหลังลองครบ 8 ครั้ง แต่หน้าจอขึ้น "กำลังรอลองใหม่" ไม่มีปุ่มจัดเป็นอื่น ๆ และรอบค้าง 1 ตลอด
- หน้าจอ (แบบเดิม/Liquid Glass/โต๊ะเทียบ): รูปที่ล้มเหลวและไม่มีนัดลองใหม่ขึ้นป้าย "AI อ่านไม่ได้" พร้อมปุ่ม "จัดเป็นอื่น ๆ" และ "ให้ AI อ่านใหม่" (เฉพาะรูปนั้น); แท็บถังเปลี่ยนสีเตือน
- คนจัดประเภทรูปที่ AI ล้มเหลวเองแล้ว งานอ่านของรูปนั้นจบ (`ai_status='done'`, เก็บ `ai_error` เดิม) รอบไม่ค้างเพราะรูปนั้นอีก
- ตัวกวาดคิว: รูปที่ล้มเหลวชั่วคราวในครั้งสุดท้ายแต่ลองครบแล้ว ถูกปิดนัดลองใหม่ที่ไม่มีใครหยิบ
- ทดสอบ: `scripts/ai-unreadable-test.mjs` (ใหม่, อยู่ใน `npm run check`)

## 2026-12-09 — ปุ่ม "ปิด N รอบที่พร้อม" ในหน้าภาพรวม (branch claude/lbc-board-bugfix-20261209, ยังไม่ deploy)

- กดครั้งเดียวปิดทุกรอบที่พร้อมปิดของเดือน/กลุ่มที่ดูอยู่ (ไม่รวมวันนี้) ไม่มีหน้าต่างยืนยัน; โหมดโต๊ะเทียบมีปุ่มเดียวกัน
- `POST /api/admin/days/close-ready`: ปิดเฉพาะรอบที่ส่งมา ทีละรอบ ด้วยเกณฑ์เดียวกับปุ่มปิดรอบวันนี้ (รวมงานที่หน้าวันนับแต่เซิร์ฟเวอร์ไม่นับ) รอบที่ปิดแล้วไม่ปิดซ้ำ รอบที่ไม่ผ่านข้ามไปพร้อมเหตุผล
- ทุกรอบที่ปิดมี audit `day.close` ของตัวเอง (ผู้ปิด = ผู้ใช้งาน)
- ทดสอบ: `scripts/board-close-ready-test.mjs` (ใหม่)

## 2026-12-09 — แก้บั๊กหน้าภาพรวม/คิว AI 8 ข้อ (branch claude/lbc-board-bugfix-20261209, ยังไม่ deploy)

- คิว AI: รูปที่ค้าง processing หลังลองครบ 8 ครั้งถูกปิดเป็น "ล้มเหลว" เอง (worker, ตัวอ่านภายนอกตอนจอง, ตอนดูสถานะ) ป้าย "อ่านแล้ว 0/N" กับปุ่มอ่านใหม่ไม่ค้างอีก; อ่านต่อหลังพักคิวเริ่มนับครั้งใหม่
- ยอดปิดในปฏิทิน/ตารางรอบนับเฉพาะรอบที่ปิดอยู่; สีกลุ่มและกลุ่มที่เปิดเมื่อกดวันว่างใช้ลำดับคงที่ (id) ไม่สลับตามข้อความล่าสุด
- หน้าภาพรวมโหลดใหม่เองทุก ~60 วิ/เมื่อกลับมาที่แท็บ และไม่วาดใหม่ถ้าข้อมูลเท่าเดิม; เดือนใน URL ต้องเป็น 01–12
- เปลี่ยนหมวดเป็นอย่างอื่นที่ไม่ใช่บิล/สลิปแล้วล้างธงต้องตรวจยอด + ซ่อมแถวเก่าที่คนย้ายเป็น "อื่น ๆ" ตอนเริ่มระบบ
- ปิดรอบบันทึกชื่อผู้ปิด, เปิดรอบเองบันทึก `reopened_at` (ไม่ขึ้นป้ายเปิดใหม่อัตโนมัติ)
- ป้ายการ์ด: ปิดรอบแล้ว "จาก N รอบ", ยังไม่เข้าคู่ "ต้องแก้ยอด N รายการ"; การ์ดทำต่อในโหมดโต๊ะเทียบแสดงวันที่ไทย
- ทดสอบ: `scripts/board-bugfix-test.mjs` (ใหม่) + `db-repair-test.mjs`

## 2026-11-11 — AI แบบ subscription (Claude Code / Codex บน iMac) อ่านและจับคู่บิลได้ (ยังไม่ deploy)

- เจ้าของสั่ง "เขียนโค้ดให้ เอไอแบบ ซัพสคริปชั่นเข้าไปอ่านและจับคู่ได้ด้วย": เลือกได้ทั้ง Claude Code และ Codex, ให้รันบน iMac, ไม่ใช้ API เสียเงินสำรอง
- `AI_PROVIDER=external` (หรือ `subscription`) + `AI_EXTERNAL_RUNNER_TOKEN`: เซิร์ฟเวอร์ไม่เรียก AI เอง มี `/api/ai-runner/*` ให้ตัวอ่านจองรูปทีละใบ รับ prompt/schema เดียวกับ worker เดิม ส่งผลกลับแล้วผ่าน normalize/กฎแชท/ผูกข้อความเดิม และสั่งจับคู่บิล–สลิปหลังอ่านจบ (`src/external-ai.js`)
- `scripts/subscription-ai-runner.mjs` ไฟล์เดียวไม่พึ่ง npm: `run --agent claude|codex`, `status`, `install-launchd --interval 600 --load`; ตัด env ของ API เสียเงินก่อนเรียก CLI, โควตาหมด/ยังไม่ล็อกอินจะคืนรูปเข้าคิวโดยไม่นับครั้งแล้วหยุด
- เจ้าของย้ำให้รันบน iMac: เพิ่มคำสั่ง `doctor` ตรวจความพร้อม และคู่มือติดตั้งภาษาไทย `docs/SUBSCRIPTION_AI_IMAC_SETUP.md`
- refactor ai-worker: แยก `collectAnalysisContext` / `storeAnalysisResult` / `storeAnalysisFailure` / `finishAnalysisBatch` ใช้ร่วมกันกับ worker เดิม (พฤติกรรม openai/anthropic/mock ไม่เปลี่ยน)
- ทดสอบ: `scripts/external-ai-runner-test.mjs` (claude/codex ปลอม) + `npm run check` + `npm run smoke` ผ่านบน SSD (`reports/subscription-runner-check-20261111.log`); ลอง Codex ตัวจริงที่ล็อกอิน ChatGPT กับบิล/สลิปสังเคราะห์ อ่านถูก 1,250 บาท และเสนอคู่คะแนน 99. Claude Code บน MacBook นี้ยังไม่ได้ `/login` แบบ standalone จึงทดสอบได้แค่เส้นทางคืนคิวเมื่อใช้งานไม่ได้

## 2026-11-11 — แก้ Claude อ่านบิลไม่ได้ (HTTP 400 schema)

- หลังสลับ `AI_PROVIDER=anthropic` เมื่อ 9 พ.ย. 18:10 ทุกรูปอ่านไม่ผ่าน 67 รูป: Claude ไม่รับ `maxItems`/`minimum`/`maxLength` (จาก `src/invoice-line-items.js`) และจำกัด structured outputs ไว้ 16 ช่องแบบ null ได้ ขณะที่ schema อ่านบิลมี 42 ช่อง
- `toClaudeSchema` ตัดข้อจำกัดที่ Claude ไม่รับ; schema ที่เกิน 16 union (อ่านบิล) ส่ง schema ในข้อความแล้ว parse + เติม key ที่ขาดด้วย `conformToSchema`; schema เล็ก (ตรวจเหตุผลแก้หมวด) ยังใช้ structured outputs
- ทดสอบกับ Claude จริงด้วยบิลสังเคราะห์ 1 ใบ: อ่านหมวด/ยอด/ร้านถูก (~10.6k tokens); `anthropic-provider-test` ตรวจว่าไม่ส่ง format กับ schema ใหญ่

## 2026-11-09 — AI อ่านบิลใช้ Claude ได้ (เลือกด้วย AI_PROVIDER)

- เพิ่ม `AI_PROVIDER=anthropic` (หรือ `claude`) + `ANTHROPIC_API_KEY`; โมเดลเริ่มต้น `claude-sonnet-5-5` ตามที่เจ้าของเลือก, effort `medium`; ใช้ทั้งอ่านบิล/สลิปและตรวจเหตุผลแก้หมวด ผ่าน `@anthropic-ai/sdk` (`src/anthropic-vision.js`)
- ตอบเป็น JSON ตาม schema เดิม, เปิด refusal fallback ฝั่งเซิร์ฟเวอร์, แปลงรูป HEIC/รูปใหญ่เป็น JPEG ก่อนส่ง, คิดราคาตามตาราง Claude แทนค่า AI_*_USD_PER_MILLION ที่ตั้งไว้สำหรับ OpenAI
- ค่าเดิม `AI_PROVIDER=openai` ทำงานเหมือนเดิมทุกอย่าง; เทสต์ `scripts/anthropic-provider-test.mjs` ใช้เซิร์ฟเวอร์ปลอม ไม่เรียก API จริง

## 2026-10-12 — Local: ปุ่มหาบิลไม่เจอไม่แสดงขั้นตอนใบแทนใน Liquid Glass

- ยืนยันบั๊กบนเว็บจริง: เมนู ⋯ เรียกปุ่มเดิมได้ แต่รายละเอียดคำแนะนำยังปิดและถูก `gl-hide` ซ่อน จึงกดแล้วเหมือนไม่มีอะไรเกิดขึ้น
- เปิด disclosure เมื่อเลือกปัญหา และให้ Glass แสดงผลคำแนะนำ ช่องตรวจสอบ และปุ่มใบแทนเดิม โดยยังเก็บตัวเลือกปัญหาไว้ในเมนู ไม่มีการเปลี่ยน API ยอดเงินหรือกติกาลงค่าใช้จ่าย
- Node 24.19.0 บน SSD: syntax ผ่าน, workflow tests 6/6 ผ่าน; Chrome บน fixture สมมติยืนยันเมนู→สองช่องตรวจสอบ→เปิดฟอร์ม, ข้อเดียวไม่ปลดล็อก, เลือกปัญหาใหม่รีเซ็ตช่อง, non-purchase ไม่เสนอใบแทน, classic ใช้งานได้; DB สมมติ 7 ตารางไม่เปลี่ยน
- หลักฐาน: `/Volumes/SSD Files/SOLAO/market-order-system/runs/2026-10-12T08-40-39-726Z-3630a0bb/reports/` (`receipt-form-open-local.png`, `protected-fixture-verification.json`, `command.log`). การรันแรกขาด dotenv บนสำเนา SSD ถูกเก็บไว้เป็น failed run; ติดตั้ง dependencies บน SSD แล้วใช้ Node 24 ทดสอบใหม่ผ่าน
- ยังไม่ push/deploy ตามคำสั่งพัก deploy; Production ยังมีบั๊กเดิม ใช้ มุมมองและสี→แบบเดิม→แก้ปัญหารายการนี้→หาบิลไม่เจอ เป็นทางชั่วคราว เฉพาะรายการที่ยืนยันว่าเป็นค่าสินค้าหรือบริการ
- ต่อมาผู้ใช้อนุมัติ deploy เฉพาะปุ่มนี้: check/smoke ทั้งชุดผ่าน SSD run `2026-10-12T08-49-34-387Z-9d6c6ccb`; ก่อนปล่อย authenticated assets 38 ไฟล์ตรงกับชุด Production เดิม. Build attempts `5ea5f47c` และ `31dc463f` ไม่ได้ promote เพราะ parent `.ignore` ตัด dist แม้ใช้ `--no-gitignore`; เพิ่ม `.railwayignore` เฉพาะ service ให้รวม compiled Mobile เดิมที่ commit แล้ว พร้อมยกเว้น credentials/DB/output. หลักฐานอยู่ `/Volumes/SSD Files/SOLAO/line-bill-capture/releases/receipt-button-fix-20261012-f2e83d1/`
- ชุด `695ca3f` deploy `3ce40aa8-d2aa-4b02-a387-cfb3dfe3a898` สำเร็จและ hash assets 38 ไฟล์ตรง แต่ตรวจภาพพบคำแนะนำอยู่ใต้ส่วนที่มองเห็น จึงเพิ่ม focus/scroll เฉพาะการเลือกปัญหาจากเมนู เพื่อให้เห็นขั้นตอนทันที โดยไม่เลื่อนตอนโหลดข้อมูลใหม่

## 2026-10-11 — Production: เลือกยอดโอนของบิลตลาดที่ยอดไม่ตรงสลิป

- ผู้ใช้อนุมัติ “อัพได้เลยครับ”; Railway `74620c65-5e87-4b82-98ec-64af6bb1e9b2` SUCCESS จาก runtime commit `171ee67` (rebase บน P&L export v2 `77d0c2d`/`02ec6e1` ที่ deploy เป็น `8cfc761f` ระหว่างนั้น — ไม่ทับงาน P&L)
- ปัญหา: คู่ #490 บิลตลาด #956 (1 ส.ค.) ยอดซื้อ 14,927 เงินขาด -32 ระบบคำนวณยอดโอน 14,959 แต่แชทพิมพ์และสลิปโอน 14,927 → ต่าง 32 และไม่มีปุ่มแก้ (กฎตลาดปลดธงยอด)
- เพิ่ม `POST /api/admin/items/:id/market-transfer` (purchase/typed/manual) + กล่องในหน้าคู่และเมนู ⋯ “เลือกยอดโอนตลาด” บนโต๊ะเทียบ; เปลี่ยนเฉพาะ `announced_amount`, ล็อกด้วย `bill_total_edited_*`, บันทึกตัวเลขลง notes, เปิดรอบที่ปิด, void เงินสดเมื่อยอดเปลี่ยน, ล้างคู่ที่ไม่เข้ากัน; ยืนยันคู่ยังต้องกดเอง. ปุ่มเด่นเฉพาะยอดซื้อ = สลิป
- Controlled release `/Volumes/SSD Files/SOLAO/line-bill-capture/releases/market-transfer-choice-20261011-171ee67/` จากชุด P&L: 172 ไฟล์ตรง Git, Mobile compiled byte เดิม (source มือถือเพิ่ม action key อย่างเดียว ไม่เรียก route นี้); check/build/smoke + P&L test ผ่าน SSD run `2026-10-11T09-53-11-632Z-0f4d6a8f`
- หลังปล่อย health200, public/Mobile 38 ไฟล์ตรง hash; Production อ่านอย่างเดียว: #490 แสดงกล่องเลือกยอดโอนพร้อม 3 ทาง ไม่กดแทนผู้ใช้. บิลตลาดอื่นที่ยอดพิมพ์ต่ำกว่ายอดซื้อมาก (#1702 #1330 #966 #913 #914) รอผู้ใช้ตรวจทีละใบ

## 2026-10-10 — Production: P&L export v2 (stable key + expense profile)

- ผู้ใช้อนุมัติ “ดีพลอยได้เลยครับ”; Railway `8cfc761f-ab2f-4ba1-b726-1426dd9bca26` SUCCESS จาก runtime commit `77d0c2d` ฐานก่อนปล่อย `7a526a9f`/runtime `5547ff4`
- Controlled release `/Volumes/SSD Files/SOLAO/line-bill-capture/releases/pnl-export-v2-20261010-77d0c2d/`: คัดลอก release desk-phase3 แล้ววางเฉพาะ 8 ไฟล์ของงาน; ทุกไฟล์ที่ track ตรง hash กับ `77d0c2d` ยกเว้น Mobile dist ที่คง byte เดิมของ Production; ไม่มี .env/DB
- หลังปล่อย health 200; export อ่านอย่างเดียว: rounds มี `profile_max_updated_at`, snapshot รอบปิด 1 ก.ย. สันกำแพง มี `pnl_fields_version=1`, stable_key/expense_profile ครบทุก item, `payments_without_bill=[]`
- Claude ตรวจ E2E กับ Cashflow P&L บน MySQL จริงก่อนปล่อย: `/Volumes/SSD Files/SOLAO/market-order-system/reports/pnl-v0/claude-e2e-review-20261010.md`
- ข้อสังเกต: Production ณ 10 ต.ค. ยังไม่มีรอบ ต.ค. ที่ปิด (0/18) และ ก.ย. ปิดแล้ว 20 รอบ

## 2026-10-09 — Production: โต๊ะเทียบเฟส 3 (แก้บั๊ก, ฟอร์มค่าใช้จ่าย Glass, หน้าต่างย่อยโหมดมืด)

## 2026-10-09 — Local: P&L export v1 (A1–A6, รอ Claude ตรวจ)

- เพิ่ม `src/pnl-export.js`: stable key ของบิล, expense profile แบบ allowlist (บิลก่อนสลิป), fingerprint ตาม profile revision, `pnl_fields_version=1` และ `payments_without_bill=[]`; round list เพิ่ม `profile_max_updated_at` รวมสมาชิก snapshot ต่างวัน/กลุ่ม
- รูปแบบ field เดิม รวม reimbursements/incoming_transfers คงเดิม; ไม่มี route/env/schema ใหม่ ไม่เขียน LINE Bill กลับ ไม่เปลี่ยนยอดหรือการปิดรอบ
- A2: transaction ปิดรอบทุกตัวมีบิลจาก confirmed match หรือ cash ที่ join บิล; A3: คืนเงินสำรองอาจอ้างสลิปสำรองที่มีบิลใน items แล้ว จึงห้ามนับ reimbursements ซ้ำใน P&L v0
- Node 24.19.0: `npm run check && npm run smoke` ผ่าน SSD runner รวม HTTP export test ใหม่และ Mobile 25 tests/build; log: `/Volumes/SSD Files/SOLAO/market-order-system/runs/2026-10-09T15-37-47-710Z-c6916028/reports/command.log`
- ผู้ใช้อนุมัติย้ายเฉพาะ worktree source ไป `solao-worktrees` เพราะ runner ปฏิเสธ source บน SSD; fixtures/build/cache/logs อยู่บน SSD เท่านั้น ไม่แก้ runner
- รายงาน §9: `/Volumes/SSD Files/SOLAO/market-order-system/reports/pnl-export-v2-20261009-handoff.md`; รอ Claude ตรวจ A ก่อนงาน B ไม่มี push/deploy/Production DB และไม่ commit Mobile dist


- ผู้ใช้อนุมัติ “อัพได้”; Railway `7a526a9f-502e-4f1a-bb94-557f9c3e79ad` SUCCESS จาก runtime commit `5547ff4` ฐานก่อนปล่อย `1919a0da`/runtime `cd66145`; รวมรายการ Local เฟส 3 สองรายการด้านล่าง ไม่มี backend/API/schema/กฎการเงินใหม่
- Controlled release `/Volumes/SSD Files/SOLAO/line-bill-capture/releases/desk-phase3-20261009-5547ff4/`: 162 ไฟล์ (เดิม 153 + ใหม่ 9) ตรง Git, Mobile compiled byte เดิม; check/build/smoke ผ่าน SSD run `2026-10-09T14-21-42-572Z-255207d0` จาก checkout สะอาด
- หลังปล่อย health200, public/Mobile 38 ไฟล์ตรง hash (รวม expense-glass.css/js); Production อ่านอย่างเดียว 1440×900 มุมมอง Glass: ฟอร์ม #2335 เปิดเป็น `expense-glass` ชิป 34 ปุ่ม, ปุ่มบันทึกร่าง/ตรวจแล้วอยู่ครบ, ไม่ล้นแนวนอน, Esc ปิดได้, writes0/errors0. ไม่กรอก/บันทึกแทนผู้ใช้
- ข้อจำกัดเดิมยังใช้: ย้อนกลับทั้งชุดยังคืนได้แค่คู่สุดท้าย; การเทียบภาพ Classic ที่ 1440/1920 ต่างระดับ ≤7/255 ในภาพเอกสาร (ตำแหน่ง/ปุ่มตรง)

## 2026-10-09 — Local: ฟอร์ม Glass เฟส 3 ตามแบบที่ผู้ใช้อนุมัติ และหน้าต่างย่อย

- ผู้ใช้อนุมัติ “ใช้แบบนี้ต่อ”; เพิ่ม expense-glass.css/js เฉพาะ Glass/โต๊ะเทียบ ≥1100px ใช้ input/button/handler เดิม เรียงช่องจำเป็น แท็บหลักฐาน ชิปตัวเลือก/เดือน ความพร้อม และแถบบันทึกคงที่ ไม่มี auto-adopt/auto-save หรือเปลี่ยน backend/API/schema/ยอด/คู่
- คง default เดือนจากวันที่เอกสารเดิม; สำเนา Local #2335 ไม่มี invoiceDate/bill_date/slip_date และภาพตอบ404 จึงไม่เดาเดือนจากเวลาแชท ไม่อ้างว่าข้อมูล Production เป็นแบบเดียวกัน
- คืน DOM/value เดิมเมื่อกลับ Classic/จอเล็ก; ใบกำกับหลายหน้า OCR ประวัติ คำแนะนำ ที่มา และใบแทนไม่มีรูปยังเปิดอ่านได้ ปรับ expense-form-ux-browser-test ให้ตรวจ flow ปัจจุบันด้วย fixture สมมติแทน snapshot วันที่เก่า
- แก้ Escape ของเมนู Glass ไม่ให้พาหน้าวันกลับหน้ารวม และแก้ dialog ยกเลิกใบแทนโหมดมืดที่ stylesheet โหลดภายหลังทับสี
- Full check + Mobile25 tests/build + smoke ผ่าน SSD run2026-10-09T13-59-04-509Z-f5052ca3; ฟอร์ม18layouts/closed save/revision-pair-invoice409/draft switching/Classic restore/generated source ผ่าน บันทึกเฉพาะ expense ของ fixture7ครั้ง ตารางการเงิน/คู่/รอบ/แชทคงเดิม errors0
- Browser7ชุด/36หน้าหลัก/48หน้าต่างย่อย/8ขนาดปุ่ม/flags ผ่าน ไม่มีคำขอเขียนหรือ pageerror; native confirm16ครั้งตรวจข้อความแล้ว dismiss ไม่ยืนยันปิด/เปิดรอบหรือสั่งAI
- Classic ตำแหน่งและปุ่มตรง baseline47471ce ทุกขนาด แต่ยังไม่ยืนยันภาพเหมือนทุกพิกเซล: combined run ล้มที่1920 (นอกภาพ deltaสูงสุด2/255); scoped rerun14-06-05-944Z-eda1da9eผ่านเกณฑ์ tolerance เดิมและตำแหน่ง แต่1440มี142channelsต่างเฉพาะภาพสูงสุด7/255 และ screenshot หน้าเดิม1920ซ้ำยังต่าง43channelsสูงสุด1/255 เก็บผลทั้งสองรอบ ไม่อ้าง exact pixel acceptance ผ่านครบ
- รายงาน `/Volumes/SSD Files/SOLAO/line-bill-capture/runs/2026-10-09T13-59-04-509Z-f5052ca3/reports/PHASE3_CONTINUATION_REPORT.md`; Undo ทั้งชุดยังเป็นข้อจำกัดเดิม (คืนคู่สุดท้าย) งานนี้ไม่มี commit/push/deploy

## 2026-10-09 — Production: ปุ่มซ่อมสถานะ 500 และคู่รอตรวจข้ามวันในถังตกหล่น

- ผู้ใช้อนุมัติ “อัพได้เลยครับ”; Railway `1919a0da-d5ea-43b6-b923-bb55deae8213` SUCCESS จาก runtime commit `cd66145` ฐานก่อนปล่อย `8aa3b61f`/runtime `83e7c86`
- บั๊ก 1: `repairItemMatchState` เรียก `withDatabase` ที่ไม่มีอยู่ ปุ่ม “ซ่อมสถานะรายการนี้” จึงตอบ 500 ทุกครั้งตั้งแต่ `bf7514e` (2 ก.ย.) → ใช้ `runWrite`; เทสต์ใน `human-confirmation-test.mjs` (ล้มด้วย ReferenceError เดิมเมื่อถอยการแก้)
- บั๊ก 2: บิลที่คู่รอตรวจนับเป็นวันของสลิป (เช่น #4577 วันที่ 8 ↔ สลิป #4621 วันที่ 9 คู่ #2694) ไปอยู่ถังตกหล่นพร้อมเหตุผลผิดว่า “ไม่มีคู่” → อธิบายว่าคู่อยู่อีกวัน และปุ่ม “เปิดคู่ที่รอตรวจ” หาคู่ผ่าน API อ่านอย่างเดียว ±14 วันแล้วเปิดถังรอตรวจของวันนั้น ไม่มี API/schema ใหม่
- Controlled release `/Volumes/SSD Files/SOLAO/line-bill-capture/releases/repair-match-state-20261009/`: 153 ไฟล์ตรง Git `cd66145`, Mobile compiled byte เดิม; check/build/smoke ผ่าน SSD run `2026-10-09T11-06-23-292Z-68e96993` จาก checkout สะอาด
- หลังปล่อย health200, public/Mobile 36 ไฟล์ตรง hash; Production อ่านอย่างเดียว: #4577 แสดงเหตุผลใหม่ และปุ่มพาไป 9 ต.ค. รอตรวจ เลือกคู่ #2694 (pending ไม่เปลี่ยน). ไม่กดซ่อม/ยืนยันแทนผู้ใช้

## 2026-10-09 — Local: แก้บั๊กโต๊ะเทียบเฟส 3 ก่อนตรวจม็อกอัปฟอร์มใหม่

- B1: Y/N/S ไม่รับ keydown ที่เป็น auto-repeat; Y/N พัก 400ms หลังเปลี่ยนวัน/กลุ่ม/งานจริง โดย render งานเดิมไม่ยืดเวลาพัก
- B2: ปุ่มจัดข้อมูลค่าใช้จ่ายบนหัว Liquid Glass ไม่หด/ตัดข้อความ และคำนวณตำแหน่งใหม่เมื่อขนาดแผงเปลี่ยน; ทดสอบ 1120/1280/1440/1920 สว่าง–มืด (1120 ใช้ layout เรียงแผงและเลื่อนถึงปุ่มตามเดิม)
- B3: คิวตรวจยอดมีปุ่มซ้าย/ขวาพร้อมชื่อเข้าถึงได้ เลื่อนประมาณ 80% มีขอบจางด้านที่ยังมีรายการ และเผยชิปที่เลือกโดยไม่ทำให้ทั้งหน้าล้น
- B4: เพิ่มความเข้มข้อความรอง “งานประจำวัน”, “ข้อมูล”, “โหลดก่อน …” เฉพาะ glass บน desktop
- P3.3: ยืนยันชุดง่ายต้องกดซ้ำภายใน 3 วินาที; หมดเวลา/เปลี่ยนการเลือก/วาดงานใหม่ยกเลิกคำยืนยันที่ค้างอยู่. Undo เดิมเก็บ callback คู่สุดท้ายเท่านั้น; ยังไม่เพิ่มการย้อนทั้งชุด เพราะต้องออกแบบการจัดการกรณีย้อนบางคู่สำเร็จ/ข้อมูลเปลี่ยนก่อน
- P3.5: เพิ่ม `desk:browser:check`, `desk-decision-browser-check.js`, `desk-ui-sweep-check.js`; ตัวรันบังคับ SSD snapshot + loopback preview + static ตรงกับ source และกั้น request เขียน. ตรวจ 36 กรณี classic/glass/desk × สว่าง/มืด × day/board/flags × 1280/1440; classic ไม่มีโหมดมืด จึงรายงาน actual scheme แยก. Contrast บนพื้น gradient ใช้ประกอบการดูภาพ ไม่อ้างผ่านจากตัวเลขอย่างเดียว
- full check (รวม Mobile 25 tests/build) + smoke ผ่าน SSD run `2026-10-09T10-59-16-626Z-3b2a1729`; browser หลัก/ฟอร์มเดิม/คีย์/ชุดง่าย/คิว/36 layouts/8 ขนาดและสีผ่าน final run `2026-10-09T11-10-56-642Z-112cca73`, writes=0, pageerrors=0. Classic ตำแหน่ง/ปุ่มและภาพตรง baseline `5f709d5` ทุกพิกเซลทั้ง 4 ขนาด เมื่อใช้ context ใหม่แยกตามขนาดและรอภาพ decode; รอบที่ reuse context หลัง resize เคยได้ผลย่อภาพต่างกัน จึงแก้ตัวทดสอบให้สมมาตรก่อน/หลัง. รายงาน `PHASE3_BUGFIX_REPORT.md` และ `source-test-equality.json` อยู่ใน reports ของ final run
- รายงาน/ภาพบน SSD เท่านั้น; ไม่มี route/schema/backend ใหม่ในงาน UI นี้. P3.2 ผู้ใช้เลือก “แก้บั๊กก่อน แล้วค่อยดูฟอร์มใหม่” จึงยังไม่เริ่มฟอร์มใหม่; P3.4 ยังต้องตรวจหน้าต่างย่อยในโหมดมืดครบรายการแยกต่างหาก. งานนี้ยังไม่มี commit/push/deploy และไม่ได้แก้ข้อมูล Production

## 2026-10-09 — Production: จับคู่สลิปคืนเงินเข้าบัญชีตลาดได้แม้ AI เขียนต่างแบบ

- ผู้ใช้อนุมัติ “โอเคอัพได้เลยครับแบบปลอดภัย”; Railway `8aa3b61f-aded-4645-8363-f28a46ab55fb` SUCCESS จาก runtime commit `83e7c86` ฐานก่อนปล่อย `610c47f9`/runtime `694dff6` (ตรง `lbc/production-base` ก่อน upload)
- บั๊ก: บิล #4579 (ศ.ศรีวิชัยการช่าง 879) กับสลิป #4603 (โซลาว → บัญชีตลาด ··7193 879) ไม่ถูกเสนอเป็นคู่ เพราะ `isMarketAccountReimbursement` รับแค่ “คืนเงิน(เข้า)บัญชีตลาด” แต่ AI สรุปว่า “โอนคืนบัญชีตลาด” → `scoreSequencePair` คืน null
- แก้เฉพาะ `src/ai-worker.js`: รับถ้อยคำ คืน…ตลาด หลายแบบ (รวม evidence ใน ai_result_json) และทางข้อมูลโครงสร้าง ผู้โอนโซลาว → ผู้รับ 7193/ศิริลักษณ์; สลิปคืนเงินให้คนอื่นยังไม่เข้าการจับคู่, คะแนน/เกณฑ์/สถานะ/DB/API ไม่เปลี่ยน, ทุกคู่ยังต้องให้คนยืนยัน. เทสต์ 4 กรณีใน `scripts/ai-rules-test.mjs`
- จำลองด้วยข้อมูลจริง: ก่อนแก้ null, หลังแก้ 60 คะแนน (เกณฑ์ 50) พร้อมเหตุผลชื่อร้าน/ผู้รับขัดแย้ง ให้คนตรวจ
- Controlled release `/Volumes/SSD Files/SOLAO/line-bill-capture/releases/market-reimbursement-match-20261009/`: 153 ไฟล์ตรง Git `83e7c86`, Mobile compiled byte เดิม; check/build/smoke ผ่าน SSD run `2026-10-09T10-41-20-068Z-6214bea3` จาก checkout สะอาดของ commit
- หลังปล่อย health200, public/Mobile 36 ไฟล์ผ่าน HTTP ตรง hash ชุดปล่อย; คู่ #2706 (dot จับมือ, pending) และรายการ #4579/#4603 ไม่เปลี่ยน. ไม่ได้รันจับคู่ใหม่ย้อนหลังบน Production — รายการเก่าที่ตกหล่นแบบเดียวกันต้องกด “อ่านใหม่รอบนี้” ในวันนั้น

## 2026-10-09 — Production: โต๊ะเทียบเฟส 2 P1–P8

- ผู้ใช้อนุมัติ “ดีพลอยเลยใน git ด้วยครับ”; Railway `21b162ce-aa17-4555-8a8a-0025fcf425a3` SUCCESS, runtime commit `044e082` จาก `lbc/desktop-workspace-20261008` ฐานก่อนปล่อย `30e5acf8`/runtime `b0a2dc2`; ไม่มี backend/API/schema ใหม่
- Controlled release บน SSD `/Volumes/SSD Files/SOLAO/line-bill-capture/releases/document-desk-phase2-20261009-044e082/`: 153ไฟล์ตรงGit, Mobile compiled8ไฟล์ byteเดิม; full Node24 check/build/smoke ผ่าน run `2026-10-09T08-47-39-102Z-368cb427`
- หลังปล่อย health200, public/Mobile43ไฟล์ผ่านHTTPตรงhashชุดปล่อย, API days/items/matches วันที่2ต.ค.สันกำแพง1วัน/16เอกสาร/4คู่ hashก่อน–หลังเท่ากัน; เป็นการเทียบข้อมูลขอบเขตนี้ ไม่อ้างทุกตารางProduction
- Production browser อ่านอย่างเดียวผ่าน16layoutsหน้ารวม/วัน4ขนาดจอสว่าง/มืด, ตัวกรองกลุ่ม/เดือน, แชทจริงเลื่อนถึงfocus, รูปเต็ม/Esc, เมนูค้นหา/AIเปิดปิด, ธงยอดจริง6รายการเปิดอ่าน/รูป/ยกเลิก, กลับboardและClassic; writes0/pageerrors0. ไม่กดบันทึก/ยืนยัน/ส่งLINE/อ่านAIใหม่
- บันทึก deployment/message/source-manifest/runtime-before/after/browser/log/ภาพและข้อจำกัดใน `production-deploy-report.md` ของชุดปล่อยเดียวกัน; งานยืนยันแล้ว/เงินสดตรวจตามรายการจริงที่หาได้และแยกcoverageไว้ในรายงาน ไม่ใส่fixtureลงProduction
- Push runtime `044e082` เข้า branchงานและ `lbc/production-base` แล้ว และบันทึกผลปล่อยในการแก้นี้ก่อนpushประวัติทั้งสองbranch. Classicยังค่าเริ่มต้น เลือก“โต๊ะเทียบ”เพื่อใช้โหมดนี้ ข้อจำกัดsourceเดิมในรายการLocalยังใช้

## 2026-10-09 — Local: โต๊ะเทียบเฟส 2 P1–P8 และแก้แชท/ย้อนกลับ/รูปเต็ม

- เพิ่มเมนูระบบ/ค้นหา/AI/กลุ่มบนแถบเดียว, หน้ารวมเดือนและหน้าตรวจยอด, งานยืนยันแล้วพร้อมกรองวิธีจ่าย, ชุดหลายเอกสาร/รอบจ่าย, คืนเงินสำรองและถังที่เหลือในโต๊ะ; dialog และปุ่มทุกชุดใช้ handler/guard เดิม ไม่มี backend/API/schema ใหม่
- เก็บการแก้ร่วมของ Claude: แชทเลื่อนไปข้อความงาน, Undo หดหลัง3วินาทีโดยอายุคำสั่งเดิมไม่เปลี่ยน, รูปเต็มซูม/ลาก/หมุน/Esc และ OCR cache เดิม; แก้เปิดรูปในหน้าตรวจยอดและป้องกันโต๊ะเลื่อนจาก focus
- แก้กรองงานเสร็จแล้วไม่มีรายการแล้วกลับผิดถัง, ปุ่มตัวแทน disabled ค้างหลังส่วนเสริมต้นทางสร้างใหม่ และฟอร์มในแผ่นลอยมี id ซ้ำเมื่อ AI refresh: คืน node ก่อน render แล้วใช้ฟอร์ม/handler/guard ชุดใหม่ รักษาร่างเฉพาะงานเดิม ไม่คัดลอก hidden revision fields
- Browser บน SSD ผ่าน1120/1280/1440/1920 สว่าง/มืด: P1 8layouts, P2/P3 16+group16, P5–P7 56, งานเสร็จแล้ว/dialog ทั้ง8ขนาด, OCR/เส้นจริงและ Classic เทียบ HEAD188ec7d; ตรวจร่าง/submit เดิมด้วย fetch stub ก่อนออก network และทุก browser check ไม่มี write request/pageerror
- Full Node24 check (backend/HTTP/UI/Mobile25 tests/build) + smoke ผ่าน SSD run `2026-10-09T08-47-39-102Z-368cb427`; build อยู่ SSD ไม่เปลี่ยน Mobile compiled ใน canonical
- หลักฐานหลัก `/Volumes/SSD Files/SOLAO/line-bill-capture/runs/2026-10-09T08-02-40-621Z-378daf77/reports/desk-phase2-report.md`; P4/P8 อยู่ `/Volumes/SSD Files/SOLAO/line-bill-capture/reports/desk-phase2-p48/`. Inventory รวมใน `docs/DESK_VIEW_ACTIONS.md`, handoff ข้อ14 และไฟล์โมดูลใหม่ `desk-board-flags`, `desk-complex`, `desk-completed`, `desk-dialogs`
- ข้อจำกัดเดิม: orphan/Other ไม่มี source action เลือกบิล จึงใช้รูป/แชท/ชุดจัดหมวดเดิมตามเงื่อนไข handoff; API เงินสดไม่ให้ชื่อผู้ยืนยันจึงแสดงไม่พบข้อมูล; บิลลายมือที่ OCR หาไม่เจอใช้ป้ายยอด ไม่สร้างกล่องปลอม การยืนยันเงินจริงยังไม่ทดสอบผ่าน browser รอบนี้
- สถานะ Local เท่านั้น ยังไม่ push/deploy เฟส2; ไฟล์ร่วมที่แตะ `public/index.html`, `desk-view.js/.css`, `glass-dock.js/.css`, `glass-ocr.js`, `package.json`, AGENTS และเอกสารประวัติ

## 2026-10-09 — Production: โต๊ะเทียบเอกสาร D1–D6 และ OCR บนรูปจริง

- ผู้ใช้อนุมัติ “อัปขึ้นได้เลยครับ”; ปล่อย Railway `30e5acf8-c844-4c4e-9939-972d19fea1a7` (SUCCESS) จาก runtime commit `b0a2dc2` ฐานเดิม `dceafe6`/deployment `ea274f23` โดยไม่แก้ backend/API/schema/กฎการเงิน
- ประกอบ controlled release `/Volumes/SSD Files/SOLAO/line-bill-capture/releases/document-desk-20261009-b0a2dc2/`: 135 ไฟล์นอก Mobile dist ตรง commit, Mobile compiled 8 ไฟล์คง byte เดิม; ไม่ใช้ simulation copy deploy
- ก่อนปล่อย check/build/smoke Node24 ผ่าน SSD run `2026-10-09T07-15-44-207Z-adab0327`; หลังปล่อย health200 และ static/OCR/vendor/Mobile 35 ไฟล์ผ่าน HTTP ตรง release hash
- Browser Production อ่านอย่างเดียวผ่าน: OCR ชุดง่าย 3 คู่และคู่415บาท, เส้นหลัง resize, 1120/1280/1440/1920 สว่าง/มืดจริงไม่ล้น, เมนูค่าใช้จ่าย, รูปอื่น, แชทเดิมทางซ้าย และกลับ Classic; runtime errors0 และ request เขียนข้อมูล0
- API days/items/matches เฉพาะวันที่2ต.ค. สันกำแพง (1วัน/16เอกสาร/4คู่) hash ก่อน–หลังเท่ากัน เป็นการเปรียบเทียบข้อมูลขอบเขตนี้ ไม่อ้างครอบคลุมทุกตาราง Production; ไม่กดบันทึก/ยืนยัน/ส่ง LINE/อ่าน AI ใหม่
- หลักฐาน source manifest, runtime-before/after.json, production-browser-check.log และภาพอยู่ในชุดปล่อยเดียวกัน; ไม่มีข้อผิดพลาด startup ที่พบใน deployment log ค่าเริ่มต้นยังเป็นแบบเดิม เลือก “โต๊ะเทียบ” เพื่อใช้ UI ใหม่
- ข้อจำกัด Local ในรายการด้านล่างยังใช้: บิลลายมือ/การบันทึกเงินจริงครบทุกปุ่มไม่ได้รับรองใน browser; งานหลายเอกสาร/สำรองจ่าย/รอบจ่ายคงรายการตาม handoff

## 2026-10-09 — Local: โต๊ะเทียบเอกสาร D1–D6

- ต่อจาก handoff และแนว D1 ที่ผู้ใช้เลือก: เส้น SVG จากกล่อง OCR บนรูปจริง, งานบิล/สลิปไม่มีคู่, รูปอื่น, ฟองแชทซ้าย 5 วินาที, เลือกยอด/กรอกยอดเดิม, เลนส์คิวและหน้าหมดงาน
- ปุ่มหลัก/เมนู ⋯ เลือกรายการแล้วใช้ปุ่มหรือ handler เดิม; ย้ายฟอร์มต้นฉบับเข้าแผ่นลอยและคืน node/ร่างเมื่อปิด ปุ่มทุกชุดมีทางเข้าถึงผ่านรายละเอียดทั้งหมด ไม่เพิ่ม endpoint/schema/กฎการเงิน
- แก้รูปถูกตัด, OCR เทียบยอดข้ามการ์ดชุดง่าย, คิวเลื่อนทั้งโต๊ะ, ชุดง่ายกลับมาแล้ว picked ว่าง, ปุ่มส่วนเสริมสร้างภายหลัง, คีย์ลัดขณะ dialog เปิด และข้อความยืนยันชุดง่ายที่เคยแสดงสำเร็จแม้ update ไม่ยืนยันจริง
- กันปุ่ม/เมนูเก่าหลังเปลี่ยนงาน คง disabled ของต้นทาง รวมถึงปิดรอบในหน้าหมดคิว; Classic ยังค่าเริ่มต้นและเทียบกับฐาน dceafe6 ผ่านทั้ง 4 ขนาดจอ
- ทดสอบ 1120/1280/1440/1920px ผ่านตัวเลือกสว่าง/มืดจริง ไม่ล้น; check/build/smoke Node24 บน SSD ผ่าน `runs/2026-10-09T07-04-39-151Z-96cb213b`; การแก้ guard/UI หลัง full check ตรวจซ้ำด้วย browser และ syntax บน SSD
- หลักฐาน/ข้อจำกัด: `/Volumes/SSD Files/SOLAO/line-bill-capture/runs/2026-10-09T06-58-21-443Z-23d6bdc0/reports/desk-review-report.md`; รายการปุ่ม `docs/DESK_VIEW_ACTIONS.md` และปรับ AGENTS หัวข้อ Desktop frontend
- Browser ตรวจการเปิด dialog/สะพาน handler โดยบล็อกการเขียนทั้งหมด; ธงยอด/ยอดต่าง/ยอดว่าง/หมดคิวเป็น state จำลอง ไม่อ้างว่าทดสอบการเงินจริงครบทุกปุ่ม บิลลายมือยังไม่ได้รับรอง งานหลายเอกสาร/สำรองจ่ายคงรายการตาม handoff
- รวม glass-ocr/vendor ที่ค้างใน worktree เป็น dependency ของ D1; ไฟล์ร่วม public/index.html เพิ่ม script OCR เท่านั้น ไม่แตะ backend หรือ mobile dist; ยังไม่ push/deploy

## 2026-10-09 — Production: แถบบนแถวเดียว และแชทอ่านง่ายขึ้น (Liquid Glass)

- ปล่อย Railway `ea274f23-ef1f-4667-972f-50a63a28a67a` (SUCCESS) จาก commit `67e03eb` (ฐาน Production `8bfda9ad`); แก้เฉพาะ `public/glass-dock.css`, `public/glass-dock.js`, AGENTS.md ไม่มี backend/ฐานข้อมูล
- แถบบน: ย้ายหัววันทำงานเข้าแถวเดียวกับค้นหา/AI/มุมมอง/ปิดรอบ พื้นที่ทำงานเริ่มที่ 88px แทน 216px (1440×900); ตัวเลือกมุมมองรวมเป็นปุ่มตา; ปุ่มรองเหลือไอคอนตามความกว้างจอ (1120–1500); สลับกลับแบบเดิมแล้วคืนโครงเดิม
- แชท: รวมข้อความต่อเนื่องของคนเดียวกันภายใน 10 นาที, ชื่อ+เวลาบรรทัดเดียว, รายละเอียดผู้ส่ง (LINE ID) ย้ายไปป้ายชี้ที่ชื่อ, ตัดป้ายวันที่ลอยทับข้อความ, รูปสูงไม่เกิน 260px, ปุ่มไปยังส่วนเป็นแคปซูลใต้รูป
- แก้: ไอคอนบ้าน/ตาไม่มีในชุดไอคอน (ปุ่มหน้าแรกเคยว่าง), การเปลี่ยน attribute อย่างเดียวไม่ทำให้แท่นปุ่มจัดใหม่ และใช้ setTimeout แทน rAF
- check + smoke บน SSD ผ่าน `/Volumes/SSD Files/SOLAO/line-bill-capture/runs/2026-10-09T04-52-49-016Z-c645e42d`; ชุดปล่อย `/Volumes/SSD Files/SOLAO/line-bill-capture/releases/liquid-glass-onerow-20261009/` (119 ไฟล์ตรง commit, Mobile compiled เดิม); หลัง deploy health 200, static/m3 ตรง hash, API days 200; หน้าจริง 5 ต.ค. แถบบน 44px ไม่ล้น รายการ 596px รวมข้อความแชท 30/42 รูปจริง ≤260px อ่านอย่างเดียว

## 2026-10-09 — Production: Liquid Glass พอดีกับงานจริง ไม่ล้นกรอบ

- ปล่อย Railway `8bfda9ad-4357-42ef-ba1f-55c2a250b0a9` (SUCCESS) จาก commit `fda430d` (ฐาน Production `b5934497`); แก้เฉพาะ `public/glass-dock.css` และ `public/glass-dock.js` ไม่มี backend/ฐานข้อมูล
- พบจากการเปิดหน้าจริงแบบอ่านอย่างเดียว (5 ต.ค. คันคลอง ค้าง 27, 6 ต.ค. สันกำแพง) ที่ 1440px: หัวคอลัมน์คิวกินที่ ~320px → รายการ 324→474px; แถว 109→66px (สถานะข้อมูลค่าใช้จ่ายเป็นจุดสี); ปุ่ม “→ ไปยังส่วน” ในแชทล้นกรอบ → ขึ้นบรรทัดใหม่; ช่องแชท–คิว 44→16px; ตัวเลขสรุปคู่ 3 ช่องแถวเดียว; ชื่อจาก AI ไม่เกิน 2 บรรทัด; ปุ่มลัดจัดข้อมูลค่าใช้จ่ายบนหัวเมื่อปุ่มจริงอยู่ใต้แท่น; ปุ่มแสดงถังว่างย้ายข้างจำนวนรายการ
- ทดสอบพรีวิว 1180/1280/1440/1920 สว่าง/มืดไม่พบล้น; full check + smoke บน SSD ผ่าน `/Volumes/SSD Files/SOLAO/line-bill-capture/runs/2026-10-09T03-43-27-900Z-7f8d797d`
- ชุดปล่อย `/Volumes/SSD Files/SOLAO/line-bill-capture/releases/liquid-glass-fit-20261009/` (119 ไฟล์ตรง commit, Mobile compiled เดิม); หลัง deploy health 200, static/m3 ตรง hash (`runtime-hashes.txt`), API days 200, หน้าจริงรายการ 468px แถว 66px ไม่พบล้น
- ยังไม่แก้: กล่อง “ตกหล่น” แสดงสถานะดิบ `pending` (มีในแบบเดิมด้วย)

## 2026-10-09 — Production: มุมมอง Liquid Glass บนคอม พร้อมแท่นปุ่มลอย

- ปล่อย Railway `b5934497-bbaf-45cb-b68f-7a6f1b23f3fa` (SUCCESS) จาก commit `511b33b` branch `lbc/desktop-workspace-20261008` (ฐาน Production `8cde8c97` / `7cf2f6b`); ความพยายามแรก `6bc68c3c` FAILED ตอน build เพราะ `railway up` จาก worktree ตัด `mobile-admin-v3/dist` ตาม .gitignore — Production ไม่เปลี่ยนในช่วงนั้น
- เพิ่มมุมมองเลือกได้ (ค่าเริ่มต้นยังเป็นแบบเดิม): จัด 3 ช่องในจอเดียว + J/K, ธีม Liquid Glass อัตโนมัติ/สว่าง/มืด, โต๊ะเทียบเอกสาร และแท่นปุ่มลอยที่รวมปุ่มรองไว้ในเมนู ⋯/เมนูประเภท ถังงานเป็นช่องไอคอน+ตัวเลขขนาดเท่ากันไม่ขยับเมื่อเลือก; ทุกปุ่มบนแท่นเรียก `.click()` ของปุ่มเดิม กฎเซิร์ฟเวอร์ ย้อนกลับ และบันทึกการตรวจเหมือนเดิม ไม่มีการเปลี่ยนฐานข้อมูลหรือ backend
- ชุดปล่อยบน SSD `/Volumes/SSD Files/SOLAO/line-bill-capture/releases/liquid-glass-dock-20261009/` = ไฟล์ runtime ชุด Production เดิม + แพตช์ 11 ไฟล์; ตรวจ 119 ไฟล์ตรง commit และ Mobile compiled เดิมตรงทุกไฟล์
- full check + smoke บน SSD ผ่าน `/Volumes/SSD Files/SOLAO/line-bill-capture/runs/2026-10-09T02-54-41-702Z-a854cc46`; หลัง deploy health 200, static JS/CSS/index 11 ไฟล์ + /m3 ตรง hash ชุดปล่อย (`runtime-hashes.txt`), API days/ingest-health 200 อ่านอย่างเดียว ไม่กดบันทึก/ยืนยันใด ๆ บน Production
- ข้อจำกัด: ตรวจ hash ผ่าน HTTP เพราะ `railway ssh` ไม่มีกุญแจ SSH ในเครื่องนี้ (ไฟล์ src/ ไม่เปลี่ยนจากชุดเดิม); หน้าภาพรวม/ต้องตรวจยอด/ฟอร์มค่าใช้จ่ายใช้ธีม Liquid Glass เดิม ยังไม่ได้จัดโครงตามม็อกอัปทุกจุด

## 2026-10-08 — Production: ฟอร์มค่าใช้จ่ายอ่านง่าย บิลหลายหน้า และเดือนจากเอกสาร

- ปล่อย Railway `8cde8c97-4433-427d-94f5-79d75e136b8d` (SUCCESS), source integration commit `cad0507` จาก branch `codex/lbc-integration-20261008`; แยกพื้นที่รายการ/หมวด สาขา/เดือน ร้าน/ผู้รับเงิน พร้อมสีและไอคอน ข้อเสนอแบบย่อ และบันทึกการตรวจไม่บังคับ
- ตารางสินค้า OCR ไม่บังคับ ย่อไว้ท้ายฟอร์ม; รองรับบิลหลายหน้าและกันหลักฐานเปลี่ยน/หน้าไม่ครบ/รูปซ้ำ โดยไม่แก้ยอดต้นฉบับหรือคู่สลิป เดือนเติมเฉพาะร่างว่างจากวันที่เอกสารและยังต้องกดบันทึก
- รวมจากฐาน Production ที่ตรวจ runtime hash แล้ว และรัน full check + smoke บน SSD ผ่าน รวม Mobile 25 tests/build; ชุดทดสอบ `/Volumes/SSD Files/SOLAO/line-bill-capture/runs/2026-10-08T05-32-03-991Z-1fc8ed05`
- สำรอง SQLite online backup และรูปบน SSD ก่อนปล่อย กู้คืนและตรวจ integrity/checksum ผ่าน; เปรียบเทียบก่อน/หลัง 10 ตาราง: ยอด/คู่/เงินสด/ปิดรอบ/แชท/expense profile+revision/learning ไม่เปลี่ยนในช่วงตรวจ Runtime files ตรงชุดปล่อย และ Mobile compiled เดิมคงครบ
- ตรวจ Production health/auth/protected API/static JS+CSS และ browser บิล3970+3972 ครบ2หน้า ยอด3432.50 เดือน2026-09; เปิดฟอร์มโดยไม่กดบันทึก/ยืนยัน/อ่าน AI ใหม่
- หลักฐานและรายงาน `/Volumes/SSD Files/SOLAO/line-bill-capture/releases/invoice-expense-ui-20261008/`; รูป production-expense-ui.png
- ข้อจำกัด: บิลเก่าที่ไม่เคยอ่านตารางสินค้ายังแสดง0รายการ/ยังไม่อ่าน ไม่ใส่ fixture 12แถวลง Production; ตัวเชื่อมตลาดสดมีเฉพาะ LBC adapter ยังไม่ได้ตั้งค่าหรือปล่อย endpoint ระบบตลาดสด ไม่ยืนยันการรับของ/แปลงหน่วย/บันทึกบัญชี/แบ่งยอดหมวด

## 2026-10-08 — Local: บิลหลายหน้า ตารางสินค้าเสริม และเทียบสินค้าที่สั่งไว้

- เก็บตารางสินค้า OCR พร้อมหน้าที่มาและสถานะอ่านครบ โดยไม่บังคับกรอก ไม่แก้ยอดบิลหรือคู่สลิป; ข้อมูลเก่ายังใช้ได้ ไม่เรียก AI อ่านย้อนหลังอัตโนมัติ
- ป้องกันหน้าขาด/รูปซ้ำ/คนละร้านหรือวันที่/เลขหน้าซ้ำ/ยอดเกินขอบเขต/ส่วนลดนับซ้ำ/ข้อมูล OCR เปลี่ยนระหว่างกรอก; ร่างยังอยู่หลัง409และโหลดหลักฐานใหม่แยกได้
- เพิ่มช่องทางเทียบรายการสั่งแบบอ่านอย่างเดียว จำกัดสาขา+วัน เก็บสินค้าในบิลและข้อมูลสินค้าระบบสั่งของแยกกัน แสดง product/order/item ID และหน่วยเดิมเป็นข้อเสนอ ไม่บันทึกรับของหรือแปลงหน่วย
- ย้ายตารางสินค้า OCR ไปท้ายฟอร์มหลังข้อมูลหลัก/ประวัติ/เครื่องมือบันทึก ย่อไว้เริ่มต้น; แก้ native details ใน desktop grid ให้ขยายแล้วไม่ซ้อนช่องกรอก ตรวจผ่านในเบราว์เซอร์จริง
- เติมเดือนจากวันที่เอกสารในร่างเมื่อเปิดฟอร์มที่ยังว่าง รองรับวันที่ พ.ศ./ค.ศ.ที่ถูกต้อง ไม่ใช้เดือนปัจจุบันแทนวันที่ไม่ทราบ ไม่แทนค่าที่เคยกรอก/ร่างที่แก้หรือเคลียร์เอง และไม่แก้รอบปิด; ต้องกดบันทึกตามปกติ ภาพยืนยัน reports/invoice-default-month.png
- แก้รูปใน preview ให้คัดลอกแยกเข้า images ของ working copy บน SSD ตามข้อจำกัดเส้นทางเดิม ไม่ผ่อนการป้องกันไฟล์ ไม่เขียน backup ต้นฉบับ; ภาพหน้าสุดท้ายอยู่ reports/invoice-products-bottom.png ในชุดหลักฐานด้านล่าง
- Full check (backend240 checks, HTTP, UI, Mobile25 tests/build) + smoke ผ่าน; ทดสอบสำเนาบิล3970/3972 พร้อมสินค้า12แถวและส่วนลด18บาท ยอดสุทธิ3432.50บาทไม่เปลี่ยน ข้อมูลต้นฉบับ/ยอด/คู่/เงินสด/ปิดรอบคงเดิม
- หลักฐาน: /Volumes/SSD Files/SOLAO/line-bill-capture/runs/2026-10-08T04-56-08-451Z-af670a5c; market reference tests /Volumes/SSD Files/SOLAO/market-order-system/runs/2026-10-08T04-53-25-030Z-a2914437
- ข้อมูลสินค้า OCR และใบสั่งใน preview เป็น fixture จำลองเพื่อทดสอบ ไม่ใช่การเรียก AI หรือดึงใบสั่งจริงใหม่; ยังไม่ deploy/configure Productionทั้งสองระบบ. การผูกสินค้าแบบยืนยัน/แบ่งยอดหมวด/รับของ/PO ยังไม่อยู่ในระยะนี้


## 6 ตุลาคม 2569 เพิ่มข้อเสนอค่าใช้จ่ายและปรับรายละเอียดคู่ ระยะ 4–5 (Local)

- ระยะ 4: เติมข้อเสนอ purpose จากแชทกลุ่ม/วันเดียวกัน ยอดตรง เวลา ±30 นาที พร้อม message_id; เสนอสาขาจากชื่อกลุ่ม สรุป AI เดิม และผู้รับ/ธนาคาร/บัญชีปิดบังจาก OCR ของสลิปคู่ ไม่เรียก AI ใหม่และไม่บันทึกอัตโนมัติ
- เพิ่ม government_remittance (นำส่งหน่วยงานรัฐ / เงินหักพนักงาน) พร้อมกฎตรวจแล้วทั้ง backend/UI: วัตถุประสงค์ ผู้รับเงินจริง และสาขา; เพิ่ม source ai_summary/group_label/paired_ocr และ validation/เทสต์
- ระยะ 5: สถานะเปิดรอบใหม่เป็นข้อความเดียวบอกงานถัดไป ปุ่มข้อมูลค่าใช้จ่ายคู่เดียวใต้ยอด เลือกบิล/สลิปในฟอร์ม คงตัวเลือกชุด 25 เอกสาร ย่อเหตุผล AI พร้อมดูทั้งหมดและระบุข้อมูลก่อนคนยืนยัน ซ่อนรหัส LINE ในรายละเอียดผู้ส่ง และเติมชื่อคิวจากข้อมูลเดิม/สรุป AI
- ทดสอบสำเนา #2335/#2345 บน SSD: ข้อเสนอครบและบันทึกว่าตรวจแล้วผ่าน UI; ไม่มีการเปลี่ยนตารางการเงิน/คู่/แชทจากการบันทึก expense; immutable revisions, 409 และ DECISION_REASON_REQUIRED=1 คงเดิม
- check/build, smoke, scope/receipt, backend/UI expense เดิมและใหม่ผ่านบน SSD Node24; browser ผ่าน 3 ขนาด desktop ไม่มี horizontal overflow, #2557 ครบ 25 เอกสาร และยืนยัน/ยกเลิก/Undo ทั้งสองทิศทาง (ดูผลรอบสุดท้ายในรายงาน)
- หลักฐาน ภาพก่อน–หลัง diff แยกระยะ และข้อจำกัด: `/Volumes/SSD Files/SOLAO/line-bill-capture/reports/expense-phase45-20261006-455c/report.md`
- งานอยู่ใน worktree 455c: Local เท่านั้น ไม่แก้ฐานข้อมูล Production ไม่ deploy/push ไม่แตะ Mobile V3 compiled; ยังต้องรวมงานกับ canonical โดยรักษา patch ระยะ 1–3 และ AI/closing/auth ของแชทอื่นก่อนพิจารณาปล่อยจริง

## Production expense release — 2026-10-06

Expense facts desktop UI and Other classification options are live on Railway deployment bbfd4352-5930-4133-8409-8edc4b9fd866 (SUCCESS). Controlled release patches current e068 runtime; unrelated canonical AI lifecycle/usage/tombstone and closing/auth changes remain outside this release. Check/smoke, 110 backend checks, HTTP/UI regressions, independent review and real-data migration rehearsal passed on SSD. Fresh consistent DB+images backup restored and verified; Production runtime hashes/health/authenticated reads/UI pass. Matching, amounts, cash, closings, learning and chat records preserved; only known missing image645 updated_at changed by inherited startup repair. New profiles/history empty until users save. Writes/persistence verified on SSD, no invented Production facts. Desktop facts UI is integrated via a modal from existing admin, not a new inline combined page; existing Mobile V3 compiled bytes preserved.

Release log/evidence: /Volumes/SSD Files/SOLAO/line-bill-capture/releases/expense-facts-20261006-1791281997/release-report.md

# CHANGELOG — line-bill-capture

บันทึกการเปลี่ยนแปลงและสิ่งที่ต้องทำต่อ ของงานรีดีไซน์หน้า admin + ไล่แก้บั๊ก
รอบวันที่ **12–13 สิงหาคม 2569** (branch `feat/bill-capture-redesign`)

> ไฟล์นี้เล่าว่า *ทำอะไรไปแล้ว* และ *เหลืออะไร* — ส่วนกติกาเชิงเทคนิคที่ AI/คนต้องรู้
> เพื่อแก้โค้ดอย่างปลอดภัย อยู่ที่ [AGENTS.md](AGENTS.md) ตามเดิม

---

## 7 ตุลาคม 2569 เพิ่มข้อมูลเตรียมค่าใช้จ่ายในฟอร์มเดิม (Local)

- ปรับตามคำขอเรื่องลำดับความสำคัญ: หัวข้อหลัก 3 กลุ่ม เส้นแบ่งบาง ตัวอักษรหลักเข้ม ย่อข้อเสนอของช่องที่กรอกแล้ว และซ่อนป้ายกรอกเองซ้ำ; สีอำพันเฉพาะงานรอจัดหมวด/ข้อมูลขาด
- หลังปรับ hierarchy ผ่าน UI/assist UI ซ้ำบน SSD run `2026-10-07T07-10-15-557Z-b1e148a9`; ทดลองเปิดข้อเสนอ/รับค่า/บันทึกร่างจริง และดู desktop1280x900/mobile390x844

- เพิ่มหมวดค่าใช้จ่าย `expense_category`, เดือนค่าใช้จ่าย ค.ศ. `expense_period` (YYYY-MM, ปี 2000–2099), ผู้ติดตาม `followup_owner` และหมายเหตุการจำแนก `classification_note` ใน JSON ของ profile และ revision immutable เดิม ไม่เพิ่ม schema/route
- ลำดับฟอร์ม: วัตถุประสงค์ → ประเภทรายการ → หมวดค่าใช้จ่าย → เดือน → สาขาที่รับประโยชน์ → ผู้รับเงินจริง; หมวดแยกจากประเภทรายการและคู่ค้า
- หมวด `pending` เปิดช่องข้อมูลที่ขาดและผู้ติดตาม บันทึกร่างได้ แต่บันทึกว่าตรวจแล้วใหม่ไม่ได้; คงสถานะตรวจแล้วของข้อมูลเก่า ไม่มี backfill และแสดงความครบถ้วนเพื่อเตรียมข้อมูลแยกจากความพร้อมลงบัญชี
- ช่องใหม่ทั้งสี่ใช้ที่มา manual เท่านั้น ยังไม่มีข้อเสนอใหม่; การปิดบังบัญชีต้องรักษาเดือน YYYY-MM ที่ถูกต้อง
- คงการเลือกใช้ข้อเสนอเอง บัญชีปิดบัง revision conflict, audit และประวัติเดิม; ไม่เพิ่มสมุดจ่าย/ยอดค่าใช้จ่าย ไม่แก้ matching/ปิดรอบ/ส่งออกบัญชี
- ทดสอบ Node24 บน SSD: backend 171 checks ผ่าน (`runs/2026-10-07T07-04-03-429Z-d2984351`); integration 12 กลุ่ม, assist 75, assist UI 13 และ UI draft/month validation ผ่าน (`runs/2026-10-07T07-04-48-905Z-5321ef7b`)
- Browser ผ่าน CUA: pending บล็อก reviewed, บันทึกร่าง/reload คงเดือน ค.ศ. หมายเหตุและผู้ติดตาม แล้วเลือกหมวดบันทึก reviewed และตรวจประวัติ; ตรวจ 390×844 และแก้ header/workspace ไม่มี horizontal overflow ภายใน dialog
- รายงานหลักฐาน: `/Volumes/SSD Files/SOLAO/line-bill-capture/runs/2026-10-07T07-04-48-905Z-5321ef7b/reports/preparation-report.md`; ภาพ `preparation-form.png` ในโฟลเดอร์ reports เดียวกัน
- ข้อจำกัด: รอบ Local แบบจำกัดขอบเขตนี้ไม่ได้รัน full check/build/smoke จึงไม่ถือเป็น release gate ที่ผ่านแล้ว
- ค้าง: รวม source ตาม workflow เดิมและรัน release checks ครบก่อนพิจารณาปล่อย; งานนี้ Local เท่านั้น ไม่มี commit/push/deploy หรือแก้ฐานข้อมูล Production

## 6 ตุลาคม 2569 ปล่อยระยะ 1–3 ขึ้น Production

- Railway deployment `05c55f56-7195-4395-a9de-657c7db7eba4` SUCCESS จาก branch `lbc/integration-20261006` (ฐาน `lbc/production-base` + ระยะ 1, 2, 3) ด้วย upload เฉพาะ src/public/scripts/package/Dockerfile/railway.json/mobile-admin-v3/dist
- ก่อนปล่อย: runtime เดิม 71 ไฟล์ตรง branch ฐาน; backup DB+รูปลง SSD restore ตรวจผ่าน (#645 หายเป็นเรื่องเดิม); check/regression/smoke และเทสต์ UI ทุก phase ผ่าน (scope/assist บน fixture ใหม่, stale ต้องขยายเวลารอของเทสต์)
- หลังปล่อย: runtime 81 ไฟล์ตรง release; health ok; endpoint ใหม่ 401 เมื่อไม่ login; จำนวนแถวทุกตารางและ hash ของรายการ/คู่ไม่เปลี่ยน; UI โหลดครบไม่มี error
- รายงาน/หลักฐาน: `/Volumes/SSD Files/SOLAO/line-bill-capture/releases/expense-phases123-20261006-1791298673/release-report.md`
- ค้าง: เลื่อน `lbc/production-base` (รออนุมัติ), แก้เวลารอของเทสต์ stale, ระยะ 4–5

## 6 ตุลาคม 2569 ระยะ 3: สถานะข้อมูลค่าใช้จ่ายในคิวงานและหน้าสรุปฝ่ายบัญชี

- ป้ายสถานะ ยังไม่กรอก / ร่าง / ตรวจแล้ว ในคิวงานและหัวรายละเอียด, ตัวกรองตามสถานะ และหน้าสรุปตามช่วงวัน/กลุ่มที่กดไปยังรายการได้
- GET `/api/admin/expense-status/items` (batch ≤1000) และ `/summary` (≤400 วัน) อ่านอย่างเดียว ไม่สร้าง profile; ไม่นับ other/bill_page/incoming_transfer/pending และรายการ unsent/duplicate
- ไม่เปลี่ยน bucketRows/dayWorkCount/outstandingItem; สถานะค่าใช้จ่ายไม่บล็อกการปิดรอบ; "ตรวจแล้ว" ไม่ใช่การอนุมัติจ่ายหรือลงบัญชี
- ย้ายจาก checkout หลักเข้า branch รวม `lbc/integration-20261006` เฉพาะไฟล์ expense-status และจุดเชื่อมใน server.js/db.js/index.html/package.json

## 6 ตุลาคม 2569 ระยะ 1: ฟอร์มค่าใช้จ่ายและ "จัดเป็นอื่น ๆ" (branch `lbc/phase1-other-and-form`, ยังไม่ push/deploy)

- เพิ่มเหตุผลสำเร็จรูป "แลกเงินสด / โอนภายใน (ไม่ใช่ค่าใช้จ่าย)" (รวม 6 เหตุผล + ระบุเอง)
- บันทึกร่างไม่ต้องพิมพ์เหตุผล (ค่าเริ่มต้น "บันทึกร่าง" ทั้ง UI/server); ตรวจแล้วยังบังคับ; audit/revision immutable/409 คงเดิม
- ฟอร์มแสดงป้าย "จำเป็นสำหรับตรวจแล้ว" ตามประเภทรายการ และย่อส่วนร้านเมื่อเป็นโอนระหว่างบัญชี/เงินกู้
- ไม่แตะ Mobile V3, schema, matching หรือการส่งออกบัญชี

## 6 ตุลาคม 2569 ข้อมูลสำหรับค่าใช้จ่าย ระยะ 2: ช่วยลดงานซ้ำ (Local branch lbc/phase2-expense-assist)

- เสนอค่าจากเอกสารคู่ที่ยืนยันแล้ว (source `paired_document`), จำคู่ร้าน-ผู้รับ-ความสัมพันธ์จากรายการที่ตรวจแล้ว (`remembered_pair`), ปุ่ม "ใช้ข้อเสนอทั้งหมด" เติมเฉพาะช่องว่างที่มองเห็น, และรายชื่อร้าน/ผู้รับ/ธนาคารให้เลือกผ่าน `GET /api/admin/expense-profile-options`
- ไม่บันทึกอัตโนมัติ ไม่แก้ยอด/คู่/เงินสด/ปิดวัน/Mobile V3; เลขบัญชีปิดบังเสมอและไม่ถูกจำ; source ใหม่ตรวจกับ revision ที่ immutable
- รายละเอียดและกติกา: docs/EXPENSE_PROFILE_ASSIST.md; ยังไม่ deploy; ต้องรวมกับระยะ 1 บน branch รวมก่อนปล่อย

## 6 ตุลาคม 2569 ทดสอบหน้าค่าใช้จ่ายด้วยสำเนาข้อมูลจริง (Local)

- ใช้ SQLite online backup จาก Production แบบ readOnly/query_only ลง SSD แล้วแยกฐานทดสอบ; 2,775 รูป/4,102 ข้อความ เลือกตรวจ 20 เคส อ่านภาพจริง 17 รูป อีก 3 เป็นเอกสารระบบ ไม่ถือว่าตรวจครบเดือน
- แก้ข้อเสนอผู้รับของสลิปเก่าจากข้อความ OCR เดิม โดยอ่านเฉพาะฝั่งผู้รับ ไม่ใช้ผู้โอนเป็นร้าน; ค่าที่บันทึกต้องเลือกใช้ข้อเสนอเอง บัญชีปิดบังเหลือไม่เกิน 4 หลัก และเลขอ้างอิง biller ไม่ถูกใช้เป็นบัญชี
- แสดงเอกสารระบบ/ยอดเดิม/ต้นทางโดยแยกร้าน ชื่อบัญชี และผู้รับเงินจริง; บันทึก metadata ต้นทางในประวัติพร้อม hash ไม่อ้างว่ารูปปัจจุบันเป็นรูปประวัติ
- เปิดข้อมูลได้ทั้งบิลและสลิปในคู่ที่ยืนยันแล้ว; เคส #2557 มี 25 เอกสารใช้ตัวเลือกเอกสารกับปุ่มเดียว ไม่เพิ่ม 25 ปุ่ม
- ลิงก์ต้นทางใช้กลุ่ม วัน และส่วนงานจริง รวมถึง copied link; อ่าน context แบบจำกัดเมื่อข้อมูลอยู่นอกหน้าปัจจุบัน ใช้ข้อมูลล่าสุดก่อน cache และล้างลิงก์เก่าขณะโหลด
- “กลับไปดูแชทของรายการนี้” เปิดวัน/กลุ่มที่ส่งเอกสารจริง แทนวันธุรกรรม; ข้อเสนอร้านที่เคยกรอกเองและไม่ตรงข้อมูล AI เดิมระบุที่มา manual ไม่อ้างว่าอ่านจากบิล
- backend 110 checks, UI พร้อม readonly real snapshot และ API สมมติ 11 กลุ่มผ่านการตรวจอิสระชุด source เดียวกัน; real-copy HTTP ผ่าน 66 checks และตรวจ provenance เพิ่ม #3968 โดยไม่แก้ตารางการเงินเดิม
- หลักฐานและ log: `/Volumes/SSD Files/SOLAO/line-bill-capture/reports/expense-real-data-test-20261006/` รายงานหลักระบุ browser gate และข้อจำกัดทั้งหมด
- สถานะ Local เท่านั้น ไม่มี deploy/แก้ข้อมูล Production ไม่มีการเรียก AI หรือส่ง LINE; การบันทึกใหม่เป็นข้อมูลเตรียมค่าใช้จ่าย ไม่ใช่อนุมัติจ่าย/ยืนยันคู่/ส่งลงบัญชี

## 6 ตุลาคม 2569 ทำหน้าข้อมูลค่าใช้จ่ายสำหรับคอมและตรวจครบ flow (Local)

- ขยายหน้าต่างเป็นพื้นที่ตรวจเอกสารสองฝั่ง: รูป/ยอดต้นฉบับอยู่ซ้าย ฟอร์มสี่ส่วนอยู่ขวา เหตุผลและปุ่มบันทึกมองเห็นตลอดขณะเลื่อน; คงรูปแบบ backoffice เดิม
- เพิ่มคำอธิบายภาษาไทยพร้อมโฟกัสช่องแรกที่ต้องแก้ สถานะร่าง/กำลังบันทึก/สำเร็จจริง และประวัติค่าเดิม–ใหม่พร้อมแหล่งข้อมูล ผู้บันทึก เวลา เหตุผล และหลักฐานตามฉบับ
- แก้หลักฐานประวัติที่ message ID เดียวกันอาจแสดงข้อความฉบับใหม่แทนฉบับเก่า; รวมยอดเดิมของ bill_page/payment_voucher โดยไม่ใช้ยอดประกาศหรือยอดคู่มาแทน
- ปุ่ม “จัดเป็นอื่น ๆ” มี 5 เหตุผลและระบุเอง แยกการวิเคราะห์กับการสอน AI; เพิ่มตัวนับเหตุผลรวมไม่เกิน 1,000 ก่อนส่ง ป้องกันรายละเอียดถูก API เดิมตัดเงียบ ๆ
- แก้ Undo หลังสอน AI ให้ส่ง record_learning:false และคงตัวอย่างเก่าแทนการสอนกลับ; การดึงตัวอย่างประเภทตรวจสถานะและฉบับแก้ปัจจุบัน ไม่ใช้ตัวอย่างที่ถูกย้อนหรือเปลี่ยนเหตุผลไปแล้ว และผูกการสอนกับฉบับที่ route บันทึกจริงเมื่อมีการแก้พร้อมกัน
- ตรวจ Chrome ด้วยเอกสาร/แชทสมมติ: ทุกช่อง ปุ่ม หลักฐาน ประวัติ บันทึกร่าง/ตรวจแล้ว โหลดใหม่ ร่างแยกกลุ่ม สองแท็บบันทึกชนกัน คำตอบมาช้า เน็ต/ภาพ/AI ขัดข้อง กดซ้ำ คีย์บอร์ด ยกเลิก/ย้อนกลับ และ opt-in AI ผ่าน; ตรวจภาพจอ 1280×800, 1440×900, 1920×1080 ไม่มีล้นแนวนอนและปุ่มอยู่ในจอ
- check/build + smoke ผ่านบน SSD Node24; backend 55 checks, integration 11 HTTP groups, UI/Other tests และ regression ที่เกี่ยวข้องผ่าน พร้อมตรวจอิสระและเทียบ hash ชุดที่ทดสอบ ข้อแก้ความยาวเหตุผลทดสอบเพิ่มหลัง full check โดยไม่เปลี่ยน backend
- เพิ่ม scripts/expense-desktop-preview.mjs / expense-desktop-flow-test.mjs, คู่มือ MVP และ design brief; ผลแต่ละ phase, ภาพ, hash และ requirement matrix อยู่ `/Volumes/SSD Files/SOLAO/line-bill-capture/reports/expense-desktop-completion-20261006/`
- สถานะ Local เท่านั้น ยังไม่ deploy/schema migration ใน Production; ไม่เรียก AI/ส่ง LINE จริง ไม่เปลี่ยนยอดหรือคู่การเงิน ทะเบียนซัพพลายเออร์และการส่งเข้าระบบค่าใช้จ่ายอยู่ในแผนระยะถัดไป

## 6 ตุลาคม 2569 ปล่อยการแก้หน้ากระโดดขึ้น Production

- Deployment `db1cfda6-62df-4d6f-ba04-85e3cc7c527a` SUCCESS; scoped release จาก runtime Production เดิม ไม่อัปโหลดงาน dirty อื่นใน canonical checkout
- ปล่อย background-refresh guard, คงรายการเมื่อ AI เสร็จ และยกเลิก late chat alignment หลังผู้ใช้เริ่มเลื่อน; backend และ Mobile V3 compiled assets เดิม
- check + background scroll regression + smoke ผ่านบน SSD; runtime 60 ไฟล์ hash ตรง release manifest; health/ingest completeness ปกติ
- Browser จริง #2315: หน้าขวาคง scrollY 402.5 และแชทเลื่อนไป 806.5 โดยไม่ดึงหน้าขวาขึ้น; ขณะตรวจไม่มี AI queue จึงไม่สร้างงาน AI เพิ่มเพื่อทดสอบ polling
- เทียบก่อน–หลังครบทุกตาราง: ข้อมูลการเงิน คู่ เงินสด รอบปิด audit/learning และ raw LINE ไม่เปลี่ยน; #645 legacy เปลี่ยนเฉพาะ updated_at จาก startup ไม่เปลี่ยนเนื้อหา/ยอด/รูป
- รายงานและภาพ: `/Volumes/SSD Files/SOLAO/line-bill-capture/releases/scroll-refresh-20261006/release-report.md`

## 6 ตุลาคม 2569 แก้หน้ากระโดดจากการโหลด AI เบื้องหลัง (Local)

- กรณี /admin วันที่ 1 ก.ย. คันคลอง รูป #2315: AI polling เดิมเรียก data และสร้างหน้าบิล/แชทใหม่ทุกประมาณ 6 วินาทีแม้ข้อมูลรอบที่เปิดไม่เปลี่ยน ทำให้เกิดโอกาสเสียตำแหน่งเลื่อน
- data รับ background mode: เมื่อข้อมูลคิวเดิมไม่เปลี่ยนจะคง DOM เดิม; การโหลดด้วยปุ่มผู้ใช้และข้อมูลที่เปลี่ยนยังแสดงผลใหม่ตามปกติ. เมื่อ AI ทำงานเสร็จคงรายการที่เลือกหากยังอยู่ในคิว
- ยกเลิกการจัดตำแหน่งแชทจากรูปที่โหลดช้าหลังผู้ใช้เริ่ม wheel/touch/pointer/key ในแชท เพื่อไม่ดึงกลับหารูปเดิม
- regression ทดสอบ unchanged background/changed data/manual refresh และ delayed image alignment หลัง user scroll ผ่านบน SSD snapshot; inline scripts syntax ผ่าน. แก้ signature assertion เดิมให้รองรับ cancellation guard และเพิ่ม regression ใน npm run check
- ยังไม่ deploy ชุดนี้; ไม่เปลี่ยนข้อมูล Production หรือเรียก AI/ส่ง LINEจากการทดสอบ

## 5 ตุลาคม 2569 ซ่อมข้อมูลกันยายนใน Production ตามหลักฐานจริง

- ตามคำสั่งเจ้าของระบบ: ซ่อม 22 รายการ / 26 decision audit events เป็น transaction เดียว หลังสำรอง+restore และ rehearsal บน SSD; ไม่มี deploy โค้ดใหม่
- แก้สลิป CD #3624 22,290 → 23,290 และคู่ #3600; คืนบิล Regency #3968 8,320 และคู่ #3998; กยศ. #2239 ย้ายจากสลิปผิด #2237 ไป #2241 ตามเลขอ้างอิง; ค่าไฟ PEA ใช้บิลจริง #2931/#2677
- เลิกใช้ใบแทนซ้ำ #2912/#3642 และใบแทนเงินกู้/คืนยืม #3358/#3321 โดยเก็บเอกสารเดิม; แก้ธง checkout รวม #3432/#3434, vendor #2738 และใบเสนอราคา #3664/#3666/#3686
- Makro voucher 250 คงยอดจริงและ pending พร้อมหมายเหตุ; ไม่บันทึกเงินกู้เป็นค่าใช้จ่ายหรือว่าคืนเงินสำรองแล้ว
- ระบบเปิดรอบเดิม 5 รอบให้ทบทวน: 30 ส.ค. คันคลอง (dependency กยศ.), 5/6/7 ก.ย. คันคลอง, 6 ก.ย. สันกำแพง; ไม่ปิดแทนผู้ตรวจ
- อ่านกลับครบทุกแถว SQLite integrity ok, เทียบทุกตารางพบเฉพาะชุดซ่อม, raw LINE/images/cash/learning ไม่เปลี่ยน; Browser จริงเห็น CD 23,290/23,290 และ health ผ่าน
- รายงานก่อน–หลัง เหตุผล audit IDs และภาพอยู่ `/Volumes/SSD Files/SOLAO/line-bill-capture/reports/september-repair-20261005/report.md`

## 5 ตุลาคม 2569 ปล่อย UX ขึ้น Production และตรวจหลัง deploy

- ปล่อยเฉพาะ LINE Bill Capture จาก controlled release บน SSD โดยใช้ runtime Production เป็นฐาน; deployment `5d98cd61-9101-48cf-80ad-4e1deeb19236` สถานะ SUCCESS ตรวจเสร็จ 2026-10-05 13:10:15 ICT
- นำการลดปุ่ม ทางแก้ปัญหารายการนี้ และ UX การตัดสินใจระยะแรกที่บันทึกด้านล่างขึ้นหน้าคอมแล้ว; หน้า Mobile V3 ใช้ compiled assets เดิมตรง byte
- ตรวจเว็บจริงพบฟอร์มใบแทนอ้างฟังก์ชันก่อน script ถัดไปโหลด แก้เป็น lookup ตอน submit และเพิ่ม regression ทดสอบลำดับ script; ปรับไอคอนออกจากระบบให้ไม่ดันแถบเครื่องมือ
- ชุด release ผ่าน check+smoke บน SSD run 2026-10-05T05-53-30-387Z-1832054a; runtime 59 ไฟล์ hash ตรง manifest, health/ingest completeness ปกติ
- เทียบรายฟิลด์ก่อน–หลังใน capture_items 2703, capture_matches 898, cash payments 14, daily closings 104 และ AI learning examples 207: ไม่เปลี่ยน ไม่เพิ่ม ไม่ลบในข้อมูลที่ตรวจ; ยกเว้น worker AI fields ที่ไม่ใช้ในการเทียบ
- Browser จริง 30 ก.ย. คันคลอง: คิวศูนย์ถูกซ่อน ทางเงินไม่ใช่การซื้อไม่เสนอจับคู่/สร้างค่าใช้จ่าย ใบแทนรอรับรองสองข้อ และหมายเหตุคู่แยกจากช่องสอน AI ที่ไม่เลือกโดยค่าเริ่มต้น; console ไม่มี error/warning ใน flow ที่ตรวจ
- ไม่ใช้การยืนยัน/แก้ยอด/สร้างใบแทน/ส่ง LINE/อ่าน AI ใหม่เป็นการทดสอบ Production; ยังไม่มีสถานะพักถาวรหรือประเภทบัญชีใหม่สำหรับเงินโอนระหว่างบัญชี
- บันทึก release history, hashes, snapshot รายฟิลด์, ภาพ และผลตรวจ: `/Volumes/SSD Files/SOLAO/line-bill-capture/releases/ux-guidance-20261005/` (release-report.md / changes.jsonl)

## 5 ตุลาคม 2569 ลดปุ่มและเพิ่มทางแก้เคสผิดปกติใน Local

- เพิ่ม public/workflow-guidance.js/css: หน้าบิล/สลิปแสดงปุ่มหาหลักฐานหลัก ส่วนแก้ยอด เปลี่ยนประเภท เงินสด ส่ง LINE และจ่ายรวมย้ายเข้าเมนูตัวเลือกอื่น; หน้าคู่ธรรมดาคงปุ่มยืนยัน/ปฏิเสธและยุบหมายเหตุ
- ทาง “แก้ปัญหารายการนี้” เลือกปัญหาก่อนเปิดเครื่องมือเดิม ไม่เขียนสถานะเพียงเพราะเลือกปัญหา
- ใบแทนของสลิปไม่มีบิลต้องรับรองว่าเป็นค่าใช้จ่ายและตรวจค้นหลักฐานแล้วก่อนเปิดฟอร์ม; ปุ่มสุดท้ายบอกผลบันทึกค่าใช้จ่าย/ยืนยันคืนเงินตาม flow
- ซ่อนคิวศูนย์ยกเว้นคิวที่กำลังเปิด; ไม่ลดประเภทคิวหรือเปลี่ยนตัวนับ
- เพิ่ม scripts/ux-workflow-guidance-test.mjs และรวมใน npm run check; ไม่เปลี่ยน API/schema/กติกาบัญชี ไม่สร้างสถานะพักหรือประเภทโอนระหว่างบัญชีใหม่
- รายงาน สำเนาก่อนแก้ และผลตรวจอยู่ /Volumes/SSD Files/SOLAO/market-order-system/reports/lbc-workflow-guidance-20261005/ ยังไม่ได้ deploy
- ตรวจ final SSD run 2026-10-05T05-20-19-191Z-fdd43f43: check+smoke ผ่าน, workflow tests 6/6 และ browser ข้อมูลสมมติสองขนาดจอ; core hashes ตรง canonical

## 5 ตุลาคม 2569 ตรวจทางแก้เคสผิดปกติและปุ่มบน Production

- ตรวจ 30 ก.ย. คันคลองแบบอ่านอย่างเดียว พบสลิปเติมเงินเดือน #4012 ยังมีทางเลือกสร้างใบแทนทั้งที่แชทระบุไม่บันทึกค่าใช้จ่าย; บันทึกเป็นความเสี่ยงของ flow ไม่อ้างว่าเกิดการบันทึกผิดแล้ว
- เพิ่มข้อเสนอทางแก้แยกตามปัญหาและลักษณะธุรกรรมใน UX_BUTTON_REDUCTION_PLAN_2026-10.md; รายงาน/ภาพ/DOM/log อยู่ SSD reports/lbc-exception-ux-20261005/
- รอบนี้แก้เอกสารเท่านั้น ไม่แก้โค้ดแอป ไม่ deploy และไม่เขียนข้อมูล Production

## 5 ตุลาคม 2569 ปรับ UX การตัดสินใจระยะแรก

สถานะ: Local ผ่าน check, smoke, API regression และ browser preview บน SSD แล้ว ยังไม่ได้ deploy และไม่ได้แก้ข้อมูล Production

- หน้าคอม: เลือกเหตุผลยังไม่บันทึกจนกดยืนยัน ปิด/X/Escape/คลิกนอกหน้าต่างยกเลิกการตัดสินใจ ปุ่มยืนยันโดยไม่ระบุเหตุผลแยกและบอกผลชัด
- แยกหมายเหตุการตรวจจากการใช้เป็นตัวอย่าง AI โดยให้ผู้ใช้เลือกสอนเอง ค่าเริ่มต้นไม่เลือก และ API รับการอนุมัติเรียนรู้เฉพาะ boolean true
- Undo ทำให้ตัวอย่างที่ยกเลิกอนุมัติไม่ถูกใช้ใน prompt ถัดไป โดยเก็บแถวประวัติไว้ เพิ่มเวลาให้ย้อนกลับเป็น 30 วินาที และล็อกคำสั่งระหว่างย้อนข้อมูล
- POST /api/admin/match-groups รองรับ review_note บันทึกทุก edge ของชุดโดยไม่สอน AI อัตโนมัติ ช่องหมายเหตุแสดงข้อมูลเดิมเมื่อกลับมาตรวจ
- การเสนอชุดที่ยอดรวมตรงใช้เฉพาะผลค้นที่มองเห็น ไม่ล้างตัวกรองหรือเลือกสลิปที่ซ่อนไว้เงียบ ๆ
- เพิ่ม scripts/ux-decision-safety-test.mjs และรวมใน npm run check; อัปเดตกติกา AGENTS.md และ DECISION_ACTION_REGISTRY.md ตามพฤติกรรมใหม่
- เพิ่ม scripts/ux-decision-safety-api-test.mjs: HTTP จริงผ่าน operator session และ decision audit ครบ ตรวจ 6 กลุ่มกรณี รวม boolean consent, note persistence, replacement learning และ unique edges เมื่อกดซ้ำ
- ตัดตัวอย่างคู่ถูกที่สถานะคู่เดิมถูกปฏิเสธหลังเปลี่ยนคู่/ชุดออกจาก prompt แต่เก็บประวัติไว้ ตัวอย่างถอนยืนยันที่ผู้ใช้เลือกสอนยังใช้ได้ตามสถานะจริง
- ยืนยันคู่/ชุดแล้วแสดงภาพ หมายเหตุ และแชทของชุดที่เพิ่งบันทึก มีปุ่มตรวจรายการถัดไปแยก ไม่มีการยืนยันเพิ่มเติมจากปุ่มถัดไป ตรวจฐานข้อมูลและจำนวน audit ก่อน/หลังตรงกัน
- เปลี่ยนคะแนนจับคู่เป็นคะแนนความใกล้เคียง /100 ชุดที่คนสร้างไม่แสดงเหมือน AI มั่นใจ 100%; ผู้ส่งรูปใน LINE แยกจากผู้รับเงิน; เงินสดและส่ง LINE ระบุผลของคำสั่ง
- การตรวจหน้าจอพบฟอร์มของคิวถัดไปถูกแทรกในหน้าผลยืนยัน แก้ด้วยสถานะผลยืนยันและ guard ก่อนส่งมอบ
- ชุด check รวม API regression 6/6, Mobile V3 25 tests/build และ smoke ผ่านบน SSD run 2026-10-05T04-37-03-858Z-66dc2933 ตรวจ desktop 1440×900 และหน้าต่างเหตุผลที่ 1280×800 ด้วยข้อมูลสมมติ ยังไม่ได้ทดลองความเข้าใจกับผู้ใช้จริง
- หลักฐานและสำเนาไฟล์ก่อนแก้: /Volumes/SSD Files/SOLAO/market-order-system/reports/lbc-ux-phase1-20261005/ ไม่ reset/stash/commit งานค้างอื่น

## 6 กันยายน 2569 — ถอด Shadow AI ออกจากหน้าเว็บ

- ยกเลิก Shadow AI, Agent Health, การวิเคราะห์ก่อนผู้ใช้กด และคำถามติดตามทั้งหมด
- เปลี่ยนการตรวจสอบเป็น user-action audit log แบบเงียบ เก็บผู้ใช้ เวลา หน้า คำสั่ง ข้อมูลที่ส่ง และผลลัพธ์
- ไม่ลบประวัติ Shadow เดิมจากฐานข้อมูล และไม่กระทบ AI อ่านรูป/เสนอคู่ซึ่งเป็นงานหลักของระบบ

## 4 กันยายน 2569 — ยกเลิกมือถือรุ่นเดิม

- ลบ `mobile-admin/` และ `mobile-admin-v2/` รวมถึง route `/m`, `/m2`, build และชุดทดสอบเฉพาะรุ่นเดิม
- คงหน้าคอม `/admin` และมือถือ `/m3` โดยไม่เปลี่ยน API หรือข้อมูลในฐานข้อมูล
- Docker และ `npm run check` ใช้เฉพาะ frontend มือถือ V3 พร้อมทดสอบว่า route รุ่นเดิมคืน 404

## 27 สิงหาคม 2569 — รวมเอกสารได้มากกว่า 20 ใบ

- เอาเพดาน 20 รายการออกจากการรวมบิล/สลิป และเก็บสมาชิกทุกใบที่ผู้ใช้เลือก
- หน้าคอมและมือถือโหลด candidate แบบแบ่งหน้าจนครบ แทนการหยุดที่ 500 หรือ 20,000 รายการ
- ใช้ UUID เป็นรหัสชุดและเก็บความสัมพันธ์แบบ sparse เพื่อรองรับชุดใหญ่โดยไม่สร้างแถวแบบบิลคูณสลิป

## 25 สิงหาคม 2569 — เหตุผลปุ่มเดียวและตัวอย่างคู่ถูก/ผิด

- หน้า `/admin`, `/m2` และ `/m3` ใช้เหตุผลมาตรฐานแบบกดครั้งเดียวแล้วบันทึกการตัดสินใจทันที
  ส่วน `เหตุผลอื่น` ยังต้องพิมพ์และตรวจข้อความก่อนส่ง
- เหตุผลการยืนยันคู่ถูกบันทึกเป็น positive learning example และเหตุผลการปฏิเสธ/ถอนการยืนยัน
  ถูกบันทึกเป็น negative learning example โดยอัตโนมัติ ไม่ต้องติ๊กช่องเรียนรู้ซ้ำ
- เหตุผลของคู่เอกสารแยกตามผลตัดสินจริง เช่น ยอด/ผู้รับ/เลขอ้างอิง/บริบทแชทสำหรับคู่ถูก
  และยอดไม่ตรง/คนละร้าน/สลิปจ่ายบิลอื่น/เงินโอนเข้าสำหรับคู่ผิด
- เลือกหลักฐานจากแชทได้ก่อนกดเหตุผล โดยหลักฐานยังเป็นทางเลือกและคนยังเป็นผู้ยืนยันสุดท้าย
- ถ้าผู้ใช้พิมพ์หมายเหตุเฉพาะกรณี ระบบใช้ข้อความนั้นเป็นเหตุผลและไม่เปิดหน้าถามซ้ำ
- แก้บริบทเอกสารแบบ `ส่งรูป -> พิมพ์รายละเอียด`: ข้อความแรกหลังรูปกำหนดทั้งยอดและชื่อรายการ
  จึงไม่ดึงชื่อของรายการก่อนหน้า เช่น `น่องแก้ว` มาปนกับรูป `เอ็นแก้ว`
- รองรับการส่งรูปหลายใบติดกันก่อนพิมพ์รายละเอียดหนึ่งข้อความ โดยถือเป็นชุดเดียวกันและไม่ตัดบริบท
  เมื่อมีรูปเลขบัญชีหรือรูปประกอบคั่นระหว่างบิลกับข้อความ
- แก้รายการนำเข้าจากไฟล์ LINE ให้แปลงรหัสผู้ส่งชั่วคราวเป็น canonical LINE user ID ก่อนกรองบริบท
  ป้องกันข้อความของคนเดียวกันถูกตัดทิ้งเพราะรหัสสองรูปแบบไม่ตรงกัน

## 24 สิงหาคม 2569 — บริบทแชท บทบาทผู้ส่ง และสถานะการเรียนรู้

- ปรับการผูกข้อความกับรูปตามโฟลว์จริง `ส่งรูป -> พิมพ์รายละเอียด` โดยข้อความหลังรูป
  ของผู้ส่งคนเดิมชนะข้อความก่อนรูป และรองรับรูปประกอบหลายใบก่อนข้อความรายละเอียด
- เพิ่มบทบาทผู้ส่งในกลุ่ม: Jum เป็นเจ้าของร้าน/ผู้โอนหลัก, J. เป็นจัดซื้อและบัญชี,
  พร้อมบทบาทแคชเชียร์ ผู้จัดการ กรรมการผู้จัดการ เจ้าของร้าน และพนักงานตามข้อมูลที่เจ้าของระบบยืนยัน
- บทบาทเป็นเพียง context: ห้ามใช้ชื่อ/ตำแหน่งแทนการอ่านภาพ ทิศทางบัญชี และหลักฐานการโอนสำเร็จ
- บันทึก production snapshot: AI อ่านสำเร็จ 1,463/1,464 รูป, มี owner-approved learning
  examples 30 ตัวอย่าง, และ Shadow เห็นตรงกับคน 39/64 เคสที่ทั้งสองฝ่ายตัดสินได้ชัดเจน
- เพิ่ม [AI learning status](docs/AI_LEARNING_STATUS.md) เป็นจุดอ้างอิงกลางของบทบาท ตัวเลข และข้อจำกัด

## 22 สิงหาคม 2569 — หน้ายืนยันแล้วแบบซ้าย/ขวา

- หน้าเดสก์ท็อปถัง `เสร็จแล้ว` แสดงคอลัมน์บิลด้านซ้ายและสลิปด้านขวาในแถวเดียวกัน
- คู่แบบหลายบิลหรือหลายสลิปยังเรียงเอกสารต่อกันภายในฝั่งของตัวเอง
- จอไม่เกิน 900px จะกลับเป็นหนึ่งคอลัมน์เพื่อไม่ให้รูปและข้อความแคบเกินไป
- ถัง `สลิปไม่เข้าคู่` และ `บิลไม่เข้าคู่` เมื่อกด `จัดเป็นอื่น ๆ` สามารถให้ AI อ่านรูปพร้อมเหตุผลก่อนยืนยัน โดยแสดงชัดว่า AI เห็นตรงกันหรือยังต้องถามเพิ่ม
- เมื่อเปิดการเรียนรู้ ปุ่มยืนยันจะเปิดเฉพาะผลวิเคราะห์ที่ตรงกับเหตุผลฉบับล่าสุด ป้องกันแก้คำตอบหลัง AI ตรวจแล้วแต่บันทึกผลเก่า
- AI สร้างได้เฉพาะคู่เสนอ `รอตรวจ`; ห้ามยืนยันเข้า `เสร็จแล้ว` เองทุกกรณี และคู่เก่าที่ AI เคยยืนยันเองจะกลับเข้าคิวคนตรวจ
- หน้า `เสร็จแล้ว` แสดงคะแนน เหตุผล AI สรุปหลักฐาน และผู้ยืนยันตลอด พร้อมช่องสอนว่าเหตุผลหรือลำดับของ AI ผิดอย่างไรโดยไม่เปลี่ยนสถานะธุรกรรม
- หน้าบันทึกการตัดสินใจบนคอม `/m2` และ `/m3` เลือกข้อความหรือรูปใกล้เอกสารจากแชท LINE เป็นหลักฐานได้สูงสุด 6 รายการ และเก็บ snapshot ผู้ส่ง เวลา ข้อความ/รหัสรูปไว้ตรวจย้อนหลังใน Agent Health

## 1. เข้า git แล้ว

โฟลเดอร์ `line-bill-capture/` **ไม่เคยถูก track ใน git มาก่อน** งานทั้งหมดพึ่งไฟล์ในเครื่องอย่างเดียว
คอมมิต `f4f251c` นำเข้า git พร้อมกฎ ignore ที่จำเป็น

| ignore ที่เพิ่ม | เหตุผล |
|---|---|
| `.local-recovery/` | **รูปบิลและสลิปจริง 507 ไฟล์ 36MB** มีเลขบัญชี ชื่อคน ยอดเงิน |
| `.backups/` | สำเนาสำรอง `index.html` ระหว่างรีดีไซน์ |
| `tmp/` | ไฟล์ชั่วคราว |

ตรวจก่อน commit แล้วว่าไม่มี `.env` จริง (มีแต่ `.env.example` ที่ค่าว่าง) และสแกนหา
token/secret ในทุกไฟล์ที่ commit ไม่พบค่าจริง

---

## 2. หน้าตาใหม่ (v4 — Soft Dashboard)

แรงบันดาลใจจากงาน dashboard แนวพาสเทล การ์ดมุมมน ตัวเลขใหญ่คู่ป้ายสถานะ

### ระบบพื้นฐาน
- ยุบ `<style>` **5 ก้อนที่ทับกัน** เหลือชีตเดียว (AGENTS.md เตือนเองว่าการซ้อนชั้นเป็นปัญหา)
- เลิกฉีด CSS จาก JS (`flagCss`, `actionBarCss`) ที่เคยทับสไตล์หลักตอน runtime
- ฟอนต์ **Anuphan** · โทนพาสเทล mint / lemon / rose / sky / lilac ใช้เป็น **สีสถานะเท่านั้น** ไม่ใช้ตกแต่ง
- ย้ายแท็บบนหัวเป็น **แถบข้างที่ย่อ/ขยายได้** — จำสถานะใน localStorage, กด `[` สลับ, ตอนหุบมี tooltip

### แชท
- **ลากปรับความกว้างได้** 250–760px · ดับเบิลคลิกหรือ `Home` รีเซ็ต · ลูกศรซ้าย/ขวาปรับทีละ 12px (`Shift` = 40px)
- **หุบแถบข้าง → แชทกว้างขึ้น 162px พอดี** กับพื้นที่ที่ได้คืน เก็บ "ความกว้างฐาน" แยกจากโบนัส
  จึงสลับหุบ/กางกี่รอบก็ไม่ drift
- ปุ่ม `ดูสลิป` / `→ ไปยังถัง` ย้ายจากใต้รูปมาอยู่**ข้างขวาของรูป** · รูปใหญ่ขึ้น 210px → 340px
- **ปุ่ม `→ ไปยังถัง` เปลี่ยนสีตามสถานะ** ใช้ชุดสีเดียวกับแท็บถังงาน เพื่อให้สีหมายถึงสิ่งเดียวกันทั้งระบบ

| สถานะ | สี |
|---|---|
| เสร็จแล้ว | เขียว mint |
| รอตรวจ | เหลือง lemon |
| ต้องแก้ยอด / ขาดหน้ายอด | แดง rose |
| สลิปไม่เข้าคู่ | ฟ้า sky |
| บิลไม่เข้าคู่ | ม่วง lilac |
| อื่น ๆ | เทา |

---

## 3. ปรับโฟลว์การทำงาน

จากการไล่ดูจุดที่กดได้ทั้ง 46 จุดในหน้า admin แล้วหาว่าตรงไหนทำให้ผู้ใช้งง/ติดกับดัก

### อุดทางตัน
- ถัง **อื่น ๆ** เพิ่ม `นี่คือบิล` / `นี่คือสลิป` — เดิมถ้า AI จัดผิดมากองนี้ **กู้คืนจากหน้าจอไม่ได้เลย**
- ถัง **เสร็จแล้ว** เพิ่ม `ยกเลิกการยืนยัน` — เดิมยืนยันผิดแล้วแก้ไม่ได้
- ทุกถังมี `ข้ามไว้ก่อน` — เดิมถ้าตัดสินใจไม่ได้ต้องเลื่อนกลับไปคลิกในคิวเอง

### ลดของรก / ลดการกดพลาด
- ยุบปุ่ม `วิเคราะห์` + `จัดคู่ใหม่` เป็นเมนู **เครื่องมือ AI** ที่บอกขอบเขตในตัวเลือก
  (เดิม `จัดคู่ใหม่` ยิงทั้งฐานข้อมูลโดยไม่มี confirm และลอยอยู่บนหัวตลอด)
- ซ่อนช่องวันที่ 2 ช่องบนหัว (JS ยังใช้ค่าอยู่ แต่ผู้ใช้แตะไม่ได้แล้ว)

### ตัวเลขและความคืบหน้า
- **ป้าย AI นับความคืบหน้าสด** `AI อ่านแล้ว 39/50` พร้อมแถบ ถามซ้ำทุก 3 วิระหว่างมีคิว แล้วหยุดเอง
  อ่านครบแล้ว toast แจ้ง + รีเฟรชหน้าให้อัตโนมัติ
- **AI ปิดอยู่ → แสดง `AI ปิด · คิว N` และไม่ poll** ไม่แกล้งบอกว่ากำลังทำงานทั้งที่ไม่มีอะไรเดิน
- **รูปที่อ่านไม่สำเร็จแสดงเป็นป้ายแดง** + เมนู `ลองอ่านรูปที่ล้มเหลว` สั่งกลับเข้าคิวได้

### หน้าต้องตรวจยอด
- เปลี่ยนจาก 3 ปุ่มที่ลงท้ายว่า "เคลียร์ธง" เหมือนกันหมด เป็น **เลือกยอดที่ถูก**
  (`ยอดในเอกสารถูก` / `ยอดที่แจ้งในแชทถูก` / `พิมพ์ยอดอื่น`) — คำถามจริงมีข้อเดียวคือยอดไหนถูก

---

## 4. บั๊กที่เจอและแก้แล้ว

ตรวจ 3 ชั้น: ความสอดคล้องของข้อมูล 11 แบบ · เทียบสูตรนับงานสองฝั่งทั้ง 64 รอบ · สภาพปฏิบัติการ

### 4.1 งานผี — บอร์ดนับ แต่เปิดเข้าไปไม่เจอ

เดิม **8 จาก 64 รอบ (12.5%)** ตัวเลขบอร์ดกับหน้าวันไม่ตรงกัน ทั้งที่ AGENTS.md ระบุว่าต้องตรงเสมอ

| # | อาการ | ต้นเหตุ | แก้ที่ |
|---|---|---|---|
| 1 | `needs_amount` ค้างบนรูปที่ไม่ใช่บิลแล้ว (3 รายการ) — **เคลียร์ไม่ได้ตลอดกาล** | `applyAiAnalysis` ล้างสถานะให้เฉพาะหมวด `bill` และ `bill_page` ตกเคส `other` | `db.js` + ฟังก์ชันซ่อม `clearNeedsAmountOnNonBills()` |
| 2 | `duplicate` ถูกนับเป็นงานค้าง (2 รายการ) | `listDays` กรองแค่ `status != 'unsent'` แต่หน้าจอกรอง `duplicate` ด้วย | `listDays` |
| 3 | คู่สำรองจ่าย–คืนเงิน นับเป็น 2 (หน้าวันแสดงเป็นชุดเดียว) | บอร์ดไม่รู้จักความสัมพันธ์ของ chain | `listDays` |
| 4 | `rejected` — หน้าวันนับ บอร์ดไม่นับ (4 รายการ) | SQL นับแค่ `unmatched` | `listDays` |
| 5 | `orphan_page` — หน้าวันนับ บอร์ดไม่นับ (1 รายการ) | SQL กรอง `bill_page` ทิ้ง | `listDays` |

> **ทำไมไม่มีใครสังเกต:** วันที่ 9 ส.ค. บั๊ก #2 (+1) กับ #5 (−1) **หักกลบกันพอดี**
> ตัวเลขรวมออกมา 4 = 4 ดูเหมือนถูก ทั้งที่องค์ประกอบข้างในผิดทั้งคู่

**ผลหลังแก้: ตรงกันครบ 67/67 รอบ**

### 4.2 บิลไม่มียอดนอนผิดถัง

บิลที่ AI อ่านยอดไม่ออกค้างเป็น `unmatched` → ไปโผล่ถัง "บิลไม่เข้าคู่" ซึ่งมีปุ่มเดียวคือ *เลือกสลิป*
แต่**จับคู่ไม่ได้ตลอดกาล** เพราะตัวจับคู่ให้คะแนนจากความใกล้ของยอด

`markBillsMissingAmount()` แก้ได้อยู่แล้ว แต่ถูกเรียกเฉพาะตอนกดปุ่ม "จัดคู่ใหม่"
→ ย้ายมาเรียก**ตอนบูตเซิร์ฟเวอร์**ด้วย (คู่กับ `markSemanticDuplicateBills`)

### 4.3 รูปที่ AI อ่านไม่สำเร็จ หายเงียบ

4 รูป (`#459`–`#462`) `ai_status='failed'` จาก OpenAI server error — ไม่มีป้ายบอก ไม่มีปุ่มลองใหม่
ปุ่ม "วิเคราะห์" ก็ไม่หยิบไปเพราะสถานะเป็น `failed` ไม่ใช่ `pending`

→ ขยาย `requeueAiItems()` ให้รับ `ai_status` + เมนู `ลองอ่านรูปที่ล้มเหลว` + ป้ายแดงบนหัว
**ทดสอบแล้ว: 4 รูปกลับเข้าคิว อ่านสำเร็จครบ failed เหลือ 0**

### 4.4 ตัวกรองกลุ่มบนหัวเว็บ

- กลับจากหน้าวัน/หน้าธง แล้วค่าใน dropdown ค้างเป็นกลุ่มของวันนั้น ไม่ตรงกับที่บอร์ดแสดง
- **เลือกกรองกลุ่มไม่ได้เลยตอนเพิ่งเปิดหน้าแรก** เพราะ dropdown สร้างจาก `S.items` ที่ยังว่าง

→ แยกเป็น `renderGroupOptions()` ที่ลิสต์ทุกกลุ่มเสมอ + คืนค่าตัวกรองของบอร์ดเมื่อกลับมา

### 4.5 ถังว่างกดไม่เข้า

กด "ต้องแก้ยอด 0" แล้วเด้งกลับถังที่มีงานเงียบ ๆ → เหมือนปุ่มเสีย และ empty state
`"ถังนี้ว่าง"` ไม่มีวันถูกเห็น

→ เพิ่ม `S.bucketPinned` เลือกถังอัตโนมัติเฉพาะตอนเข้าวันใหม่ ถ้าผู้ใช้กดเองให้อยู่ถังนั้น

### 4.6 หัวเรื่องเป็นเลข id เปล่า

บิลที่ AI อ่านชื่อร้านไม่ได้ แสดงหัวเรื่องว่า `คู่ #377`
→ เพิ่ม fallback: ชื่อร้าน → รายการ → **ประโยคแรกของสรุป AI** → `บิล #id`

---

## 4.7 วัดผลและสืบย้อน AI ได้แล้ว (ใหม่)

แนวคิดจากหนังสือ *Building Applications with AI Agents* (Michael Albada, O'Reilly)
ที่เน้น **evaluation + observability** เป็นสิ่งที่ตัดสินว่า agent อยู่รอดใน production ไหม

### วัดความแม่น — `npm run eval`

ระบบมี ground truth อยู่แล้วโดยไม่รู้ตัว: ทุกครั้งที่คนกดยืนยันคู่ แก้หมวด หรือเคลียร์ธงยอด
คือการบอกคำตอบที่ถูก ดึงออกมาเป็นชุดข้อสอบได้ฟรี

```
จับคู่ถูกใบ      94.9%   56/59  (ไม่เสนอคู่เลย 2)
หมวดหมู่ถูก       100%   7/7
อ่านยอดได้เอง    93.2%   55/59  (คนเข้าไปแก้ยอด 6 ใบ)
รวม 96%   ·   ในคู่ที่จับถูก 49/56 จะถูก auto-confirm
```

รันฟรี ไม่ยิง OpenAI (ใช้ `ai_result_json` ที่บันทึกไว้ + `scoreSequencePair` ตัวจริง)
`--min N` ใช้เป็นเกณฑ์ใน CI ได้ · ไม่มีชุดข้อสอบก็ข้ามอย่างสุภาพ ไม่ทำ CI แดง

**กับดักที่เจอ:** ตอนแรกวัดยอดเงินได้ 16.7% ซึ่งหลอกตา เพราะวัดจากชุด "รูปที่คนเข้ามาแก้ยอด"
ซึ่งคนจะแก้ก็ต่อเมื่อ AI ผิดอยู่แล้ว → เปลี่ยนเป็นวัดจากบิลทุกใบในคู่ที่คนยืนยัน

### สืบย้อน — `node scripts/ai-trace.mjs`

เดิมเวลา AI ตัดสินผิด **สืบไม่ได้เลย**ว่าตอนนั้นเห็นอะไร ตอนนี้บันทึก JSONL วันละไฟล์
ตอบได้ว่ารูปนี้ใช้ context อะไร กี่ token กี่วินาที ตัดสินว่าอะไร ด้วยความมั่นใจเท่าไร

ข้อมูลจริงจากการรันครั้งแรก: เวลากลาง 4.6s · p90 8.5s · **7,605 token/รูป**
และพบว่า `learning_examples` ที่ป้อนเข้า prompt = **0 เสมอ** ยืนยันว่ากลไกสอน AI ยังไม่เคยถูกใช้

### 4.8 ปลุกกลไกสอน AI ที่ตายมาตลอด

`ai_learning_examples` มีตาราง มีการป้อนเข้า prompt มาตั้งแต่ต้น แต่มี **0 แถว** เสมอ
เพราะเดิมผู้ใช้ต้องพิมพ์หมายเหตุเอง **แล้วยังต้องติ๊ก checkbox อีก** — แทบไม่มีใครทำ
(`ai-trace` ยืนยัน: `context.learning_examples = 0` ทุกครั้งที่เรียก)

เปลี่ยนเป็นถามเฉพาะตอน **แก้สิ่งที่ AI ทำผิด** ซึ่งเป็นจังหวะที่สัญญาณมีค่าที่สุด:

- กด **ไม่ใช่คู่นี้** หรือ **ยกเลิกการยืนยัน** → เปิดแผ่นถามสั้น ๆ *"AI จับคู่นี้ผิดเพราะอะไร?"*
- **6 เหตุผลสำเร็จรูป กดปุ่มเดียวจบ** (ยอดไม่ตรง · คนละร้าน · สลิปจ่ายบิลใบอื่น ·
  บิลยังไม่ได้จ่าย · เป็นเงินโอนเข้า · คนละกลุ่ม) เลือกได้หลายข้อ + พิมพ์เพิ่มได้
- เลือกเหตุผล = ตั้ง `ai_learning_approved` ให้อัตโนมัติ ไม่มี checkbox ให้ผู้ใช้เห็นอีก
- **ข้ามได้เสมอ** และการปฏิเสธยังทำงานปกติ — ไม่ขวางการแก้งานเพื่อเก็บข้อมูลสอน
- ตอน **ยืนยัน** ไม่ถามอะไรเลย เพราะการเพิ่มขั้นตอนในทางที่คนเดินบ่อยที่สุด
  คือสาเหตุที่ดีไซน์เดิมได้ 0 แถว

ทดสอบวงจรเต็มแล้ว: ปฏิเสธพร้อมเหตุผล → เกิดแถวใน `ai_learning_examples` →
เรนเดอร์เข้า prompt เป็น `WRONG PAIR: ยอดเงินไม่ตรงกัน · สลิปนี้จ่ายบิลใบอื่น | bill=ค่าร้องเพลงพี่ม่อน 4900 | slip=4950`
แล้วคืนค่าข้อมูลทดสอบทั้งหมด

## 5. ตรวจแล้วสะอาด

| ตรวจอะไร | ผล |
|---|---|
| confirmed แต่ไม่มีคู่ / คู่ไม่ชี้กลับหากัน | 0 |
| match ชี้ไปแถวที่ไม่มีอยู่ | 0 |
| บิลหรือสลิปมีคู่ active ซ้อนกัน | 0 |
| คู่ยืนยันแล้วแต่หมวดผิดข้าง | 0 |
| duplicate / unsent ยังมีคู่ค้าง | 0 |
| ไฟล์รูปหาย | 0 / 949 |
| AI ค้างสถานะ processing | 0 |

---

## 6. สิ่งที่ต้องทำต่อ

### 6.1 ต้องทำก่อนขึ้น production

- [ ] **เปิด auth** — `/admin` และ `/api/admin` ยัง**เปิดให้ใครก็ได้ที่มี URL**
      `requireAuthPage` / `requireAuthApi` ถูก comment ไว้ใน `server.js`
      ต้องตั้ง `ADMIN_PIN` บน Railway **ก่อน** deploy (ไม่ตั้งจะ fail closed เป็น 503)
      แล้วคืน assertion anonymous-401 ใน smoke test + เลิกซ่อนปุ่ม `#logout`
- [ ] **ตรวจ `AI_SEQUENCE_MATCH_MIN_SCORE` บน production** — AGENTS.md ระบุว่าเคยตั้งเป็น `1`
      ซึ่งทำให้คู่ขยะทะลักเข้าถัง "รอตรวจ" ควรเป็น 50–60 (local ตอนนี้ = 50)
- [ ] รัน `npm run check && npm run smoke` แล้ว deploy ด้วย
      `railway up --detach --path-as-root .` **จากโฟลเดอร์นี้เท่านั้น** ห้าม deploy root repo

### 6.2 บั๊ก/หนี้

- [x] **ลบ `printClosedDay()` ทิ้งแล้ว** — ฟังก์ชันสร้าง A4 ฝั่ง client ~9.7KB ที่ไม่มีใครเรียก
      พร้อม helper อีก 3 ตัวที่ใช้เฉพาะข้างในมัน (`reportJson`, `reportImage`,
      `generatedReportDocument`) เหลือตรรกะการพิมพ์ชุดเดียวคือ `/admin/day-report`
- [x] **ค้นหาครอบครบแล้ว** — `bill_purpose`, `doc_ref`, `supplier_name`, `vendor_tax_id`,
      `notes`, `id` ทดสอบแล้วค้นด้วยชื่อร้าน / ยอด / เลขที่เอกสาร ได้ผลถูกต้อง
- [x] **MutationObserver enhancement layer — ตรวจแล้วไม่มีปัญหา**
      เดิมบันทึกไว้ว่าเสี่ยง "ปุ่มซ้ำทุกครั้งที่ render" ทดสอบจริงด้วยการสั่ง `render()`
      ซ้ำ 8 รอบในทุกถัง **ไม่พบปุ่มซ้ำแม้แต่ตัวเดียว** — enhancer ทั้ง 6 ตัวมี guard ครบ
      (`if($('...'))return` หรือ `!panel.querySelector('#...')`) ยังคงเป็นโครงที่อ่านยาก
      แต่ไม่ใช่บั๊ก จึงไม่รื้อโดยไม่มีเทสต์คุม
- [ ] **`ai/rematch` ยังไม่รับขอบเขตวันที่** — `rebuildAiMatches()` ไม่มีพารามิเตอร์
      **ตัดสินใจยังไม่ทำในรอบนี้:** ต้องแก้ `listAutoMatchItems` ที่ป้อน candidate ให้
      `autoMatchAiPairs` ซึ่งเป็นหัวใจของเครื่องจับคู่ ถ้าจำกัดขอบเขตผิดจะทำ
      **การจับคู่ข้ามวันพัง ซึ่งคิดเป็น ~33% ของคู่ทั้งหมด** ควรทำตอนมีเทสต์คุมเครื่องจับคู่ก่อน
      แนวทางที่ปลอดภัย: จำกัดเฉพาะฝั่ง**บิล**ตามช่วงวัน แต่เปิดพูลฝั่ง**สลิป**กว้าง
      อย่างน้อย `AI_MATCH_MAX_HOURS` (ยึดกติกา "คู่เป็นของวันที่ของบิล")

### 6.3 ทดสอบแล้ว

- [x] **ปิดรอบ / เปิดรอบใหม่** — ปิดรอบ 14 ก.ค. สันกำแพง ได้ snapshot ถูกต้อง
      (ยอดบิล 5,830 = ยอดสลิป 5,830 · ค้าง 0) ปุ่มเปลี่ยนเป็น "เปิดรอบใหม่",
      ป้ายขึ้น "เคลียร์ครบ", ปุ่มพิมพ์โผล่ · เปิดรอบใหม่แล้วกลับสภาพเดิมครบ
- [x] **หน้าพิมพ์สรุปรอบ** — 4 แผ่น A4 · รูปเอกสาร 6 รูป · ผลต่างกระทบยอด 0.00
      · gate ทำงาน: วันที่ยังไม่ปิดตอบ **409** ทั้งก่อนและหลังเปิดรอบใหม่
- [x] **จอเล็ก 375×812** — ไม่ล้นแนวนอน · แถบข้างกลายเป็นแถวไอคอน · ปุ่มหุบและ
      ที่จับลากแชทถูกซ่อน · layout เป็นคอลัมน์เดียว

### 6.4 ข้อควรระวังเรื่องค่าใช้จ่าย AI

จากตัวเลขจริง: **~6,000 tokens/รูป** (949 รูป ≈ 1.1M tokens ≈ ฿56)

| สั่งอะไร | รูป | ประมาณการ |
|---|---|---|
| อ่านใหม่ 1 วัน | ~40 | ~240K tokens |
| อ่านใหม่ทั้งเดือน | ~900 | **~5.4M tokens** |

`npm run preview` **ปิด AI ไว้เสมอ** เพื่อกันเผาเครดิตตอนรีวิวข้อมูลจริง
ต้องสั่ง `PREVIEW_AI_ENABLED=1 npm run preview` ถึงจะเปิด

---

## 7. รันในเครื่อง

```bash
# ซิงก์ข้อมูลจาก production ลงมา (แทนที่ของเดิมในเครื่อง)
npm run preview:sync

# เปิด preview แบบไม่ใช้ AI (ค่าเริ่มต้น ปลอดภัยที่สุด)
npm run preview

# เปิดพร้อม AI — ต้องมี OPENAI_API_KEY ใน .env
PREVIEW_AI_ENABLED=1 npm run preview
```

เปิดที่ `http://localhost:8010/admin` — ข้อมูลและรูปทั้งหมดอ่านจาก `.local-preview/data`
การกดยืนยัน/แก้ไขในหน้านี้**ไม่ไปถึง production** และการส่ง LINE ถูกบังคับเป็น mock
# 2026-08-21 - Mobile V3 accessibility trial

- Added an isolated `/m3` React/Vite PWA that shares the existing authenticated admin API and
  SQLite data while preserving `/m` and `/m2` as fallbacks.
- Reworked every mobile route for older users with larger text and controls, explicit Thai action
  wording, guided daily/review flows, two-step multi-document matching, clearer amount decisions,
  and non-technical Shadow AI labels.
- Added `/m3` auth smoke coverage, a separate PWA scope, Docker build stage, and responsive random
  UX audit at 320, 390, 430, and 768 pixel widths.

## 2026-10-06 — LBC-01 / LBC-02
- Guard desktop request scope through hydration and errors; block financial actions during navigation.
- Reject incompatible receipt substitute retries with actionable 409 and original-document link; identical confirmed retries do not mutate the pair.
- Receipt form clears completed retry cache; reopening always checks server again. Production final deployment `e068749b-53a7-4ae5-b66b-69a97ce5ce74` SUCCESS; 61 runtime hashes verified.

## 2026-10-06 — ข้อมูลเตรียมค่าใช้จ่ายต่อเอกสาร (local MVP)

- เพิ่ม profile แยกผู้รับเงินจริง/ซัพพลายเออร์/วัตถุประสงค์/สาขา พร้อมข้อเสนอจาก OCR เดิมที่ต้องเลือกใช้เอง
- บันทึกร่างและตรวจข้อมูลผ่าน revision conflict guard, immutable old/new audit และ actor/action/entity binding ของเส้นทางใหม่
- เพิ่ม dialog สี่ส่วน คงร่างต่อรูปเมื่อปิด/สลับรายการ และไม่ให้ polling ทับข้อมูลที่พิมพ์
- เพิ่ม backend/UI/HTTP integration tests; ไม่มี auto-match, amount edit, AI call หรือ accounting export ใน flow นี้
- เพิ่มเหตุผลสำเร็จรูปใน Other dialog และแยก AI analysis/learning opt-in (งาน local ก่อนหน้า)
- Production deployment ยังไม่รวมงานชุดนี้; ดู docs/EXPENSE_PROFILE_MVP.md และ SSD verification report

### ผลตรวจรวมของ local MVP

- เปิดหลักฐานรายช่อง แยกข้อความ snapshot ออกจากแชทปัจจุบัน และเอาหลักฐานเดิมออกเมื่อแก้เป็นข้อมูลกรอกเอง
- แก้ native SQLite audit SELECT ให้ free statement ใน finally ป้องกัน read snapshot ค้างและ database locked หลังอีก connection เขียน
- ตรวจหลักฐานซ้ำทั้งข้อมูลเดิมและข้อมูลใหม่เมื่อแก้บางช่อง เพื่อไม่เก็บข้อความที่ถูก unsend เป็นหลักฐานปัจจุบัน
- แก้ receiptDraftNotice ที่อ้าง error นอก catch ทำให้หน้าใบรับเงินเปิดไม่ได้
- ปรับ fixtures ของ UX batch1/batch2/background scroll ให้มี scope/generation state ตามหน้าใช้งานจริง โดยคง assertions เดิม
- ผ่าน backend 55 checks, HTTP integration 10 กลุ่ม, UI tests, npm check, mobile V3 25 tests/build, smoke และ regression สองชุดเพิ่มเติม บน SSD ด้วยข้อมูลสมมติ
- ตรวจ browser จริงที่ desktop และ 390px: บันทึกร่าง คงร่างเมื่อปิด/เปิด dialog และไม่มี dialog ล้นแนวนอน; ยังไม่มี Production migration/deploy สำหรับ MVP นี้

## 6 ตุลาคม 2569 — รวมระยะ 4–5 สำหรับปล่อย Production

- ฐาน: Production ระยะ 1–3 deployment 05c55f56-7195-4395-a9de-657c7db7eba4 / integration commit 0486c3d; รวมเฉพาะ patch ระยะ 4–5 บน branch codex/lbc-phase45-release โดยไม่แตะ checkout หลัก
- ผ่าน npm check/build, smoke, scope-receipt, backend expense/assist/status และ browser 21 จุด (รวม reviewed บน SSD, 25 เอกสาร, confirm/unconfirm/Undo) บน SSD หลังรวม
- Mobile V3 dist ตรง runtime เดิมทุก byte; ไม่รวมงาน AI lifecycle/closing/auth ที่ค้างใน canonical
- สถานะ: กำลังเตรียมปล่อยตามอนุมัติผู้ใช้; ผล Production และ deployment id จะบันทึกหลังยืนยัน SUCCESS
- หลักฐาน: /Volumes/SSD Files/SOLAO/line-bill-capture/releases/expense-phases45-20261006-455c; เทสต์ runs/2026-10-06T15-42-03-616Z-f2773b79 และ runs/2026-10-06T15-42-04-877Z-67b8af56

## 6 ตุลาคม 2569 — Production ระยะ 4–5

- ปล่อยสำเร็จ: Railway ab90ba47-d84d-4f4b-b12c-08b79f8a7fc6 (SUCCESS), source commit 5b1fe49 บน codex/lbc-phase45-release จากฐาน Production ระยะ 1–3
- ข้อเสนอครบจากแชท/AI summary/กลุ่ม/OCR คู่, ประเภทนำส่งหน่วยงานรัฐ; ปุ่มค่าใช้จ่ายหนึ่งปุ่มและ UI คู่ลดข้อมูลขัดกัน; คง Mobile V3 bytes เดิม
- ผ่านเทสต์ทั้งหมดหลังรวมบน SSD; Production health/API/runtime hash และ browser #2335/#2345/#2557 ที่ 1440x900 ผ่าน
- Backup DB+images restore/checksum ผ่าน; protected data ตรงเดิม ยกเว้น updated_at #645 จาก startup repair เดิม (ไม่มีผลยอด/คู่)
- ไม่สร้าง facts สมมติใน Production; save/revision/audit/Undo พิสูจน์บน SSD. ไม่มี push หรือแก้ canonical dirty tree; production-base ยังไม่เลื่อนตามกติกาอนุมัติแยก
- รายงาน: /Volumes/SSD Files/SOLAO/line-bill-capture/releases/expense-phases45-20261006-455c/release-report.md

## 7 ตุลาคม 2569 — จัด UX ฟอร์มข้อมูลสำหรับค่าใช้จ่ายใหม่ (Local)

- รวมเป็นฟอร์มหลักชุดเดียว เรียงประเภท → รายละเอียด → ร้านที่เกี่ยวข้อง → ผู้รับ → สาขา; ย้ายช่องเพิ่มเติมเข้า disclosure
- ลดคำอธิบายซ้ำและป้ายจำเป็น; สถานะอยู่จุดเดียว ไม่แสดงฉบับ 0 ว่าบันทึกแล้ว; ข้อเสนอที่ใช้แล้วซ่อนจนแก้ค่าออก หลักฐานและประวัติยังเปิดดูได้
- คง explicit adoption, draft แยกเอกสาร, reason/audit, validation และ revision conflict; เปลี่ยนเฉพาะ desktop public JS/CSS
- Local บน branch codex/lbc-expense-form-ux จาก source ที่ปล่อย ab90ba47; ไม่ได้ deploy
- เทสต์ check/build/smoke, scope/expense/assist/status ผ่านบน SSD run 2026-10-07T06-17-26-602Z-f2d50897; UI ใหม่ผ่าน 8 กลุ่ม รวม 409/reload บน run 2026-10-07T06-21-58-670Z-064ea518; รายละเอียด/ข้อจำกัดอยู่รายงาน
- หลักฐาน/ภาพก่อนหลัง: /Volumes/SSD Files/SOLAO/line-bill-capture/reports/expense-form-ux-20261007/report.md

## 7 ตุลาคม 2569 — เพิ่มสีและไอคอน จัดพื้นที่เน้นคอม (Local)

- แบ่งกลุ่มสีน้ำเงิน/ไอคอนเอกสาร เขียว/ปฏิทิน ม่วง/บุคคล; สีอ่อนและแถบขอบช่วยแยกงานโดยคงข้อความอ่านชัด
- Desktop >=1100px วางรายละเอียดกับหมวด/รอบคู่กัน ร้าน/ผู้รับสามคอลัมน์ด้านล่าง ลดขนาดพื้นที่ว่างและคงปุ่มบันทึกด้านล่าง
- ตรวจจริง1280x800: ช่องหลักและช่องติดตามเห็นพร้อมกัน ไม่ล้นแนวนอน; ฟอร์ม565px เนื้อหาทั้งหมด723px (รวม disclosure/history) เลื่อนส่วนท้าย158px
- UI draft/provenance/validation และ assist UI ผ่านหลังปรับ; ปุ่มบันทึกร่างผ่าน browser ข้อมูลสมมติ SSD. ไม่มี backend/Production change
- ภาพ: /Volumes/SSD Files/SOLAO/line-bill-capture/runs/2026-10-07T07-04-48-905Z-5321ef7b/reports/preparation-colour-desktop.png
- ผู้ใช้ให้เน้นคอมก่อน; mobile เป็น fallback เดิมพร้อมปุ่มเปิด/ย่อหลักฐาน ยังไม่ถือเป็นงานออกแบบมือถือเสร็จ

## 7 ตุลาคม 2569 — เอาช่องผู้รับผิดชอบตามข้อมูลออก (Local)

- เอา followup_owner ออกจากช่องกรอกทั้งหมวดรอจัดหมวดและข้อมูลเพิ่มเติม ตามคำขอผู้ใช้; คงค่าที่เคยบันทึกและประวัติ ไม่ลบข้อมูลย้อนหลัง
- ตรวจ syntax ผ่าน; ปรับ preview Local บน SSD แล้ว ไม่มีการเปลี่ยน Production

## 7 ตุลาคม 2569 — เลือกสาขาจากดรอปดาวน์ (Local)

- เปลี่ยน branch เป็นดรอปดาวน์ คันคลอง / บ้านเจ๊ / ส่วนกลาง; คงตัวเลือกว่างและรองรับค่าสาขาเก่าเป็นตัวเลือกข้อมูลเดิม ไม่เปลี่ยนค่าที่บันทึกอัตโนมัติ
- ตรวจ syntax ผ่าน และอัปเดต preview SSD; Production ยังไม่เปลี่ยน

## 7 ตุลาคม 2569 — เพิ่มสาขาผลิต (Local)

- ตัวเลือกสาขาเรียง คันคลอง / บ้านเจ๊ / ผลิต / ส่วนกลาง ตามคำขอผู้ใช้; อัปเดต preview SSD และตรวจ syntax ผ่าน


## 7 ตุลาคม 2569 แยกลักษณะรายการกับหมวดค่าใช้จ่าย (Local)

- เปลี่ยนชื่อเป็น “ลักษณะรายการ” และ “ใช้จ่ายเรื่องอะไร” พร้อมตัวอย่างสั้น ๆ; หมวดไม่แสดงสำหรับโอนภายใน เงินกู้ และนำส่งเงินที่หักไว้/ชำระภาระเดิม
- เปลี่ยนชนิดแล้วมีหมวดค้างจะแสดงค่ากับปุ่ม “ล้างหมวดเดิมในร่าง” ไม่ลบเอง; UI/API กันการตรวจแล้วจนแก้ความขัดแย้ง แต่บันทึกร่างได้
- ยกเลิกตัวเลือกใหม่ “ไม่ใช่ค่าใช้จ่าย” ซึ่งซ้ำกับลักษณะรายการ; ข้อมูลเดิม/ประวัติยังอยู่และต้องตรวจใหม่ก่อนบันทึกว่าตรวจแล้ว
- แก้บั๊กบังคับความสัมพันธ์ร้านกับผู้รับเงินจากข้อมูลเก่าเมื่อช่องร้านถูกย่อในรายการที่ไม่เกี่ยวข้อง
- SSD Node24 backend185 checks, UI และ HTTP12 groups ผ่าน; ลองกดจริง บันทึก เปิดใหม่ และสลับประเภทผ่านในชุดสมมติ ไม่มีข้อมูลการเงินเปลี่ยนจากการทดสอบ backend; ยังไม่ปล่อย Production


## 7 ตุลาคม 2569 กันความผิดพลาดจากการใช้งานฟอร์มค่าใช้จ่าย (Local)

- แยก “ตรวจหลักฐานแล้ว” กับ “พร้อมเตรียมเข้ารอบ”; ร่างที่ครบยังไม่พร้อม และตรวจแล้วที่ขาดหมวด/เดือน/สาขาไม่ถูกนับเป็นพร้อม
- เพิ่ม “หลายหมวด / รอแยกยอด” และกันตรวจแล้วจนจัดหมวดเสร็จ; ยังไม่มีการแยกยอดเงินจริง
- สรุปรายการรวมเฉพาะหลักฐานที่คนยืนยันคู่แล้ว ป้องกันนับบิล/สลิปซ้ำ และเตือนข้อมูลประเภท/หมวด/เดือน/สาขาที่ขัดกัน; คงจำนวนเอกสารเดิม ไม่มีการรวมยอดกำไร
- ล็อกฟอร์ม/API สำหรับรอบเอกสารหรือ anchor คู่ที่ปิดแล้ว; race409 เก็บร่างไว้ ไม่เปิดรอบเอง
- เตือนร่างยังไม่บันทึกและเดือนต่างจากหลักฐาน; รายการโอน/เงินกู้/นำส่งต้องอธิบายหมายเหตุเสมอ; ไม่คืนช่องผู้รับผิดชอบที่ผู้ใช้ให้เอาออก
- SSD Node24 full check+smoke ผ่าน, backend226, HTTP13, summary8 และ closed-round/UI parity tests ผ่าน; ลองกดจริงด้วยข้อมูลสมมติบนจอ1280×800
- รายงาน: /Volumes/SSD Files/SOLAO/line-bill-capture/runs/2026-10-07T07-45-30-119Z-cfe53024/reports/user-error-guards-report.md
- Local ยังไม่ปล่อย Production; ไม่แก้ยอดเงินจริง/การอนุมัติจ่าย/ข้อมูลเดิมอัตโนมัติ; การแยกยอดหลายหมวด/หลายสาขาและสรุปกำไรเป็นงานต่อยอด


## 7 ตุลาคม 2569 ทดลองข้อมูลจริงหนึ่งสัปดาห์ (Local)

- นำfresh readonlyProduction snapshotมาทดสอบ30ก.ย.–6ต.ค. บนSSD:237รูป,คิว64บิล+98สลิป;162ร่างและอ่านใหม่ผ่าน ตารางการเงินเดิม/ต้นฉบับไม่ถูกเปลี่ยนโดยexpenseflow
- พบ91ข้อเสนอสาขาเป็นสันกำแพง ผู้ใช้ยืนยันว่าคือบ้านเจ๊ จึงแปลงเฉพาะข้อเสนอใหม่ exactalias ไม่แก้ชื่อกลุ่มหรือข้อมูลที่บันทึกไว้; ทดสอบซ้ำoutsidechoicesเหลือ0
- เปลี่ยนหัวสรุปเป็นคิวเตรียมค่าใช้จ่ายและบอกว่าคู่รอยืนยันยังแสดงแยกกัน เพราะweekนี้ไม่มีคู่ยืนยันจริง
- พบภาพสลิปhashเหมือนกัน2คู่และOther5รายการที่มีคำแนวเอกสารการเงิน ต้องตรวจหลักฐานต่อ ไม่รวม/ลบหรือสรุปเป็นค่าใช้จ่ายเอง
- เก็บเครื่องมือreal-week test/preview; backend226+alias,assist75,summary8 และAPI162draft casesผ่านบนSSD;ลองกดจริง1บิลเงินกู้บนสำเนา
- รายงาน /Volumes/SSD Files/SOLAO/line-bill-capture/reports/real-week-20261007/report.md; Localไม่deploy/push ไม่เรียกAI/ส่งLINE/แก้ข้อมูลProduction

## 7 ตุลาคม 2569 ข้อเสนอลักษณะรายการและหมวด (Local)

- เสนอลักษณะรายการและหมวดจากวัตถุประสงค์และสรุปเดิมที่ระบุค่าใช้จ่ายชัดเจน พร้อมเหตุผลในส่วนข้อเสนอเดิม ต้องกดรับเอง ไม่บันทึกอัตโนมัติ
- งดเดาจากชื่อผู้รับ ธนาคารหรือยอดล้วน; ข้อความกำกวม/ขัดแย้งงดเสนอ หลายหมวดเสนอให้แยกยอด เงินกู้/โอนภายใน/นำส่งไม่เสนอหมวดค่าใช้จ่าย
- ตรวจค่าและหลักฐานข้อเสนอซ้ำบน backend ป้องกันการสลับหมวดหรืออ้างเอกสารอื่น เก็บ source classification ในประวัติ เหตุผลแสดงแยกจาก payload

## 7 ตุลาคม 2569 ปล่อยฟอร์มเตรียมค่าใช้จ่ายและข้อเสนอ (Production)

- Railway deployment `556fefed-7042-4b07-a31f-6350013fdd0c` SUCCESS; ผู้ใช้อนุมัติปล่อยในแชทนี้ Source21ec6cf บน branchรวมcodex/lbc-expense-integration-20261007 ต่อจากProductionab90ba47
- ปล่อยฟอร์มdesktop สี/ไอคอน/พื้นที่กระชับ หมวด/เดือน dropdown4สาขา aliasสันกำแพง→บ้านเจ๊ ข้อเสนอลักษณะรายการ/หมวดพร้อมเหตุผล readiness/คิวหลักฐานและตัวกันexpenseeditในรอบปิดแล้ว; ข้อเสนอยังต้องกดรับ ไม่บันทึกเอง
- check/build/closed-round tests/smoke ผ่านบนSSD;สำรองDB+รูปและrestore/checksumผ่าน. Health/authenticatedAPI/runtimehashes/Mobilebytesและหน้าเว็บจริงผ่าน. Expenseprofiles4/revisions4เงินสดรอบ/learning/แชทคงเดิม;การจับคู่/ใบแทนที่เปลี่ยนระหว่างปล่อยมีdecisionauditจากผู้ใช้ ไม่เหมารวมว่าฐานทั้งชุดนิ่ง
- รายงานและรูป: `/Volumes/SSD Files/SOLAO/line-bill-capture/releases/expense-preparation-20261007/release-report.md`. ไม่มีpushหรือเปลี่ยนcanonicaldirtytree;ไม่เลื่อนproduction-baseเพราะต้องอนุมัติแยก

## 7 ตุลาคม 2569 เพิ่มยกเลิกใบแทนใบเสร็จ (รอปล่อย)

- เพิ่มปุ่มยกเลิกใบแทนในรายละเอียดเอกสาร/คู่ พร้อมเหตุผลและข้อความผลที่จะเกิดขึ้น; soft cancelคงเอกสาร สลิปและประวัติ ถอนเฉพาะคู่ใบแทน/สลิปโดยไม่เปลี่ยนยอด
- POST `/api/admin/items/:id/receipt-substitute/void` มี audit action receipt_substitute.void; กันข้อมูลเก่า กดซ้ำ รอบปิด ชุดหลายเอกสารและเงินทดรอง/คืนเงินที่ผูกอยู่ ไม่ส่งfeedbackว่าAIผิด
- คงไฟล์ยกเลิกผ่านstartup cleanup และกันการแก้/สร้างซ้ำเพื่อคืนใบแทนเดิม; ไม่มีschemaใหม่ Mobileปรับเฉพาะaction registryเพื่อเทสต์ความตรงกัน คงcompiledเดิมเมื่อปล่อย
- ทดสอบเคสจริงใบแทน#4511จำนวน250000เฉพาะสำเนาSSD ผ่านการกดยกเลิกและยอดสลิป#4012คงเดิม; ไม่ยกเลิกเอกสารจริงในProductionจากคำสั่งเพิ่มฟีเจอร์นี้
- รายงานปล่อย: `/Volumes/SSD Files/SOLAO/line-bill-capture/releases/receipt-cancel-20261007/release-report.md`


## 7 ตุลาคม 2569 ปล่อยปุ่มยกเลิกใบแทน (Production)

- Railway `a3fd27b3-4876-40f3-9b79-6c95194171c0` SUCCESS จาก source `e4f794e`; ปุ่มยกเลิกพร้อมเหตุผลและยืนยันแสดงในเคสจริงแล้ว
- Full check/build/smoke บนSSDและHTTP48checksผ่าน; สำรอง/restore DBและรูป ตรวจruntime/API/auth และเปิดdialogจริงแล้วกลับไปตรวจโดยไม่ยืนยันยกเลิกProduction
- เคส#4511ยอด250000ทดสอบยกเลิกเฉพาะสำเนาSSD; Productionยังเก็บใบแทนเดิม ผู้ใช้สามารถระบุเหตุผลและยืนยันจากปุ่มได้
- ตารางprofile/revision/เงินสด/รอบ/learningคู่/แชทคงเดิม; ผู้ใช้แก้ยอด/หมวด/จับคู่ระหว่างปล่อยมีauditแยกในรายงาน ไม่อ้างว่าฐานทั้งหมดไม่เปลี่ยน
- รายงาน `/Volumes/SSD Files/SOLAO/line-bill-capture/releases/receipt-cancel-20261007/release-report.md`; คงMobilecompiledเดิม ไม่มีpushหรือเลื่อนproduction-base


## 7 ตุลาคม 2569 บันทึกการตรวจไม่บังคับ

- เว้นช่องบันทึกการตรวจได้ทั้งร่างและตรวจแล้ว UI/APIตรงกัน; เก็บผู้ตรวจ เวลาและข้อความสถานะในประวัติ ไม่ต้องพิมพ์เหตุผลซ้ำ
- คงข้อกำหนดข้อมูลหลัก รอบปิดและrevision guard; ทดสอบbackend240,UI,HTTP13groupsและfullcheck/build/smokeผ่านบนSSD run2026-10-07T09-52-39-745Z-e8ae933a
- เตรียมปล่อยตามการอนุมัติProductionในงานต่อเนื่องนี้ รายงาน `/Volumes/SSD Files/SOLAO/line-bill-capture/releases/optional-review-note-20261007/release-report.md`

- ปล่อยแล้ว Production SUCCESS `caaf9846-ef01-498a-abb6-3c8d1e2009ce` source1c4e3e7; health/runtimehashes/Mobilebytesผ่าน เปิดฟอร์มจริงเห็นข้อความไม่บังคับ โดยไม่บันทึกข้อมูลProduction ตารางเปรียบเทียบก่อน/หลังคงเดิม


## 7 ตุลาคม 2569 ปุ่มจัดข้อมูลค่าใช้จ่ายพร้อมสถานะ

- เปลี่ยนคำเป็นจัดข้อมูลค่าใช้จ่าย/กรอกและตรวจข้อมูล พร้อมไอคอนเอกสารและป้ายสถานะแยกบิลกับสลิป สีเทา/เหลือง/ฟ้าในแถบกระชับ
- ใช้batchcacheเดิม อัปเดตหลังบันทึกทันที ไม่เรียกAPIแยกรูป ไม่เอาสถานะของบิลไปแทนสลิป ไม่แสดงตรวจแล้วตอนโหลดผิดพลาด
- Fullcheck/build/smokeผ่านSSD run2026-10-07T10-24-59-070Z-2b8a65c0; ลองกดสมมติจริงทั้งยังไม่กรอก/ร่าง/ตรวจแล้วและสลิปไม่ถูกเปลี่ยนตามบิล
- หลักฐาน/design `/Volumes/SSD Files/SOLAO/line-bill-capture/releases/expense-entry-status-20261007/`; เตรียมปล่อยต่อในงานProductionที่อนุมัติแล้ว

- Production SUCCESS `18d2a64d-4e0a-4b0a-814f-cdf0fb7dcb2c` source550ba27; health/runtimehashes/Mobilebytesผ่าน ลองปุ่มและสถานะบนหน้าProductionจริง โดยไม่บันทึกข้อมูล ตารางเปรียบเทียบก่อน/หลังคงเดิม รายงานSSD releases/expense-entry-status-20261007/release-report.md


## 7 ตุลาคม 2569 ตรวจข้อมูลค่าใช้จ่ายคู่บิลและสลิปครั้งเดียว

- คู่1บิล+1สลิปใช้ฟอร์มข้อมูลชุดเดียว เปิดหลักฐานทั้งสองใบ กรอก/ตรวจครั้งเดียวและแสดงสถานะเดียว ไม่ต้องกรอกสลิปซ้ำ
- ผูกการตรวจกับคู่และฉบับของสมาชิกจริง กันเปลี่ยนคู่/มีคนแก้พร้อมกัน/รอบปิด; ไม่สร้างexpenseซ้ำหรือยืนยันจับคู่ให้อัตโนมัติ คงยอดและประวัติข้อมูลสลิปเดิม พร้อมเปิดเทียบข้อมูลเก่า
- คู่ที่เคยตรวจเฉพาะบิลต้องตรวจร่วมกันครั้งแรก ไม่รับรองสลิปเพิ่มเอง; readinessใช้ข้อมูลร่วมหลังตรวจจริง
- Node24fullcheck/build/smokeผ่าน run2026-10-07T10-50-09-234Z-8bc3b89f; HTTP14groups/UIpayload/closedguardsและจริงบนสำเนาสัปดาห์54คู่ผ่าน run2026-10-07T10-53-42-667Z-60f2a7e6 ไม่มีแก้Productionจากการทดลอง
- เตรียมปล่อยต่อในงานProductionที่อนุมัติแล้ว รายงาน `/Volumes/SSD Files/SOLAO/line-bill-capture/releases/expense-pair-review-20261007/release-report.md`; ชุดหลายบิล/สลิปยังคงflowเดิมนอกขอบเขตคู่นี้

- ตรวจรายงานสรุปเพิ่ม: แยกลำดับสถานะคิวคู่จากคอลัมน์สถิติเอกสารเดิม เพื่อคงหัวตารางและจำนวนคอลัมน์ตรงAPI

- ปล่อยชุดสุดท้าย Production SUCCESS `28915f2d-5323-4b5b-8f4d-c9df2a3ee1e0` source4ffbd17; check/build/smokeสุดท้ายrun2026-10-07T10-57-17-580Z-df7efb9fผ่าน ตรวจruntimehash/health/auth/APIและฟอร์มรวมจริง#2382ผ่าน ไม่มีบันทึกค่าใช้จ่ายProductionจากการตรวจนี้ Profile5/revision5และตารางการเงิน/คู่คงเดิม; captureใหม่ระหว่างงาน/การประมวลผลสดแยกรายงาน ไม่อ้างฐานทั้งหมดนิ่ง
## 2026-10-08 — Local: ฟอร์มตรวจค่าใช้จ่ายอ่านตามลำดับงาน

- เรียงรายการ/ลักษณะ/หมวดไว้ด้วยกัน ตามด้วยสาขา/เดือน และร้าน/ผู้รับเงินจริง ลดข้อความซ้ำและกล่องคำแนะนำ; คำแนะนำว่างเห็นค่า+ปุ่มใช้+ที่มาในแถวเดียว ค่าที่กรอกแล้วเก็บข้อเสนออื่นแบบย่อ เหตุผลและหลักฐานยังเปิดดูได้
- บันทึกการตรวจเป็น disclosure ไม่บังคับ ปุ่มบันทึกคงที่; ตาราง OCR ยังคงอยู่ท้ายฟอร์ม ไม่มี auto-adopt/auto-save หรือเปลี่ยน backend/ยอด/คู่/รอบปิด
- แนวทางและข้อจำกัดอยู่ PROJECT_DESIGN.md (tasteful-ui production implementation; รักษาสไตล์เดิม ใช้เส้นแบ่งและ progressive disclosure จาก Notion อย่างจำกัด)
- Native browser #3970/#4000 ผ่านการใช้ข้อเสนอ/เปิดเหตุผล/เลือกซื้อ/เปลี่ยนโอนภายใน/ร่างคงอยู่/เปิดหมายเหตุจำเป็น/ช่องบันทึกไม่บังคับ; 1440x900 และ1280x720 ไม่ล้นแนวนอน ปุ่มบันทึกเห็นตลอด OCR เป็นส่วนสุดท้ายในฟอร์ม ไม่มีการกดบันทึกข้อมูล
- Existing invoice/profile/assist UI tests + syntax ผ่านบน SSD runs/2026-10-08T05-21-06-971Z-1515568c; preview/screenshot SSD runs/2026-10-08T05-18-26-205Z-2aff68ff/reports/expense-ui-desktop.png. Mobile redesign/full build ไม่อยู่ใน UI-only scope นี้ ไม่ deploy Production
- Shared files ที่แตะ: public/expense-profile.js และ public/expense-profile.css; ต้องรวมตามลำดับหลัง f41695d เพื่อรักษา product table/default month ของงานก่อน


## 9 ต.ค. 2569 — กรอกข้อมูลค่าใช้จ่ายได้หลังปิดรอบ (Local ผ่าน focused regression)

- ตามคำสั่งผู้ใช้ ให้กรอก/บันทึกร่าง/ตรวจข้อมูลค่าใช้จ่ายได้แม้รอบบิลหรือสลิปปิดแล้ว โดยรอบยังปิดเหมือนเดิม
- แยกข้อจำกัดปิดรอบออกเฉพาะ expense profile และแก้ข้อความข้อเสนอที่ทำให้เข้าใจว่ากรอกครบทั้งที่ช่องว่าง
- คงประวัติ immutable revision, decision audit และเงื่อนไข stale revision/pair/invoice; ไม่เปลี่ยนยอด จับคู่ เงินสด หรือการอนุมัติจ่าย
- Focused SSD Node24 tests7ชุดผ่าน รวมHTTP14กลุ่ม, closed own/partner/aggregate draft+reviewed, audit/history, stale revision/pair/invoice และ assist; รอบ/ยอด/จับคู่/เงินสดคงเดิม. หลักฐาน runs/2026-10-09T09-38-01-017Z-0baba325 และ pair rerun09-38-19-293Z-7e31c6f6. Fullcheck/browser/Production release จะบันทึกต่อหลังตรวจ


### Production — กรอกค่าใช้จ่ายได้หลังปิดรอบ (9 ต.ค. 2569)

- Deployment `abb4d198-0107-4b9a-97e5-fc59ea3e0d81` SUCCESS; runtime commit `bba3c4a` รวม feature `d405b9a` และแก้ fixtureHTTP ให้รอ concurrent decision audit ด้วย busy_timeout5s (ไม่แก้ Production DB configuration)
- Full SSD Node24 check/build/smoke ผ่าน run2026-10-09T09-41-44-382Z-370635fe รวมHTTP14กลุ่มและMobile25tests. ชุดปล่อย153source filesตรงGit/141runtime+testsตรงsnapshot และเก็บMobilecompiled8ไฟล์เดิม
- เบราว์เซอร์ Localรอบปิด: ใช้ข้อเสนอ/กรอกเองไม่autosave; draft+reviewed save/reloadผ่าน; items/matches/cash/closings/learning/transfer requests7ตารางคงเดิม. หลักฐาน run09-37-17-777Z-7cdb0476/reports/expense-closed-browser-result.json. ข้อจำกัดfixture: SVG OCR fallback และClassic entryบางviewportถูกtoolbarบัง จึงใช้nativeDesk menu
- Production health+HTTP43static hashesผ่าน; บิล2335/สลิป2345 edit_lock:null, revision0/history0และfieldsคงเดิม, รอบ1ก.ย.ยังclosed. อ่าน days/items/matches ขอบเขตเดิมก่อน/หลังค่าhashตรง. ฟอร์มจริงของคู่นี้เปิดจากnativeDeskและช่อง/ปุ่มบันทึกใช้งานได้ ไม่มีข้อความปิดรอบล็อกฟอร์ม
- ไม่มีการบันทึกค่าใช้จ่ายหรือเปิดรอบแทนผู้ใช้บนProduction; ไม่มีschema/backfill/newAPI/payment approval
- หลักฐานทั้งหมด: `/Volumes/SSD Files/SOLAO/line-bill-capture/releases/expense-always-editable-20261009/` รวมmanifest, runtimebefore/after, deploy/status, browser report/screens และrelease-report.md


## 9 ต.ค. 2569 — แก้อนิเมชั่นแถบเลือกรายการล่าง (Local ผ่าน)

- ตรวจอ่านProductionพบกดเลือกOther2313/2317และdone: lensถูกสร้างใหม่ซ้ำ2ครั้ง/คลิก, กดเร็ว3ครั้งเกิด7ตัว; เด้งเลยเป้าหมายราว131pxและยืดจาก96เป็น120px. แผงปุ่มด้านบนเด้งจากspring/replay; rootและscrollLeft0ในviewport1440
- รักษาปุ่ม/ไฮไลท์เดิมเมื่อคิวไม่เปลี่ยน, เปลี่ยนselection/aria-current, เลื่อนเฉพาะปุ่มที่พ้นจอ; เปลี่ยนไฮไลท์เป็นease-out160ms ไม่ยืด/เด้งและแผงเนื้อหาfade140msเฉพาะเปลี่ยนรายการ
- คงhandlerเดิมของทุกปุ่ม ไม่มีการเปลี่ยนข้อมูลหรือfinancial flow. หลักฐานอาการเดิมบนSSD reports/desk-queue-motion-20261009. FinalFullcheck/build/smokeผ่านrun2026-10-09T10-07-55-546Z-009fb878. Localoverflow36records/34tilesในrun10-02-01-827Z-ee6707dd: native/rapidclick+async refresh nodesคงเดิม, width96/noovershoot, manualscrollคงอยู่, keyboardnearest revealผ่าน; ไม่มีคำขอเขียน/runtimeerror


### Production — แถบล่างนิ่งและเลือกคิวได้ต่อเนื่อง (9 ต.ค. 2569)

- Deployment `610c47f9-801c-421a-9eb0-ac382df2e67d` SUCCESS; runtime `694dff656b8b4ac561b256fbdd222618b776605a`; แก้เฉพาะdesk-view.js/cssกับเอกสาร Backendทุกไฟล์ byteเดิม, Mobilecompiled8ไฟล์เดิม
- FinalFullcheck/build/smokeผ่าน SSD run2026-10-09T10-07-55-546Z-009fb878; ชุดปล่อย153sourceตรงGit/141runtime+testsตรงsnapshot. Localoverflow36records/34tiles: nativeclick+rapid, asyncrefresh, manualscroll, nearestrevealและArrow/Enterผ่าน ไม่มีคำขอเขียน. หลักฐานrun10-02-01-827Z-ee6707dd/reports
- Productionวัน/กลุ่มเดียวกับภาพผู้ใช้: Other2313/2317และdone5000,4trajectory800ms ปุ่ม11ตัวและlensตัวเดิมทุกframe, width96 ไม่ยืด/เด้งเลยtarget, dockY717คงที่/ไม่มีdocscaleหรือblur/rootscroll, keyboardfocus/Enterถูกต้อง. writes=[]/JSerrors=[]; authdotเท่านั้นก่อนreadonlyguard
- Health200+HTTP43public/Mobilehashesตรงrelease; bounded day/items/matcheshashและค่าใช้จ่าย/รอบที่อ่านก่อนหลังคงเดิม ไม่มีการเขียนข้อมูลบนProductionในการตรวจ
- รูป3322/image404มีอยู่ก่อนงานนี้ ยังไม่แก้ในงานanimation; Localviewportsetupใช้native scrollByสำหรับกรณีmanualscrollเพราะhorizontalscrollwheelไม่เปลี่ยนoffsetในharness
- หลักฐาน: `/Volumes/SSD Files/SOLAO/line-bill-capture/releases/desk-queue-motion-20261009/` source/testmanifest, runtimebefore/after, deploy/status, production-queue-browser-results.json, production-queue-retest-report.md, queue-final-production-passed.png และtrace
