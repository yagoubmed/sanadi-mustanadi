import fs from 'node:fs';
import path from 'node:path';
import Tesseract from 'tesseract.js';
import { Logger } from '../logger';

export interface OcrBbox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface OcrWord {
  text: string;
  confidence: number;
  bbox: OcrBbox;
  isLtr: boolean;
}

export interface OcrLine {
  text: string;
  confidence: number;
  bbox: OcrBbox;
  words: OcrWord[];
}

export interface OcrRegion {
  text: string;
  confidence: number;
  bbox: OcrBbox;
  isLtr: boolean;
  lines?: OcrLine[];
  words?: OcrWord[];
}

export interface OcrResult {
  text: string;
  confidence: number;
  regions: OcrRegion[];
  provider: string;
  width?: number;
  height?: number;
}

export interface VisualAnalysis {
  kind: 'TABLE' | 'CHART' | 'DIAGRAM' | 'PAGE' | 'IMAGE';
  confidence: number;
  summary: string;
  details: {
    title?: string;
    rows?: number;
    columns?: number;
    cells?: string[][];
    xAxisLabels?: string[];
    yAxisLabels?: string[];
    series?: string[];
    legend?: string[];
    nodes?: string[];
    connectors?: number;
  };
}

export type OcrWorker = Awaited<ReturnType<typeof Tesseract.createWorker>>;

const OCR_PROVIDER = 'tesseract.js/local-traineddata';

const RASTER_SIGNATURES: Array<(data: Buffer) => boolean> = [
  (data) => data.length > 8 && data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  (data) => data.length > 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff,
  (data) => data.length > 6 && data.subarray(0, 6).toString('ascii') === 'GIF87a',
  (data) => data.length > 6 && data.subarray(0, 6).toString('ascii') === 'GIF89a',
  (data) => data.length > 12 && data.subarray(0, 4).toString('ascii') === 'RIFF' && data.subarray(8, 12).toString('ascii') === 'WEBP',
  (data) => data.length > 2 && data.subarray(0, 2).toString('ascii') === 'BM',
  (data) => data.length > 4 && data.subarray(0, 4).equals(Buffer.from([0x49, 0x49, 0x2a, 0x00])),
  (data) => data.length > 4 && data.subarray(0, 4).equals(Buffer.from([0x4d, 0x4d, 0x00, 0x2a])),
];

/** Tesseract/Leptonica only decodes raster formats; EMF/WMF vectors crash the OCR worker. */
export function isRasterImage(data: Buffer): boolean {
  return RASTER_SIGNATURES.some((matches) => matches(data));
}

export function imageMimeType(name: string, data: Buffer): string {
  const extension = name.split('.').pop()?.toLowerCase();
  const byExtension: Record<string, string> = {
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
    webp: 'image/webp', bmp: 'image/bmp', tif: 'image/tiff', tiff: 'image/tiff',
    emf: 'image/x-emf', wmf: 'image/wmf',
    pdf: 'application/pdf', svg: 'image/svg+xml', eps: 'application/postscript',
  };
  if (extension && byExtension[extension]) return byExtension[extension]!;
  if (isRasterImage(data)) return data[0] === 0x89 ? 'image/png' : 'image/jpeg';
  return 'application/octet-stream';
}

export function findTessdataPath(languages = process.env.OCR_LANGUAGES || 'eng+ara+fra'): string | null {
  const required = languages.split('+').map((language) => language.trim()).filter(Boolean);
  const candidates = [
    process.env.TESSDATA_PATH,
    path.resolve(process.cwd(), 'apps/worker/assets/tesseract'),
    path.resolve(process.cwd(), 'assets/tesseract'),
    path.resolve(__dirname, '../../assets/tesseract'),
    path.resolve(__dirname, '../../../../apps/worker/assets/tesseract'),
  ].filter((candidate): candidate is string => Boolean(candidate));

  return candidates.find((candidate) => required.every((language) =>
    fs.existsSync(path.join(candidate, `${language}.traineddata`)),
  )) ?? null;
}

