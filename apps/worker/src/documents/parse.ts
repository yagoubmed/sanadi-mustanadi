import * as mammoth from 'mammoth';
import TurndownService from 'turndown';
import AdmZip from 'adm-zip';
import { franc } from 'franc-min';
import * as path from 'node:path';
import type { BlockType } from '@prisma/client';
import { parseDocx } from './docx';
import { parseLegacyDoc } from './legacy-doc';
import { texToMarkdown } from './latex';
import { extractPdf } from './pdf';

export { texToMarkdown, convertLatex, containsLatexCommand, stripResidualLatex } from './latex';

export interface ParsedBlock {
  type: BlockType;
  text: string;
  level: number;
  metadata: Record<string, unknown>;
  isTranslatable: boolean;
}

export interface RawExtraction {
  text: string;
  images: { data: Buffer; name: string }[];
  /** Structured OOXML blocks preserve frames, raster images and tables. */
  blocks?: ParsedBlock[];
}

const LANGUAGE_MAP: Record<string, string> = {
  eng: 'en', ara: 'ar', fra: 'fr', spa: 'es', deu: 'de', ita: 'it', por: 'pt',
  zho: 'zh', jpn: 'ja', rus: 'ru', tur: 'tr',
};

/**
 * A paragraph shorter than this is a fragmentation artefact more often than a
 * real paragraph (PDF line breaks, one-word cells, stray captions). Such blocks
 * are coalesced with adjacent paragraphs so translators never get a textarea
 * for a single word.
 */
export const MIN_PARAGRAPH_WORDS = 6;

const CJK_CHARACTER = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]/g;

function paragraphWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  // CJK scripts do not separate words with spaces, so a full Chinese/Japanese
  // paragraph would otherwise count as one "word" and be merged away.
  const spaced = trimmed.split(/\s+/).filter(Boolean).length;
  const cjk = (trimmed.match(CJK_CHARACTER) ?? []).length;
  return spaced + Math.floor(cjk / 2);
}

function isMergeableParagraph(block: ParsedBlock): boolean {
  if (block.type !== 'PARAGRAPH' || !block.isTranslatable || !block.text.trim()) return false;
  if (block.metadata.caption) return false;
  const source = block.metadata.source;
  return source === undefined || source === 'docx-paragraph' || source === 'docx-textbox' || source === 'legacy-paragraph';
}

function sharesParagraphStructure(left: ParsedBlock, right: ParsedBlock): boolean {
  return (left.metadata.source ?? null) === (right.metadata.source ?? null)
    && (left.metadata.frameId ?? null) === (right.metadata.frameId ?? null);
}

function appendParagraph(target: ParsedBlock, extra: ParsedBlock): void {
  target.text = `${target.text} ${extra.text}`.replace(/\s+/g, ' ').trim();
  const merged = Number(target.metadata.mergedParagraphs ?? 1) + Number(extra.metadata.mergedParagraphs ?? 1);
  target.metadata = { ...target.metadata, mergedParagraphs: merged };
}

/**
 * Coalesces tiny neighbouring paragraphs before they are persisted as content
 * blocks. Consecutive short paragraphs become one paragraph; a lone short
 * paragraph is folded into the adjacent paragraph so it does not survive as a
 * one-word translation unit. Structural blocks (headings, lists, tables,
 * captions, images and table cells) always break the run.
 */
export function mergeShortParagraphs(blocks: ParsedBlock[], minWords = MIN_PARAGRAPH_WORDS): ParsedBlock[] {
  const result: ParsedBlock[] = [];
  let pending: ParsedBlock | null = null;
  let pendingWords = 0;

  const flush = () => {
    if (!pending) return;
    if (pendingWords < minWords) {
      const previous = result[result.length - 1];
      if (previous && isMergeableParagraph(previous) && sharesParagraphStructure(previous, pending)) {
        appendParagraph(previous, pending);
        pending = null;
        pendingWords = 0;
        return;
      }
    }
    result.push(pending);
    pending = null;
    pendingWords = 0;
  };

  for (const block of blocks) {
    if (!isMergeableParagraph(block)) {
      flush();
      result.push(block);
      continue;
    }

    const copy: ParsedBlock = { ...block, metadata: { ...block.metadata } };
    const words = paragraphWords(copy.text);

    if (!pending) {
      pending = copy;
      pendingWords = words;
      continue;
    }

    if (!sharesParagraphStructure(pending, copy)) {
      flush();
      pending = copy;
      pendingWords = words;
      continue;
    }

    if (pendingWords < minWords || words < minWords) {
      appendParagraph(pending, copy);
      pendingWords = paragraphWords(pending.text);
      continue;
    }

    flush();
    pending = copy;
    pendingWords = words;
  }

  flush();
  return result;
}

