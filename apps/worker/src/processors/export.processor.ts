import { Job } from 'bullmq';
import { PrismaClient } from '@prisma/client';
import AdmZip from 'adm-zip';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { promisify } from 'node:util';
import { exportRendererVersion, ORIGINAL_PDF_CONVERSION_VERSION, TRANSLATED_PDF_CONVERSION_VERSION } from '@sanadi/shared';
import puppeteer from 'puppeteer';
import {
  Document as DocxDocument, Packer, Paragraph, TextRun, Table, TableCell, TableRow,
  HeadingLevel, AlignmentType, WidthType, BorderStyle, ImageRun, PageBreak, PageOrientation,
  SectionType, type ISectionOptions,
} from 'docx';
import { getObject, putObject, buildGeneratedKey } from '../storage';
import { translateDocxInPlace, type DocxTranslationPatch } from '../documents/docx-translate';
import { buildPdfHtml, type PdfSegment } from '../pdf-html/template';
import { buildOverlayPdf, parseBboxLayout } from '../pdf-overlay/pdf-overlay';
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
const execFileAsync = promisify(execFile);

/** Formats LibreOffice Writer can open without touching the stored original. */
const LIBREOFFICE_EXTENSIONS = new Set(['.doc', '.docx', '.docm', '.dotx', '.odt', '.rtf']);

/** Convert a Word/ODF document to PDF or DOCX with an isolated LibreOffice profile. */
async function libreofficeConvert(
  source: Buffer,
  ext: string,
  target: 'pdf' | 'docx',
): Promise<Buffer> {
  const dir = await mkdtemp(join(tmpdir(), 'sanadi-original-'));
  try {
    const inputPath = join(dir, 'original' + ext);
    await writeFile(inputPath, source);
    // Each conversion needs its own LibreOffice profile: export jobs run
    // concurrently and a shared profile makes soffice exit with code 1.
    const profile = '-env:UserInstallation=file://' + join(dir, 'lo-profile');
    let lastError: unknown;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await execFileAsync('soffice', [
          profile,
          '--headless',
          '--convert-to', target,
          '--outdir', dir,
          inputPath,
        ], { timeout: 300000, maxBuffer: 8 * 1024 * 1024 });
        lastError = undefined;
        break;
      } catch (error) {
        lastError = error;
      }
    }
    if (lastError) throw lastError;
    const outputPath = join(dir, `original.${target}`);
    const result = await readFile(outputPath);
    if (target === 'pdf' && !result.subarray(0, 5).equals(Buffer.from('%PDF-'))) {
      throw new Error('LibreOffice did not produce a PDF');
    }
    return result;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function libreofficeToPdf(source: Buffer, ext: string): Promise<Buffer> {
  return libreofficeConvert(source, ext, 'pdf');
}

/** Convert the exact file the owner uploaded into a PDF. The source object is only read. */
async function convertOriginalToPdf(document: { storageKey: string; originalFilename: string }): Promise<Buffer | null> {
  const ext = extname(document.originalFilename).toLowerCase();
  if (!LIBREOFFICE_EXTENSIONS.has(ext)) return null;
  return libreofficeToPdf(await getObject(document.storageKey), ext);
}

async function loadDocxPatches(
  documentId: string,
  versionId: string,
  languageId: string,
): Promise<DocxTranslationPatch[]> {
  const [blocks, translations] = await Promise.all([
    prisma.contentBlock.findMany({
      where: { documentVersionId: versionId },
      select: { id: true, text: true, metadata: true },
    }),
    prisma.translation.findMany({
      where: { documentId, targetLanguageId: languageId, status: 'APPROVED' },
      select: { sourceBlockId: true, currentVersion: { select: { translatedText: true } } },
    }),
  ]);
  const blockById = new Map(blocks.map((block) => [block.id, block]));
  return translations
    .filter((translation) => translation.currentVersion?.translatedText?.trim())
    .map((translation) => {
      const block = blockById.get(translation.sourceBlockId);
      return {
        blockId: translation.sourceBlockId,
        sourceText: block?.text ?? '',
        translatedText: translation.currentVersion!.translatedText,
        metadata: (block?.metadata ?? {}) as Record<string, unknown>,
      };
    })
    .filter((patch) => patch.sourceText.trim());
}

