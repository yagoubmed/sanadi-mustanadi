import { Injectable } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';

export interface CreditPayee {
  id: string;
  email: string;
  displayName: string;
}

interface CreditInput {
  sourceType: 'TRANSLATION_APPROVAL' | 'CORRECTION_ACCEPTED';
  sourceId: string;
  payee: CreditPayee;
  sourceLanguageId: string;
  targetLanguageId: string;
  sourceLanguageCode: string;
  targetLanguageCode: string;
  /** Explicit count for seeds, legacy callers and translation hooks. */
  sourceWords?: number;
  /** Fallback for legacy callers that only have the raw source text. */
  sourceText?: string | null;
  translationId?: string;
  translationVersionId?: string;
  documentId?: string;
  /** Approvals pay the full configured rate; accepted corrections pay its factor. */
  useCorrectionFactor?: boolean;
}

/** Money is kept to four decimals so a quarter of a cent is not silently lost. */
function roundMoney(value: number): number {
  return Math.round(value * 10000) / 10000;
}

export function countWords(text: string | null | undefined): number {
  return text ? text.split(/\s+/).filter(Boolean).length : 0;
}

/** Charges `usdPerWords` for every `wordBase` source words, then applies the factor. */
export function calculateCreditAmount(
  sourceWords: number,
  usdPerWords: number,
  wordBase: number,
  factor: number,
): number {
  return roundMoney((sourceWords / Math.max(1, wordBase)) * usdPerWords * factor);
}

@Injectable()
export class CreditsService {
  constructor(private readonly prisma: PrismaService) {}

  async resolveRate(sourceLanguageId: string, targetLanguageId: string) {
    const configured = await this.prisma.translationCreditRate.findFirst({
      where: { sourceLanguageId, targetLanguageId, isActive: true },
    });
    return {
      rateId: configured?.id ?? null,
      rateSource: configured ? 'configured' : 'default',
      usdPerWords: configured?.usdPerWords ?? 1,
      wordBase: configured?.wordBase ?? 100,
      correctionFactor: configured?.correctionFactor ?? 0.25,
    };
  }

  /**
   * Every event is keyed by (sourceType, sourceId), so re-evaluating an approval
   * or re-accepting a correction can never pay twice.
   */
  async record(input: CreditInput) {
    const rate = await this.resolveRate(input.sourceLanguageId, input.targetLanguageId);
    const factor = input.useCorrectionFactor ? rate.correctionFactor : 1;
    const words = Math.max(0, Math.floor(input.sourceWords ?? countWords(input.sourceText)));
    const amountUsd = calculateCreditAmount(words, rate.usdPerWords, rate.wordBase, factor);
    return this.prisma.translationCreditEntry.upsert({
      where: {
        sourceType_sourceId: { sourceType: input.sourceType, sourceId: input.sourceId },
      },
      create: {
        payeeId: input.payee.id,
        payeeName: input.payee.displayName,
        payeeEmail: input.payee.email,
        sourceType: input.sourceType,
        sourceId: input.sourceId,
        translationId: input.translationId,
        translationVersionId: input.translationVersionId,
        documentId: input.documentId,
        sourceLanguageCode: input.sourceLanguageCode,
        targetLanguageCode: input.targetLanguageCode,
        sourceWords: words,
        usdPerWords: rate.usdPerWords,
        wordBase: rate.wordBase,
        rateId: rate.rateId,
        rateSource: rate.rateSource,
        factor,
        amountUsd,
      },
      update: {},
    });
  }

  async balance(userId: string) {
    const [outstanding, settled] = await this.prisma.$transaction([
      this.prisma.translationCreditEntry.aggregate({
        where: { payeeId: userId, status: 'OUTSTANDING' },
        _sum: { amountUsd: true },
        _count: true,
      }),
      this.prisma.translationCreditEntry.aggregate({
        where: { payeeId: userId, status: 'SETTLED' },
        _sum: { amountUsd: true },
        _count: true,
      }),
    ]);
    const outstandingUsd = roundMoney(outstanding._sum.amountUsd ?? 0);
    const settledUsd = roundMoney(settled._sum.amountUsd ?? 0);
    return {
      outstandingUsd,
      settledUsd,
      earnedUsd: roundMoney(outstandingUsd + settledUsd),
      outstandingCount: outstanding._count,
      settledCount: settled._count,
    };
  }

  async entries(userId: string, page: number, pageSize: number, status?: 'OUTSTANDING' | 'SETTLED') {
    const safePage = Math.max(1, Math.floor(page) || 1);
    const safeSize = Math.min(100, Math.max(1, Math.floor(pageSize) || 20));
    const where = { payeeId: userId, ...(status ? { status } : {}) };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.translationCreditEntry.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (safePage - 1) * safeSize,
        take: safeSize,
      }),
      this.prisma.translationCreditEntry.count({ where }),
    ]);
    return { items, total };
  }

  async rates() {
    return this.prisma.translationCreditRate.findMany({
      where: { isActive: true },
      include: { sourceLanguage: { select: { code: true } }, targetLanguage: { select: { code: true } } },
      orderBy: [{ sourceLanguage: { code: 'asc' } }, { targetLanguage: { code: 'asc' } }],
    });
  }
}
