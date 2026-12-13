import { describe, expect, it, vi } from 'vitest';
import {
  ACCEPTED_EXTENSIONS,
  BASE_LANGUAGE_CODES,
  EMBEDDING_DIMENSIONS,
  buildTranslationCredit,
  defaultTranslationTargets,
  embedText,
  isSimulatedTranslation,
  latexCompileSchema,
  localEmbedding,
  metadataSchema,
  normalizeText,
  orderedTranslationLanguages,
  SUPPORTED_UPLOAD_MIME,
  textHash,
  translateRequestSchema,
  vectorLiteral,
} from './index';

describe('normalizeText', () => {
  it('normalizes Arabic alef variants, ta marbuta and whitespace', () => {
    expect(normalizeText('  اَلْكِتَابُ   بالعربية  ')).toBe('الكتاب بالعربيه');
  });

  it('is stable across equivalent inputs', () => {
    expect(normalizeText('Mathématiques')).toBe(normalizeText('MATHÉMATIQUES'));
  });
});

describe('upload format catalog', () => {
  it('accepts legacy binary Word documents alongside DOCX', () => {
    expect(ACCEPTED_EXTENSIONS).toContain('.doc');
    expect(ACCEPTED_EXTENSIONS).toContain('.docx');
    expect(SUPPORTED_UPLOAD_MIME['application/msword']).toBe('doc');
  });
});

describe('textHash', () => {
  it('produces the same hash for identical text and differs for other text', () => {
    expect(textHash('hello')).toBe(textHash('hello'));
    expect(textHash('hello')).not.toBe(textHash('world'));
  });
});

describe('contracts', () => {
  it('rejects unsupported copyright status', () => {
    const result = metadataSchema.safeParse({
      title: 'A', originalLanguageCode: 'en', keywords: [], copyrightStatus: 'NOT_A_STATUS',
    });
    expect(result.success).toBe(false);
  });

  it('accepts a valid metadata object with defaults', () => {
    const result = metadataSchema.parse({
      title: 'A scientific paper', originalLanguageCode: 'en', copyrightStatus: 'USER_OWNED',
    });
    expect(result.visibility).toBe('PRIVATE');
    expect(result.allowOnlineRead).toBe(true);
  });

  it('rejects translation requests without target languages', () => {
    expect(translateRequestSchema.safeParse({ targetLanguageCodes: [] }).success).toBe(false);
  });

  it('accepts early publication years but rejects out-of-range years', () => {
    const base = { title: 'A', originalLanguageCode: 'en', copyrightStatus: 'USER_OWNED' as const };
    expect(metadataSchema.safeParse({ ...base, publicationYear: 25 }).success).toBe(true);
    expect(metadataSchema.safeParse({ ...base, publicationYear: 875 }).success).toBe(true);
    expect(metadataSchema.safeParse({ ...base, publicationYear: 0 }).success).toBe(false);
    expect(metadataSchema.safeParse({ ...base, publicationYear: 2101 }).success).toBe(false);
  });

  it('accepts a compilable LaTeX document and rejects incomplete source', () => {
    const source = '\\documentclass{article}\n\\begin{document}\nHello SANADI.\n\\end{document}\n';
    expect(latexCompileSchema.safeParse({ source, languageCode: 'en' }).success).toBe(true);
    expect(latexCompileSchema.safeParse({ source: 'just text', languageCode: 'en' }).success).toBe(false);
    expect(latexCompileSchema.safeParse({ source: '\\documentclass{article}\nHi', languageCode: 'en' }).success).toBe(false);
  });
});