export function classifyVisual(currentKind: string, ocrText: string): string {
  const text = ocrText.trim();
  if (!text) return currentKind || 'IMAGE';
  const lines = text.split(/\n/).map((line) => line.trim()).filter(Boolean);
  const lower = text.toLowerCase();
  const separators = lines.filter((line) => /\|/.test(line) || /\t/.test(line) || /\s{3,}/.test(line)).length;
  const numericLines = lines.filter((line) => /\d/.test(line)).length;
  const percentages = (text.match(/\d+(?:[.,]\d+)?\s*%/g) ?? []).length;

  if (separators >= 2 || /\b(table|column|row|جدول|عمود|صف)\b/.test(lower) && numericLines >= 2) return 'TABLE';
  if (/\b(diagram|flowchart|process|arrow|node|مخطط انسيابي|سهم)\b/.test(lower)) return 'DIAGRAM';
  if (percentages >= 2 || /\b(chart|graph|axis|legend|series|مخطط|محور)\b/.test(lower)) return 'CHART';
  return currentKind || 'IMAGE';
}

export function buildLayout(regions: OcrRegion[]): {
  readingOrder: string[];
  regions: Array<{ text: string; confidence: number; bbox: OcrRegion['bbox']; direction: 'ltr' | 'rtl' }>;
} {
  const ordered = [...regions].sort((a, b) => a.bbox.y0 - b.bbox.y0 || a.bbox.x0 - b.bbox.x0);
  return {
    readingOrder: ordered.map((region) => region.text),
    regions: ordered.map((region) => ({
      text: region.text,
      confidence: region.confidence,
      bbox: region.bbox,
      direction: region.isLtr ? 'ltr' : 'rtl',
    })),
  };
}

const ARABIC_SCRIPT = /[\u0600-\u06FF]/;

function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

function centerX(bbox: OcrBbox): number { return (bbox.x0 + bbox.x1) / 2; }
function centerY(bbox: OcrBbox): number { return (bbox.y0 + bbox.y1) / 2; }
function boxWidth(bbox: OcrBbox): number { return Math.max(1, bbox.x1 - bbox.x0); }

function collectWords(result: OcrResult): OcrWord[] {
  return result.regions.flatMap((region) => region.words
    ? region.words
    : (region.lines ?? []).flatMap((line) => line.words));
}

function collectLines(result: OcrResult): string[] {
  return result.regions.flatMap((region) => (region.lines?.length
    ? region.lines.map((line) => line.text)
    : region.text.split(/\n/))).map((line) => line.trim()).filter(Boolean);
}

function isArabicDominant(text: string): boolean {
  const arabic = (text.match(/[\u0600-\u06FF]/g) ?? []).length;
  const latin = (text.match(/[A-Za-z]/g) ?? []).length;
  return arabic > 0 && arabic >= latin;
}

function tableAnalysis(result: OcrResult, arabic: boolean, confidence: number): VisualAnalysis | null {
  const words = collectWords(result).filter((word) => word.text.trim());
  const lines = collectLines(result);
  const separatorRows = lines
    .map((line) => line.split(/\s*(?:\||\t)\s*/).map((cell) => cell.trim()).filter(Boolean))
    .filter((cells) => cells.length >= 2);
  const keyword = /\b(table|column|row|جدول|عمود|صف)\b/i.test(result.text);

  let cells: string[][] = [];
  if (words.length >= 4) {
    const rowHeight = median(words.map((word) => word.bbox.y1 - word.bbox.y0).filter((value) => value > 0));
    const rowTolerance = Math.max(4, rowHeight * 0.7);
    const rows: OcrWord[][] = [];
    for (const word of [...words].sort((a, b) => centerY(a.bbox) - centerY(b.bbox))) {
      const row = rows.find((candidate) => Math.abs(centerY(candidate[0]!.bbox) - centerY(word.bbox)) <= rowTolerance);
      if (row) row.push(word);
      else rows.push([word]);
    }
    const rtl = words.filter((word) => !word.isLtr).length >= words.length / 2;
    const gapThreshold = Math.max(8, median(words.map((word) => boxWidth(word.bbox))) * 1.8);
    cells = rows.map((row) => {
      const ordered = [...row].sort((a, b) => rtl ? b.bbox.x0 - a.bbox.x0 : a.bbox.x0 - b.bbox.x0);
      const rowCells: string[] = [];
      let current = '';
      let previous: OcrWord | undefined;
      for (const word of ordered) {
        const gap = previous
          ? rtl ? previous.bbox.x0 - word.bbox.x1 : word.bbox.x0 - previous.bbox.x1
          : 0;
        if (current && gap > gapThreshold) {
          rowCells.push(current.trim());
          current = '';
        }
        current = current ? `${current} ${word.text.trim()}` : word.text.trim();
        previous = word;
      }
      if (current) rowCells.push(current.trim());
      return rowCells.filter(Boolean);
    });
  }

  if (separatorRows.length >= 2) cells = separatorRows;
  const columnCounts = cells.map((row) => row.length);
  const consistent = columnCounts.some((count) => count >= 2 && columnCounts.filter((value) => value === count).length >= 2);
  if (!cells.length || !(consistent || (keyword && cells.some((row) => row.length >= 2)) || separatorRows.length >= 2)) return null;

  const rows = cells.length;
  const columns = Math.max(...columnCounts, 0);
  const title = cells[0]?.length === 1 ? cells[0]![0] : undefined;
  return {
    kind: 'TABLE',
    confidence,
    summary: arabic ? `جدول: ${columns} أعمدة × ${rows} صفوف` : `Table: ${columns} columns × ${rows} rows`,
    details: {
      ...(title ? { title } : {}),
      rows,
      columns,
      cells: cells.slice(0, 20).map((row) => row.slice(0, 10)),
    },
  };
}

