import { describe, expect, it } from 'vitest';
import {
  buildLatexExport,
  buildTextExport,
  collectLatexAssets,
  contentTypeForFormat,
  escapeLatex,
  latexImageName,
  SUPPORTED_EXPORT_FORMATS,
  validateExportJob,
  type TextSegment,
} from './export-format';

const validJob = {
  documentId: 'doc1',
  languageCode: 'ar',
  format: 'pdf' as const,
  bilingual: false,
};

const segments: TextSegment[] = [
  { type: 'CHAPTER', source: 'Chapter One', translated: 'الفصل الأول' },
  { type: 'PARAGRAPH', source: 'Hello world', translated: 'مرحبا بالعالم' },
  { type: 'PARAGRAPH', source: 'Untranslated', translated: null },
];

describe('export job validation', () => {
  it('accepts every supported format', () => {
    for (const format of SUPPORTED_EXPORT_FORMATS) {
      expect(validateExportJob({ ...validJob, format })).toMatchObject({ format });
    }
  });

  it('rejects unsupported formats', () => {
    expect(() => validateExportJob({ ...validJob, format: 'exe' })).toThrow('Unsupported export format: exe');
  });

  it('rejects missing document and malformed language codes', () => {
    expect(() => validateExportJob({ ...validJob, documentId: '  ' })).toThrow('requires a documentId');
    expect(() => validateExportJob({ ...validJob, languageCode: 'x' })).toThrow('valid languageCode');
  });

  it('requires an explicit bilingual flag', () => {
    expect(() => validateExportJob({ ...validJob, bilingual: undefined })).toThrow('explicit bilingual flag');
  });

  it('maps formats to exact content types', () => {
    expect(contentTypeForFormat('pdf')).toBe('application/pdf');
    expect(contentTypeForFormat('docx')).toContain('wordprocessingml.document');
    expect(contentTypeForFormat('md')).toBe('text/markdown');
    expect(contentTypeForFormat('txt')).toBe('text/plain');
    expect(contentTypeForFormat('tex')).toBe('application/x-tex');
  });
});

describe('text export rendering', () => {
  it('skips untranslated segments', () => {
    const text = buildTextExport('Title', segments, false, false).toString('utf8');
    expect(text).toContain('الفصل الأول');
    expect(text).not.toContain('Untranslated');
  });

  it('adds source text for bilingual output', () => {
    const text = buildTextExport('Title', segments, false, true).toString('utf8');
    expect(text).toContain('Chapter One\n\nالفصل الأول');
  });

  it('adds markdown heading prefixes only to headings', () => {
    const text = buildTextExport('Title', segments, true, false).toString('utf8');
    expect(text).toContain('# Title');
    expect(text).toContain('# الفصل الأول');
    expect(text).toContain('مرحبا بالعالم');
    expect(text).not.toContain('# مرحبا بالعالم');
  });

  it('never prints translator credit lines', () => {
    const text = buildTextExport('Title', [
      {
        type: 'PARAGRAPH',
        source: 'Hello world',
        translated: 'مرحبا بالعالم',
        credit: 'Translated by: Sanadi Translator · gemini/gemini-3.1-flash-lite',
      } as TextSegment,
    ], false, false).toString('utf8');
    expect(text).toContain('مرحبا بالعالم');
    expect(text).not.toContain('Translated by');
    expect(text).not.toContain('Sanadi Translator');
  });

  it('keeps tables as tables and skips image placeholders', () => {
    const text = buildTextExport('Title', [
      {
        type: 'TABLE',
        source: 'A | B\nC | D',
        translated: 'أ | ب\nج | د',
        metadata: { source: 'docx-table', rows: [['A', 'B'], ['C', 'D']] },
      },
      { type: 'IMAGE', source: '[image:image1.png]', translated: null, metadata: { source: 'docx-image' } },
      { type: 'PARAGRAPH', source: 'Frame text', translated: 'نص الإطار', metadata: { source: 'docx-textbox' } },
    ], true, false).toString('utf8');
    expect(text).toContain('| أ | ب |');
    expect(text).toContain('| --- | --- |');
    expect(text).toContain('> نص الإطار');
    expect(text).not.toContain('image1.png');
  });

  it('preserves the original table shape when a translation omits a cell', () => {
    const text = buildTextExport('Title', [
      {
        type: 'TABLE',
        source: 'A | B\nC | D',
        translated: 'أ | ب\nج',
        metadata: { source: 'docx-table', rows: [['A', 'B'], ['C', 'D']] },
      },
    ], true, false).toString('utf8');
    expect(text).toContain('| أ | ب |');
    expect(text).toContain('| ج | D |');
  });

  it('renders list items as bullets', () => {
    const text = buildTextExport('Title', [
      { type: 'LIST', source: 'One\nTwo', translated: 'واحد\nاثنان', metadata: { source: 'docx-list' } },
    ], true, false).toString('utf8');
    expect(text).toContain('- واحد');
    expect(text).toContain('- اثنان');
  });

  it('emits a page separator where the source had a page break', () => {
    const text = buildTextExport('Title', [
      { type: 'PARAGRAPH', source: 'Page one', translated: 'Page one', metadata: { pageBreakBefore: true } },
    ], false, false).toString('utf8');
    expect(text).toContain('\f');
  });
});

