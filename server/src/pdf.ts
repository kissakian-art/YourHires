import { collectibleBalance } from './invoice-service';
// Server-side PDF generation (pdfkit — pure JS, no Chromium, safe for the Tauri desktop bundle).
// Produces professional, downloadable documents: invoices, booking/deposit receipts and
// rental-order / dispatch notes. Streams directly to an Express response.
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import type { Response } from 'express';

const ACCENT = '#2563eb';
const INK = '#0f172a';
const MUTED = '#64748b';
const LINE = '#e2e8f0';

type Company = {
  name: string;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
  currencySymbol?: string | null;
  efrisTin?: string | null;
};

// One priced line as stored on an invoice.
type InvoiceLine = {
  description: string;
  quantity: number | string;
  rentalDays?: number;
  unitPrice: number | string;
  discount?: number | string;
  taxRatePercent?: number | string;
  taxCode?: string;
  lineNet: number | string;
  lineTax: number | string;
  lineTotal: number | string;
};

function money(sym: string, n: number | string) {
  return `${sym} ${Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
}

function fmtDate(d: Date | string | null | undefined) {
  if (!d) return '—';
  const dt = new Date(d);
  if (isNaN(dt.getTime())) return String(d);
  return dt.toISOString().split('T')[0];
}

// Shared page furniture. Returns the y-coordinate below the header block.
function header(doc: PDFKit.PDFDocument, company: Company, title: string, ref: string) {
  const top = 50;
  // Accent bar
  doc.rect(0, 0, doc.page.width, 6).fill(ACCENT);

  // Company block (left)
  doc.fillColor(INK).font('Helvetica-Bold').fontSize(18).text(company.name, 50, top);
  doc.font('Helvetica').fontSize(9).fillColor(MUTED);
  const lines = [company.address, company.phone, company.email].filter(Boolean) as string[];
  let cy = doc.y + 2;
  lines.forEach(l => { doc.text(l, 50, cy, { width: 260 }); cy = doc.y; });

  // Document title block (right)
  doc.font('Helvetica-Bold').fontSize(22).fillColor(ACCENT)
    .text(title.toUpperCase(), 320, top, { width: 225, align: 'right' });
  doc.font('Helvetica').fontSize(9).fillColor(MUTED)
    .text(`Ref: ${ref}`, 320, doc.y + 2, { width: 225, align: 'right' })
    .text(`Issued: ${fmtDate(new Date())}`, { width: 225, align: 'right' });

  const y = Math.max(cy, doc.y) + 16;
  doc.moveTo(50, y).lineTo(545, y).lineWidth(1).strokeColor(LINE).stroke();
  return y + 16;
}

function footer(doc: PDFKit.PDFDocument, note: string) {
  const y = 770;
  doc.moveTo(50, y).lineTo(545, y).lineWidth(1).strokeColor(LINE).stroke();
  doc.font('Helvetica').fontSize(8).fillColor(MUTED)
    .text(note, 50, y + 8, { width: 495, align: 'center' });
}

// Two-column "meta" row: Bill-To on the left, key/value pairs on the right.
function metaBlock(doc: PDFKit.PDFDocument, y: number, billToLabel: string, billToName: string, rows: Array<[string, string]>) {
  doc.font('Helvetica-Bold').fontSize(8).fillColor(MUTED).text(billToLabel.toUpperCase(), 50, y);
  doc.font('Helvetica-Bold').fontSize(12).fillColor(INK).text(billToName, 50, doc.y + 2, { width: 260 });

  let ry = y;
  rows.forEach(([k, v]) => {
    doc.font('Helvetica').fontSize(9).fillColor(MUTED).text(k, 320, ry, { width: 120, align: 'right' });
    doc.font('Helvetica-Bold').fontSize(9).fillColor(INK).text(v, 445, ry, { width: 100, align: 'right' });
    ry += 15;
  });
  return Math.max(doc.y, ry) + 14;
}

// Simple line-items table. Columns: description | rate | qty/period | amount.
function itemsTable(
  doc: PDFKit.PDFDocument, y: number, sym: string,
  rows: Array<{ desc: string; rate?: string; qty?: string; amount: string }>
) {
  const cols = { desc: 50, rate: 300, qty: 390, amount: 470 };
  doc.font('Helvetica-Bold').fontSize(8).fillColor(MUTED);
  doc.text('DESCRIPTION', cols.desc, y);
  doc.text('RATE', cols.rate, y, { width: 80, align: 'right' });
  doc.text('QTY / PERIOD', cols.qty, y, { width: 70, align: 'right' });
  doc.text('AMOUNT', cols.amount, y, { width: 75, align: 'right' });
  y += 14;
  doc.moveTo(50, y).lineTo(545, y).lineWidth(1).strokeColor(LINE).stroke();
  y += 8;

  doc.font('Helvetica').fontSize(9).fillColor(INK);
  rows.forEach(r => {
    const startY = y;
    doc.text(r.desc, cols.desc, y, { width: 240 });
    const descBottom = doc.y;
    doc.text(r.rate || '', cols.rate, startY, { width: 80, align: 'right' });
    doc.text(r.qty || '', cols.qty, startY, { width: 70, align: 'right' });
    doc.font('Helvetica-Bold').text(r.amount, cols.amount, startY, { width: 75, align: 'right' });
    doc.font('Helvetica');
    y = Math.max(descBottom, startY + 12) + 6;
    doc.moveTo(50, y - 3).lineTo(545, y - 3).lineWidth(0.5).strokeColor(LINE).stroke();
  });
  return y + 6;
}

// Right-aligned totals stack; the last row is emphasised.
function totals(doc: PDFKit.PDFDocument, y: number, rows: Array<[string, string, boolean?]>) {
  rows.forEach(([label, value, strong]) => {
    doc.font(strong ? 'Helvetica-Bold' : 'Helvetica').fontSize(strong ? 12 : 9)
      .fillColor(strong ? INK : MUTED)
      .text(label, 320, y, { width: 120, align: 'right' });
    doc.font('Helvetica-Bold').fontSize(strong ? 12 : 9).fillColor(strong ? ACCENT : INK)
      .text(value, 445, y, { width: 100, align: 'right' });
    y += strong ? 20 : 16;
  });
  return y;
}

function statusStamp(doc: PDFKit.PDFDocument, y: number, label: string, paid: boolean) {
  const color = paid ? '#16a34a' : '#dc2626';
  doc.font('Helvetica-Bold').fontSize(11).fillColor(color)
    .text(label.toUpperCase(), 50, y);
}

function startDoc(res: Response, filename: string) {
  const doc = new PDFDocument({ size: 'A4', margin: 50 });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${filename}"`);
  doc.pipe(res);
  return doc;
}

