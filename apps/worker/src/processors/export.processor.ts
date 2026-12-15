import { Job } from 'bullmq';
import { PrismaClient } from '@prisma/client';
import AdmZip from 'adm-zip';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import { exportRendererVersion } from '@sanadi/shared';
import { render as shapeArabic } from 'bidi-shaper';
import PDFDocument from 'pdfkit';
import {
  Document as DocxDocument, Packer, Paragraph, TextRun, Table, TableCell, TableRow,
  HeadingLevel, AlignmentType, WidthType, BorderStyle, ImageRun, PageBreak, PageOrientation,
} from 'docx';
import { getObject, putObject, buildGeneratedKey } from '../storage';
import {
  buildLatexExport,
  buildTextExport,
  collectLatexAssets,
  contentTypeForFormat,
  sourceTableRows,
  translatedTableRows,
  validateExportJob,
  type ExportJobData,
} from './export-format';

const prisma = new PrismaClient();

interface ExportImage {
  data: Buffer;
  mimeType: string;
  widthPt?: number;
  heightPt?: number;
  fileName?: string;
}

interface Segment {
  type: string;
  orderIndex: number;
  source: string;
  translated: string | null;
  translatable: boolean;
  metadata: Record<string, unknown>;
  image?: ExportImage;
}

interface PageSetup {
  widthTwips: number;
  heightTwips: number;
  orientation: 'portrait' | 'landscape';
  margin: { top: number; right: number; bottom: number; left: number };
}

function normalizeRows(rows: string[][]): string[][] {
  if (!rows.length) return [];
  const columns = Math.max(...rows.map((row) => row.length));
  return rows.map((row) => [...row, ...Array.from({ length: columns - row.length }, () => '')]);
}

/** The first block carries the page size/margins Word stored for the section. */
function findPageSetup(segments: Segment[]): PageSetup | undefined {
  for (const segment of segments) {
    const value = segment.metadata.pageSetup;
    if (value && typeof value === 'object') {
      const setup = value as Partial<PageSetup>;
      if (typeof setup.widthTwips === 'number' && typeof setup.heightTwips === 'number') {
        return setup as PageSetup;
      }
    }
  }
  return undefined;
}

function isPageBreakBefore(segment: Segment): boolean {
  return segment.metadata.pageBreakBefore === true;
}

function pdfAlignment(value: unknown, rtl: boolean): 'left' | 'right' | 'center' | 'justify' {
  switch (value) {
    case 'center': return 'center';
    case 'right': return 'right';
    case 'left': return 'left';
    case 'both':
    case 'justify': return 'justify';
    default: return rtl ? 'right' : 'left';
  }
}

type DocxAlignment = (typeof AlignmentType)[keyof typeof AlignmentType];

function docxAlignment(value: unknown, rtl: boolean): DocxAlignment {
  switch (value) {
    case 'center': return AlignmentType.CENTER;
    case 'right': return AlignmentType.RIGHT;
    case 'left': return AlignmentType.LEFT;
    case 'both':
    case 'justify': return AlignmentType.JUSTIFIED;
    default: return rtl ? AlignmentType.RIGHT : AlignmentType.LEFT;
  }
}

function isRtlLanguage(languageCode: string): boolean {
  return ['ar', 'he', 'fa', 'ur'].includes(languageCode.toLowerCase().split('-')[0] ?? '');
}

function formatForPdf(text: string): string {
  if (/[\u0600-\u06FF]/.test(text)) return shapeArabic(text, { direction: 'rtl', paragraphs: 'split' });
  return text;
}

function pdfTextOptions(
  text: string,
  options: PDFKit.Mixins.TextOptions,
): PDFKit.Mixins.TextOptions {
  // `formatForPdf` already runs the UAX #9 reordering and Arabic shaping passes.
  // PDFKit/fontkit would otherwise process the Arabic script again, reversing
  // the visual order (words appear backwards). Disabling its OpenType features
  // for these strings keeps the pre-shaped visual order intact.
  return /[\u0600-\u06FF]/.test(text) ? { ...options, features: [] } : options;
}