function diagramAnalysis(result: OcrResult, arabic: boolean, confidence: number): VisualAnalysis | null {
  const connectors = (result.text.match(/->|-->|→|←|↓|↑|سهم|arrow/gi) ?? []).length;
  const keyword = /\b(diagram|flowchart|process|node|مخطط انسيابي|سهم)\b/i.test(result.text);
  const nodes = collectLines(result).filter((line) => line.length <= 40);
  if (nodes.length < 3 || (!connectors && !keyword)) return null;
  return {
    kind: 'DIAGRAM',
    confidence,
    summary: arabic
      ? `مخطط انسيابي: ${nodes.length} عقدًا، ${connectors} سهمًا`
      : `Diagram: ${nodes.length} nodes, ${connectors} connectors`,
    details: { nodes: nodes.slice(0, 12), connectors },
  };
}

function chartAnalysis(result: OcrResult, arabic: boolean, confidence: number): VisualAnalysis | null {
  const words = collectWords(result).filter((word) => word.text.trim());
  if (!words.length) return null;
  const width = result.width ?? Math.max(...words.map((word) => word.bbox.x1));
  const height = result.height ?? Math.max(...words.map((word) => word.bbox.y1));
  const xAxisLabels = words.filter((word) => centerY(word.bbox) >= height * 0.68 && word.text.trim().length <= 16)
    .map((word) => word.text.trim());
  const yAxisLabels = words.filter((word) => centerX(word.bbox) <= width * 0.22 && centerY(word.bbox) < height * 0.68 && /\d/.test(word.text))
    .map((word) => word.text.trim());
  const legend = words.filter((word) => centerX(word.bbox) >= width * 0.72 && !/\d/.test(word.text) && word.text.trim().length <= 24)
    .map((word) => word.text.trim());
  const percentages = (result.text.match(/\d+(?:[.,]\d+)?\s*%/g) ?? []).length;
  const keyword = /\b(chart|graph|axis|legend|series|مخطط|محور)\b/i.test(result.text);
  const score = new Set(xAxisLabels).size + new Set(yAxisLabels).size + new Set(legend).size + percentages + (keyword ? 3 : 0);
  if (score < 4) return null;
  return {
    kind: 'CHART',
    confidence,
    summary: arabic
      ? `مخطط: ${new Set(xAxisLabels).size} تسميات محور أفقي، ${new Set(yAxisLabels).size} تسميات محور رأسي`
      : `Chart: ${new Set(xAxisLabels).size} x-axis labels, ${new Set(yAxisLabels).size} y-axis labels`,
    details: {
      xAxisLabels: [...new Set(xAxisLabels)].slice(0, 20),
      yAxisLabels: [...new Set(yAxisLabels)].slice(0, 20),
      series: [...new Set(legend)].slice(0, 12),
      legend: [...new Set(legend)].slice(0, 12),
    },
  };
}

/** Heuristic reconstruction from OCR word boxes; no network/AI call and no claim of full semantic understanding. */
export function buildVisualAnalysis(result: OcrResult): VisualAnalysis | null {
  if (!result.text.trim()) return null;
  const confidence = Math.max(0, Math.min(100, Math.round(result.confidence || 0)));
  const arabic = isArabicDominant(result.text);
  return tableAnalysis(result, arabic, confidence)
    ?? diagramAnalysis(result, arabic, confidence)
    ?? chartAnalysis(result, arabic, confidence);
}

