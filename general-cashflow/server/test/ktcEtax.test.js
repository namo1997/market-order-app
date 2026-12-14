import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { test } from 'node:test';
import { findEtaxXmlInPdf, ktcAccountSuffix, parseKtcEtaxXml } from '../src/domain/ktcEtax.js';
import { createKtcEtaxInboxImportHandler } from '../src/ktcEtaxInbox.js';

// Shape of KTC's real ETDA XML (Dec 2026); buyer IDs are fixture values.
const BUYER_TAX_ID = '1234567890123';
const etaxXml = ({ id = 'TS5-2026-12-12-001295', date = '2026-12-12', basis = '29.18', vat = '2.04', total = '31.22',
  product = 'ค่าบริการ Merchant Discount Rate (MDR)', seller = '010754500011000000', buyer = `${BUYER_TAX_ID}00000`, type = 'T03' } = {}) => `<?xml version="1.0" encoding="UTF-8"?>
<rsm:TaxInvoice_CrossIndustryInvoice xmlns:rsm="urn:etda:uncefact:data:standard:TaxInvoice_CrossIndustryInvoice:2" xmlns:ram="urn:etda:uncefact:data:standard:TaxInvoice_ReusableAggregateBusinessInformationEntity:2">
<rsm:ExchangedDocumentContext><ram:GuidelineSpecifiedDocumentContextParameter><ram:ID>ER3-2560</ram:ID></ram:GuidelineSpecifiedDocumentContextParameter></rsm:ExchangedDocumentContext>
<rsm:ExchangedDocument><ram:ID>${id}</ram:ID><ram:Name>ใบเสร็จรับเงิน/ใบกำกับภาษี</ram:Name><ram:TypeCode>${type}</ram:TypeCode><ram:IssueDateTime>${date}T00:00:00.000+07:00</ram:IssueDateTime></rsm:ExchangedDocument>
<rsm:SupplyChainTradeTransaction>
<ram:ApplicableHeaderTradeAgreement>
<ram:SellerTradeParty><ram:Name>บริษัท บัตรกรุงไทย จำกัด (มหาชน)</ram:Name><ram:SpecifiedTaxRegistration><ram:ID>${seller}</ram:ID></ram:SpecifiedTaxRegistration></ram:SellerTradeParty>
<ram:BuyerTradeParty><ram:ID>000009990000001</ram:ID><ram:Name>บจก.ทดสอบ &amp; ลูก</ram:Name><ram:SpecifiedTaxRegistration><ram:ID>${buyer}</ram:ID></ram:SpecifiedTaxRegistration><ram:PostalTradeAddress><ram:PostcodeCode>50200</ram:PostcodeCode></ram:PostalTradeAddress></ram:BuyerTradeParty>
</ram:ApplicableHeaderTradeAgreement>
<ram:ApplicableHeaderTradeSettlement><ram:InvoiceCurrencyCode>THB</ram:InvoiceCurrencyCode>
<ram:ApplicableTradeTax><ram:TypeCode>VAT</ram:TypeCode><ram:CalculatedRate>7</ram:CalculatedRate><ram:BasisAmount>${basis}</ram:BasisAmount><ram:CalculatedAmount>${vat}</ram:CalculatedAmount></ram:ApplicableTradeTax>
<ram:SpecifiedTradeSettlementHeaderMonetarySummation><ram:LineTotalAmount>${basis}</ram:LineTotalAmount><ram:TaxBasisTotalAmount>${basis}</ram:TaxBasisTotalAmount><ram:TaxTotalAmount>${vat}</ram:TaxTotalAmount><ram:GrandTotalAmount>${total}</ram:GrandTotalAmount></ram:SpecifiedTradeSettlementHeaderMonetarySummation>
</ram:ApplicableHeaderTradeSettlement>
<ram:IncludedSupplyChainTradeLineItem><ram:AssociatedDocumentLineDocument><ram:LineID>1</ram:LineID></ram:AssociatedDocumentLineDocument><ram:SpecifiedTradeProduct><ram:Name>${product}</ram:Name></ram:SpecifiedTradeProduct>
<ram:SpecifiedLineTradeSettlement><ram:SpecifiedTradeSettlementLineMonetarySummation><ram:TaxTotalAmount>${vat}</ram:TaxTotalAmount><ram:NetLineTotalAmount>${basis}</ram:NetLineTotalAmount><ram:NetIncludingTaxesLineTotalAmount>${total}</ram:NetIncludingTaxesLineTotalAmount></ram:SpecifiedTradeSettlementLineMonetarySummation></ram:SpecifiedLineTradeSettlement>
</ram:IncludedSupplyChainTradeLineItem>
</rsm:SupplyChainTradeTransaction>
</rsm:TaxInvoice_CrossIndustryInvoice>`;

