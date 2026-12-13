import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import TurndownService from 'turndown';
import WordExtractor from 'word-extractor';
import type { BlockType } from '@prisma/client';
import { parseDocx } from './docx';
import type { ParsedBlock, RawExtraction } from './parse';

const OLE_SIGNATURE = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
const ZIP_SIGNATURE = Buffer.from([0x50, 0x4b, 0x03, 0x04]);

function startsWith(buffer: Buffer, signature: Buffer): boolean {
  return buffer.length >= signature.length && buffer.subarray(0, signature.length).equals(signature);
}

function normalizeLines(text: string): string[] {
  return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
}

/** Each extracted line is treated as its own paragraph so blocks are not merged. */
function toMarkdown(text: string): string {
  return normalizeLines(text)
    .map((line) => line.replace(/[\t\f\v ]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n\n');
}

/**
 * Legacy binary Word files do not expose their style tree through the text
 * extractor, so headings have to be recognised from their wording. Exam and
 * report documents overwhelmingly mark sections with keywords such as
 * "التمرين" or "Exercise", or with a short line ending in a colon.
 */
// `\b` does not work after Arabic letters (they are not ECMAScript word
// characters), so the keyword boundary is expressed with a Unicode lookahead.
const HEADING_KEYWORD = /^(?:التمرين|السؤال|الجزء|الفصل|الباب|المحور|المقدمة|الخاتمة|الملحق|العمل المطلوب|المطلوب|الامتحان|امتحان|الحل|الإجابة|الاجابة|exercise|exercice|question|partie|chapitre|section|chapter|part|introduction|conclusion|task|assignment|solution|answer)(?=$|[^\p{L}\p{N}_])/iu;

const CODE_LINE = /^(?:@startuml\b|@enduml\b|skinparam\b|class\s|abstract\s+class\s|interface\s|enum\s|package\s|import\s|(?:public|private|protected|static)\s|return\b|if\s*\(|for\s*\(|while\s*\(|System\.out|[{}]|[-+][A-Za-z_][A-Za-z0-9_]*\s*[:(]|'.*|.*(?:<\|--|\*--|-->|\.>))\s*$/u;
const CODE_LINE_END = /[{};]\s*$/;
const SENTENCE_END = /[.!?؟:;…]\s*$/;

function isCodeLine(line: string): boolean {
  return CODE_LINE.test(line) || CODE_LINE_END.test(line);
}

function legacyHeading(line: string): { type: BlockType; level: number } | null {
  // Strip leading symbols (emoji bullets, dashes, numbering) before matching.
  // Tatweel (ـ) is a decorative Arabic elongation, so normalise it away when
  // looking for keywords like "امتحان" written as "امتحـان".
  const probe = line.replace(/\u0640/g, '').replace(/^[^\p{L}\p{N}]+/u, '').trim();
  if (!probe) return null;
  const words = probe.split(/\s+/).filter(Boolean);
  if (HEADING_KEYWORD.test(probe)) {
    if (/^(?:الامتحان|امتحان|examen|exam|test)(?=$|[^\p{L}\p{N}_])/iu.test(probe)) {
      return { type: 'DOCUMENT_TITLE', level: 1 };
    }
    if (/^(?:الجزء|الفصل|الباب|المحور|chapter|section|part)(?=$|[^\p{L}\p{N}_])/iu.test(probe)) {
      return { type: 'CHAPTER', level: 1 };
    }
    return { type: 'HEADING', level: 2 };
  }
  // Only short numbered lines become subheadings. Full sentences ending in a
  // colon (e.g. "نريد تصميم البرنامج ... كالآتي :") stay paragraphs.
  if (words.length <= 8 && /^(?:\d{1,2}[.)\-:]|[IVXLC]{1,5}[.)\-:])\s+\S/.test(probe)) return { type: 'SUBHEADING', level: 3 };
  return null;
}

/**
 * Rebuilds paragraphs, headings, code/diagram blocks and tab-separated layout
 * tables from the flat lines returned by the legacy extractor.
 *
 * Legacy Word exposes text as visual lines, not logical paragraphs. Two rules
 * keep the document readable without exploding it into one block per line:
 *  - lines that do not end in sentence punctuation are continuations and are
 *    joined with the following line;
 *  - PlantUML/Java/code runs and lines that are only diagram labels are
 *    collapsed into a single non-translatable CODE/DIAGRAM block.
 */
export function legacyTextToBlocks(text: string): ParsedBlock[] {
  const blocks: ParsedBlock[] = [];
  let tableRows: string[][] = [];
  let paragraphLines: string[] = [];
  let codeLines: string[] = [];
  let inPlantUml = false;

  const flushTable = () => {
    if (!tableRows.length) return;
    const columns = Math.max(...tableRows.map((row) => row.length));
    blocks.push({
      type: 'TABLE',
      text: tableRows.map((row) => row.join(' | ')).join('\n'),
      level: 0,
      metadata: {
        source: 'legacy-table',
        rows: tableRows,
        rowCount: tableRows.length,
        columnCount: columns,
      },
      isTranslatable: true,
    });
    tableRows = [];
  };

  const flushParagraph = () => {
    const text = paragraphLines.join(' ').replace(/\s+/g, ' ').trim();
    if (text) {
      blocks.push({
        type: 'PARAGRAPH',
        text,
        level: 0,
        metadata: { source: 'legacy-paragraph', mergedLines: paragraphLines.length },
        isTranslatable: true,
      });
    }
    paragraphLines = [];
  };

  const flushCode = () => {
    const lines = codeLines.map((line) => line.trim()).filter(Boolean);
    if (lines.length) {
      const plantuml = lines.some((line) => line.startsWith('@startuml') || line.startsWith('@enduml'));
      blocks.push({
        type: plantuml ? 'DIAGRAM' : 'CODE',
        text: lines.join('\n'),
        level: 0,
        metadata: {
          source: plantuml ? 'legacy-plantuml' : 'legacy-code',
          lineCount: lines.length,
          ...(plantuml ? { diagramSyntax: 'plantuml' } : {}),
        },
        isTranslatable: false,
      });
    }
    codeLines = [];
  };

  const flushAll = () => {
    flushParagraph();
    flushCode();
    flushTable();
  };

  for (const rawLine of normalizeLines(text)) {
    const cleaned = rawLine.replace(/[\t\f\v ]+/g, ' ').trim();

    if (inPlantUml) {
      if (cleaned) codeLines.push(cleaned);
      if (/^@enduml\b/i.test(cleaned)) {
        inPlantUml = false;
        flushCode();
      }
      continue;
    }

    // A tab is a visual column separator in legacy Word files: keep the run of
    // tabbed lines as a table instead of flattening it into a sentence.
    const cells = rawLine.split('\t').map((cell) => cell.replace(/[\t\f\v ]+/g, ' ').trim()).filter(Boolean);
    if (cells.length >= 2) {
      flushParagraph();
      flushCode();
      tableRows.push(cells);
      continue;
    }
    flushTable();

    if (!cleaned) {
      flushParagraph();
      flushCode();
      continue;
    }

    if (/^@startuml\b/i.test(cleaned)) {
      flushParagraph();
      flushCode();
      codeLines.push(cleaned);
      inPlantUml = true;
      continue;
    }

    const heading = legacyHeading(cleaned);
    if (heading) {
      flushParagraph();
      flushCode();
      blocks.push({
        type: heading.type,
        text: cleaned,
        level: heading.level,
        metadata: { source: 'legacy-heading', wordStyle: heading.type },
        isTranslatable: true,
      });
      continue;
    }

    if (isCodeLine(cleaned)) {
      flushParagraph();
      codeLines.push(cleaned);
      continue;
    }
    flushCode();

    // A line without terminal punctuation is a wrapped continuation of the
    // previous paragraph; a finished sentence starts a new paragraph.
    if (paragraphLines.length && SENTENCE_END.test(paragraphLines[paragraphLines.length - 1]!)) {
      flushParagraph();
    }
    paragraphLines.push(cleaned);
  }

  flushAll();
  return blocks;
}

function legacyExtraction(text: string): RawExtraction {
  return { text: toMarkdown(text), images: [], blocks: legacyTextToBlocks(text) };
}

async function extractWithWordExtractor(buffer: Buffer): Promise<string | null> {
  try {
    const extractor = new WordExtractor();
    const document = await extractor.extract(buffer);
    const parts = [
      document.getBody(),
      document.getHeaders(),
      document.getFooters(),
      document.getFootnotes(),
      document.getEndnotes(),
      document.getTextboxes(),
    ];
    return parts.map((part) => (typeof part === 'string' ? part : '')).join('\n').trim() || null;
  } catch {
    return null;
  }
}

/**
 * Last-resort extraction through overview binaries when the JS parser cannot
 * read a particular legacy Word file. The file is written to a private temp
 * directory because not every version of these tools reads stdin reliably.
 */
function extractWithBinary(command: string, args: string[], buffer: Buffer): string | null {
  let workingDirectory: string | null = null;
  try {
    workingDirectory = mkdtempSync(join(tmpdir(), 'sanadi-doc-'));
    const file = join(workingDirectory, 'source.doc');
    writeFileSync(file, buffer);
    const result = spawnSync(command, [...args, file], {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      timeout: 30_000,
      windowsHide: true,
    });
    if (result.error || result.status !== 0) return null;
    const text = (result.stdout ?? '').replace(/\u0000/g, '').trim();
    return text || null;
  } catch {
    return null;
  } finally {
    if (workingDirectory) {
      try { rmSync(workingDirectory, { recursive: true, force: true }); } catch { /* best effort */ }
    }
  }
}

/** Minimal RTF-to-text conversion for .doc files that are actually RTF. */
function rtfToText(rtf: string): string {
  return rtf
    .replace(/\\par[d]?\b/g, '\n')
    .replace(/\\tab\b/g, '\t')
    .replace(/\\'([0-9a-fA-F]{2})/g, (_match, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)))
    .replace(/\\u(-?\d+)\??/g, (_match, value: string) => {
      const code = Number.parseInt(value, 10);
      return String.fromCharCode(code < 0 ? code + 65536 : code);
    })
    .replace(/\\[a-zA-Z]+-?\d* ?/g, ' ')
    .replace(/[{}]/g, '');
}

function looksLikeText(buffer: Buffer): boolean {
  const sample = buffer.subarray(0, 4096);
  if (sample.includes(0)) return false;
  let printable = 0;
  for (const byte of sample) {
    if (byte === 9 || byte === 10 || byte === 13 || (byte >= 32 && byte !== 127)) printable += 1;
  }
  return sample.length > 0 && printable / sample.length > 0.9;
}

/**
 * Legacy binary Word (.doc) extraction. Modern Word files renamed to .doc and
 * RTF/HTML/text files mislabeled as .doc are detected from their magic bytes so
 * a poorly named upload still works instead of failing with a generic error.
 */
export async function parseLegacyDoc(buffer: Buffer): Promise<RawExtraction> {
  if (buffer.length === 0) throw new Error('The .doc file is empty');

  if (startsWith(buffer, ZIP_SIGNATURE)) {
    // A .docx renamed to .doc: reuse the structured OOXML parser.
    return parseDocx(buffer);
  }

  const head = buffer.subarray(0, 5).toString('latin1');
  if (head.startsWith('{\\rtf') || head.startsWith('{\\RTF')) {
    return legacyExtraction(rtfToText(buffer.toString('latin1')));
  }

  if (looksLikeText(buffer)) {
    const raw = buffer.toString('utf8');
    if (/^\s*(<!doctype html|<html|<body|<p\b|<div\b)/i.test(raw)) {
      const turndown = new TurndownService({ headingStyle: 'atx', bulletListMarker: '-', codeBlockStyle: 'fenced' });
      return { text: turndown.turndown(raw), images: [] };
    }
    return legacyExtraction(raw);
  }

  if (startsWith(buffer, OLE_SIGNATURE)) {
    const extracted = await extractWithWordExtractor(buffer)
      ?? extractWithBinary('antiword', ['-m', 'UTF-8.txt'], buffer)
      ?? extractWithBinary('catdoc', ['-d', 'utf-8'], buffer);
    if (extracted) return legacyExtraction(extracted);
    throw new Error('Legacy .doc file could not be parsed. Save it as .docx and upload again.');
  }

  // Unrecognized binary input: make one last attempt with the generic parser.
  const extracted = await extractWithWordExtractor(buffer)
    ?? extractWithBinary('antiword', ['-m', 'UTF-8.txt'], buffer)
    ?? extractWithBinary('catdoc', ['-d', 'utf-8'], buffer);
  if (extracted) return legacyExtraction(extracted);
  throw new Error('Unsupported .doc file. Save it as .docx and upload again.');
}