export function detectLanguage(text: string): string {
  const sample = text.slice(0, 20000);
  if (sample.length < 40) return 'en';
  const arabic = (sample.match(/[\u0600-\u06FF]/g) ?? []).length;
  const latin = (sample.match(/[A-Za-z]/g) ?? []).length;
  if (arabic > latin && arabic > 20) return 'ar';
  return LANGUAGE_MAP[franc(sample)] ?? 'en';
}

export function normalizeZipPath(entryName: string): string {
  return entryName.replace(/\\/g, '/').replace(/^\.?\//, '').trim();
}

/**
 * Drops TeX line comments. Figure references that are commented out must not
 * become visible blocks, and commented prose should not be translated.
 * Escaped percent signs (`100\%`) are kept.
 */
export function stripTexComments(tex: string): string {
  return tex
    .split('\n')
    .map((line) => {
      for (let cursor = 0; cursor < line.length; cursor += 1) {
        if (line[cursor] !== '%') continue;
        let backslashes = 0;
        for (let before = cursor - 1; before >= 0 && line[before] === '\\'; before -= 1) backslashes += 1;
        if (backslashes % 2 === 0) return line.slice(0, cursor);
      }
      return line;
    })
    .join('\n');
}

export function selectLatexRoot(entries: AdmZip.IZipEntry[]): AdmZip.IZipEntry | null {
  const texEntries = entries.filter((entry) => !entry.isDirectory && /\.tex$/i.test(entry.entryName));
  if (!texEntries.length) return null;
  const scored = texEntries.map((entry) => {
    const name = normalizeZipPath(entry.entryName);
    const base = path.posix.basename(name).toLowerCase();
    const depth = name.split('/').filter(Boolean).length;
    let score = 0;
    if (base === 'main.tex') score += 100;
    if (base.includes('main')) score += 20;
    if (depth === 1) score += 10;
    score -= Math.min(depth, 8);
    return { entry, score };
  });
  scored.sort((left, right) => right.score - left.score || left.entry.entryName.length - right.entry.entryName.length);
  return scored[0]?.entry ?? null;
}

function normalizeTexAssetPath(ref: string): string {
  return ref.trim().replace(/\\/g, '/').replace(/^\.?\//, '');
}

function resolveTexAsset(name: string, texDir: string, byPath: Map<string, AdmZip.IZipEntry>): AdmZip.IZipEntry | null {
  const normalized = normalizeTexAssetPath(name);
  if (!normalized) return null;
  const direct = byPath.get(path.posix.normalize(path.posix.join(texDir, normalized)))
    ?? byPath.get(path.posix.normalize(normalized));
  if (direct) return direct;
  const base = path.posix.basename(normalized).toLowerCase();
  const stem = base.replace(/\.[^.]+$/, '');
  const candidates = [...byPath.values()].filter((entry) => {
    const entryBase = path.posix.basename(normalizeZipPath(entry.entryName)).toLowerCase();
    return entryBase === base || entryBase.replace(/\.[^.]+$/, '') === stem;
  });
  if (candidates.length === 1) return candidates[0] ?? null;
  const inSameDir = candidates.find((entry) => normalizeZipPath(entry.entryName).startsWith(texDir ? `${texDir}/` : ''));
  return inSameDir ?? candidates[0] ?? null;
}

const NON_GRAPHIC_EXTENSIONS = /\.(tex|bib|sty|cls|bst|aux|log|toc|out)$/i;

function resolveGraphic(name: string, texDir: string, byPath: Map<string, AdmZip.IZipEntry>): AdmZip.IZipEntry | null {
  const entry = resolveTexAsset(name, texDir, byPath);
  if (!entry || NON_GRAPHIC_EXTENSIONS.test(entry.entryName)) return null;
  return entry;
}

/**
 * Expands `\input`/`\include` and turns every `\includegraphics` into a figure
 * block in a single pass, so figure order matches the order in the source.
 * Each included file keeps its own directory so relative paths still resolve.
 */
function expandLatexSource(
  tex: string,
  texDir: string,
  byPath: Map<string, AdmZip.IZipEntry>,
  images: { data: Buffer; name: string }[],
  visited: Set<string>,
  depth: number,
): string {
  if (depth > 8) return tex;

  const commandRe = /\\includegraphics\*?(?:\[[^\]]*\])?\{([^}]+)\}|\\(?:input|include)\{([^}]+)\}/g;
  return tex.replace(commandRe, (_match, graphicRef: string | undefined, includeRef: string | undefined) => {
    if (graphicRef !== undefined) {
      const entry = resolveGraphic(graphicRef, texDir, byPath);
      if (!entry) {
        const missing = path.posix.basename(normalizeTexAssetPath(graphicRef)) || graphicRef.trim();
        return `\n\n![](texasset-missing:${missing})\n\n`;
      }
      const entryName = normalizeZipPath(entry.entryName);
      const name = path.posix.basename(entryName) || `image-${images.length + 1}`;
      images.push({ data: entry.getData(), name });
      return `\n\n![](texasset:${name})\n\n`;
    }

    const ref = includeRef ?? '';
    const normalized = normalizeTexAssetPath(ref);
    const candidates = [normalized, normalized.endsWith('.tex') ? normalized : `${normalized}.tex`];
    for (const candidate of candidates) {
      const entry = resolveTexAsset(candidate, texDir, byPath);
      if (!entry || !/\.tex$/i.test(entry.entryName)) continue;
      const entryName = normalizeZipPath(entry.entryName);
      if (visited.has(entryName)) return ' ';
      const childDir = path.posix.dirname(entryName);
      const child = stripTexComments(entry.getData().toString('utf8'));
      return `\n${expandLatexSource(child, childDir === '.' ? '' : childDir, byPath, images, new Set([...visited, entryName]), depth + 1)}\n`;
    }
    return ' ';
  });
}

