/**
 * Printable invoice documents, matching the YourBooks POS:
 * 1. Thermal receipt (80mm / 58mm roll)
 * 2. A4 invoice / tax invoice
 *
 * Both are standalone HTML, printed through a hidden frame so only the document
 * prints, never the app around it. Once URA has fiscalized the invoice they take
 * URA's layout: seller, URA information (FDN, verification code), buyer, goods,
 * tax details and summary, with the verification QR drawn locally. A business
 * without VAT gets an E-RECEIPT with no tax columns, as URA issues it.
 */
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QRCodeSVG } from 'qrcode.react';
import type { Invoice, InvoiceLine } from './efris-types';

export interface PrintCompany {
  name: string;
  address?: string | null;
  phone?: string | null;
  email?: string | null;
  /** PNG or JPEG data URL. */
  logo?: string | null;
  /** Seller TIN, as read back from URA. */
  efrisTin?: string | null;
  vatRegistered?: boolean;
}

export type PrinterWidth = '80mm' | '58mm';

/**
 * The URA verification QR, as inline SVG. Drawn locally on purpose: a tax
 * document's verification URL is not something to hand to a public QR service.
 */
const qrMarkup = (data: string, size: number): string =>
  renderToStaticMarkup(React.createElement(QRCodeSVG, { value: data, size, level: 'M', marginSize: 0 }));

const TAX_LETTERS: Record<string, string> = { '01': 'A', '02': 'B', '03': 'C', '04': 'D', '05': 'E', '11': 'F' };
const TAX_LABELS: Record<string, string> = {
  '01': 'A-Standard (18%)', '02': 'B-Zero Rate (0%)', '03': 'C-Exempt',
  '04': 'D-Deemed (18%)', '05': 'E-Excise Duty', '11': 'F-VAT not applicable',
};

