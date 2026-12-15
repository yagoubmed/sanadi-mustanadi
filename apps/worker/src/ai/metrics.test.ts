import { describe, expect, it, vi } from 'vitest';
import { recordAiCall } from './metrics';

function harness(price: { costPerMillionInput: number; costPerMillionOutput: number } | null = null) {
  const prisma = {
    aIModel: { findFirst: vi.fn().mockResolvedValue(price) },
    aiCallMetric: { create: vi.fn().mockResolvedValue({}) },
  };
  return { prisma, service: prisma };
}

const baseEvent = {
  correlationId: 'correlation-123',
  taskId: 'task-1',
  documentId: 'doc-1',
  kind: 'TRANSLATION' as const,
  provider: 'gemini',
  model: 'gemini-3.1-flash-lite',
  status: 'SUCCESS' as const,
  startedAt: Date.now() - 120,
};

describe('AI call metrics', () => {
  it('records latency, queue wait and token usage without inventing a price', async () => {
    const { prisma } = harness();
    await recordAiCall(prisma as never, {
      ...baseEvent,
      queueWaitMs: 30,
      usage: { inputTokens: 1200, outputTokens: 300, totalTokens: 1500 },
    });
    expect(prisma.aiCallMetric.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        correlationId: 'correlation-123',
        queueWaitMs: 30,
        inputTokens: 1200,
        outputTokens: 300,
        pricingKnown: false,
        estimatedCostUsd: 0,
      }),
    }));
  });

  it('computes cost only from catalog pricing', async () => {
    const { prisma } = harness({ costPerMillionInput: 2, costPerMillionOutput: 4 });
    await recordAiCall(prisma as never, {
      ...baseEvent,
      usage: { inputTokens: 1_000_000, outputTokens: 100_000, totalTokens: 1_100_000 },
    });
    expect(prisma.aiCallMetric.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ pricingKnown: true, estimatedCostUsd: 2.4 }),
    }));
  });

  it('records failures with the stated provider error', async () => {
    const { prisma } = harness();
    await recordAiCall(prisma as never, {
      ...baseEvent,
      status: 'FAILURE',
      errorMessage: 'model unavailable',
    });
    expect(prisma.aiCallMetric.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: 'FAILURE', errorMessage: 'model unavailable' }),
    }));
  });

  it('never breaks the caller when metric persistence fails', async () => {
    const { prisma } = harness();
    prisma.aiCallMetric.create.mockRejectedValue(new Error('database down'));
    await expect(recordAiCall(prisma as never, baseEvent)).resolves.toBeUndefined();
  });
});
