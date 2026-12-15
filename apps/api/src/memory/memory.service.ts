import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../common/prisma.service';
import { embedText, isSimulatedTranslation, normalizeText, vectorLiteral } from '@sanadi/shared';

interface MemoryRow {
  id: string;
  sourceText: string;
  translatedText: string;
  provider: string;
  model: string;
  qualityScore: number;
  reuseCount: number;
  context?: unknown;
  createdAt?: Date | string;
  sourceLanguage?: { code: string; nameEn?: string | null } | null;
  targetLanguage?: { code: string; nameEn?: string | null } | null;
  sourceBlock?: {
    document?: { id?: string; title?: string; allowPublicTmReuse?: boolean; underCopyrightReview?: boolean } | null;
  } | null;
  translationVersion?: {
    provider?: string;
    model?: string;
    origin?: string;
    approvedAt?: Date | string | null;
    createdBy?: { displayName?: string | null; email?: string | null } | null;
  } | null;
}

const memoryInclude = {
  sourceBlock: {
    include: {
      document: {
        select: { id: true, title: true, allowPublicTmReuse: true, underCopyrightReview: true },
      },
    },
  },
  sourceLanguage: { select: { code: true, nameEn: true } },
  targetLanguage: { select: { code: true, nameEn: true } },
  translationVersion: {
    select: {
      provider: true,
      model: true,
      origin: true,
      approvedAt: true,
      createdBy: { select: { displayName: true, email: true } },
    },
  },
} as const;

function tokenize(value: string): Set<string> {
  return new Set(normalizeText(value).split(' ').filter((token) => token.length > 2));
}

function similarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const token of a) if (b.has(token)) intersection += 1;
  return intersection / (a.size + b.size - intersection);
}

