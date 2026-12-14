import zlib from 'node:zlib';
import { roundMoney } from './money.js';

// KTC (บัตรกรุงไทย) e-mails an ETDA e-Tax Invoice for its merchant fees:
// a password-protected PDF/A-3 with the official XML embedded in it. The XML
// is the legal record, so amounts are read from it and never from PDF text.
export const KTC_SELLER_TAX_ID = '0107545000110';
const ETAX_ROOT = 'TaxInvoice_CrossIndustryInvoice';
const MAX_XML_BYTES = 2 * 1024 * 1024;
// ETDA type codes for documents that charge a fee. Credit/debit notes (80/81)
// change an earlier invoice and need a reviewer, so they are refused here.
const SUPPORTED_TYPE_CODES = new Set(['T02', 'T03', 'T04']);

const fail = (message) => Object.assign(new Error(message), { statusCode: 422 });

const streamLength = (dict, text) => {
  const direct = dict.match(/\/Length\s+(\d+)(?!\d)(?!\s+\d+\s+R)/);
  if (direct) return Number(direct[1]);
  const ref = dict.match(/\/Length\s+(\d+)\s+(\d+)\s+R/);
  if (!ref) return null;
  const target = new RegExp(`(?:^|[^\\d])${ref[1]}\\s+${ref[2]}\\s+obj\\s*(\\d+)\\s*endobj`).exec(text);
  return target ? Number(target[1]) : null;
};

/** Return the embedded ETDA XML from an already decrypted PDF. */
export const findEtaxXmlInPdf = (pdfBuffer) => {
  const buffer = Buffer.from(pdfBuffer || []);
  const text = buffer.toString('latin1');
  if (!text.startsWith('%PDF-')) throw fail('ไฟล์ใบกำกับภาษี KTC ไม่ใช่ PDF');
  if (/\/Encrypt\s+\d+\s+\d+\s+R/.test(text)) throw fail('PDF ใบกำกับภาษี KTC ยังติดรหัสอยู่');
  const pattern = /\d+\s+\d+\s+obj\s*(<<(?:(?!endobj)[\s\S])*?>>)\s*stream(\r\n|\n|\r)/g;
  for (const match of text.matchAll(pattern)) {
    const dict = match[1];
    const start = match.index + match[0].length;
    let length = streamLength(dict, text);
    if (length == null || start + length > buffer.length) {
      const end = text.indexOf('endstream', start);
      if (end < 0) continue;
      length = end - start;
    }
    const filters = [...(dict.match(/\/Filter\s*(\[[^\]]*\]|\/\w+)/)?.[1] || '').matchAll(/\/(\w+)/g)].map((m) => m[1]);
    if (filters.some((name) => name !== 'FlateDecode') || filters.length > 1) continue;
    let data = buffer.subarray(start, start + length);
    if (filters[0] === 'FlateDecode') {
      try {
        data = zlib.inflateSync(data, { maxOutputLength: MAX_XML_BYTES });
      } catch {
        continue;
      }
    }
    if (data.length > MAX_XML_BYTES || !data.includes(ETAX_ROOT)) continue;
    return data.toString('utf8').replace(/^﻿/, '');
  }
  throw fail('ไม่พบข้อมูล XML ใบกำกับภาษีอิเล็กทรอนิกส์ในไฟล์ KTC');
};

const decodeEntities = (value) => String(value)
  .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
  .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&amp;/g, '&');

const tag = (name) => `(?:[\\w.-]+:)?${name}`;
const blocks = (xml, name) => [...String(xml || '').matchAll(
  new RegExp(`<${tag(name)}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag(name)}>`, 'g')
)].map((m) => m[1]);
const block = (xml, name) => blocks(xml, name)[0] ?? null;
const leaf = (xml, name) => {
  const value = block(xml, name);
  return value == null ? null : decodeEntities(value.trim());
};
const without = (xml, ...names) => names.reduce((current, name) => current.replace(
  new RegExp(`<${tag(name)}(?:\\s[^>]*)?>[\\s\\S]*?</${tag(name)}>`, 'g'), ''
), String(xml || ''));

const amount = (value, field) => {
  if (value == null || !/^-?\d+(?:\.\d{1,2})?$/.test(value)) throw fail(`จำนวนเงิน ${field} ในใบกำกับภาษี KTC ไม่ถูกต้อง`);
  return roundMoney(Number(value));
};
const cents = (value) => Math.round(Number(value) * 100);

const feeKind = (names) => {
  if (names.length && names.every((name) => /Merchant Discount Rate|\bMDR\b/i.test(name))) return 'MDR';
  if (names.length && names.every((name) => /\bEDC\b/i.test(name))) return 'EDC';
  return 'OTHER';
};

/**
 * Read the fields Cashflow needs from KTC's ETDA XML and refuse anything that is
 * not a KTC tax invoice to this company or whose totals do not add up.
 */
