import { spawn } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import puppeteer from 'puppeteer';

/**
 * Layout-preserving translation for PDF sources.
 *
 * Instead of rebuilding the document from extracted blocks, every original page
 * is used as the background of an identically sized output page. `pdftotext
 * -bbox-layout` supplies the position of every source line; the approved text is
 * aligned back to those lines, the original glyphs are masked with the sampled
 * page background colour, and the translation is drawn in the same box. Figures,
 * diagrams, frames, rules, margins and page breaks therefore stay exactly where
 * the author put them.
 *
 * Pages are rendered one at a time into single-page PDFs and then joined with
 * `pdfunite`, so even a 250-page / 12 MB source never produces a multi-hundred
 * megabyte HTML document that times out Chromium.
 */

export interface OverlaySegment {
  type: string;
  source: string;
  translated: string | null;
  translatable: boolean;
}

export interface OverlayOptions {
  sourcePdf: Buffer;
  segments: OverlaySegment[];
  languageCode: string;
  bilingual: boolean;
}

interface PdfPage {
  number: number;
  width: number;
  height: number;
}

interface TextLine {
  page: number;
  xMin: number;
  yMin: number;
  xMax: number;
  yMax: number;
  text: string;
}

interface LinePlacement {
  line: number;
  text: string;
}

interface OverlayLayout {
  pages: PdfPage[];
  lines: TextLine[];
}

