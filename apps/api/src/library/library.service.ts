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

    // Each filter is ANDed independently. A text query must still be combined
    // with the selected language/category instead of overwriting the text OR.
    const filters: Prisma.DocumentWhereInput[] = [];
    if (q) {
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
      // Selecting a language shows originals in that language as well as
      // documents published with a translation into it.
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

    const [items, total] = await this.prisma.$transaction([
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
          _count: { select: { downloadHistory: true, readingHistory: true } },
        },
        orderBy,
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.document.count({ where }),
    ]);
    const itemsWithPreview = await Promise.all(items.map(async (doc) => {
      const withCover = await this.withCoverUrl(doc);
      const preview = this.pairedPreview({
        translations: (doc.translations ?? []).map((translation) => ({
          translatedText: translation.currentVersion?.translatedText ?? null,
          sourceText: translation.sourceBlock?.text ?? null,
          languageCode: translation.targetLanguage.code,
        })),
      });
      const { translations, ...rest } = withCover;
      void translations;
      return { ...rest, preview };
    }));
    return { items: itemsWithPreview, total, page, pageSize };
  }

  async featured(user: AuthUser | undefined) {
    const result = await this.search({ sort: 'rating', pageSize: 8 }, user);
    return result.items;
  }

  async toggleBookmark(documentId: string, user: AuthUser) {
    await this.access.assert(user, documentId, 'read');
    const existing = await this.prisma.bookmark.findUnique({
      where: { userId_documentId: { userId: user.id, documentId } },
    });
    if (existing) {
      await this.prisma.bookmark.delete({ where: { id: existing.id } });
      return { bookmarked: false };
    }
    await this.prisma.bookmark.create({ data: { userId: user.id, documentId } });
    return { bookmarked: true };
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
