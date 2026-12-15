import { describe, expect, it } from 'vitest';
import {
  buildVisionPrompt,
  createVisionAnalyzer,
  normalizeVisionSuggestion,
  parseVisionResponse,
  type VisionClient,
  type VisionConfig,
} from './vision';
import type { VisualAnalysis } from '../documents/ocr';

function config(overrides: Partial<VisionConfig> = {}): VisionConfig {
  return {
    enabled: true,
    provider: 'gemini',
    model: 'gemini-test',
    fallbackModels: [],
    apiKey: 'test-key',
    maxImageBytes: 1024 * 1024,
    ...overrides,
  };
}

function fakeClient(responses: string[]) {
  const calls: Array<Array<{ text?: string; inlineData?: { mimeType: string; data: string } }>> = [];
  const client: VisionClient = {
    getGenerativeModel: () => ({
      generateContent: async (parts) => {
        calls.push(parts);
        const index = Math.min(calls.length - 1, responses.length - 1);
        return { response: { text: () => responses[index] ?? '' } };
      },
    }),
  };
  return { client, calls };
}

const heuristic: VisualAnalysis = {
  kind: 'TABLE',
  confidence: 80,
  summary: 'Table: 2 columns × 2 rows',
  details: { rows: 2, columns: 2, cells: [['A', 'B'], ['C', 'D']] },
};

describe('optional AI visual review', () => {
  it('is opt-in and only uses configured real Gemini', () => {
    expect(createVisionAnalyzer(config({ enabled: false }))).toBeNull();
    expect(createVisionAnalyzer(config({ apiKey: '' }))).toBeNull();
    expect(createVisionAnalyzer(config({ provider: 'dev-mock' }))).toBeNull();
    expect(createVisionAnalyzer(config())?.code).toBe('gemini');
  });

  it('parses fenced JSON and rejects prose or malformed output', () => {
    expect(parseVisionResponse('```json\n{"kind":"CHART","summary":"Bar chart"}\n```')?.kind).toBe('CHART');
    expect(parseVisionResponse('I think this may be a table.')).toBeNull();
    expect(parseVisionResponse('{"kind":')).toBeNull();
  });

  it('normalizes untrusted output into a bounded reviewable suggestion', () => {
    const suggestion = normalizeVisionSuggestion({
      kind: 'NOPE',
      summary: '  A chart with three labelled series  ',
      confidence: 999,
      details: {
        rows: -4,
        legend: ['a', 'b', '', 'c'],
        cells: [['x', 'y'], [], ['z']],
        nodes: Array.from({ length: 50 }, (_, index) => `n${index}`),
      },
    }, 'gemini', 'gemini-test');

    expect(suggestion).toMatchObject({
      kind: 'IMAGE',
      summary: 'A chart with three labelled series',
      confidence: 100,
      provider: 'gemini',
      model: 'gemini-test',
      simulated: false,
      reviewRequired: true,
      status: 'PENDING_REVIEW',
    });
    expect(suggestion?.details.rows).toBe(0);
    expect(suggestion?.details.legend).toEqual(['a', 'b', 'c']);
    expect(suggestion?.details.cells).toEqual([['x', 'y'], ['z']]);
    expect(suggestion?.details.nodes).toHaveLength(20);
    expect(normalizeVisionSuggestion({ summary: '   ' }, 'gemini', 'gemini-test')).toBeNull();
  });

  it('sends the image and OCR context and labels the result for review', async () => {
    const { client, calls } = fakeClient([JSON.stringify({ kind: 'CHART', summary: 'A bar chart', confidence: 70 })]);
    const analyzer = createVisionAnalyzer(config(), client);
    const suggestion = await analyzer!.analyze({
      image: Buffer.from('image-bytes'),
      mimeType: 'image/png',
      ocrText: 'Region 2026',
      heuristic,
    });

    expect(suggestion).toMatchObject({ kind: 'CHART', provider: 'gemini', model: 'gemini-test', reviewRequired: true });
    expect(calls[0]?.[0]?.text).toContain('Region 2026');
    expect(calls[0]?.[0]?.text).toContain('human reviewer must verify');
    expect(calls[0]?.[1]?.inlineData?.mimeType).toBe('image/png');
    expect(calls[0]?.[1]?.inlineData?.data).toBe(Buffer.from('image-bytes').toString('base64'));
    expect(buildVisionPrompt({ image: Buffer.from('x'), mimeType: 'image/png', ocrText: '', heuristic: null }))
      .toContain('no local reconstruction');
  });

  it('tries configured fallback models but never a simulated provider', async () => {
    const { client, calls } = fakeClient([
      'not json',
      JSON.stringify({ kind: 'DIAGRAM', summary: 'A flow diagram', confidence: 60 }),
    ]);
    const analyzer = createVisionAnalyzer(config({ fallbackModels: ['gemini-fallback', 'dev-mock'] }), client);
    const suggestion = await analyzer!.analyze({
      image: Buffer.from('image'),
      mimeType: 'image/jpeg',
      ocrText: 'A -> B',
      heuristic: null,
    });
    expect(suggestion?.model).toBe('gemini-fallback');
    expect(suggestion?.provider).toBe('gemini');
    expect(suggestion?.simulated).toBe(false);
    expect(calls).toHaveLength(2);
  });

  it('returns null on request failure so the local heuristic remains authoritative', async () => {
    const client: VisionClient = {
      getGenerativeModel: () => ({ generateContent: async () => { throw new Error('network down'); } }),
    };
    const analyzer = createVisionAnalyzer(config(), client);
    const suggestion = await analyzer!.analyze({
      image: Buffer.from('image'),
      mimeType: 'image/png',
      ocrText: 'text',
      heuristic,
    });
    expect(suggestion).toBeNull();
  });
});