// Minimal decrypted PDF/A-3 with the XML embedded as a Flate stream.
const pdfWith = (xml, { indirectLength = false } = {}) => {
  const body = zlib.deflateSync(Buffer.from(xml, 'utf8'));
  const length = indirectLength ? '9 0 R' : String(body.length);
  return Buffer.concat([
    Buffer.from('%PDF-1.7\n1 0 obj\n<< /Type /Catalog /AF [7 0 R] >>\nendobj\n'),
    Buffer.from('4 0 obj\n<< /Length 6 >>\nstream\nq Q 1 \nendstream\nendobj\n'),
    Buffer.from('7 0 obj\n<< /Type /Filespec /EF 8 0 R /AFRelationship /Data >>\nendobj\n'),
    Buffer.from(`17 0 obj\n<< /Type /EmbeddedFile /Subtype /text#2Fxml /Params << /Size ${Buffer.byteLength(xml)} >> /Filter /FlateDecode /Length ${length} >>\nstream\n`),
    body,
    Buffer.from(`\nendstream\nendobj\n9 0 obj\n${body.length}\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n`)
  ]);
};

test('reads the embedded ETDA XML from a decrypted KTC PDF, with direct or indirect stream length', () => {
  const xml = etaxXml();
  assert.equal(findEtaxXmlInPdf(pdfWith(xml)), xml);
  assert.equal(findEtaxXmlInPdf(pdfWith(xml, { indirectLength: true })), xml);
});

test('refuses a PDF that is still encrypted or has no tax invoice XML', () => {
  const locked = Buffer.from('%PDF-1.5\n1 0 obj\n<< >>\nendobj\ntrailer\n<< /Encrypt 41 0 R >>\n%%EOF');
  assert.throws(() => findEtaxXmlInPdf(locked), (error) => error.statusCode === 422 && /ติดรหัส/.test(error.message));
  assert.throws(() => findEtaxXmlInPdf(pdfWith('<note>not an invoice</note>')), /ไม่พบข้อมูล XML/);
  assert.throws(() => findEtaxXmlInPdf(Buffer.from('PK zip')), /ไม่ใช่ PDF/);
});

test('parses the MDR fee invoice amounts, date, document number and kind', () => {
  const invoice = parseKtcEtaxXml(etaxXml(), { expectedBuyerTaxId: BUYER_TAX_ID });
  assert.equal(invoice.documentId, 'TS5-2026-12-12-001295');
  assert.equal(invoice.issueDate, '2026-12-12');
  assert.equal(invoice.typeCode, 'T03');
  assert.equal(invoice.kind, 'MDR');
  assert.equal(invoice.basisAmount, 29.18);
  assert.equal(invoice.vatAmount, 2.04);
  assert.equal(invoice.grandTotal, 31.22);
  assert.equal(invoice.vatRate, 7);
  assert.equal(invoice.buyerMerchantId, '000009990000001');
  assert.equal(invoice.buyerMatchesCompany, true);
  assert.deepEqual(invoice.lines, [{ name: 'ค่าบริการ Merchant Discount Rate (MDR)', basis_amount: 29.18, vat_amount: 2.04, total_amount: 31.22 }]);
});

