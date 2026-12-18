# ประวัติ Business MCP Gateway

## 18 ธันวาคม 2026 — ภาพรวมอ่านเฉพาะยอดขายรวม (ปล่อยแล้ว)

- เจ้าของสั่ง "ร่างการแก้ข้อ 1" หลังวัดความเร็ว: `business_get_overview` ใช้เวลา 4.2–4.8 วินาที (log http ของ Railway) เพราะดึงรายงานยอดขายเต็มของ KK และ SK พร้อมกัน (สาขาละราว 110 KB, 12 คำสั่ง ClickHouse) แต่ใช้แค่จำนวนบิล ยอดขาย และจำนวนเมนู
- แก้: ภาพรวมเรียก `readMarketSummary` ที่ขอ `GET /api/public/reports/sales?view=summary` (คำสั่ง summary เดียว) ส่วน `business_read_sales` ยังอ่านรายงานเต็มเหมือนเดิม ตรวจสาขาและช่วงวันที่ที่ต้นทางตอบกลับ ค่า null ยังเป็น null ถ้า Market Order ยังเป็นรุ่นเก่าที่ไม่รู้จัก `view` จะได้รายงานเต็มและยังใช้ยอดรวมได้ (ช้าเท่าเดิม ไม่พัง)
- อ่าน Cash Flow หนึ่งครั้งไปพร้อมกับแหล่งอื่นแทนการรอให้เสร็จก่อน ยังอ่าน DOT ครั้งเดียวต่อภาพรวมตามกติกา
- ต้องปล่อยคู่กับ branch `market/sales-summary-view-20261218` ของ market-order-app จึงจะเร็วขึ้น
- เทสต์ในเครื่อง Cloud (ไม่ได้ `npm ci`): เทสต์ใหม่ `test/overview-summary.test.mjs` 4 ข้อผ่าน รวมไฟล์ที่ไม่ต้องใช้ SDK 28/28 ผ่าน ไฟล์ที่ import `@modelcontextprotocol/server` ล้มเท่าฐานเดิม 8 ข้อเพราะไม่มี node_modules ต้องรันชุดเต็มบนสำเนาทดสอบก่อนปล่อย
- 18 ธ.ค. หลังเจ้าของสั่ง "ลงแพ็กเกจและรันเทสต์": clone สะอาดของ commit ca090dd ในโฟลเดอร์ชั่วคราวบน Cloud, `npm ci --ignore-scripts` แล้ว `npm test` ผ่าน 52/52 (ฐาน 48 + ใหม่ 4)
- ปล่อย Production 18 ธ.ค. 21:27 น. (เวลาไทย) หลังเจ้าของสั่ง "ปล่อย" และ "ผูก GitHub ตรงนี้ให้หน่อย": ปล่อยจาก Cloud ไม่มี `railway up` จึงผูก service กับ repo แบบล็อก commit `c23c0d8616dd1bc5dd3c18ddda4cbcb21258045b` (push branch ไม่ deploy) deployment `02c132d6-eb39-45eb-afc0-b28479db1b64` SUCCESS ผ่าน healthcheck ก่อนหน้าคือ `59149a08-0b6e-43ce-8b53-f2ac3cd13182` บน `business/production-base` ff29cea
- ไม่พบบรรทัด `business_mcp_runtime_manifest` ใน log ของ deployment นี้ (deployment 03:59Z ก็ไม่มี) จึงตรวจ hash ไม่ได้ ใช้ commit hash ที่ Railway บันทึกจากการ build ผ่าน GitHub แทน
- patch เก่า `030a6027-1e77-46c1-b272-393faacc0b86` ยัง STAGED ครบ 12 รายการ ไม่ได้ commit (ตอนนี้ diff source ของ business-mcp แสดงจาก c23c0d8 ไปเป็น dd5c6a0)
- วัดจริงจาก log http ของ Railway (POST ของ Claude): ก่อนปล่อย market 4.35 วินาที หลังปล่อยคู่ 1.45–2.05 วินาที (2.8 วินาทีเมื่อเรียกสองครั้งพร้อมกัน) คำตอบยอดขายจาก market ลดจาก 58–139 KB เหลือราว 200 ไบต์ ยอด 17 ธ.ค. ตรงกับก่อนปล่อย ไม่มี error/warn ใน log ตอนนี้คำสั่ง summary ของ ClickHouse ราว 1.4 วินาทีเป็นส่วนที่ช้าที่สุด
- ค้าง: เจ้าของต้องถอดการผูก GitHub ของ service ใน Railway ก่อนปล่อยด้วย `railway up` ครั้งถัดไป (ระหว่างที่ผูก การแก้ตัวแปรจะ build commit ที่ล็อกไว้)
- เลื่อน `business/production-base` จาก ff29cea มาที่ commit บันทึกนี้ ซึ่ง source runtime เท่ากับ c23c0d8

