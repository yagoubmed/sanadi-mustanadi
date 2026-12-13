import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryService } from './memory.service';

const sourceLang = { id: 'lang-en', code: 'en' };
const targetLang = { id: 'lang-ar', code: 'ar' };

function entry(id: string, sourceText: string, translatedText: string) {
  return {
    id,
    sourceText,
    normalizedSourceText: sourceText.toLowerCase(),
    translatedText,
    sourceBlockId: `block-${id}`,
    qualityScore: 4.8,
    reuseCount: 2,
    context: {},
    sourceBlock: { document: { allowPublicTmReuse: true, visibility: 'PUBLIC', underCopyrightReview: false } },
  };
}

function harness(vectorRows: Array<{ id: string; score: number }>) {
  const prisma = {
    language: {
      findUnique: vi.fn().mockImplementation(({ where }) => Promise.resolve(
        where.code === 'en' ? sourceLang : where.code === 'ar' ? targetLang : null,
      )),
    },
    $queryRaw: vi.fn().mockResolvedValue(vectorRows),
    translationMemory: {
      findMany: vi.fn().mockImplementation((args) => Promise.resolve(
        args.where?.id?.in ? vectorRows.map((row) => entry(row.id, 'scientific document translation', 'ترجمة مستند علمي')) : [],
      )),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
  };
  return { service: new MemoryService(prisma as never), prisma };
}

describe('vector translation memory search', () => {
  beforeEach(() => {
    delete process.env.OPENAI_API_KEY;
  });

  it('adds high-scoring pgvector matches that lexical matching missed', async () => {
    const { service, prisma } = harness([{ id: 'vec1', score: 0.91 }]);
    const results = await service.search({
      sourceText: 'scientific article translation',
      sourceLanguage: 'en',
      targetLanguage: 'ar',
      minScore: 0.6,
    });
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      id: 'vec1',
      matchType: 'VECTOR',
      score: 0.91,
      vectorScore: 0.91,
      embeddingProvider: 'local-hash-v1',
    });
    expect(prisma.$queryRaw).toHaveBeenCalled();
    expect(prisma.translationMemory.updateMany).toHaveBeenCalled();
  });

  it('does not return vector matches below the minimum score', async () => {
    const { service } = harness([{ id: 'vec1', score: 0.42 }]);
    const results = await service.search({
      sourceText: 'scientific article translation',
      sourceLanguage: 'en',
      targetLanguage: 'ar',
      minScore: 0.6,
    });
    expect(results).toEqual([]);
  });

  it('never returns simulated output even when a mock row exists', async () => {
    const { service, prisma } = harness([{ id: 'mock1', score: 0.96 }]);
    prisma.translationMemory.findMany.mockImplementation((args) => Promise.resolve(
      args.where?.id?.in
        ? [entry('mock1', 'scientific article translation', '[DEMO PLACEHOLDER - NOT REAL TRANSLATION]\nSource: text')]
        : [entry('mock1', 'scientific article translation', '[DEMO PLACEHOLDER - NOT REAL TRANSLATION]\nSource: text')],
    ));
    const results = await service.search({
      sourceText: 'scientific article translation',
      sourceLanguage: 'en',
      targetLanguage: 'ar',
      minScore: 0.6,
    });
    expect(results).toEqual([]);
  });

  it('lets a stronger vector score override a weak lexical match', async () => {
    const { service, prisma } = harness([{ id: 'lex1', score: 0.88 }]);
    prisma.translationMemory.findMany.mockImplementation((args) => Promise.resolve(
      args.where?.id?.in ? [entry('lex1', 'scientific article translation', 'ترجمة علمية')] : [entry('lex1', 'unrelated words here', 'كلمات غير ذات صلة')],
    ));
    const results = await service.search({
      sourceText: 'scientific article translation',
      sourceLanguage: 'en',
      targetLanguage: 'ar',
      minScore: 0.6,
    });
    expect(results[0]).toMatchObject({ id: 'lex1', matchType: 'VECTOR', score: 0.88 });
  });
});

