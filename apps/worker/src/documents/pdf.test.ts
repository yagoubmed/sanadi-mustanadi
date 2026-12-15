import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import PDFDocument from 'pdfkit';
import { afterEach, describe, expect, it } from 'vitest';
import { extractPdf } from './pdf';

/** The extraction relies on poppler-utils, which the worker image ships. */
const hasPoppler = ['pdfimages', 'pdftoppm', 'pdftocairo']
  .every((command) => spawnSync(command, ['-v'], { stdio: 'ignore' }).status === 0);
const suite = hasPoppler ? describe : describe.skip;

function renderPdf(build: (doc: PDFKit.PDFDocument) => void): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 50 });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    build(doc);
    doc.end();
  });
}

suite('PDF visual extraction', () => {
  afterEach(() => {
    delete process.env.PDF_MIN_IMAGE_AREA;
    delete process.env.PDF_MIN_IMAGE_DIMENSION;
    delete process.env.PDF_VECTOR_PAGE_MIN_PATHS;
  });

  it('keeps an embedded raster figure as a linked image in page order', async () => {
    process.env.PDF_MIN_IMAGE_AREA = '1';
    process.env.PDF_MIN_IMAGE_DIMENSION = '1';
    const image = fs.readFileSync(path.resolve(process.cwd(), 'node_modules/mammoth/test/test-data/tiny-picture.png'));
    const pdf = await renderPdf((doc) => {
      doc.fontSize(12).text('Text before the embedded figure in the report. '.repeat(6));
      doc.image(image, { fit: [80, 80] });
      doc.text('Text after the embedded figure in the report. '.repeat(6));
    });

    const result = await extractPdf(pdf);
    const marker = /!\[\]\(pdfasset:(pdf-figure-[^)]+)\)/.exec(result.text);
    expect(marker).toBeTruthy();
    expect(result.images).toHaveLength(1);
    expect(result.images[0]?.name).toBe(marker?.[1]);
    expect(result.images[0]?.data.subarray(1, 4).toString('ascii')).toBe('PNG');
  }, 30_000);

  it('renders a vector-only page so charts and diagrams are never dropped', async () => {
    process.env.PDF_VECTOR_PAGE_MIN_PATHS = '5';
    const pdf = await renderPdf((doc) => {
      doc.fontSize(12).text('A report with a vector chart that has no raster image. '.repeat(6));
      for (let index = 0; index < 12; index += 1) {
        doc.rect(60 + index * 10, 300 + index * 8, 60, 20).stroke();
        doc.moveTo(60, 300 + index * 10).lineTo(400, 300 + index * 10).stroke();
      }
    });

    const result = await extractPdf(pdf);
    expect(result.images.length).toBeGreaterThanOrEqual(1);
    expect(result.images[0]?.name).toMatch(/^pdf-page-\d+\.png$/);
    expect(result.images[0]?.data.subarray(1, 4).toString('ascii')).toBe('PNG');
    expect(result.text).toContain('vector chart');
    expect(result.text).toContain(`pdfasset:${result.images[0]?.name}`);
  }, 45_000);

  it('keeps multiple figures on their own pages', async () => {
    process.env.PDF_MIN_IMAGE_AREA = '1';
    process.env.PDF_MIN_IMAGE_DIMENSION = '1';
    const image = fs.readFileSync(path.resolve(process.cwd(), 'node_modules/mammoth/test/test-data/tiny-picture.png'));
    const pdf = await renderPdf((doc) => {
      doc.fontSize(12).text('First page prose before its figure. '.repeat(6));
      doc.image(image, { fit: [80, 80] });
      doc.addPage();
      doc.fontSize(12).text('Second page prose before its figure. '.repeat(6));
      doc.image(image, { fit: [80, 80] });
    });

    const result = await extractPdf(pdf);
    expect(result.images).toHaveLength(2);
    expect(result.text).toContain('pdfasset:pdf-figure-p1-');
    expect(result.text).toContain('pdfasset:pdf-figure-p2-');
    expect(result.text.indexOf('First page prose')).toBeLessThan(result.text.indexOf('pdfasset:pdf-figure-p1-'));
    expect(result.text.indexOf('Second page prose')).toBeLessThan(result.text.indexOf('pdfasset:pdf-figure-p2-'));
  }, 30_000);

  it('keeps a chart on a trailing page that has no text', async () => {
    process.env.PDF_VECTOR_PAGE_MIN_PATHS = '5';
    const pdf = await renderPdf((doc) => {
      doc.fontSize(12).text('The report body ends on this first page. '.repeat(6));
      doc.addPage();
      for (let index = 0; index < 12; index += 1) {
        doc.rect(60 + index * 10, 300 + index * 8, 60, 20).fillAndStroke('#4472c4', '#000000');
      }
    });

    const result = await extractPdf(pdf);
    expect(result.images).toHaveLength(1);
    expect(result.images[0]?.name).toBe('pdf-page-2.png');
    expect(result.text).toContain('pdfasset:pdf-page-2.png');
  }, 45_000);
});