## 18 ธันวาคม 2026 — แก้ขั้นส่งผลกลับ Gemini (ยังไม่ปล่อย)

- เจ้าของสั่ง "หาสาเหตุและแก้" หลังเชื่อม Gemini ไม่สำเร็จ branch `business/gemini-callback-20261218` ต่อจาก `business/production-base` 22035ee (= Production deployment `5bf3bfcc-f451-4a05-bb0e-5f7a5d0ef978` ซึ่งเป็น redeploy ของ `ad7f3491` เพื่อใช้รหัสผ่านเจ้าของใหม่)
- อาการ: กดอนุญาตแล้ว Gateway ตอบ 302 ไป callback ของ Google ถูกต้อง (log 302 สองครั้ง) แต่ Gemini ไม่เคยเรียก `/oauth/token` Chrome ของเจ้าของแจ้ง "Sending form data to .../oauth/authorize violates ... form-action" เพราะ Chrome ใช้ form-action ตรวจทั้งสาย redirect และ callback ของ Google redirect ต่อไปโดเมน Google อื่นที่ไม่อยู่ในรายการ
- แก้: หน้า consent ของ Gemini ใช้ `form-action 'self'` อย่างเดียว เมื่อรหัสผ่านถูกต้องตอบ 200 หน้า HTML (meta refresh + ลิงก์, `Referrer-Policy: no-referrer`, CSP `default-src 'none'; form-action 'none'`) ส่ง code/state/iss กลับ callback แทน 302 ส่วน ChatGPT/Claude/OpenBot ยัง 302 เหมือนเดิม
- `/oauth/register` ที่ปฏิเสธจะ log `oauth_registration_rejected` พร้อมเหตุผล (`redirect_uri_count`, `redirect_uri_not_allowed`, `auth_method`, `grant_types`, `body_not_object`) จำนวนและ host ของ redirect, auth method, grant types ไม่ log path ของ callback/body/ความลับ เพื่อหาว่าทำไม DCR ของ Gemini ได้ 400 (ทดสอบยิงเองด้วย callback เดียวกันได้ 201) ระหว่างนี้ใช้ client_id แบบ public ที่ลงทะเบียนเองใส่ในช่องรหัสไคลเอ็นต์ OAuth ของ Gemini
- `createOAuth`/`createHttpServer` รับ `options` สำหรับเทสต์เท่านั้น (`geminiCallbackSha256`) Production ไม่ส่งค่านี้ pin เดิมไม่เปลี่ยน
- รหัสผ่านเจ้าของ: รหัสเดิมหาไม่เจอ เจ้าของสั่งตั้งใหม่ 18 ธ.ค. เก็บใน Keychain iMac `SOLAO Business MCP owner password` ตั้ง `BUSINESS_OAUTH_PASSWORD_SHA256` (`--skip-deploys`) แล้ว redeploy โค้ดเดิมขณะถือกุญแจ market-order-system ทั้ง 7 ชื่อ ตรวจ health/metadata/401 และ Claude connector อ่านได้ แล้วคืนกุญแจ
- เทสต์: สำเนาแยกในเครื่องจาก ce7db3b `npm ci` ผ่าน `npm test` 48/48 ผ่าน (เทสต์ใหม่ 4 ข้อใน `test/gemini-oauth.test.mjs`: flow ครบถึง token+tools/list, รหัสผิดได้ 401, pin ตรงตัวเท่านั้น, log ไม่มี path) รอบแรก f493a80 ได้ 47/48 เพราะเทสต์ log อ่านคำเตือนที่ไม่ใช่ JSON ของ SDK แก้เฉพาะเทสต์ ทดลองในเบราว์เซอร์ Chromium ด้วยโค้ดจริง: callback ทดสอบที่ redirect ต่ออีก origin ไปถึงปลายทางได้ หลักฐาน `/Volumes/ข้อมูล/ทดสอบระบบ/business-mcp/ce7db3b/logs/` (`test.log`, `browser-hop.log`) และ `f493a80/logs/`
- สถานะ: ยังไม่ deploy รอเจ้าของอนุมัติ หลังปล่อยต้องตรวจ runtime manifest, ให้เจ้าของเชื่อม Gemini จริงและเห็น `POST /oauth/token` 200