// ── Invoice: the A4 layout the YourBooks POS uses ──────────────────────────
// Mirrors client/src/invoiceTemplates.ts (invoiceA4Html), so the downloaded PDF
// and the printed A4 page are the same document. Change one, change the other.

const A4 = {
  main: '#0f172a', secondary: '#475569', border: '#cbd5e1', rowLine: '#e2e8f0',
  band: '#f1f5f9', panel: '#f8fafc', blue: '#1d4ed8',
  left: 40, right: 555, bottom: 800,
};

const TAX_LETTERS: Record<string, string> = { '01': 'A', '02': 'B', '03': 'C', '04': 'D', '05': 'E', '11': 'F' };
const whole = (n: number) => Math.round(n).toLocaleString('en-US');
const longDate = (d: Date | string | null | undefined) => {
  if (!d) return '';
  const dt = new Date(d);
  return isNaN(dt.getTime()) ? String(d) : dt.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
};
const pick = (...vals: any[]) => vals.find(v => v !== undefined && v !== null && v !== '') ?? '';

/** The URA verification QR, drawn as vector squares: crisp at any zoom, no image library. */
function drawQr(doc: PDFKit.PDFDocument, text: string, x: number, y: number, size: number) {
  const qr = QRCode.create(text, { errorCorrectionLevel: 'M' });
  const n = qr.modules.size;
  const cell = size / n;
  doc.save().fillColor('#000');
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (qr.modules.get(r, c)) doc.rect(x + c * cell, y + r * cell, cell + 0.05, cell + 0.05);
    }
  }
  doc.fill().restore();
}