test('recognises the monthly EDC rental invoice', () => {
  const invoice = parseKtcEtaxXml(etaxXml({ id: 'TE261103936', basis: '300.00', vat: '21.00', total: '321.00', product: 'ค่าบริการเครื่อง EDC' }));
  assert.equal(invoice.kind, 'EDC');
  assert.equal(invoice.grandTotal, 321);
  assert.equal(invoice.buyerMatchesCompany, false);
});

test('refuses invoices from another seller, to another buyer, of another type, or that do not add up', () => {
  assert.throws(() => parseKtcEtaxXml(etaxXml({ seller: '010555500000100000' })), /ไม่ใช่ KTC/);
  assert.throws(() => parseKtcEtaxXml(etaxXml({ buyer: '999999999999900000' }), { expectedBuyerTaxId: BUYER_TAX_ID }), /ไม่ได้ออกให้บริษัทนี้/);
  assert.throws(() => parseKtcEtaxXml(etaxXml({ type: '81' })), /ยังไม่รองรับ/);
  assert.throws(() => parseKtcEtaxXml(etaxXml({ total: '31.23' })), /ไม่เท่ากับฐานภาษีบวก VAT/);
  assert.throws(() => parseKtcEtaxXml(etaxXml({ date: '2026-13-40' })), /วันที่/);
  assert.throws(() => parseKtcEtaxXml(etaxXml({ basis: '29.1x' })), /จำนวนเงิน/);
  assert.throws(() => parseKtcEtaxXml('<Invoice/>'), /ไม่ใช่ XML/);
});

test('finds the settlement account suffix from the KTC file name or subject', () => {
  assert.equal(ktcAccountSuffix('TIV_MDR_x2439_261212.pdf'), '2439');
  assert.equal(ktcAccountSuffix('file.pdf', 'e-Tax Invoice for HELLO SOLAO (x2439) Date : 12/12/2569'), '2439');
  assert.equal(ktcAccountSuffix('TIV_MDR_261212.pdf', 'no suffix'), null);
});

// ---- import handler -------------------------------------------------------

const fakePool = ({ existing = null, accounts = [{ id: 9, branch_id: 1 }], lines = [{ receipt_id: 334, receipt_line_id: 5502 }], pending = [] } = {}) => {
  const calls = [];
  const connection = {
    async query(sql, params = []) {
      calls.push([sql.replace(/\s+/g, ' ').trim(), params]);
      if (sql.includes('GET_LOCK')) return [[{ acquired: 1 }]];
      if (sql.includes('RELEASE_LOCK')) return [[{ released: 1 }]];
      if (sql.includes('SELECT id, status, transaction_count')) return [existing ? [existing] : []];
      if (sql.includes('INSERT INTO bank_inbox_imports')) return [{ insertId: 77 }];
      if (sql.includes('FROM receiving_accounts')) return [accounts];
      if (sql.includes('FROM daily_receipts dr')) return [lines];
      if (sql.includes('SELECT id FROM attachments')) return [[]];
      if (sql.includes('INSERT INTO attachments')) return [{ insertId: 501 }];
      if (sql.includes('FROM bank_inbox_transactions bit')) return [pending];
      return [{ affectedRows: 1 }];
    },
    async beginTransaction() { calls.push(['begin']); },
    async commit() { calls.push(['commit']); },
    async rollback() { calls.push(['rollback']); },
    release() { calls.push(['release']); },
    destroy() { calls.push(['destroy']); }
  };
  return { pool: { getConnection: async () => connection }, calls };
};

const tempUpload = (contents = 'encrypted-original') => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ktc-etax-test-'));
  const file = path.join(dir, 'upload.bin');
  fs.writeFileSync(file, contents);
  return file;
};

const run = async (handler, { file = tempUpload(), name = 'TIV_MDR_x2439_261212.pdf', body = { message_id: 'gmail-1', subject: 'e-Tax Invoice for HELLO SOLAO (x2439) Date : 12/12/2569' } } = {}) => {
  const res = { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(data) { this.body = data; return this; } };
  await handler({ file: { path: file, originalname: name }, body }, res);
  return res;
};