## 17 ธันวาคม 2026 — เตรียมเชื่อม Gemini แบบอ่านอย่างเดียว

- Production ตอบ HTTP 400 ที่ OAuth Dynamic Client Registration สำหรับ Gemini เพราะ callback ของตัวเชื่อมต่ออยู่นอกรายการที่ Gateway อนุญาต
- เพิ่มการเทียบ SHA-256 กับ callback เดียวจากหน้าตั้งค่า Gemini ของเจ้าของ หน้าอนุญาตระบุ Gemini และใช้รหัสผ่านเจ้าของ, PKCE S256 และสิทธิ์ `business.read`
- สถานะ Local รอเจ้าของอนุมัติ callback และการปล่อย Production หลังปล่อยต้องยืนยันการเชื่อมจริงจาก Gemini

## 14 ธันวาคม 2026 — เงินขาด/เกินรายวันจากเงินเข้าจริงเทียบ POS และแก้หน้าเอกสารซ้ำ

- เจ้าของสั่ง "แก้โค้ด และเงินขาดเกินต้องยึดจากเงินเข้าจริงเทียบ pos" หลัง Claude บนมือถืออ่านเงินขาดเกิน พ.ย. ได้แค่ 3 วัน branch `business/cash-variance-20261214` ต่อจาก `business/production-base` 69b6cff (= Production deployment `0876aafd-e29f-4fd6-9b08-590241bc7c41` ตรวจ runtime manifest 15/15 ไฟล์ตรง 14 ธ.ค.)
- สาเหตุ: (1) หน้าประวัติของ Cash Flow ส่งเฉพาะวันที่ถามกับวันที่ผลต่างเกิน 100 บาท วันปกติไม่มา (2) Cash Flow ใส่ใบส่งเงินของวันที่ถามไว้หน้าแรกและส่งซ้ำในหน้าประวัติที่มี id นั้น Gateway จึงหยุดด้วย `Duplicate receipt across pages`
- เพิ่ม `business_read_cash_variance` (read-only, 18 tools): สูงสุด 31 วัน ทุกสาขาที่มีสิทธิ์ในครั้งเดียว อ่าน Cash Flow วันละครั้งเรียงทีละวัน (ต้นทางรับทีละคำขอ 60 ครั้ง/นาที) ลองซ้ำเมื่อเจอ 429 สูตร = (เงินเข้าธนาคาร + ค่าธรรมเนียม + เงินสดที่ตรวจนับรวมเงินทอน + จ่ายหน้าร้านตามที่บันทึก + ปรับยอด + misc + ปรับหลังปิด) - (POS + เงินทอนเช้า + มัดจำรับ - มัดจำใช้) เหมือน `actual_reconciled_variance` ต่างแค่ช่องทางไม่มีรายการนับ 0 วันที่ยังขาดหลักฐานเงินเข้าเป็น null พร้อม `pending_channels` ไม่รวมในยอดยืนยัน `cashier_variance` เป็นแค่ค่าอ้างอิง
- `business_read_receipts` ข้ามแถวซ้ำของวันที่ถาม แถวซ้ำแบบอื่นยัง error คำอธิบายเครื่องมือบอกว่า cashier_variance ไม่ใช่เงินเข้าจริง
- เทสต์: clean clone ของ ebe5a9b บนไดรฟ์ข้อมูล `/Volumes/ข้อมูล/ทดสอบระบบ/business-mcp/ebe5a9b/` `npm ci` ผ่าน `npm test` 44/44 ผ่าน (`logs/test.log`) รวมเทสต์ใหม่ 11 ข้อ (สูตร, ตรงกับสูตร Cash Flow, null ไม่เป็น 0, ค่าธรรมเนียมไม่รู้ไม่เดา, อ่านทีละวัน+429, สิทธิ์สาขา/วันที่, หน้าซ้ำ) สำเนาตรง commit (ต่างแค่ `.env.example` ที่ไม่ได้คัดลอก)
- อ่านข้อมูลจริงแบบอ่านอย่างเดียวด้วยโค้ดในสำเนา (env ของ service ผ่าน `railway run` ไม่แก้ Railway): พ.ย. 2026 อ่านครบ 30/30 วันทั้ง KK/SK ใน 10 วินาที คำตอบ 32 KB KK ยืนยันด้วยเงินเข้า 19 วัน สุทธิเกิน 82.50 (เกิน 100: 12 พ.ย. +174.90, 18 พ.ย. -103.30) รอหลักฐาน 11 วัน (เงินสดยังไม่ตรวจใน Cash Flow วันที่ 15 และ 20–30 พ.ย., Grab 30 พ.ย. ยังไม่เข้า) SK ยืนยัน 1 วัน รอ 29 วัน (เงินสดยังไม่ตรวจ) (`logs/live-read-nov-kk-sk.log`) วันที่ยืนยันแล้วเงินเข้าตรงกับยอดที่แคชเชียร์เขียนทุกวัน