function resolvePdfFont(): string {
  // Amiri and DejaVu both cover Arabic presentation forms and Latin text. The
  // bundled Noto Naskh Arabic file has no Latin glyphs, which left translated
  // English/French PDFs blank, so it is only a last resort.
  const candidates = [
    '/usr/share/fonts/opentype/fonts-hosny-amiri/Amiri-Regular.ttf',
    '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
    path.resolve(process.cwd(), 'assets', 'Amiri-Regular.ttf'),
    path.resolve(process.cwd(), 'apps', 'worker', 'assets', 'Amiri-Regular.ttf'),
    path.resolve(process.cwd(), 'assets', 'NotoNaskhArabic-Regular.ttf'),
    path.resolve(process.cwd(), 'apps', 'worker', 'assets', 'NotoNaskhArabic-Regular.ttf'),
    path.resolve(__dirname, '..', 'assets', 'NotoNaskhArabic-Regular.ttf'),
    path.resolve(__dirname, '..', '..', 'assets', 'NotoNaskhArabic-Regular.ttf'),
    path.resolve(__dirname, '..', '..', '..', '..', '..', 'assets', 'NotoNaskhArabic-Regular.ttf'),
  ];
  const found = candidates.find((candidate) => fs.existsSync(candidate));
  if (!found) throw new Error('PDF font not found');
  return found;
}

function pdfContentWidth(doc: PDFKit.PDFDocument): number {
  return doc.page.width - doc.page.margins.left - doc.page.margins.right;
}

function pdfBottom(doc: PDFKit.PDFDocument): number {
  return doc.page.height - doc.page.margins.bottom;
}

function drawPdfParagraph(
  doc: PDFKit.PDFDocument,
  text: string,
  rtl: boolean,
  framed: boolean,
  alignment?: unknown,
): void {
  const width = pdfContentWidth(doc);
  const formatted = formatForPdf(text);
  const options = pdfTextOptions(formatted, { align: pdfAlignment(alignment, rtl), width });
  const height = doc.heightOfString(formatted, options);
  if (doc.y + height + 10 > pdfBottom(doc)) doc.addPage();
  const x = doc.page.margins.left;
  const y = doc.y;
  if (framed) {
    doc.save();
    doc.lineWidth(0.6).fillColor('#F8F8F8').strokeColor('#BBBBBB');
    doc.rect(x - 4, y - 4, width + 8, height + 8).fillAndStroke();
    doc.restore();
  }
  doc.fillColor('#000000').text(formatted, x, y, options);
  doc.y = y + height;
}

function drawPdfImage(doc: PDFKit.PDFDocument, image: ExportImage): void {
  const contentWidth = pdfContentWidth(doc);
  const maxHeight = doc.page.height - doc.page.margins.top - doc.page.margins.bottom - 48;
  let width = image.widthPt ?? 320;
  let height = image.heightPt ?? 220;
  if (!image.widthPt && image.heightPt) width = height * 1.5;
  if (image.widthPt && !image.heightPt) height = width * 0.66;
  const scale = Math.min(1, contentWidth / width, maxHeight / height);
  width *= scale;
  height *= scale;
  if (doc.y + height > pdfBottom(doc)) doc.addPage();
  const x = doc.page.margins.left + (contentWidth - width) / 2;
  const y = doc.y;
  try {
    doc.image(image.data, x, y, { width, height });
    doc.y = y + height;
    doc.moveDown(0.5);
  } catch {
    // PDFKit cannot embed every image codec; keep the rest of the document intact.
  }
}

function drawPdfTable(
  doc: PDFKit.PDFDocument,
  rows: string[][],
  rtl: boolean,
  tone: 'source' | 'translated',
): void {
  const normalized = normalizeRows(rows);
  if (!normalized.length) return;
  const contentWidth = pdfContentWidth(doc);
  const columns = Math.max(...normalized.map((row) => row.length));
  const columnWidth = contentWidth / columns;
  const padding = 4;
  const fontSize = 9;
  doc.font('PdfBody').fontSize(fontSize);
  for (const row of normalized) {
    const cells = Array.from({ length: columns }, (_, index) => formatForPdf(row[index] ?? ''));
    const cellHeight = Math.max(
      ...cells.map((cell) => doc.heightOfString(cell || ' ', pdfTextOptions(cell, { width: columnWidth - padding * 2 }))),
    );
    const rowHeight = cellHeight + padding * 2;
    if (doc.y + rowHeight > pdfBottom(doc)) doc.addPage();
    const y = doc.y;
    for (let index = 0; index < columns; index += 1) {
      const x = doc.page.margins.left + index * columnWidth;
      doc.save().lineWidth(0.5).strokeColor('#999999').rect(x, y, columnWidth, rowHeight).stroke().restore();
      if (cells[index]) {
        doc.fillColor(tone === 'source' ? '#666666' : '#000000')
          .font('PdfBody').fontSize(fontSize)
          .text(cells[index]!, x + padding, y + padding, pdfTextOptions(cells[index]!, {
            width: columnWidth - padding * 2,
            align: rtl ? 'right' : 'left',
          }));
      }
    }
    doc.y = y + rowHeight;
  }
  doc.moveDown(0.5);
}