/**
 * Return the owner's Word file (or a LibreOffice DOCX conversion of a legacy
 * Word/ODF/RTF file) with approved translations patched directly into its XML.
 * Layout, fonts, page breaks, frames, tables and every embedded figure come
 * from the original file, not from the block renderer.
 */
async function patchWordOriginal(
  original: Buffer,
  ext: string,
  documentId: string,
  versionId: string,
  languageId: string,
): Promise<Buffer | null> {
  if (!LIBREOFFICE_EXTENSIONS.has(ext)) return null;
  const patches = await loadDocxPatches(documentId, versionId, languageId);
  if (!patches.length) return null;
  const docx = ext === '.docx' ? original : await libreofficeConvert(original, ext, 'docx');
  return translateDocxInPlace(docx, patches);
}

/**
 * Patch the owner's original Word file with the approved translations, then
 * convert that patched copy. Layout, fonts, page breaks and every embedded
 * figure (including EMF/WDP) come from the original file, not the HTML renderer.
 */
async function convertTranslatedOriginalToPdf(
  document: { storageKey: string; originalFilename: string },
  documentId: string,
  versionId: string,
  languageId: string,
  languageCode: string,
): Promise<Buffer | null> {
  const ext = extname(document.originalFilename).toLowerCase();
  if (!LIBREOFFICE_EXTENSIONS.has(ext)) return null;
  const original = await getObject(document.storageKey);
  const patched = await patchWordOriginal(original, ext, documentId, versionId, languageId);
  if (patched) return libreofficeToPdf(patched, '.docx');
  // Legacy .doc/.odt/.rtf sources may not produce an exact DOCX text match.
  // Keep their exact page geometry by overlaying the translated PDF instead of
  // rebuilding the document from extracted blocks.
  const basePdf = await libreofficeToPdf(original, ext);
  const patches = await loadDocxPatches(documentId, versionId, languageId);
  const blocks = await prisma.contentBlock.findMany({
    where: { documentVersionId: versionId },
    orderBy: { orderIndex: 'asc' },
    select: { id: true, type: true, text: true, isTranslatable: true },
  });
  const byBlock = new Map(patches.map((patch) => [patch.blockId, patch.translatedText]));
  return buildOverlayPdf({
    sourcePdf: basePdf,
    segments: blocks.map((block) => ({
      type: block.type,
      source: block.text ?? '',
      translated: byBlock.get(block.id) ?? null,
      translatable: block.isTranslatable,
    })),
    languageCode,
    bilingual: false,
  });
}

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

/** Chromium only decodes web image formats; EMF/WMF visuals stay unsupported. */
function pdfImageMime(image: ExportImage): string | null {
  const declared = image.mimeType.toLowerCase();
  if (declared.startsWith('image/') && !declared.includes('emf') && !declared.includes('wmf')) {
    return declared;
  }
  const bytes = image.data;
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'image/jpeg';
  if (bytes.subarray(0, 3).toString('ascii') === 'GIF') return 'image/gif';
  if (bytes.subarray(0, 2).toString('ascii') === 'BM') return 'image/bmp';
  if (bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  if (bytes.subarray(0, 4).toString('ascii').startsWith('<svg')) return 'image/svg+xml';
  return null;
}

/** Point sizes from Word are converted to CSS pixels; CSS caps them at the page width. */
function pdfImageCssWidth(image: ExportImage): number {
  if (image.widthPt && image.widthPt > 0) return Math.round(image.widthPt * (96 / 72));
  if (image.heightPt && image.heightPt > 0) return Math.round(image.heightPt * 1.5 * (96 / 72));
  return 400;
}

export async function buildPdf(
  languageCode: string,
  segments: Segment[],
  bilingual: boolean,
): Promise<Buffer> {
  const pdfSegments: PdfSegment[] = segments.map((segment) => {
    const pdfSegment: PdfSegment = {
      type: segment.type,
      source: segment.source,
      translated: segment.translated,
      translatable: segment.translatable,
      metadata: segment.metadata,
    };
    if (segment.image) {
      const mime = pdfImageMime(segment.image);
      if (mime) {
        pdfSegment.image = {
          dataUri: `data:${mime};base64,${segment.image.data.toString('base64')}`,
          fileName: segment.image.fileName,
          width: pdfImageCssWidth(segment.image),
        };
      }
    }
    return pdfSegment;
  });
  const html = buildPdfHtml({
    title: '',
    languageCode,
    segments: pdfSegments,
    bilingual,
  });
  const browser = await puppeteer.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
    executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || undefined,
  });
  try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: 'load' });
    const pdf = await page.pdf({
      format: 'A4',
      printBackground: true,
      margin: { top: '18mm', right: '16mm', bottom: '18mm', left: '16mm' },
    });
    return Buffer.from(pdf);
  } finally {
    await browser.close();
  }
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