## 12 พฤศจิกายน 2026 — Local candidate เชื่อม Claude เป็น custom connector

- ผู้ใช้สั่ง "แก้ให้ต่อ Claude ได้" เพื่อใช้ Gateway เป็นแกนผู้ช่วยแบบ Jarvis; branch `business/claude-connector-20261112` จาก `business/integration-20261009-sales-items` d0bcb2dc (source = Production `4ed496dd`; runtime manifest ของ deployment `2b401288-e248-4c67-8c57-ab3f836e8247` ตรง commit 15/15 ไฟล์ ตรวจ 12 พ.ย.)
- OAuth รับ callback ตรงตัวของ Claude hosted apps `https://claude.ai/api/mcp/auth_callback` และ `https://claude.com/api/mcp/auth_callback`; CSP form-action เพิ่มสองค่านี้; หน้าอนุญาตแสดงชื่อแอปและ hostname ปลายทาง (ChatGPT/Claude) ตามข้อกำหนด MCP ไม่เปลี่ยนรหัสผ่านเจ้าของ signing key token อายุ หรือ policy สาขา
- Claude ต้องให้ URL ที่กรอกเท่ากับ `resource` ของ metadata จึงเปิด `POST /` เป็น MCP เดียวกับ `/mcp`; authorize/token รับ resource publicUrl, `/` ท้าย, `/mcp` หรือไม่ส่ง และ scope ไม่ส่งได้ (ค่าเดียวคือ business.read) แต่ยังปฏิเสธ resource อื่น scope ที่ไม่มี business.read redirect ไม่ตรง และ PKCE ที่ไม่ใช่ S256; GET/DELETE บน MCP path ตอบ 405 `Allow: POST` แทน 404
- เส้นทาง ChatGPT เดิม (URL `/mcp`, challenge, metadata, token format) ไม่เปลี่ยน เทสต์ ChatGPT เดิมผ่านโดยไม่แก้; เทสต์ใหม่ 4 ชุดครอบคลุม DCR allowlist/lookalike, flow ของ Claude ครบ discovery→PKCE→token→MCP ทั้ง `/` และ `/mcp`→refresh และการปฏิเสธ; SSD 31/31 ผ่าน
- สถานะ Local เท่านั้น: ยังไม่ deploy ไม่ได้เชื่อม Claude จริง ต้องขออนุมัติผู้ใช้ก่อนปล่อย หลังปล่อยตรวจ runtime hash, DCR/authorize ของ Claude บน Production และให้เจ้าของกรอกรหัสผ่านเองในหน้าอนุญาต

## 9 ตุลาคม 2026 — Production 17 tools พร้อมอ่านสินค้า/เมนูรายตัว

