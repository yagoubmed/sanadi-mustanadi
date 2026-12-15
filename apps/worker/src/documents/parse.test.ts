import { describe, expect, it } from 'vitest';
import { containsLatexCommand, markdownToBlocks, mergeShortParagraphs, stripResidualLatex, stripTexComments, texToMarkdown, detectLanguage, type ParsedBlock } from './parse';

function paragraph(text: string, metadata: Record<string, unknown> = {}): ParsedBlock {
  return { type: 'PARAGRAPH', text, level: 0, metadata, isTranslatable: true };
}

describe('markdownToBlocks', () => {
  it('preserves hierarchy and stable structural types', () => {
    const blocks = markdownToBlocks('# Chapter One\n\nIntro paragraph.\n\n## Method\n\n- first\n- second\n\n| a | b |\n|---|---|\n| 1 | 2 |');
    expect(blocks[0]?.type).toBe('CHAPTER');
    expect(blocks[1]?.type).toBe('PARAGRAPH');
    expect(blocks[2]?.type).toBe('HEADING');
    expect(blocks.some((b) => b.type === 'LIST')).toBe(true);
    expect(blocks.some((b) => b.type === 'TABLE')).toBe(true);
    expect(blocks.every((b) => b.text.length > 0)).toBe(true);
  });

  it('marks images and math as non-translatable', () => {
    const blocks = markdownToBlocks('![figure](a.png)\n\n$E = mc^2$');
    expect(blocks.find((b) => b.type === 'IMAGE')?.isTranslatable).toBe(false);
    expect(blocks.find((b) => b.type === 'MATH')?.isTranslatable).toBe(false);
  });
});

describe('mergeShortParagraphs', () => {
  it('groups consecutive tiny paragraphs into one and folds a lone short paragraph into its neighbour', () => {
    const blocks = [
      paragraph('One'),
      paragraph('Two words'),
      paragraph('A complete paragraph with enough words to stand on its own.'),
      paragraph('Tail'),
    ];
    const merged = mergeShortParagraphs(blocks);
    expect(merged).toHaveLength(1);
    expect(merged[0]?.text).toBe('One Two words A complete paragraph with enough words to stand on its own. Tail');
    expect(merged[0]?.metadata.mergedParagraphs).toBe(4);
  });

  it('merges every short paragraph in a long run instead of leaving fragments', () => {
    const merged = mergeShortParagraphs(['A', 'B', 'C', 'D', 'E'].map((text) => paragraph(text)));
    expect(merged).toHaveLength(1);
    expect(merged[0]?.text).toBe('A B C D E');
  });

  it('measures CJK characters so a full Chinese paragraph is not treated as one word', () => {
    const chinese = '这是一个完整的中文段落，包含足够多的字符，不应与相邻段落合并。';
    const english = 'This is a complete English paragraph that should stay on its own.';
    const merged = mergeShortParagraphs([paragraph(chinese), paragraph(english)]);
    expect(merged).toHaveLength(2);
    expect(merged[0]?.text).toBe(chinese);
    expect(merged[1]?.text).toBe(english);
  });

  it('keeps headings, lists, captions and text boxes as structural boundaries', () => {
    const blocks: ParsedBlock[] = [
      paragraph('Tiny intro'),
      { type: 'HEADING', text: 'A heading', level: 1, metadata: {}, isTranslatable: true },
      paragraph('Tiny body'),
      { type: 'LIST', text: '- one\n- two', level: 0, metadata: {}, isTranslatable: true },
      paragraph('Tiny caption', { caption: true }),
      paragraph('Frame line one', { source: 'docx-textbox', frameId: 'frame-1' }),
      paragraph('Frame line two', { source: 'docx-textbox', frameId: 'frame-2' }),
      paragraph('Enough words in this final paragraph to remain independent.'),
    ];
    const merged = mergeShortParagraphs(blocks);
    expect(merged.map((block) => block.type)).toEqual([
      'PARAGRAPH', 'HEADING', 'PARAGRAPH', 'LIST', 'PARAGRAPH', 'PARAGRAPH', 'PARAGRAPH', 'PARAGRAPH',
    ]);
    expect(merged[0]?.text).toBe('Tiny intro');
    expect(merged[2]?.text).toBe('Tiny body');
    expect(merged[4]?.text).toBe('Tiny caption');
    expect(merged[5]?.text).toBe('Frame line one');
    expect(merged[6]?.text).toBe('Frame line two');
    expect(merged[7]?.text).toBe('Enough words in this final paragraph to remain independent.');
  });
});

