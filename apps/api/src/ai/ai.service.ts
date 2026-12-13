import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { estimateTextTokens } from '@sanadi/shared';
import { PrismaService } from '../common/prisma.service';
import { DocumentAccessService } from '../common/document-access.service';
import { AuthUser } from '../common/current-user.decorator';

export interface AiProviderDto {
  code: string;
  displayName: string;
  isEnabled: boolean;
  simulated: boolean;
  configured: boolean;
  isDefault: boolean;
  isFreeTier: boolean;
}

export interface AiEstimateDto {
  provider: string;
  model: string;
  configured: boolean;
  isFreeTier: boolean;
  estimatedBlocks: number;
  chunks: number;
  estimatedInputTokens: number;
  estimatedOutputTokens: number;
  estimatedCostUsd: number | null;
  pricingKnown: boolean;
  note: string;
}

export interface AiUsageDto {
  calls: number;
  failures: number;
  failureRate: number;
  avgDurationMs: number;
  avgQueueWaitMs: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  estimatedCostUsd: number;
  pricingKnown: boolean;
  byProvider: Array<{ provider: string; calls: number; failures: number; tokens: number; estimatedCostUsd: number }>;
  recent: Array<{
    id: string;
    correlationId: string | null;
    provider: string;
    model: string;
    status: string;
    durationMs: number;
    queueWaitMs: number | null;
    estimatedCostUsd: number;
    createdAt: Date;
  }>;
}

const API_KEY_ENV: Record<string, () => string | undefined> = {
  openai: () => process.env.OPENAI_API_KEY,
  anthropic: () => process.env.ANTHROPIC_API_KEY,
  gemini: () => process.env.GEMINI_API_KEY,
  deepseek: () => process.env.DEEPSEEK_API_KEY,
};

function isConfigured(code: string): boolean {
  if (code === 'dev-mock') return true;
  return Boolean(API_KEY_ENV[code]?.());
}

function freeCodes(): string[] {
  return (process.env.AI_FREE_PROVIDERS ?? 'gemini')
    .split(',')
    .map((code) => code.trim())
    .filter(Boolean);
}