describe('latex escaping', () => {
  it('escapes reserved characters and preserves newlines as LaTeX line breaks', () => {
    expect(escapeLatex('Cost: $5 & 100% #1_a^b~{c}\\d\nnext'))
      .toBe('Cost: \\$5 \\& 100\\% \\#1\\_a\\textasciicircum{}b\\textasciitilde{}\\{c\\}\\textbackslash{}d\\\\\nnext');
  });
});

describe('latex export rendering', () => {
  it('produces a XeLaTeX source document with headings and Arabic support', () => {
    const source = buildLatexExport('ترجمة 100%', 'ar', segments, false).toString('utf8');
    expect(source).toContain('\\documentclass[11pt,a4paper]{article}');
    expect(source).toContain('\\usepackage{polyglossia}');
    expect(source).toContain('\\setmainlanguage{arabic}');
    expect(source).toContain('\\selectlanguage{arabic}');
    expect(source).toContain('\\title{ترجمة 100\\%}');
    expect(source).toContain('\\section*{الفصل الأول}');
    expect(source).toContain('مرحبا بالعالم');
    expect(source).not.toContain('Untranslated');
    expect(source.trimEnd().endsWith('\\end{document}')).toBe(true);
  });

  it('adds source text in a bilingual quote and wraps foreign scripts', () => {
    const source = buildLatexExport('Title', 'ar', segments, true).toString('utf8');
    expect(source).toContain('\\begin{sanadisource}');
    expect(source).toContain('\\textenglish{Chapter One}');
    expect(source).toContain('\\textenglish{Hello world}');
    expect(source).toContain('\\end{sanadisource}');
  });

  it('never includes translator names in the LaTeX source', () => {
    const source = buildLatexExport('Title', 'ar', [
      {
        type: 'PARAGRAPH',
        source: 'Hello world',
        translated: 'مرحبا بالعالم',
        credit: 'ترجمة: مترجم سندي',
      } as TextSegment,
    ], false).toString('utf8');
    expect(source).toContain('مرحبا بالعالم');
    expect(source).not.toContain('مترجم سندي');
    expect(source).not.toContain('ترجمة:');
  });

  it('renders translated tables with tabular instead of plain text', () => {
    const source = buildLatexExport('Title', 'ar', [
      {
        type: 'TABLE',
        source: 'A | B\nC | D',
        translated: 'أ | ب\nج | د',
        metadata: { source: 'docx-table', rows: [['A', 'B'], ['C', 'D']] },
      },
    ], false).toString('utf8');
    expect(source).toContain('\\begin{tabular}{|l|l|}');
    expect(source).toContain('أ & ب');
    expect(source).toContain('ج & د');
    expect(source).toContain('\\end{tabular}');
  });
});

describe('latex figures', () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
  const withImage: TextSegment[] = [
    { type: 'PARAGRAPH', source: 'Before', translated: 'قبل' },
    {
      type: 'IMAGE',
      source: '',
      translated: null,
      metadata: { mimeType: 'image/png' },
      image: { data: png, mimeType: 'image/png', widthPt: 240, heightPt: 180 },
    },
    { type: 'PARAGRAPH', source: 'After', translated: 'بعد' },
  ];

  it('embeds figures at their original position and ships the asset', () => {
    const source = buildLatexExport('Title', 'ar', withImage, false).toString('utf8');
    expect(source).toContain('\\usepackage{graphicx}');
    expect(source).toContain('\\graphicspath{{images/}}');
    expect(source).toContain('\\includegraphics[width=240pt,height=180pt,keepaspectratio]{images/image-0002.png}');
    expect(source.indexOf('image-0002.png')).toBeGreaterThan(source.indexOf('قبل'));
    expect(source.indexOf('image-0002.png')).toBeLessThan(source.indexOf('بعد'));

    const assets = collectLatexAssets(withImage);
    expect(assets).toHaveLength(1);
    expect(assets[0]).toEqual({ name: 'image-0002.png', data: png });
    expect(latexImageName(withImage[1]!, 1)).toBe('image-0002.png');
  });

  it('ships codecs XeLaTeX cannot embed but only comments them in the source', () => {
    const emf = Buffer.from([0x01, 0x00, 0x00, 0x00]);
    const segments: TextSegment[] = [{
      type: 'IMAGE',
      source: '',
      translated: null,
      metadata: { mimeType: 'image/x-emf' },
      image: { data: emf, mimeType: 'image/x-emf' },
    }];
    const source = buildLatexExport('Title', 'en', segments, false).toString('utf8');
    expect(source).not.toContain('\\includegraphics');
    expect(source).toContain('images/image-0001.emf');
    expect(source).toContain('cannot embed this codec');
    expect(collectLatexAssets(segments)).toEqual([{ name: 'image-0001.emf', data: emf }]);
  });
});
