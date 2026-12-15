import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export interface RenderedPdfPage {
  data: Buffer;
  name: string;
  pageNumber: number;
}

function positiveInt(value: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(parsed)));
}

/** A PDF with little or no extractable text is treated as scanned and rasterized for OCR. */
export function shouldOcrPdf(text: string): boolean {
  if (process.env.SCANNED_PDF_OCR_ENABLED === 'false' || process.env.OCR_ENABLED === 'false') return false;
  const minChars = positiveInt(process.env.SCANNED_PDF_MIN_TEXT_CHARS, 40, 1, 10000);
  return text.replace(/\s+/g, '').length < minChars;
}

export function isScannedPageImage(name: string): boolean {
  return /^scanned-page-\d+\.png$/i.test(name);
}

function runPdftoppm(inputPath: string, outputPrefix: string): Promise<void> {
  const dpi = positiveInt(process.env.SCANNED_PDF_DPI, 200, 72, 600);
  const maxPages = positiveInt(process.env.SCANNED_PDF_MAX_PAGES, 20, 1, 100);

  return new Promise((resolve, reject) => {
    const child = spawn('pdftoppm', [
      '-png',
      '-r', String(dpi),
      '-f', '1',
      '-l', String(maxPages),
      inputPath,
      outputPrefix,
    ]);
    let stderr = '';
    child.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString(); });
    child.on('error', (error) => {
      reject(new Error(`pdftoppm is unavailable (${error.message}); install poppler-utils to enable scanned PDF OCR`));
    });
    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`pdftoppm failed with exit code ${code}: ${stderr.slice(-1000)}`));
    });
  });
}

/** Render the first pages of a scanned PDF to PNG images using local poppler-utils. */
export async function renderPdfPages(buffer: Buffer): Promise<RenderedPdfPage[]> {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sanadi-scanned-pdf-'));
  const inputPath = path.join(tempDir, 'input.pdf');
  const outputPrefix = path.join(tempDir, 'page');

  try {
    await fs.writeFile(inputPath, buffer);
    await runPdftoppm(inputPath, outputPrefix);

    const pages = (await fs.readdir(tempDir))
      .map((name) => ({ name, match: /^page-.*?(\d+)\.png$/i.exec(name) }))
      .filter((entry): entry is { name: string; match: RegExpExecArray } => Boolean(entry.match))
      .map((entry) => ({ name: entry.name, pageNumber: Number(entry.match[1]) }))
      .filter((entry) => Number.isInteger(entry.pageNumber) && entry.pageNumber > 0)
      .sort((a, b) => a.pageNumber - b.pageNumber);

    if (pages.length === 0) throw new Error('No page images were rendered from the scanned PDF');

    return await Promise.all(pages.map(async ({ name, pageNumber }) => ({
      data: await fs.readFile(path.join(tempDir, name)),
      name: `scanned-page-${pageNumber}.png`,
      pageNumber,
    })));
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
}
