import { addPnlExportFields } from './pnl-export.js';
import { safeExpenseResponse } from './expense-profile-suggestions.js';
import { readOrderProductReference } from './order-product-reference.js';
import 'dotenv/config';
import crypto from 'crypto';
import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import express from 'express';
import sharp from 'sharp';
import {
  getDataDir,
  getImagesDir,
  bindRecentBillAnnouncement,
  closeDay,
  checkDayCloseReady,
  closeReadyDay,
  cancelDecisionEvent,
  commitDecisionEvent,
  confirmCashPayment,
  createDecisionEvent,
  createReceiptSubstitute,
  voidReceiptSubstitute,
  getDayReport,
  getPnlExportProfiles,
  getIngestHealth,
  getItemById,
  getItemContext,
  getExpenseProfile,
  getExpenseProfileOptions,
  getExpenseStatusBatch,
  getExpenseStatusSummary,
  getSenderProfile,
  initDatabase,
  deduplicateImages,
  listDays,
  listDecisionEvents,
  listCashPaymentRecipientHistory,
  listGroups,
  listItems,
  listMatches,
  reopenDay,
  listMessages,
  listPendingImageDownloads,
  listSenders,
  markDownloaded,
  markDownloadFailed,
  markSemanticDuplicateBills,
  markBillsMissingAmount,
  clearNeedsAmountOnNonBills,
  markUnsent,
  finishDecisionEvent,
  recordGroupValidationRequest,
  recordLineTransferRequest,
  recordCategoryLearningExample,
  recordMatchLearningFeedback,
  repairItemMatchState,
  recordLineEvent,
  requeueAiItems,
  resetAllAiAnalysis,
  setAiQueuePaused,
  resolveAmountFlag,
  setMarketTransferAmount,
  reviewReimbursement,
  setItemMatch,
  setItemMatchGroup,
  splitBatchPaymentSummary,
  upsertSenderProfile,
  updateCategory,
  updateCashPayment,
  updateItemMetadata,
  updateExpenseProfile,
  upsertReceivedImage,
  voidCashPayment,
  getDuplicateAlertOriginal,
  claimDuplicateChatAlerts,
  finishDuplicateChatAlert
} from './db.js';
import { renderDayReport } from './day-report.js';
import {
  checkPin,
  checkAdminOperator,
  clearSessionCookie,
  getAdminOperator,
  hasAdminOperators,
  isSignedIn,
  isOperatorOnly,
  loginPage,
  lockedFor,
  operatorPage,
  requireAuthApi,
  requireAuthPage,
  safeAdminNext,
  setOperatorCookie,
  setSessionCookie
} from './auth.js';
import {
  autoMatchAiPairs,
  getAiWorkerStatus,
  rebuildAiMatches,
  runAiWorkerCycle,
  reviewCategoryCorrection,
  startAiWorker
} from './ai-worker.js';
import { getConfiguredGroupSettings, pushLineGroupMessage, runConfiguredGroupChecks } from './group-check.js';
import { CHAT_ALERT_MAX_AGE_MS, maybeSendDuplicateAlert, verifyChatRelayToken } from './duplicate-alert.js';
import { markEventsAsRead } from './read-receipt.js';
import {
  ExternalRunnerError,
  READER_AGENTS,
  claimNextExternalTask,
  failExternalTask,
  finishExternalBatch,
  getExternalRunnerStatus,
  getReaderAgentChoice,
  releaseExternalTask,
  requireActiveClaim,
  setReaderAgentChoice,
  submitExternalResult,
  verifyRunnerToken
} from './external-ai.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.resolve(__dirname, '..', 'public');
const MOBILE_V3_DIR = path.resolve(__dirname, '..', 'mobile-admin-v3', 'dist');

const PORT = Number(process.env.PORT || 8000);
const HOST = process.env.HOST || '0.0.0.0';
const CHANNEL_SECRET = String(process.env.LINE_BILL_CAPTURE_CHANNEL_SECRET || '').trim();
const CHANNEL_ACCESS_TOKEN = String(process.env.LINE_BILL_CAPTURE_CHANNEL_ACCESS_TOKEN || '').trim();
const ACCOUNTING_EXPORT_TOKEN = String(process.env.LINE_BILL_CAPTURE_ACCOUNTING_EXPORT_TOKEN || '').trim();
const DEFAULT_GROUP_LABELS = {
  C987d13b96371f18f5a0996107d4f6ef5: 'สันกำแพง',
  C92c8a7b4a5099db619f6464e10eefab5: 'คันคลอง'
};
const GROUP_LABELS = (() => {
  const raw = String(process.env.LINE_BILL_CAPTURE_GROUP_LABELS || '').trim();
  if (!raw) return DEFAULT_GROUP_LABELS;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? { ...DEFAULT_GROUP_LABELS, ...parsed }
      : DEFAULT_GROUP_LABELS;
  } catch {
    console.warn('[LINE CAPTURE] invalid LINE_BILL_CAPTURE_GROUP_LABELS; using source IDs');
    return DEFAULT_GROUP_LABELS;
  }
})();
const adminActor = (req) => getAdminOperator(req) || 'admin-web';
const expenseProfileAuditPayload = (input) => input?.fields?.recipient_account_masked
  ? { ...input, fields: { ...input.fields, recipient_account_masked: { value: '[ปิดบังเลขบัญชีใน audit]' } } }
  : input || {};
const DECISION_REASON_REQUIRED = String(process.env.DECISION_REASON_REQUIRED ?? '1').trim() !== '0';
const LINE_CONTENT_MOCK_DIR = String(process.env.LINE_CONTENT_MOCK_DIR || '').trim();
const IMAGE_DOWNLOAD_MAX_ATTEMPTS = Math.max(
  1,
  Math.min(20, Number(process.env.LINE_BILL_CAPTURE_DOWNLOAD_MAX_ATTEMPTS || 5))
);
const TRANSFER_IMAGE_TTL_MS = 15 * 60 * 1000;
const BANGKOK_OFFSET_MS = 7 * 60 * 60 * 1000;
const CATEGORY_SET = new Set(['pending', 'bill', 'bill_page', 'transfer', 'transfer_notice', 'incoming_transfer', 'payment_voucher', 'other']);
const STATUS_SET = new Set(['received', 'downloaded', 'download_failed', 'duplicate', 'unsent']);
const MATCH_STATUS_SET = new Set(['pending', 'confirmed', 'rejected', 'manual_review', 'needs_amount']);

const app = express();

const requireAccountingExportToken = (req, res, next) => {
  if (!ACCOUNTING_EXPORT_TOKEN) return res.status(503).json({ error: 'ACCOUNTING_EXPORT_NOT_ENABLED' });
  const provided = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '') || String(req.headers['x-accounting-sync-token'] || '');
  const expectedBuffer = Buffer.from(ACCOUNTING_EXPORT_TOKEN);
  const providedBuffer = Buffer.from(provided);
  if (expectedBuffer.length !== providedBuffer.length || !crypto.timingSafeEqual(expectedBuffer, providedBuffer)) {
    return res.status(401).json({ error: 'INVALID_ACCOUNTING_EXPORT_TOKEN' });
  }
  return next();
};

const noStore = (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  next();
};

const sendStoredItemImage = async (req, res, next) => {
  try {
    let item = await getItemById(req.params.id);
    if (item?.status === 'duplicate' && item.duplicate_of_item_id) {
      item = await getItemById(item.duplicate_of_item_id);
    }
    if (!item || item.status === 'unsent' || !item.storage_path) {
      return res.status(404).json({ success: false, message: 'Image not found' });
    }

    const resolvedRoot = path.resolve(getImagesDir());
    const resolvedTarget = path.resolve(item.storage_path);
    if (resolvedTarget !== resolvedRoot && !resolvedTarget.startsWith(`${resolvedRoot}${path.sep}`)) {
      return res.status(403).json({ success: false, message: 'Invalid image path' });
    }

    await fs.access(resolvedTarget);
    res.setHeader('Content-Type', item.content_type || 'application/octet-stream');
    res.setHeader('Content-Disposition', `inline; filename="evidence-${Number(item.id)}"`);
    return res.sendFile(resolvedTarget);
  } catch (error) {
    if (error?.code === 'ENOENT') {
      return res.status(404).json({ success: false, message: 'Image file not found' });
    }
    return next(error);
  }
};

const verifyLineSignature = ({ rawBodyBuffer, signature }) => {
  if (!CHANNEL_SECRET) return false;
  if (!Buffer.isBuffer(rawBodyBuffer) || !signature) return false;

  const expected = crypto
    .createHmac('SHA256', CHANNEL_SECRET)
    .update(rawBodyBuffer)
    .digest('base64');

  const expectedBuffer = Buffer.from(expected);
  const incomingBuffer = Buffer.from(String(signature));
  if (expectedBuffer.length !== incomingBuffer.length) return false;
  return crypto.timingSafeEqual(expectedBuffer, incomingBuffer);
};

const toLineSource = (source = {}) => {
  const sourceType = String(source?.type || '').trim().toLowerCase();
  const sourceId = String(source?.groupId || source?.roomId || '').trim();
  if (!['group', 'room'].includes(sourceType) || !sourceId) return null;
  return {
    sourceType,
    sourceId,
    senderUserId: String(source?.userId || '').trim() || null
  };
};

const toBangkokDate = (timestampMs) => {
  const value = Number(timestampMs || Date.now());
  const date = new Date((Number.isFinite(value) ? value : Date.now()) + BANGKOK_OFFSET_MS);
  return date.toISOString().slice(0, 10);
};

const sanitizePathSegment = (value, fallback = 'unknown') => {
  const normalized = String(value || '')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 120);
  return normalized || fallback;
};

const extensionFromContentType = (contentType) => {
  const type = String(contentType || '').split(';')[0].trim().toLowerCase();
  if (type === 'image/jpeg' || type === 'image/jpg') return '.jpg';
  if (type === 'image/png') return '.png';
  if (type === 'image/gif') return '.gif';
  if (type === 'image/webp') return '.webp';
  if (type === 'image/heic') return '.heic';
  return '.jpg';
};

const contentTypeFromExtension = (extension) => {
  const value = String(extension || '').toLowerCase();
  if (value === '.png') return 'image/png';
  if (value === '.gif') return 'image/gif';
  if (value === '.webp') return 'image/webp';
  if (value === '.heic') return 'image/heic';
  return 'image/jpeg';
};

const buildImagePath = ({ sha256, extension }) => {
  const safeHash = String(sha256 || '').replace(/[^a-f0-9]/gi, '').toLowerCase();
  const filename = `${safeHash}${extension}`;
  const relativePath = ['blobs', safeHash.slice(0, 2), filename].join('/');
  return {
    relativePath,
    absolutePath: path.join(getImagesDir(), relativePath)
  };
};

