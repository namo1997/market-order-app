import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { decryptPdfBuffer } from './domain/bankInbox.js';
import { findEtaxXmlInPdf, ktcAccountSuffix, ktcEtaxPayload, parseKtcEtaxXml } from './domain/ktcEtax.js';

// KTC's tax invoice is evidence of the card fee only. It never changes cashier,
// bank or fee amounts: the Krungthai settlement keeps doing that, and the
// receipt screen compares the two.
export const KTC_ETAX_PROVIDER = 'KTC_ETAX';
const RELINK_DAYS = 120;

const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex');
const parsePayload = (value) => {
  if (value && typeof value === 'object') return value;
  try { return JSON.parse(value || '{}'); } catch { return {}; }
};

const ktcAccountForSuffix = async (connection, suffix) => {
  if (!suffix) return null;
  const [rows] = await connection.query(
    `SELECT DISTINCT ra.id, ra.branch_id
     FROM receiving_accounts ra
     JOIN receiving_account_channels rac ON rac.receiving_account_id = ra.id
     JOIN payment_channels pc ON pc.id = rac.payment_channel_id AND pc.code = 'CREDIT_CARD_KTC'
     WHERE ra.is_active = TRUE AND ra.branch_id IS NOT NULL AND ra.account_number LIKE ?`,
    [`%${suffix}`]
  );
  return rows.length === 1 ? rows[0] : null;
};

const ktcLineFor = async (connection, { branchId, issueDate }) => {
  const [rows] = await connection.query(
    `SELECT dr.id AS receipt_id, drl.id AS receipt_line_id
     FROM daily_receipts dr
     JOIN daily_receipt_lines drl ON drl.receipt_id = dr.id
     JOIN payment_channels pc ON pc.id = drl.payment_channel_id AND pc.code = 'CREDIT_CARD_KTC'
     WHERE dr.branch_id = ? AND dr.receipt_date = ?`,
    [branchId, issueDate]
  );
  return rows.length === 1 ? rows[0] : null;
};

const attachInvoice = async (connection, { uploadRoot, receiptId, originalName, documentId, pdf }) => {
  const name = `ใบกำกับภาษี KTC - ${originalName}`;
  const [existing] = await connection.query(
    'SELECT id FROM attachments WHERE receipt_id = ? AND original_name = ? LIMIT 1',
    [receiptId, name]
  );
  if (existing[0]) return existing[0].id;
  // stored_path is NOT NULL; point it at a file that does not exist so every
  // download serves the unlocked BLOB instead of a password-protected copy.
  const virtualPath = path.join(uploadRoot, '.unlocked', `${sha256(`ktc-etax:${documentId}`)}.pdf`);
  const [result] = await connection.query(
    `INSERT INTO attachments
      (receipt_id, attachment_type, original_name, stored_path, document_path, mime_type, document_mime_type,
       size_bytes, document_size_bytes, file_data, document_data, document_status)
     VALUES (?, 'other', ?, ?, ?, 'application/pdf', 'application/pdf', ?, ?, ?, ?, 'ready')`,
    [receiptId, name, virtualPath, virtualPath, pdf.length, pdf.length, pdf, pdf]
  );
  return result.insertId;
};

const linkInvoice = async (connection, { uploadRoot, payload, originalName, getPdf }) => {
  if (payload.kind !== 'MDR') return null;
  const account = await ktcAccountForSuffix(connection, payload.account_suffix);
  if (!account) return null;
  const line = await ktcLineFor(connection, { branchId: account.branch_id, issueDate: payload.issue_date });
  if (!line) return null;
  const attachmentId = await attachInvoice(connection, {
    uploadRoot, receiptId: line.receipt_id, originalName, documentId: payload.document_id, pdf: await getPdf()
  });
  return { ...line, attachment_id: attachmentId };
};

/**
 * Invoices can arrive before the cashier submits that day. Retry recent
 * unlinked MDR invoices whenever another KTC invoice is imported.
 */
