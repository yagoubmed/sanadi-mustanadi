import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Logger } from '../logger';
import { shouldOcrPdf } from './pdf-pages';

export interface PdfImageAsset {
  data: Buffer;
  name: string;
}

export interface PdfExtraction {
  text: string;
  images: PdfImageAsset[];
}

interface ListedImage {
  page: number;
  num: number;
  type: string;
  width: number;
  height: number;
}

interface ExtractedImage extends PdfImageAsset {
  page: number;
  num: number;
  contentOrder: number;
}

function positiveInt(value: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(parsed)));
}

function spawnProcess(command: string, args: string[]): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args);
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => { stdout += chunk.toString(); });
    child.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString(); });
    child.on('error', (error) => {
      reject(new Error(`${command} is unavailable (${error.message})`));
    });
    child.on('close', (code) => {
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(`${command} exited with code ${code}: ${stderr.slice(-800)}`));
    });
  });
}

/**
 * Extracts per-page text. poppler's `pdftotext` honours the PDF's reading
 * order and Arabic bidi layout (Word emits Arabic glyphs in visual order, which
 * pdf.js returns scrambled), and it separates pages with a form feed. pdf-parse
 * stays as a fallback for environments without poppler.
 */
/** True page count, so a trailing chart-only page without text keeps its figure. */
async function pdfPageCount(inputPath: string): Promise<number> {
  try {
    const info = await spawnProcess('pdfinfo', [inputPath]);
    const match = /^Pages:\s+(\d+)/m.exec(info.stdout);
    return match ? Number(match[1]) : 0;
  } catch {
    return 0;
  }
}

async function extractPageText(inputPath: string, buffer: Buffer): Promise<{ pages: string[]; pageCount: number }> {
  try {
    const outputPath = `${inputPath}.txt`;
    await spawnProcess('pdftotext', ['-enc', 'UTF-8', inputPath, outputPath]);
    const raw = await fs.readFile(outputPath, 'utf8');
    const pages = raw.split('\f');
    const pageCount = await pdfPageCount(inputPath);
    if (pageCount > 0) {
      // pdftotext may emit a trailing form feed; normalise to the real count and
      // keep empty trailing pages so their figures are still linked.
      pages.length = Math.min(pages.length, pageCount);
      while (pages.length < pageCount) pages.push('');
      return { pages, pageCount };
    }
    while (pages.length > 0 && pages[pages.length - 1]!.trim() === '') pages.pop();
    return { pages, pageCount: pages.length };
  } catch (error) {
    Logger.error('pdftotext failed; falling back to pdf-parse text extraction', error);
  }

  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const pdfParse = require('pdf-parse') as (
    data: Uint8Array,
    options?: { pagerender?: (pageData: PdfPageData) => Promise<string> },
  ) => Promise<{ text: string; numpages: number }>;

  const pages: string[] = [];
  const parsed = await pdfParse(new Uint8Array(buffer), {
    pagerender: async (pageData) => {
      const content = await pageData.getTextContent({ normalizeWhitespace: false, disableCombineTextItems: false });
      const number = Number(pageData.pageNumber) || pages.length + 1;
      pages[number - 1] = content.items.map((item) => item.str).join('');
      return '';
    },
  });
  const pageCount = Math.max(parsed.numpages || 0, pages.length);
  return { pages: Array.from({ length: pageCount }, (_value, index) => pages[index] ?? ''), pageCount };
}

interface PdfPageData {
  pageNumber?: number;
  getTextContent(options: { normalizeWhitespace: boolean; disableCombineTextItems: boolean }): Promise<{
    items: { str: string; transform: number[] }[];
  }>;
}

/** Reads `pdfimages -list` so tiny masks, bullets and repeated icons never become figures. */
function parseImageList(stdout: string): ListedImage[] {
  const rows: ListedImage[] = [];
  for (const line of stdout.split('\n')) {
    const match = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(\d+)\s+(\d+)\s+/.exec(line);
    if (!match) continue;
    rows.push({
      page: Number(match[1]),
      num: Number(match[2]),
      type: match[3]!,
      width: Number(match[4]),
      height: Number(match[5]),
    });
  }
  return rows;
}

function signalImageName(page: number, num: number, extension: string): string {
  return `pdf-figure-p${page}-${num}.${extension}`;
}

function pageRenderName(page: number): string {
  return `pdf-page-${page}.png`;
}

