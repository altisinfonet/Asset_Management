import PDFDocument from 'pdfkit';
import type { TenancyService } from '../tenancy/index.js';
import { qrMatrix, toWinAnsi, type QrMatrix } from '../tagging/index.js';
import { reviewLabelCode, SHEET_LABELS } from './reset.js';

/** One asset label on the reviewer sheet. */
export interface SheetLabel {
  tag: string;
  name: string;
  labelCode: string;
}

/**
 * The sheet's labels: the assets whose label codes the reset fixes ({@link reviewLabelCode}), in order. A label
 * whose asset is missing (the organisation was never reset) is left out.
 */
export async function reviewSheetLabels(
  tenancy: TenancyService,
  tenantId: string,
  slug: string,
): Promise<SheetLabel[]> {
  const codes = Array.from({ length: SHEET_LABELS }, (_, i) => reviewLabelCode(slug, i));
  const rows = await tenancy.withTenantTx({ tenantId }, (trx) =>
    trx.asset.findMany({
      where: { label_code: { in: codes } },
      select: { asset_tag: true, name: true, label_code: true },
    }),
  );
  return codes
    .map((code) => rows.find((r) => r.label_code === code))
    .filter((r): r is NonNullable<typeof r> => !!r)
    .map((r) => ({ tag: r.asset_tag, name: r.name ?? '', labelCode: r.label_code }));
}

const MM = 72 / 25.4;

function drawQr(doc: PDFKit.PDFDocument, qr: QrMatrix, x: number, y: number, side: number): void {
  const module = side / (qr.size + 8);
  const ox = x + 4 * module;
  const oy = y + 4 * module;
  for (let row = 0; row < qr.size; row++) {
    for (let col = 0; col < qr.size; col++) {
      if (qr.dark[row * qr.size + col] === 1)
        doc.rect(ox + col * module, oy + row * module, module, module);
    }
  }
  doc.fill('#000000');
}

/**
 * The printable reviewer sheet (A4, one page, English: the stores review in English): how to sign in (the email,
 * never the password, which is printed once by the CLI and pasted into the store's review notes), a QR of the web
 * sign-in page, and the demo organisation's asset labels to scan with the phone. Their QR codes are the same after
 * every reset, so a printed sheet stays valid.
 */
export async function renderReviewSheet(input: {
  webBaseUrl: string;
  reviewerEmail: string;
  slug: string;
  labels: SheetLabel[];
}): Promise<Buffer> {
  const base = input.webBaseUrl.replace(/\/+$/, '');
  const doc = new PDFDocument({
    size: 'A4',
    margin: 20 * MM,
    info: { Title: 'App Review demo sheet', Producer: 'Asset Tracker', Creator: 'Asset Tracker' },
  });
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const finished = new Promise<void>((resolve, reject) => {
    doc.on('end', resolve);
    doc.on('error', reject);
  });

  const left = 20 * MM;
  doc
    .font('Helvetica-Bold')
    .fontSize(18)
    .text('Asset Tracker: App Review demo organisation', left, 20 * MM);
  doc.moveDown(0.5).font('Helvetica').fontSize(10.5);
  const steps = [
    '1. Open the Asset Tracker app and tap Sign in.',
    `2. Email: ${input.reviewerEmail}`,
    '3. Password: the one given in the App Review notes (it is not printed here).',
    '4. No second sign-in step is asked for. The account works only in this demo organisation.',
    '5. Tap Scan and point the camera at one of the labels below: the asset opens.',
    '6. The demo data is put back every night, so anything you change is undone the next day.',
  ];
  for (const s of steps) doc.text(toWinAnsi(s), { width: 120 * MM });

  const signInQr = 32 * MM;
  drawQr(doc, qrMatrix(`${base}/login`), 210 * MM - 20 * MM - signInQr, 30 * MM, signInQr);
  doc
    .font('Helvetica')
    .fontSize(7.5)
    .text('Web sign-in', 210 * MM - 20 * MM - signInQr, 30 * MM + signInQr + 1 * MM, {
      width: signInQr,
      align: 'center',
    });

  // the labels: 3 columns of 2 rows, each a QR with its tag and name
  const top = 95 * MM;
  const cellW = (170 * MM) / 3;
  const cellH = 75 * MM;
  const qrSide = 45 * MM;
  input.labels.forEach((label, i) => {
    const x = left + (i % 3) * cellW;
    const y = top + Math.floor(i / 3) * cellH;
    doc
      .lineWidth(0.5)
      .strokeColor('#999999')
      .rect(x + 2 * MM, y, cellW - 4 * MM, cellH - 4 * MM)
      .stroke();
    drawQr(
      doc,
      qrMatrix(`${base}/s/${label.labelCode}`),
      x + (cellW - qrSide) / 2,
      y + 3 * MM,
      qrSide,
    );
    doc
      .fillColor('#000000')
      .font('Helvetica-Bold')
      .fontSize(11)
      .text(toWinAnsi(label.tag), x + 4 * MM, y + qrSide + 5 * MM, {
        width: cellW - 8 * MM,
        align: 'center',
      });
    doc
      .font('Helvetica')
      .fontSize(8.5)
      .text(toWinAnsi(label.name), {
        width: cellW - 8 * MM,
        align: 'center',
        height: 10 * MM,
        ellipsis: true,
      });
  });
  doc
    .font('Helvetica')
    .fontSize(7.5)
    .fillColor('#555555')
    .text(
      toWinAnsi(`Organisation ${input.slug}. All names and data in it are made up.`),
      left,
      285 * MM - 20 * MM,
      { width: 170 * MM, align: 'center' },
    );
  doc.end();
  await finished;
  return Buffer.concat(chunks);
}
