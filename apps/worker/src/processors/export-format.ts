export const SUPPORTED_EXPORT_FORMATS = ['pdf', 'docx', 'txt', 'md', 'tex'] as const;
export type ExportFormat = (typeof SUPPORTED_EXPORT_FORMATS)[number];

/** A publication job always produces a visitor-facing PDF snapshot. */
export interface PublicationExportTarget {
  id: string;
  isOriginal: boolean;
}

export interface ExportJobData {
  documentId: string;
  languageCode: string;
  format: ExportFormat;
  bilingual: boolean;
  publication?: PublicationExportTarget;
}

export interface TextSegment {
  type: string;
  source: string;
  translated: string | null;
  metadata?: Record<string, unknown>;
  /** Filled by the export processor for IMAGE blocks so TeX can ship the figure. */
  image?: {
    data: Buffer;
    mimeType?: string;
    widthPt?: number;
    heightPt?: number;
  };
}

export interface LatexAsset {
  name: string;
  data: Buffer;
}

/** Formats XeLaTeX can embed directly; everything else is still shipped in the bundle. */
const LATEX_EMBEDDABLE = new Set(['png', 'jpg', 'pdf']);

function latexImageExtension(image: NonNullable<TextSegment['image']>): string {
  const mime = (image.mimeType ?? '').toLowerCase();
  const data = image.data;
  const startsWith = (bytes: number[]) => bytes.every((byte, index) => data[index] === byte);
  if (mime.includes('png') || startsWith([0x89, 0x50, 0x4e, 0x47])) return 'png';
  if (mime.includes('jpeg') || mime.includes('jpg') || startsWith([0xff, 0xd8])) return 'jpg';
  if (mime.includes('pdf') || data.subarray(0, 4).toString('latin1') === '%PDF') return 'pdf';
  if (mime.includes('gif') || data.subarray(0, 3).toString('latin1') === 'GIF') return 'gif';
  if (mime.includes('bmp') || data.subarray(0, 2).toString('latin1') === 'BM') return 'bmp';
  if (mime.includes('emf')) return 'emf';
  if (mime.includes('svg')) return 'svg';
  return 'bin';
}

/**
 * Deterministic asset name for an IMAGE block. The same rule is used when the
 * LaTeX compiler stages the document images, so `\includegraphics` resolves.
 */
export function latexImageName(segment: TextSegment, index: number): string | null {
  if (segment.type !== 'IMAGE' || !segment.image) return null;
  return `image-${String(index + 1).padStart(4, '0')}.${latexImageExtension(segment.image)}`;
}

/** Every original figure, including codecs XeLaTeX cannot embed. */
export function collectLatexAssets(segments: TextSegment[]): LatexAsset[] {
  const assets: LatexAsset[] = [];
  segments.forEach((segment, index) => {
    const name = latexImageName(segment, index);
    if (name && segment.image) assets.push({ name, data: segment.image.data });
  });
  return assets;
}

