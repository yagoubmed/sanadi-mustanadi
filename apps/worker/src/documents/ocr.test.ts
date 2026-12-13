import { describe, expect, it } from 'vitest';
import {
  buildLayout, buildVisualAnalysis, classifyVisual, findTessdataPath, imageMimeType,
  isRasterImage, OcrRegion, OcrResult, OcrWord, recognizeImage,
} from './ocr';

const PNG_1PX = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8AAAwAB/AF+gX9kAAAAAElFTkSuQmCC',
  'base64',
);

function region(text: string, x0: number, y0: number, isLtr = true): OcrRegion {
  return { text, confidence: 90, bbox: { x0, y0, x1: x0 + 40, y1: y0 + 12 }, isLtr };
}

function word(text: string, x0: number, y0: number, width = 12): OcrWord {
  return { text, confidence: 95, bbox: { x0, y0, x1: x0 + width, y1: y0 + 12 }, isLtr: true };
}

function resultWithWords(text: string, words: OcrWord[], width = 400, height = 300): OcrResult {
  return {
    text,
    confidence: 95,
    provider: 'test',
    width,
    height,
    regions: [{
      text,
      confidence: 95,
      bbox: { x0: 0, y0: 0, x1: width, y1: height },
      isLtr: true,
      words,
    }],
  };
}

describe('visual classification', () => {
  it('detects tabular layout from OCR text', () => {
    expect(classifyVisual('IMAGE', 'Year | Value\n2024 | 42\n2025 | 51')).toBe('TABLE');
  });

  it('detects charts and diagrams without overriding plain captions', () => {
    expect(classifyVisual('IMAGE', 'Growth 20% decline 35% legend')).toBe('CHART');
    expect(classifyVisual('IMAGE', 'Figure 1: experimental setup')).toBe('IMAGE');
    expect(classifyVisual('IMAGE', 'Process arrow node flowchart')).toBe('DIAGRAM');
  });
});

describe('layout reconstruction', () => {
  it('orders OCR regions by vertical then horizontal position and keeps directions', () => {
    const layout = buildLayout([
      region('second', 10, 30, false),
      region('first', 10, 10),
      region('side', 90, 10),
    ]);
    expect(layout.readingOrder).toEqual(['first', 'side', 'second']);
    expect(layout.regions[2]).toMatchObject({ text: 'second', direction: 'rtl' });
    expect(layout.regions[0]?.bbox).toEqual({ x0: 10, y0: 10, x1: 50, y1: 22 });
  });
});

describe('semantic visual reconstruction', () => {
  it('reconstructs table cells from word positions', () => {
    const analysis = buildVisualAnalysis(resultWithWords('Year Value Share 2024 42 20% 2025 51 25%', [
      word('Year', 10, 10), word('Value', 80, 10), word('Share', 150, 10),
      word('2024', 10, 40), word('42', 80, 40), word('20%', 150, 40),
      word('2025', 10, 70), word('51', 80, 70), word('25%', 150, 70),
    ]));
    expect(analysis).toMatchObject({
      kind: 'TABLE',
      details: { rows: 3, columns: 3 },
    });
    expect(analysis?.details.cells?.[1]).toEqual(['2024', '42', '20%']);
    expect(analysis?.summary).toContain('3 columns');
  });

  it('reconstructs chart axes and legend', () => {
    const analysis = buildVisualAnalysis(resultWithWords('Quarterly growth legend 20% 35%', [
      word('Q1', 60, 260), word('Q2', 160, 260), word('Q3', 260, 260),
      word('10', 10, 50), word('20', 10, 100),
      word('series', 350, 30),
    ]));
    expect(analysis?.kind).toBe('CHART');
    expect(analysis?.details.xAxisLabels).toEqual(['Q1', 'Q2', 'Q3']);
    expect(analysis?.details.yAxisLabels).toEqual(['10', '20']);
    expect(analysis?.summary).toContain('x-axis labels');
  });

  it('reconstructs diagram nodes and connectors', () => {
    const analysis = buildVisualAnalysis(resultWithWords('Start\narrow\nnode\nflowchart\nend', []));
    expect(analysis).toMatchObject({
      kind: 'DIAGRAM',
      details: { nodes: ['Start', 'arrow', 'node', 'flowchart', 'end'] },
    });
    expect(analysis?.summary).toContain('nodes');
  });

  it('returns no reconstruction for plain prose', () => {
    expect(buildVisualAnalysis(resultWithWords('A short paragraph without visual structure', []))).toBeNull();
  });

  it('retains Tesseract word boxes for later reconstruction', async () => {
    const worker = {
      recognize: async () => ({
        data: {
          text: 'A B',
          confidence: 92,
          blocks: [{
            paragraphs: [{
              text: 'A B',
              confidence: 92,
              is_ltr: true,
              bbox: { x0: 0, y0: 0, x1: 60, y1: 20 },
              lines: [{
                text: 'A B',
                confidence: 92,
                bbox: { x0: 0, y0: 0, x1: 60, y1: 20 },
                words: [
                  { text: 'A', confidence: 93, bbox: { x0: 0, y0: 0, x1: 20, y1: 20 }, font_name: 'x', choices: [], symbols: [] },
                  { text: 'B', confidence: 91, bbox: { x0: 40, y0: 0, x1: 60, y1: 20 }, font_name: 'x', choices: [], symbols: [] },
                ],
              }],
            }],
          }],
        },
      }),
    } as never;

    const recognized = await recognizeImage(worker, PNG_1PX);
    expect(recognized.regions[0]?.words?.map((item) => item.text)).toEqual(['A', 'B']);
    expect(recognized.regions[0]?.lines?.[0]?.words).toHaveLength(2);
    expect(recognized.width).toBe(60);
  });
});

describe('raster image guard', () => {
  it('rejects vector images before they can crash Tesseract', async () => {
    const emf = Buffer.from([0x01, 0x00, 0x00, 0x00, 0x09, 0x00, 0x00, 0x00]);
    expect(isRasterImage(PNG_1PX)).toBe(true);
    expect(isRasterImage(emf)).toBe(false);
    expect(imageMimeType('drawing.emf', emf)).toBe('image/x-emf');
    await expect(recognizeImage({} as never, emf)).rejects.toThrow('not a supported raster format');
  });
});

describe('local OCR assets', () => {
  it('finds bundled English, Arabic and French traineddata', () => {
    expect(findTessdataPath()).not.toBeNull();
    expect(findTessdataPath('eng+ara+fra')).not.toBeNull();
    expect(findTessdataPath('fra')).not.toBeNull();
  });
});