function isBrowserImage(extension: string): boolean {
  return /^(png|jpe?g|gif|webp|bmp)$/i.test(extension);
}

async function collectEmbeddedImages(
  inputPath: string,
  tempDir: string,
  pageCount: number,
): Promise<Map<number, ExtractedImage[]>> {
  const byPage = new Map<number, ExtractedImage[]>();
  const maxPages = positiveInt(process.env.PDF_IMAGE_MAX_PAGES, 50, 1, 500);
  const maxImages = positiveInt(process.env.PDF_IMAGE_MAX_IMAGES, 300, 1, 5000);
  const minArea = positiveInt(process.env.PDF_MIN_IMAGE_AREA, 4096, 1, 10_000_000);
  const minDimension = positiveInt(process.env.PDF_MIN_IMAGE_DIMENSION, 16, 1, 100_000);
  const limitPage = Math.min(pageCount, maxPages);

  let listed: ListedImage[] = [];
  try {
    const list = await spawnProcess('pdfimages', ['-list', '-f', '1', '-l', String(limitPage), inputPath]);
    listed = parseImageList(list.stdout);
  } catch (error) {
    Logger.error('PDF image listing failed; continuing with text only', error);
    return byPage;
  }

  const keep = listed.filter((image) =>
    image.type === 'image'
    && image.page >= 1
    && image.page <= limitPage
    && image.width >= minDimension
    && image.height >= minDimension
    && image.width * image.height >= minArea);
  if (keep.length === 0) return byPage;

  const keepKeys = new Set(keep.map((image) => `${image.page}:${image.num}`));
  const nativePrefix = path.join(tempDir, 'native');
  const convertedPrefix = path.join(tempDir, 'converted');
  let extracted: { page: number; num: number; file: string; extension: string }[] = [];

  try {
    await spawnProcess('pdfimages', ['-all', '-p', '-f', '1', '-l', String(limitPage), inputPath, nativePrefix]);
    extracted = (await fs.readdir(tempDir))
      .map((file) => /^native-(\d+)-(\d+)\.([a-z0-9]+)$/i.exec(file))
      .filter((match): match is RegExpExecArray => Boolean(match))
      .map((match) => ({
        page: Number(match[1]),
        num: Number(match[2]),
        file: match[0],
        extension: match[3]!.toLowerCase(),
      }))
      .filter((entry) => keepKeys.has(`${entry.page}:${entry.num}`));
  } catch (error) {
    Logger.error('PDF image extraction failed; continuing with text only', error);
    return byPage;
  }

  const needsConversion = extracted.filter((entry) => !isBrowserImage(entry.extension));
  if (needsConversion.length > 0) {
    const first = Math.min(...needsConversion.map((entry) => entry.page));
    const last = Math.max(...needsConversion.map((entry) => entry.page));
    try {
      await spawnProcess('pdfimages', ['-png', '-p', '-f', String(first), '-l', String(last), inputPath, convertedPrefix]);
    } catch (error) {
      Logger.error('PDF image conversion to PNG failed; skipping non-browser figures', error);
    }
  }

  let order = 0;
  for (const entry of extracted.sort((a, b) => a.page - b.page || a.num - b.num)) {
    if (order >= maxImages) break;
    let file: string | null = null;
    let extension = entry.extension;
    if (isBrowserImage(entry.extension)) {
      file = entry.file;
    } else {
      const converted = `converted-${String(entry.page).padStart(3, '0')}-${String(entry.num).padStart(3, '0')}.png`;
      try {
        await fs.access(path.join(tempDir, converted));
        file = converted;
        extension = 'png';
      } catch {
        file = null;
      }
    }
    if (!file) continue;
    const data = await fs.readFile(path.join(tempDir, file));
    if (data.length === 0) continue;
    const group = byPage.get(entry.page) ?? [];
    group.push({
      page: entry.page,
      num: entry.num,
      contentOrder: order,
      data,
      name: signalImageName(entry.page, entry.num, extension === 'jpeg' ? 'jpg' : extension),
    });
    byPage.set(entry.page, group);
    order += 1;
  }

  return byPage;
}

/**
 * Word/SmartArt/diagram pages are vector-only: `pdfimages` cannot isolate them
 * and pdftocairo renders their text as glyph paths. Such a page is preserved by
 * rendering the whole page; plain text pages stay text-only.
 */
