// ทางเข้าของตัวอ่านบิลหน้ารับของบน iMac (19 ธ.ค. 2569) — ใช้คู่กับ RECEIVING_OCR_PROVIDER=imac
// token: RECEIVING_RUNNER_TOKEN ถ้าไม่ได้ตั้งใช้ PAYABLES_RUNNER_TOKEN (iMac เครื่องเดียวกับตัวอ่านวางบิล) อย่างน้อย 24 ตัว
// ไม่มี token = 503 · ผิด = 401 · งานหมดเวลา/ถูกยกเลิก = 409
import crypto from 'node:crypto';
import express from 'express';
import {
  MAX_CLAIM_WAIT_MS,
  claimImacJob,
  failImacJob,
  imacJobPage,
  imacReaderStatus,
  submitImacResult
} from '../services/receiving-imac-reader.js';

export const receivingRunnerToken = (env = process.env) => {
  const token = String(env.RECEIVING_RUNNER_TOKEN || env.PAYABLES_RUNNER_TOKEN || '').trim();
  return token.length >= 24 ? token : '';
};
const sameToken = (given, expected) => {
  const a = crypto.createHash('sha256').update(String(given)).digest();
  const b = crypto.createHash('sha256').update(String(expected)).digest();
  return crypto.timingSafeEqual(a, b);
};

export function receivingRunnerAccess(req, res, next) {
  const expected = receivingRunnerToken();
  if (!expected) return res.status(503).json({ success: false, code: 'RUNNER_NOT_SET', message: 'ยังไม่ได้ตั้ง token ตัวอ่าน iMac' });
  const auth = String(req.headers.authorization || '');
  if (!auth.startsWith('Bearer ') || !sameToken(auth.slice(7).trim(), expected)) {
    return res.status(401).json({ success: false, code: 'UNAUTHORIZED', message: 'token ตัวอ่านไม่ถูกต้อง' });
  }
  res.set('Cache-Control', 'private, no-store');
  return next();
}

const STATUS_BY_CODE = { VALIDATION_FAILED: 422, NOT_FOUND: 404, CONFLICT: 409 };
const sendError = (res, error) => {
  const status = STATUS_BY_CODE[error?.code];
  if (!status) {
    console.error('[receiving-runner] internal error:', error?.message || error);
    return res.status(500).json({ success: false, code: 'INTERNAL_ERROR', message: 'เกิดข้อผิดพลาดภายในระบบ' });
  }
  return res.status(status).json({ success: false, code: error.code, message: error.message });
};
const endpoint = action => async (req, res) => {
  try { return res.json({ success: true, data: await action(req, res) }); } catch (error) { return sendError(res, error); }
};

const router = express.Router();
router.use(receivingRunnerAccess);
router.get('/status', endpoint(() => imacReaderStatus()));
// long-poll ≤ 25 วิ: ตัวอ่านหลุดระหว่างรอ = ยกเลิกการรอ ไม่หยิบงานไปค้างไว้กับคำขอที่ไม่มีคนรับ
router.post('/claim', endpoint(async (req, res) => {
  const controller = new AbortController();
  res.on('close', () => { if (!res.writableEnded) controller.abort(); });
  const waitMs = Math.min(MAX_CLAIM_WAIT_MS, Math.max(0, Number(req.query.wait) || 0) * 1000);
  return { task: await claimImacJob({ waitMs, signal: controller.signal }) };
}));
router.get('/jobs/:id/pages/:page', (req, res) => {
  try {
    const { mime, data } = imacJobPage(req.params.id, req.params.page);
    res.set('Content-Type', mime);
    return res.send(data);
  } catch (error) { return sendError(res, error); }
});
router.post('/jobs/:id/result', express.json({ limit: '512kb' }), endpoint(req => submitImacResult(req.params.id, req.body || {})));
router.post('/jobs/:id/fail', express.json({ limit: '8kb' }), endpoint(req => failImacJob(req.params.id, req.body || {})));
// body เกินขนาด / JSON เสีย
router.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const tooLarge = err?.type === 'entity.too.large';
  return res.status(tooLarge ? 413 : 400).json({ success: false, code: tooLarge ? 'PAYLOAD_TOO_LARGE' : 'VALIDATION_FAILED', message: tooLarge ? 'ผลอ่านบิลใหญ่เกินกำหนด' : 'ข้อมูลไม่ถูกต้อง' });
});
export default router;
