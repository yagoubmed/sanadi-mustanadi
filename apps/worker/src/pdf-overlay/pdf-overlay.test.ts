import { describe, expect, it } from 'vitest';
import { alignTranslations, parseBboxLayout } from './pdf-overlay';

const SAMPLE = `<?xml version="1.0"?>
<doc>
  <page width="566.929000" height="680.315000">
    <flow>
      <block>
        <line xMin="52.02" yMin="49.20" xMax="159.43" yMax="61.02">
          <word xMin="52.02" yMin="49.20" xMax="75.52" yMax="61.02">CHEZ</word>
          <word xMin="77.99" yMin="49.20" xMax="88.99" yMax="61.02">LE</word>
          <word xMin="91.47" yMin="49.20" xMax="118.47" yMax="61.02">MÊME</word>
          <word xMin="120.94" yMin="49.20" xMax="159.43" yMax="61.02">ÉDITEUR</word>
        </line>
      </block>
    </flow>
  </page>
  <page width="595.000000" height="842.000000">
    <flow>
      <block>
        <line xMin="40.00" yMin="70.00" xMax="200.00" yMax="82.00">
          <word xMin="40.00" yMin="70.00" xMax="80.00" yMax="82.00">Modélisation</word>
          <word xMin="82.00" yMin="70.00" xMax="120.00" yMax="82.00">objet</word>
        </line>
      </block>
    </flow>
  </page>
</doc>`;

describe('parseBboxLayout', () => {
  it('keeps page geometry and positioned lines from poppler output', () => {
    const layout = parseBboxLayout(SAMPLE);
    expect(layout.pages).toEqual([
      { number: 1, width: 566.929, height: 680.315 },
      { number: 2, width: 595, height: 842 },
    ]);
    expect(layout.lines).toHaveLength(2);
    expect(layout.lines[0]?.text).toBe('CHEZ LE MÊME ÉDITEUR');
    expect(layout.lines[0]?.page).toBe(1);
    expect(layout.lines[1]?.xMin).toBe(40);
  });
});

describe('alignTranslations', () => {
  it('places approved translations on their original source lines', () => {
    const layout = parseBboxLayout(SAMPLE);
    const placements = alignTranslations([
      { type: 'IMAGE', source: '![](pdfasset:cover.jpg)', translated: null, translatable: false },
      { type: 'HEADING', source: 'CHEZ LE MÊME ÉDITEUR', translated: 'لدى نفس الناشر', translatable: true },
      { type: 'PARAGRAPH', source: 'Modélisation objet', translated: 'نمذجة الكائنات', translatable: true },
    ], layout.lines);

    expect(placements.map((placement) => placement.line)).toEqual([0, 1]);
    expect(placements[0]?.text).toBe('لدى نفس الناشر');
    expect(placements[1]?.text).toBe('نمذجة الكائنات');
  });

  it('ignores images and unapproved blocks', () => {
    const layout = parseBboxLayout(SAMPLE);
    expect(alignTranslations([
      { type: 'IMAGE', source: 'image', translated: 'صورة', translatable: false },
      { type: 'PARAGRAPH', source: 'CHEZ LE MÊME ÉDITEUR', translated: null, translatable: true },
    ], layout.lines)).toEqual([]);
  });

  it('aligns a long merged paragraph across many source lines', () => {
    const line = (y: number, text: string) =>
      `<line xMin="40.00" yMin="${y}" xMax="500.00" yMax="${y + 12}"><word>${text}</word></line>`;
    const words = Array.from({ length: 40 }, (_i, index) => `mot${index}`);
    const xml = `<doc><page width="595" height="842"><flow><block>${words
      .map((word, index) => line(40 + index * 14, word))
      .join('')}</block></flow></page></doc>`;
    const layout = parseBboxLayout(xml);
    const placements = alignTranslations([{
      type: 'PARAGRAPH',
      source: words.join(' '),
      translated: 'ترجمة طويلة تغطي كل الأسطر الأصلية',
      translatable: true,
    }], layout.lines);

    expect(placements).toHaveLength(40);
    expect(placements[0]?.line).toBe(0);
    expect(placements[39]?.line).toBe(39);
    // All original lines are covered (masked); extra lines carry empty text.
    expect(placements.filter((p) => p.text).map((p) => p.text).join(' ')).toBe('ترجمة طويلة تغطي كل الأسطر الأصلية');
  });
});