describe('translation memory browsing', () => {
  const languages = [
    { id: 'lang-en', code: 'en', nameEn: 'English' },
    { id: 'lang-ar', code: 'ar', nameEn: 'Arabic' },
  ];

  function browseHarness(rows: unknown[]) {
    const prisma = {
      language: {
        findUnique: vi.fn().mockImplementation(({ where }) => Promise.resolve(
          where.code === 'en' ? sourceLang : where.code === 'ar' ? targetLang : null,
        )),
        findMany: vi.fn().mockResolvedValue(languages),
      },
      translationMemory: {
        count: vi.fn().mockResolvedValue(rows.length),
        findMany: vi.fn().mockResolvedValue(rows),
        aggregate: vi.fn().mockResolvedValue({ _sum: { reuseCount: 7 } }),
        groupBy: vi.fn().mockImplementation(({ by }) => Promise.resolve(
          by.length === 1
            ? [{ targetLanguageId: 'lang-ar', _count: 3 }]
            : [{ sourceLanguageId: 'lang-en', targetLanguageId: 'lang-ar', _count: 2 }],
        )),
        updateMany: vi.fn(),
      },
      $transaction: vi.fn().mockImplementation((promises: Promise<unknown>[]) => Promise.all(promises)),
      $queryRaw: vi.fn().mockResolvedValue([]),
    };
    return { service: new MemoryService(prisma as never), prisma };
  }

  const reusableRow = {
    ...entry('mem1', 'scientific article translation', 'ترجمة مستند علمي'),
    sourceLanguage: { code: 'en', nameEn: 'English' },
    targetLanguage: { code: 'ar', nameEn: 'Arabic' },
    sourceBlock: {
      document: { id: 'doc1', title: 'Research methods', allowPublicTmReuse: true, underCopyrightReview: false },
    },
    translationVersion: {
      provider: 'gemini',
      model: 'gemini-3.1-flash-lite',
      origin: 'AI',
      approvedAt: new Date('2026-11-28T00:00:00Z'),
      createdBy: { displayName: 'Sanadi Translator', email: 'translator@sanadi.local' },
    },
  };

  it('lists real reusable entries with document and translator attribution', async () => {
    const { service, prisma } = browseHarness([reusableRow]);
    const result = await service.entries({
      sourceLanguage: 'en',
      targetLanguage: 'ar',
      search: 'scientific',
      sort: 'reuse',
      page: 1,
      pageSize: 12,
    });
    expect(result.total).toBe(1);
    expect(result.items[0]).toMatchObject({
      id: 'mem1',
      sourceLanguage: 'en',
      targetLanguage: 'ar',
      provider: 'gemini',
      model: 'gemini-3.1-flash-lite',
      translator: 'Sanadi Translator',
      document: { id: 'doc1', title: 'Research methods' },
      reuseCount: 2,
    });
    const call = prisma.translationMemory.findMany.mock.calls[0];
    expect(call).toBeDefined();
    const args = call![0] as {
      where: { approvalStatus: string; sourceBlock: { document: { allowPublicTmReuse: boolean } }; OR: unknown[] };
    };
    expect(args.where.approvalStatus).toBe('APPROVED');
    expect(args.where.sourceBlock.document.allowPublicTmReuse).toBe(true);
    expect(args.where.OR).toHaveLength(3);
  });

  it('never publishes simulated output even if a row slips through the query', async () => {
    const { service } = browseHarness([
      { ...reusableRow, translatedText: '[DEMO PLACEHOLDER - NOT REAL TRANSLATION]\nSource: text' },
    ]);
    const result = await service.entries({ sourceLanguage: 'en', targetLanguage: 'ar' });
    expect(result.items).toEqual([]);
  });

  it('sums reuse across all public entries and reports language pairs', async () => {
    const { service } = browseHarness([reusableRow]);
    const result = await service.dashboard();
    expect(result).toMatchObject({
      total: 1,
      approved: 1,
      reusable: 1,
      totalReuse: 7,
      byLanguage: [{ language: 'ar', name: 'Arabic', count: 3 }],
      languagePairs: [{ sourceLanguage: 'en', targetLanguage: 'ar', count: 2 }],
    });
    expect(result.top[0]).toMatchObject({ id: 'mem1', document: { title: 'Research methods' } });
  });
});
