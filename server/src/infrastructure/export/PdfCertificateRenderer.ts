import { readFileSync } from 'node:fs';
import path from 'node:path';
import { PDFDocument as PdfLibDocument } from 'pdf-lib';
import PDFDocument from 'pdfkit';
import type { CertificateVisuals } from '@application/use-cases/certification/CertificateVisualSettings';
import { CertificatePdfRenderer } from '@application/ports/CertificatePdfRenderer';
import { CertificateText } from '@domain/certification/certificateDocument';

const NAVY = '#14456e';
const INK = '#111111';
const GREY = '#6b6b6b';
const PAGE = { width: 841.89, height: 595.28 }; // A4 horizontal
const BAND = { x: 57, width: 726, height: 13.4, top: 39.5, bottom: 541.5 };
const TEXT = { x: 126, width: 592 };

const isPdf = (file: Buffer) => file.subarray(0, 5).toString('latin1') === '%PDF-';

let cachedBand: Buffer | undefined;
const band = () => (cachedBand ??= readFileSync(path.resolve(process.cwd(), 'assets/certificate-band.jpg')));

/**
 * Certificado A4 horizontal de una sola página con la disposición del modelo de la escuela. El fondo es el diseño que se haya
 * cargado (PDF o imagen a página completa) o, si no hay, las franjas del modelo con el sello como marca de agua.
 */
export class PdfCertificateRenderer implements CertificatePdfRenderer {
  async render(text: CertificateText, visuals: CertificateVisuals = {}): Promise<Buffer> {
    const design = visuals.design;
    const content = await this.draw(text, visuals, design && !isPdf(design) ? design : undefined);
    return design && isPdf(design) ? this.over(design, content, text) : content;
  }

  /** Pone el contenido (con fondo transparente) encima de la primera página del diseño en PDF. */
  private async over(design: Buffer, content: Buffer, text: CertificateText): Promise<Buffer> {
    const output = await PdfLibDocument.create();
    const page = output.addPage([PAGE.width, PAGE.height]);
    const [background] = await output.embedPdf(design, [0]);
    const [foreground] = await output.embedPdf(content, [0]);
    page.drawPage(background!, { x: 0, y: 0, width: PAGE.width, height: PAGE.height });
    page.drawPage(foreground!, { x: 0, y: 0, width: PAGE.width, height: PAGE.height });
    output.setTitle(`Certificado ${text.numberLine}`);
    return Buffer.from(await output.save());
  }

  private draw(text: CertificateText, visuals: CertificateVisuals, designImage?: Buffer): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      // Márgenes en cero: toda la colocación es explícita y ninguna línea puede abrir una segunda página.
      const doc = new PDFDocument({ size: [PAGE.width, PAGE.height], margin: 0, info: { Title: `Certificado ${text.numberLine}` } });
      const chunks: Buffer[] = [];
      doc.on('data', (chunk: Buffer) => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      if (designImage) doc.image(designImage, 0, 0, { width: PAGE.width, height: PAGE.height });
      else if (!visuals.design) this.background(doc, visuals.watermark);

      if (visuals.universityLogo) doc.image(visuals.universityLogo, 94, 71, { fit: [236, 60], valign: 'center' });
      if (visuals.extraLogo) doc.image(visuals.extraLogo, (PAGE.width - 120) / 2, 71, { fit: [120, 60], align: 'center', valign: 'center' });
      if (visuals.facultyLogo) doc.image(visuals.facultyLogo, 686, 69, { fit: [70, 68], align: 'center', valign: 'center' });

      doc.font('Helvetica-Bold').fontSize(46).fillColor(NAVY).text(text.title, 0, 153, { width: PAGE.width, align: 'center', lineBreak: false });
      doc.font('Helvetica').fontSize(11).fillColor(INK).text(text.intro, TEXT.x + 3, 215, { width: TEXT.width - 6, lineGap: 3 });

      // Un nombre muy largo se achica hasta caber en una línea.
      let nameSize = 22;
      doc.font('Helvetica-Bold');
      while (nameSize > 12 && doc.fontSize(nameSize).widthOfString(text.name) > TEXT.width) nameSize -= 1;
      doc.fontSize(nameSize).fillColor(INK).text(text.name, TEXT.x, 297 - nameSize, { width: TEXT.width, align: 'center', lineBreak: false });
      doc.moveTo(TEXT.x, 302).lineTo(TEXT.x + TEXT.width, 302).lineWidth(0.6).strokeColor('#888888').stroke();

      this.body(doc, text, TEXT.x, 312);

      doc.font('Helvetica').fontSize(11).fillColor(INK).text(text.dateLine, TEXT.x, 388, { width: TEXT.width, align: 'right', lineBreak: false });
      if (visuals.signature) doc.image(visuals.signature, (PAGE.width - 190) / 2, 408, { fit: [190, 60], align: 'center', valign: 'bottom' });
      this.signature(doc, text.signatory);
      doc.font('Helvetica').fontSize(11).fillColor(GREY).text(text.numberLine, 65, 560, { lineBreak: false });
      doc.end();
    });
  }

  private background(doc: PDFKit.PDFDocument, watermark?: Buffer): void {
    doc.image(band(), BAND.x, BAND.top, { width: BAND.width, height: BAND.height });
    doc.save();
    doc.translate(0, BAND.bottom + BAND.height).scale(1, -1);
    doc.image(band(), BAND.x, 0, { width: BAND.width, height: BAND.height });
    doc.restore();
    if (watermark) {
      doc.save().opacity(0.15);
      doc.image(watermark, (PAGE.width - 242) / 2, 255, { fit: [242, 242], align: 'center', valign: 'center' });
      doc.restore();
    }
  }

  private body(doc: PDFKit.PDFDocument, text: CertificateText, x: number, y: number): void {
    doc.fontSize(11).fillColor(INK);
    text.body.forEach((segment, index) => {
      doc.font(segment.bold ? 'Helvetica-Bold' : 'Helvetica');
      // El ancho de la columna se da solo en la primera llamada: en las continuaciones pdfkit lo contaría desde la posición actual y el texto
      // se saldría del margen derecho después de un tramo en negrita.
      const options = { align: 'left' as const, lineGap: 3, continued: index < text.body.length - 1 };
      if (index === 0) doc.text(segment.text, x, y, { ...options, width: TEXT.width });
      else doc.text(segment.text, options);
    });
  }

  private signature(doc: PDFKit.PDFDocument, lines: string[]): void {
    const w = 255;
    const x = (PAGE.width - w) / 2;
    let y = 472;
    doc.moveTo(x, y).lineTo(x + w, y).lineWidth(0.6).strokeColor('#777777').stroke();
    y += 4;
    lines.forEach((line, index) => {
      doc.font(index === 1 ? 'Helvetica-Bold' : 'Helvetica').fontSize(index === 0 ? 9 : 7.5).fillColor(GREY).text(line, x - 60, y, { width: w + 120, align: 'center', lineBreak: false });
      y += index === 0 ? 12 : 10;
    });
  }
}