@Injectable()
export class AiService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: DocumentAccessService,
  ) {}

  async listProviders(): Promise<AiProviderDto[]> {
    const providers = await this.prisma.aIProvider.findMany({
      select: { code: true, displayName: true, isEnabled: true },
      orderBy: { code: 'asc' },
    });
    const defaultCode = process.env.AI_PROVIDER ?? 'gemini';
    const free = freeCodes();
    return providers.map((provider) => ({
      ...provider,
      simulated: provider.code === 'dev-mock',
      configured: isConfigured(provider.code),
      isDefault: provider.code === defaultCode,
      isFreeTier: free.includes(provider.code),
    }));
  }

  /** Pre-flight estimate. Token counts are heuristic; cost is shown only when catalog pricing is configured. */
  async estimate(
    input: { documentId: string; targetLanguageCodes: string[]; providerCode?: string },
    user: AuthUser,
  ): Promise<AiEstimateDto> {
    await this.access.assert(user, input.documentId, 'read');
    const provider = await this.prisma.aIProvider.findUnique({
      where: { code: input.providerCode ?? process.env.AI_PROVIDER ?? 'gemini' },
      include: { models: { orderBy: { code: 'asc' } } },
    });
    if (!provider || !provider.isEnabled) throw new BadRequestException('AI provider unavailable');

    const languages = await this.prisma.language.findMany({ where: { code: { in: input.targetLanguageCodes } } });
    if (languages.length !== new Set(input.targetLanguageCodes).size) {
      throw new BadRequestException('One or more target languages are unavailable');
    }
    const version = await this.prisma.documentVersion.findFirst({
      where: { documentId: input.documentId, isCurrent: true },
      orderBy: { versionNumber: 'desc' },
    });
    const blocks = version
      ? await this.prisma.contentBlock.findMany({
          where: { documentVersionId: version.id, isTranslatable: true },
          select: { text: true },
        })
      : [];
    if (blocks.length === 0) throw new BadRequestException('No translatable blocks are available yet');

    const targetCount = new Set(input.targetLanguageCodes).size;
    const chunks = Math.ceil(blocks.filter((b) => b.text?.trim()).length / 12) * targetCount;
    const contentTokens = blocks.reduce((sum, block) => sum + estimateTextTokens(block.text ?? ''), 0) * targetCount;
    const estimatedInputTokens = contentTokens + chunks * 350;
    const estimatedOutputTokens = Math.ceil(contentTokens * 0.9);
    const model = provider.models[0];
    const pricingKnown = Boolean(model && (model.costPerMillionInput > 0 || model.costPerMillionOutput > 0));
    const estimatedCostUsd = pricingKnown && model
      ? (estimatedInputTokens * model.costPerMillionInput + estimatedOutputTokens * model.costPerMillionOutput) / 1_000_000
      : null;

    return {
      provider: provider.code,
      model: model?.code ?? 'default',
      configured: isConfigured(provider.code),
      isFreeTier: freeCodes().includes(provider.code),
      estimatedBlocks: blocks.length * targetCount,
      chunks,
      estimatedInputTokens,
      estimatedOutputTokens,
      estimatedCostUsd,
      pricingKnown,
      note: pricingKnown
        ? 'Heuristic estimate from block lengths; final usage is recorded per provider call.'
        : 'No catalog price is configured for this model, so no cost figure is claimed.',
    };
  }

  async usage(query: { documentId?: string }, user: AuthUser): Promise<AiUsageDto> {
    const where: Prisma.AiCallMetricWhereInput = {};
    if (query.documentId) {
      await this.access.assert(user, query.documentId, 'read');
      where.documentId = query.documentId;
    } else if (user.role !== 'ADMIN') {
      where.userId = user.id;
    }
    const metrics = await this.prisma.aiCallMetric.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 1000,
    });
    const calls = metrics.length;
    const failures = metrics.filter((metric) => metric.status === 'FAILURE').length;
    const avg = (values: number[]) => values.length ? Math.round(values.reduce((a, b) => a + b, 0) / values.length) : 0;
    const byProvider = new Map<string, { provider: string; calls: number; failures: number; tokens: number; estimatedCostUsd: number }>();
    for (const metric of metrics) {
      const row = byProvider.get(metric.provider) ?? { provider: metric.provider, calls: 0, failures: 0, tokens: 0, estimatedCostUsd: 0 };
      row.calls += 1;
      if (metric.status === 'FAILURE') row.failures += 1;
      row.tokens += metric.inputTokens + metric.outputTokens;
      if (metric.pricingKnown) row.estimatedCostUsd += metric.estimatedCostUsd;
      byProvider.set(metric.provider, row);
    }
    return {
      calls,
      failures,
      failureRate: calls ? Number((failures / calls).toFixed(3)) : 0,
      avgDurationMs: avg(metrics.map((metric) => metric.durationMs)),
      avgQueueWaitMs: avg(metrics.flatMap((metric) => metric.queueWaitMs === null ? [] : [metric.queueWaitMs])),
      totalInputTokens: metrics.reduce((sum, metric) => sum + metric.inputTokens, 0),
      totalOutputTokens: metrics.reduce((sum, metric) => sum + metric.outputTokens, 0),
      estimatedCostUsd: Number(metrics.filter((m) => m.pricingKnown).reduce((sum, m) => sum + m.estimatedCostUsd, 0).toFixed(6)),
      pricingKnown: metrics.some((metric) => metric.pricingKnown),
      byProvider: [...byProvider.values()].sort((a, b) => b.calls - a.calls),
      recent: metrics.slice(0, 10).map((metric) => ({
        id: metric.id,
        correlationId: metric.correlationId,
        provider: metric.provider,
        model: metric.model,
        status: metric.status,
        durationMs: metric.durationMs,
        queueWaitMs: metric.queueWaitMs,
        estimatedCostUsd: metric.pricingKnown ? metric.estimatedCostUsd : 0,
        createdAt: metric.createdAt,
      })),
    };
  }
}
