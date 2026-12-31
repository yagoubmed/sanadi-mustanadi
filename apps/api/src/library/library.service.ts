import { Injectable } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';
import { AuthUser } from '../common/current-user.decorator';
import { searchSchema } from '@sanadi/shared';
import { Prisma, Visibility } from '@prisma/client';
import { DocumentAccessService } from '../common/document-access.service';
import { StorageService } from '../common/storage.service';

@Injectable()
export class LibraryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: DocumentAccessService,
    private readonly storage: StorageService,
  ) {}

  languages() {
    return this.prisma.language.findMany({ where: { isActive: true }, orderBy: { code: 'asc' } });
  }

  categories() {
    return this.prisma.documentCategory.findMany({ orderBy: { nameEn: 'asc' } });
  }

  private async withCoverUrl<T extends { coverStorageKey: string | null; originalFilename: string }>(doc: T) {
    const coverUrl = doc.coverStorageKey
      ? await this.storage.presignedGetUrl(doc.coverStorageKey, doc.originalFilename, undefined, 'inline')
      : null;
    return { ...doc, coverUrl };
  }

  /** One approved paragraph is enough to show an honest paired-language sample. */
  private pairedPreview(doc: {
    translations?: {
      translatedText: string | null;
      sourceText: string | null;
      languageCode: string;
    }[];
  }) {
    const approved = (doc.translations ?? []).find((item) => item.translatedText?.trim() && item.sourceText?.trim());
    return approved
      ? {
        languageCode: approved.languageCode,
        originalText: approved.sourceText,
        translatedText: approved.translatedText,
      }
      : null;
  }

  async search(query: Partial<ReturnType<typeof searchSchema['parse']>>, user: AuthUser | undefined) {
    const q = query.q?.trim();
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;

    const where: Prisma.DocumentWhereInput = {
      visibility: Visibility.PUBLIC,
      underCopyrightReview: false,
      status: 'READY',
      ...(user?.role === 'ADMIN' ? { visibility: undefined } : {}),
    };

    // Use PostgreSQL full-text search when a text query is provided,
    // falling back to ILIKE filters for non-PostgreSQL databases.
    const useFullText = Boolean(q) && process.env.DATABASE_URL?.includes('postgresql');

    const filters: Prisma.DocumentWhereInput[] = [];
    if (q && !useFullText) {
      filters.push({
        OR: [
          { title: { contains: q, mode: 'insensitive' } },
          { subtitle: { contains: q, mode: 'insensitive' } },
          { authorName: { contains: q, mode: 'insensitive' } },
          { description: { contains: q, mode: 'insensitive' } },
          { keywords: { hasSome: [q] } },
          { blocks: { some: { text: { contains: q, mode: 'insensitive' } } } },
          { originalLanguage: { nameAr: { contains: q, mode: 'insensitive' } } },
          { originalLanguage: { nameEn: { contains: q, mode: 'insensitive' } } },
          { originalLanguage: { nameFr: { contains: q, mode: 'insensitive' } } },
          { languages: { some: { isPublished: true, language: { nameAr: { contains: q, mode: 'insensitive' } } } } },
          { languages: { some: { isPublished: true, language: { nameEn: { contains: q, mode: 'insensitive' } } } } },
          { languages: { some: { isPublished: true, language: { nameFr: { contains: q, mode: 'insensitive' } } } } },
        ],
      });
    }
    if (query.category) filters.push({ category: { slug: query.category } });
    if (query.originalLanguage) filters.push({ originalLanguage: { code: query.originalLanguage } });
    if (query.translatedLanguage) {
      filters.push({
        OR: [
          { originalLanguage: { code: query.translatedLanguage } },
          { languages: { some: { isPublished: true, language: { code: query.translatedLanguage } } } },
        ],
      });
    }
    if (filters.length > 0) where.AND = filters;

    const orderBy: Prisma.DocumentOrderByWithRelationInput =
      query.sort === 'rating' ? { translations: { _count: 'desc' } }
      : query.sort === 'downloads' ? { downloadHistory: { _count: 'desc' } }
      : query.sort === 'readers' ? { readingHistory: { _count: 'desc' } }
      : query.sort === 'translated' ? { languages: { _count: 'desc' } }
      : { createdAt: 'desc' };

    let items: any[];
    let total: number;

    if (useFullText && q) {
      // Build WHERE clause for non-text filters
      const nonTextFilters: string[] = [];
      const filterParams: unknown[] = [];
      let paramIndex = 1;

      let categoryJoin = '';
      if (query.category) {
        categoryJoin = `INNER JOIN "DocumentCategory" dc ON d."categoryId" = dc.id AND dc.slug = $${paramIndex++}`;
        filterParams.push(query.category);
      }
      if (query.originalLanguage) {
        nonTextFilters.push(`d."originalLanguageId" = (SELECT id FROM "Language" WHERE code = $${paramIndex++} LIMIT 1)`);
        filterParams.push(query.originalLanguage);
      }

      const orderBySql =
        query.sort === 'rating' ? 'COALESCE((SELECT avg(r."overallScore") FROM "TranslationReview" r JOIN "TranslationVersion" tv ON r."translationVersionId" = tv.id JOIN "Translation" t ON tv."translationId" = t.id WHERE t."documentId" = d.id), 0) DESC'
        : query.sort === 'downloads' ? '(SELECT count(*) FROM "DownloadHistory" dh WHERE dh."documentId" = d.id) DESC'
        : query.sort === 'readers' ? '(SELECT count(*) FROM "ReadingHistory" rh WHERE rh."documentId" = d.id) DESC'
        : query.sort === 'translated' ? '(SELECT count(*) FROM "DocumentLanguage" dl WHERE dl."documentId" = d.id AND dl."isPublished" = true) DESC'
        : 'd."createdAt" DESC';

      const qParamIndex = paramIndex++;
      const limitParamIndex = paramIndex++;
      const offsetParamIndex = paramIndex++;

      const searchQuery = `
        WITH filtered AS (
          SELECT d.id
          FROM "Document" d
          ${categoryJoin}
          WHERE d."visibility" = 'PUBLIC'
            AND d."underCopyrightReview" = false
            AND d.status = 'READY'
            ${nonTextFilters.length ? 'AND ' + nonTextFilters.join(' AND ') : ''}
            AND to_tsvector('english', coalesce(d.title, '') || ' ' || coalesce(d.subtitle, '') || ' ' || coalesce(d.description, ''))
              @@ plainto_tsquery('english', $${qParamIndex}::text)
        ),
        ranked AS (
          SELECT d.*, ts_rank_cd(
            to_tsvector('english', coalesce(d.title, '') || ' ' || coalesce(d.subtitle, '') || ' ' || coalesce(d.description, '')),
            plainto_tsquery('english', $${qParamIndex}::text)
          ) AS rank
          FROM "Document" d
          WHERE d.id IN (SELECT id FROM filtered)
        )
        SELECT d.*, r.rank
        FROM ranked r
        INNER JOIN "Document" d ON d.id = r.id
        ORDER BY r.rank DESC, ${orderBySql.split(' DESC')[0]} DESC, d."createdAt" DESC
        LIMIT $${limitParamIndex}::int OFFSET $${offsetParamIndex}::int
      `;

      const countQuery = `
        SELECT count(*) FROM (
          SELECT d.id
          FROM "Document" d
          ${categoryJoin}
          WHERE d."visibility" = 'PUBLIC'
            AND d."underCopyrightReview" = false
            AND d.status = 'READY'
            ${nonTextFilters.length ? 'AND ' + nonTextFilters.join(' AND ') : ''}
            AND to_tsvector('english', coalesce(d.title, '') || ' ' || coalesce(d.subtitle, '') || ' ' || coalesce(d.description, ''))
              @@ plainto_tsquery('english', $${qParamIndex}::text)
        ) ft
      `;

      const searchParams = [...filterParams, q, pageSize, (page - 1) * pageSize];
      const countParams = [...filterParams, q];

      items = await this.prisma.$queryRawUnsafe(searchQuery, ...searchParams);
      const countResult = await this.prisma.$queryRawUnsafe(countQuery, ...countParams);
      total = Number((countResult as any[])?.[0]?.count ?? 0);

      // Fetch full document details with includes for the returned IDs
      const docIds = items.map((item) => item.id);
      if (docIds.length > 0) {
        const fullDocs = await this.prisma.document.findMany({
          where: { id: { in: docIds } },
          include: {
            originalLanguage: true,
            category: true,
            owner: { select: { displayName: true } },
            languages: { where: { isPublished: true }, include: { language: true } },
            publications: {
              where: { status: 'PUBLISHED' },
              select: {
                id: true,
                languageId: true,
                isOriginal: true,
                access: true,
                priceCents: true,
                currency: true,
                title: true,
                language: { select: { code: true, nameAr: true, nameEn: true, nameFr: true } },
              },
            },
            translations: {
              where: { status: 'APPROVED' },
              take: 3,
              orderBy: { sourceBlock: { orderIndex: 'asc' } },
              select: {
                currentVersion: { select: { translatedText: true } },
                sourceBlock: { select: { text: true } },
                targetLanguage: { select: { code: true } },
              },
            },
            _count: { select: { downloadHistory: true, readingHistory: true, bookmarks: true } },
          },
        });
        // Reorder to match search rank order
        const idOrder = docIds;
        items = fullDocs.sort((a, b) => idOrder.indexOf(a.id) - idOrder.indexOf(b.id));
      } else {
        items = [];
      }
    } else {
      [items, total] = await this.prisma.$transaction([
        this.prisma.document.findMany({
          where,
          include: {
            originalLanguage: true,
            category: true,
            owner: { select: { displayName: true } },
            languages: { where: { isPublished: true }, include: { language: true } },
            publications: {
              where: { status: 'PUBLISHED' },
              select: {
                id: true,
                languageId: true,
                isOriginal: true,
                access: true,
                priceCents: true,
                currency: true,
                title: true,
                language: { select: { code: true, nameAr: true, nameEn: true, nameFr: true } },
              },
            },
            translations: {
              where: { status: 'APPROVED' },
              take: 3,
              orderBy: { sourceBlock: { orderIndex: 'asc' } },
              select: {
                currentVersion: { select: { translatedText: true } },
                sourceBlock: { select: { text: true } },
                targetLanguage: { select: { code: true } },
              },
            },
            _count: { select: { downloadHistory: true, readingHistory: true, bookmarks: true } },
          },
          orderBy,
          skip: (page - 1) * pageSize,
          take: pageSize,
        }),
        this.prisma.document.count({ where }),
      ]);
    }
    const bookmarkedIds = new Set<string>();
    if (user?.id && items.length > 0) {
      const mine = await this.prisma.bookmark.findMany({
        where: { userId: user.id, documentId: { in: items.map((d: { id: string }) => d.id) } },
        select: { documentId: true },
      });
      for (const b of mine) bookmarkedIds.add(b.documentId);
    }
    const itemsWithPreview = await Promise.all(items.map(async (doc) => {
      const withCover = await this.withCoverUrl(doc);
      const preview = this.pairedPreview({
        translations: (doc.translations ?? []).map((translation: { currentVersion?: { translatedText: string | null } | null; sourceBlock?: { text: string | null } | null; targetLanguage: { code: string } }) => ({
          translatedText: translation.currentVersion?.translatedText ?? null,
          sourceText: translation.sourceBlock?.text ?? null,
          languageCode: translation.targetLanguage.code,
        })),
      });
      const { translations, ...rest } = withCover as any;
      void translations;
      return {
        ...rest,
        preview,
        bookmarkCount: doc._count?.bookmarks ?? 0,
        bookmarkedByMe: bookmarkedIds.has(doc.id),
      };
    }));
    return { items: itemsWithPreview, total, page, pageSize };
  }

  async featured(user: AuthUser | undefined) {
    const result = await this.search({ sort: 'rating', pageSize: 8 }, user);
    return result.items;
  }

  async toggleBookmark(documentId: string, user: AuthUser) {
    const doc = await this.access.assert(user, documentId, 'read');
    // Favorites are a signal from other users; the document owner cannot bookmark their own document.
    if (doc.ownerId === user.id) {
      return { bookmarked: false, bookmarkCount: await this.prisma.bookmark.count({ where: { documentId } }), ownDocument: true };
    }
    const existing = await this.prisma.bookmark.findUnique({
      where: { userId_documentId: { userId: user.id, documentId } },
    });
    if (existing) {
      await this.prisma.bookmark.delete({ where: { id: existing.id } });
    } else {
      await this.prisma.bookmark.create({ data: { userId: user.id, documentId } });
    }
    const bookmarkCount = await this.prisma.bookmark.count({ where: { documentId } });
    return { bookmarked: !existing, bookmarkCount };
  }

  bookmarks(user: AuthUser) {
    return this.prisma.bookmark.findMany({
      where: { userId: user.id },
      include: { document: { include: { originalLanguage: true, category: true } } },
      orderBy: { createdAt: 'desc' },
    });
  }

  async recordReading(documentId: string, user: AuthUser | undefined, languageCode?: string, progress = 0, lastBlockId?: string) {
    await this.access.assert(user, documentId, 'read');
    const language = languageCode
      ? await this.prisma.language.findUnique({ where: { code: languageCode } })
      : null;
    return this.prisma.readingHistory.create({
      data: {
        userId: user?.id ?? null,
        documentId,
        languageId: language?.id,
        progress,
        lastBlockId,
      },
    });
  }

  history(user: AuthUser) {
    return this.prisma.readingHistory.findMany({
      where: { userId: user.id },
      include: { document: { include: { originalLanguage: true } } },
      orderBy: { updatedAt: 'desc' },
      take: 100,
    });
  }
}