const handlerFor = (fake, { xml = etaxXml(), password = BUYER_TAX_ID, audits = [] } = {}) => createKtcEtaxInboxImportHandler({
  getPool: () => fake.pool,
  logAudit: async (entry) => { audits.push(entry); },
  password,
  uploadRoot: '/app/server/uploads',
  decryptPdf: async ({ buffer, password: used }) => {
    assert.equal(used, password);
    assert.equal(buffer.toString(), 'encrypted-original');
    return pdfWith(xml);
  }
});

test('imports an MDR invoice, attaches the unlocked PDF to that day\'s KTC sale and leaves money untouched', async () => {
  const fake = fakePool();
  const audits = [];
  const res = await run(handlerFor(fake, { audits }));
  assert.equal(res.statusCode, 201);
  assert.deepEqual(res.body.data, {
    id: 77, status: 'AUTO_LINKED', document_id: 'TS5-2026-12-12-001295', kind: 'MDR', issue_date: '2026-12-12',
    grand_total: 31.22, receipt_line_id: 5502, relinked_count: 0
  });
  const sql = fake.calls.map(([text]) => text || '');
  const importInsert = fake.calls.find(([text]) => text.includes('INSERT INTO bank_inbox_imports'));
  assert.equal(importInsert[1][0], 'ktc-etax:TS5-2026-12-12-001295');
  assert.equal(importInsert[1][1], '2026-12-12');
  assert.equal(importInsert[1][7].toString(), 'encrypted-original', 'the signed original is kept as the import file');
  const accountLookup = fake.calls.find(([text]) => text.includes('FROM receiving_accounts'));
  assert.deepEqual(accountLookup[1], ['%2439']);
  const lineLookup = fake.calls.find(([text]) => text.includes('FROM daily_receipts dr'));
  assert.deepEqual(lineLookup[1], [1, '2026-12-12']);
  const attachment = fake.calls.find(([text]) => text.includes('INSERT INTO attachments'));
  assert.equal(attachment[1][0], 334);
  assert.equal(attachment[1][1], 'ใบกำกับภาษี KTC - TIV_MDR_x2439_261212.pdf');
  assert.ok(attachment[1][6].toString('latin1').startsWith('%PDF-'), 'the attachment is the unlocked PDF');
  const transaction = fake.calls.find(([text]) => text.includes('INSERT INTO bank_inbox_transactions'));
  assert.equal(transaction[1][1], 5502);
  assert.equal(transaction[1][2], 'LINKED');
  assert.equal(transaction[1][7], 31.22);
  const payload = JSON.parse(transaction[1][9]);
  assert.equal(payload.basis_amount, 29.18);
  assert.equal(payload.vat_amount, 2.04);
  assert.equal(payload.account_suffix, '2439');
  assert.equal(JSON.stringify(payload).includes(BUYER_TAX_ID), false, 'the PDF password is not stored in the payload');
  assert.equal(sql.some((text) => /receipt_line_reconciliations|daily_receipt_lines SET|statement_transactions/.test(text)), false);
  assert.ok(fake.calls.some(([text]) => text === 'commit'));
  assert.equal(audits[0].action, 'import_ktc_etax_gmail_pdf');
});

test('keeps an MDR invoice pending when the sale day is not recorded yet', async () => {
  const fake = fakePool({ lines: [] });
  const res = await run(handlerFor(fake));
  assert.equal(res.body.data.status, 'PENDING_REVIEW');
  assert.equal(res.body.data.receipt_line_id, null);
  assert.equal(fake.calls.some(([text]) => text.includes('INSERT INTO attachments')), false);
  const transaction = fake.calls.find(([text]) => text.includes('INSERT INTO bank_inbox_transactions'));
  assert.equal(transaction[1][2], 'PENDING');
});