type InvoiceForPdf = {
  referenceNumber: string; customerName: string; customerTin?: string | null;
  amount: number | string; subtotal?: number | string; discountTotal?: number | string;
  taxTotal?: number | string; amountPaid?: number | string; amountCredited?: number | string;
  dueDate: Date | string; issueDate?: Date | string; createdAt?: Date | string;
  status: string; description: string; notes?: string | null; terms?: string | null;
  paymentMethod?: string | null; paymentDate?: Date | string | null; currency?: string | null;
  lineItems?: Array<InvoiceLine & { unitOfMeasure?: { code?: string; abbreviation?: string } | null }>;
  taxSummary?: Array<{ taxCode: string; label: string; net: number; tax: number; gross: number }>;
  amountInWords?: string;
  efrisFDN?: string | null; efrisVerificationCode?: string | null; efrisInvoiceNo?: string | null;
  efrisQRCode?: string | null; efrisFiscalizedAt?: Date | string | null;
  efrisInvoiceKind?: string | null; eInvoiceResponse?: any;
};

export function streamInvoicePdf(res: Response, company: Company & { vatRegistered?: boolean; logoData?: string | null }, invoice: InvoiceForPdf, servedBy = '') {
  const doc = new PDFDocument({ size: 'A4', margin: A4.left });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="Invoice-${invoice.referenceNumber}.pdf"`);
  doc.pipe(res);
  const { left: L, right: R } = A4;
  const W = R - L;
  const cur = invoice.currency || 'UGX';

  // ── What URA issued, if anything ──
  const raw: any = invoice.eInvoiceResponse || {};
  const resp: any = { ...(raw.fullEfrisResponse || {}), ...raw };
  const fd = resp.fiscalData || resp.fiscal_data || {};
  const seller = resp.seller || {};
  const fiscal = !!invoice.efrisFDN;
  const isReceipt = fiscal && (invoice.efrisInvoiceKind === '2'
    || String(pick(fd.invoiceKind, fd.invoice_kind, resp.invoiceKind)) === '2');
  // What URA issued decides; the setting only decides for an invoice not fiscalized.
  const noTax = fiscal ? isReceipt : company.vatRegistered === false;
  // A non-VAT invoice that is still owed is not yet a receipt (as on the printed copy).
  const owing = collectibleBalance(invoice) > 0;
  const plainReceipt = noTax && !owing;
  const title = fiscal ? (isReceipt ? 'E-RECEIPT' : 'TAX INVOICE') : (plainReceipt ? 'RECEIPT' : 'INVOICE');
  const fiscalisedAt = String(pick(resp.fiscalisedAt, resp.fiscalized_at,
    invoice.efrisFiscalizedAt ? new Date(invoice.efrisFiscalizedAt).toISOString() : ''));
  const sellerRef = String(pick(seller.referenceNumber, seller.reference_number, invoice.efrisInvoiceNo, invoice.referenceNumber));
  const sellerTin = String(pick(seller.tin, company.efrisTin));
  const uraItems: any[] = Array.isArray(resp.items) ? resp.items : [];

  // ── Lines, as printed (same rules as the A4 print) ──
  const amount = Number(invoice.amount) || 0;
  const src = invoice.lineItems || [];
  const lines = src.length ? src.map((l, i) => {
    const qty = Number(l.quantity) || 0;
    const days = Math.max(1, Number(l.rentalDays) || 1);
    const total = Number(l.lineTotal) || 0;
    const uraName = String(uraItems[i]?.item ?? uraItems[i]?.item_name ?? '').trim();
    const unit = l.unitOfMeasure?.abbreviation || l.unitOfMeasure?.code || '';
    const rate = Number(l.taxRatePercent) || 0;
    return {
      item: uraName || l.description,
      sub: [uraName && uraName !== l.description ? l.description : '',
        [days > 1 ? `${days} days` : '', unit ? `Unit: ${unit}` : ''].filter(Boolean).join(' · ')].filter(Boolean),
      qty: String(Math.round(qty * 1000) / 1000),
      price: qty > 0 ? total / (qty * days) : total,
      total,
      taxRate: rate <= 1 ? rate * 100 : rate,
      letter: TAX_LETTERS[l.taxCode || ''] || '',
    };
  }) : [{ item: invoice.description || 'Charges', sub: [] as string[], qty: '1', price: amount, total: amount, taxRate: 0, letter: '' }];
  const legacy = !src.length && !Number(invoice.subtotal) && !Number(invoice.taxTotal);
  const net = legacy ? amount : Number(invoice.subtotal) || 0;
  const tax = Number(invoice.taxTotal) || 0;
  const discount = Number(invoice.discountTotal) || 0;
  const paid = Number(invoice.amountPaid) || 0;
  const balance = collectibleBalance(invoice);
  const paymentMode = invoice.paymentMethod || (paid > 0 ? 'Part payment' : 'Credit');
  const words = String(pick(resp.summary?.amountInWords, resp.summary?.amount_in_words, invoice.amountInWords));

  /** Starts a new page when the next block would run off this one. */
  let y = 40;
  const ensure = (h: number) => { if (y + h > A4.bottom) { doc.addPage(); y = 40; return true; } return false; };
  /** A right-aligned "Label: value" with the value bold. */
  const rightPair = (label: string, value: string, at: number, size = 9) => {
    doc.font('Helvetica-Bold').fontSize(size);
    const vw = doc.widthOfString(value);
    doc.fillColor(A4.main).text(value, R - vw, at, { lineBreak: false });
    doc.font('Helvetica').fontSize(size);
    const lw = doc.widthOfString(`${label}: `);
    doc.fillColor(A4.secondary).text(`${label}: `, R - vw - lw, at, { lineBreak: false });
  };

  // ── Header: company left, document title right ──
  // Logo, then the business's details beside it.
  let textX = L;
  if (company.logoData) {
    try {
      doc.image(Buffer.from(company.logoData.split(',')[1], 'base64'), L, y, { fit: [70, 56] });
      textX = L + 82;
    } catch { /* an image the PDF library can't read: print without it */ }
  }
  const tw = 280 - (textX - L);
  doc.font('Helvetica-Bold').fontSize(15).fillColor(A4.main).text(company.name.toUpperCase(), textX, y, { width: tw });
  let ly = doc.y + 3;
  doc.font('Helvetica').fontSize(9).fillColor(A4.secondary);
  for (const t of [company.address, company.phone ? `Tel: ${company.phone}` : '', company.email ? `Email: ${company.email}` : '']) {
    if (!t) continue;
    doc.text(t, textX, ly, { width: tw }); ly = doc.y + 1.5;
  }
  if (company.efrisTin) {
    doc.font('Helvetica').fillColor(A4.secondary).text('TIN: ', textX, ly, { continued: true })
      .font('Helvetica-Bold').fillColor(A4.main).text(company.efrisTin);
    ly = doc.y + 1.5;
  }

  let ry = y;
  if (fiscal) {
    doc.font('Helvetica-Bold').fontSize(7);
    const bw = doc.widthOfString('EFRIS') + 14;
    doc.roundedRect(R - bw, ry, bw, 14, 3).fill(A4.blue);
    doc.fillColor('#fff').text('EFRIS', R - bw, ry + 4, { width: bw, align: 'center', characterSpacing: 0.8 });
    ry += 20;
  }
  doc.font('Helvetica-Bold').fontSize(20).fillColor(A4.main).text(title, 300, ry, { width: R - 300, align: 'right', characterSpacing: 0.8 });
  ry = doc.y + 4;
  rightPair((fiscal ? noTax : plainReceipt) ? 'Receipt No' : 'Invoice No', sellerRef, ry); ry += 13;
  if (fiscal && sellerRef !== invoice.referenceNumber) { rightPair('Our Ref', invoice.referenceNumber, ry); ry += 13; }
  rightPair('Date', longDate(invoice.issueDate || invoice.createdAt), ry); ry += 13;
  if (invoice.dueDate) { rightPair('Due', longDate(invoice.dueDate), ry); ry += 13; }
  if (servedBy) { rightPair('Served by', servedBy, ry); ry += 13; }

  y = Math.max(ly, ry, textX > L ? y + 58 : 0) + 10;
  doc.moveTo(L, y).lineTo(R, y).lineWidth(2).strokeColor(A4.border).stroke();
  y += 18;

  // ── Bill To | Status ──
  const boxW = 240;
  const boxLabel = (t: string, x: number, align: 'left' | 'right') => {
    doc.font('Helvetica-Bold').fontSize(7.5).fillColor(A4.secondary).text(t.toUpperCase(), x, y, { width: boxW, align, characterSpacing: 0.4 });
    doc.moveTo(x, y + 11).lineTo(x + boxW, y + 11).lineWidth(1).strokeColor(A4.border).stroke();
  };
  boxLabel('Bill To', L, 'left');
  boxLabel('Status', R - boxW, 'right');
  doc.font('Helvetica-Bold').fontSize(10.5).fillColor(A4.main).text(invoice.customerName, L, y + 16, { width: boxW });
  let by = doc.y + 2;
  if (invoice.customerTin) {
    doc.font('Helvetica').fontSize(9).fillColor(A4.main).text('TIN: ', L, by, { continued: true }).font('Helvetica-Bold').text(invoice.customerTin);
    by = doc.y;
  }
  doc.font('Helvetica-Bold').fontSize(9.5).fillColor(A4.main).text(invoice.status, R - boxW, y + 16, { width: boxW, align: 'right' });
  let sy = doc.y + 2;
  if (invoice.description) {
    doc.font('Helvetica').fontSize(8.5).fillColor(A4.secondary).text(invoice.description, R - boxW, sy, { width: boxW, align: 'right' });
    sy = doc.y;
  }
  y = Math.max(by, sy) + 14;

  // ── Section B: URA fiscal information ──
  if (fiscal) {
    const h = 76;
    doc.roundedRect(L, y, W, h, 6).fillAndStroke(A4.panel, A4.border);
    doc.rect(L, y, 4, h).fill(A4.blue);
    doc.font('Helvetica-Bold').fontSize(8.5).fillColor(A4.blue).text('SECTION B: URA FISCAL INFORMATION', L + 18, y + 12, { characterSpacing: 0.4 });
    const cell = (x: number, row: number, label: string, value: string, opts: { color?: string; mono?: boolean } = {}) => {
      const at = y + 30 + row * 14;
      doc.font('Helvetica-Bold').fontSize(8.5).fillColor(A4.secondary).text(`${label}: `, x, at, { continued: true })
        .font(opts.mono ? 'Courier-Bold' : (opts.color ? 'Helvetica-Bold' : 'Helvetica')).fillColor(opts.color || A4.main).text(value || '—');
    };
    const c2 = L + W / 2 + 8;
    cell(L + 18, 0, 'Document Type', String(pick(fd.documentType, fd.document_type, 'Original')));
    cell(c2, 0, 'FDN', invoice.efrisFDN!, { color: A4.blue });
    cell(L + 18, 1, 'Issued Date', String(pick(fd.issuedDate, fd.issued_date, fiscalisedAt.split('T')[0])));
    cell(c2, 1, 'Verification Code', String(pick(invoice.efrisVerificationCode, resp.verificationCode, fd.verificationCode)), { mono: true });
    cell(L + 18, 2, 'Issued Time', String(pick(fd.issuedTime, fd.issued_time, fiscalisedAt.split('T')[1]?.split('.')[0])));
    cell(c2, 2, 'Seller TIN', sellerTin);
    y += h + 14;
  }

  // ── Goods table ──
  type Col = { key: string; label: string; w: number; align: 'left' | 'right' | 'center' };
  const cols: Col[] = [
    { key: 'n', label: '#', w: 30, align: 'center' },
    { key: 'desc', label: 'Description', w: 0, align: 'left' },
    { key: 'qty', label: 'Qty', w: 45, align: 'center' },
    { key: 'rate', label: `Rate (${cur})`, w: 80, align: 'right' },
    ...(noTax ? [] : [{ key: 'tr', label: 'Tax Rate', w: 55, align: 'right' as const }]),
    ...(fiscal && !noTax ? [{ key: 'tc', label: 'Tax Cat.', w: 50, align: 'center' as const }] : []),
    { key: 'amt', label: `Amount (${cur})`, w: 95, align: 'right' },
  ];
  cols[1].w = W - cols.reduce((s, c) => s + c.w, 0);
  const xs: number[] = []; cols.reduce((x, c) => { xs.push(x); return x + c.w; }, L);
  const pad = 7;
  const tableHead = () => {
    doc.rect(L, y, W, 24).fill(A4.band);
    doc.moveTo(L, y + 24).lineTo(R, y + 24).lineWidth(1.5).strokeColor(A4.border).stroke();
    doc.font('Helvetica-Bold').fontSize(7.5).fillColor(A4.secondary);
    cols.forEach((c, i) => doc.text(c.label.toUpperCase(), xs[i] + pad, y + 9, { width: c.w - pad * 2, align: c.align, characterSpacing: 0.3, lineBreak: false }));
    y += 24;
  };
  ensure(60);
  tableHead();
  lines.forEach((l, idx) => {
    const descW = cols[1].w - pad * 2;
    doc.font('Helvetica').fontSize(9.5);
    let h = doc.heightOfString(l.item, { width: descW });
    doc.fontSize(8);
    for (const s of l.sub) h += doc.heightOfString(s, { width: descW }) + 2;
    const rowH = Math.max(h, 12) + pad * 2;
    if (ensure(rowH)) tableHead();
    const ty = y + pad;
    const val: Record<string, string> = {
      n: String(idx + 1), qty: l.qty, rate: whole(l.price),
      tr: `${Math.round(l.taxRate)}%`, tc: l.letter, amt: whole(l.total),
    };
    cols.forEach((c, i) => {
      if (c.key === 'desc') {
        doc.font('Helvetica').fontSize(9.5).fillColor(A4.main).text(l.item, xs[i] + pad, ty, { width: descW });
        for (const s of l.sub) doc.font('Helvetica').fontSize(8).fillColor(A4.secondary).text(s, xs[i] + pad, doc.y + 2, { width: descW });
        return;
      }
      doc.font(c.key === 'amt' || c.key === 'tc' ? 'Helvetica-Bold' : 'Helvetica').fontSize(9.5).fillColor(A4.main)
        .text(val[c.key], xs[i] + pad, ty, { width: c.w - pad * 2, align: c.align, lineBreak: false });
    });
    y += rowH;
    doc.moveTo(L, y).lineTo(R, y).lineWidth(1).strokeColor(A4.rowLine).stroke();
  });
  y += 14;

  // ── Totals ──
  const tx = R - 230;
  const totalRow = (label: string, value: string, opts: { bold?: boolean; color?: string; size?: number } = {}) => {
    const size = opts.size || 9.5;
    doc.font(opts.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size).fillColor(opts.color || A4.main);
    doc.text(label, tx, y, { width: 115, lineBreak: false });
    doc.text(value, tx + 115, y, { width: 115, align: 'right', lineBreak: false });
    y += size + 8;
  };
  ensure(150);
  if (!(noTax && !(discount > 0))) totalRow('Subtotal', whole(net));
  if (discount > 0) totalRow('Discount', `-${whole(discount)}`, { color: '#dc2626' });
  if (!noTax) totalRow('VAT', whole(tax));
  y += 2;
  doc.moveTo(tx, y).lineTo(R, y).lineWidth(1.5).strokeColor(A4.main).stroke();
  y += 9;
  totalRow('Total', `${whole(amount)} ${cur}`, { bold: true, size: 13 });
  if (paid > 0) totalRow('Paid', whole(paid));
  totalRow('Balance Due', `${whole(balance)} ${cur}`, { bold: true });
  doc.moveTo(tx, y).lineTo(R, y).lineWidth(1).strokeColor(A4.border).stroke();
  y += 8;
  doc.font('Helvetica').fontSize(8.5).fillColor(A4.main).text('Payment Method', tx, y, { width: 115, lineBreak: false });
  doc.font('Helvetica-Bold').text(paymentMode, tx + 115, y, { width: 115, align: 'right', lineBreak: false });
  y += 22;

  // ── Tax category summary, amount in words, end marker ──
  if (fiscal && !noTax && invoice.taxSummary?.length) {
    ensure(40 + invoice.taxSummary.length * 22);
    doc.font('Helvetica-Bold').fontSize(7.5).fillColor(A4.secondary).text('TAX CATEGORY SUMMARY', L, y, { characterSpacing: 0.4 });
    y += 14;
    const tcols = [{ l: 'Tax Category', w: W - 330, a: 'left' as const },
      { l: `Net Amount (${cur})`, w: 110, a: 'right' as const }, { l: `Tax Amount (${cur})`, w: 110, a: 'right' as const },
      { l: `Gross Amount (${cur})`, w: 110, a: 'right' as const }];
    const txs: number[] = []; tcols.reduce((x, c) => { txs.push(x); return x + c.w; }, L);
    doc.rect(L, y, W, 20).fill(A4.panel);
    doc.moveTo(L, y + 20).lineTo(R, y + 20).lineWidth(1.5).strokeColor(A4.border).stroke();
    doc.font('Helvetica-Bold').fontSize(7).fillColor(A4.secondary);
    tcols.forEach((c, i) => doc.text(c.l.toUpperCase(), txs[i] + 7, y + 7, { width: c.w - 14, align: c.a, lineBreak: false }));
    y += 20;
    for (const r of invoice.taxSummary) {
      const vals = [r.label, whole(r.net), whole(r.tax), whole(r.gross)];
      tcols.forEach((c, i) => doc.font(i === 0 || i === 3 ? 'Helvetica-Bold' : 'Helvetica').fontSize(9).fillColor(A4.main)
        .text(vals[i], txs[i] + 7, y + 6, { width: c.w - 14, align: c.a, lineBreak: false }));
      y += 21;
      doc.moveTo(L, y).lineTo(R, y).lineWidth(1).strokeColor(A4.rowLine).stroke();
    }
    y += 8;
  }
  if (words) {
    ensure(20);
    doc.font('Helvetica-Oblique').fontSize(9).fillColor(A4.secondary).text(`In words: ${words}`, L, y, { width: W });
    y = doc.y + 10;
  }
  if (fiscal) {
    ensure(30);
    doc.moveTo(L, y).lineTo(R, y).lineWidth(1).strokeColor(A4.border).stroke();
    doc.font('Helvetica-Bold').fontSize(9).fillColor(A4.main)
      .text(`*** END OF ${title} ***`, L, y + 10, { width: W, align: 'center', characterSpacing: 1 });
    y += 30;
  }

  // ── QR ──
  if (invoice.efrisQRCode) {
    ensure(112);
    doc.moveTo(L, y).lineTo(R, y).dash(3, { space: 3 }).lineWidth(1).strokeColor(A4.border).stroke().undash();
    y += 10;
    const size = 80;
    drawQr(doc, invoice.efrisQRCode, L + (W - size) / 2, y, size);
    y += size + 6;
    doc.font('Helvetica-Bold').fontSize(8).fillColor(A4.secondary).text('Scan to verify on URA portal', L, y, { width: W, align: 'center' });
    y = doc.y + 10;
  }

  // ── Notes and terms ──
  if (invoice.notes || invoice.terms) {
    ensure(50);
    y += 10;
    doc.moveTo(L, y).lineTo(R, y).lineWidth(1).strokeColor(A4.border).stroke();
    y += 12;
    for (const [label, text] of [['Notes', invoice.notes], ['Terms', invoice.terms]] as const) {
      if (!text) continue;
      doc.font('Helvetica-Bold').fontSize(8.5).fillColor(A4.secondary).text(label, L, y);
      doc.font('Helvetica').fontSize(8.5).text(text, L, doc.y + 2, { width: W });
      y = doc.y + 8;
    }
  }

  doc.end();
}

export function streamBookingReceiptPdf(res: Response, company: Company, booking: {
  bookingNumber: string; customerName: string; contactInfo?: string | null;
  estimatedTotalCost: number | string; depositAmount: number | string; depositPaid: boolean;
  depositPaidDate?: Date | string | null; depositMethod?: string | null; scheduledPickupDate?: Date | string | null;
  scheduledReturnDate?: Date | string | null; status: string;
}) {
  const sym = company.currencySymbol || 'UGX';
  const doc = startDoc(res, `Receipt-${booking.bookingNumber}.pdf`);

  let y = header(doc, company, 'Deposit Receipt', booking.bookingNumber);
  y = metaBlock(doc, y, 'Received From', booking.customerName, [
    ['Booking:', booking.bookingNumber],
    ['Paid On:', fmtDate(booking.depositPaidDate)],
    ...(booking.depositMethod ? [['Paid By:', booking.depositMethod.replace('_', ' ')] as [string, string]] : []),
    ['Status:', booking.status],
  ]);
  if (booking.contactInfo) {
    doc.font('Helvetica').fontSize(9).fillColor(MUTED).text(booking.contactInfo, 50, y);
    y = doc.y + 10;
  }
  y = itemsTable(doc, y, sym, [
    { desc: `Booking deposit — ${booking.bookingNumber}`, qty: '1', amount: money(sym, booking.depositAmount) },
  ]);
  const balance = Number(booking.estimatedTotalCost) - Number(booking.depositAmount);
  y = totals(doc, y + 4, [
    ['Estimated Total', money(sym, booking.estimatedTotalCost)],
    ['Deposit Paid', money(sym, booking.depositAmount)],
    ['Balance on Pickup', money(sym, balance), true],
  ]);
  statusStamp(doc, y + 10, booking.depositPaid ? 'Deposit Received' : 'Deposit Pending', booking.depositPaid);

  footer(doc, `This is a payment confirmation receipt. ${company.name} — Generated by YourHires.`);
  doc.end();
}

export function streamRentalOrderPdf(res: Response, company: Company, order: {
  companyOrderNumber: string; customerName: string; checkoutDate: Date | string;
  expectedReturnDate: Date | string; status: string; estimatedTotal: number | string;
  totalLateFeeCalculated?: number | string; totalReplacementFeeCalculated?: number | string;
  lineItems: Array<{ itemType: string; quantity: number; dailyRate: number | string;
    item?: { name: string } | null; asset?: { name: string; serialNumber: string } | null;
    consumable?: { name: string } | null; }>;
}) {
  const sym = company.currencySymbol || 'UGX';
  const doc = startDoc(res, `Order-${order.companyOrderNumber}.pdf`);

  let y = header(doc, company, 'Dispatch Note', order.companyOrderNumber);
  y = metaBlock(doc, y, 'Dispatched To', order.customerName, [
    ['Checked Out:', fmtDate(order.checkoutDate)],
    ['Expected Return:', fmtDate(order.expectedReturnDate)],
    ['Status:', order.status],
  ]);

  const rows = order.lineItems.map(li => {
    const name = li.item?.name || (li.asset ? `${li.asset.name} (${li.asset.serialNumber})` : '') || li.consumable?.name || 'Item';
    const lineTotal = Number(li.dailyRate) * li.quantity;
    return {
      desc: `${name}  ·  ${li.itemType}`,
      rate: money(sym, li.dailyRate) + '/day',
      qty: String(li.quantity),
      amount: money(sym, lineTotal),
    };
  });
  y = itemsTable(doc, y, sym, rows.length ? rows : [{ desc: 'No line items recorded', amount: money(sym, 0) }]);

  const totalRows: Array<[string, string, boolean?]> = [['Estimated Total', money(sym, order.estimatedTotal)]];
  if (Number(order.totalLateFeeCalculated) > 0) totalRows.push(['Late Fees', money(sym, order.totalLateFeeCalculated!)]);
  if (Number(order.totalReplacementFeeCalculated) > 0) totalRows.push(['Damage / Loss', money(sym, order.totalReplacementFeeCalculated!)]);
  const grand = Number(order.estimatedTotal) + Number(order.totalLateFeeCalculated || 0) + Number(order.totalReplacementFeeCalculated || 0);
  totalRows.push(['Grand Total', money(sym, grand), true]);
  y = totals(doc, y + 4, totalRows);

  footer(doc, `Please inspect all items on receipt. ${company.name} — Generated by YourHires.`);
  doc.end();
}