function runCommand(command: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args);
    let stderr = '';
    child.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString(); });
    child.on('error', (error) => reject(new Error(`${command} is unavailable (${error.message})`)));
    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${command} exited with code ${code}: ${stderr.slice(-800)}`));
    });
  });
}

function positiveInt(value: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(parsed)));
}

function decodeEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (match, entity: string) => {
    const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
    if (/^#x/i.test(entity)) {
      const code = Number.parseInt(entity.slice(2), 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    if (entity.startsWith('#')) {
      const code = Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    return named[entity.toLowerCase()] ?? match;
  });
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function attrNumber(tag: string, name: string): number | null {
  const match = new RegExp(`${name}="([\\d.]+)"`).exec(tag);
  if (!match) return null;
  const value = Number(match[1]);
  return Number.isFinite(value) ? value : null;
}

/** Parse poppler's -bbox-layout XHTML into page dimensions and positioned lines. */
export function parseBboxLayout(xml: string): OverlayLayout {
  const pages: PdfPage[] = [];
  const lines: TextLine[] = [];
  const pagePattern = /<page\s+([^>]*)>([\s\S]*?)<\/page>/g;
  let pageMatch: RegExpExecArray | null;
  let pageNumber = 0;
  while ((pageMatch = pagePattern.exec(xml))) {
    pageNumber += 1;
    const width = attrNumber(pageMatch[1] ?? '', 'width');
    const height = attrNumber(pageMatch[1] ?? '', 'height');
    if (width === null || height === null) continue;
    pages.push({ number: pageNumber, width, height });
    const linePattern = /<line\s+([^>]*)>([\s\S]*?)<\/line>/g;
    let lineMatch: RegExpExecArray | null;
    while ((lineMatch = linePattern.exec(pageMatch[2] ?? ''))) {
      const tag = lineMatch[1] ?? '';
      const xMin = attrNumber(tag, 'xMin');
      const yMin = attrNumber(tag, 'yMin');
      const xMax = attrNumber(tag, 'xMax');
      const yMax = attrNumber(tag, 'yMax');
      if (xMin === null || yMin === null || xMax === null || yMax === null) continue;
      const words = [...(lineMatch[2] ?? '').matchAll(/<word[^>]*>([\s\S]*?)<\/word>/g)]
        .map((word) => decodeEntities(word[1] ?? '').trim())
        .filter(Boolean);
      if (!words.length) continue;
      lines.push({ page: pageNumber, xMin, yMin, xMax, yMax, text: words.join(' ') });
    }
  }
  return { pages, lines };
}

function normalize(value: string): string {
  return value
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s'-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokens(value: string): string[] {
  return normalize(value).split(' ').filter((token) => token.length >= 2);
}

/**
 * Match extracted blocks (whose text came from pdftotext) back to the positioned
 * source lines. Both extraction passes read the PDF in the same order, so each
 * block maps to one contiguous span of the flattened bbox token stream. Scoring
 * a window with an F1-like token overlap tolerates hyphenated line breaks, dot
 * leaders and punctuation differences while still finding long merged paragraphs
 * without losing the lines in between.
 */
export function alignTranslations(segments: OverlaySegment[], lines: TextLine[]): LinePlacement[] {
  const stream: { token: string; line: number }[] = [];
  const lineTokenCounts: number[] = [];
  lines.forEach((line, index) => {
    const lineTokens = tokens(line.text);
    lineTokenCounts.push(lineTokens.length);
    for (const token of lineTokens) stream.push({ token, line: index });
  });

  const placements: LinePlacement[] = [];
  const used = new Set<number>();
  const unmatched: OverlaySegment[] = [];
  let cursor = 0;

  const bestSpan = (
    segment: OverlaySegment,
    first: number,
    last: number,
    skipUsed: boolean,
    threshold: number,
  ): { start: number; end: number } | null => {
    const sourceTokens = tokens(segment.source);
    if (sourceTokens.length < 2) return null;
    const sourceSet = new Set(sourceTokens);
    const maxSlack = Math.max(12, Math.ceil(sourceTokens.length * 0.45));
    const minLength = Math.max(1, Math.floor(sourceTokens.length * 0.75));
    let best: { start: number; end: number; score: number } | null = null;
    for (let start = Math.max(0, first); start <= Math.min(stream.length - 1, last); start += 1) {
      const startLine = stream[start]!.line;
      if (skipUsed && used.has(startLine)) continue;
      const startPage = lines[startLine]?.page;
      const counts = new Map<string, number>();
      let matched = 0;
      const limit = Math.min(stream.length - 1, start + sourceTokens.length + maxSlack);
      for (let end = start; end <= limit; end += 1) {
        const endLine = stream[end]!.line;
        if (skipUsed && used.has(endLine)) break;
        const token = stream[end]!.token;
        const count = (counts.get(token) ?? 0) + 1;
        counts.set(token, count);
        if (count === 1 && sourceSet.has(token)) matched += 1;
        const length = end - start + 1;
        if (length < minLength) continue;
        const score = (2 * matched) / (sourceSet.size + length);
        const endPage = lines[endLine]?.page;
        const adjusted = score
          - (endPage !== startPage ? 0.15 : 0)
          - Math.abs(length - sourceTokens.length) * 0.0005;
        if (!best || adjusted > best.score) best = { start, end, score: adjusted };
      }
    }
    return best && best.score >= threshold ? { start: best.start, end: best.end } : null;
  };

  const place = (segment: OverlaySegment, span: { start: number; end: number }): number => {
    const startLine = stream[span.start]!.line;
    const endLine = stream[span.end]!.line;
    const windowLines: number[] = [];
    for (let line = startLine; line <= endLine; line += 1) {
      if (used.has(line)) continue;
      used.add(line);
      windowLines.push(line);
    }
    if (!windowLines.length) return span.end + 1;
    const weights = windowLines.map((line) => Math.max(1, lineTokenCounts[line] ?? 1));
    const totalWeight = weights.reduce((sum, weight) => sum + weight, 0) || 1;
    const words = segment.translated!.trim().split(/\s+/).filter(Boolean);
    // Largest-remainder allocation keeps the full span masked/replaced even when
    // translation length differs from the source line count.
    const raw = weights.map((weight) => (words.length * weight) / totalWeight);
    const counts = raw.map((value) => Math.floor(value));
    let remainder = words.length - counts.reduce((sum, value) => sum + value, 0);
    const order = raw
      .map((value, index) => ({ index, frac: value - Math.floor(value) }))
      .sort((a, b) => b.frac - a.frac || a.index - b.index);
    for (let i = 0; i < order.length && remainder > 0; i += 1) {
      counts[order[i]!.index]! += 1;
      remainder -= 1;
    }
    // If there are more lines than words, keep every line masked so the original
    // text never leaks through; only lines with assigned words get text.
    let offset = 0;
    windowLines.forEach((line, index) => {
      const count = index === windowLines.length - 1 ? words.length - offset : (counts[index] ?? 0);
      const chunk = words.slice(offset, offset + Math.max(0, count)).join(' ');
      offset += Math.max(0, count);
      placements.push({ line, text: chunk });
    });
    return span.end + 1;
  };

  // First pass follows the PDF's reading order; the lookahead window keeps
  // repeated headings and running headers from matching the wrong occurrence.
  for (const segment of segments) {
    if (!segment.translatable || !segment.translated?.trim() || segment.type === 'IMAGE') continue;
    const span = bestSpan(segment, cursor - 10, cursor + 80, false, 0.42);
    if (!span) {
      unmatched.push(segment);
      continue;
    }
    cursor = place(segment, span);
  }

  // Second pass recovers blocks whose extraction differs from the bbox layout
  // (hyphenation, TOC dot leaders, merged headings) by scanning unused lines.
  for (const segment of unmatched) {
    const span = bestSpan(segment, 0, stream.length - 1, true, 0.32);
    if (span) place(segment, span);
  }

  return placements.sort((a, b) => a.line - b.line);
}

async function renderPageImages(inputPath: string, tempDir: string, pages: PdfPage[]): Promise<Map<number, string>> {
  const images = new Map<number, string>();
  if (!pages.length) return images;
  const dpi = positiveInt(process.env.PDF_OVERLAY_DPI, 120, 72, 200);
  const prefix = join(tempDir, 'overlay-page');
  await runCommand('pdftoppm', ['-png', '-r', String(dpi), inputPath, prefix]);
  for (const file of await readdir(tempDir)) {
    const match = /^overlay-page-(\d+)\.png$/i.exec(file);
    if (!match) continue;
    const pageNumber = Number(match[1]);
    if (!pages.some((page) => page.number === pageNumber)) continue;
    images.set(pageNumber, join(tempDir, file));
  }
  return images;
}

function buildPageHtml(
  page: PdfPage,
  imageDataUri: string | undefined,
  placements: LinePlacement[],
  lines: TextLine[],
  languageCode: string,
): string {
  const rtl = ['ar', 'he', 'fa', 'ur'].includes((languageCode.toLowerCase().split('-')[0] ?? ''));
  const dir = rtl ? 'rtl' : 'ltr';
  const align = rtl ? 'right' : 'left';
  const font = rtl
    ? "'Noto Naskh Arabic','Amiri','DejaVu Sans',Arial,sans-serif"
    : "'DejaVu Sans',Arial,sans-serif";
  const parts: string[] = [];
  parts.push(`<!doctype html><html lang="${escapeHtml(languageCode)}" dir="${dir}"><head><meta charset="utf-8"/>`);
  parts.push('<style>');
  parts.push('html,body{margin:0;padding:0;overflow:hidden;}');
  parts.push(`body{font-family:${font};color:#111;}`);
  parts.push('.page{position:relative;overflow:hidden;}');
  parts.push('.bg{position:absolute;left:0;top:0;z-index:0;}');
  parts.push('.mask{position:absolute;z-index:1;}');
  parts.push(`.text{position:absolute;z-index:2;overflow:hidden;white-space:nowrap;line-height:1.02;`);
  parts.push(`direction:${dir};text-align:${align};unicode-bidi:isolate;}`);
  parts.push('</style></head><body>');
  parts.push(`<section class="page" data-width="${page.width}" data-height="${page.height}"`);
  parts.push(` style="width:${page.width}pt;height:${page.height}pt">`);
  if (imageDataUri) {
    parts.push(`<img class="bg" src="${imageDataUri}" style="width:${page.width}pt;height:${page.height}pt"/>`);
  }
  for (const placement of placements) {
    const line = lines[placement.line]!;
    const x = line.xMin - 1;
    const y = line.yMin - 1;
    const width = line.xMax - line.xMin + 2;
    const height = line.yMax - line.yMin + 2;
    const box = `left:${x}pt;top:${y}pt;width:${width}pt;height:${height}pt`;
    parts.push(`<div class="mask" data-x="${x}" data-y="${y}" data-w="${width}" data-h="${height}" style="${box}"></div>`);
    parts.push(`<div class="text" data-size="${(line.yMax - line.yMin) * 0.92}" style="${box}">${escapeHtml(placement.text)}</div>`);
  }
  parts.push('</section>');
  parts.push(`<script>
window.__overlayReady = false;
window.addEventListener('load', function () {
  var page = document.querySelector('.page');
  var img = page.querySelector('.bg');
  if (img && img.complete && img.naturalWidth) {
    var pageWidth = parseFloat(page.dataset.width);
    var pageHeight = parseFloat(page.dataset.height);
    var canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    var context = canvas.getContext('2d');
    context.drawImage(img, 0, 0);
    var scaleX = canvas.width / pageWidth;
    var scaleY = canvas.height / pageHeight;
    page.querySelectorAll('.mask').forEach(function (mask) {
      var x = parseFloat(mask.dataset.x);
      var y = parseFloat(mask.dataset.y);
      var w = parseFloat(mask.dataset.w);
      var h = parseFloat(mask.dataset.h);
      // Sample just outside the line box at several points and take the median
      // RGB so a border, rule or stray glyph cannot tint the whole mask.
      var samples = [
        [x + w * 0.05, y - 1], [x + w * 0.5, y - 1], [x + w * 0.95, y - 1],
        [x + w * 0.05, y + h + 1], [x + w * 0.5, y + h + 1], [x + w * 0.95, y + h + 1],
        [x - 1, y + h * 0.5], [x + w + 1, y + h * 0.5],
      ];
      var channels = [[], [], []];
      samples.forEach(function (point) {
        var px = Math.min(canvas.width - 1, Math.max(0, Math.round(point[0] * scaleX)));
        var py = Math.min(canvas.height - 1, Math.max(0, Math.round(point[1] * scaleY)));
        var pixel = context.getImageData(px, py, 1, 1).data;
        for (var c = 0; c < 3; c++) channels[c].push(pixel[c]);
      });
      var median = channels.map(function (values) {
        values.sort(function (a, b) { return a - b; });
        return values[Math.floor(values.length / 2)];
      });
      mask.style.background = 'rgb(' + median[0] + ',' + median[1] + ',' + median[2] + ')';
    });
    page.querySelectorAll('.text').forEach(function (el) {
      var size = parseFloat(el.dataset.size);
      el.style.fontSize = size + 'pt';
      while ((el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1) && size > 5) {
        size -= 0.5;
        el.style.fontSize = size + 'pt';
      }
    });
  } else if (page.querySelectorAll('.mask').length) {
    window.__overlayError = 'background image did not load';
  }
  window.__overlayReady = true;
});
</script></body></html>`);
  return parts.join('\n');
}