export async function buildPdf(
  languageCode: string,
  segments: Segment[],
  bilingual: boolean,
): Promise<Buffer> {
  const fontPath = resolvePdfFont();
  const rtl = isRtlLanguage(languageCode);
  const setup = findPageSetup(segments);
  const margin = setup
    ? {
      top: setup.margin.top / 20,
      right: setup.margin.right / 20,
      bottom: setup.margin.bottom / 20,
      left: setup.margin.left / 20,
    }
    : { top: 56, right: 56, bottom: 56, left: 56 };
  const size: [number, number] | 'A4' = setup
    ? [setup.widthTwips / 20, setup.heightTwips / 20]
    : 'A4';
  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({ size, margins: margin, bufferPages: true });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    doc.registerFont('PdfBody', fontPath);
    doc.font('PdfBody').fontSize(11).fillColor('#000000');
    // The file already contains its own title block when the source has one;
    // injecting a metadata title here would add a heading the original lacked.
    const hasTitleBlock = segments.some((segment) => segment.type === 'DOCUMENT_TITLE' && segment.translated);
    if (hasTitleBlock) doc.moveDown(0.5);
    let started = false;

    for (const segment of segments) {
      const pageBreak = isPageBreakBefore(segment);
      if (segment.type === 'IMAGE') {
        if (pageBreak && started) doc.addPage();
        if (segment.image) drawPdfImage(doc, segment.image);
        started = true;
        continue;
      }
      if (!segment.translated) continue;
      if (pageBreak && started) doc.addPage();
      started = true;
      if (segment.type === 'TABLE') {
        if (bilingual && segment.source) {
          drawPdfTable(doc, sourceTableRows(segment), rtl, 'source');
        }
        drawPdfTable(doc, translatedTableRows(segment), rtl, 'translated');
        continue;
      }
      const isHeading = ['CHAPTER', 'HEADING', 'SUBHEADING', 'DOCUMENT_TITLE'].includes(segment.type);
      if (isHeading) doc.moveDown(0.6);
      if (bilingual && segment.source) {
        const sourceText = formatForPdf(segment.source);
        doc.font('PdfBody').fontSize(isHeading ? 13 : 9).fillColor('#666666')
          .text(sourceText, pdfTextOptions(sourceText, {
            align: pdfAlignment(segment.metadata.alignment, rtl),
            width: pdfContentWidth(doc),
          }));
        doc.moveDown(0.15);
      }
      doc.font('PdfBody').fontSize(isHeading ? 15 : 11).fillColor('#000000');
      if (segment.type === 'LIST') {
        const items = segment.translated.split('\n').map((item) => item.trim()).filter(Boolean);
        for (const item of items) drawPdfParagraph(doc, `• ${item}`, rtl, false, segment.metadata.alignment);
      } else {
        drawPdfParagraph(
          doc,
          segment.translated,
          rtl,
          segment.metadata.source === 'docx-textbox',
          segment.metadata.alignment,
        );
      }
      doc.moveDown(0.5);
    }
    doc.end();
  });
}

function docxImageType(image: ExportImage): 'jpg' | 'png' | 'gif' | 'bmp' | null {
  const mime = image.mimeType.toLowerCase();
  if (mime.includes('png') || image.data.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))) return 'png';
  if (mime.includes('jpeg') || mime.includes('jpg') || (image.data[0] === 0xff && image.data[1] === 0xd8)) return 'jpg';
  if (mime.includes('gif') || image.data.subarray(0, 3).toString('ascii') === 'GIF') return 'gif';
  if (mime.includes('bmp') || image.data.subarray(0, 2).toString('ascii') === 'BM') return 'bmp';
  return null;
}