function latexIncludeGraphics(segment: TextSegment, name: string): string | null {
  const extension = name.split('.').pop() ?? '';
  if (!LATEX_EMBEDDABLE.has(extension)) return null;
  const image = segment.image;
  const width = typeof image?.widthPt === 'number' && image.widthPt > 0 ? Math.min(image.widthPt, 430) : undefined;
  const height = typeof image?.heightPt === 'number' && image.heightPt > 0 ? Math.min(image.heightPt, 620) : undefined;
  const options: string[] = [];
  if (width && height) options.push(`width=${Math.round(width)}pt`, `height=${Math.round(height)}pt`, 'keepaspectratio');
  else if (width) options.push(`width=${Math.round(width)}pt`);
  else if (height) options.push(`height=${Math.round(height)}pt`);
  else options.push('width=0.8\\linewidth');
  return `\\includegraphics[${options.join(',')}]{images/${name}}`;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function rowsFromText(text: string): string[][] {
  return text.split('\n')
    .map((line) => line.split('|').map((cell) => cell.trim()))
    .filter((row) => row.some(Boolean));
}

function sourceRows(segment: TextSegment): string[][] {
  const stored = asRecord(segment.metadata).rows;
  if (Array.isArray(stored) && stored.every((row) => Array.isArray(row))) {
    return (stored as unknown[][]).map((row) => row.map((cell) => String(cell ?? '')));
  }
  return rowsFromText(segment.source);
}

/**
 * Keeps the original table shape: every source row and column is preserved, a
 * translated cell is used when it exists, and an untranslated cell falls back to
 * its source text instead of collapsing the table.
 */
export function translatedTableRows(segment: TextSegment): string[][] {
  const source = sourceRows(segment);
  const translated = rowsFromText(segment.translated ?? '');
  if (!source.length) return translated;
  if (!translated.length) return source;
  const columns = Math.max(
    ...source.map((row) => row.length),
    ...translated.map((row) => row.length),
  );
  return source.map((row, rowIndex) => {
    const translatedRow = translated[rowIndex] ?? [];
    return Array.from({ length: columns }, (_, columnIndex) => {
      const value = translatedRow[columnIndex]?.trim();
      return value ? translatedRow[columnIndex]! : (row[columnIndex] ?? '');
    });
  });
}

export function sourceTableRows(segment: TextSegment): string[][] {
  return sourceRows(segment);
}

function normalizedRows(rows: string[][]): string[][] {
  if (!rows.length) return [];
  const columns = Math.max(...rows.map((row) => row.length));
  return rows.map((row) => [...row, ...Array.from({ length: columns - row.length }, () => '')]);
}

function renderTextTable(rows: string[][], markdown: boolean): string[] {
  const normalized = normalizedRows(rows);
  if (!normalized.length) return [];
  if (!markdown) return [normalized.map((row) => row.join(' | ')).join('\n')];
  return [
    `| ${normalized[0]!.join(' | ')} |`,
    `| ${normalized[0]!.map(() => '---').join(' | ')} |`,
    ...normalized.slice(1).map((row) => `| ${row.join(' | ')} |`),
  ];
}

export function isExportFormat(value: string): value is ExportFormat {
  return (SUPPORTED_EXPORT_FORMATS as readonly string[]).includes(value);
}

export function validateExportJob(input: unknown): ExportJobData {
  if (!input || typeof input !== 'object') throw new Error('Invalid export job payload');
  const data = input as Record<string, unknown>;
  if (typeof data.documentId !== 'string' || !data.documentId.trim()) {
    throw new Error('Export job requires a documentId');
  }
  if (typeof data.languageCode !== 'string' || !/^[a-zA-Z]{2,3}(-[a-zA-Z0-9]+)*$/.test(data.languageCode)) {
    throw new Error('Export job requires a valid languageCode');
  }
  if (typeof data.format !== 'string' || !isExportFormat(data.format)) {
    throw new Error(`Unsupported export format: ${String(data.format)}`);
  }
  if (typeof data.bilingual !== 'boolean') {
    throw new Error('Export job requires an explicit bilingual flag');
  }
  let publication: PublicationExportTarget | undefined;
  if (data.publication !== undefined) {
    const target = data.publication as Record<string, unknown> | null;
    if (!target || typeof target.id !== 'string' || !target.id.trim() || typeof target.isOriginal !== 'boolean') {
      throw new Error('Publication export requires an id and an explicit isOriginal flag');
    }
    if (data.format !== 'pdf' || data.bilingual !== false) {
      throw new Error('Publications are PDF-only and cannot be bilingual');
    }
    publication = { id: target.id, isOriginal: target.isOriginal };
  }
  return {
    documentId: data.documentId,
    languageCode: data.languageCode,
    format: data.format,
    bilingual: data.bilingual,
    ...(publication ? { publication } : {}),
  };
}

export function contentTypeForFormat(format: ExportFormat): string {
  switch (format) {
    case 'pdf':
      return 'application/pdf';
    case 'docx':
      return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    case 'md':
      return 'text/markdown';
    case 'txt':
      return 'text/plain';
    case 'tex':
      return 'application/x-tex';
  }
}

export function buildTextExport(
  title: string,
  segments: TextSegment[],
  markdown: boolean,
  bilingual: boolean,
): Buffer {
  const lines: string[] = [markdown ? `# ${title}` : title, ''];
  for (const segment of segments) {
    if (!segment.translated || segment.type === 'IMAGE') continue;
    if (asRecord(segment.metadata).pageBreakBefore === true) {
      lines.push(markdown ? '---' : '\f', '');
    }
    if (segment.type === 'TABLE') {
      if (bilingual && segment.source) {
        lines.push(...renderTextTable(sourceTableRows(segment), markdown), '');
      }
      lines.push(...renderTextTable(translatedTableRows(segment), markdown), '');
      continue;
    }
    if (bilingual && segment.source) {
      lines.push(markdown ? `> ${segment.source}` : segment.source, '');
    }
    if (segment.type === 'LIST') {
      const items = segment.translated.split('\n').map((item) => item.trim()).filter(Boolean);
      lines.push(...items.map((item) => (markdown ? `- ${item}` : `• ${item}`)), '');
      continue;
    }
    const headingPrefix = markdown && ['CHAPTER', 'HEADING', 'SUBHEADING'].includes(segment.type)
      ? '#'.repeat(segment.type === 'CHAPTER' ? 1 : segment.type === 'HEADING' ? 2 : 3) + ' '
      : '';
    const framePrefix = markdown && asRecord(segment.metadata).source === 'docx-textbox' ? '> ' : '';
    lines.push(framePrefix + headingPrefix + segment.translated, '');
  }
  return Buffer.from(lines.join('\n'), 'utf8');
}

type LatexLanguage = 'arabic' | 'english' | 'french';

const LATEX_ESCAPES: Record<string, string> = {
  '\\': '\\textbackslash{}',
  '{': '\\{',
  '}': '\\}',
  '#': '\\#',
  '$': '\\$',
  '%': '\\%',
  '&': '\\&',
  '_': '\\_',
  '^': '\\textasciicircum{}',
  '~': '\\textasciitilde{}',
  // Braces stop `[...]` from being parsed as the optional spacing argument of `\\`.
  '[': '{[}',
  ']': '{]}',
};

export function escapeLatex(value: string): string {
  return value
    .replace(/\r\n?/g, '\n')
    .replace(/[\\{}#$%&_^~[\]]/g, (character) => LATEX_ESCAPES[character] ?? character)
    .replace(/\n/g, '\\\\\n');
}

function latexLanguage(languageCode: string): LatexLanguage {
  const base = languageCode.toLowerCase().split('-')[0];
  if (base === 'ar') return 'arabic';
  if (base === 'fr') return 'french';
  return 'english';
}

function latexText(value: string, documentLanguage: LatexLanguage): string {
  const escaped = escapeLatex(value);
  if (!escaped) return '';
  const hasArabic = /[\u0600-\u06FF]/.test(value);
  if (hasArabic && documentLanguage !== 'arabic') return `\\textarabic{${escaped}}`;
  if (!hasArabic && documentLanguage === 'arabic') return `\\textenglish{${escaped}}`;
  return escaped;
}

function latexHeading(type: string): 'section' | 'subsection' | 'subsubsection' | null {
  if (type === 'CHAPTER' || type === 'HEADING') return 'section';
  if (type === 'SUBHEADING') return 'subsection';
  return null;
}

function latexTable(rows: string[][], documentLanguage: LatexLanguage): string[] {
  const normalized = normalizedRows(rows);
  if (!normalized.length) return [];
  const columnSpec = `|${'l|'.repeat(normalized[0]!.length)}`;
  const lines = [`\\begin{tabular}{${columnSpec}}`, '\\hline'];
  for (const row of normalized) {
    lines.push(`${row.map((cell) => latexText(cell, documentLanguage)).join(' & ')} \\\\ \\hline`);
  }
  lines.push('\\end{tabular}', '');
  return lines;
}

export function buildLatexExport(
  title: string,
  languageCode: string,
  segments: TextSegment[],
  bilingual: boolean,
): Buffer {
  const documentLanguage = latexLanguage(languageCode);
  const otherLanguages = (['english', 'french', 'arabic'] as LatexLanguage[])
    .filter((language) => language !== documentLanguage)
    .join(',');
  const lines: string[] = [
    '% Generated by SANADI Mustanadi. Compile with XeLaTeX.',
    '% Arabic uses Noto Naskh Arabic when installed; adjust \\newfontfamily\\arabicfont if needed.',
    '\\documentclass[11pt,a4paper]{article}',
    '\\usepackage{fontspec}',
    '\\usepackage{polyglossia}',
    '\\usepackage{graphicx}',
    '\\graphicspath{{images/}}',
    `\\setmainlanguage{${documentLanguage}}`,
    `\\setotherlanguages{${otherLanguages}}`,
    '\\defaultfontfeatures{Scale=MatchLowercase, Ligatures=TeX}',
    '\\setmainfont{Latin Modern Roman}',
    '\\newfontfamily\\englishfont{Latin Modern Roman}',
    '\\newfontfamily\\frenchfont{Latin Modern Roman}',
    '\\IfFontExistsTF{Noto Naskh Arabic}{',
    '  \\newfontfamily\\arabicfont[Script=Arabic]{Noto Naskh Arabic}',
    '}{',
    '  \\IfFontExistsTF{Amiri}{',
    '    \\newfontfamily\\arabicfont[Script=Arabic]{Amiri}',
    '  }{',
    '    \\newfontfamily\\arabicfont[Script=Arabic]{DejaVu Sans}',
    '  }',
    '}',
    '\\usepackage{parskip}',
    '\\newcommand{\\sanadisource}[1]{\\begin{quote}\\small #1\\end{quote}}',
    `\\title{${latexText(title, documentLanguage)}}`,
    '\\author{SANADI Mustanadi}',
    '\\date{}',
    '\\begin{document}',
    `\\selectlanguage{${documentLanguage}}`,
    '\\maketitle',
    '',
  ];
  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index]!;
    if (segment.type === 'IMAGE') {
      const name = latexImageName(segment, index);
      if (!name) continue;
      if (asRecord(segment.metadata).pageBreakBefore === true) lines.push('\\newpage', '');
      const graphic = latexIncludeGraphics(segment, name);
      if (graphic) {
        lines.push('\\begin{center}', graphic, '\\end{center}', '');
      } else {
        lines.push(`% Figure images/${name} is included in the archive but XeLaTeX cannot embed this codec.`, '');
      }
      continue;
    }
    if (!segment.translated) continue;
    if (asRecord(segment.metadata).pageBreakBefore === true) lines.push('\\newpage', '');
    const framed = asRecord(segment.metadata).source === 'docx-textbox';
    if (segment.type === 'TABLE') {
      if (bilingual && segment.source) {
        lines.push('\\begin{sanadisource}', ...latexTable(sourceTableRows(segment), documentLanguage).slice(0, -1), '\\end{sanadisource}', '');
      }
      lines.push(...latexTable(translatedTableRows(segment), documentLanguage));
      continue;
    }
    const translated = latexText(segment.translated, documentLanguage);
    if (!translated) continue;
    if (framed) lines.push('\\begin{quote}');
    const heading = latexHeading(segment.type);
    if (heading) {
      lines.push(`\\${heading}*{${translated}}`, '');
    } else {
      lines.push(translated, '');
    }
    if (bilingual && segment.source) {
      const source = latexText(segment.source, documentLanguage);
      if (source) lines.push('\\begin{sanadisource}', source, '\\end{sanadisource}', '');
    }
    if (framed) lines.push('\\end{quote}', '');
  }
  lines.push('\\end{document}', '');
  return Buffer.from(lines.join('\n'), 'utf8');
}