/**
 * Returns null only for bilingual mode (which intentionally shows both texts).
 * For a regular translated PDF, a failure is thrown instead of silently
 * downgrading to the block renderer that loses figures and page geometry.
 */
export async function buildOverlayPdf(opts: OverlayOptions): Promise<Buffer | null> {
  if (opts.bilingual) return null;
  if (!opts.sourcePdf.length) throw new Error('PDF overlay: empty source file');
  const tempDir = await mkdtemp(join(tmpdir(), 'sanadi-pdf-overlay-'));
  let browser: Awaited<ReturnType<typeof puppeteer.launch>> | null = null;
  try {
    const inputPath = join(tempDir, 'source.pdf');
    await writeFile(inputPath, opts.sourcePdf);
    const bboxPath = join(tempDir, 'layout.html');
    await runCommand('pdftotext', ['-bbox-layout', inputPath, bboxPath]);
    const layout = parseBboxLayout(await readFile(bboxPath, 'utf8'));
    if (!layout.pages.length || !layout.lines.length) {
      throw new Error('PDF overlay: no positioned text found in source PDF');
    }
    const placements = alignTranslations(opts.segments, layout.lines);
    if (!placements.length) {
      throw new Error('PDF overlay: no translations could be aligned with source lines');
    }
    const images = await renderPageImages(inputPath, tempDir, layout.pages);
    if (!images.size) throw new Error('PDF overlay: failed to rasterize source pages');
    const byPage = new Map<number, LinePlacement[]>();
    for (const placement of placements) {
      const page = layout.lines[placement.line]?.page;
      if (page === undefined) continue;
      const list = byPage.get(page) ?? [];
      list.push(placement);
      byPage.set(page, list);
    }

    browser = await puppeteer.launch({
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
      executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || undefined,
    });
    const page = await browser.newPage();
    const parts: string[] = [];
    for (const pdfPage of layout.pages) {
      const imagePath = images.get(pdfPage.number);
      const imageData = imagePath ? await readFile(imagePath) : undefined;
      const html = buildPageHtml(
        pdfPage,
        imageData ? `data:image/png;base64,${imageData.toString('base64')}` : undefined,
        byPage.get(pdfPage.number) ?? [],
        layout.lines,
        opts.languageCode,
      );
      await page.setContent(html, { waitUntil: 'load', timeout: 60000 });
      await page.waitForFunction('window.__overlayReady === true', { timeout: 30000 });
      const overlayError = await page.evaluate('window.__overlayError || null');
      if (overlayError) throw new Error(`PDF overlay: ${overlayError} on page ${pdfPage.number}`);
      const pdf = await page.pdf({
        width: `${pdfPage.width}pt`,
        height: `${pdfPage.height}pt`,
        printBackground: true,
        margin: { top: '0', right: '0', bottom: '0', left: '0' },
      });
      const partPath = join(tempDir, `part-${String(pdfPage.number).padStart(5, '0')}.pdf`);
      await writeFile(partPath, pdf);
      parts.push(partPath);
    }
    await browser.close();
    browser = null;
    const outputPath = join(tempDir, 'merged.pdf');
    await runCommand('pdfunite', [...parts, outputPath]);
    const result = await readFile(outputPath);
    if (!result.subarray(0, 5).equals(Buffer.from('%PDF-'))) {
      throw new Error('PDF overlay: merged output is not a PDF');
    }
    return result;
  } finally {
    if (browser) await browser.close().catch(() => undefined);
    await rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
  }
}