- ผู้ใช้อนุมัติ “อัปได้เลยครับ”; ปล่อยจาก branch รวม `business/integration-20261009-sales-items` source commit `4ed496dd4129308366ab82a67531fff96485e2f5` ด้วย official Railway CLI 5.63.4 พร้อม message/short commit; deployment `d40cc782-70f4-4e9f-92a3-6c44a3c06931` SUCCESS
- Hash runtime code/package ทั้ง 15 ไฟล์ตรง commit จาก startup manifest ใน deployment logs; push job/integration และเลื่อน/push `business/production-base` ไป source ที่ปล่อยแล้ว ไม่ deploy จาก SSD simulation copy
- ตรวจ Production MCP initialize/tools/list (17 read-only) ทั้ง protocol เดิมและ modern envelope, health, OAuth discovery และการปฏิเสธไม่มี bearer ผ่าน; อ่านสดครบ 4 แหล่งทั้ง KK/SK โดย Cash Flow PARTIAL เพราะยังมีหน้าเพิ่มเติม
- เครื่องมือสินค้าใหม่ค้นชื่อ/อ่านรหัสตรงได้จริงทั้งสองสาขา จำนวน/ยอดตรงกับรายงาน ClickHouse ของสินค้าอันดับ 21 นอก top 20 เดิม แบ่งหน้าไม่ซ้ำ missing คง null/PARTIAL ปฏิเสธสาขา/ช่วงวันที่นอกสิทธิ์ ไม่มีการเขียนข้อมูลธุรกิจหรือแก้ source services
- รีเฟรชเครื่องมือใน ChatGPT บัญชี SOLAO Business MCP ของ SURACHART (Primary) เดิมแล้ว หน้าแอปแสดง Read17 และ `business_search_sales_items`/`business_read_sales_item` ไม่เปลี่ยน OAuth/permission; ไม่ได้ทดสอบบนโทรศัพท์ผู้ใช้โดยตรง
- งาน Railway POS staged เดิม patch `030a6027-1e77-46c1-b272-393faacc0b86` จำนวน 11 รายการยัง STAGED, updatedAt/hash ตรงก่อนปล่อยทุกประการ; live source/env/config hash คงเดิม ไม่ accept_deploy/ลบ/รวมงานค้าง ไม่เพิ่ม service/volume/replica/credentials
- หลักฐาน `/Volumes/SSD Files/SOLAO/market-order-system/reports/business-mcp-sales-items-production-20261009.md`; runtime `business-mcp-sales-items-runtime-production-20261009.json`; live `business-mcp-sales-items-production-live-20261009.json`; staged `business-mcp-sales-items-after-upload-20261009.json`; ChatGPT `business-mcp-chatgpt-17-tools-20261009.jpg`/`.txt` ใน reports เดียวกัน; local tests 27/27 แยกจาก live evidence
- ข้อจำกัดคงอยู่: AS_REPORTED/unknown freshness/ต้นทางอาจนับซ้ำ; รายตัวเป็นยอดรวมขายตามช่วง ไม่ใช่ stock/cost/profit/unit price/item bill count; source cap 1000 ต่อคำค้น คำค้น quote/backslash ต้องใช้คำบางส่วนหรือ barcode; งาน POS direct/metadata เดิมยังไม่ปล่อย

## 9 ตุลาคม 2026 — Local candidate ค้นสินค้าและอ่านยอดขายรายรหัส

