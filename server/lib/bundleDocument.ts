import PDFDocument from 'pdfkit';

export type BundleDocumentLine = {
  requestRef: string;
  assetCategory: string;
  assetTypeName: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
};

export type BundleDocumentData = {
  ref: string;
  token: string;
  createdAt: Date;
  forwardedByName: string;
  forwardedByRole: string;
  forwardedByEmail: string;
  recipientName: string;
  recipientRole: string;
  recipientEmail: string;
  note?: string | null;
  operationalExpenses: number;
  lines: BundleDocumentLine[];
  viewUrl: string;
};

const money = (value: number) =>
  `NGN ${Number(value || 0).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const truncated = (value: string, length: number) =>
  value.length > length ? `${value.slice(0, length - 1)}…` : value;

/**
 * The bundle request document sent to the receiving lead. It is generated from
 * the same rows shown on screen, so the PDF can never disagree with the system.
 */
export function buildBundlePdf(data: BundleDocumentData): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 40, info: { Title: `${data.ref} bundle request` } });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const left = 40;
    const right = 555;
    const width = right - left;

    doc.rect(left, 40, width, 58).fill('#0f3d5c');
    doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(17).text('I4nnova Asset Management', left + 14, 52);
    doc.font('Helvetica').fontSize(9.5).text('Stock Manager bundle request', left + 14, 76);
    doc.font('Helvetica-Bold').fontSize(11).text(data.ref, left, 56, { width, align: 'right' });
    doc.font('Helvetica').fontSize(8).text(`Tracking ${data.token}`, left, 74, { width, align: 'right' });

    let y = 116;
    doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(11).text('Forwarded for review', left, y);
    y += 18;

    const detail = (label: string, value: string) => {
      doc.font('Helvetica-Bold').fontSize(8).fillColor('#64748b').text(label.toUpperCase(), left, y, { width: 150 });
      doc.font('Helvetica').fontSize(9.5).fillColor('#0f172a').text(value, left + 155, y, { width: width - 155 });
      y += 15;
    };
    detail('From', `${data.forwardedByName} (${data.forwardedByRole})\n${data.forwardedByEmail}`);
    detail('To', `${data.recipientName} (${data.recipientRole})\n${data.recipientEmail}`);
    detail(
      'Date and time',
      data.createdAt.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }),
    );
    if (data.note) detail('Note', data.note);

    y += 6;
    const columns = [
      { label: 'Request', x: left, w: 62 },
      { label: 'Category', x: left + 62, w: 92 },
      { label: 'Asset type', x: left + 154, w: 118 },
      { label: 'Qty', x: left + 272, w: 26, align: 'right' as const },
      { label: 'Unit price', x: left + 300, w: 72, align: 'right' as const },
      { label: 'Line total', x: left + 376, w: 78, align: 'right' as const },
    ];

    doc.rect(left, y, width, 20).fill('#eef4f8');
    doc.fillColor('#0f3d5c').font('Helvetica-Bold').fontSize(7.5);
    for (const column of columns) {
      doc.text(column.label.toUpperCase(), column.x + 3, y + 6, {
        width: column.w - 6,
        align: column.align ?? 'left',
      });
    }
    y += 20;

    doc.font('Helvetica').fontSize(8).fillColor('#0f172a');
    for (const [index, line] of data.lines.entries()) {
      if (y > 690) {
        doc.addPage();
        y = 50;
      }
      if (index % 2 === 0) doc.rect(left, y, width, 18).fill('#f8fafc');
      doc.fillColor('#0f172a');
      const cells = [
        line.requestRef,
        line.assetCategory,
        line.assetTypeName,
        String(line.quantity),
        money(line.unitPrice),
        money(line.lineTotal),
      ];
      cells.forEach((cell, i) => {
        const column = columns[i];
        doc.text(truncated(cell, i === 2 ? 30 : 20), column.x + 3, y + 5, {
          width: column.w - 6,
          align: column.align ?? 'left',
        });
      });
      y += 18;
    }

    y += 10;
    const subtotal = data.lines.reduce((sum, line) => sum + line.lineTotal, 0);
    const summary = (label: string, value: string, bold = false) => {
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(bold ? 10 : 9).fillColor('#0f172a');
      doc.text(label, left + 300, y, { width: 150 });
      doc.text(value, left + 450, y, { width: 105, align: 'right' });
      y += 15;
    };
    summary(`Items subtotal (${data.lines.length})`, money(subtotal));
    summary('Operational expenses', money(data.operationalExpenses));
    doc.moveTo(left + 300, y - 3).lineTo(right, y - 3).strokeColor('#cbd5e1').stroke();
    y += 2;
    summary('Bundle total', money(subtotal + data.operationalExpenses), true);

    doc.font('Helvetica').fontSize(8).fillColor('#64748b').text(
      'Review this bundle in the system (sign-in required):',
      left,
      y + 18,
      { width },
    );
    doc.fillColor('#1d6fa5').text(data.viewUrl, left, y + 31, { width, link: data.viewUrl });
    doc.fillColor('#94a3b8').fontSize(7.5).text(
      `This document was generated from the live request record on ${new Date().toLocaleString('en-GB')}. ` +
        `Bundle reference ${data.ref}, tracking ${data.token}.`,
      left,
      780,
      { width },
    );

    doc.end();
  });
}