async function renderVectorPages(
  inputPath: string,
  tempDir: string,
  pageCount: number,
  rasterPages: Set<number>,
): Promise<Map<number, ExtractedImage[]>> {
  const byPage = new Map<number, ExtractedImage[]>();
  if (process.env.PDF_VECTOR_PAGE_RENDER === 'false') return byPage;
  const maxPages = positiveInt(process.env.PDF_VECTOR_PAGE_MAX_PAGES, 30, 1, 500);
  const minPaths = positiveInt(process.env.PDF_VECTOR_PAGE_MIN_PATHS, 20, 1, 100_000);
  const dpi = positiveInt(process.env.PDF_VECTOR_PAGE_DPI, 120, 72, 300);
  const limitPage = Math.min(pageCount, maxPages);

  for (let page = 1; page <= limitPage; page += 1) {
    if (rasterPages.has(page)) continue;
    const svgPath = path.join(tempDir, `page-${page}.svg`);
    let vector = false;
    try {
      await spawnProcess('pdftocairo', ['-svg', '-f', String(page), '-l', String(page), inputPath, svgPath]);
      const svg = await fs.readFile(svgPath, 'utf8');
      const defsEnd = svg.indexOf('</defs>');
      const body = defsEnd === -1 ? svg : svg.slice(defsEnd + '</defs>'.length);
      const paths = (body.match(/<path/g) ?? []).length;
      vector = paths >= minPaths || svg.includes('<image');
    } catch (error) {
      Logger.error(`PDF vector-page detection failed for page ${page}`, error);
      return byPage;
    }
    if (!vector) continue;

    const prefix = path.join(tempDir, `render-${page}`);
    try {
      await spawnProcess('pdftoppm', ['-png', '-r', String(dpi), '-f', String(page), '-l', String(page), inputPath, prefix]);
      const rendered = (await fs.readdir(tempDir))
        .filter((file) => new RegExp(`^render-${page}-\\d+\\.png$`).test(file));
      if (rendered.length === 0) continue;
      const data = await fs.readFile(path.join(tempDir, rendered[0]!));
      byPage.set(page, [{
        page,
        num: 0,
        contentOrder: 0,
        data,
        name: pageRenderName(page),
      }]);
    } catch (error) {
      Logger.error(`PDF vector-page rendering failed for page ${page}`, error);
    }
  }
  return byPage;
}

function buildMarkdown(pages: string[], imagesByPage: Map<number, ExtractedImage[]>, ordered: ExtractedImage[]): string {
  const chunks: string[] = [];
  for (let page = 1; page <= pages.length; page += 1) {
    const text = (pages[page - 1] ?? '').replace(/[ \t]+\n/g, '\n').trim();
    if (text) chunks.push(text);
    const images = imagesByPage.get(page) ?? [];
    for (const image of images) {
      chunks.push(`![](pdfasset:${image.name})`);
      ordered.push(image);
    }
  }
  return chunks.join('\n\n');
}

/**
 * PDF extraction keeps the text as reading units and re-attaches the visuals:
 * embedded raster figures are extracted in page order, and vector-only pages
 * (Word charts, SmartArt, diagrams) are rendered as an original-page figure so
 * no chart disappears from the reader or from exports.
 */
export async function extractPdf(buffer: Buffer): Promise<PdfExtraction> {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sanadi-pdf-'));
  const inputPath = path.join(tempDir, 'input.pdf');
  try {
    await fs.writeFile(inputPath, buffer);
    const { pages, pageCount } = await extractPageText(inputPath, buffer);
    const text = pages.join('\n\n');
    if (shouldOcrPdf(text)) {
      // The processor rasterizes scanned pages for OCR; extracting embedded page
      // images here as well would duplicate them.
      return { text, images: [] };
    }

    const embedded = await collectEmbeddedImages(inputPath, tempDir, pageCount);
    const vector = await renderVectorPages(inputPath, tempDir, pageCount, new Set(embedded.keys()));
    const imagesByPage = new Map<number, ExtractedImage[]>();
    for (const page of new Set([...embedded.keys(), ...vector.keys()])) {
      imagesByPage.set(page, [...(embedded.get(page) ?? []), ...(vector.get(page) ?? [])]);
    }
    const ordered: ExtractedImage[] = [];
    const markdown = buildMarkdown(pages, imagesByPage, ordered);
    Logger.log(`PDF extraction kept ${ordered.length} visual(s) across ${pageCount} page(s)`);
    return { text: markdown, images: ordered.map((image) => ({ data: image.data, name: image.name })) };
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
  }
}