- เพิ่ม `business_search_sales_items` / `business_read_sales_item` จาก API รายงาน Market Order/ClickHouse เดิม อ่านชื่อ/รหัส/กลุ่ม จำนวนและยอดขายรายสินค้าภายในสาขา/วันที่ที่อนุญาต เครื่องมือรวม candidate 17 ตัว ไม่มี SQL อิสระหรือการเขียนข้อมูลธุรกิจ
- ไม่จำกัดเฉพาะ top 20 เดิม; คำค้นต้นทาง cap 1000, Gateway หน้า 25/สูงสุด 100 พร้อม cursor ผูกสิทธิ์/query/snapshot ปฏิเสธรหัสซ้ำ ผลขัดแย้ง และคำค้น SQL escape ที่ต้นทางยังไม่ได้ parameterize รหัสใกล้เคียงไม่รวมยอด; missing/unknown คง null/PARTIAL
- แยกยอดสินค้าออกจาก summary/daily/hourly/ช่วงเปรียบเทียบของทั้งสาขา ใช้ AS_REPORTED/SALE_DATE/freshness null ไม่อ้างสต็อก ต้นทุน กำไร หน่วย จำนวนบิล หรือราคาต่อหน่วย
- ทดสอบบน SSD 27/27 ผ่าน รวม regressions เดิมและ startup manifest/hash/health/auth; authenticated local MCP HTTP อ่าน Production source จริงของ KK/SK วันที่ 8 ตุลาคม เลือกสินค้าอันดับ 21 อ่านจำนวน/ยอดตรงต้นทาง ค้นชื่อ แบ่งหน้า และปฏิเสธนอกสิทธิ์ผ่านทั้งสองสาขา แยกจาก mock tests และ Production deploy
- `npm start`/Docker ใช้ `scripts/start-http.mjs` เพิ่ม log SHA-256 เฉพาะ code/package ที่ runtime สำหรับ release provenance เมื่อ SSH ไม่มี key ไม่มี env/credential/ธุรกิจใน manifest แก้เอกสาร HR token ให้ตรงเหตุผลลาที่อนุมัติและปล่อยไปแล้ว ไม่เปลี่ยน HR policy
- สถานะ Local เท่านั้น branch `codex/business-sales-items-20261009` จาก `business/production-base` cec755f พร้อม postrelease docs cherry-pick d8a03e5; Production ยัง deployment `c40afa36-1888-4902-bbf4-aa15048fb427` / 15 tools ไม่ deploy/push/เลื่อน base
- หลักฐาน `/Volumes/SSD Files/SOLAO/market-order-system/reports/business-mcp-sales-items-local-20261009.md`; live `/Volumes/SSD Files/SOLAO/market-order-system/reports/business-mcp-sales-items-live-2026-10-09T07-10-40-913Z.json`; tests `/Volumes/SSD Files/SOLAO/market-order-system/runs/2026-10-09T07-09-08-153Z-c1018862/reports/command.log`
- งานค้าง: ขออนุมัติ release Gateway เท่านั้นและตรวจวิธีคงงาน Railway staged patch 030a6027 จำนวน 11 รายการจาก `business/pos-readonly-20261008`/dd5c6a0 ที่ยังไม่รวม ห้ามเผลอ accept_deploy งานอื่น; หลังปล่อยตรวจ runtime/hash/live 4 sources+items/scope/ChatGPT แล้ว push/เลื่อน production-base ตามกติกา

## 8 ตุลาคม 2026 — Production 15 tools พร้อมเหตุผลการลาและ ChatGPT

- Gateway deployment `c40afa36-1888-4902-bbf4-aa15048fb427` SUCCESS; source `cec755f9a8ee93f0844a6c8f0f2c9deda487c0fe` commit ก่อน upload พร้อม message; runtime src/scripts/package 12 ไฟล์ hash ตรง source ทั้งหมด และ health ผ่าน
- HRMS backend deployment `72524eef-2c39-40db-ba31-64184dc4fb54` source snapshot `6151121`; อ่านสดครบทั้ง 5 sections และทุกหน้าของ KK/SK รวมเหตุผลลา ผ่าน authenticated Gateway HTTP พร้อม scope denial/cross-branch filtering; ทุก tool มี readOnlyHint ไม่มีเขียนข้อมูลธุรกิจ
- `npm run verify:live` บน runtime ผ่าน: connected_all_sources=true ครบ 4 ระบบ × 2 สาขา; Cash Flow PARTIAL เพราะยังมีหน้าเพิ่มเติม ไม่ใช่ขาดการเชื่อมต่อ กะบาง employee-days เป็น null/PARTIAL เพราะยังไม่ตั้งค่า
- รีเฟรช SOLAO Business MCP ในบัญชี ChatGPT เดิมแล้ว เห็น Read15 และเครื่องมือ HR ใหม่ทั้ง 5 โดยคง OAuth เดิม; หลักฐาน `/Volumes/SSD Files/SOLAO/market-order-system/reports/business-mcp-chatgpt-15-tools-20261008.png`
- Gateway tests 17/17 บน SSD ผ่าน; ไม่สร้าง service/DB/volume เพิ่ม ยังคง 1 replica/memory 0.5 GB อ่านเมื่อเรียกตามคำถาม
- หลักฐานและขอบเขต `/Volumes/SSD Files/SOLAO/hrms/reports/mcp-operations-production-20261008.md`; live HTTP `/Volumes/SSD Files/SOLAO/hrms/reports/mcp-operations-production-http-20261008.json`; runtime `/Volumes/SSD Files/SOLAO/market-order-system/reports/business-mcp-runtime-production-20261008.json`
- รายละเอียดชื่อ/เหตุผลลาเปิดตามอนุมัติเฉพาะ KK/SK ช่วง 2026–2027; เงินเดือน บัญชี ข้อมูลติดต่อ เอกสารแนบลา และหมายเหตุ attendance อิสระปิด ไม่สรุปความผิด/ขาดงานจากข้อมูลไม่ครบ; ข้อจำกัดต้นทาง Market/CF/LINE คงเดิม

