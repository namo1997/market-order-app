# ติดตั้งตัวอ่าน AI "วางบิลเจ้าหนี้" บน iMac

สำหรับ Claude Code บน iMac (smlgraphics-iMac) ที่เจ้าของสั่งให้ติดตั้งผ่าน Chrome Remote Desktop
ตัวอ่านนี้ใช้ Claude Code แบบรายเดือนที่ล็อกอินไว้บนเครื่องนี้ ไม่ใช้ API แบบเสียเงิน (เจ้าของสั่ง 11 ธ.ค. 2569)
ทำงานแบบเดียวกับตัวอ่าน LBC ที่รันอยู่แล้ว (`~/lbc-ai-runner`)

ที่มา: หน้า `/payables` ของ market-order-app ขึ้น Production 14 ธ.ค. 2569 (deployment `99d1d345`)
เมื่อฝ่ายบัญชีถ่ายบิลแล้วกดให้อ่าน บิลจะเข้าคิว ตัวอ่านบน iMac ดึงคิวทุก 60 วินาที อ่านด้วย `claude -p` แล้วส่งผลกลับ

## ขั้นตอน

ห้ามพิมพ์ค่า token ออกจอหรือใส่ในคำตอบ ถ้าขั้นไหนต้องขออนุญาต ให้เจ้าของกดเอง ห้ามตั้งหรือแก้ตัวแปร Railway

1. ดึงสคริปต์และตรวจ checksum

   ```bash
   mkdir -p ~/payables-ai-runner
   curl -fsSL -o ~/payables-ai-runner/payables-ai-runner.mjs https://raw.githubusercontent.com/namo1997/market-order-app/03958b4784dc4fc92bc6ad23d67f8fb072f295b0/server/scripts/payables-ai-runner.mjs
   shasum -a 256 ~/payables-ai-runner/payables-ai-runner.mjs
   ```

   ต้องได้ `fafdaa8ad36ad78cafe4c48d9cc1c8185483e90111bb6019a31e60e2d7fca6fd` ถ้าไม่ตรงให้หยุด

2. ดึง token จาก Railway มาเก็บในไฟล์ (อ่านอย่างเดียว ไม่ต้องจองกุญแจ deploy)

   ```bash
   umask 077
   mkdir -p ~/.config/payables-ai-runner
   railway variables -p a7a9dbdd-f560-476f-98f4-119330c90e57 -s market-order-app -e production --kv \
     | sed -n 's/^PAYABLES_RUNNER_TOKEN=//p' > ~/.config/payables-ai-runner/token
   chmod 600 ~/.config/payables-ai-runner/token
   wc -c < ~/.config/payables-ai-runner/token
   ```

   ควรได้ 48 หรือ 49 ถ้า `railway` ใช้ไม่ได้ (ไม่ได้ล็อกอิน) ให้หยุดแล้วแจ้งเจ้าของ จะส่งไฟล์ token ทาง AirDrop แทน

3. ดู plist ของตัวอ่าน LBC ใน `~/Library/LaunchAgents` (ตัวที่เรียก `subscription-ai-runner.mjs`) ว่าใส่ `--model` ไว้หรือไม่ ถ้ามีให้ใช้ค่าเดียวกันในข้อ 5

4. ตรวจความพร้อม ต้องผ่านทุกข้อ (claude, token, server, work-dir `/Volumes/ข้อมูล/agent-งาน/market-order/payables-runner`)

   ```bash
   node ~/payables-ai-runner/payables-ai-runner.mjs doctor
   ```

5. ตั้งให้ launchd รันทุก 60 วินาที (เติม `--model <ค่า>` ตามข้อ 3 ถ้ามี)

   ```bash
   node ~/payables-ai-runner/payables-ai-runner.mjs install-launchd --interval 60 --load
   ```

6. ตรวจผล

   ```bash
   node ~/payables-ai-runner/payables-ai-runner.mjs status
   launchctl list | grep payables
   ls ~/Library/Logs/payables-ai-runner/
   ```

7. สรุปผลแต่ละข้อเป็นภาษาไทยสั้นๆ บนหน้าจอ ให้เจ้าของเห็น (ไม่มีค่า token)

## ถอดออก / ย้อนกลับ

`node ~/payables-ai-runner/payables-ai-runner.mjs uninstall-launchd` ส่วนฝั่ง server จะกลับไปใช้ API ได้ด้วย `PAYABLES_AI_READER=api` (ต้องให้เจ้าของสั่งก่อน)

## แจ้งผลอ่านบิลทาง LINE (14 ธ.ค. 2569)

บิลที่ส่งมาทาง LINE OA "การบัญชี" พออ่านเสร็จ ระบบใส่คิว `receiving_payable_line_notices` ให้ iMac พิมพ์ผลตอบในแชท 1:1 ผ่านหน้าแชท chat.line.biz (ห้าม push ตามกติกากลางข้อ 6)
ตัวพิมพ์อยู่ใน `~/line-booking-watch` (config `payablesLineRelay`) ใช้ token ไฟล์เดียวกับตัวอ่านนี้: `POST /api/payables/runner/line-notices/claim`, `POST /api/payables/runner/line-notices/:id/result`, `GET /api/payables/runner/line-notices/status`