export const parseKtcEtaxXml = (xml, { expectedBuyerTaxId = '' } = {}) => {
  if (!new RegExp(`<${tag(ETAX_ROOT)}[\\s>]`).test(String(xml || ''))) throw fail('ไม่ใช่ XML ใบกำกับภาษีอิเล็กทรอนิกส์');
  const document = block(xml, 'ExchangedDocument');
  const agreement = block(xml, 'ApplicableHeaderTradeAgreement');
  const settlement = block(xml, 'ApplicableHeaderTradeSettlement');
  if (!document || !agreement || !settlement) throw fail('ใบกำกับภาษี KTC ขาดหัวข้อมูลที่จำเป็น');

  const documentId = leaf(without(document, 'IncludedNote'), 'ID');
  if (!documentId || documentId.length > 100 || !/^[\w./-]+$/.test(documentId)) throw fail('เลขที่ใบกำกับภาษี KTC ไม่ถูกต้อง');
  const typeCode = leaf(document, 'TypeCode');
  if (!SUPPORTED_TYPE_CODES.has(typeCode)) throw fail(`ใบกำกับภาษี KTC ประเภท ${typeCode || '-'} ยังไม่รองรับ ต้องให้ผู้ตรวจดู`);
  const issueDate = String(leaf(document, 'IssueDateTime') || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(issueDate) || Number.isNaN(Date.parse(`${issueDate}T00:00:00Z`))) {
    throw fail('วันที่ใบกำกับภาษี KTC ไม่ถูกต้อง');
  }

  const seller = block(agreement, 'SellerTradeParty') || '';
  const sellerTaxId = String(leaf(block(seller, 'SpecifiedTaxRegistration') || '', 'ID') || '');
  if (!sellerTaxId.startsWith(KTC_SELLER_TAX_ID)) throw fail('ผู้ออกใบกำกับภาษีไม่ใช่ KTC');

  const buyer = block(agreement, 'BuyerTradeParty') || '';
  const buyerTaxRegistration = String(leaf(block(buyer, 'SpecifiedTaxRegistration') || '', 'ID') || '');
  if (expectedBuyerTaxId && !buyerTaxRegistration.startsWith(expectedBuyerTaxId)) {
    throw fail('ใบกำกับภาษี KTC ไม่ได้ออกให้บริษัทนี้');
  }
  const buyerMerchantId = leaf(without(buyer, 'SpecifiedTaxRegistration', 'PostalTradeAddress', 'DefinedTradeContact'), 'ID');

  const currency = leaf(settlement, 'InvoiceCurrencyCode');
  if (currency && currency !== 'THB') throw fail(`ใบกำกับภาษี KTC เป็นสกุลเงิน ${currency}`);
  const summation = block(settlement, 'SpecifiedTradeSettlementHeaderMonetarySummation') || '';
  const basisAmount = amount(leaf(summation, 'TaxBasisTotalAmount'), 'ฐานภาษี');
  const vatAmount = amount(leaf(summation, 'TaxTotalAmount'), 'ภาษีมูลค่าเพิ่ม');
  const grandTotal = amount(leaf(summation, 'GrandTotalAmount'), 'ยอดรวม');
  if (cents(basisAmount) + cents(vatAmount) !== cents(grandTotal)) throw fail('ยอดรวมในใบกำกับภาษี KTC ไม่เท่ากับฐานภาษีบวก VAT');
  const vatRateText = leaf(block(settlement, 'ApplicableTradeTax') || '', 'CalculatedRate');
  const vatRate = vatRateText == null ? null : Number(vatRateText);

  const lines = blocks(xml, 'IncludedSupplyChainTradeLineItem').map((line) => {
    const lineSummation = block(line, 'SpecifiedTradeSettlementLineMonetarySummation') || '';
    const net = amount(leaf(lineSummation, 'NetLineTotalAmount'), 'รายการ');
    const vat = amount(leaf(lineSummation, 'TaxTotalAmount'), 'VAT รายการ');
    const totalText = leaf(lineSummation, 'NetIncludingTaxesLineTotalAmount');
    const total = totalText == null ? roundMoney(net + vat) : amount(totalText, 'รวมรายการ');
    return { name: leaf(block(line, 'SpecifiedTradeProduct') || '', 'Name') || '', basis_amount: net, vat_amount: vat, total_amount: total };
  });
  if (!lines.length) throw fail('ใบกำกับภาษี KTC ไม่มีรายการ');
  if (lines.reduce((sum, line) => sum + cents(line.total_amount), 0) !== cents(grandTotal)) {
    throw fail('รายการในใบกำกับภาษี KTC รวมไม่เท่ายอดรวม');
  }

  return {
    documentId,
    documentName: leaf(document, 'Name'),
    typeCode,
    issueDate,
    sellerTaxId: KTC_SELLER_TAX_ID,
    buyerMerchantId,
    buyerMatchesCompany: Boolean(expectedBuyerTaxId),
    currency: currency || 'THB',
    vatRate: Number.isFinite(vatRate) ? vatRate : null,
    basisAmount,
    vatAmount,
    grandTotal,
    kind: feeKind(lines.map((line) => line.name)),
    lines
  };
};

/** "TIV_MDR_x2439_261212.pdf" -> "2439": the last digits of the settlement account. */
export const ktcAccountSuffix = (...names) => {
  for (const name of names) {
    const match = String(name || '').match(/(?:^|[_(\s])x(\d{4})(?=[_)\s.]|$)/i);
    if (match) return match[1];
  }
  return null;
};

export const ktcEtaxPayload = (invoice, { fileName, accountSuffix }) => ({
  document_id: invoice.documentId,
  document_name: invoice.documentName,
  type_code: invoice.typeCode,
  issue_date: invoice.issueDate,
  kind: invoice.kind,
  seller_tax_id: invoice.sellerTaxId,
  buyer_merchant_id: invoice.buyerMerchantId,
  buyer_matches_company: invoice.buyerMatchesCompany,
  account_suffix: accountSuffix,
  currency: invoice.currency,
  vat_rate: invoice.vatRate,
  basis_amount: invoice.basisAmount,
  vat_amount: invoice.vatAmount,
  grand_total: invoice.grandTotal,
  lines: invoice.lines,
  file_name: fileName
});