function docxImageSize(image: ExportImage): { width: number; height: number } {
  let width = (image.widthPt ?? 240) * (96 / 72);
  let height = (image.heightPt ?? 180) * (96 / 72);
  if (!image.widthPt && image.heightPt) width = height * 1.5;
  if (image.widthPt && !image.heightPt) height = width * 0.66;
  const maxWidth = 560;
  if (width > maxWidth) {
    height = height * (maxWidth / width);
    width = maxWidth;
  }
  return { width: Math.round(width), height: Math.round(height) };
}

const frameBorder = {
  top: { style: BorderStyle.SINGLE, size: 6, color: 'BBBBBB', space: 4 },
  bottom: { style: BorderStyle.SINGLE, size: 6, color: 'BBBBBB', space: 4 },
  left: { style: BorderStyle.SINGLE, size: 6, color: 'BBBBBB', space: 4 },
  right: { style: BorderStyle.SINGLE, size: 6, color: 'BBBBBB', space: 4 },
};

const tableBorders = {
  top: { style: BorderStyle.SINGLE, size: 4, color: '999999' },
  bottom: { style: BorderStyle.SINGLE, size: 4, color: '999999' },
  left: { style: BorderStyle.SINGLE, size: 4, color: '999999' },
  right: { style: BorderStyle.SINGLE, size: 4, color: '999999' },
  insideHorizontal: { style: BorderStyle.SINGLE, size: 4, color: '999999' },
  insideVertical: { style: BorderStyle.SINGLE, size: 4, color: '999999' },
};

function docxTable(rows: string[][], rtl: boolean, source: boolean, alignment?: unknown): Table {
  const normalized = normalizeRows(rows);
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    visuallyRightToLeft: rtl,
    borders: tableBorders,
    rows: normalized.map((row) => new TableRow({
      children: row.map((cell) => new TableCell({
        children: [new Paragraph({
          children: [new TextRun({ text: cell, italics: source, color: source ? '666666' : undefined })],
          alignment: docxAlignment(alignment, rtl),
          bidirectional: rtl,
        })],
      })),
    })),
  });
}

function docxSourceParagraph(text: string, rtl: boolean, alignment?: unknown): Paragraph {
  return new Paragraph({
    children: [new TextRun({ text, italics: true, color: '666666', size: 20 })],
    alignment: docxAlignment(alignment, rtl),
    bidirectional: rtl,
  });
}

function docxImageParagraph(image: ExportImage, pageBreakBefore = false): Paragraph | null {
  const type = docxImageType(image);
  if (!type) return null;
  const size = docxImageSize(image);
  return new Paragraph({
    children: [new ImageRun({
      type,
      data: image.data,
      transformation: size,
    })],
    alignment: AlignmentType.CENTER,
    ...(pageBreakBefore ? { pageBreakBefore: true } : {}),
  });
}

function docxPageBreak(): Paragraph {
  return new Paragraph({ children: [new PageBreak()] });
}

