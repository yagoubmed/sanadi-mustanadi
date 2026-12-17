import { describe, expect, it } from 'vitest';
import { buildPdfHtml, type PdfSegment } from './template';

const image: PdfSegment = {
  type: 'IMAGE',
  source: '',
  translated: null,
  translatable: false,
  metadata: { visualElementId: 'visual-1', pageBreakBefore: true },
  image: {
    dataUri: 'data:image/png;base64,AAAA',
    fileName: 'image1.png',
    width: 400,
  },
};

describe('PDF html template', () => {
  it('renders inline figures at their source position', () => {
    const segments: PdfSegment[] = [
      { type: 'PARAGRAPH', source: 'before', translated: 'before', translatable: true, metadata: {} },
      image,
      { type: 'PARAGRAPH', source: 'after', translated: 'after', translatable: true, metadata: {} },
    ];
    const html = buildPdfHtml({ title: '', languageCode: 'fr', segments, bilingual: false });
    expect(html).toContain('<img class="img" width="400" src="data:image/png;base64,AAAA"');
    expect(html).toContain('<div class="figcap">image1.png</div>');
    expect(html).toContain('page-break-before:always');
    expect(html.indexOf('before')).toBeLessThan(html.indexOf('<img'));
    expect(html.indexOf('<img')).toBeLessThan(html.indexOf('after'));
  });

  it('keeps RTL direction for Arabic editions', () => {
    const html = buildPdfHtml({ title: '', languageCode: 'ar', segments: [image], bilingual: false });
    expect(html).toContain('<html lang="ar" dir="rtl">');
    expect(html).toContain('<img class="img"');
  });
});
