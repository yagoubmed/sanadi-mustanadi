import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TranslationService } from './translation.service';

const translation = {
  id: 'tr1',
  documentId: 'doc1',
  currentVersionId: 'ver1',
  currentVersion: { id: 'ver1', translatedText: 'ترجمة معتمدة' },
  document: { id: 'doc1', originalLanguageId: 'en' },
  targetLanguage: { code: 'ar' },
  sourceBlock: { text: 'Source paragraph', type: 'PARAGRAPH' },
};

const reviewer = (id: string) => ({
  id,
  email: `${id}@sanadi.local`,
  displayName: id,
  role: 'TRANSLATOR',
  permissions: ['translation:approve'],
});

function reviews(count: number, score = 5) {
  return Array.from({ length: count }, (_, index) => ({ reviewerId: `r${index + 1}`, overallScore: score }));
}

function createHarness(options: {
  reviewers?: number;
  score?: number;
  criticalReports?: number;
  policy?: Record<string, unknown> | null;
  votesPerUser?: number;
  credits?: { record: ReturnType<typeof vi.fn> };
  version?: Record<string, unknown>;
  status?: string;
} = {}) {
  const currentTranslation = {
    ...translation,
    status: options.status ?? 'PENDING',
    targetLanguageId: 'lang-ar',
    currentVersion: { ...translation.currentVersion, ...options.version },
  };
  const prisma = {
    translation: {
      findUnique: vi.fn().mockResolvedValue(currentTranslation),
      update: vi.fn().mockResolvedValue(currentTranslation),
    },
    user: {
      findUnique: vi.fn().mockResolvedValue({ id: 'author1', email: 'author@sanadi.local', displayName: 'Human Translator' }),
    },
    approvalPolicy: {
      findFirst: vi.fn().mockResolvedValue(options.policy ?? null),
    },
    translationReview: {
      findMany: vi.fn().mockResolvedValue(reviews(options.reviewers ?? 5, options.score ?? 5)),
    },
    translationReport: {
      count: vi.fn().mockResolvedValue(options.criticalReports ?? 0),
    },
    translationCorrection: {
      findMany: vi.fn().mockResolvedValue([{ id: 'corr1' }]),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    translationVote: {
      findMany: vi.fn().mockResolvedValue(
        Array.from({ length: options.votesPerUser ?? 0 }, () => ({ userId: 'spammer', correctionId: 'corr1' })),
      ),
    },
    approvalRecord: {
      create: vi.fn().mockImplementation(({ data }) => Promise.resolve({ id: 'record1', ...data })),
    },
    translationVersion: {
      update: vi.fn().mockResolvedValue({}),
      findMany: vi.fn().mockResolvedValue([{ provider: 'openai', model: 'gpt-4o-mini' }]),
      findUniqueOrThrow: vi.fn().mockResolvedValue({
        id: 'ver1',
        translatedText: '[DEMO PLACEHOLDER - NOT REAL TRANSLATION]',
        provider: 'dev-mock',
        model: 'mock-v1',
      }),
    },
    translationMemory: {
      findFirst: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue({}),
    },
    language: {
      findUnique: vi.fn().mockResolvedValue({ id: 'lang-ar', code: 'ar' }),
    },
    manualTranslationRequest: {
      findUnique: vi.fn().mockResolvedValue(null),
      update: vi.fn().mockResolvedValue({}),
    },
  };
  const access = { assert: vi.fn().mockResolvedValue({ visibility: 'PUBLIC' }) };
  const audit = { log: vi.fn().mockResolvedValue(undefined) };
  const service = new TranslationService(prisma as never, access as never, audit as never, options.credits as never);
  vi.spyOn(service as any, 'upsertMemoryEntry').mockResolvedValue(undefined);
  vi.spyOn(service as any, 'recordApprovalProgress').mockResolvedValue(false);
  return { service, prisma, audit };
}

describe('approval policy', () => {
  let harness: ReturnType<typeof createHarness>;

  beforeEach(() => {
    harness = createHarness();
  });

  it('approves when five distinct reviewers give high scores and no blockers exist', async () => {
    const result = await harness.service.evaluateApproval('tr1', reviewer('r0'));
    expect(result.decision).toBe('APPROVED');
    expect(result.reviewerCount).toBe(5);
    expect(result.averageScore).toBe(5);
    expect(harness.prisma.translation.update).toHaveBeenCalled();
  });

  it('rejects when fewer than five distinct reviewers participated', async () => {
    harness = createHarness({ reviewers: 4 });
    const result = await harness.service.evaluateApproval('tr1', reviewer('r0'));
    expect(result.decision).toBe('REJECTED');
    expect(result.eligible).toBe(false);
    expect(harness.prisma.translation.update).not.toHaveBeenCalled();
  });

  it('rejects when the average score is below 4.5', async () => {
    harness = createHarness({ score: 4.4 });
    const result = await harness.service.evaluateApproval('tr1', reviewer('r0'));
    expect(result.decision).toBe('REJECTED');
    expect(result.averageScore).toBeCloseTo(4.4);
  });

  it('blocks approval while an unresolved critical report exists by default', async () => {
    harness = createHarness({ criticalReports: 1 });
    const result = await harness.service.evaluateApproval('tr1', reviewer('r0'));
    expect(result.criticalReports).toBe(1);
    expect(result.decision).toBe('REJECTED');
  });

  it('blocks approval when suspicious voting is detected by default', async () => {
    harness = createHarness({ votesPerUser: 11 });
    const result = await harness.service.evaluateApproval('tr1', reviewer('r0'));
    expect(result.suspiciousVoting).toBe(true);
    expect(result.decision).toBe('REJECTED');
  });

  it('honors a document policy that explicitly allows critical reports', async () => {
    harness = createHarness({
      criticalReports: 1,
      policy: { id: 'policy1', minReviewers: 5, minAverageScore: 4.5, blockOnCriticalReports: false, blockOnSuspiciousVoting: true },
    });
    const result = await harness.service.evaluateApproval('tr1', reviewer('r0'));
    expect(result.decision).toBe('APPROVED');
  });

  it('allows only an administrator to override, and records the override', async () => {
    harness = createHarness({ reviewers: 1 });
    await expect(harness.service.evaluateApproval('tr1', reviewer('r0'), { reason: 'manual' }))
      .rejects.toThrow('Only administrators can override approval');

    const admin = { ...reviewer('admin'), role: 'ADMIN' };
    const result = await harness.service.evaluateApproval('tr1', admin, { reason: 'manual' });
    expect(result.decision).toBe('APPROVED');
    expect(harness.prisma.approvalRecord.create.mock.calls[0]?.[0]).toMatchObject({
      data: { overrideById: 'admin', reason: 'manual' },
    });
  });
});

describe('approval credits', () => {
  it('pays the human author of a first approved version at the full rate', async () => {
    const credits = { record: vi.fn().mockResolvedValue({ amountUsd: 0.02, factor: 1 }) };
    const harness = createHarness({ credits, version: { origin: 'HUMAN', createdById: 'author1' } });
    await harness.service.evaluateApproval('tr1', reviewer('r0'));
    expect(credits.record).toHaveBeenCalledWith(expect.objectContaining({
      sourceType: 'TRANSLATION_APPROVAL',
      sourceId: 'record1',
      payee: expect.objectContaining({ id: 'author1' }),
      sourceWords: 2,
    }));
    expect(harness.audit.log).toHaveBeenCalledWith(expect.objectContaining({
      action: 'APPROVAL_EVALUATED',
      metadata: expect.objectContaining({ credit: { amountUsd: 0.02, payeeId: 'author1' } }),
    }));
  });

  it('does not pay for AI output or re-pay an already compensated correction', async () => {
    const credits = { record: vi.fn() };
    const ai = createHarness({ credits, version: { origin: 'AI', createdById: 'author1' } });
    await ai.service.evaluateApproval('tr1', reviewer('r0'));
    const correction = createHarness({ credits, version: { origin: 'CORRECTION', createdById: 'author1' } });
    await correction.service.evaluateApproval('tr1', reviewer('r0'));
    const repeated = createHarness({
      credits, status: 'APPROVED', version: { origin: 'HUMAN', createdById: 'author1' },
    });
    await repeated.service.evaluateApproval('tr1', reviewer('r0'));
    expect(credits.record).not.toHaveBeenCalled();
  });
});

describe('translation memory hygiene', () => {
  it('does not index clearly simulated dev-mock output', async () => {
    const { service, prisma } = createHarness();
    prisma.translationVersion.findMany.mockResolvedValueOnce([{ provider: 'dev-mock', model: 'mock-v1' }]);
    await (service as any).upsertMemoryEntry(
      { ...translation, sourceBlockId: 'block1', targetLanguageId: 'lang-ar' },
      'ver1',
      5,
    );
    expect(prisma.translationMemory.create).not.toHaveBeenCalled();
  });

  it('does not index a human correction derived from simulated output', async () => {
    const { service, prisma } = createHarness();
    prisma.translationVersion.findMany.mockResolvedValueOnce([
      { provider: 'dev-mock', model: 'mock-v1' },
      { provider: 'HUMAN', model: 'community-correction' },
    ]);
    prisma.translationVersion.findUniqueOrThrow.mockResolvedValueOnce({
      id: 'ver1',
      translatedText: '[نص تجريبي غير مترجم — وضع التطوير]\n[مراجعة بشرية تجريبية]',
      provider: 'HUMAN',
      model: 'community-correction',
    });
    await (service as any).upsertMemoryEntry(
      { ...translation, sourceBlockId: 'block1', targetLanguageId: 'lang-ar' },
      'ver1',
      5,
    );
    expect(prisma.translationMemory.create).not.toHaveBeenCalled();
  });
});