describe('base translation languages', () => {
  it('always includes Arabic and English, excluding only the source language', () => {
    expect(BASE_LANGUAGE_CODES).toEqual(['ar', 'en']);
    expect(defaultTranslationTargets('en')).toEqual(['ar']);
    expect(defaultTranslationTargets('ar')).toEqual(['en']);
    expect(defaultTranslationTargets('fr')).toEqual(['ar', 'en']);
  });

  it('orders Arabic and English before the remaining languages', () => {
    const ordered = orderedTranslationLanguages([
      { code: 'fr' }, { code: 'en' }, { code: 'de' }, { code: 'ar' },
    ]);
    expect(ordered.map((item) => item.code)).toEqual(['ar', 'en', 'de', 'fr']);
  });
});

describe('translation credit', () => {
  it('names the translation owner and the machine that assisted them', () => {
    const credit = buildTranslationCredit({
      translatorName: 'Sanadi Translator',
      provider: 'gemini',
      model: 'gemini-3.1-flash-lite',
      origin: 'AI',
    });
    expect(credit).toContain('Translated by: Sanadi Translator');
    expect(credit).toContain('gemini/gemini-3.1-flash-lite');
  });

  it('localizes the credit for Arabic readers', () => {
    expect(buildTranslationCredit({ translatorName: 'مترجم سندي' }, 'ar')).toBe('ترجمة: مترجم سندي');
  });
});

describe('simulated output detection', () => {
  it('recognizes mock providers and labeled mock text', () => {
    expect(isSimulatedTranslation({ provider: 'dev-mock', translatedText: 'anything' })).toBe(true);
    expect(isSimulatedTranslation({ translatedText: '[DEMO PLACEHOLDER - NOT REAL TRANSLATION]\nSource: text' })).toBe(true);
    expect(isSimulatedTranslation({ translatedText: '[نص تجريبي غير مترجم — وضع التطوير]\nالمصدر' })).toBe(true);
  });

  it('does not reject genuine provider output', () => {
    expect(isSimulatedTranslation({ provider: 'openai', model: 'gpt-4o-mini', translatedText: 'A real translation' })).toBe(false);
  });
});

describe('embeddings', () => {
  it('produces normalized 1536-dimensional local vectors deterministically', () => {
    const first = localEmbedding('The quick brown fox jumps over the lazy dog');
    const second = localEmbedding('The quick brown fox jumps over the lazy dog');
    expect(first).toHaveLength(EMBEDDING_DIMENSIONS);
    expect(first).toEqual(second);
    expect(Math.sqrt(first.reduce((sum, value) => sum + value * value, 0))).toBeCloseTo(1, 5);
  });

  it('gives related text a higher cosine similarity than unrelated text', () => {
    const cosine = (a: number[], b: number[]) => a.reduce((sum, value, index) => sum + value * b[index]!, 0);
    const source = localEmbedding('translation memory improves scientific documents');
    const related = localEmbedding('translation memory improves scientific articles');
    const unrelated = localEmbedding('bicycle tires need air pressure before racing');
    expect(cosine(source, related)).toBeGreaterThan(cosine(source, unrelated));
  });

  it('falls back to the labeled local provider when no API key is configured', async () => {
    const previous = process.env.OPENAI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    const result = await embedText('offline vector');
    expect(result.provider).toBe('local-hash-v1');
    expect(result.vector).toHaveLength(EMBEDDING_DIMENSIONS);
    expect(vectorLiteral([0.5, -1])).toBe('[0.5,-1]');
    if (previous !== undefined) process.env.OPENAI_API_KEY = previous;
  });

  it('probes an unusable OpenAI key only once instead of once per block', async () => {
    const previousKey = process.env.OPENAI_API_KEY;
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 429,
      json: async () => ({ error: { message: 'no credits' } }),
    });
    vi.stubGlobal('fetch', fetchMock);
    process.env.OPENAI_API_KEY = 'test-unfunded-key';

    const first = await embedText('first block');
    const second = await embedText('second block');

    expect(first.provider).toBe('local-hash-v1');
    expect(second.provider).toBe('local-hash-v1');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    vi.unstubAllGlobals();
    if (previousKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = previousKey;
  });
});