function extractLatexZip(buffer: Buffer): RawExtraction {
  const zip = new AdmZip(buffer);
  const entries = zip.getEntries().filter((entry) => !entry.isDirectory);
  const byPath = new Map(entries.map((entry) => [normalizeZipPath(entry.entryName), entry]));
  const root = selectLatexRoot(entries);
  if (!root) {
    const textEntries = entries.filter((entry) => /\.(tex|md|txt)$/i.test(entry.entryName));
    const text = textEntries.map((entry) => {
      const content = entry.getData().toString('utf8');
      const rendered = /\.tex$/i.test(entry.entryName) ? texToMarkdown(stripTexComments(content)) : content;
      return `% --- ${entry.entryName} ---\n${rendered}`;
    }).join('\n\n');
    return { text, images: [] };
  }

  const rootName = normalizeZipPath(root.entryName);
  const texDir = path.posix.dirname(rootName) === '.' ? '' : path.posix.dirname(rootName);
  const images: { data: Buffer; name: string }[] = [];
  const tex = expandLatexSource(
    stripTexComments(root.getData().toString('utf8')),
    texDir,
    byPath,
    images,
    new Set([rootName]),
    0,
  );

  return { text: texToMarkdown(tex), images };
}

export async function extractRawText(buffer: Buffer, extension: string): Promise<RawExtraction> {
  const images: { data: Buffer; name: string }[] = [];
  if (extension === '.doc') {
    return parseLegacyDoc(buffer);
  }
  if (extension === '.docx') {
    try {
      return await parseDocx(buffer);
    } catch {
      // A malformed or non-standard package still gets the permissive mammoth fallback.
      const result = await mammoth.convertToHtml({ buffer }, {
        convertImage: mammoth.images.imgElement((image) => {
          return image.read('base64').then((imageBuffer) => {
            const contentType = image.contentType || 'image/png';
            images.push({ data: Buffer.from(imageBuffer, 'base64'), name: contentType.includes('png') ? 'image.png' : 'image.jpg' });
            return { src: `data:${contentType};base64,${imageBuffer}` };
          });
        }),
      });
      const turndown = new TurndownService({ headingStyle: 'atx', bulletListMarker: '-', codeBlockStyle: 'fenced' });
      return { text: turndown.turndown(result.value), images };
    }
  }
  if (extension === '.pdf') {
    return extractPdf(buffer);
  }
  if (extension === '.tex') {
    return { text: buffer.toString('utf8'), images };
  }
  if (extension === '.zip') {
    return extractLatexZip(buffer);
  }
  return { text: buffer.toString('utf8'), images };
}