const esc = (v: unknown) =>
  String(v ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' } as Record<string, string>)[c]);
const num = (v: unknown) => Number(v) || 0;
const fmt = (v: number) => Math.round(v).toLocaleString('en-US');
const pick = (...vals: any[]) => vals.find(v => v !== undefined && v !== null && v !== '') ?? '';

function formatDate(date?: string | null): string {
  if (!date) return '';
  const d = new Date(date);
  if (isNaN(d.getTime())) return String(date);
  return d.toLocaleDateString('en-UG', { year: 'numeric', month: 'short', day: 'numeric' });
}

/** One printed line: what it is, how many, per what, and the amount. */
interface PrintLine {
  item: string;
  /** Our description, when URA's registered name differs from it. */
  detail: string;
  qty: string;
  /** "3 days", "Unit: piece". */
  unit: string;
  unitPrice: number;
  total: number;
  taxRate: number;
  taxLetter: string;
}

/**
 * The lines as printed. Figures come from the invoice itself (they are what was
 * sent to URA); the item name is URA's registered name once fiscalized, since
 * that is what URA's copy of the document says.
 */
function printLines(invoice: Invoice, uraItems: any[], noTax: boolean): PrintLine[] {
  // Invoices raised before invoices had lines carry only a description and an
  // amount: print that as the one line rather than an empty table.
  if (!invoice.lineItems?.length) {
    const amount = num(invoice.amount);
    return [{
      item: invoice.description || 'Charges', detail: '', qty: '1', unit: '',
      unitPrice: amount, total: amount, taxRate: 0, taxLetter: '',
    }];
  }
  return invoice.lineItems.map((l: InvoiceLine, i: number) => {
    const qty = num(l.quantity);
    const days = Math.max(1, num(l.rentalDays) || 1);
    const total = num(l.lineTotal);
    const uraName = String(uraItems[i]?.item ?? uraItems[i]?.item_name ?? '').trim();
    const unitName = l.unitOfMeasure?.abbreviation || l.unitOfMeasure?.code || '';
    const unitParts = [days > 1 ? `${days} days` : '', unitName ? `Unit: ${unitName}` : ''].filter(Boolean);
    return {
      item: uraName || l.description,
      detail: uraName && uraName !== l.description ? l.description : '',
      qty: String(Math.round(qty * 1000) / 1000),
      unit: unitParts.join(' · '),
      // Per unit (per day for hire), so qty × days × price comes to the total.
      unitPrice: qty > 0 ? total / (qty * days) : total,
      total,
      // Stored as a fraction (0.18) despite the column's name; printed as 18%.
      taxRate: noTax ? 0 : (num(l.taxRatePercent) <= 1 ? num(l.taxRatePercent) * 100 : num(l.taxRatePercent)),
      taxLetter: noTax ? '' : (TAX_LETTERS[l.taxCode] || ''),
    };
  });
}

/** The fiscal details URA returned, or null for an invoice not yet fiscalized. */
function fiscalOf(invoice: Invoice, company: PrintCompany) {
  if (!invoice.efrisFDN) return null;
  const raw: any = invoice.eInvoiceResponse || {};
  // One gateway nests URA's document under fullEfrisResponse; the other doesn't.
  const resp: any = { ...(raw.fullEfrisResponse || {}), ...raw };
  const fd = resp.fiscalData || resp.fiscal_data || {};
  const seller = resp.seller || {};
  const summary = resp.summary || {};
  const isReceipt = invoice.efrisInvoiceKind === '2'
    || String(pick(fd.invoiceKind, fd.invoice_kind, resp.invoiceKind, resp.invoice_kind)) === '2';
  const fiscalisedAt = String(pick(resp.fiscalisedAt, resp.fiscalized_at, invoice.efrisFiscalizedAt));
  const legal = String(pick(seller.legalName, seller.legal_name, company.name)).toUpperCase();
  const trade = String(pick(seller.tradeName, seller.trade_name, legal)).toUpperCase();
  return {
    isReceipt,
    // URA's wording, and only URA's.
    docTitle: isReceipt ? 'E-RECEIPT' : 'TAX INVOICE',
    sellerTin: pick(seller.tin, company.efrisTin),
    sellerLegalName: legal,
    sellerTradeName: trade,
    sellerAddress: pick(seller.address, company.address),
    sellerRef: pick(seller.referenceNumber, seller.reference_number, invoice.efrisInvoiceNo, invoice.referenceNumber),
    documentType: pick(fd.documentType, fd.document_type, 'Original'),
    issuedDate: pick(fd.issuedDate, fd.issued_date, fiscalisedAt.split('T')[0]),
    issuedTime: pick(fd.issuedTime, fd.issued_time, fiscalisedAt.split('T')[1]?.split('.')[0]),
    fdn: invoice.efrisFDN,
    verificationCode: pick(invoice.efrisVerificationCode, resp.verificationCode, resp.verification_code, fd.verificationCode),
    qrCode: pick(invoice.efrisQRCode, resp.qrCode, resp.qr_code, fd.qrCode),
    grossInWords: pick(summary.amountInWords, summary.amount_in_words, invoice.amountInWords),
    uraItems: Array.isArray(resp.items) ? resp.items : [],
  };
}

/** Shared figures for both documents. */
function figuresOf(invoice: Invoice, company: PrintCompany) {
  const efris = fiscalOf(invoice, company);
  // What URA issued decides; the setting only decides for an invoice not fiscalized.
  const noTax = efris ? efris.isReceipt : company.vatRegistered === false;
  const lines = printLines(invoice, efris?.uraItems || [], noTax);
  const amount = num(invoice.amount);
  const paid = num(invoice.amountPaid);
  const balance = invoice.balanceDue !== undefined ? num(invoice.balanceDue) : Math.max(0, amount - paid);
  const taxRows = noTax ? [] : (invoice.taxSummary || []).map(r => ({
    label: r.label || TAX_LABELS[r.taxCode] || r.taxCode, net: r.net, tax: r.tax, gross: r.gross,
  }));
  // Older invoices stored no net/tax split: their whole amount is the net.
  const legacy = !invoice.lineItems?.length && !num(invoice.subtotal) && !num(invoice.taxTotal);
  return {
    efris, noTax, lines, taxRows, amount, paid, balance,
    cur: invoice.currency || 'UGX',
    net: legacy ? amount : num(invoice.subtotal),
    tax: num(invoice.taxTotal),
    discount: num(invoice.discountTotal),
    // An invoice nobody has paid yet goes to URA as credit; say the same here.
    paymentMode: invoice.paymentMethod || (paid > 0 ? 'Part payment' : 'Credit'),
    words: efris?.grossInWords || invoice.amountInWords || '',
    remarks: String(invoice.notes || '').trim(),
  };
}

// ── Thermal receipt ─────────────────────────────────────────────────────────

export function invoiceThermalHtml(invoice: Invoice, company: PrintCompany, servedBy: string, printerWidth: PrinterWidth = '80mm'): string {
  const f = figuresOf(invoice, company);
  const { efris } = f;
  const displayWidth = printerWidth === '80mm' ? '280px' : '200px';
  const qrSvg = efris?.qrCode ? qrMarkup(efris.qrCode, 100) : '';
  const showTax = !!efris && !efris.isReceipt;
  const unitLine = (u: string) => (u ? `<div class="item-unit">${esc(u)}</div>` : '');

  const itemRows = f.lines.map(l => `
      <tr class="item-values">
        <td class="item-name">${esc(l.item)}${l.detail ? `<div class="item-unit">${esc(l.detail)}</div>` : ''}${unitLine(l.unit)}</td>
        <td class="qty">${l.qty}</td>
        <td class="price">${fmt(l.unitPrice)}</td>
        <td class="total">${fmt(l.total)}</td>
        ${showTax ? `<td class="tax-col">${l.taxLetter}</td>` : ''}
      </tr>`).join('');

  const taxRows = f.taxRows.map(t => `
      <tr><td>${esc(t.label)}</td><td class="r">${fmt(t.net)}</td><td class="r">${fmt(t.tax)}</td><td class="r">${fmt(t.gross)}</td></tr>`).join('');

  const cols = showTax
    ? (printerWidth === '58mm'
      ? '<col style="width:26%"><col style="width:14%"><col style="width:25%"><col style="width:28%"><col style="width:7%">'
      : '<col style="width:32%"><col style="width:12%"><col style="width:22%"><col style="width:26%"><col style="width:8%">')
    : (printerWidth === '58mm'
      ? '<col style="width:30%"><col style="width:14%"><col style="width:26%"><col style="width:30%">'
      : '<col style="width:40%"><col style="width:12%"><col style="width:23%"><col style="width:25%">');

  const thermalLogo = company.logo ? `<img src="${esc(company.logo)}" alt="" style="display:block;margin:0 auto 4px;max-width:70%;max-height:60px;">` : '';
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8">
<title>${esc(invoice.referenceNumber)}</title>
<style>
  @media print { @page { margin: 0; size: auto; } body { margin: 0; } }
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; font-size: 11px; line-height: 1.3; width: ${displayWidth}; margin: 0 auto; padding: 8px 4px; background: #fff; color: #000; }
  p { margin: 2px 0; }
  .border-dashed-b { border-bottom: 1px dashed #000; padding-bottom: 6px; margin-bottom: 6px; }
  .font-bold { font-weight: bold; }
  .header { text-align: center; margin-bottom: 6px; }
  .biz-name { font-size: 13px; font-weight: bold; }
  .biz-info { font-size: 9px; color: #333; margin-top: 1px; }
  .invoice-title { font-size: 11px; font-weight: bold; border: 1px solid #000; padding: 1px 3px; display: inline-block; margin-top: 6px; }
  .efris-header { text-align: center; font-size: 11px; font-weight: bold; letter-spacing: 0.5px; padding: 4px 0; margin-bottom: 4px; background: #1d4ed8; color: #fff; border-radius: 4px; }
  .efris-footer { text-align: center; font-size: 9px; font-weight: bold; padding: 3px 0; margin: 6px 0; background: #1d4ed8; color: #fff; border-radius: 4px; }
  .section-hdr { font-size: 9px; font-weight: bold; text-transform: uppercase; letter-spacing: 0.5px; padding: 2px 2px 2px 4px; margin-top: 5px; border-bottom: 1px solid #000; background: #eef2f7; }
  .meta-row { display: flex; justify-content: space-between; gap: 6px; margin: 2px 0; }
  .meta-row span:first-child { font-weight: bold; white-space: nowrap; }
  .meta-row span:last-child { text-align: right; }
  .meta-row .addr { max-width: 60%; font-size: 8px; }
  .meta-row.grand { font-weight: bold; font-size: 12px; border-top: 1px solid #000; margin-top: 3px; padding-top: 2px; }
  .b { font-weight: bold; }
  .fdn-row { font-weight: bold; font-size: 11px; text-align: center; padding: 2px 0; color: #1d4ed8; word-break: break-all; }
  .verify-row { font-variant-numeric: tabular-nums; font-size: 8px; text-align: center; word-break: break-all; padding-bottom: 3px; font-weight: bold; }
  .words { font-style: italic; font-size: 9px; color: #555; text-align: center; padding: 3px 0; }
  table { width: 100%; border-collapse: collapse; margin: 4px 0; }
  thead th { font-size: 9px; text-align: left; border-bottom: 1.5px solid #000; padding: 3px 0; font-weight: bold; }
  thead th.qty, thead th.price, thead th.total, thead th.tax-col, thead th.r { text-align: right; }
  tbody td { font-size: 10px; padding: 3px 0; vertical-align: top; border-bottom: 0.5px dashed #eee; }
  .item-name { font-weight: bold; overflow-wrap: anywhere; }
  .item-unit { font-size: 9px; font-weight: normal; color: #333; overflow-wrap: anywhere; margin-top: 1px; }
  .goods-table { table-layout: fixed; }
  .goods-table .item-values td { padding: 6px 4px 6px 0; font-size: ${printerWidth === '58mm' ? '9px' : '10px'}; font-variant-numeric: tabular-nums; }
  .goods-table td.qty, .goods-table th.qty { text-align: center; }
  .goods-table .item-values td:last-child { padding-right: 0; }
  .goods-table th { padding-right: 4px; }
  .goods-table th:last-child { padding-right: 0; }
  .qty, .price, .total, .tax-col, .r { text-align: right; white-space: nowrap; font-weight: bold; }
  .tax-table thead th { font-size: 8px; }
  .tax-table tbody td { font-size: 9px; font-weight: bold; }
  .totals { padding: 4px 0; }
  .total-row { display: flex; justify-content: space-between; padding: 1px 0; }
  .grand-total { font-size: 14px; font-weight: bold; border-top: 1.5px solid #000; border-bottom: 1.5px solid #000; padding: 4px 0; margin: 3px 0; }
  .qr-wrapper { text-align: center; padding: 8px 0; border-top: 1px dashed #000; }
  .qr-wrapper svg { display: inline-block; width: 100px; height: 100px; }
  .qr-label { font-size: 8px; color: #555; margin-top: 4px; font-weight: bold; }
  .footer { text-align: center; font-size: 9px; padding: 6px 0 2px; }
</style>
</head>
<body>
${efris ? `
  <div class="header">${thermalLogo}<div class="biz-name">${esc(company.name.toUpperCase())}</div></div>
  <div class="efris-header">${efris.docTitle}</div>

  <div class="section-hdr">Seller's Details</div>
  <div class="border-dashed-b" style="padding-bottom:3px;">
    <div class="meta-row"><span>TIN:</span><span>${esc(efris.sellerTin)}</span></div>
    <div class="meta-row"><span>Name:</span><span>${esc(efris.sellerLegalName)}</span></div>
    ${efris.sellerTradeName !== efris.sellerLegalName ? `<div class="meta-row"><span>Trade:</span><span>${esc(efris.sellerTradeName)}</span></div>` : ''}
    ${efris.sellerAddress ? `<div class="meta-row"><span>Address:</span><span class="addr">${esc(efris.sellerAddress)}</span></div>` : ''}
    <div class="meta-row"><span>Ref No:</span><span class="b">${esc(efris.sellerRef)}</span></div>
    ${servedBy ? `<div class="meta-row"><span>Served by:</span><span>${esc(servedBy)}</span></div>` : ''}
  </div>

  <div class="section-hdr">URA Information</div>
  <div class="border-dashed-b" style="padding-bottom:3px;">
    <div class="meta-row"><span>Doc Type:</span><span>${esc(efris.documentType)}</span></div>
    <div class="meta-row"><span>Date:</span><span>${esc(efris.issuedDate)}</span></div>
    ${efris.issuedTime ? `<div class="meta-row"><span>Time:</span><span>${esc(efris.issuedTime)}</span></div>` : ''}
    <div class="fdn-row">FDN: ${esc(efris.fdn)}</div>
    ${efris.verificationCode ? `<div class="verify-row">Verify Code: ${esc(efris.verificationCode)}</div>` : ''}
  </div>

  <div class="section-hdr">Buyer's Details</div>
  <div class="border-dashed-b" style="padding-bottom:3px;">
    <div class="meta-row"><span>Name:</span><span>${esc(invoice.customerName)}</span></div>
    ${invoice.customerTin ? `<div class="meta-row"><span>TIN:</span><span>${esc(invoice.customerTin)}</span></div>` : ''}
  </div>
` : `
  <div class="header border-dashed-b">
    ${thermalLogo}<div class="biz-name">${esc(company.name.toUpperCase())}</div>
    <div class="biz-info">
      ${company.address ? `${esc(company.address)}<br/>` : ''}
      ${company.phone ? `TEL: ${esc(company.phone)}` : ''}${company.efrisTin ? `${company.phone ? ' · ' : ''}TIN: ${esc(company.efrisTin)}` : ''}
    </div>
    <div class="invoice-title">${f.noTax && !(f.balance > 0) ? 'RECEIPT' : 'SALES INVOICE'}</div>
  </div>

  <div class="border-dashed-b">
    <p>DATE: ${esc(formatDate(invoice.issueDate || invoice.createdAt))}</p>
    <p>INVOICE NO: ${esc(invoice.referenceNumber)}</p>
    ${invoice.dueDate ? `<p>DUE: ${esc(formatDate(invoice.dueDate))}</p>` : ''}
    ${servedBy ? `<p>SERVED BY: ${esc(servedBy)}</p>` : ''}
    <p>CUSTOMER: ${esc(invoice.customerName)}</p>
    ${invoice.customerTin ? `<p>CUSTOMER TIN: ${esc(invoice.customerTin)}</p>` : ''}
  </div>
`}

  <table class="goods-table">
    <colgroup>${cols}</colgroup>
    <thead><tr>
      <th class="item-name">Item</th><th class="qty">Qty</th><th class="price">Price</th><th class="total">Total</th>
      ${showTax ? '<th class="tax-col">Tax</th>' : ''}
    </tr></thead>
    <tbody>${itemRows}</tbody>
  </table>

${efris ? `
  ${efris.isReceipt ? '' : `
  <div class="section-hdr">Tax Details</div>
  <table class="tax-table">
    <thead><tr><th>Category</th><th class="r">Net</th><th class="r">Tax</th><th class="r">Gross</th></tr></thead>
    <tbody>${taxRows}</tbody>
  </table>`}

  <div class="section-hdr">Summary</div>
  <div class="border-dashed-b" style="padding-bottom:3px;">
    ${f.discount > 0 ? `<div class="meta-row" style="color:#d32f2f"><span>Discount:</span><span>-${fmt(f.discount)}</span></div>` : ''}
    ${efris.isReceipt ? '' : `<div class="meta-row"><span>Net Amount:</span><span>${fmt(f.net)}</span></div>
    <div class="meta-row"><span>Tax Amount:</span><span>${fmt(f.tax)}</span></div>`}
    <div class="meta-row grand"><span>Gross Amount:</span><span>${fmt(f.amount)} ${esc(f.cur)}</span></div>
    ${f.words ? `<div class="words">${esc(f.words)}</div>` : ''}
    <div class="meta-row"><span>Payment:</span><span>${esc(f.paymentMode)}</span></div>
    ${f.paid > 0 ? `<div class="meta-row"><span>Paid:</span><span>${fmt(f.paid)}</span></div>` : ''}
    ${f.balance > 0 ? `<div class="meta-row"><span>Balance Due:</span><span>${fmt(f.balance)}</span></div>` : ''}
    <div class="meta-row"><span>Items count:</span><span>${f.lines.length}</span></div>
    ${f.remarks ? `<div class="meta-row"><span>Remarks:</span><span>${esc(f.remarks)}</span></div>` : ''}
  </div>

  <div class="efris-footer">*** END OF ${efris.docTitle} ***</div>
  ${qrSvg ? `<div class="qr-wrapper">${qrSvg}<div class="qr-label">Scan to verify on URA portal</div></div>` : ''}
` : `
  <div class="border-dashed-b totals">
    ${f.discount > 0 ? `<div class="total-row"><span>DISCOUNT</span><span>- ${esc(f.cur)} ${fmt(f.discount)}</span></div>` : ''}
    ${f.noTax ? '' : `
    <div class="total-row"><span>SUBTOTAL (Pre-tax)</span><span>${esc(f.cur)} ${fmt(f.net)}</span></div>
    <div class="total-row"><span>VAT</span><span>${esc(f.cur)} ${fmt(f.tax)}</span></div>`}
    <div class="total-row grand-total"><span>GRAND TOTAL</span><span>${esc(f.cur)} ${fmt(f.amount)}</span></div>
    ${f.paid > 0 ? `<div class="total-row"><span>PAID</span><span>${esc(f.cur)} ${fmt(f.paid)}</span></div>` : ''}
    <div class="total-row font-bold"><span>BALANCE DUE</span><span>${esc(f.cur)} ${fmt(f.balance)}</span></div>
  </div>
  <div class="border-dashed-b">
    <p class="font-bold">PAYMENT TYPE: ${esc(f.paymentMode)}</p>
  </div>
`}

  <div class="footer">
    <div class="font-bold">THANK YOU FOR YOUR BUSINESS!</div>
    <div style="font-style: italic; font-size: 8px; margin-top: 4px;">Powered by YourHires</div>
  </div>
</body>
</html>`;
}

// ── A4 invoice ──────────────────────────────────────────────────────────────

export function invoiceA4Html(invoice: Invoice, company: PrintCompany, servedBy: string): string {
  const f = figuresOf(invoice, company);
  const { efris, noTax, cur } = f;
  const qrSvg = efris?.qrCode ? qrMarkup(efris.qrCode, 130) : '';
  const isReceipt = noTax && !(f.balance > 0);
  const title = efris ? efris.docTitle : (isReceipt ? 'RECEIPT' : 'INVOICE');

  const itemRows = f.lines.map((l, idx) => `
      <tr>
        <td style="text-align: center;">${idx + 1}</td>
        <td>${esc(l.item)}${l.detail ? `<div class="item-unit">${esc(l.detail)}</div>` : ''}${l.unit ? `<div class="item-unit">${esc(l.unit)}</div>` : ''}</td>
        <td style="text-align: center;">${l.qty}</td>
        <td style="text-align: right;">${fmt(l.unitPrice)}</td>
        ${noTax ? '' : `<td style="text-align: right;">${Math.round(l.taxRate)}%</td>`}
        ${efris && !noTax ? `<td style="text-align: center; font-weight: bold;">${l.taxLetter}</td>` : ''}
        <td style="text-align: right; font-weight: bold;">${fmt(l.total)}</td>
      </tr>`).join('');

  const taxRows = f.taxRows.map(t => `
      <tr>
        <td style="font-weight: bold;">${esc(t.label)}</td>
        <td style="text-align: right;">${fmt(t.net)}</td>
        <td style="text-align: right;">${fmt(t.tax)}</td>
        <td style="text-align: right; font-weight: bold;">${fmt(t.gross)}</td>
      </tr>`).join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>${esc(title)} - ${esc(invoice.referenceNumber)}</title>
  <style>
    :root { --text-main: #0f172a; --text-secondary: #475569; --border-color: #cbd5e1; }
    @media print {
      @page { size: A4; margin: 12mm; }
      body { background: #fff !important; color: #000 !important; }
      .container { padding: 0 !important; max-width: 100% !important; }
    }
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: var(--text-main); background: #fff; margin: 0; padding: 0; }
    .container { max-width: 820px; margin: 0 auto; padding: 32px 36px; }
    .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid var(--border-color); padding-bottom: 20px; margin-bottom: 24px; }
    .company-details h2 { margin: 0 0 4px 0; font-size: 18px; font-weight: 800; }
    .company-details p { margin: 2px 0; font-size: 12px; color: var(--text-secondary); }
    .title-block { text-align: right; }
    .title-block h1 { margin: 0; font-size: 24px; letter-spacing: 1px; }
    .efris-badge { display: inline-block; background: linear-gradient(135deg, #2563eb, #1d4ed8); color: #fff; font-size: 9px; font-weight: 800; letter-spacing: 1px; padding: 3px 8px; border-radius: 4px; margin-bottom: 6px; text-transform: uppercase; }
    .meta-details { margin-top: 6px; font-size: 12px; color: var(--text-secondary); }
    .meta-details p { margin: 2px 0; }
    .meta-details strong { color: var(--text-main); }
    .address-section { display: flex; justify-content: space-between; margin-bottom: 24px; gap: 30px; }
    .address-box { width: 48%; }
    .box-lbl { font-size: 10px; font-weight: 700; color: var(--text-secondary); text-transform: uppercase; letter-spacing: 0.5px; margin-bottom: 4px; border-bottom: 1px solid var(--border-color); padding-bottom: 2px; }
    .address-box p { margin: 3px 0; font-size: 12px; }
    .fiscal-box { margin-bottom: 24px; padding: 14px 20px; border: 1px solid var(--border-color); border-left: 4px solid #1d4ed8; border-radius: 8px; background: #f8fafc; }
    .fiscal-title { font-size: 11px; font-weight: 800; color: #1d4ed8; text-transform: uppercase; letter-spacing: 0.5px; margin-bottom: 8px; }
    .fiscal-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 4px 20px; font-size: 11px; }
    .fiscal-grid strong { color: var(--text-secondary); }
    table { width: 100%; border-collapse: collapse; font-size: 12px; margin-bottom: 24px; }
    th { background: #f1f5f9; padding: 10px 8px; text-align: left; font-size: 10px; font-weight: 700; color: var(--text-secondary); text-transform: uppercase; letter-spacing: 0.5px; border-bottom: 1.5px solid var(--border-color); }
    td { padding: 10px 8px; border-bottom: 1px solid #e2e8f0; vertical-align: top; }
    .item-unit { font-size: 10px; color: var(--text-secondary); margin-top: 3px; overflow-wrap: anywhere; }
    .summary-section { display: flex; justify-content: flex-end; margin-bottom: 24px; }
    .totals-box { width: 300px; }
    .total-row { display: flex; justify-content: space-between; padding: 4px 0; font-size: 12px; }
    .total-row.grand { border-top: 1.5px solid var(--text-main); margin-top: 6px; padding-top: 10px; font-size: 16px; font-weight: 700; }
    .tax-summary-table th { font-size: 9px; background: #f8fafc; padding: 6px 8px; }
    .tax-summary-table td { padding: 6px 8px; font-size: 11px; }
    .qr-block { text-align: center; margin-top: 20px; padding-top: 16px; border-top: 1px dashed var(--border-color); }
    .qr-block svg { width: 110px; height: 110px; display: inline-block; }
    .qr-block div { font-size: 10px; color: var(--text-secondary); font-weight: bold; margin-top: 6px; }
    .footer { margin-top: 30px; border-top: 1px solid var(--border-color); padding-top: 16px; font-size: 11px; color: var(--text-secondary); }
  </style>
</head>
<body>
  <div class="container">
    <div class="header">
      <div style="display: flex; gap: 14px; align-items: flex-start;">
      ${company.logo ? `<img src="${esc(company.logo)}" alt="" style="max-width: 150px; max-height: 70px; object-fit: contain;">` : ''}
      <div class="company-details">
        <h2>${esc(efris ? efris.sellerLegalName : company.name.toUpperCase())}</h2>
        ${company.address ? `<p>${esc(company.address)}</p>` : ''}
        ${company.phone ? `<p>Tel: ${esc(company.phone)}</p>` : ''}
        ${company.email ? `<p>Email: ${esc(company.email)}</p>` : ''}
        ${company.efrisTin ? `<p>TIN: <strong>${esc(company.efrisTin)}</strong></p>` : ''}
      </div>
      </div>
      <div class="title-block">
        ${efris ? '<div class="efris-badge">EFRIS</div>' : ''}
        <h1>${esc(title)}</h1>
        <div class="meta-details">
          <p>${(efris ? noTax : isReceipt) ? 'Receipt No' : 'Invoice No'}: <strong>${esc(efris ? efris.sellerRef : invoice.referenceNumber)}</strong></p>
          ${efris && efris.sellerRef !== invoice.referenceNumber ? `<p>Our Ref: <strong>${esc(invoice.referenceNumber)}</strong></p>` : ''}
          <p>Date: <strong>${esc(formatDate(invoice.issueDate || invoice.createdAt))}</strong></p>
          ${invoice.dueDate ? `<p>Due: <strong>${esc(formatDate(invoice.dueDate))}</strong></p>` : ''}
          ${servedBy ? `<p>Served by: <strong>${esc(servedBy)}</strong></p>` : ''}
        </div>
      </div>
    </div>

    <div class="address-section">
      <div class="address-box">
        <div class="box-lbl">Bill To</div>
        <p style="font-weight: bold; font-size: 13px;">${esc(invoice.customerName)}</p>
        ${invoice.customerTin ? `<p>TIN: <strong>${esc(invoice.customerTin)}</strong></p>` : ''}
      </div>
      <div class="address-box" style="text-align: right;">
        <div class="box-lbl">Status</div>
        <p style="font-weight: bold;">${esc(invoice.status)}</p>
        ${invoice.description ? `<p style="color: var(--text-secondary); font-size: 11px;">${esc(invoice.description)}</p>` : ''}
      </div>
    </div>

    ${efris ? `
    <div class="fiscal-box">
      <div class="fiscal-title">Section B: URA Fiscal Information</div>
      <div class="fiscal-grid">
        <div><strong>Document Type:</strong> ${esc(efris.documentType)}</div>
        <div><strong>FDN:</strong> <span style="font-weight: bold; color: #1d4ed8; font-size: 12px;">${esc(efris.fdn)}</span></div>
        <div><strong>Issued Date:</strong> ${esc(efris.issuedDate)}</div>
        <div><strong>Verification Code:</strong> <span style="font-variant-numeric: tabular-nums; font-weight: bold;">${esc(efris.verificationCode)}</span></div>
        <div><strong>Issued Time:</strong> ${esc(efris.issuedTime)}</div>
        <div><strong>Seller TIN:</strong> ${esc(efris.sellerTin)}</div>
      </div>
    </div>` : ''}

    <table>
      <thead>
        <tr>
          <th style="width: 40px; text-align: center;">#</th>
          <th>Description</th>
          <th style="width: 60px; text-align: center;">Qty</th>
          <th style="width: 100px; text-align: right;">Rate (${esc(cur)})</th>
          ${noTax ? '' : '<th style="width: 80px; text-align: right;">Tax Rate</th>'}
          ${efris && !noTax ? '<th style="width: 70px; text-align: center;">Tax Cat.</th>' : ''}
          <th style="width: 120px; text-align: right;">Amount (${esc(cur)})</th>
        </tr>
      </thead>
      <tbody>${itemRows}</tbody>
    </table>

    <div class="summary-section">
      <div class="totals-box">
        ${noTax && !(f.discount > 0) ? '' : `<div class="total-row"><span>Subtotal</span><span>${fmt(f.net)}</span></div>`}
        ${f.discount > 0 ? `<div class="total-row" style="color: #dc2626;"><span>Discount</span><span>-${fmt(f.discount)}</span></div>` : ''}
        ${noTax ? '' : `<div class="total-row"><span>VAT</span><span>${fmt(f.tax)}</span></div>`}
        <div class="total-row grand"><span>Total</span><span>${fmt(f.amount)} ${esc(cur)}</span></div>
        ${f.paid > 0 ? `<div class="total-row"><span>Paid</span><span>${fmt(f.paid)}</span></div>` : ''}
        <div class="total-row" style="font-weight: bold;"><span>Balance Due</span><span>${fmt(f.balance)} ${esc(cur)}</span></div>
        <div class="total-row" style="margin-top: 8px; border-top: 1px solid var(--border-color); padding-top: 8px; font-size: 11px;">
          <span>Payment Method</span><span style="font-weight: bold;">${esc(f.paymentMode)}</span>
        </div>
      </div>
    </div>

    ${efris ? `
    <div style="margin-top: 20px;">
      ${noTax ? '' : `
      <p style="font-size: 10px; font-weight: bold; color: var(--text-secondary); text-transform: uppercase; letter-spacing: 0.5px; margin: 0 0 6px 0;">Tax Category Summary</p>
      <table class="tax-summary-table">
        <thead><tr>
          <th>Tax Category</th>
          <th style="text-align: right; width: 100px;">Net Amount (${esc(cur)})</th>
          <th style="text-align: right; width: 100px;">Tax Amount (${esc(cur)})</th>
          <th style="text-align: right; width: 100px;">Gross Amount (${esc(cur)})</th>
        </tr></thead>
        <tbody>${taxRows}</tbody>
      </table>`}
      ${f.words ? `<p style="font-size: 11px; font-style: italic; color: var(--text-secondary); margin: 8px 0 0 0;">In words: ${esc(f.words)}</p>` : ''}
    </div>
    <div style="text-align: center; margin-top: 14px; font-size: 11px; font-weight: bold; border-top: 1px solid var(--border-color); padding-top: 12px; letter-spacing: 1px;">*** END OF ${efris.docTitle} ***</div>
    ` : (f.words ? `<p style="font-size: 11px; font-style: italic; color: var(--text-secondary); margin: 0;">In words: ${esc(f.words)}</p>` : '')}

    ${qrSvg ? `<div class="qr-block">${qrSvg}<div>Scan to verify on URA portal</div></div>` : ''}

    ${invoice.notes || invoice.terms ? `
    <div class="footer">
      ${invoice.notes ? `<p style="font-weight: bold; margin: 0 0 4px 0;">Notes</p><p style="margin: 0 0 8px 0; white-space: pre-wrap;">${esc(invoice.notes)}</p>` : ''}
      ${invoice.terms ? `<p style="font-weight: bold; margin: 0 0 4px 0;">Terms</p><p style="margin: 0; white-space: pre-wrap;">${esc(invoice.terms)}</p>` : ''}
    </div>` : ''}
  </div>
</body>
</html>`;
}

// ── Printing ────────────────────────────────────────────────────────────────

const FRAME_ID = 'yh-print-frame';

/**
 * Prints a standalone HTML document through a hidden frame, so only that
 * document prints, never the app around it.
 */
export function printHtmlDocument(html: string): void {
  document.getElementById(FRAME_ID)?.remove();
  const frame = document.createElement('iframe');
  frame.id = FRAME_ID;
  frame.tabIndex = -1;
  frame.setAttribute('aria-hidden', 'true');
  Object.assign(frame.style, { position: 'fixed', right: '0', bottom: '0', width: '0', height: '0', border: '0', visibility: 'hidden' });
  let printed = false;
  const print = () => {
    if (printed || !frame.isConnected) return;
    const win = frame.contentWindow;
    if (!win || win.location.href !== 'about:srcdoc') return;
    printed = true;
    try { win.focus(); win.print(); }
    catch { alert('Could not open the print dialog. Check that a printer is installed, then try again.'); }
  };
  frame.addEventListener('load', () => setTimeout(print, 100));
  setTimeout(print, 3000);
  frame.srcdoc = html;
  document.body.appendChild(frame);
}
