import { afterEach, describe, expect, it } from 'vitest';
import { isScannedPageImage, shouldOcrPdf } from './pdf-pages';

const envKeys = ['OCR_ENABLED', 'SCANNED_PDF_OCR_ENABLED', 'SCANNED_PDF_MIN_TEXT_CHARS'];

afterEach(() => {
  for (const key of envKeys) delete process.env[key];
});

describe('scanned PDF detection', () => {
  it('flags PDFs with no usable text', () => {
    expect(shouldOcrPdf(' \n\t ')).toBe(true);
    expect(shouldOcrPdf('short')).toBe(true);
  });

  it('skips PDFs with enough extractable text', () => {
    expect(shouldOcrPdf('A'.repeat(200))).toBe(false);
  });

  it('respects both OCR switches', () => {
    process.env.OCR_ENABLED = 'false';
    expect(shouldOcrPdf('')).toBe(false);
    delete process.env.OCR_ENABLED;
    process.env.SCANNED_PDF_OCR_ENABLED = 'false';
    expect(shouldOcrPdf('')).toBe(false);
  });

  it('uses the configured text threshold', () => {
    process.env.SCANNED_PDF_MIN_TEXT_CHARS = '10';
    expect(shouldOcrPdf('123456789')).toBe(true);
    expect(shouldOcrPdf('1234567890')).toBe(false);
  });
});

describe('scanned page images', () => {
  it('distinguishes rendered pages from embedded images', () => {
    expect(isScannedPageImage('scanned-page-1.png')).toBe(true);
    expect(isScannedPageImage('scanned-page-12.PNG')).toBe(true);
    expect(isScannedPageImage('visual-1.png')).toBe(false);
  });
});