export async function buildDocx(
  languageCode: string,
  segments: Segment[],
  bilingual: boolean,
): Promise<Buffer> {
  const rtl = isRtlLanguage(languageCode);
  const children: (Paragraph | Table)[] = [];
  // Preserve the source page geometry so page breaks land on the same pages.
  // A metadata title is deliberately not injected: the original file already
  // has its own title block, and adding one would change the document shape.
  const setup = findPageSetup(segments);

  for (const segment of segments) {
    const pageBreak = isPageBreakBefore(segment);
    const alignment = segment.metadata.alignment;
    if (segment.type === 'IMAGE') {
      const paragraph = segment.image ? docxImageParagraph(segment.image, pageBreak) : null;
      if (paragraph) children.push(paragraph);
      continue;
    }
    if (!segment.translated) continue;
    if (segment.type === 'TABLE') {
      if (pageBreak) children.push(docxPageBreak());
      if (bilingual && segment.source) children.push(docxTable(sourceTableRows(segment), rtl, true, alignment));
      children.push(docxTable(translatedTableRows(segment), rtl, false, alignment));
      continue;
    }
    if (bilingual && segment.source) children.push(docxSourceParagraph(segment.source, rtl, alignment));
    const framed = segment.metadata.source === 'docx-textbox';
    if (segment.type === 'LIST') {
      const items = segment.translated.split('\n').map((line) => line.trim()).filter(Boolean);
      items.forEach((item, index) => {
        children.push(new Paragraph({
          children: [new TextRun(item)],
          bullet: { level: 0 },
          alignment: docxAlignment(alignment, rtl),
          bidirectional: rtl,
          ...(index === 0 && pageBreak ? { pageBreakBefore: true } : {}),
          ...(framed ? { border: frameBorder, shading: { fill: 'F8F8F8' } } : {}),
        }));
      });
      continue;
    }
    const heading = segment.type === 'DOCUMENT_TITLE' ? HeadingLevel.TITLE
      : segment.type === 'CHAPTER' ? HeadingLevel.HEADING_1
        : segment.type === 'HEADING' ? HeadingLevel.HEADING_2
          : segment.type === 'SUBHEADING' ? HeadingLevel.HEADING_3
            : undefined;
    children.push(new Paragraph({
      children: [new TextRun(segment.translated)],
      heading,
      alignment: docxAlignment(alignment, rtl),
      bidirectional: rtl,
      ...(pageBreak ? { pageBreakBefore: true } : {}),
      ...(framed ? { border: frameBorder, shading: { fill: 'F8F8F8' } } : {}),
    }));
  }
  const page = setup ? {
    size: {
      width: setup.widthTwips,
      height: setup.heightTwips,
      orientation: setup.orientation === 'landscape' ? PageOrientation.LANDSCAPE : PageOrientation.PORTRAIT,
    },
    margin: setup.margin,
  } : undefined;
  return Packer.toBuffer(new DocxDocument({
    sections: [{ properties: page ? { page } : {}, children }],
  }));
}

export async function loadImages(
  documentId: string,
  blocks: { id: string; type: string; metadata: unknown }[],
): Promise<Map<string, ExportImage>> {
  const imageBlocks = blocks.filter((block) => block.type === 'IMAGE');
  const result = new Map<string, ExportImage>();
  const visualIds = [...new Set(imageBlocks
    .map((block) => (block.metadata as Record<string, unknown> | null)?.visualElementId)
    .filter((value): value is string => typeof value === 'string'))];
  if (!visualIds.length) return result;
  const visuals = await prisma.visualElement.findMany({
    where: { documentId, id: { in: visualIds } },
    select: { id: true, originalStorageKey: true },
  });
  const visualById = new Map(visuals.map((visual) => [visual.id, visual]));
  for (const block of imageBlocks) {
    const metadata = (block.metadata ?? {}) as Record<string, unknown>;
    const visual = visualById.get(String(metadata.visualElementId ?? ''));
    if (!visual) continue;
    try {
      const data = await getObject(visual.originalStorageKey);
      result.set(block.id, {
        data,
        mimeType: String(metadata.mimeType ?? ''),
        widthPt: typeof metadata.widthPt === 'number' ? metadata.widthPt : undefined,
        heightPt: typeof metadata.heightPt === 'number' ? metadata.heightPt : undefined,
        fileName: typeof metadata.fileName === 'string' ? metadata.fileName : undefined,
      });
    } catch (error) {
      console.error(`Failed to load visual ${visual.id} for export`, error);
    }
  }
  return result;
}