export const linkPendingKtcEtaxInvoices = async (connection, { uploadRoot, password, decryptPdf = decryptPdfBuffer, excludeImportId = null }) => {
  const [rows] = await connection.query(
    `SELECT bit.id, bit.inbox_import_id, bit.raw_payload, bi.file_data, bi.original_name
     FROM bank_inbox_transactions bit
     JOIN bank_inbox_imports bi ON bi.id = bit.inbox_import_id
     WHERE bi.provider = 'KTC_ETAX' AND bit.auto_match_status = 'PENDING' AND bit.receipt_line_id IS NULL
       AND bit.transaction_date >= DATE_SUB(CURDATE(), INTERVAL ${RELINK_DAYS} DAY)
       AND bi.id <> ?
     ORDER BY bit.id ASC
     LIMIT 50
     FOR UPDATE`,
    [excludeImportId || 0]
  );
  const linked = [];
  for (const row of rows) {
    const payload = parsePayload(row.raw_payload);
    if (!row.file_data) continue;
    let link;
    try {
      link = await linkInvoice(connection, {
        uploadRoot, payload, originalName: row.original_name,
        getPdf: () => decryptPdf({ buffer: row.file_data, password })
      });
    } catch (error) {
      // An old file that no longer opens must not block today's invoice.
      console.error('Unable to link pending KTC e-Tax invoice', { inboxImportId: row.inbox_import_id, error: error.message });
      continue;
    }
    if (!link) continue;
    await connection.query(
      "UPDATE bank_inbox_transactions SET receipt_line_id = ?, auto_match_status = 'LINKED' WHERE id = ?",
      [link.receipt_line_id, row.id]
    );
    await connection.query("UPDATE bank_inbox_imports SET status = 'AUTO_LINKED' WHERE id = ?", [row.inbox_import_id]);
    linked.push({ inbox_import_id: row.inbox_import_id, receipt_line_id: link.receipt_line_id, attachment_id: link.attachment_id });
  }
  return linked;
};

/** Serialize imports of the same tax invoice and keep the pool clean. */
const withInvoiceLock = async (pool, documentId, work) => {
  const connection = await pool.getConnection();
  const lockName = `ktc-etax:${sha256(documentId).slice(0, 48)}`;
  let locked = false;
  let transactionStarted = false;
  let reusable = true;
  try {
    const [lockRows] = await connection.query('SELECT GET_LOCK(?, 5) AS acquired', [lockName]);
    locked = Number(lockRows[0]?.acquired) === 1;
    if (!locked) throw Object.assign(new Error('ใบกำกับภาษี KTC นี้กำลังนำเข้า โปรดลองใหม่'), { statusCode: 503 });
    return await work(connection, {
      begin: async () => { await connection.beginTransaction(); transactionStarted = true; },
      commit: async () => { await connection.commit(); transactionStarted = false; }
    });
  } catch (error) {
    if (transactionStarted) {
      try { await connection.rollback(); } catch { reusable = false; }
    }
    throw error;
  } finally {
    if (locked && reusable) {
      try {
        const [rows] = await connection.query('SELECT RELEASE_LOCK(?) AS released', [lockName]);
        if (Number(rows[0]?.released) !== 1) reusable = false;
      } catch {
        reusable = false;
      }
    }
    if (reusable) connection.release();
    else connection.destroy();
  }
};

