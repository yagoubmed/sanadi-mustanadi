import { describe, expect, it, vi } from 'vitest';
import { AuthUser } from '../common/current-user.decorator';
import { AiService } from './ai.service';

const admin: AuthUser = {
  id: 'admin-1', email: 'admin@sanadi.local', displayName: 'Admin', role: 'ADMIN', permissions: [],
};
const reader: AuthUser = {
  id: 'reader-1', email: 'reader@sanadi.local', displayName: 'Reader', role: 'USER', permissions: [],
};

function harness(costInput = 0, costOutput = 0) {
  const prisma = {
    aIProvider: {
      findUnique: vi.fn().mockResolvedValue({
        code: 'gemini',
        isEnabled: true,
        models: [{ code: 'gemini-3.1-flash-lite', costPerMillionInput: costInput, costPerMillionOutput: costOutput }],
      }),
    },
    language: {
      findMany: vi.fn().mockImplementation(({ where }) => Promise.resolve(
        (where.code.in as string[]).map((code) => ({ code })),
      )),
    },
    documentVersion: { findFirst: vi.fn().mockResolvedValue({ id: 'version-1' }) },
    contentBlock: { findMany: vi.fn().mockResolvedValue([{ text: 'A'.repeat(400) }, { text: 'B'.repeat(400) }]) },
    aiCallMetric: {
      findMany: vi.fn().mockResolvedValue([
        { provider: 'gemini', status: 'SUCCESS', durationMs: 100, queueWaitMs: 20, inputTokens: 1000, outputTokens: 500, pricingKnown: true, estimatedCostUsd: 0.002, userId: reader.id, correlationId: 'abc12345' },
        { provider: 'gemini', status: 'FAILURE', durationMs: 300, queueWaitMs: 40, inputTokens: 100, outputTokens: 0, pricingKnown: false, estimatedCostUsd: 0, userId: reader.id, correlationId: 'abc12345' },
      ]),
    },
  };
  const access = { assert: vi.fn().mockResolvedValue({ id: 'doc-1' }) };
  return { service: new AiService(prisma as never, access as never), prisma, access };
}

describe('AI usage and estimates', () => {
  it('does not claim a cost when catalog pricing is unknown', async () => {
    const { service } = harness();
    const estimate = await service.estimate({ documentId: 'doc-1', targetLanguageCodes: ['ar', 'fr'] }, admin);
    expect(estimate.provider).toBe('gemini');
    expect(estimate.estimatedInputTokens).toBeGreaterThan(0);
    expect(estimate.pricingKnown).toBe(false);
    expect(estimate.estimatedCostUsd).toBeNull();
  });

  it('computes a labeled estimate when catalog pricing exists', async () => {
    const { service } = harness(1, 2);
    const estimate = await service.estimate({ documentId: 'doc-1', targetLanguageCodes: ['ar'] }, admin);
    expect(estimate.pricingKnown).toBe(true);
    expect(estimate.estimatedCostUsd).toBeCloseTo((estimate.estimatedInputTokens + 2 * estimate.estimatedOutputTokens) / 1_000_000, 8);
  });

  it('aggregates failures, latency, tokens and known cost', async () => {
    const { service } = harness();
    const usage = await service.usage({}, admin);
    expect(usage).toMatchObject({
      calls: 2,
      failures: 1,
      failureRate: 0.5,
      avgDurationMs: 200,
      avgQueueWaitMs: 30,
      totalInputTokens: 1100,
      totalOutputTokens: 500,
      estimatedCostUsd: 0.002,
    });
    expect(usage.byProvider[0]).toMatchObject({ provider: 'gemini', calls: 2, failures: 1, tokens: 1600 });
  });

  it('scopes non-admin usage to the signed-in user', async () => {
    const { service, prisma } = harness();
    await service.usage({}, reader);
    expect(prisma.aiCallMetric.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { userId: reader.id },
    }));
  });
});