export async function processExport(job: Job<ExportJobData>): Promise<{ fileId: string }> {
  const { documentId, languageCode, format, bilingual, publication } = validateExportJob(job.data);
  try {
    const document = await prisma.document.findUniqueOrThrow({
      where: { id: documentId },
      include: { versions: { where: { isCurrent: true }, take: 1 } },
    });
    const language = await prisma.language.findUniqueOrThrow({ where: { code: languageCode } });
    const version = document.versions[0];
    if (!version) throw new Error('Document has no extracted version');

    if (publication) {
      const target = await prisma.documentPublication.findUnique({
        where: { id: publication.id },
        select: { documentId: true, languageId: true, isOriginal: true },
      });
      if (!target || target.documentId !== documentId || target.languageId !== language.id) {
        throw new Error('Publication target does not match this document edition');
      }
      if (target.isOriginal !== publication.isOriginal) {
        throw new Error('Publication edition flag does not match the stored publication');
      }
    }

    const blocks = await prisma.contentBlock.findMany({
      where: { documentVersionId: version.id },
      orderBy: { orderIndex: 'asc' },
    });
    const translations = publication?.isOriginal ? [] : await prisma.translation.findMany({
      where: {
        documentId,
        targetLanguageId: language.id,
        status: 'APPROVED',
      },
      include: { currentVersion: true },
    });
    const translatedByBlock = new Map(translations.map((t) => [t.sourceBlockId, t.currentVersion?.translatedText ?? null]));
    const imagesByBlock = await loadImages(documentId, blocks);

    const segments: Segment[] = blocks.map((block) => ({
      type: block.type,
      orderIndex: block.orderIndex,
      source: block.text ?? '',
      // A published original keeps the source prose. Code/diagram blocks are
      // never translated but still belong exactly where the original placed them.
      translated: publication?.isOriginal
        ? (block.text ?? '')
        : translatedByBlock.get(block.id) ?? (block.isTranslatable === false ? (block.text ?? '') : null),
      translatable: block.isTranslatable,
      metadata: (block.metadata ?? {}) as Record<string, unknown>,
      ...(imagesByBlock.has(block.id) ? { image: imagesByBlock.get(block.id)! } : {}),
    }));

    const approvedCount = segments.filter((segment) => segment.translatable && segment.translated).length;
    const translatableCount = segments.filter((segment) => segment.translatable).length;
    if (!publication?.isOriginal && approvedCount === 0) {
      throw new Error('No approved translation segments to export');
    }
    if (publication && !publication.isOriginal && approvedCount < translatableCount) {
      throw new Error('Every translatable paragraph must be approved before publishing');
    }

    const rendererVersion = exportRendererVersion(format);
    // TeX is delivered as a ZIP project (main.tex + images/) because a single
    // .tex file cannot carry the original figures.
    const extension = format === 'tex' ? 'zip' : format;
    const purpose = publication ? 'publication' : bilingual ? 'bilingual' : 'translated';
    const filename = `${documentId}-${languageCode}-${purpose}-${rendererVersion}.${extension}`;
    const contentType = format === 'tex' ? 'application/zip' : contentTypeForFormat(format);
    let buffer: Buffer;
    if (format === 'pdf') {
      buffer = await buildPdf(languageCode, segments, bilingual);
    } else if (format === 'docx') {
      buffer = await buildDocx(languageCode, segments, bilingual);
    } else if (format === 'tex') {
      const bundle = new AdmZip();
      bundle.addFile('main.tex', buildLatexExport(document.title, languageCode, segments, bilingual));
      for (const asset of collectLatexAssets(segments)) {
        bundle.addFile(`images/${asset.name}`, asset.data);
      }
      buffer = bundle.toBuffer();
    } else {
      buffer = buildTextExport(document.title, segments, format === 'md', bilingual);
    }

    const storageKey = buildGeneratedKey(documentId, filename);
    await putObject(storageKey, buffer, contentType);
    const file = await prisma.generatedFile.create({
      data: {
        documentId,
        languageId: language.id,
        format,
        kind: publication ? 'PUBLICATION' : bilingual ? 'BILINGUAL' : 'TRANSLATION',
        storageKey,
        fileSize: buffer.length,
        checksum: createHash('sha256').update(buffer).digest('hex'),
        isBilingual: bilingual,
      },
    });

    if (publication) {
      await prisma.documentPublication.update({
        where: { id: publication.id },
        data: {
          status: 'PUBLISHED',
          generatedFileId: file.id,
          publishedAt: new Date(),
          errorMessage: null,
        },
      });
      if (!publication.isOriginal) {
        await prisma.documentLanguage.upsert({
          where: { documentId_languageId: { documentId, languageId: language.id } },
          create: {
            documentId,
            languageId: language.id,
            isPublished: true,
            publishedAt: new Date(),
            approvedCount,
            segmentCount: translatableCount,
          },
          update: {
            isPublished: true,
            publishedAt: new Date(),
            approvedCount,
            segmentCount: translatableCount,
          },
        });
      }
    }

    await job.updateProgress(100);
    return { fileId: file.id };
  } catch (error) {
    if (publication) {
      await prisma.documentPublication.update({
        where: { id: publication.id },
        data: {
          status: 'FAILED',
          errorMessage: error instanceof Error ? error.message : 'Publication export failed',
        },
      }).catch(() => undefined);
    }
    throw error;
  }
}