export const createKtcEtaxInboxImportHandler = ({ getPool, logAudit, password, uploadRoot, decryptPdf = decryptPdfBuffer }) => async (req, res) => {
  const removeUpload = () => (req.file?.path ? fs.promises.unlink(req.file.path).catch(() => {}) : Promise.resolve());
  if (!req.file || !/\.pdf$/i.test(String(req.file.originalname || ''))) {
    await removeUpload();
    return res.status(400).json({ success: false, message: 'กรุณาแนบใบกำกับภาษี KTC รูปแบบ PDF' });
  }
  const messageId = String(req.body.message_id || '').trim();
  if (!messageId || messageId.length > 160) {
    await removeUpload();
    return res.status(400).json({ success: false, message: 'message_id จาก Gmail ไม่ถูกต้อง' });
  }
  if (!password) {
    await removeUpload();
    return res.status(503).json({ success: false, message: 'ยังไม่ได้ตั้งรหัสเปิดใบกำกับภาษี KTC (CASHFLOW_KTC_ETAX_PASSWORD)' });
  }

  const original = await fs.promises.readFile(req.file.path);
  const checksum = sha256(original);
  let pdf;
  let invoice;
  try {
    pdf = await decryptPdf({ buffer: original, password });
    invoice = parseKtcEtaxXml(findEtaxXmlInPdf(pdf), { expectedBuyerTaxId: /^\d{13}$/.test(password) ? password : '' });
  } catch (error) {
    await removeUpload();
    throw error;
  }
  const originalName = path.basename(String(req.file.originalname));
  const subject = String(req.body.subject || '').trim() || null;
  const payload = ktcEtaxPayload(invoice, { fileName: originalName, accountSuffix: ktcAccountSuffix(originalName, subject) });
  const sourceKey = `ktc-etax:${invoice.documentId}`;

  const result = await withInvoiceLock(getPool(), invoice.documentId, async (connection, tx) => {
    const [existing] = await connection.query(
      `SELECT id, status, transaction_count, total_amount FROM bank_inbox_imports
       WHERE provider = 'KTC_ETAX' AND (source_message_id = ? OR archive_checksum = ?) LIMIT 1`,
      [sourceKey, checksum]
    );
    if (existing[0]) return { duplicate: true, data: existing[0] };

    await tx.begin();
    const [importResult] = await connection.query(
      `INSERT INTO bank_inbox_imports
        (provider, source_message_id, source_date, sender_email, subject, original_name, stored_path, mime_type,
         archive_checksum, file_data, file_count, transaction_count, total_amount, status)
       VALUES ('KTC_ETAX', ?, ?, ?, ?, ?, ?, 'application/pdf', ?, ?, 1, 1, ?, 'PENDING_REVIEW')`,
      [sourceKey, invoice.issueDate, String(req.body.sender_email || '').trim() || null, subject,
        originalName, req.file.path, checksum, original, invoice.grandTotal]
    );
    const inboxImportId = importResult.insertId;
    const link = await linkInvoice(connection, { uploadRoot, payload, originalName, getPdf: async () => pdf });
    const matchStatus = link ? 'LINKED' : invoice.kind === 'MDR' ? 'PENDING' : 'RECORDED';
    const status = link ? 'AUTO_LINKED' : invoice.kind === 'MDR' ? 'PENDING_REVIEW' : 'PROCESSED';
    await connection.query(
      `INSERT INTO bank_inbox_transactions
        (inbox_import_id, receipt_line_id, auto_match_status, source_file_name, transaction_date, description,
         reference_no, amount, unique_hash, raw_payload)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [inboxImportId, link?.receipt_line_id || null, matchStatus, originalName, invoice.issueDate,
        `KTC e-Tax ${invoice.kind}`, invoice.documentId, invoice.grandTotal, sha256(sourceKey), JSON.stringify(payload)]
    );
    await connection.query('UPDATE bank_inbox_imports SET status = ? WHERE id = ?', [status, inboxImportId]);
    const relinked = await linkPendingKtcEtaxInvoices(connection, { uploadRoot, password, decryptPdf, excludeImportId: inboxImportId });
    await logAudit({
      connection,
      entityType: 'bank_inbox_import',
      entityId: inboxImportId,
      action: 'import_ktc_etax_gmail_pdf',
      afterPayload: {
        message_id: messageId, checksum, ...payload,
        receipt_line_id: link?.receipt_line_id || null, attachment_id: link?.attachment_id || null, relinked
      }
    });
    await tx.commit();
    return {
      duplicate: false,
      data: {
        id: inboxImportId, status, document_id: invoice.documentId, kind: invoice.kind, issue_date: invoice.issueDate,
        grand_total: invoice.grandTotal, receipt_line_id: link?.receipt_line_id || null, relinked_count: relinked.length
      }
    };
  });
  if (result.duplicate) await removeUpload();
  res.status(result.duplicate ? 200 : 201).json({ success: true, duplicate: result.duplicate, data: result.data });
};
