import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CreditsService, countWords } from './credits.service';

const payee = { id: 'user1', email: 'translator@sanadi.local', displayName: 'Translator' };

function harness(rate: Record<string, unknown> | null = null) {
  const prisma = {
    translationCreditRate: {
      findFirst: vi.fn().mockResolvedValue(rate),
    },
    translationCreditEntry: {
      upsert: vi.fn().mockImplementation(({ create }) => Promise.resolve({ id: 'entry1', ...create })),
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      aggregate: vi.fn()
        .mockResolvedValueOnce({ _sum: { amountUsd: 1.25 }, _count: 2 })
        .mockResolvedValueOnce({ _sum: { amountUsd: 3.5 }, _count: 1 }),
    },
    $transaction: vi.fn((operations: Promise<unknown>[]) => Promise.all(operations)),
  };
  return { service: new CreditsService(prisma as never), prisma };
}

const input = {
  sourceType: 'TRANSLATION_APPROVAL' as const,
  sourceId: 'approval1',
  payee,
  sourceLanguageId: 'lang-en',
  targetLanguageId: 'lang-ar',
  sourceLanguageCode: 'en',
  targetLanguageCode: 'ar',
  sourceWords: 250,
};

describe('translator credits', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('uses one dollar per hundred words and full rate for approvals by default', async () => {
    const { service, prisma } = harness();
    const entry = await service.record(input);
    expect(entry).toMatchObject({ amountUsd: 2.5, factor: 1, rateSource: 'default', wordBase: 100 });
    const call = prisma.translationCreditEntry.upsert.mock.calls[0];
    expect(call).toBeDefined();
    expect(call![0]).toMatchObject({
      where: { sourceType_sourceId: { sourceType: 'TRANSLATION_APPROVAL', sourceId: 'approval1' } },
      create: { payeeId: 'user1', usdPerWords: 1, wordBase: 100, amountUsd: 2.5 },
    });
  });

  it('uses the configured amount and word base for a language pair', async () => {
    const { service, prisma } = harness({
      id: 'rate1', usdPerWords: 5, wordBase: 20, correctionFactor: 0.25,
    });
    const entry = await service.record({
      ...input, sourceType: 'CORRECTION_ACCEPTED', sourceId: 'corr1', useCorrectionFactor: true,
    });
    // 250 words / 20 * $5 * 0.25 = $15.625
    expect(entry).toMatchObject({
      amountUsd: 15.625, factor: 0.25, rateId: 'rate1', rateSource: 'configured',
      usdPerWords: 5, wordBase: 20,
    });
    expect(prisma.translationCreditRate.findFirst).toHaveBeenCalledWith({
      where: { sourceLanguageId: 'lang-en', targetLanguageId: 'lang-ar', isActive: true },
    });
  });

  it('keeps fractional cents with an arbitrary word base', async () => {
    const { service } = harness({ id: 'rate1', usdPerWords: 5, wordBase: 20, correctionFactor: 0.25 });
    const entry = await service.record({ ...input, sourceWords: 45, useCorrectionFactor: true });
    expect(entry.amountUsd).toBe(2.8125);
  });

  it('aggregates outstanding and settled balances without inventing amounts', async () => {
    const { service } = harness();
    await expect(service.balance('user1')).resolves.toEqual({
      outstandingUsd: 1.25,
      settledUsd: 3.5,
      earnedUsd: 4.75,
      outstandingCount: 2,
      settledCount: 1,
    });
  });

  it('counts words when a legacy caller supplies text instead of a stored count', async () => {
    const { service } = harness();
    const entry = await service.record({ ...input, sourceWords: undefined, sourceText: 'one two three' });
    expect(entry.sourceWords).toBe(3);
    expect(entry.amountUsd).toBe(0.03);
    expect(countWords('  one   two\nthree ')).toBe(3);
    expect(countWords(null)).toBe(0);
  });
});