## 8 ตุลาคม 2026 — ขยายการอ่านข้อมูลพนักงานตามอนุมัติ

- เพิ่มเครื่องมือปฏิบัติงาน 5 ชุด รายชื่อ/ID/สังกัด ใบลา เวลาเข้าออกและสาย กะ/วันหยุด และองค์ประกอบสิทธิ์ลารายปี ผ่าน `read_workforce_operations` ต้นทาง มีการตรวจสาขา วัน employee ID และ field projection ซ้ำ
- เปิดได้ด้วย `allow_hr_operations:true` เท่านั้น แยกจาก legacy employee allowlist ไม่มีข้อมูลเงินเดือน บัญชี โทรศัพท์/อีเมล เหตุผล/เอกสารลา หรือหมายเหตุอิสระ ไม่มีเครื่องมือเขียนหรือ SQL อิสระ
- การแบ่งหน้าตรวจ duplicate/conflict และผูก cursor กับสิทธิ์/filters; `null` ไม่แปลงเป็นศูนย์ ตารางกะขาดคืน PARTIAL; ยังไม่ยืนยันขาดงานจาก scan ที่ขาด
- สถานะ **Local candidate เท่านั้น** branch `codex/business-hr-operations-20261008` ฐาน `business/production-base` commit `c892e6d`; Production เดิมยัง 10 tools/operational permission ปิด ยังไม่ deploy candidate 15 tools
- Gateway tests 16/16 ผ่านบน SSD `/Volumes/SSD Files/SOLAO/market-order-system/runs/2026-10-08T04-42-31-468Z-7dbd111e/source`; HRMS tests/build และการอ่าน end-to-end บน consistent Production copy ทั้งสองสาขาครบ 5 sections ผ่าน (ไม่ใช่ live API): `/Volumes/SSD Files/SOLAO/hrms/reports/mcp-operations-copy-final-20261008.json`
- ค้าง: release provenance ของ HRMS canonical ซึ่งมีงานหลายแชทต่างจาก snapshot; ซ้อม boot/jobs และตรวจ compatibility ก่อนปล่อย source HRMS/Gateway เปิดเฉพาะ scoped operational flags แล้วพิสูจน์ live ทั้งสองสาขาและ refresh ChatGPT tools
- ผู้ใช้อนุมัติ native clone/snapshot release แยกบน Mac สำหรับงานนี้ และปล่อยเฉพาะ HRMS backend/Gateway พร้อม operational reads KK/SK แล้ว ยังรอตรวจ exact Production release
- Authenticated MCP HTTP บน DB copy ใช้ route/SDK/Gateway adapter จริงทั้งสองสาขาครบห้าชุด ตรวจ deny source permission/branch ผ่าน ธุรกิจทุกตารางไม่เปลี่ยน (audit append 11 บน working copy เท่านั้น): `/Volumes/SSD Files/SOLAO/hrms/reports/mcp-operations-http-copy-20261008.json`

## 7 ตุลาคม 2026 — สร้าง Gateway รุ่นแรก

- สร้าง MCP HTTP/stdio สำหรับอ่านภาพรวมและรายละเอียดจาก Market Order, HRMS, General Cashflow และ LINE Bill แบบ read-only พร้อมสิทธิ์สาขา/วัน/บุคคลและ `PARTIAL`/`missing_coverage`.
- สถานะ: Local เท่านั้น ยังไม่ deploy Production.
- ผลทดสอบ: MCP `initialize`, `tools/list`, read tool, HTTP bearer, OAuth PKCE/refresh, สิทธิ์/ความครอบคลุม และ findings ผ่านบน SSD 10/10. Market Order adapter อ่านรายงาน Production จริงสำเร็จหนึ่งวันหนึ่งสาขา; HRMS/Cashflow plugin ของเดิมอ่าน Production ได้ แต่ Gateway ใหม่ยังไม่ได้รับ token ต้นทาง.
- หลักฐานทดสอบ: `/Volumes/SSD Files/SOLAO/market-order-system/runs/2026-10-07T14-37-44-807Z-65242dd4/source` และรายงาน `/Volumes/SSD Files/SOLAO/market-order-system/reports/business-mcp-local-2026-10-07.md`.
- ค้าง: bind token scoped HRMS, Cashflow, LINE Bill ผ่าน secret store; ตั้ง OAuth secrets และ public URL; ตรวจ mapping LINE Production; รัน `npm run verify:live` ให้ครบสี่ระบบ; ขออนุมัติก่อน deploy Railway และเชื่อม ChatGPT.