/**
 * A PDF source has no Word XML to patch, so rebuilding it from extracted
 * blocks loses figures, tables, frames and page flow. Instead, embed each page
 * of the translated PDF overlay as a full-page image in a fixed-layout DOCX:
 * every visual element keeps its exact position and appearance, and the Arabic
 * translation is rendered on the original page itself.
 */
async function buildFixedLayoutDocxFromPdf(translatedPdf: Buffer): Promise<Buffer> {
  const dir = await mkdtemp(join(tmpdir(), 'sanadi-pdf-docx-'));
  try {
    const pdfPath = join(dir, 'translated.pdf');
    await writeFile(pdfPath, translatedPdf);
    const bboxPath = join(dir, 'layout.html');
    await execFileAsync('pdftotext', ['-bbox-layout', pdfPath, bboxPath], {
      timeout: 300000,
      maxBuffer: 100 * 1024 * 1024,
    });
    const layout = parseBboxLayout(await readFile(bboxPath, 'utf8'));
    if (!layout.pages.length) throw new Error('Fixed-layout DOCX: could not read PDF page geometry');

    const prefix = join(dir, 'page');
    try {
      await execFileAsync('pdftoppm', ['-jpeg', '-jpegopt', 'quality=88', '-r', '120', pdfPath, prefix], {
        timeout: 600000,
        maxBuffer: 8 * 1024 * 1024,
      });
    } catch {
      await execFileAsync('pdftoppm', ['-png', '-r', '120', pdfPath, prefix], {
        timeout: 600000,
        maxBuffer: 8 * 1024 * 1024,
      });
    }
    const byPage = new Map<number, { path: string; type: 'jpg' | 'png' }>();
    for (const name of await readdir(dir)) {
      const match = /^page-(\d+)\.(jpe?g|png)$/i.exec(name);
      if (!match) continue;
      byPage.set(Number(match[1]), {
        path: join(dir, name),
        type: /png$/i.test(name) ? 'png' : 'jpg',
      });
    }

    const sections: ISectionOptions[] = [];
    for (const page of layout.pages) {
      const image = byPage.get(page.number);
      if (!image) throw new Error(`Fixed-layout DOCX: missing render for page ${page.number}`);
      const data = await readFile(image.path);
      // A small inset keeps Word's inline line box from spilling onto a blank page.
      const widthPx = Math.max(1, Math.round((page.width - 2) * (96 / 72)));
      const heightPx = Math.max(1, Math.round((page.height - 4) * (96 / 72)));
      sections.push({
        ...(sections.length ? { type: SectionType.NEXT_PAGE } : {}),
        properties: {
          page: {
            size: { width: Math.round(page.width * 20), height: Math.round(page.height * 20) },
            margin: { top: 0, right: 0, bottom: 0, left: 0, header: 0, footer: 0, gutter: 0 },
          },
        },
        children: [new Paragraph({
          spacing: { before: 0, after: 0 },
          children: [new ImageRun({
            type: image.type,
            data,
            transformation: { width: widthPx, height: heightPx },
          })],
        })],
      });
    }
    return Packer.toBuffer(new DocxDocument({ sections }));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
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

    // An original edition must look like the file the owner uploaded. Convert
    // that file itself instead of rebuilding the document from extracted blocks.
    if (publication?.isOriginal && format === 'pdf') {
      // A failed conversion must fail the job, never silently fall back to the
      // block renderer: that is exactly the form mismatch being fixed.
      const converted = await convertOriginalToPdf(document);
      if (converted) {
        const filename = `${documentId}-${languageCode}-original-${ORIGINAL_PDF_CONVERSION_VERSION}.pdf`;
        const storageKey = buildGeneratedKey(documentId, filename);
        await putObject(storageKey, converted, 'application/pdf');
        const file = await prisma.generatedFile.create({
          data: {
            documentId,
            languageId: language.id,
            format: 'pdf',
            kind: 'PUBLICATION_ORIGINAL_CONVERSION',
            storageKey,
            fileSize: converted.length,
            checksum: createHash('sha256').update(converted).digest('hex'),
          },
        });
        await prisma.documentPublication.update({
          where: { id: publication.id },
          data: {
            status: 'PUBLISHED',
            generatedFileId: file.id,
            publishedAt: new Date(),
            errorMessage: null,
          },
        });
        await job.updateProgress(100);
        return { fileId: file.id };
      }
    }

    // A translated edition of a Word original keeps that file's layout and all
    // of its figures: patch the approved text into a copy and convert the copy.
    if (publication && !publication.isOriginal && format === 'pdf') {
      const converted = await convertTranslatedOriginalToPdf(document, documentId, version.id, language.id, languageCode);
      if (converted) {
        const filename = `${documentId}-${languageCode}-translated-${TRANSLATED_PDF_CONVERSION_VERSION}.pdf`;
        const storageKey = buildGeneratedKey(documentId, filename);
        await putObject(storageKey, converted, 'application/pdf');
        const file = await prisma.generatedFile.create({
          data: {
            documentId,
            languageId: language.id,
            format: 'pdf',
            kind: 'PUBLICATION_TRANSLATED_CONVERSION',
            storageKey,
            fileSize: converted.length,
            checksum: createHash('sha256').update(converted).digest('hex'),
          },
        });
        await prisma.documentPublication.update({
          where: { id: publication!.id },
          data: {
            status: 'PUBLISHED',
            generatedFileId: file.id,
            publishedAt: new Date(),
            errorMessage: null,
          },
        });
        await job.updateProgress(100);
        return { fileId: file.id };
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
      // PDF originals keep their exact page geometry: draw approved translations
      // over the source pages instead of reflowing extracted blocks. Word
      // originals are already handled above by patching the original file.
      const pdfSource = document.mimeType === 'application/pdf' || /\.pdf$/i.test(document.originalFilename);
      // A failure is NOT downgraded to the block renderer: that path is what
      // drops figures, tables and page geometry. Bilingual mode is the only
      // intentional exception (it shows both source and translation).
      const overlay = pdfSource && !publication?.isOriginal
        ? await buildOverlayPdf({
          sourcePdf: await getObject(document.storageKey),
          segments,
          languageCode,
          bilingual,
        })
        : null;
      buffer = overlay ?? await buildPdf(languageCode, segments, bilingual);
    } else if (format === 'docx') {
      const pdfSource = document.mimeType === 'application/pdf' || /\.pdf$/i.test(document.originalFilename);
      // A translated Word download keeps the owner's original XML, media,
      // tables, frames and page setup intact. For a PDF source it keeps the
      // original page images from the translated overlay. Only bilingual
      // exports rebuild from blocks so both source and translated prose show.
      const patched = bilingual || pdfSource ? null : await patchWordOriginal(
        await getObject(document.storageKey),
        extname(document.originalFilename).toLowerCase(),
        documentId,
        version.id,
        language.id,
      );
      if (patched) {
        buffer = patched;
      } else if (pdfSource && !bilingual) {
        const overlay = await buildOverlayPdf({
          sourcePdf: await getObject(document.storageKey),
          segments,
          languageCode,
          bilingual: false,
        });
        if (!overlay) throw new Error('Fixed-layout DOCX: overlay generation failed');
        buffer = await buildFixedLayoutDocxFromPdf(overlay);
      } else {
        buffer = await buildDocx(languageCode, segments, bilingual);
      }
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