describe('texToMarkdown', () => {
  it('converts section commands into headings', () => {
    const markdown = texToMarkdown('\\documentclass{article}\n\\section{Introduction}\nText here.');
    expect(markdown).toContain('## Introduction');
  });

  it('turns figure commands into placeholder image blocks instead of raw LaTeX', () => {
    const markdown = texToMarkdown('\\includegraphics*[width=0.5\\textwidth]{figures/plot}\n\\caption{Plot title}');
    expect(markdown).toContain('![](texasset-missing:figures/plot)');
    expect(markdown).toContain('Plot title');
    expect(markdown).not.toContain('\\includegraphics');
  });

  it('links PDF figure markers as sequential image assets', () => {
    const blocks = markdownToBlocks('Intro\n\n![](pdfasset:pdf-figure-p1-0.png)\n\n![](pdfasset:pdf-page-2.png)');
    const images = blocks.filter((block) => block.type === 'IMAGE');
    expect(images).toHaveLength(2);
    expect(images[0]?.metadata.imagePath).toBe('pdf-figure-p1-0.png');
    expect(images[0]?.metadata.imageIndex).toBe(1);
    expect(images[1]?.metadata.imagePath).toBe('pdf-page-2.png');
    expect(images[1]?.metadata.imageIndex).toBe(2);
    expect(images.every((block) => block.isTranslatable === false)).toBe(true);
  });

  it('removes comments without breaking escaped percent signs', () => {
    expect(stripTexComments('100\\% done % hidden prose\n\\includegraphics{shown} % figures/secret'))
      .toBe('100\\% done \n\\includegraphics{shown} ');
  });

  it('never leaves commands in translatable prose', () => {
    const markdown = texToMarkdown([
      '\\section{Results}',
      'The \\textbf{growth} was 5\\% \\cite{smith2020} in Fig.~\\ref{fig:plot}.\\\\',
      'Next line with \\emph{nested \\textit{text}} and a \\footnote{short note}.',
    ].join('\n'));
    expect(markdown).toContain('## Results');
    expect(markdown).toContain('The growth was 5%');
    expect(markdown).toContain('[smith2020]');
    expect(markdown).toContain('[fig:plot]');
    expect(markdown).toContain('nested text');
    expect(markdown).toContain('short note');
    expect(markdown).not.toMatch(/\\[A-Za-z@]/);
  });

  it('turns math commands into readable symbols instead of backslashes', () => {
    const markdown = texToMarkdown('Energy is $E = mc^2$ while $\\alpha + \\frac{1}{2} \\leq \\beta$.');
    expect(markdown).toContain('E = mc^2');
    expect(markdown).toContain('α + (1)/(2) ≤ β');
    expect(markdown).not.toMatch(/\\[A-Za-z@]/);
  });

  it('keeps display equations as non-translatable math with commands converted', () => {
    const blocks = markdownToBlocks(texToMarkdown([
      '\\begin{equation}',
      '\\label{eq:one}',
      'E = mc^2 + \\alpha \\leq \\frac{\\beta}{2}',
      '\\end{equation}',
    ].join('\n')));
    const math = blocks.find((block) => block.type === 'MATH');
    expect(math).toBeTruthy();
    expect(math?.isTranslatable).toBe(false);
    expect(math?.text).toContain('E = mc^2 + α ≤ (β)/(2)');
    expect(math?.text).not.toMatch(/\\[A-Za-z@]/);
    expect(blocks.some((block) => block.type === 'PARAGRAPH')).toBe(false);
  });

  it('keeps verbatim code out of translation paragraphs', () => {
    const blocks = markdownToBlocks(texToMarkdown('\\begin{verbatim}\n\\foo{bar}\n\\end{verbatim}'));
    const code = blocks.find((block) => block.type === 'CODE');
    expect(code?.text).toBe('\\foo{bar}');
    expect(code?.isTranslatable).toBe(false);
    expect(blocks.some((block) => block.type === 'PARAGRAPH')).toBe(false);
  });

  it('converts item environments into list blocks', () => {
    const blocks = markdownToBlocks(texToMarkdown('\\begin{itemize}\n\\item First point\n\\item Second point\n\\end{itemize}'));
    expect(blocks.find((block) => block.type === 'LIST')?.text).toBe('First point\nSecond point');
  });

  it('cleans residual commands from translated text without swallowing literal percent signs', () => {
    expect(stripResidualLatex('نص \\textbf{مهم} بنسبة 100%')).toBe('نص مهم بنسبة 100%');
    expect(containsLatexCommand('نص \\alpha')).toBe(true);
    expect(containsLatexCommand('نص عربي عادي 100%')).toBe(false);
  });
});

describe('detectLanguage', () => {
  it('detects English and Arabic', () => {
    expect(detectLanguage('The quick brown fox jumps over the lazy dog repeatedly in the forest.')).toBe('en');
    expect(detectLanguage('هذا نص عربي طويل يستعمل لاختبار اكتشاف اللغة بشكل صحيح وموثوق جدا')).toBe('ar');
  });
});