## 8 ตุลาคม 2026 — เตรียมปล่อยตามอนุมัติ

- ผู้ใช้อนุมัติปล่อย Cash Flow และสร้าง/deploy Gateway พร้อมสิทธิ์อ่านและตรวจจริงครบสี่ระบบแล้ว
- เพิ่มการรองรับ OAuth client_secret_basic ที่ส่ง client_id ใน Authorization header ตามรูปแบบมาตรฐาน
- สถานะ: กำลังปล่อย Production; service Gateway `4cf6fa47-ca71-4c2b-a3de-fb78f3988e1f` ไม่มี volume/DB, 1 replica, จำกัด memory 0.5 GB
- ตรวจ source Cashflow ที่รันจริง 47 ไฟล์ตรงฐาน a3266e2 ทั้งหมดก่อนปล่อย; กำหนด token Gateway แยกโดยคง primary connector token
- หลักฐาน/งานค้าง: `/Volumes/SSD Files/SOLAO/market-order-system/tmp/mcp-release-20261008`; รอตรวจ deployment, runtime hash, HRMS scoped access และ live MCP/OAuth

- ปรับ overview ให้ LINE Bill คืนจำนวนรอบตามสถานะก่อน โดยอ่านรายการรอบเมื่อถามผ่าน detail tool เพื่อลดขนาดผลลัพธ์ และจำกัด OAuth transaction ที่ค้างในหน่วยความจำ
- Gateway deployment แรก `7672ad2f-1c73-49b4-9678-bbfaffba0973` สำเร็จ; runtime hash ตรง commit `066d515`; MCP initialize/tools/list (10 read-only tools) และ Market/Cashflow/LINE อ่านจริงได้ทั้งสองสาขาแล้ว
- Cashflow deployment `630c9563-2991-473b-8f49-53e119c770d8` SUCCESS และ runtime hash ตรง commit `066d515`; อัปซ้ำเพื่อลง message commit ที่ถูกต้อง `9dbefcb3-90a4-4be3-98ac-198535bc67d9` ถูก Railway SKIPPED เพราะ source ไม่เปลี่ยน รายงานนี้ผูก hash จริงกับ release เพื่อแก้ข้อความอ้างอิงแรกที่คลาดเคลื่อน
- HRMS: ซ้อม boot/งานหน่วงจาก runtime จริงพร้อม flags เป้าหมายบน DB copy ครบ 126 ตาราง ผลก่อน/หลังตรงกันทั้งหมด ไม่มี external writes; เพิ่ม scoped tokens สองสาขาโดยคงสอง token เดิม ปิด sensitive/salary/leave-reason; ไม่อัป source HRMS ใหม่
- หลักฐาน HRMS: `/Volumes/SSD Files/SOLAO/market-order-system/tmp/mcp-release-20261008/hrms-rehearsal/rehearsal-report.json`; source/data copy เป็น simulation ใช้ deploy ไม่ได้

- ตรวจ ChatGPT browser OAuth พบ POST authorize สำเร็จ 302 แต่ form-action CSP เดิมกัน redirect callback; เพิ่ม callback ChatGPT ที่อนุญาตใน CSP และ regression assertion ไม่ใช้การข้ามคำเตือนเบราว์เซอร์

- เชื่อมบัญชี ChatGPT ผ่าน OAuth สำเร็จแล้ว แต่ refresh tools พบ MCP HTTP 400 จาก openai-mcp; ปรับ bridge ให้รักษา protocol/method/name headers และเพิ่ม log เฉพาะหมวด protocol โดยไม่เก็บ payload/credentials กำลังตรวจความเข้ากันได้บน Production ตามอนุมัติเดิม

- ก่อน deploy ผู้ใช้อนุมัติเปิดเหตุผลการลาเพิ่ม: allow_hr_leave_reasons ของ owner ต้องเปิดคู่กับ global/token source permission; projection กรองซ้ำและ cursor ผูกกับ permission พร้อมระบุข้อความที่กรอก/ยังไม่ยืนยัน ไม่เปิดเอกสารแนบหรือทะเบียนข้อมูลติดต่อ/เงินเดือน