test('records the EDC rental invoice without attaching it to a sale day', async () => {
  const fake = fakePool();
  const xml = etaxXml({ id: 'TE261103936', date: '2026-11-10', basis: '300.00', vat: '21.00', total: '321.00', product: 'ค่าบริการเครื่อง EDC' });
  const res = await run(handlerFor(fake, { xml }), { name: 'TIV_EDC_x2439_261110.pdf' });
  assert.equal(res.body.data.status, 'PROCESSED');
  assert.equal(res.body.data.kind, 'EDC');
  assert.equal(fake.calls.some(([text]) => text.includes('FROM daily_receipts dr')), false);
  const transaction = fake.calls.find(([text]) => text.includes('INSERT INTO bank_inbox_transactions'));
  assert.equal(transaction[1][2], 'RECORDED');
});

test('links an earlier pending invoice once its sale day exists', async () => {
  const pendingPayload = { kind: 'MDR', account_suffix: '2439', issue_date: '2026-12-11', document_id: 'TS5-2026-12-11-003865' };
  const fake = fakePool({ pending: [{ id: 40, inbox_import_id: 66, raw_payload: JSON.stringify(pendingPayload), file_data: Buffer.from('encrypted-original'), original_name: 'TIV_MDR_x2439_261211.pdf' }] });
  const res = await run(handlerFor(fake));
  assert.equal(res.body.data.relinked_count, 1);
  assert.ok(fake.calls.some(([text, params]) => text.startsWith("UPDATE bank_inbox_transactions SET receipt_line_id = ?, auto_match_status = 'LINKED'") && params[1] === 40));
  assert.ok(fake.calls.some(([text, params]) => text.startsWith("UPDATE bank_inbox_imports SET status = 'AUTO_LINKED'") && params[0] === 66));
});

test('a repeated invoice is reported as a duplicate without writing', async () => {
  const fake = fakePool({ existing: { id: 70, status: 'AUTO_LINKED', transaction_count: 1, total_amount: '31.22' } });
  const res = await run(handlerFor(fake));
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.duplicate, true);
  assert.equal(fake.calls.some(([text]) => text.startsWith('INSERT')), false);
  assert.equal(fake.calls.some(([text]) => text === 'begin'), false);
});

test('missing password, wrong file type and bad message id are refused before any database work', async () => {
  const fake = fakePool();
  assert.equal((await run(handlerFor(fake, { password: '' }))).statusCode, 503);
  assert.equal((await run(handlerFor(fake), { name: 'report.zip' })).statusCode, 400);
  assert.equal((await run(handlerFor(fake), { body: { message_id: '' } })).statusCode, 400);
  assert.equal(fake.calls.length, 0);
});

test('an invoice for another company is refused and nothing is stored', async () => {
  const fake = fakePool();
  await assert.rejects(run(handlerFor(fake, { xml: etaxXml({ buyer: '999999999999900000' }) })), /ไม่ได้ออกให้บริษัทนี้/);
  assert.equal(fake.calls.length, 0);
});

test('an old pending invoice that fails to open does not block a new import', async () => {
  const pendingPayload = { kind: 'MDR', account_suffix: '2439', issue_date: '2026-12-11', document_id: 'TS5-2026-12-11-003865' };
  const fake = fakePool({ pending: [{ id: 41, inbox_import_id: 67, raw_payload: JSON.stringify(pendingPayload), file_data: Buffer.from('broken'), original_name: 'TIV_MDR_x2439_261211.pdf' }] });
  const handler = createKtcEtaxInboxImportHandler({
    getPool: () => fake.pool, logAudit: async () => {}, password: BUYER_TAX_ID, uploadRoot: '/app/server/uploads',
    decryptPdf: async ({ buffer }) => {
      if (buffer.toString() === 'broken') throw Object.assign(new Error('cannot unlock'), { statusCode: 422 });
      return pdfWith(etaxXml());
    }
  });
  const res = await run(handler);
  assert.equal(res.statusCode, 201);
  assert.equal(res.body.data.relinked_count, 0);
  assert.ok(fake.calls.some(([text]) => text === 'commit'));
});