function bounded(value: number | undefined, min: number, max: number, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

function toEntry(row: MemoryRow) {
  const document = row.sourceBlock?.document;
  const creator = row.translationVersion?.createdBy;
  return {
    id: row.id,
    sourceText: row.sourceText,
    translatedText: row.translatedText,
    sourceLanguage: row.sourceLanguage?.code ?? null,
    targetLanguage: row.targetLanguage?.code ?? null,
    document: document?.id ? { id: document.id, title: document.title ?? null } : null,
    provider: row.provider || row.translationVersion?.provider || null,
    model: row.model || row.translationVersion?.model || null,
    translator: creator?.displayName || creator?.email || null,
    qualityScore: row.qualityScore,
    reuseCount: row.reuseCount,
    context: row.context ?? {},
    createdAt: row.createdAt ?? null,
    approvedAt: row.translationVersion?.approvedAt ?? null,
  };
}

@Injectable()
export class MemoryService {
  constructor(private readonly prisma: PrismaService) {}

  /** Only approved, real, public-reuse entries may be shown or reused. */
  private publicWhere(): Prisma.TranslationMemoryWhereInput {
    return {
      approvalStatus: 'APPROVED',
      qualityScore: { gte: 4 },
      provider: { not: 'dev-mock' },
      model: { not: 'mock-v1' },
      sourceBlock: {
        document: { allowPublicTmReuse: true, underCopyrightReview: false },
      },
    };
  }

  async search(query: {
    sourceText: string;
    sourceLanguage: string;
    targetLanguage: string;
    limit?: number;
    minScore?: number;
  }) {
    const sourceLang = await this.prisma.language.findUnique({ where: { code: query.sourceLanguage } });
    const targetLang = await this.prisma.language.findUnique({ where: { code: query.targetLanguage } });
    if (!sourceLang || !targetLang) return [];

    const normalized = normalizeText(query.sourceText);
    const tokens = tokenize(query.sourceText);
    const limit = bounded(query.limit, 1, 50, 10);
    const minScore = bounded(query.minScore === undefined ? undefined : Math.round(query.minScore * 100), 0, 100, 35) / 100;

    const { vector, provider } = await embedText(query.sourceText);
    const vectorRows = query.sourceText.trim()
      ? await this.prisma.$queryRaw<Array<{ id: string; score: number }>>`
          SELECT tm."id" AS id,
                  1 - (tm."embedding" <=> ${vectorLiteral(vector)}::vector) AS score
          FROM "TranslationMemory" tm
          JOIN "ContentBlock" cb ON cb."id" = tm."sourceBlockId"
          JOIN "Document" d ON d."id" = cb."documentId"
          WHERE tm."sourceLanguageId" = ${sourceLang.id}
            AND tm."targetLanguageId" = ${targetLang.id}
            AND tm."approvalStatus"::text = 'APPROVED'
            AND tm."qualityScore" >= 4
            AND tm."provider" <> 'dev-mock'
            AND tm."model" <> 'mock-v1'
            AND tm."embedding" IS NOT NULL
            AND d."allowPublicTmReuse" = true
            AND d."underCopyrightReview" = false
          ORDER BY tm."embedding" <=> ${vectorLiteral(vector)}::vector
          LIMIT ${Math.max(limit * 4, 40)}
        `
      : [];
    const vectorScores = new Map(
      vectorRows
        .filter((row) => Number(row.score) >= minScore)
        .map((row) => [row.id, Math.max(0, Number(row.score))]),
    );
    const vectorEntries = vectorScores.size
      ? (await this.prisma.translationMemory.findMany({
          where: { id: { in: [...vectorScores.keys()] } },
          include: memoryInclude,
        })).filter((entry) => !isSimulatedTranslation(entry))
      : [];

    const candidates = await this.prisma.translationMemory.findMany({
      where: {
        sourceLanguageId: sourceLang.id,
        targetLanguageId: targetLang.id,
        ...this.publicWhere(),
      },
      include: memoryInclude,
      orderBy: { reuseCount: 'desc' },
      take: 500,
    });

    const eligible = candidates.filter((entry) => !isSimulatedTranslation(entry));

    const lexicalResults = eligible.map((entry) => {
      const entryTokens = tokenize(entry.sourceText);
      const exact = entry.sourceText === query.sourceText;
      const normalizedMatch = entry.normalizedSourceText === normalized;
      const lexicalScore = exact ? 1 : normalizedMatch ? 0.99 : similarity(tokens, entryTokens);
      const vectorScore = vectorScores.get(entry.id);
      const useVector = vectorScore !== undefined && vectorScore > lexicalScore;
      return {
        ...toEntry(entry),
        matchType: exact ? 'EXACT' : normalizedMatch ? 'NORMALIZED' : useVector ? 'VECTOR' : 'LEXICAL',
        score: useVector ? vectorScore! : lexicalScore,
        vectorScore: vectorScore ?? null,
        embeddingProvider: vectorScore !== undefined ? provider : null,
      };
    });
    const lexicalIds = new Set(lexicalResults.map((entry) => entry.id));
    const vectorOnlyResults = vectorEntries
      .filter((entry) => !lexicalIds.has(entry.id))
      .map((entry) => ({
        ...toEntry(entry),
        matchType: 'VECTOR',
        score: vectorScores.get(entry.id)!,
        vectorScore: vectorScores.get(entry.id)!,
        embeddingProvider: provider,
      }));
    const results = [...lexicalResults, ...vectorOnlyResults]
      .filter((entry) => entry.score >= minScore)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);

    if (results.length > 0) {
      await this.prisma.translationMemory.updateMany({
        where: { id: { in: results.map((r) => r.id) } },
        data: { reuseCount: { increment: 1 } },
      });
    }
    return results;
  }

  /** Browse the actual entries that the page claims are reusable. */
  async entries(query: {
    sourceLanguage?: string;
    targetLanguage?: string;
    search?: string;
    page?: number;
    pageSize?: number;
    sort?: string;
  }) {
    const page = bounded(query.page, 1, 1000, 1);
    const pageSize = bounded(query.pageSize, 1, 50, 12);
    const where: Prisma.TranslationMemoryWhereInput = this.publicWhere();

    if (query.sourceLanguage) {
      const language = await this.prisma.language.findUnique({ where: { code: query.sourceLanguage } });
      if (!language) return { items: [], total: 0, page, pageSize };
      where.sourceLanguageId = language.id;
    }
    if (query.targetLanguage) {
      const language = await this.prisma.language.findUnique({ where: { code: query.targetLanguage } });
      if (!language) return { items: [], total: 0, page, pageSize };
      where.targetLanguageId = language.id;
    }
    const term = query.search?.trim();
    if (term) {
      where.OR = [
        { sourceText: { contains: term, mode: 'insensitive' } },
        { translatedText: { contains: term, mode: 'insensitive' } },
        { sourceBlock: { document: { title: { contains: term, mode: 'insensitive' } } } },
      ];
    }

    const orderBy: Prisma.TranslationMemoryOrderByWithRelationInput =
      query.sort === 'quality' ? { qualityScore: 'desc' }
      : query.sort === 'reuse' ? { reuseCount: 'desc' }
      : query.sort === 'oldest' ? { createdAt: 'asc' }
      : { createdAt: 'desc' };

    const [total, rows] = await this.prisma.$transaction([
      this.prisma.translationMemory.count({ where }),
      this.prisma.translationMemory.findMany({
        where,
        include: memoryInclude,
        orderBy,
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    return {
      items: rows.filter((row) => !isSimulatedTranslation(row)).map(toEntry),
      total,
      page,
      pageSize,
    };
  }

  async dashboard() {
    const where = this.publicWhere();
    const [total, approved, reusable, reuseSum, byLanguage, pairs, top] = await this.prisma.$transaction([
      this.prisma.translationMemory.count(),
      this.prisma.translationMemory.count({ where: { approvalStatus: 'APPROVED' } }),
      this.prisma.translationMemory.count({ where }),
      this.prisma.translationMemory.aggregate({ where, _sum: { reuseCount: true } }),
      this.prisma.translationMemory.groupBy({
        by: ['targetLanguageId'],
        where,
        _count: true,
        orderBy: { _count: { targetLanguageId: 'desc' } },
      }),
      this.prisma.translationMemory.groupBy({
        by: ['sourceLanguageId', 'targetLanguageId'],
        where,
        _count: true,
        orderBy: { targetLanguageId: 'asc' },
      }),
      this.prisma.translationMemory.findMany({
        where,
        include: memoryInclude,
        orderBy: { reuseCount: 'desc' },
        take: 10,
      }),
    ]);

    const ids = [
      ...byLanguage.map((row) => row.targetLanguageId),
      ...pairs.flatMap((row) => [row.sourceLanguageId, row.targetLanguageId]),
    ];
    const languages = await this.prisma.language.findMany({
      where: { id: { in: [...new Set(ids)] } },
      select: { id: true, code: true, nameEn: true },
    });
    const code = (id: string) => languages.find((language) => language.id === id)?.code ?? null;
    const languageName = (id: string) => languages.find((language) => language.id === id)?.nameEn ?? null;

    return {
      total,
      approved,
      reusable,
      totalReuse: reuseSum._sum.reuseCount ?? 0,
      byLanguage: byLanguage.map((row) => ({
        language: code(row.targetLanguageId),
        name: languageName(row.targetLanguageId),
        count: row._count,
      })),
      languagePairs: pairs.map((row) => ({
        sourceLanguage: code(row.sourceLanguageId),
        targetLanguage: code(row.targetLanguageId),
        count: row._count,
      })),
      top: top.filter((row) => !isSimulatedTranslation(row)).map(toEntry),
    };
  }
}
