import { describe, expect, it } from 'vitest';
import { legacyTextToBlocks } from './legacy-doc';

describe('legacy .doc structure reconstruction', () => {
  it('keeps finished sentences as separate paragraphs', () => {
    const blocks = legacyTextToBlocks('First paragraph line.\nSecond paragraph line.');
    expect(blocks).toHaveLength(2);
    expect(blocks.map((block) => block.type)).toEqual(['PARAGRAPH', 'PARAGRAPH']);
    expect(blocks.map((block) => block.text)).toEqual(['First paragraph line.', 'Second paragraph line.']);
    expect(blocks.every((block) => block.metadata.source === 'legacy-paragraph')).toBe(true);
  });

  it('joins wrapped lines that have no sentence ending', () => {
    const blocks = legacyTextToBlocks('This sentence was wrapped\nover two visual lines.\nNext paragraph.');
    expect(blocks.map((block) => block.text)).toEqual([
      'This sentence was wrapped over two visual lines.',
      'Next paragraph.',
    ]);
  });

  it('recognises exam headings and the document title', () => {
    const blocks = legacyTextToBlocks([
      'الامتحان التعويضي لهندسة البرمجيات',
      'التمرين الأول: عرف باختصار الآتي:',
      'هذه فقرة عادية تشرح المطلوب في التمرين.',
    ].join('\n'));

    expect(blocks.map((block) => block.type)).toEqual(['DOCUMENT_TITLE', 'HEADING', 'PARAGRAPH']);
    expect(blocks[0]?.level).toBe(1);
    expect(blocks[1]?.level).toBe(2);
  });

  it('does not turn long colon-ending sentences into headings', () => {
    const blocks = legacyTextToBlocks('نريد تصميم البرنامج المعطى للحزب حيث عمله يكون كالآتي :');
    expect(blocks).toHaveLength(1);
    expect(blocks[0]?.type).toBe('PARAGRAPH');
  });

  it('keeps tab-separated layout lines as a table', () => {
    const blocks = legacyTextToBlocks([
      'ثالثة اعلام آلي\tجامعة الوادي',
      'ساعة ونصف\tكلية العلوم الدقيقة',
      'فقرة عادية بعد الجدول.',
    ].join('\n'));

    const table = blocks.find((block) => block.type === 'TABLE');
    expect(table?.metadata).toMatchObject({
      source: 'legacy-table',
      rowCount: 2,
      columnCount: 2,
      rows: [
        ['ثالثة اعلام آلي', 'جامعة الوادي'],
        ['ساعة ونصف', 'كلية العلوم الدقيقة'],
      ],
    });
    expect(blocks[blocks.length - 1]?.text).toBe('فقرة عادية بعد الجدول.');
  });

  it('collapses PlantUML and code runs into one non-translatable block', () => {
    const blocks = legacyTextToBlocks([
      '@startuml',
      'class User {',
      '-id : int',
      '+login()',
      '}',
      '@enduml',
      'public class Participation {',
      'private static Participation instance;',
      '}',
      'نص عادي بعد الكود.',
    ].join('\n'));

    const code = blocks.filter((block) => block.type === 'CODE' || block.type === 'DIAGRAM');
    expect(code).toHaveLength(2);
    expect(code[0]?.type).toBe('DIAGRAM');
    expect(code[0]?.text.split('\n')).toHaveLength(6);
    expect(code[0]?.isTranslatable).toBe(false);
    expect(code[1]?.type).toBe('CODE');
    expect(code[1]?.text.split('\n')).toHaveLength(3);
    expect(code[1]?.isTranslatable).toBe(false);
    expect(blocks[blocks.length - 1]?.text).toBe('نص عادي بعد الكود.');
  });

  it('ignores blank lines without losing paragraph order', () => {
    const blocks = legacyTextToBlocks('\n\nA.\n\nB.\n\n');
    expect(blocks.map((block) => block.text)).toEqual(['A.', 'B.']);
  });
});
