import type { PrismaClient } from '@prisma/client';
import type { TokenUsage } from './provider';
import { Logger } from '../logger';

export interface AiCallEvent {
  correlationId?: string;
  taskId?: string;
  documentId?: string;
  userId?: string;
  kind: 'TRANSLATION' | 'VISION';
  provider: string;
  model: string;
  status: 'SUCCESS' | 'SUCCESS_SIMULATED' | 'FAILURE';
  startedAt: number;
  queueWaitMs?: number;
  usage?: TokenUsage;
  errorMessage?: string;
}

export function logContext(event: object): Record<string, unknown> {
  return Object.fromEntries(Object.entries(event).filter(([, value]) => value !== undefined && value !== null));
}

/** Provider calls are measured and attributed; missing usage stays honest as zero, not a fabricated count. */
export async function recordAiCall(prisma: PrismaClient, event: AiCallEvent): Promise<void> {
  const inputTokens = Math.max(0, event.usage?.inputTokens ?? 0);
  const outputTokens = Math.max(0, event.usage?.outputTokens ?? 0);
  let pricingKnown = false;
  let estimatedCostUsd = 0;
  try {
    const model = await prisma.aIModel.findFirst({
      where: { code: event.model, provider: { code: event.provider } },
      select: { costPerMillionInput: true, costPerMillionOutput: true },
    });
    pricingKnown = Boolean(model && (model.costPerMillionInput > 0 || model.costPerMillionOutput > 0));
    if (model && pricingKnown) {
      estimatedCostUsd = Number((
        (inputTokens * model.costPerMillionInput + outputTokens * model.costPerMillionOutput) / 1_000_000
      ).toFixed(8));
    }
  } catch (error) {
    Logger.error('AI pricing lookup failed; cost will remain unpriced', error, logContext(event));
  }

  try {
    await prisma.aiCallMetric.create({
      data: {
        correlationId: event.correlationId ?? null,
        taskId: event.taskId ?? null,
        documentId: event.documentId ?? null,
        userId: event.userId ?? null,
        kind: event.kind,
        provider: event.provider,
        model: event.model,
        status: event.status,
        durationMs: Math.max(0, Date.now() - event.startedAt),
        queueWaitMs: event.queueWaitMs ?? null,
        inputTokens,
        outputTokens,
        pricingKnown,
        estimatedCostUsd,
        errorMessage: event.errorMessage?.slice(0, 4000) ?? null,
      },
    });
    Logger.log(`AI call ${event.kind} ${event.provider}/${event.model} ${event.status}`, {
      ...logContext(event),
      durationMs: Math.max(0, Date.now() - event.startedAt),
      inputTokens,
      outputTokens,
      pricingKnown,
      estimatedCostUsd,
    });
  } catch (error) {
    // Metrics must never turn a successful user action into a failure.
    Logger.error('AI metric persistence failed', error, logContext(event));
  }
}
