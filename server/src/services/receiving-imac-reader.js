// อ่านบิลหน้ารับของด้วย iMac (เจ้าของสั่ง 19 ธ.ค. 2569 "ทำเลย" หลังพบว่ากุญแจ OpenAI ใช้ไม่ได้)
//
// เปิดด้วย RECEIVING_OCR_PROVIDER=imac: คำขอ "อ่านบิล" ของพนักงานรอผลอยู่ในคำขอเดิม ระหว่างนั้น
// ตัวอ่านบน iMac (server/scripts/receiving-ai-runner.mjs) ดึงงานไปทาง /api/receiving-runner แบบ long-poll
// ให้ Claude/Codex รายเดือนอ่าน แล้วส่ง JSON กลับ → ผลเข้าทาง normalizeOcrPayload เดียวกับ OpenAI
//
// คิวอยู่ในหน่วยความจำเพราะงานมีชีวิตแค่ระหว่างที่คำขอของพนักงานยังรออยู่ (≤ ~2 นาที) และ market-order-app
// รัน 1 replica (ตรวจ 19 ธ.ค. 2569) ถ้าเพิ่ม replica ต้องย้ายคิวลงฐานข้อมูล ไม่งั้นตัวอ่านอาจต่อคนละเครื่องกับงาน
import crypto from 'node:crypto';
import { createReceivingError } from './receiving-ocr.service.js';

export const IMAC_PROVIDER = 'imac';
export const MAX_IMAC_QUEUE = 8;
export const MAX_CLAIM_WAIT_MS = 25000;
const DEFAULT_PICKUP_MS = 20000;
// ต้องน้อยกว่าเวลารอของหน้าเว็บ (150 วิ) และน้อยกว่า 2 นาทีที่ระบบยอมให้สั่งอ่านเอกสารเดิมซ้ำ
const DEFAULT_TIMEOUT_MS = 110000;
const MAX_TIMEOUT_MS = 115000;

const getEnv = () => (typeof process !== 'undefined' && process?.env ? process.env : {});
const clampMs = (value, fallback, min, max) => {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.min(max, Math.max(min, number)) : fallback;
};

export const isImacReaderEnabled = (env = getEnv()) =>
  String(env.RECEIVING_OCR_PROVIDER || '').trim().toLowerCase() === IMAC_PROVIDER;

export const imacReaderTimings = (env = getEnv()) => ({
  pickupMs: clampMs(env.RECEIVING_IMAC_PICKUP_MS, DEFAULT_PICKUP_MS, 3000, 60000),
  timeoutMs: clampMs(env.RECEIVING_IMAC_TIMEOUT_MS, DEFAULT_TIMEOUT_MS, 10000, MAX_TIMEOUT_MS)
});

const unavailable = message => createReceivingError('OCR_UNAVAILABLE', message);
const MESSAGES = {
  full: 'คิวอ่านบิลเต็ม กรุณารอสักครู่แล้วลองใหม่ หรือกรอกรายการเอง',
  noPickup: 'ตอนนี้เครื่องอ่านบิล (iMac) ไม่ตอบ กรุณาลองใหม่อีกครั้ง หรือกรอกรายการเอง',
  timeout: 'เครื่องอ่านบิลใช้เวลานานเกินไป กรุณาลองใหม่อีกครั้ง หรือกรอกรายการเอง',
  failed: 'เครื่องอ่านบิลอ่านไม่สำเร็จ กรุณาลองใหม่อีกครั้ง หรือกรอกรายการเอง',
  agentDown: 'เครื่องอ่านบิลใช้งานไม่ได้ชั่วคราว กรุณากรอกรายการเอง'
};

const jobs = new Map(); // id → งานที่รออ่าน/กำลังอ่าน (Map เรียงตามลำดับที่เข้าคิว)
const waiters = new Set(); // ตัวปลุก long-poll ของตัวอ่านที่รองานอยู่
let lastRunnerSeenAt = 0;

const wakeRunners = () => { for (const wake of [...waiters]) wake(); };
const finish = (job, error, value) => {
  if (!jobs.has(job.id)) return false;
  jobs.delete(job.id);
  for (const timer of job.timers) clearTimeout(timer);
  if (error) job.reject(error); else job.resolve(value);
  return true;
};

const MIME_EXTENSIONS = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/heic': '.heic', 'image/gif': '.gif' };
// แถวรูปของระบบรับสินค้ามีได้ 2 แบบ: image_data (Buffer จากฐานข้อมูล) หรือ image_data_url (data URL)
export const toImagePage = (image, index) => {
  const pageNo = Number(image?.page_no) || index + 1;
  if (image?.image_data_url) {
    const match = /^data:([^;,]+);base64,(.*)$/s.exec(String(image.image_data_url));
    if (!match) throw createReceivingError('VALIDATION_FAILED', 'รูปบิลไม่อยู่ในรูปแบบที่อ่านได้');
    return { page_no: pageNo, mime: match[1].toLowerCase(), data: Buffer.from(match[2], 'base64') };
  }
  if (!image?.image_data) throw createReceivingError('VALIDATION_FAILED', 'ไม่พบข้อมูลรูปบิล');
  return { page_no: pageNo, mime: String(image.mime_type || image.mime || 'image/jpeg').toLowerCase(), data: Buffer.from(image.image_data) };
};