export function markdownToBlocks(markdown: string): ParsedBlock[] {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const blocks: ParsedBlock[] = [];
  let headingStack: { level: number; title: string }[] = [];
  let paragraph: string[] = [];
  let listItems: string[] = [];
  let tableRows: string[] = [];
  let imageAssetCount = 0;
  let codeFence: string | null = null;
  let codeLines: string[] = [];

  const flushParagraph = () => {
    const text = paragraph.join(' ').replace(/\s+/g, ' ').trim();
    if (text) blocks.push({ type: 'PARAGRAPH', text, level: headingStack.length, metadata: {}, isTranslatable: true });
    paragraph = [];
  };
  const flushList = () => {
    if (listItems.length) {
      blocks.push({ type: 'LIST', text: listItems.join('\n'), level: headingStack.length, metadata: { itemCount: listItems.length }, isTranslatable: true });
      listItems = [];
    }
  };
  const flushTable = () => {
    if (tableRows.length) {
      blocks.push({ type: 'TABLE', text: tableRows.join('\n'), level: headingStack.length, metadata: { rowCount: tableRows.length }, isTranslatable: true });
      tableRows = [];
    }
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    const fence = /^(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (codeFence) {
        blocks.push({
          type: 'CODE',
          text: codeLines.join('\n'),
          level: headingStack.length,
          metadata: { language: line.slice(fence[1]!.length).trim() },
          isTranslatable: false,
        });
        codeFence = null;
        codeLines = [];
      } else {
        flushParagraph(); flushList(); flushTable();
        codeFence = fence[1]!;
        codeLines = [];
      }
      continue;
    }
    if (codeFence) {
      codeLines.push(rawLine);
      continue;
    }
    if (!line) {
      flushParagraph(); flushList(); flushTable();
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      flushParagraph(); flushList(); flushTable();
      const level = heading[1]!.length;
      const title = heading[2]!;
      const type: BlockType = level === 1 ? 'CHAPTER' : level === 2 ? 'HEADING' : 'SUBHEADING';
      headingStack = headingStack.filter((h) => h.level < level);
      headingStack.push({ level, title });
      blocks.push({ type, text: title, level, metadata: { headingLevel: level }, isTranslatable: true });
      continue;
    }
    if (/^[-*+]\s+/.test(line)) {
      flushParagraph(); flushTable();
      listItems.push(line.replace(/^[-*+]\s+/, ''));
      continue;
    }
    if (line.startsWith('|')) {
      flushParagraph(); flushList();
      tableRows.push(line);
      continue;
    }
    if (/^!\[.*\]\(.*\)$/.test(line)) {
      flushParagraph(); flushList(); flushTable();
      const image = /^!\[.*\]\(([^)]+)\)$/.exec(line);
      const target = image?.[1]?.trim() ?? '';
      const external = /^(?:https?:|data:)/i.test(target);
      const texAsset = target.startsWith('texasset:');
      const pdfAsset = target.startsWith('pdfasset:');
      const asset = texAsset || pdfAsset;
      const missing = target.startsWith('texasset-missing:');
      if (asset) imageAssetCount += 1;
      blocks.push({
        type: 'IMAGE',
        text: line,
        level: headingStack.length,
        metadata: {
          markdownImage: true,
          ...(asset ? { imagePath: target.slice(target.indexOf(':') + 1), imageIndex: imageAssetCount } : {}),
          ...(missing ? { imagePath: target.slice('texasset-missing:'.length), missingImage: true } : {}),
          ...(external ? { imageUrl: target } : {}),
        },
        isTranslatable: false,
      });
      continue;
    }
    if (/^\$\$[\s\S]*\$\$$/.test(line) || /^\$.+\$$/.test(line)) {
      flushParagraph(); flushList(); flushTable();
      blocks.push({ type: 'MATH', text: line, level: headingStack.length, metadata: {}, isTranslatable: false });
      continue;
    }
    flushList(); flushTable();
    paragraph.push(line);
  }
  if (codeFence) {
    blocks.push({
      type: 'CODE',
      text: codeLines.join('\n'),
      level: headingStack.length,
      metadata: {},
      isTranslatable: false,
    });
  }
  flushParagraph(); flushList(); flushTable();
  return blocks;
}
