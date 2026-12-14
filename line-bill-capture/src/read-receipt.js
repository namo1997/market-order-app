// ขึ้น "อ่านแล้ว" ให้ข้อความที่บอทบิลได้รับ (เจ้าของถาม 14 ธ.ค. 2569 "รอบนี้ทำไมบิลไม่ขึ้นอ่านแล้ว")
//
// เดิมบอทบิลปิดแชทไว้ LINE ขึ้น "อ่านแล้ว" ให้ทุกข้อความเอง พนักงานดูตรงนี้ว่าบอทได้รูปแล้ว
// 14 ธ.ค. 2569 เปิดแชทเพื่อให้เครื่องร้านพิมพ์แจ้งบิลซ้ำเข้ากลุ่มได้ (ดู duplicate-alert.js ชั้น 2)
// พอเปิดแชท LINE จะไม่ขึ้นอ่านแล้วให้เองอีก จึงเรียก API markAsRead ด้วย markAsReadToken ที่มากับ webhook ทุกข้อความ
// - ไม่ใช่การส่งข้อความ ไม่นับโควตา และไม่ขัดกับ LINE_BILL_CAPTURE_SILENT_MODE
// - ปิดได้ด้วย LINE_BILL_CAPTURE_MARK_AS_READ=0 (เช่น ถ้าปิดแชทกลับเป็นแบบเดิม ซึ่ง LINE ขึ้นอ่านแล้วให้เอง)
// - ส่งไม่สำเร็จแค่จด log ไม่กระทบการเก็บบิล
const MARK_AS_READ_URL = 'https://api.line.me/v2/bot/chat/markAsRead';
const TIMEOUT_MS = 5000;
const WARN_INTERVAL_MS = 10 * 60 * 1000;

let lastWarnAt = 0;

export const markAsReadEnabled = () => !['0', 'off', 'false', 'no'].includes(
  String(process.env.LINE_BILL_CAPTURE_MARK_AS_READ || '').trim().toLowerCase()
);

const isMock = () => String(process.env.LINE_BILL_CAPTURE_PUSH_MOCK || '').trim() === '1';

const warn = (message, nowMs) => {
  if (nowMs - lastWarnAt < WARN_INTERVAL_MS) return;
  lastWarnAt = nowMs;
  console.warn(`[LINE CAPTURE] mark as read failed: ${message}`);
};

/** คืน { ok, reason } ไม่โยน error */
export const markEventAsRead = async (event, {
  fetchImpl = fetch,
  accessToken = String(process.env.LINE_BILL_CAPTURE_CHANNEL_ACCESS_TOKEN || '').trim(),
  nowMs = Date.now()
} = {}) => {
  if (event?.type !== 'message') return { ok: false, reason: 'not_message' };
  const readToken = String(event?.message?.markAsReadToken || '').trim();
  if (!readToken) return { ok: false, reason: 'no_token' };
  if (!markAsReadEnabled()) return { ok: false, reason: 'disabled' };
  if (isMock()) {
    console.log(`[LINE CAPTURE] mark as read (mock): ${event.message.id || ''}`);
    return { ok: true, reason: 'mock' };
  }
  if (!accessToken) {
    warn('LINE_BILL_CAPTURE_CHANNEL_ACCESS_TOKEN is not configured', nowMs);
    return { ok: false, reason: 'no_access_token' };
  }
  try {
    const response = await fetchImpl(MARK_AS_READ_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ markAsReadToken: readToken }),
      signal: AbortSignal.timeout(TIMEOUT_MS)
    });
    if (response.ok) return { ok: true, reason: 'marked' };
    const detail = await response.text().catch(() => '');
    warn(`HTTP ${response.status} ${detail.slice(0, 200)}`, nowMs);
    return { ok: false, reason: `http_${response.status}` };
  } catch (error) {
    warn(error?.message || String(error), nowMs);
    return { ok: false, reason: 'error' };
  }
};

/** เรียกหลังเก็บ webhook ลงฐานข้อมูลแล้ว ทีละข้อความตามลำดับ */
export const markEventsAsRead = async (events, options = {}) => {
  const results = [];
  for (const event of Array.isArray(events) ? events : []) {
    results.push(await markEventAsRead(event, options));
  }
  return results;
};

export const resetMarkAsReadWarningsForTest = () => { lastWarnAt = 0; };