const downloadLineMessageContent = async (messageId) => {
  if (LINE_CONTENT_MOCK_DIR) {
    for (const extension of ['.jpg', '.jpeg', '.png', '.webp', '.gif']) {
      const filePath = path.join(LINE_CONTENT_MOCK_DIR, `${sanitizePathSegment(messageId, 'message')}${extension}`);
      try {
        const buffer = await fs.readFile(filePath);
        return {
          buffer,
          contentType: contentTypeFromExtension(extension),
          extension: extension === '.jpeg' ? '.jpg' : extension
        };
      } catch (error) {
        if (error?.code !== 'ENOENT') throw error;
      }
    }
    throw new Error(`LINE content mock not found for message ${messageId}`);
  }

  if (!CHANNEL_ACCESS_TOKEN) {
    throw new Error('LINE_BILL_CAPTURE_CHANNEL_ACCESS_TOKEN is not configured');
  }

  const response = await fetch(
    `https://api-data.line.me/v2/bot/message/${encodeURIComponent(messageId)}/content`,
    {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${CHANNEL_ACCESS_TOKEN}`
      }
    }
  );

  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new Error(`LINE content download failed: ${response.status}${body ? ` ${body.slice(0, 300)}` : ''}`);
  }

  const contentType = response.headers.get('content-type') || 'image/jpeg';
  const buffer = Buffer.from(await response.arrayBuffer());
  return {
    buffer,
    contentType,
    extension: extensionFromContentType(contentType)
  };
};

const fetchLineSenderProfile = async ({ sourceType, sourceId, userId }) => {
  if (!CHANNEL_ACCESS_TOKEN || !sourceType || !sourceId || !userId) {
    throw new Error('LINE profile lookup is not configured');
  }
  const chatType = sourceType === 'room' ? 'room' : 'group';
  const response = await fetch(
    `https://api.line.me/v2/bot/${chatType}/${encodeURIComponent(sourceId)}/member/${encodeURIComponent(userId)}`,
    {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${CHANNEL_ACCESS_TOKEN}`
      }
    }
  );
  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new Error(`LINE profile lookup failed: ${response.status}${body ? ` ${body.slice(0, 300)}` : ''}`);
  }
  return response.json();
};

const refreshSenderProfile = async (source, { force = false } = {}) => {
  const userId = String(source?.senderUserId || '').trim();
  if (!userId) return null;

  const current = await getSenderProfile({
    sourceType: source.sourceType,
    sourceId: source.sourceId,
    userId
  });
  const lastFetched = Date.parse(String(current?.last_fetched_at || ''));
  if (!force && current && Number.isFinite(lastFetched) && Date.now() - lastFetched < 24 * 60 * 60 * 1000) {
    return current;
  }

  try {
    const profile = await fetchLineSenderProfile({
      sourceType: source.sourceType,
      sourceId: source.sourceId,
      userId
    });
    return upsertSenderProfile({
      sourceType: source.sourceType,
      sourceId: source.sourceId,
      userId,
      displayName: profile?.displayName,
      pictureUrl: profile?.pictureUrl,
      statusMessage: profile?.statusMessage,
      profileStatus: 'ok'
    });
  } catch (error) {
    await upsertSenderProfile({
      sourceType: source.sourceType,
      sourceId: source.sourceId,
      userId,
      profileStatus: 'error'
    });
    console.warn('[LINE CAPTURE] sender profile lookup failed:', error?.message || error);
    return current;
  }
};

const saveImage = async ({ sha256, buffer, extension }) => {
  const paths = buildImagePath({ sha256, extension });
  await fs.mkdir(path.dirname(paths.absolutePath), { recursive: true });
  await fs.writeFile(paths.absolutePath, buffer, { flag: 'wx' }).catch((error) => {
    if (error?.code !== 'EEXIST') throw error;
  });
  return paths;
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const activeImageDownloads = new Set();

const safeDeleteStoredFile = async (storagePath) => {
  const safePath = String(storagePath || '').trim();
  if (!safePath) return;

  const resolvedRoot = path.resolve(getImagesDir());
  const resolvedTarget = path.resolve(safePath);
  if (resolvedTarget !== resolvedRoot && !resolvedTarget.startsWith(`${resolvedRoot}${path.sep}`)) {
    console.warn('[LINE CAPTURE] refusing to delete file outside image root:', resolvedTarget);
    return;
  }

  await fs.unlink(resolvedTarget).catch((error) => {
    if (error?.code !== 'ENOENT') {
      console.warn('[LINE CAPTURE] file delete failed:', error?.message || error);
    }
  });
};

const signTransferImage = (itemId, expires) => crypto
  .createHmac('sha256', CHANNEL_SECRET)
  .update(`${Number(itemId)}:${Number(expires)}`)
  .digest('hex');

const transferImageUrl = (req, itemId) => {
  const expires = Date.now() + TRANSFER_IMAGE_TTL_MS;
  const signature = signTransferImage(itemId, expires);
  const configuredBase = String(process.env.LINE_BILL_CAPTURE_PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  const base = configuredBase || `${forwardedProto || req.protocol}://${req.get('host')}`;
  const original = `${base}/api/line-bill-capture/transfer-request-image/${Number(itemId)}?expires=${expires}&signature=${signature}`;
  return { original, preview: `${original}&variant=preview` };
};

const processImageEvent = async (event, source) => {
  const lineMessageId = String(event?.message?.id || '').trim();
  if (!lineMessageId) return;
  if (activeImageDownloads.has(lineMessageId)) return;
  activeImageDownloads.add(lineMessageId);

  try {
    const item = await upsertReceivedImage({ event, source });
    if (['downloaded', 'duplicate', 'unsent'].includes(item?.status)) return;

    let downloaded = null;
    let lastError = null;
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        downloaded = await downloadLineMessageContent(lineMessageId);
        break;
      } catch (error) {
        lastError = error;
        if (attempt < 3) await sleep(250 * (2 ** (attempt - 1)));
      }
    }
    if (!downloaded) throw lastError || new Error('LINE content download failed');
    const sha256 = crypto.createHash('sha256').update(downloaded.buffer).digest('hex');
    const paths = await saveImage({
      sha256,
      buffer: downloaded.buffer,
      extension: downloaded.extension
    });
    const saved = await markDownloaded({
      lineMessageId,
      contentType: downloaded.contentType,
      fileExtension: downloaded.extension,
      fileSizeBytes: downloaded.buffer.length,
      fileSha256: sha256,
      storagePath: paths.absolutePath,
      storageRelativePath: paths.relativePath
    });
    if (saved?.duplicate) {
      console.log(`[LINE CAPTURE] duplicate image marked: ${lineMessageId} -> item ${saved.duplicateOfItemId}`);
      // ตอบกลับในกลุ่มว่ารูปบิลนี้เคยส่งแล้ว (เฉพาะกลุ่มที่เปิดไว้) ฟังก์ชันนี้ไม่โยน error
      await maybeSendDuplicateAlert({
        event,
        source,
        duplicateOfItemId: saved.duplicateOfItemId,
        loadOriginal: getDuplicateAlertOriginal
      });
    }
  } catch (error) {
    await markDownloadFailed({
      lineMessageId,
      errorMessage: error?.message || 'unknown error'
    });
    console.warn('[LINE CAPTURE] image download failed:', error?.message || error);
  } finally {
    activeImageDownloads.delete(lineMessageId);
  }
};

const processUnsendEvent = async (event) => {
  const messageId = String(event?.unsend?.messageId || '').trim();
  if (!messageId) return;
  const previous = await markUnsent(messageId);
  if (previous?.storage_path) {
    await safeDeleteStoredFile(previous.storage_path);
  }
};

const persistWebhookEvents = async (events) => {
  const persistedEvents = [];
  for (const event of Array.isArray(events) ? events : []) {
    const source = await recordLineEvent(event);
    if (event?.type === 'message' && event?.message?.type === 'image' && source) {
      await upsertReceivedImage({ event, source });
    }
    if (event?.type === 'message' && event?.message?.type === 'text' && source
      && String(event.message.text || '').trim() === 'ตรวจบิล'
      && getConfiguredGroupSettings(source.sourceType, source.sourceId)) {
      await recordGroupValidationRequest({
        webhookEventId: event.webhookEventId,
        sourceType: source.sourceType,
        sourceId: source.sourceId,
        requestedByUserId: source.senderUserId,
        commandText: 'ตรวจบิล'
      });
    }
    let unsentHandled = false;
    if (event?.type === 'unsend') {
      const messageId = String(event?.unsend?.messageId || '').trim();
      if (messageId) {
        const previous = await markUnsent(messageId);
        if (previous?.storage_path) await safeDeleteStoredFile(previous.storage_path);
        unsentHandled = true;
      }
    }
    persistedEvents.push({ source, unsentHandled });
  }
  return persistedEvents;
};

const processEvents = async (events, persistedEvents = null) => {
  const safeEvents = Array.isArray(events) ? events : [];
  for (let index = 0; index < safeEvents.length; index += 1) {
    const event = safeEvents[index];
    try {
      const persisted = Array.isArray(persistedEvents) ? persistedEvents[index] : null;
      const source = persisted
        ? persisted.source
        : await recordLineEvent(event);
      if (event?.type === 'message' && source) {
        await refreshSenderProfile(source);
        if (!persisted && event?.message?.type === 'text' && String(event.message.text || '').trim() === 'ตรวจบิล'
          && getConfiguredGroupSettings(source.sourceType, source.sourceId)) {
          await recordGroupValidationRequest({
            webhookEventId: event.webhookEventId,
            sourceType: source.sourceType,
            sourceId: source.sourceId,
            requestedByUserId: source.senderUserId,
            commandText: 'ตรวจบิล'
          });
        }
      }
      if (event?.type === 'message' && event?.message?.type === 'image' && source) {
        await processImageEvent(event, source);
      }
      if (event?.type === 'message' && event?.message?.type === 'text' && source) {
        const linked = await bindRecentBillAnnouncement({
          sourceType: source.sourceType,
          sourceId: source.sourceId,
          senderUserId: source.senderUserId,
          lineMessageId: event.message.id,
          text: event.message.text,
          eventTimestampMs: event.timestamp
        });
        if (linked) await autoMatchAiPairs();
      }
      if (event?.type === 'unsend' && !persisted?.unsentHandled) {
        await processUnsendEvent(event);
      }
    } catch (error) {
      console.error('[LINE CAPTURE] event processing failed:', error?.message || error);
    }
  }
  await runConfiguredGroupChecks().catch((error) => {
    console.error('[LINE CAPTURE] configured group check failed:', error?.message || error);
  });
};

let imageRecoveryRunning = false;
const recoverPendingImageDownloads = async () => {
  if (imageRecoveryRunning) return 0;
  imageRecoveryRunning = true;
  try {
    const rows = await listPendingImageDownloads({ limit: 1000, maxAttempts: IMAGE_DOWNLOAD_MAX_ATTEMPTS });
    if (!rows.length) return 0;
    let recovered = 0;
    for (const row of rows) {
      try {
        const event = JSON.parse(String(row.raw_event_json || '{}'));
        const source = await recordLineEvent(event);
        if (!source || event?.message?.type !== 'image') continue;
        await processImageEvent(event, source);
        recovered += 1;
      } catch (error) {
        console.warn(`[LINE CAPTURE] pending image recovery failed for item ${row.id}:`, error?.message || error);
      }
    }
    console.log(`[LINE CAPTURE] recovered ${recovered}/${rows.length} pending image download(s)`);
    return recovered;
  } finally {
    imageRecoveryRunning = false;
  }
};

const normalizeCategory = (value) => {
  const category = String(value || '').trim();
  return CATEGORY_SET.has(category) ? category : '';
};

const normalizeStatus = (value) => {
  const status = String(value || '').trim();
  return STATUS_SET.has(status) ? status : '';
};

const normalizeDate = (value) => {
  const date = String(value || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return '';
  const [year, month, day] = date.split('-').map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year
    && parsed.getUTCMonth() === month - 1
    && parsed.getUTCDate() === day
    ? date
    : '';
};

const parseInteger = (value, fallback) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.floor(parsed) : fallback;
};

const parseMoney = (value) => {
  const text = String(value || '').replace(/,/g, '').trim();
  const match = text.match(/\d+(?:\.\d+)?/);
  if (!match) return null;
  const amount = Number(match[0]);
  return Number.isFinite(amount) ? amount : null;
};

const receiptSubstituteDraft = (item) => {
  const rawText = String(item?.ai_raw_text || item?.ai_summary || '');
  const destination = rawText.split(/ไปยัง/i)[1] || '';
  const payeeName = destination
    .split(/(?:ธนาคาร|บัญชี|(?:X{2,}|x{2,})[-Xx\d])/)[0]
    .replace(/\s+/g, ' ')
    .trim();
  const payeeAccount = destination.match(/(?:X{2,}|x{2,})[-Xx\d]+|\d{3}[-\d]{5,}/)?.[0] || '';
  return {
    payer_name: 'บริษัท โซลาว จำกัด',
    payee_name: payeeName,
    payee_account: payeeAccount,
    amount: Number(item?.slip_amount_value || 0),
    document_date: toBangkokDate(item?.event_timestamp_ms),
    source_slip_item_id: Number(item?.id || 0)
  };
};

app.get('/health', async (req, res) => {
  await initDatabase();
  const ingest = await getIngestHealth();
  res.json({
    success: true,
    service: 'line-bill-capture',
    ingest,
    timestamp: new Date().toISOString()
  });
});

app.post(['/webhook', '/api/webhook', '/api/line-bill-capture/webhook'], express.raw({ type: 'application/json', limit: '1mb' }), async (req, res, next) => {
  try {
    const rawBodyBuffer = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');
    const signature = req.headers['x-line-signature'];

    if (!verifyLineSignature({ rawBodyBuffer, signature })) {
      return res.status(401).json({
        success: false,
        message: 'Invalid LINE signature'
      });
    }

    let payload = null;
    try {
      payload = JSON.parse(rawBodyBuffer.toString('utf8'));
    } catch (error) {
      return res.status(400).json({
        success: false,
        message: 'Invalid LINE payload'
      });
    }

    const events = Array.isArray(payload?.events) ? payload.events : [];
    const persistedEvents = await persistWebhookEvents(events);

    res.status(200).json({ success: true });

    setImmediate(() => {
      // เปิดแชทบอทบิลแล้ว LINE ไม่ขึ้น "อ่านแล้ว" ให้เอง ต้องสั่งเอง (ดู read-receipt.js)
      markEventsAsRead(events).catch(() => {});
      processEvents(events, persistedEvents).catch((error) => {
        console.error('[LINE CAPTURE] process events failed:', error?.message || error);
      });
    });
  } catch (error) {
    next(error);
  }
});

// LINE webhooks and health stay public. Admin pages and APIs require a signed session.
// Local preview explicitly disables this gate while bound to 127.0.0.1 only.

app.post('/api/auth/login', noStore, express.urlencoded({ extended: false }), express.json({ limit: '4kb' }), (req, res) => {
  if (isOperatorOnly()) return res.status(410).json({ success: false, code: 'operator_required', message: 'กรุณาเลือกผู้ใช้งานก่อน', operator_url: '/auth/operator' });
  const fromForm = Boolean(req.is('application/x-www-form-urlencoded'));
  const reply = (status, message) => (fromForm
    ? res.status(status).type('html').send(loginPage(message))
    : res.status(status).json({ success: false, message }));

  const lockedSeconds = lockedFor(req);
  if (lockedSeconds > 0) {
    return reply(429, `ใส่ PIN ผิดหลายครั้ง ลองใหม่ในอีก ${Math.ceil(lockedSeconds / 60)} นาที`);
  }
  if (!checkPin(req, req.body?.pin)) {
    return reply(401, 'PIN ไม่ถูกต้อง');
  }

  setSessionCookie(req, res);
  if (fromForm) return res.redirect(hasAdminOperators() ? '/auth/operator?next=%2Fadmin' : '/admin');
  return res.json({ success: true, operator_required: hasAdminOperators() });
});

app.get('/auth/operator', noStore, (req, res) => {
  if (!isOperatorOnly() && !isSignedIn(req)) return res.redirect(303, '/admin');
  const nextPath = safeAdminNext(req.query?.next);
  if (!hasAdminOperators()) return res.redirect(303, nextPath);
  return res.type('html').send(operatorPage(nextPath));
});

app.post('/api/auth/operator', noStore, express.urlencoded({ extended: false }), express.json({ limit: '4kb' }), (req, res) => {
  if (!isOperatorOnly() && !isSignedIn(req)) return res.status(401).type('html').send(loginPage('กรุณาเปิดลิงก์หลังบ้านใหม่'));
  const nextPath = safeAdminNext(req.body?.next);
  const operator = String(req.body?.operator || '').trim();
  if (!checkAdminOperator(operator)) {
    return res.status(400).type('html').send(operatorPage(nextPath, 'ไม่พบชื่อผู้ใช้งานนี้'));
  }
  if (isOperatorOnly()) setSessionCookie(req, res);
  setOperatorCookie(req, res, operator);
  return res.redirect(303, nextPath);
});

app.post('/api/auth/logout', noStore, (req, res) => {
  clearSessionCookie(res);
  return res.json({ success: true });
});

app.get(['/m3', '/m3/'], noStore, requireAuthPage, (req, res) => {
  res.sendFile(path.join(MOBILE_V3_DIR, 'index.html'));
});
app.use('/m3', noStore, requireAuthPage, express.static(MOBILE_V3_DIR, { index: false, redirect: false }));
app.get('/m3/*', noStore, requireAuthPage, (req, res) => {
  res.sendFile(path.join(MOBILE_V3_DIR, 'index.html'));
});

app.get(['/admin', '/admin/'], noStore, requireAuthPage, (req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});
app.get('/admin/day-report', noStore, requireAuthPage, async (req, res, next) => {
  try {
    const businessDate = normalizeDate(req.query.date);
    const sourceId = String(req.query.group || '').trim();
    const report = await getDayReport({ businessDate, sourceId });
    if (!report) return res.status(400).type('text').send('date and group are required');
    if (report.closing?.status !== 'closed') {
      return res.status(409).type('text').send('ต้องปิดรอบก่อนจึงจะพิมพ์รายงานได้');
    }
    const groupName = String(GROUP_LABELS[sourceId] || '').trim() || sourceId;
    return res.type('html').send(renderDayReport(report, {
      groupName,
      autoPrint: !['0', 'false', 'no'].includes(String(req.query.autoprint || '').toLowerCase())
    }));
  } catch (error) {
    next(error);
  }
});
app.use('/admin', noStore, requireAuthPage, express.static(PUBLIC_DIR, { index: false, redirect: false }));

// LINE fetches image-message URLs server-to-server, so this one media route is public but
// short-lived and HMAC signed. It never lists data and cannot be used without the exact item URL.
app.get('/api/line-bill-capture/transfer-request-image/:id', noStore, async (req, res, next) => {
  try {
    const itemId = Number(req.params.id || 0);
    const expires = Number(req.query.expires || 0);
    const provided = String(req.query.signature || '');
    if (!itemId || !expires || expires < Date.now() || expires > Date.now() + TRANSFER_IMAGE_TTL_MS + 60_000) {
      return res.status(403).end();
    }
    const expected = signTransferImage(itemId, expires);
    const expectedBuffer = Buffer.from(expected);
    const providedBuffer = Buffer.from(provided);
    if (expectedBuffer.length !== providedBuffer.length || !crypto.timingSafeEqual(expectedBuffer, providedBuffer)) {
      return res.status(403).end();
    }
    const item = await getItemById(itemId);
    if (!item || item.status !== 'downloaded' || !item.storage_path || !['image/jpeg', 'image/png'].includes(item.content_type)) {
      return res.status(404).end();
    }
    const resolvedRoot = path.resolve(getImagesDir());
    const resolvedTarget = path.resolve(item.storage_path);
    if (!resolvedTarget.startsWith(`${resolvedRoot}${path.sep}`)) return res.status(403).end();
    await fs.access(resolvedTarget);
    if (String(req.query.variant || '') === 'preview') {
      const preview = await sharp(resolvedTarget)
        .rotate()
        .resize({ width: 1000, height: 1000, fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 78, mozjpeg: true })
        .toBuffer();
      res.setHeader('Content-Type', 'image/jpeg');
      res.setHeader('Cache-Control', 'private, max-age=900');
      return res.send(preview);
    }
    res.setHeader('Content-Type', item.content_type);
    res.setHeader('Cache-Control', 'private, max-age=900');
    return res.sendFile(resolvedTarget);
  } catch (error) {
    if (error?.code === 'ENOENT') return res.status(404).end();
    return next(error);
  }
});

// ตัวอ่าน AI แบบ subscription (Claude Code / Codex บน iMac) — ใช้ token แยก ไม่ใช้ cookie ผู้ใช้
// ทำงานเมื่อ AI_PROVIDER=external เท่านั้น ดู scripts/subscription-ai-runner.mjs
const requireRunnerToken = (req, res, next) => {
  try {
    verifyRunnerToken(String(req.headers.authorization || '').replace(/^Bearer\s+/i, ''));
    return next();
  } catch (error) {
    return next(error);
  }
};
const runnerRoute = (handler) => async (req, res, next) => {
  try {
    res.json({ success: true, data: await handler(req, res) });
  } catch (error) {
    next(error);
  }
};
app.use('/api/ai-runner', noStore, requireRunnerToken, express.json({ limit: '2mb' }));
app.get('/api/ai-runner/status', runnerRoute(() => getExternalRunnerStatus()));
app.post('/api/ai-runner/claim', runnerRoute(async (req) => ({
  task: await claimNextExternalTask({ agent: req.body?.agent, model: req.body?.model }),
  preferred_agent: (await getReaderAgentChoice()).agent
})));
app.get('/api/ai-runner/items/:id/image', async (req, res, next) => {
  try {
    const item = await requireActiveClaim(req.params.id, req.query.claim);
    if (!item.storage_path) return res.status(404).end();
    const resolvedRoot = path.resolve(getImagesDir());
    const resolvedTarget = path.resolve(item.storage_path);
    if (!resolvedTarget.startsWith(`${resolvedRoot}${path.sep}`)) return res.status(403).end();
    await fs.access(resolvedTarget);
    res.setHeader('Content-Type', item.content_type || 'application/octet-stream');
    return res.sendFile(resolvedTarget);
  } catch (error) {
    if (error?.code === 'ENOENT') return res.status(404).json({ success: false, error: 'IMAGE_MISSING' });
    return next(error);
  }
});
app.post('/api/ai-runner/items/:id/result', runnerRoute((req) => submitExternalResult({
  itemId: req.params.id,
  claim: req.body?.claim,
  analysis: req.body?.analysis,
  startedAtMs: req.body?.started_at_ms
})));
app.post('/api/ai-runner/items/:id/fail', runnerRoute((req) => failExternalTask({
  itemId: req.params.id,
  claim: req.body?.claim,
  error: req.body?.error,
  transient: req.body?.transient !== false
})));
app.post('/api/ai-runner/items/:id/release', runnerRoute((req) => releaseExternalTask({
  itemId: req.params.id,
  claim: req.body?.claim
})));
app.post('/api/ai-runner/finish', runnerRoute(() => finishExternalBatch()));

// เครื่องร้าน (iMac) รับข้อความแจ้งบิลซ้ำที่ AI เจอ ไปพิมพ์เข้ากลุ่มผ่านหน้าแชท LINE OA — token แยก ไม่ใช้ cookie ผู้ใช้
const requireChatRelayToken = (req, res, next) => {
  const check = verifyChatRelayToken(String(req.headers.authorization || '').replace(/^Bearer\s+/i, ''));
  if (check === 'disabled') return res.status(503).json({ success: false, error: 'CHAT_RELAY_NOT_ENABLED' });
  if (check !== 'ok') return res.status(401).json({ success: false, error: 'INVALID_CHAT_RELAY_TOKEN' });
  return next();
};
app.use('/api/chat-relay', noStore, requireChatRelayToken, express.json({ limit: '64kb' }));
app.post('/api/chat-relay/duplicate-alerts/claim', runnerRoute(async (req) => ({
  alerts: await claimDuplicateChatAlerts({ limit: req.body?.limit, maxAgeMs: CHAT_ALERT_MAX_AGE_MS })
})));
app.post('/api/chat-relay/duplicate-alerts/:id/result', runnerRoute(async (req) => {
  const row = await finishDuplicateChatAlert({
    id: Number(req.params.id),
    sent: req.body?.sent === true,
    retry: req.body?.retry === true,
    error: String(req.body?.error || '')
  });
  if (!row) throw new ExternalRunnerError(404, 'ALERT_NOT_FOUND', 'ไม่พบรายการแจ้งนี้');
  return { id: row.id, status: row.status, attempts: row.attempts };
}));

app.use('/api/admin', noStore, requireAuthApi, express.json({ limit: '1mb' }));

app.post('/api/admin/decision-contexts', async (req, res, next) => {
  try {
    const actionKey = String(req.body?.action_key || '').trim();
    if (!actionKey) return res.status(400).json({ success: false, message: 'action_key is required' });
    const result = await createDecisionEvent({
      actionKey,
      entityType: req.body?.entity_type,
      entityId: req.body?.entity_id,
      actor: adminActor(req),
      pageUrl: req.body?.page_url,
      contextSnapshot: actionKey === 'document.expense_profile.save'
        ? { ...req.body?.context_snapshot, request: expenseProfileAuditPayload(req.body?.context_snapshot?.request) }
        : req.body?.context_snapshot
    });
    res.status(201).json({ success: true, data: { id: result.id } });
  } catch (error) { next(error); }
});

app.get('/api/admin/decisions', async (req, res, next) => {
  try {
    res.json({ success: true, data: await listDecisionEvents({
      limit: req.query.limit,
      actionKey: String(req.query.action_key || ''),
      comparison: String(req.query.comparison || '')
    }) });
  } catch (error) { next(error); }
});

app.post('/api/admin/decisions/:id/cancel', async (req, res, next) => {
  try {
    const result = await cancelDecisionEvent({ id: req.params.id, actor: adminActor(req) });
    if (result?.error) return res.status(409).json({ success: false, message: result.error });
    res.json({ success: true, data: result });
  } catch (error) { next(error); }
});

app.get('/api/admin/ingest-health', async (_req, res, next) => {
  try {
    const health = await getIngestHealth();
    res.json({
      success: true,
      data: {
        ...health,
        completeness: {
          ...health.completeness,
          anomalies: (health.completeness?.anomalies || []).map((row) => ({
            ...row,
            source_name: String(GROUP_LABELS[row.source_id] || '').trim() || row.source_id
          }))
        }
      }
    });
  } catch (error) { next(error); }
});

const adminDecisionActionKey = (req) => {
  const route = String(req.path || '').replace(/\/\d+(?=\/|$)/g, '/:id');
  const method = String(req.method || '').toLowerCase();
  const known = {
    'post:/ai/run': 'ai.queue.run',
    'post:/ai/rematch': 'ai.matches.rebuild',
    'post:/ai/requeue': 'ai.items.requeue',
    'post:/ai/reset-all': 'ai.analysis.reset',
    'post:/ai/pause': 'ai.queue.pause',
    'put:/ai/reader': 'ai.reader.select',
    'post:/days/close': 'day.close',
    'post:/days/close-ready': 'day.close_ready',
    'post:/days/reopen': 'day.reopen',
    'post:/senders/refresh': 'senders.refresh',
    'post:/items/deduplicate': 'documents.deduplicate',
    'post:/items/:id/request-transfer': 'line.transfer_request.send',
    'put:/items/:id/category': 'document.category.change',
    'put:/items/:id/expense-profile': 'document.expense_profile.save',
    'post:/items/:id/category-learning/review': 'document.category_learning.review',
    'patch:/items/:id': 'document.metadata.update',
    'post:/items/:id/cash-payment': 'cash_payment.confirm',
    'patch:/items/:id/cash-payment': 'cash_payment.update',
    'post:/items/:id/cash-payment/void': 'cash_payment.void',
    'post:/items/:id/repair-match-state': 'document.match_state.repair',
    'post:/items/:id/resolve-flag': 'document.amount_flag.resolve',
    'post:/items/:id/market-transfer': 'document.market_transfer.set',
    'post:/reimbursements/:id/review': 'reimbursement.review',
    'post:/receipt-substitutes': 'receipt_substitute.create',
    'post:/items/:id/receipt-substitute/void': 'receipt_substitute.void',
    'post:/matches': 'match.review',
    'post:/matches/:id/learning-feedback': 'match.learning_feedback',
    'post:/match-groups': 'match_group.review',
    'post:/items/:id/split-batch-payment': 'batch_payment.split'
  };
  return known[`${method}:${route}`] || `bill_capture.${method}.${route.replace(/^\//, '').replaceAll('/', '.')}`;
};

app.use('/api/admin', async (req, res, next) => {
  if (!DECISION_REASON_REQUIRED) return next();
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (req.path === '/decision-contexts' || req.path.startsWith('/decisions/') || req.path.endsWith('/category-learning/review')) return next();
  const actionKey = adminDecisionActionKey(req);
  const decisionId = String(req.headers['x-decision-id'] || req.body?.decision_id || '').trim();
  const reasonCode = String(req.headers['x-decision-reason-code'] || req.body?.reason_code || '').trim();
  const encodedReasonText = String(req.headers['x-decision-reason-text'] || req.body?.reason_text || '').trim();
  const evidenceMessageIds = String(req.headers['x-decision-evidence-ids'] || req.body?.evidence_message_ids || '')
    .split(',').map((value) => Number(value.trim())).filter((value) => Number.isInteger(value) && value > 0).slice(0, 12);
  let reasonText = encodedReasonText;
  try { reasonText = decodeURIComponent(encodedReasonText); } catch {}
  if (!decisionId || !reasonCode || (reasonCode === 'other' && !reasonText)) {
    return res.status(422).json({
      success: false,
      message: 'ต้องระบุเหตุผลก่อนบันทึกการตัดสินใจ',
      details: { code: 'decision_reason_required', action_key: actionKey }
    });
  }
  try {
    const expenseProfileBinding = /^\/items\/[^/]+\/expense-profile$/.test(req.path) && req.method === 'PUT'
      ? { actor: adminActor(req), itemId: req.path.split('/')[2] } : null;
    // เก็บคำขอที่ถูกปฏิเสธได้ แต่ไม่คัดลอกเลขบัญชีเต็มจาก input ลง audit
    const auditPayload = expenseProfileBinding ? expenseProfileAuditPayload(req.body) : req.body || {};
    const result = await commitDecisionEvent({
      id: decisionId, actionKey, route: req.originalUrl, method: req.method,
      reasonCode, reasonText, evidenceMessageIds, requestPayload: auditPayload, expenseProfileBinding
    });
    if (result?.error) return res.status(409).json({ success: false, message: result.error });
    req.decisionId = decisionId;
    res.on('finish', () => {
      finishDecisionEvent({ id: decisionId, success: res.statusCode < 400, httpStatus: res.statusCode }).catch(() => {});
    });
    return next();
  } catch (error) { return next(error); }
});

const aiReaderState = async (status) => {
  const choice = await getReaderAgentChoice();
  return {
    external_mode: status.provider === 'external',
    agent: choice.agent,
    updated_by: choice.updated_by,
    updated_at: choice.updated_at,
    options: READER_AGENTS
  };
};

app.get('/api/admin/ai/status', async (req, res, next) => {
  try {
    const status = await getAiWorkerStatus();
    res.json({
      success: true,
      data: { ...status, reader: await aiReaderState(status) }
    });
  } catch (error) {
    next(error);
  }
});

app.post('/api/admin/ai/run', async (req, res, next) => {
  try {
    const limit = parseInteger(req.body?.limit || req.query.limit, 5);
    res.json({
      success: true,
      data: await runAiWorkerCycle({ limit })
    });
  } catch (error) {
    next(error);
  }
});

app.post('/api/admin/ai/rematch', async (req, res, next) => {
  try {
    res.json({
      success: true,
      data: await rebuildAiMatches()
    });
  } catch (error) {
    next(error);
  }
});

// เลือก AI ที่ตัวอ่านบน iMac ใช้อ่านบิล (Claude Code / Codex) มีผลกับรูปที่จองหลังจากนี้
app.put('/api/admin/ai/reader', async (req, res, next) => {
  try {
    const status = await getAiWorkerStatus();
    if (status.provider !== 'external') {
      return res.status(409).json({ success: false, message: 'ตอนนี้ระบบไม่ได้อ่านรูปผ่านตัวอ่านบน iMac จึงเลือก AI จากหน้านี้ไม่ได้' });
    }
    await setReaderAgentChoice({ agent: req.body?.agent, updatedBy: adminActor(req) });
    res.json({ success: true, data: await aiReaderState(status) });
  } catch (error) {
    next(error);
  }
});

app.post('/api/admin/ai/requeue', async (req, res, next) => {
  try {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids : [];
    const matchStatus = String(req.body?.match_status || '').trim();
    const aiStatus = String(req.body?.ai_status || '').trim();
    if (!ids.length && !matchStatus && !aiStatus) {
      return res.status(400).json({ success: false, message: 'ids, match_status or ai_status is required' });
    }
    res.json({ success: true, data: await requeueAiItems({ ids, matchStatus, aiStatus }) });
  } catch (error) {
    next(error);
  }
});

app.post('/api/admin/ai/reset-all', async (req, res, next) => {
  try {
    const aiStatus = await getAiWorkerStatus();
    if (!aiStatus.enabled) {
      return res.status(409).json({
        success: false,
        message: 'AI ยังปิดอยู่ จึงไม่ล้างผลเดิม กรุณาตั้ง OPENAI_API_KEY หรือ ANTHROPIC_API_KEY และเปิด AI ก่อน'
      });
    }
    const rawStart = String(req.body?.start || '').trim();
    const rawEnd = String(req.body?.end || '').trim();
    const sourceId = String(req.body?.source_id || '').trim();
    if ((rawStart && !normalizeDate(rawStart)) || (rawEnd && !normalizeDate(rawEnd))) {
      return res.status(400).json({ success: false, message: 'วันที่ต้องอยู่ในรูปแบบ YYYY-MM-DD' });
    }
    if (!rawStart && !rawEnd && !sourceId && req.body?.all !== true) {
      return res.status(400).json({ success: false, message: 'ต้องระบุวัน/กลุ่ม หรือยืนยัน all=true สำหรับทั้งระบบ' });
    }
    const result = await resetAllAiAnalysis({
      start: normalizeDate(rawStart),
      end: normalizeDate(rawEnd),
      sourceId
    });
    if (result?.error) {
      const message = result.error === 'invalid_date_range'
        ? 'วันเริ่มต้นต้องไม่อยู่หลังวันสิ้นสุด'
        : 'ขอบเขตวันที่ไม่ถูกต้อง';
      return res.status(400).json({ success: false, message, data: result });
    }
    res.json({ success: true, data: result });
  } catch (error) {
    next(error);
  }
});

app.post('/api/admin/ai/pause', async (req, res, next) => {
  try {
    const result = await setAiQueuePaused({
      start: normalizeDate(req.body?.start),
      end: normalizeDate(req.body?.end),
      sourceId: String(req.body?.source_id || '').trim(),
      paused: req.body?.paused !== false
    });
    if (result?.error) {
      return res.status(400).json({
        success: false,
        message: result.error === 'scope_required' ? 'ต้องระบุวันหรือกลุ่มที่ต้องการพักคิว' : 'ขอบเขตวันที่ไม่ถูกต้อง',
        data: result
      });
    }
    res.json({ success: true, data: result });
  } catch (error) {
    next(error);
  }
});

app.get('/api/admin/days', async (req, res, next) => {
  try {
    res.json({
      success: true,
      data: await listDays({
        start: normalizeDate(req.query.start),
        end: normalizeDate(req.query.end),
        sourceId: String(req.query.source_id || '').trim()
      })
    });
  } catch (error) {
    next(error);
  }
});

// Read-only machine contract for the standalone management-accounting service.
// Open rounds expose status only; closed rounds expose the immutable report snapshot.
app.get('/accounting-export/rounds', noStore, requireAccountingExportToken, async (req, res, next) => {
  try {
    const start = normalizeDate(req.query.from);
    const end = normalizeDate(req.query.to);
    const sourceId = String(req.query.branch || req.query.source_id || '').trim();
    const limit = Math.min(500, Math.max(1, Number(req.query.limit || 100)));
    const offset = Math.max(0, Number(req.query.offset || 0));
    const rows = await listDays({ start, end, sourceId });
    const updatedSince = req.query.updated_since ? new Date(String(req.query.updated_since)) : null;
    const filtered = rows.filter((row) => !updatedSince || !row.closed_at && !row.reopened_at || new Date(`${row.reopened_at || row.closed_at}Z`) > updatedSince);
    const pageRows = filtered.slice(offset, offset + limit);
    const { roundUpdated } = await getPnlExportProfiles({ rounds: pageRows });
    const page = pageRows.map((row) => {
      const businessDate = String(row.business_date);
      const source = String(row.source_id);
      const revision = String(row.closed_at || row.reopened_at || `${businessDate}:${source}`);
      const fingerprint = crypto.createHash('sha256').update(JSON.stringify({ businessDate, source, revision, summary: row.summary_json || null })).digest('hex');
      return {
        id: `${source}:${businessDate}`,
        business_date: businessDate,
        source_type: row.source_type || 'group',
        source_id: source,
        branch: GROUP_LABELS[source] || source,
        status: row.closing_status === 'closed' ? 'closed' : 'open',
        revision,
        closed_at: row.closed_at || null,
        reopened_at: row.reopened_at || null,
        fingerprint,
        profile_max_updated_at: roundUpdated.get(`${source}:${businessDate}`) || null
      };
    });
    return res.json({ success: true, data: page, pagination: { limit, offset, total: filtered.length, next_offset: offset + page.length < filtered.length ? offset + page.length : null } });
  } catch (error) { return next(error); }
});

app.get('/accounting-export/rounds/:roundId/snapshot', noStore, requireAccountingExportToken, async (req, res, next) => {
  try {
    const raw = decodeURIComponent(String(req.params.roundId || ''));
    const separator = raw.lastIndexOf(':');
    const sourceId = separator >= 0 ? raw.slice(0, separator) : '';
    const businessDate = separator >= 0 ? raw.slice(separator + 1) : '';
    const report = await getDayReport({ businessDate, sourceId });
    if (!report) return res.status(404).json({ error: 'ROUND_NOT_FOUND' });
    if (report.closing?.status !== 'closed') return res.status(409).json({ error: 'ROUND_NOT_CLOSED', status: report.closing?.status || 'open', business_date: businessDate, source_id: sourceId });
    const snapshot = report.closing.summary || {};
    const transactions = Array.isArray(report.transactions) ? report.transactions : [];
    const items = transactions.flatMap((transaction, transactionIndex) => {
      const bills = Array.isArray(transaction.bill_members) ? transaction.bill_members : [];
      const recipientsBySlip = (Array.isArray(transaction.slip_members) ? transaction.slip_members : [])
        .filter((slip) => slip?.source_slip_id || slip?.slip_id)
        .map((slip) => ({
          source_slip_id: Number(slip.source_slip_id || slip.slip_id),
          recipient_name: slip.recipient_name || null,
          recipient_bank: slip.recipient_bank || null,
          recipient_account_masked: slip.recipient_account_masked || null,
          recipient_identifier_type: slip.recipient_identifier_type || null,
          recipient_identity_token: slip.recipient_identity_token || null,
          recipient_confidence: slip.recipient_confidence == null ? null : Number(slip.recipient_confidence),
          recipient_review_status: slip.recipient_review_status || 'UNRESOLVED',
          recipient_evidence: Array.isArray(slip.recipient_evidence) ? slip.recipient_evidence : [],
          recipient_provenance: Array.isArray(slip.recipient_provenance) ? slip.recipient_provenance : []
        }));
      return bills.map((bill, billIndex) => ({
        id: `${sourceId}:${businessDate}:transaction:${transactionIndex}:bill:${billIndex}:${bill.bill_id || ''}`,
        bill_id: bill.bill_id || null,
        source_id: sourceId,
        business_date: businessDate,
        document_date: businessDate,
        supplier_name: bill.vendor_name || transaction.vendor_name || null,
        description: bill.bill_purpose || bill.vendor_name || transaction.description || 'ค่าใช้จ่ายจากบิลตลาด',
        amount_incl_vat: Number(bill.bill_total_value || 0),
        payment_method: transaction.payment_method || null,
        payer_account_name: transaction.payer_account_name || null,
        payer_bank: transaction.payer_bank || null,
        payer_account_masked: transaction.payer_account_masked || null,
        payer_accounts: Array.isArray(transaction.payer_accounts) ? transaction.payer_accounts : [],
        recipients_by_slip: recipientsBySlip,
        paid_date: transaction.slip_timestamp_ms ? new Date(Number(transaction.slip_timestamp_ms)).toISOString().slice(0, 10) : businessDate,
        evidence_url: bill.image_url || bill.image_path || null,
        evidence: [
          ...(!bill.generated_document_type && bill.bill_id && bill.storage_relative_path
            ? [{ item_id: Number(bill.bill_id), kind: 'BILL_IMAGE', label: `บิล #${Number(bill.bill_id)}` }]
            : []),
          ...(Array.isArray(transaction.slip_members) ? transaction.slip_members : [])
            .filter((slip) => slip.slip_id && slip.storage_relative_path)
            .map((slip) => ({ item_id: Number(slip.slip_id), kind: 'PAYMENT_SLIP', label: `สลิป #${Number(slip.slip_id)}` })),
          ...(Array.isArray(transaction.attachments) ? transaction.attachments : [])
            .filter((attachment) => attachment.id && attachment.storage_relative_path)
            .map((attachment) => ({ item_id: Number(attachment.id), kind: 'ATTACHMENT', label: `เอกสารหน้า ${attachment.page_no || '-'}` }))
        ],
        generated_document: bill.generated_document_type ? {
          type: bill.generated_document_type,
          reference: bill.doc_ref || null,
          data: (() => { try { return JSON.parse(bill.generated_document_json || '{}'); } catch { return {}; } })()
        } : null,
        transaction_id: transaction.transaction_id || null,
        raw_transaction: transaction
      }));
    });
    const { profiles } = await getPnlExportProfiles({ transactions });
    const pnl = addPnlExportFields({ items, snapshot, profiles });
    return res.json({ success: true, data: { id: raw, business_date: businessDate, source_id: sourceId, revision: report.closing.updated_at || report.closing.closed_at, fingerprint: pnl.fingerprint, status: 'closed', contract_version: 'line-bill-recipient-v1', recipient_export_version: Number(snapshot.recipient_export_version || 1), summary: snapshot, ...pnl, reimbursements: report.reimbursements || [], incoming_transfers: report.incoming_transfers || [] } });
  } catch (error) { return next(error); }
});

// The accounting service streams this response on demand. The file remains in
// Bill Capture storage; neither the accounting database nor its browser receives
// a durable copy or the source-system token.
app.get('/accounting-export/items/:id/image', noStore, requireAccountingExportToken, sendStoredItemImage);

app.get('/api/admin/cash-payments/recipients', async (req, res, next) => {
  try {
    res.json({
      success: true,
      data: await listCashPaymentRecipientHistory({ limit: parseInteger(req.query.limit, 24) })
    });
  } catch (error) {
    next(error);
  }
});

app.post('/api/admin/days/close', async (req, res, next) => {
  try {
    const result = await closeDay({
      businessDate: normalizeDate(req.body?.business_date),
      sourceId: String(req.body?.source_id || '').trim(),
      sourceType: String(req.body?.source_type || 'group').trim() || 'group',
      closedBy: adminActor(req)
    });
    if (!result) {
      return res.status(400).json({ success: false, message: 'business_date and source_id are required' });
    }
    if (result.error === 'day_has_unresolved_items') {
      return res.status(409).json({ success: false, message: 'ยังมีรายการที่ต้องตรวจหรือยังไม่เข้าคู่', data: result });
    }
    res.json({ success: true, data: result });
  } catch (error) {
    next(error);
  }
});

// ปิดหลายรอบที่พร้อมจากหน้าภาพรวม: ปิดเฉพาะรอบที่ส่งมา ทีละรอบ ด้วยเกณฑ์เดียวกับปิดทีละวัน
// (เซิร์ฟเวอร์ไม่มีงานค้าง + งานที่หน้าวันนับต้องเป็นศูนย์) รอบที่ปิดไม่ได้ข้ามไป ไม่หยุดรอบอื่น
// แต่ละรอบที่ปิดได้มี decision_events 'day.close' ของตัวเอง (ผู้ปิด = ผู้ใช้งาน) เหมือนกดปิดรอบวันนี้
const CLOSE_READY_MAX_ROUNDS = 62;
const bangkokToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(new Date());
app.post('/api/admin/days/close-ready', async (req, res, next) => {
  try {
    const input = req.body?.rounds;
    if (!Array.isArray(input) || !input.length || input.length > CLOSE_READY_MAX_ROUNDS) {
      return res.status(400).json({ success: false, message: `ส่งรอบได้ 1–${CLOSE_READY_MAX_ROUNDS} รอบ` });
    }
    const rounds = [];
    const seen = new Set();
    for (const entry of input) {
      const businessDate = normalizeDate(entry?.business_date);
      const sourceId = typeof entry?.source_id === 'string' ? entry.source_id.trim() : '';
      if (!businessDate || !sourceId || sourceId.length > 200) {
        return res.status(400).json({ success: false, message: 'business_date and source_id are required' });
      }
      const key = `${businessDate}|${sourceId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      rounds.push({ businessDate, sourceId });
    }
    const today = bangkokToday();
    const actor = adminActor(req);
    const closed = [];
    const skipped = [];
    let totalAmount = 0;
    for (const { businessDate, sourceId } of rounds) {
      const skip = (reason) => skipped.push({ business_date: businessDate, source_id: sourceId, reason });
      const check = await checkDayCloseReady({ businessDate, sourceId, today });
      if (check.reason) { skip(check.reason); continue; }
      const request = { business_date: businessDate, source_id: sourceId };
      const decision = await createDecisionEvent({
        actionKey: 'day.close', entityType: 'days', entityId: `${businessDate}|${sourceId}`, actor,
        pageUrl: typeof req.body?.page_url === 'string' ? req.body.page_url : '',
        contextSnapshot: { route: '/days/close-ready', method: 'POST', request, batch_decision_id: req.decisionId || null }
      });
      await commitDecisionEvent({
        id: decision.id, actionKey: 'day.close', route: req.originalUrl, method: req.method,
        reasonCode: 'user_action', reasonText: '', requestPayload: request
      });
      let result;
      try {
        result = await closeReadyDay({ businessDate, sourceId, closedBy: actor, today });
      } catch (error) {
        await finishDecisionEvent({ id: decision.id, success: false, httpStatus: 500 }).catch(() => {});
        skip('error');
        continue;
      }
      if (!result || result.error) {
        // สถานะเปลี่ยนระหว่างตรวจกับปิด (เช่นมีรูปใหม่เข้ามา) บันทึกเป็นปิดไม่สำเร็จเหมือน 409 ของปิดทีละรอบ
        await finishDecisionEvent({ id: decision.id, success: false, httpStatus: 409 });
        skip(result?.error || 'not_found');
        continue;
      }
      await finishDecisionEvent({ id: decision.id, success: true, httpStatus: 200 });
      const summary = result.summary || {};
      totalAmount += Number(summary.confirmed_bill_amount || 0) || Number(summary.confirmed_slip_amount || 0);
      closed.push(result);
    }
    res.json({ success: true, data: { closed, skipped, total_amount: totalAmount } });
  } catch (error) {
    next(error);
  }
});

app.post('/api/admin/days/reopen', async (req, res, next) => {
  try {
    const result = await reopenDay({
      businessDate: normalizeDate(req.body?.business_date),
      sourceId: String(req.body?.source_id || '').trim()
    });
    if (!result) {
      return res.status(400).json({ success: false, message: 'business_date and source_id are required' });
    }
    res.json({ success: true, data: result });
  } catch (error) {
    next(error);
  }
});

app.get('/api/admin/items', async (req, res, next) => {
  try {
    const result = await listItems({
      category: normalizeCategory(req.query.category),
      status: normalizeStatus(req.query.status),
      matchStatus: String(req.query.match_status || '').trim(),
      flagged: ['1', 'true', 'yes'].includes(String(req.query.flagged || '').trim().toLowerCase()),
      live: ['1', 'true', 'yes'].includes(String(req.query.live || '').trim().toLowerCase()),
      sourceId: String(req.query.source_id || '').trim(),
      start: normalizeDate(req.query.start),
      end: normalizeDate(req.query.end),
      search: String(req.query.search || '').trim().slice(0, 200),
      limit: parseInteger(req.query.limit, 40),
      offset: parseInteger(req.query.offset, 0)
    });
    res.json({
      success: true,
      data: result.rows,
      pagination: {
        total: result.total,
        limit: result.limit,
        offset: result.offset
      },
      summary: result.summary,
      flagged_count: result.flagged_count
    });
  } catch (error) {
    next(error);
  }
});

app.get('/api/admin/messages', async (req, res, next) => {
  try {
    res.json({
      success: true,
      data: await listMessages({
        sourceId: String(req.query.source_id || '').trim(),
        senderUserId: String(req.query.sender_user_id || '').trim(),
        messageType: String(req.query.message_type || '').trim(),
        search: String(req.query.search || '').trim().slice(0, 200),
        start: normalizeDate(req.query.start || req.query.date),
        end: normalizeDate(req.query.end || req.query.date),
        limit: parseInteger(req.query.limit, 80),
        offset: parseInteger(req.query.offset, 0)
      })
    });
  } catch (error) {
    next(error);
  }
});

app.get('/api/admin/senders', async (req, res, next) => {
  try {
    res.json({
      success: true,
      data: await listSenders({
        sourceId: String(req.query.source_id || '').trim(),
        search: String(req.query.search || '').trim().slice(0, 200),
        limit: parseInteger(req.query.limit, 200),
        offset: parseInteger(req.query.offset, 0)
      })
    });
  } catch (error) {
    next(error);
  }
});

app.post('/api/admin/senders/refresh', async (req, res, next) => {
  try {
    const rows = await listSenders({
      sourceId: String(req.body?.source_id || req.query.source_id || '').trim(),
      limit: parseInteger(req.body?.limit || req.query.limit, 200)
    });
    let refreshed = 0;
    let failed = 0;
    for (const row of rows) {
      const profile = await refreshSenderProfile({
        sourceType: row.source_type,
        sourceId: row.source_id,
        senderUserId: row.user_id
      }, { force: true });
      if (profile?.profile_status === 'ok') refreshed += 1;
      else failed += 1;
    }
    res.json({ success: true, data: { total: rows.length, refreshed, failed } });
  } catch (error) {
    next(error);
  }
});

app.get('/api/admin/groups', async (req, res, next) => {
  try {
    const rows = await listGroups();
    res.json({
      success: true,
      data: rows.map((row) => ({
        ...row,
        display_name: String(
          GROUP_LABELS[row.source_id] || GROUP_LABELS[row.source_key] || ''
        ).trim() || null
      }))
    });
  } catch (error) {
    next(error);
  }
});

app.get('/api/admin/matches', async (req, res, next) => {
  try {
    const status = String(req.query.status || '').trim();
    res.json({
      success: true,
      data: await listMatches({
        status: MATCH_STATUS_SET.has(status) ? status : '',
        sourceId: String(req.query.source_id || '').trim(),
        start: normalizeDate(req.query.start),
        end: normalizeDate(req.query.end),
        limit: parseInteger(req.query.limit, 100),
        offset: parseInteger(req.query.offset, 0)
      })
    });
  } catch (error) {
    next(error);
  }
});

app.post('/api/admin/items/deduplicate', async (req, res, next) => {
  try {
    const result = await deduplicateImages();
    res.json({
      success: true,
      data: { duplicate_count: result.duplicates.length }
    });
  } catch (error) {
    next(error);
  }
});

app.get('/api/admin/items/:id/image', sendStoredItemImage);

// รายชื่อร้าน/ผู้รับ/ธนาคารสำหรับ autocomplete (อ่านอย่างเดียว ผ่าน auth ของ /api/admin ไม่มีเลขบัญชี)
app.get('/api/admin/expense-profile-options', async (req, res, next) => {
  try { res.json({ success: true, data: safeExpenseResponse(await getExpenseProfileOptions()) }); } catch (error) { next(error); }
});

// สถานะข้อมูลค่าใช้จ่าย (อ่านอย่างเดียว ไม่สร้าง profile) — ตรรกะอยู่ใน src/expense-status.js
app.get('/api/admin/expense-status/items', async (req, res, next) => {
  try {
    const ids = String(req.query.ids || '').split(',').map((value) => value.trim()).filter(Boolean);
    if (ids.some((value) => !/^\d+$/.test(value))) return res.status(400).json({ success: false, message: 'รหัสเอกสารไม่ถูกต้อง' });
    const matchIds = String(req.query.match_ids || '').split(',').map(value => value.trim()).filter(Boolean);
    if (matchIds.some(value => !/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) <= 0) || matchIds.length > 400) return res.status(400).json({ success:false, message:'รหัสคู่เอกสารไม่ถูกต้อง' });
    const data = await getExpenseStatusBatch(ids.map(Number), matchIds.map(Number));
    if (data.error) return res.status(400).json({ success: false, message: 'รหัสเอกสารไม่ถูกต้องหรือมากเกินไป', details: { code: data.error } });
    res.json({ success: true, data: data.items, by_match: data.by_match || {} });
  } catch (error) { next(error); }
});

app.get('/api/admin/expense-status/summary', async (req, res, next) => {
  try {
    const data = await getExpenseStatusSummary({ start: String(req.query.start || ''), end: String(req.query.end || ''), sourceId: String(req.query.source_id || '').trim() });
    if (data.error) return res.status(400).json({ success: false, message: 'ช่วงวันที่ไม่ถูกต้องหรือยาวเกินไป', details: { code: data.error } });
    res.json({ success: true, data });
  } catch (error) { next(error); }
});

app.get('/api/admin/items/:id/expense-profile', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!/^\d+$/.test(req.params.id) || !Number.isSafeInteger(id) || id <= 0) return res.status(400).json({ success: false, message: 'รหัสเอกสารไม่ถูกต้อง' });
    const pairRaw = req.query.pair_match_id;
    if (pairRaw !== undefined && (!/^\d+$/.test(String(pairRaw)) || !Number.isSafeInteger(Number(pairRaw)) || Number(pairRaw) <= 0)) return res.status(400).json({success:false,message:'รหัสคู่เอกสารไม่ถูกต้อง'});
    const data = await getExpenseProfile(id, { pairMatchId: pairRaw === undefined ? null : Number(pairRaw) });
    if (data?.pair_scope?.error) return res.status(409).json({success:false,message:'คู่เอกสารเปลี่ยนแล้ว กรุณาเปิดรายการล่าสุด',details:{code:data.pair_scope.error}});
    if (!data) return res.status(404).json({ success: false, message: 'ไม่พบเอกสาร' });
    res.json({ success: true, data });
  } catch (error) { next(error); }
});

app.get('/api/admin/items/:id/order-product-reference', async (req, res, next) => {
  try {
    const id=Number(req.params.id);
    if (!/^\d+$/.test(req.params.id) || !Number.isSafeInteger(id) || id<=0 || typeof req.query.branch!=='string' || req.query.branch.length>200 || req.query.date!==undefined && typeof req.query.date!=='string') return res.status(400).json({success:false,message:'เลือกสาขาและเอกสารให้ถูกต้อง'});
    const profile=await getExpenseProfile(id);
    if(!profile)return res.status(404).json({success:false,message:'ไม่พบเอกสาร'});
    const data=await readOrderProductReference({invoice:profile.invoice_details,branch:req.query.branch,date:req.query.date});
    res.json({success:true,data});
  }catch(error){next(error);}
});

app.put('/api/admin/items/:id/expense-profile', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!/^\d+$/.test(req.params.id) || !Number.isSafeInteger(id) || id <= 0) return res.status(400).json({ success: false, message: 'รหัสเอกสารไม่ถูกต้อง' });
    const data = await updateExpenseProfile({ id, input: req.body, actor: adminActor(req), decisionId: req.decisionId });
    if (data?.error) {
      const status = data.error === 'item_not_found' ? 404 : ['revision_conflict', 'invoice_context_changed', 'item_unavailable', 'pair_revision_conflict', 'pair_membership_changed', 'pair_items_unavailable', 'pair_scope_unsupported'].includes(data.error) ? 409 : 400;
      const message = data.error.startsWith('pair_') ? 'ข้อมูลหรือคู่เอกสารเปลี่ยนแล้ว กรุณาเปิดคู่ล่าสุดเพื่อตรวจร่วมกัน' : data.error === 'revision_conflict' ? 'ข้อมูลเอกสารถูกแก้ไขแล้ว กรุณาโหลดข้อมูลล่าสุดก่อนบันทึก'
        : data.error === 'item_not_found' ? 'ไม่พบเอกสาร' : 'กรุณาตรวจข้อมูล ที่มา และหลักฐานก่อนบันทึก';
      return res.status(status).json({ success: false, message, details: { code: data.error,
        ...(data.field ? { field: data.field } : {}), ...(data.current_revision != null ? { current_revision: data.current_revision } : {}) } });
    }
    res.json({ success: true, data });
  } catch (error) { next(error); }
});

app.get('/api/admin/items/:id/context', async (req, res, next) => {
  try {
    const context = await getItemContext({
      id: req.params.id,
      windowMs: parseInteger(req.query.window_ms, 2 * 60 * 60 * 1000),
      limit: parseInteger(req.query.limit, 80)
    });
    if (!context) {
      return res.status(404).json({ success: false, message: 'Item not found' });
    }
    res.json({ success: true, data: context });
  } catch (error) {
    next(error);
  }
});

app.post('/api/admin/items/:id/request-transfer', async (req, res, next) => {
  try {
    const item = await getItemById(req.params.id);
    if (!item) return res.status(404).json({ success: false, message: 'Bill item not found' });
    if (item.category !== 'bill') {
      return res.status(400).json({ success: false, message: 'Only a bill can request a transfer' });
    }
    if (item.match_status === 'confirmed') {
      return res.status(409).json({ success: false, message: 'บิลนี้ชำระแล้ว' });
    }
    if (req.body?.confirmation !== 'SEND_IMAGE_AND_TEXT' || Number(req.body?.preview_item_id || 0) !== Number(item.id)) {
      return res.status(400).json({ success: false, message: 'กรุณาตรวจตัวอย่างรูป กลุ่ม และข้อความก่อนยืนยันส่ง' });
    }
    if (!item.storage_path || !['image/jpeg', 'image/png'].includes(item.content_type)) {
      return res.status(409).json({ success: false, message: 'รูปบิลนี้ไม่ใช่ JPEG/PNG จึงยังส่งเป็นรูปเข้า LINE ไม่ได้' });
    }
    const text = String(req.body?.text || '').trim().slice(0, 5000);
    if (!text) return res.status(400).json({ success: false, message: 'Message text is required' });

    const imageUrls = transferImageUrl(req, item.id);
    if (String(process.env.LINE_BILL_CAPTURE_PUSH_MOCK || '').trim() !== '1' && !imageUrls.original.startsWith('https://')) {
      return res.status(500).json({ success: false, message: 'ต้องตั้ง LINE_BILL_CAPTURE_PUBLIC_BASE_URL เป็น HTTPS ก่อนส่งรูป' });
    }
    const pushed = await pushLineGroupMessage({
      sourceType: item.source_type,
      sourceId: item.source_id,
      text,
      imageUrl: imageUrls.original,
      previewImageUrl: imageUrls.preview
    });
    const request = await recordLineTransferRequest({
      itemId: item.id,
      sourceType: item.source_type,
      sourceId: item.source_id,
      messageText: text,
      status: pushed?.mock ? 'mock_sent' : 'sent',
      requestedBy: adminActor(req),
      includesImage: true,
      imageItemId: item.id
    });
    res.json({ success: true, data: request, mock: Boolean(pushed?.mock) });
  } catch (error) {
    const item = await getItemById(req.params.id).catch(() => null);
    const text = String(req.body?.text || '').trim().slice(0, 5000);
    if (item && text) {
      await recordLineTransferRequest({
        itemId: item.id,
        sourceType: item.source_type,
        sourceId: item.source_id,
        messageText: text,
        status: 'failed',
        requestedBy: adminActor(req),
        includesImage: true,
        imageItemId: item.id,
        errorMessage: error?.message || String(error)
      }).catch(() => {});
    }
    next(error);
  }
});

app.put('/api/admin/items/:id/category', async (req, res, next) => {
  try {
    const category = normalizeCategory(req.body?.category);
    if (!category) {
      return res.status(400).json({ success: false, message: 'Invalid category' });
    }
    const reason = String(req.body?.reason || '').trim().slice(0, 1000);
    const before = await getItemById(req.params.id);
    if (!before) return res.status(404).json({ success: false, message: 'Item not found' });
    const amountKind = category === 'bill'
      ? 'bill'
      : ['transfer', 'transfer_notice'].includes(category) ? 'slip' : '';
    const requestedAmountText = amountKind === 'bill'
      ? req.body?.bill_total_text
      : amountKind === 'slip' ? req.body?.slip_amount_text : undefined;
    const currentAmount = amountKind === 'bill'
      ? (before.bill_total_value ?? parseMoney(before.bill_total_text))
      : amountKind === 'slip' ? (before.slip_amount_value ?? parseMoney(before.slip_amount_text)) : null;
    const resultingAmount = requestedAmountText === undefined ? Number(currentAmount || 0) : Number(parseMoney(requestedAmountText) || 0);
    if (amountKind && !(resultingAmount > 0)) {
      return res.status(400).json({
        success: false,
        code: 'document_amount_required',
        message: `กรุณาระบุยอด${amountKind === 'bill' ? 'บิล' : 'สลิป'}มากกว่า 0 บาทก่อนเปลี่ยนประเภท`
      });
    }
    const learningRequested = req.body?.ai_learning_approved === true;
    const aiResponse = String(req.body?.learning_response || '').trim().slice(0, 2000);
    if (learningRequested && (!reason || !aiResponse)) {
      return res.status(400).json({ success: false, message: 'ต้องมีเหตุผลและคำตอบยืนยันจาก AI ก่อนบันทึกเป็นตัวอย่าง' });
    }
    let item = await updateItemMetadata({
      id: req.params.id,
      category,
      categoryEditedBy: adminActor(req),
      categoryEditReason: reason,
      billTotalText: amountKind === 'bill' && requestedAmountText !== undefined ? requestedAmountText : undefined,
      billTotalValue: amountKind === 'bill' && requestedAmountText !== undefined ? resultingAmount : undefined,
      slipAmountText: amountKind === 'slip' && requestedAmountText !== undefined ? requestedAmountText : undefined,
      slipAmountValue: amountKind === 'slip' && requestedAmountText !== undefined ? resultingAmount : undefined,
      editedBy: adminActor(req)
    });
    if (item?.error === 'receipt_substitute_unavailable') return res.status(409).json({ success: false, message: 'ใบแทนนี้ยกเลิกแล้ว ไม่สามารถแก้ไขหรือใช้ใหม่ได้', details: { code: item.error } });
    if (!item) {
      return res.status(404).json({ success: false, message: 'Item not found' });
    }
    // เก็บทุกครั้งที่คนแก้ประเภท ไม่ใช่เฉพาะตอนที่พิมพ์เหตุผล
    // เพราะการแก้ที่เกิดบ่อยที่สุดคือกดเปลี่ยนเฉย ๆ ถ้าไม่เก็บก็ไม่ได้เรียนอะไรจากมันเลย
    // (คู่ ประเภทเดิม→ประเภทใหม่ พร้อมรูป เป็นตัวอย่างที่ใช้สอนได้อยู่แล้ว)
    //
    // แต่คนต้องสั่งไม่ให้เก็บได้ ส่ง record_learning:false มาเมื่อรายการนั้นเป็นกรณีเฉพาะกิจ
    // ที่ไม่ควรเอาไปสอน เช่นรูปเสีย รูปซ้ำ หรือแก้ผิดแล้วแก้กลับ
    const recordLearning = req.body?.record_learning !== false;
    const learning = (!recordLearning || before.category === category) ? null : await recordCategoryLearningExample({
      item: before,
      categoryEditedAt: item.category_edited_at,
      originalCategory: before.category,
      correctedCategory: category,
      reason,
      aiResponse: learningRequested ? aiResponse : '',
      approvedBy: adminActor(req)
    });
    let autoMatches = [];
    if (amountKind) {
      autoMatches = await autoMatchAiPairs();
      if (autoMatches.length) item = await getItemById(req.params.id);
    }
    const relatedAutoMatch = autoMatches.find((match) =>
      Number(match.bill_item_id) === Number(item.id) || Number(match.slip_item_id) === Number(item.id)
    );
    res.json({
      success: true,
      data: {
        ...item,
        learning,
        auto_matches: relatedAutoMatch ? 1 : 0,
        auto_match_id: relatedAutoMatch?.id || null,
        auto_match_status: relatedAutoMatch?.status || null,
        auto_match_bill_id: relatedAutoMatch?.bill_item_id || null,
        auto_match_slip_id: relatedAutoMatch?.slip_item_id || null
      }
    });
  } catch (error) {
    next(error);
  }
});

app.post('/api/admin/items/:id/category-learning/review', async (req, res, next) => {
  try {
    const item = await getItemById(req.params.id);
    if (!item) return res.status(404).json({ success: false, message: 'Item not found' });
    const reason = String(req.body?.reason || '').trim().slice(0, 1500);
    if (!reason) return res.status(400).json({ success: false, message: 'กรุณาระบุเหตุผล' });
    // เดิมฝัง 'other' ไว้ตายตัว ทำให้สอน AI ได้เฉพาะตอนกด "ไม่ใช่บิล/สลิป"
    // ทั้งที่การแก้ที่มีค่าที่สุดคือ บิล↔สลิป
    const targetCategory = normalizeCategory(req.body?.target_category) || 'other';
    const result = await reviewCategoryCorrection({ item, reason, targetCategory });
    res.json({ success: true, data: result });
  } catch (error) {
    next(error);
  }
});

app.patch('/api/admin/items/:id', async (req, res, next) => {
  try {
    const category = req.body?.category === undefined ? undefined : normalizeCategory(req.body.category);
    if (req.body?.category !== undefined && !category) {
      return res.status(400).json({ success: false, message: 'Invalid category' });
    }
    const currentItem = await getItemById(req.params.id);
    if (!currentItem) {
      return res.status(404).json({ success: false, message: 'Item not found' });
    }
    const resultingCategory = category || currentItem.category;
    if (req.body?.slip_amount_text !== undefined) {
      const slipAmount = parseMoney(req.body.slip_amount_text);
      if (!['transfer', 'transfer_notice', 'incoming_transfer'].includes(resultingCategory)) {
        return res.status(400).json({ success: false, message: 'แก้ยอดสลิปได้เฉพาะเอกสารการโอน' });
      }
      if (!(Number(slipAmount) > 0)) {
        return res.status(400).json({ success: false, message: 'กรุณาระบุยอดสลิปมากกว่า 0 บาท' });
      }
    }

    let item = await updateItemMetadata({
      id: req.params.id,
      category,
      categoryEditedBy: category === undefined ? undefined : adminActor(req),
      vendorName: req.body?.vendor_name,
      supplierName: req.body?.supplier_name,
      billPurpose: req.body?.bill_purpose,
      billTotalText: req.body?.bill_total_text,
      billTotalValue: req.body?.bill_total_text === undefined ? undefined : parseMoney(req.body.bill_total_text),
      slipAmountText: req.body?.slip_amount_text,
      slipAmountValue: req.body?.slip_amount_text === undefined ? undefined : parseMoney(req.body.slip_amount_text),
      notes: req.body?.notes,
      editedBy: adminActor(req)
    });
    if (item?.error === 'receipt_substitute_unavailable') return res.status(409).json({ success: false, message: 'ใบแทนนี้ยกเลิกแล้ว ไม่สามารถแก้ไขหรือใช้ใหม่ได้', details: { code: item.error } });
    if (!item) {
      return res.status(404).json({ success: false, message: 'Item not found' });
    }
    let autoMatches = [];
    const changedMatchInput = category !== undefined || req.body?.bill_total_text !== undefined || req.body?.slip_amount_text !== undefined;
    if (changedMatchInput && ['bill', 'transfer', 'transfer_notice'].includes(item.category)) {
      autoMatches = await autoMatchAiPairs();
      if (autoMatches.length) item = await getItemById(req.params.id);
    }
    const relatedAutoMatch = autoMatches.find((match) =>
      Number(match.bill_item_id) === Number(item.id) || Number(match.slip_item_id) === Number(item.id)
    );
    res.json({
      success: true,
      data: {
        ...item,
        auto_matches: relatedAutoMatch ? 1 : 0,
        auto_match_id: relatedAutoMatch?.id || null,
        auto_match_status: relatedAutoMatch?.status || null,
        auto_match_bill_id: relatedAutoMatch?.bill_item_id || null,
        auto_match_slip_id: relatedAutoMatch?.slip_item_id || null
      }
    });
  } catch (error) {
    next(error);
  }
});

const cashPaymentErrors = {
  bill_not_found: [404, 'ไม่พบบิล'],
  not_a_bill: [400, 'รายการนี้ไม่ใช่บิล'],
  bill_unavailable: [409, 'บิลถูกลบหรือเป็นรูปซ้ำ'],
  amount_review_required: [409, 'บิลยังติดธงตรวจยอด ต้องเคลียร์ธงก่อน'],
  amount_missing: [400, 'บิลยังไม่มียอดเงิน'],
  cash_payment_exists: [409, 'บิลนี้บันทึกชำระเงินสดแล้ว'],
  cash_payment_not_found: [404, 'ไม่พบรายการชำระเงินสด'],
  active_match_exists: [409, 'บิลนี้มีคู่สลิปอยู่แล้ว ต้องยกเลิกคู่ก่อน'],
  recipient_required: [400, 'ต้องระบุชื่อผู้รับเงิน'],
  note_required: [400, 'ต้องระบุหมายเหตุการจ่ายเงินสด'],
  void_reason_required: [400, 'ต้องระบุเหตุผลที่ยกเลิก'],
  business_date_missing: [400, 'ไม่พบวันที่รอบของบิล']
};

const sendCashPaymentResult = (res, result, successStatus = 200) => {
  if (result?.error) {
    const [status, message] = cashPaymentErrors[result.error] || [400, result.error];
    return res.status(status).json({ success: false, message, data: result });
  }
  return res.status(successStatus).json({ success: true, data: result });
};

app.post('/api/admin/items/:id/cash-payment', async (req, res, next) => {
  try {
    const result = await confirmCashPayment({
      billItemId: req.params.id,
      recipientName: req.body?.recipient_name,
      note: req.body?.note,
      confirmedBy: adminActor(req)
    });
    return sendCashPaymentResult(res, result, 201);
  } catch (error) {
    next(error);
  }
});

app.patch('/api/admin/items/:id/cash-payment', async (req, res, next) => {
  try {
    const result = await updateCashPayment({
      billItemId: req.params.id,
      recipientName: req.body?.recipient_name,
      note: req.body?.note,
      updatedBy: adminActor(req)
    });
    return sendCashPaymentResult(res, result);
  } catch (error) {
    next(error);
  }
});

app.post('/api/admin/items/:id/cash-payment/void', async (req, res, next) => {
  try {
    const result = await voidCashPayment({
      billItemId: req.params.id,
      reason: req.body?.reason,
      voidedBy: adminActor(req)
    });
    return sendCashPaymentResult(res, result);
  } catch (error) {
    next(error);
  }
});

// ซ่อมรายการที่ตกหล่น: คำนวณสถานะจับคู่ใหม่จากแถวจับคู่จริง
// ใช้กับรายการในถัง "ตกหล่น" ที่ปิดรอบไม่ได้แต่ไม่โผล่ในถังงานปกติ
app.post('/api/admin/items/:id/repair-match-state', async (req, res, next) => {
  try {
    const result = await repairItemMatchState(req.params.id);
    if (!result) return res.status(404).json({ success: false, message: 'Item not found' });
    res.json({ success: true, data: result });
  } catch (error) {
    next(error);
  }
});

app.post('/api/admin/items/:id/resolve-flag', async (req, res, next) => {
  try {
    const hasManualAmount = Object.prototype.hasOwnProperty.call(req.body || {}, 'bill_total_text');
    const item = await resolveAmountFlag({
      id: req.params.id,
      useAnnounced: Boolean(req.body?.use_announced),
      billTotalText: hasManualAmount ? req.body.bill_total_text : undefined,
      billTotalValue: hasManualAmount ? parseMoney(req.body.bill_total_text) : undefined,
      resolvedBy: adminActor(req)
    });
    if (!item) {
      return res.status(404).json({ success: false, message: 'Item not found' });
    }
    if (item.error === 'announced_amount_missing') {
      return res.status(400).json({ success: false, message: 'No announced amount is available' });
    }
    if (item.error === 'invalid_bill_total') {
      return res.status(400).json({ success: false, message: 'A valid bill total is required' });
    }
    res.json({ success: true, data: item });
  } catch (error) {
    next(error);
  }
});

// บิลตลาด: ให้คนเลือกยอดโอนที่ใช้จับคู่ (ยอดซื้อ / ยอดที่พิมพ์ในแชท / กรอกเอง) ส่วนต่างเก็บในหมายเหตุบิล
app.post('/api/admin/items/:id/market-transfer', async (req, res, next) => {
  try {
    const mode = String(req.body?.mode || '');
    const item = await setMarketTransferAmount({
      id: req.params.id,
      mode,
      amountValue: mode === 'manual' ? parseMoney(req.body?.amount_text) : undefined,
      resolvedBy: adminActor(req)
    });
    if (!item) return res.status(404).json({ success: false, message: 'Item not found' });
    const errors = {
      not_market_bill: 'รายการนี้ไม่ใช่บิลตลาด',
      invalid_mode: 'ตัวเลือกยอดโอนไม่ถูกต้อง',
      invalid_amount: 'ยอดโอนต้องมากกว่า 0'
    };
    if (item.error) return res.status(400).json({ success: false, message: errors[item.error] || item.error });
    res.json({ success: true, data: item });
  } catch (error) {
    next(error);
  }
});

app.get('/api/admin/items/:id/receipt-substitute-draft', async (req, res, next) => {
  try {
    const item = await getItemById(req.params.id);
    if (!item) return res.status(404).json({ success: false, message: 'Item not found' });
    if (!['transfer', 'transfer_notice'].includes(item.category)) {
      return res.status(400).json({ success: false, message: 'This item is not a transfer slip' });
    }
    if (['pending', 'confirmed', 'manual_review'].includes(item.match_status) && Number(item.matched_item_id || 0)) {
      return res.status(409).json({ success: false, message: 'This slip is already matched' });
    }
    const draft = receiptSubstituteDraft(item);
    if (!draft.amount) {
      return res.status(400).json({ success: false, message: 'The slip amount is missing' });
    }
    res.json({ success: true, data: draft });
  } catch (error) {
    next(error);
  }
});

app.post('/api/admin/reimbursements/:id/review', async (req, res, next) => {
  try {
    const result = await reviewReimbursement({
      reimbursementItemId: req.params.id,
      status: String(req.body?.status || '').trim(),
      evidenceMode: String(req.body?.evidence_mode || '').trim(),
      reviewNote: String(req.body?.review_note || '').trim(),
      reviewedBy: adminActor(req)
    });
    const errors = {
      reimbursement_not_found: [404, 'Reimbursement item not found'],
      advance_not_found: [409, 'Linked advance-payment item not found'],
      invalid_status: [400, 'Invalid reimbursement review status'],
      invalid_evidence_mode: [400, 'Select how this expense is documented'],
      review_note_required: [400, 'A reason is required when no receipt substitute is needed'],
      existing_receipt_not_confirmed: [409, 'Confirm the existing bill or receipt first'],
      receipt_substitute_missing: [409, 'Create and confirm the receipt substitute first']
    };
    if (result?.error) {
      const [status, message] = errors[result.error] || [400, result.error];
      return res.status(status).json({ success: false, message });
    }
    res.json({ success: true, data: result });
  } catch (error) {
    next(error);
  }
});

app.post('/api/admin/items/:id/receipt-substitute/void', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!/^\d+$/.test(req.params.id) || !Number.isSafeInteger(id) || id <= 0) return res.status(400).json({ success: false, message: 'รหัสใบแทนไม่ถูกต้อง' });
    if (typeof req.body?.reason !== 'string' || !req.body.reason.trim() || req.body.reason.length > 1000) return res.status(400).json({ success: false, message: 'กรุณาระบุเหตุผลยกเลิกใบแทน (ไม่เกิน 1,000 ตัวอักษร)', details: { code: 'reason_required' } });
    if (typeof req.body?.expected_updated_at !== 'string' || !req.body.expected_updated_at) return res.status(400).json({ success: false, message: 'กรุณาโหลดข้อมูลใบแทนล่าสุดก่อนยกเลิก', details: { code: 'revision_required' } });
    const result = await voidReceiptSubstitute({ itemId: id, reason: req.body.reason, voidedBy: adminActor(req), expectedUpdatedAt: req.body.expected_updated_at });
    if (result?.error) {
      const errors = {
        item_not_found: [404, 'ไม่พบใบแทน'], not_receipt_substitute: [400, 'รายการนี้ไม่ใช่ใบแทนใบเสร็จรับเงิน'],
        reason_required: [400, 'กรุณาระบุเหตุผลยกเลิก'], revision_conflict: [409, 'รายการถูกแก้ไขแล้ว กรุณาโหลดข้อมูลล่าสุดก่อนยกเลิก'],
        round_closed: [409, 'รอบของใบแทนหรือสลิปปิดแล้ว กรุณาเปิดรอบก่อนยกเลิก'],
        receipt_substitute_group_conflict: [409, 'ใบแทนหรือสลิปอยู่ในชุดหลักฐานอื่น กรุณาตรวจและแยกชุดก่อนยกเลิก'],
        receipt_substitute_source_invalid: [409, 'หลักฐานต้นทางของใบแทนไม่ตรงกัน กรุณาตรวจรายการก่อนยกเลิก']
      };
      const [status, message] = errors[result.error] || [409, 'ไม่สามารถยกเลิกใบแทนนี้ได้ กรุณาโหลดและตรวจข้อมูลล่าสุด'];
      return res.status(status).json({ success: false, message, details: { code: result.error } });
    }
    return res.json({ success: true, data: { item_id: id, source_slip_item_id: result.source_slip_item_id,
      voided: true, idempotent: Boolean(result.idempotent), rejected_match_ids: result.rejected_match_ids || [] } });
  } catch (error) { next(error); }
});

app.post('/api/admin/receipt-substitutes', async (req, res, next) => {
  try {
    const slipItemId = Number(req.body?.slip_item_id || 0);
    const slip = await getItemById(slipItemId);
    if (!slip) return res.status(404).json({ success: false, message: 'Slip not found' });
    const draft = receiptSubstituteDraft(slip);
    const result = await createReceiptSubstitute({
      slipItemId,
      documentDate: normalizeDate(req.body?.document_date) || draft.document_date,
      payerName: 'บริษัท โซลาว จำกัด',
      payeeName: String(req.body?.payee_name || draft.payee_name || '').trim().slice(0, 300),
      payeeAccount: String(req.body?.payee_account || draft.payee_account || '').trim().slice(0, 100),
      description: String(req.body?.description || '').trim().slice(0, 1000),
      createdBy: adminActor(req)
    });
    const errors = {
      slip_not_found: [404, 'Slip not found'],
      not_a_slip: [400, 'This item is not a transfer slip'],
      slip_unavailable: [409, 'This slip is unavailable'],
      slip_already_matched: [409, 'This slip is already matched'],
      slip_amount_missing: [400, 'The slip amount is missing'],
      payee_required: [400, 'Payee name is required'],
      description_required: [400, 'Expense description is required'],
      receipt_substitute_conflict: [409, 'มีใบแทนเดิมแล้ว ข้อมูลที่กรอกต่างจากเอกสารเดิม จึงยังไม่บันทึกหรือยืนยัน เปิดใบแทนเดิมเพื่อตรวจและแก้ไขก่อน'],
      receipt_substitute_unavailable: [409, 'ใบแทนเดิมถูกเปลี่ยนประเภทหรือใช้งานไม่ได้ เปิดเอกสารเดิมเพื่อตรวจประเภทก่อน'],
      receipt_substitute_review_required: [409, 'ใบแทนเดิมยังไม่ได้ยืนยันคู่ เปิดเอกสารเดิมเพื่อตรวจและยืนยันด้วยตนเอง']
    };
    if (result?.error) {
      const [status, message] = errors[result.error] || [400, result.error];
      return res.status(status).json({ success: false, message, data: result });
    }
    res.status(result.created ? 201 : 200).json({
      success: true,
      data: { item: result.item, match: result.match, created: result.created, idempotent: Boolean(result.idempotent) }
    });
  } catch (error) {
    next(error);
  }
});

app.post('/api/admin/matches', async (req, res, next) => {
  try {
    const billItemId = Number(req.body?.bill_item_id || 0);
    const slipItemId = Number(req.body?.slip_item_id || 0);
    const status = String(req.body?.status || 'pending').trim();
    if (!billItemId || !slipItemId) {
      return res.status(400).json({ success: false, message: 'bill_item_id and slip_item_id are required' });
    }
    if (!['pending', 'confirmed', 'rejected'].includes(status)) {
      return res.status(400).json({ success: false, message: 'Invalid match status' });
    }
    const reviewNote = String(req.body?.review_note || '').trim().slice(0, 2000);
    const aiLearningApproved = req.body?.ai_learning_approved === true;
    if (aiLearningApproved && !reviewNote) {
      return res.status(400).json({ success: false, message: 'A review note is required for AI learning' });
    }
    const match = await setItemMatch({
      billItemId,
      slipItemId,
      score: Number(req.body?.score || 0),
      status,
      reasons: Array.isArray(req.body?.reasons) ? req.body.reasons.slice(0, 20) : [],
      createdBy: adminActor(req),
      reviewNote,
      aiLearningApproved,
      replaceExisting: req.body?.replace_existing === true
    });
    const matchErrors = {
      same_item: [400, 'บิลและสลิปต้องเป็นคนละรูป'],
      invalid_status: [400, 'สถานะคู่ไม่ถูกต้อง'],
      invalid_bill: [400, 'รายการฝั่งบิลไม่ใช่บิล'],
      invalid_slip: [400, 'รายการฝั่งสลิปไม่ใช่สลิป'],
      amount_missing: [400, 'บิลหรือสลิปยังไม่มียอดเงิน'],
      item_unavailable: [409, 'เอกสารถูกลบหรือเป็นรูปซ้ำ'],
      amount_review_required: [409, 'รายการนี้มีธงตรวจยอด ต้องเคลียร์ธงก่อนยืนยัน'],
      amount_mismatch: [409, 'ยอดบิลและสลิปยังไม่ตรงกัน'],
      cash_payment_conflict: [409, 'บิลนี้ชำระเงินสดแล้ว ต้องยกเลิกเงินสดก่อน'],
      document_already_used: [409, 'บิลหรือสลิปนี้ถูกใช้ในธุรกรรมอื่นแล้ว กรุณาใช้คำสั่งเปลี่ยนคู่เพื่อยืนยันยกเลิกคู่เดิม'],
    };
    if (match?.error) {
      const [code, message] = matchErrors[match.error] || [400, match.error];
      return res.status(code).json({ success: false, message, data: match });
    }
    if (!match) {
      return res.status(404).json({ success: false, message: 'Bill or slip item not found' });
    }
    res.json({ success: true, data: match });
  } catch (error) {
    next(error);
  }
});

app.post('/api/admin/matches/:id/learning-feedback', async (req, res, next) => {
  try {
    const result = await recordMatchLearningFeedback({
      matchId: req.params.id,
      reviewNote: req.body?.review_note,
      approvedBy: adminActor(req)
    });
    const errors = {
      match_not_found: [404, 'ไม่พบคู่เอกสารนี้'],
      match_not_confirmed: [409, 'สอนได้เฉพาะคู่ที่คนยืนยันแล้ว'],
      review_note_required: [400, 'กรุณาระบุว่าเหตุผลหรือลำดับของ AI ผิดอย่างไร']
    };
    if (result?.error) {
      const [status, message] = errors[result.error] || [400, result.error];
      return res.status(status).json({ success: false, message });
    }
    res.json({ success: true, data: result });
  } catch (error) {
    next(error);
  }
});

app.post('/api/admin/match-groups', async (req, res, next) => {
  try {
    const status = String(req.body?.status || 'pending').trim();
    const result = await setItemMatchGroup({
      reviewNote: String(req.body?.review_note || '').trim().slice(0, 2000),
      billItemIds: Array.isArray(req.body?.bill_item_ids) ? req.body.bill_item_ids : [],
      slipItemIds: Array.isArray(req.body?.slip_item_ids) ? req.body.slip_item_ids : [],
      status,
      reasons: Array.isArray(req.body?.reasons) ? req.body.reasons.slice(0, 20) : [],
      createdBy: adminActor(req),
      replaceExisting: req.body?.replace_existing === true
    });
    const errors = {
      members_required: [400, 'ต้องเลือกบิลและสลิปอย่างน้อยฝั่งละ 1 รายการ'],
      invalid_status: [400, 'Invalid match status'],
      item_not_found: [404, 'ไม่พบเอกสารที่เลือก'],
      invalid_bill: [400, 'รายการฝั่งบิลมีเอกสารที่ไม่ใช่บิล'],
      invalid_slip: [400, 'รายการฝั่งสลิปมีเอกสารที่ไม่ใช่สลิป'],
      amount_missing: [400, 'บิลหรือสลิปที่เลือกยังไม่มียอดเงิน'],
      item_unavailable: [409, 'มีเอกสารที่ถูกลบหรือเป็นรูปซ้ำ'],
      amount_review_required: [409, 'มีรายการติดธงตรวจยอด ต้องเคลียร์ธงก่อนยืนยัน'],
      amount_mismatch: [409, 'ยอดรวมบิลและยอดรวมสลิปยังไม่ตรงกัน'],
      cash_payment_conflict: [409, 'มีบิลที่ชำระเงินสดแล้ว ต้องยกเลิกเงินสดก่อน'],
      document_already_used: [409, 'มีบิลหรือสลิปที่อยู่ในธุรกรรมอื่นแล้ว กรุณายืนยันจัดชุดใหม่ก่อน']
    };
    if (result?.error) {
      const [code, message] = errors[result.error] || [400, result.error];
      return res.status(code).json({ success: false, message, data: result });
    }
    res.json({ success: true, data: result });
  } catch (error) {
    next(error);
  }
});

app.post('/api/admin/items/:id/split-batch-payment', async (req, res, next) => {
  try {
    const result = await splitBatchPaymentSummary({
      parentItemId: Number(req.params.id || 0),
      lines: Array.isArray(req.body?.lines) ? req.body.lines : [],
      createdBy: adminActor(req)
    });
    const errors = {
      item_not_found: [404, 'ไม่พบรูปใบสรุป'],
      item_unavailable: [409, 'รูปถูกลบหรือเป็นรูปซ้ำ'],
      lines_required: [400, 'ต้องมีรายการอย่างน้อยหนึ่งแถว'],
      amount_required: [400, 'รายการที่ต้องจ่ายต้องระบุยอดเงิน'],
      already_split: [409, 'ใบสรุปนี้ถูกแยกเป็นรายการแล้ว']
    };
    if (result?.error) {
      const [code, message] = errors[result.error] || [400, result.error];
      return res.status(code).json({ success: false, message, data: result });
    }
    res.status(201).json({ success: true, data: result });
  } catch (error) {
    next(error);
  }
});

app.get('/', (req, res) => {
  res.redirect('/admin');
});

app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: 'Route not found'
  });
});

app.use((error, req, res, next) => {
  if (error instanceof ExternalRunnerError) {
    return res.status(error.status).json({ success: false, error: error.code, message: error.message });
  }
  console.error('[LINE CAPTURE] request failed:', error?.message || error);
  const status = error?.type === 'entity.too.large' || error?.status === 413 ? 413 : 500;
  res.status(status).json({
    success: false,
    message: status === 413 ? 'Request body is too large' : 'Internal server error'
  });
});

await initDatabase();
const semanticDuplicates = await markSemanticDuplicateBills();
if (semanticDuplicates.length) {
  console.warn(`[LINE CAPTURE] marked ${semanticDuplicates.length} semantic duplicate document(s) before serving`);
}
// บิลที่ไม่มียอดต้องอยู่ใน needs_amount เสมอ ไม่ใช่ unmatched
// เดิมงานนี้ทำเฉพาะตอนกดปุ่ม "จัดคู่ใหม่" ข้อมูลที่ sync เข้ามาหรือของเก่า
// จึงค้างอยู่ถัง "บิลไม่เข้าคู่" ซึ่งไม่มีทางจับคู่ได้เพราะไม่มียอดให้เทียบ
const strayNeedsAmount = await clearNeedsAmountOnNonBills();
if (strayNeedsAmount) {
  console.warn(`[LINE CAPTURE] cleared needs_amount from ${strayNeedsAmount} non-bill item(s)`);
}
const billsMissingAmount = await markBillsMissingAmount();
if (billsMissingAmount) {
  console.warn(`[LINE CAPTURE] moved ${billsMissingAmount} bill(s) without an amount to needs_amount`);
}
app.listen(PORT, HOST, () => {
  console.log(`LINE bill capture service running on http://${HOST}:${PORT}`);
  console.log(`Data dir: ${getDataDir()}`);
});
startAiWorker();
setTimeout(() => {
  recoverPendingImageDownloads().catch((error) => {
    console.error('[LINE CAPTURE] startup image recovery failed:', error?.message || error);
  });
}, 1000).unref();
setInterval(() => {
  recoverPendingImageDownloads().catch((error) => {
    console.error('[LINE CAPTURE] scheduled image recovery failed:', error?.message || error);
  });
}, 60 * 1000).unref();
