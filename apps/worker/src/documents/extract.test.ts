import AdmZip from 'adm-zip';
import { Document as DocxDocument, Packer, Paragraph } from 'docx';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { extractRawText } from './parse';

function buildPdf(text: string): Buffer {
  const content = `BT /F1 12 Tf 72 720 Td (${text}) Tj ET`;
  const objects = [
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >> endobj',
    '4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj',
    `5 0 obj << /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream endobj`,
  ];
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  for (const object of objects) {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${object}\n`;
  }
  const xrefOffset = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, 'ascii');
}

describe('extractRawText formats', () => {
  it('reads plain text, markdown and HTML as UTF-8', async () => {
    await expect(extractRawText(Buffer.from('مرحبا بالعالم'), '.txt')).resolves.toMatchObject({ text: 'مرحبا بالعالم' });
    await expect(extractRawText(Buffer.from('# Title\n\nBody'), '.md')).resolves.toMatchObject({ text: '# Title\n\nBody' });
    await expect(extractRawText(Buffer.from('<h1>Title</h1>'), '.html')).resolves.toMatchObject({ text: '<h1>Title</h1>' });
  });

  it('extracts DOCX paragraphs into markdown', async () => {
    const doc = new DocxDocument({ sections: [{ children: [new Paragraph('DOCX extraction test')] }] });
    const buffer = await Packer.toBuffer(doc);
    const result = await extractRawText(buffer, '.docx');
    expect(result.text).toContain('DOCX extraction test');
  });

  it('extracts text from a legacy binary Word .doc file', async () => {
    const buffer = readFileSync(fileURLToPath(new URL('./fixtures/legacy-word-sample.doc', import.meta.url)));
    const result = await extractRawText(buffer, '.doc');
    expect(result.text).toContain('This is a test for parsing the Word file in node.');
  }, 20_000);

  it('sniffs a DOCX renamed to .doc and reuses the structured parser', async () => {
    const doc = new DocxDocument({ sections: [{ children: [new Paragraph('Renamed DOCX content')] }] });
    const buffer = await Packer.toBuffer(doc);
    const result = await extractRawText(buffer, '.doc');
    expect(result.text).toContain('Renamed DOCX content');
  });

  it('reads RTF and plain text mislabeled as .doc', async () => {
    const rtf = Buffer.from('{\\rtf1\\ansi Hello from RTF\\par Second line}', 'latin1');
    const rtfResult = await extractRawText(rtf, '.doc');
    expect(rtfResult.text).toContain('Hello from RTF');
    expect(rtfResult.text).toContain('Second line');

    const textResult = await extractRawText(Buffer.from('Plain doc text'), '.doc');
    expect(textResult.text).toBe('Plain doc text');
  });

  it('extracts text from PDF buffers instead of reading files from disk', async () => {
    const buffer = buildPdf('PDF extraction test');
    const result = await extractRawText(buffer, '.pdf');
    expect(result.text).toContain('PDF extraction test');
  }, 20_000);

  it('extracts only textual entries from ZIP archives without LaTeX sources', async () => {
    const zip = new AdmZip();
    zip.addFile('notes.md', Buffer.from('# Notes'));
    zip.addFile('ignored.png', Buffer.from('binary'));
    const result = await extractRawText(zip.toBuffer(), '.zip');
    expect(result.text).toContain('# Notes');
    expect(result.text).not.toContain('ignored.png');
  });

  it('extracts a LaTeX project root, included sections and figures from a ZIP', async () => {
    const plot = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
    const photo = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 4, 5, 6]);
    const main = [
      '\\documentclass{article}',
      '\\usepackage{graphicx}',
      '\\graphicspath{{images/}}',
      '\\begin{document}',
      '\\input{sections/intro}',
      '\\begin{figure}',
      '\\includegraphics[width=0.5\\textwidth]{images/photo}',
      '\\caption{Main figure}',
      '\\end{figure}',
      '% \\includegraphics{images/hidden}',
      '\\end{document}',
    ].join('\n');
    const intro = '\\section{Introduction}\nSee \\includegraphics{plot}.';

    const zip = new AdmZip();
    zip.addFile('paper/main.tex', Buffer.from(main));
    zip.addFile('paper/sections/intro.tex', Buffer.from(intro));
    zip.addFile('paper/images/plot.png', plot);
    zip.addFile('paper/images/photo.jpg', photo);
    zip.addFile('paper/notes.md', Buffer.from('# Should not be merged into the project'));
    const result = await extractRawText(zip.toBuffer(), '.zip');

    expect(result.text).toContain('## Introduction');
    expect(result.text).toContain('![](texasset:plot.png)');
    expect(result.text).toContain('![](texasset:photo.jpg)');
    expect(result.text).toContain('Main figure');
    expect(result.text).not.toContain('hidden');
    expect(result.text).not.toContain('Should not be merged');
    expect(result.images.map((image) => image.name)).toEqual(['plot.png', 'photo.jpg']);
    expect(result.images[0]?.data.equals(plot)).toBe(true);
    expect(result.images[1]?.data.equals(photo)).toBe(true);
  });
});