// ส่งบิลให้ iMac อ่านแล้วรอผล: { analysis, model } หรือ OCR_UNAVAILABLE (iMac ไม่หยิบ/ช้าเกิน/อ่านไม่ได้)
export function readBillOnImac({ prompt, schema, pages, pickupMs, timeoutMs } = {}) {
  if (!prompt || !schema || !Array.isArray(pages) || pages.length === 0) {
    return Promise.reject(createReceivingError('VALIDATION_FAILED', 'ข้อมูลสำหรับอ่านบิลไม่ครบ'));
  }
  if (jobs.size >= MAX_IMAC_QUEUE) return Promise.reject(unavailable(MESSAGES.full));
  const timings = imacReaderTimings();
  const pickup = clampMs(pickupMs, timings.pickupMs, 1, 60000);
  const total = clampMs(timeoutMs, timings.timeoutMs, 1, MAX_TIMEOUT_MS);
  return new Promise((resolve, reject) => {
    const job = {
      id: crypto.randomBytes(9).toString('base64url'),
      claim: null,
      prompt: String(prompt),
      schema,
      pages: pages.map((page, index) => ({ ...page, page_no: Number(page.page_no) || index + 1 })),
      createdAt: Date.now(),
      deadline: Date.now() + total,
      resolve,
      reject,
      timers: []
    };
    job.timers.push(setTimeout(() => { if (!job.claim) finish(job, unavailable(MESSAGES.noPickup)); }, pickup));
    job.timers.push(setTimeout(() => finish(job, unavailable(MESSAGES.timeout)), total));
    jobs.set(job.id, job);
    wakeRunners();
  });
}

const toTask = job => ({
  job_id: job.id,
  claim: job.claim,
  prompt: job.prompt,
  schema: job.schema,
  deadline_ms: Math.max(0, job.deadline - Date.now()),
  pages: job.pages.map(page => ({
    page_no: page.page_no,
    mime: page.mime,
    file_extension: MIME_EXTENSIONS[page.mime] || '.jpg',
    size: page.data.length,
    path: `/api/receiving-runner/jobs/${job.id}/pages/${page.page_no}`
  }))
});

const takeNextJob = () => {
  for (const job of jobs.values()) {
    if (job.claim) continue;
    job.claim = crypto.randomBytes(16).toString('hex');
    job.claimedAt = Date.now();
    return toTask(job);
  }
  return null;
};

// long-poll: คืนงานถัดไปทันทีถ้ามี ไม่งั้นรอได้ถึง waitMs (ตัวอ่านหลุดกลางทาง = signal ยกเลิก ไม่หยิบงานค้างไว้)
export async function claimImacJob({ waitMs = 0, signal } = {}) {
  const deadline = Date.now() + clampMs(waitMs, 0, 0, MAX_CLAIM_WAIT_MS);
  for (;;) {
    lastRunnerSeenAt = Date.now();
    if (signal?.aborted) return null;
    const task = takeNextJob();
    if (task) return task;
    const remaining = deadline - Date.now();
    if (remaining <= 0) return null;
    await new Promise(resolve => {
      const done = () => { clearTimeout(timer); waiters.delete(done); signal?.removeEventListener?.('abort', done); resolve(); };
      const timer = setTimeout(done, remaining);
      waiters.add(done);
      signal?.addEventListener?.('abort', done, { once: true });
    });
  }
}

const claimedJob = id => {
  const job = jobs.get(String(id || ''));
  if (!job?.claim || job.deadline <= Date.now()) {
    throw createReceivingError('CONFLICT', 'งานอ่านบิลนี้หมดเวลาหรือถูกยกเลิกแล้ว');
  }
  return job;
};

const checkClaim = (id, claim) => {
  const job = claimedJob(id);
  if (claim !== job.claim) throw createReceivingError('CONFLICT', 'สิทธิ์ตอบงานอ่านบิลนี้ไม่ตรงกับงานที่รับไว้');
  return job;
};

export function imacJobPage(id, pageNo) {
  const job = claimedJob(id);
  const page = job.pages.find(item => item.page_no === Number(pageNo));
  if (!page) throw createReceivingError('NOT_FOUND', 'ไม่พบหน้าบิลนี้');
  return { mime: page.mime, data: page.data };
}

export function submitImacResult(id, { claim, analysis, model } = {}) {
  const job = checkClaim(id, claim);
  if (!analysis || typeof analysis !== 'object' || Array.isArray(analysis)) {
    throw createReceivingError('VALIDATION_FAILED', 'ผลอ่านบิลต้องเป็น JSON object');
  }
  const label = String(model || 'agent').replace(/[^\w.:@-]/g, '').slice(0, 80) || 'agent';
  finish(job, null, { analysis, model: `imac:${label}` });
  return { accepted: true };
}

// ตัวอ่านอ่านไม่สำเร็จ: ตอบพนักงานทันทีแทนที่จะปล่อยให้รอจนหมดเวลา (ข้อความจากตัวอ่านเก็บใน log เซิร์ฟเวอร์เท่านั้น)
export function failImacJob(id, { claim, unavailable: agentDown } = {}) {
  const job = checkClaim(id, claim);
  console.warn(`[receiving-imac] job ${job.id} failed${agentDown ? ' (agent unavailable)' : ''}`);
  finish(job, unavailable(agentDown ? MESSAGES.agentDown : MESSAGES.failed));
  return { accepted: true };
}

export const imacReaderStatus = () => {
  const list = [...jobs.values()];
  return {
    enabled: isImacReaderEnabled(),
    queued: list.filter(job => !job.claim).length,
    reading: list.filter(job => job.claim).length,
    runners_waiting: waiters.size,
    runner_seen_seconds_ago: lastRunnerSeenAt ? Math.round((Date.now() - lastRunnerSeenAt) / 1000) : null
  };
};

// สำหรับเทสต์เท่านั้น: ล้างคิวระหว่างเคส
export const resetImacReaderForTests = () => {
  for (const job of [...jobs.values()]) finish(job, unavailable('reset'));
  for (const wake of [...waiters]) wake();
  lastRunnerSeenAt = 0;
};