let sharedOcrWorker: Promise<OcrWorker | null> | undefined;

/** Reuse one initialized OCR worker; creating it inside a job can stall BullMQ lock renewal. */
export function getSharedOcrWorker(): Promise<OcrWorker | null> {
  if (!sharedOcrWorker) sharedOcrWorker = createOcrWorker();
  return sharedOcrWorker;
}

export async function shutdownOcrWorker(): Promise<void> {
  const pending = sharedOcrWorker;
  sharedOcrWorker = undefined;
  const worker = await pending?.catch(() => null);
  if (worker) await worker.terminate().catch((error) => Logger.error('OCR worker shutdown failed', error));
}

export async function createOcrWorker(): Promise<OcrWorker | null> {
  if (process.env.OCR_ENABLED === 'false') {
    Logger.log('OCR disabled by OCR_ENABLED=false');
    return null;
  }
  const languages = process.env.OCR_LANGUAGES || 'eng+ara+fra';
  const langPath = findTessdataPath(languages);
  if (!langPath) {
    Logger.log(`OCR skipped: bundled traineddata for ${languages} was not found`);
    return null;
  }
  try {
    const worker = await Tesseract.createWorker(languages, Tesseract.OEM.LSTM_ONLY, {
      langPath,
      cacheMethod: 'none',
      gzip: false,
      logger: () => undefined,
    });
    // Tesseract rethrows worker errors on the next tick when nobody listens.
    // Keep decoder failures local to the extraction job instead of killing the process.
    const events = worker as unknown as { on?: (event: string, listener: (error: unknown) => void) => void };
    events.on?.('error', (error: unknown) => Logger.error('OCR worker error', error));
    await worker.setParameters({ preserve_interword_spaces: '1' });
    Logger.log(`OCR ready: ${OCR_PROVIDER}, languages=${languages}`);
    return worker;
  } catch (error) {
    Logger.error('OCR worker initialization failed', error);
    return null;
  }
}

export async function recognizeImage(worker: OcrWorker, image: Buffer): Promise<OcrResult> {
  if (!isRasterImage(image)) {
    throw new Error('OCR skipped: image is not a supported raster format');
  }
  const result = await worker.recognize(image, {}, { blocks: true });
  const page = result.data;
  const regions: OcrRegion[] = (page.blocks ?? [])
    .flatMap((block) => block.paragraphs ?? [])
    .map((paragraph) => {
      const lines: OcrLine[] = (paragraph.lines ?? [])
        .map((line) => ({
          text: line.text.trim(),
          confidence: line.confidence,
          bbox: { x0: line.bbox.x0, y0: line.bbox.y0, x1: line.bbox.x1, y1: line.bbox.y1 },
          words: (line.words ?? [])
            .map((word) => ({
              text: word.text.trim(),
              confidence: word.confidence,
              bbox: { x0: word.bbox.x0, y0: word.bbox.y0, x1: word.bbox.x1, y1: word.bbox.y1 },
              isLtr: paragraph.is_ltr,
            }))
            .filter((word) => word.text.length > 0),
        }))
        .filter((line) => line.text.length > 0);
      return {
        text: paragraph.text.trim(),
        confidence: paragraph.confidence,
        bbox: {
          x0: paragraph.bbox.x0,
          y0: paragraph.bbox.y0,
          x1: paragraph.bbox.x1,
          y1: paragraph.bbox.y1,
        },
        isLtr: paragraph.is_ltr,
        lines,
        words: lines.flatMap((line) => line.words),
      };
    })
    .filter((region) => region.text.length > 0);

  const allBoxes = regions.flatMap((region) => [
    region.bbox,
    ...(region.lines ?? []).flatMap((line) => line.bbox),
    ...(region.words ?? []).map((word) => word.bbox),
  ]);

  return {
    text: page.text.trim(),
    confidence: page.confidence,
    regions,
    provider: OCR_PROVIDER,
    width: allBoxes.length ? Math.max(...allBoxes.map((bbox) => bbox.x1)) : 0,
    height: allBoxes.length ? Math.max(...allBoxes.map((bbox) => bbox.y1)) : 0,
  };
}
