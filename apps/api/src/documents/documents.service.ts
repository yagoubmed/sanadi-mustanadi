import { createHash, randomUUID } from 'node:crypto';
import { Injectable, BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';
import { StorageService } from '../common/storage.service';
import { QueueService } from '../common/queue.service';
import { VirusScanService } from '../common/virus-scan.service';
import { DocumentAccessService } from '../common/document-access.service';
import { AuditService } from '../common/audit.service';
import { VisualReviewService, type VisualReviewInput } from './visual-review.service';
import { AuthUser } from '../common/current-user.decorator';
import {
  ACCEPTED_EXTENSIONS, JOB, MAX_UPLOAD_BYTES, PERMISSIONS, QUEUES,
  buildTranslationCredit, metadataSchema, type TranslationAttribution,
} from '@sanadi/shared';
import { Prisma, Visibility } from '@prisma/client';

export interface UploadInput {
  file: Express.Multer.File;
  cover?: Express.Multer.File;
  metadata: Record<string, unknown>;
  user: AuthUser;
}

const MAX_COVER_BYTES = 5 * 1024 * 1024;

/** Only raster covers with a matching magic signature are accepted (no SVG/HTML). */
function coverImageExtension(file: Express.Multer.File): string {
  if (file.size === 0 || file.size > MAX_COVER_BYTES) {
    throw new BadRequestException('Cover image must be non-empty and at most 5 MB');
  }
  const ext = `.${file.originalname.split('.').pop()?.toLowerCase() ?? ''}`;
  const buffer = file.buffer;
  const isPng = ext === '.png' && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const isJpeg = ['.jpg', '.jpeg'].includes(ext) && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  const isWebp = ext === '.webp' && buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP';
  if (!isPng && !isJpeg && !isWebp) {
    throw new BadRequestException('Cover must be a valid JPEG, PNG or WebP image');
  }
  return ext;
}

@Injectable()
export class DocumentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly queues: QueueService,
    private readonly access: DocumentAccessService,
    private readonly audit: AuditService,
    private readonly visualReview: VisualReviewService,
    private readonly virusScan: VirusScanService,
  ) {}

  async upload(input: UploadInput) {
    const { file, user } = input;
    if (!file) throw new BadRequestException('A file is required');
    const ext = `.${file.originalname.split('.').pop()?.toLowerCase() ?? ''}`;
    if (!ACCEPTED_EXTENSIONS.includes(ext as never)) {
      throw new BadRequestException(`Unsupported file extension ${ext}. Accepted: ${ACCEPTED_EXTENSIONS.join(', ')}`);
    }
    if (file.size > MAX_UPLOAD_BYTES) throw new BadRequestException('File exceeds maximum upload size');
    if (file.size === 0) throw new BadRequestException('Empty file');
    // Validate the cover before any object is stored so a bad image cannot leave
    // an orphaned original behind.
    const coverExt = input.cover ? coverImageExtension(input.cover) : null;

    let meta: ReturnType<typeof metadataSchema.parse>;
    try {
      meta = metadataSchema.parse(input.metadata);
    } catch (error) {
      // The shared package and API can load different Zod module instances, so
      // detect validation errors by shape instead of relying on instanceof.
      const validationError = error as { name?: string; issues?: { path: (string | number)[]; message: string }[] };
      if (validationError?.name === 'ZodError' && Array.isArray(validationError.issues)) {
        const details = validationError.issues
          .map((issue) => `${issue.path.join('.') || 'metadata'}: ${issue.message}`)
          .join('; ');
        throw new BadRequestException(`Invalid upload metadata: ${details}`);
      }
      throw error;
    }
    const language = await this.prisma.language.findUnique({ where: { code: meta.originalLanguageCode } });
    if (!language) throw new BadRequestException(`Unknown source language: ${meta.originalLanguageCode}`);

    const category = meta.categorySlug
      ? await this.prisma.documentCategory.findUnique({ where: { slug: meta.categorySlug } })
      : null;

    const contentHash = createHash('sha256').update(file.buffer).digest('hex');
    const duplicate = await this.prisma.document.findFirst({
      where: { ownerId: user.id, contentHash },
      select: { id: true, title: true },
    });
    if (duplicate) {
      throw new ConflictException(`This file was already uploaded as "${duplicate.title}" (${duplicate.id}). Delete it before uploading the same content again.`);
    }

    // Scan the uploaded file for viruses before storing it
    await this.virusScan.scanBuffer(file.buffer, file.originalname);

    const key = this.storage.buildKey('originals', file.originalname);
    await this.storage.putObject(key, file.buffer, file.mimetype || 'application/octet-stream');

    const coverKey = input.cover && coverExt
      ? this.storage.buildKey('covers', input.cover.originalname)
      : null;
    if (input.cover && coverKey) {
      const contentType = input.cover.mimetype
        || (coverExt === '.png' ? 'image/png' : coverExt === '.webp' ? 'image/webp' : 'image/jpeg');
      await this.storage.putObject(coverKey, input.cover.buffer, contentType);
    }

    const document = await this.prisma.document.create({
      data: {
        ownerId: user.id,
        categoryId: category?.id,
        originalLanguageId: language.id,
        copyrightLicenseId: meta.copyrightLicenseId || null,
        title: meta.title,
        subtitle: meta.subtitle,
        authorName: meta.authorName,
        description: meta.description,
        keywords: meta.keywords,
        publicationYear: meta.publicationYear,
        originalFilename: file.originalname,
        mimeType: file.mimetype || 'application/octet-stream',
        fileSize: file.size,
        contentHash,
        storageKey: key,
        coverStorageKey: coverKey,
        copyrightStatus: meta.copyrightStatus,
        visibility: meta.visibility,
        allowOnlineRead: meta.allowOnlineRead,
        allowDownloadOriginal: meta.allowDownloadOriginal,
        allowDownloadTranslations: meta.allowDownloadTranslations,
        allowAiTranslation: meta.allowAiTranslation,
        allowCommunityCorrections: meta.allowCommunityCorrections,
        allowPublicTmReuse: meta.allowPublicTmReuse,
        allowSharing: meta.allowSharing,
        status: 'EXTRACTING',
        versions: {
          create: { versionNumber: 1, storageKey: key, isCurrent: true, changeNote: 'Initial upload' },
        },
      },
      include: { versions: true },
    });

    const correlationId = randomUUID();
    await this.queues.enqueue(QUEUES.EXTRACT, JOB.EXTRACT_DOCUMENT, {
      documentId: document.id,
      storageKey: key,
      extension: ext,
      correlationId,
      userId: user.id,
    });

    await this.audit.log({
      actorId: user.id,
      action: 'DOCUMENT_UPLOAD',
      entityType: 'Document',
      entityId: document.id,
      metadata: { filename: file.originalname, size: file.size, contentHash, correlationId, hasCover: Boolean(coverKey) },
    });

    return this.getById(document.id, user);
  }

  private async coverUrl(doc: { coverStorageKey: string | null; originalFilename: string }): Promise<string | null> {
    if (!doc.coverStorageKey) return null;
    return this.storage.presignedGetUrl(doc.coverStorageKey, doc.originalFilename, undefined, 'inline');
  }

  async list(user: AuthUser | undefined, query: { mine?: boolean; visibility?: string; page?: number; pageSize?: number }) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const where: Prisma.DocumentWhereInput = {};

    if (query.mine) {
      if (!user) throw new ForbiddenException('Authentication required');
      where.ownerId = user.id;
    } else if (user?.role !== 'ADMIN') {
      where.OR = [
        { visibility: Visibility.PUBLIC, underCopyrightReview: false },
        ...(user ? [{ ownerId: user.id }] : []),
        ...(user ? [{ permissions: { some: { userId: user.id, canRead: true } } }] : []),
      ];
    }

    if (query.visibility) where.visibility = query.visibility as Visibility;

    const [items, total] = await this.prisma.$transaction([
      this.prisma.document.findMany({
        where,
        include: {
          originalLanguage: true,
          category: true,
          owner: { select: { id: true, displayName: true } },
          languages: { where: { isPublished: true }, include: { language: true } },
          _count: { select: { downloadHistory: true, readingHistory: true, translations: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.document.count({ where }),
    ]);
    // `manage` is granted only to the owner or an admin (DocumentAccessService.can).
    return {
      items: await Promise.all(items.map(async (doc) => ({
        ...doc,
        canManage: Boolean(user && (user.role === 'ADMIN' || doc.ownerId === user.id)),
        coverUrl: await this.coverUrl(doc),
      }))),
      total, page, pageSize,
    };
  }

  async getById(id: string, user: AuthUser | undefined) {
    const doc = await this.prisma.document.findUnique({
      where: { id },
      include: {
        originalLanguage: true,
        category: true,
        owner: { select: { id: true, displayName: true } },
        copyrightLicense: true,
        versions: { orderBy: { versionNumber: 'desc' }, take: 5 },
        languages: { include: { language: true } },
        visualElements: { orderBy: { createdAt: 'asc' } },
        _count: { select: { downloadHistory: true, readingHistory: true, translations: true, blocks: true, bookmarks: true } },
      },
    });
    if (!doc) throw new NotFoundException('Document not found');
    if (!(await this.access.can(user, doc, 'read'))) throw new ForbiddenException('Document is not available');
    const manualRequests = await this.prisma.manualTranslationRequest.findMany({
      where: { documentId: id },
      select: { status: true, targetLanguage: { select: { code: true } } },
    });
    const bookmarkedByMe = user?.id
      ? Boolean(await this.prisma.bookmark.findUnique({ where: { userId_documentId: { userId: user.id, documentId: id } }, select: { id: true } }))
      : false;
    return {
      ...doc,
      manualRequests: manualRequests.map((request) => ({
        targetLanguageCode: request.targetLanguage.code,
        status: request.status,
      })),
      canManage: await this.access.can(user, doc, 'manage'),
      canTranslate: await this.access.can(user, doc, 'translate'),
      bookmarkCount: doc._count?.bookmarks ?? 0,
      bookmarkedByMe,
      coverUrl: await this.coverUrl(doc),
      visualElements: doc.visualElements.map((visual) => this.visualReview.sanitizeVisual(visual, user)),
    };
  }

  async update(id: string, user: AuthUser, patch: Record<string, unknown>) {
    const doc = await this.access.assert(user, id, 'manage');
    const allowed: Record<string, string> = {
      title: 'title', subtitle: 'subtitle', description: 'description', authorName: 'authorName',
      keywords: 'keywords', visibility: 'visibility', allowOnlineRead: 'allowOnlineRead',
      allowDownloadOriginal: 'allowDownloadOriginal', allowDownloadTranslations: 'allowDownloadTranslations',
      allowAiTranslation: 'allowAiTranslation', allowCommunityCorrections: 'allowCommunityCorrections',
      allowPublicTmReuse: 'allowPublicTmReuse', allowSharing: 'allowSharing',
    };
    const data: Prisma.DocumentUpdateInput = {};
    for (const [key, value] of Object.entries(patch)) {
      if (allowed[key]) (data as Record<string, unknown>)[allowed[key]] = value;
    }
    const updated = await this.prisma.document.update({ where: { id: doc.id }, data });
    await this.audit.log({ actorId: user.id, action: 'DOCUMENT_UPDATE', entityType: 'Document', entityId: id, metadata: patch });
    return updated;
  }

  async remove(id: string, user: AuthUser) {
    const doc = await this.access.assert(user, id, 'manage');
    const generatedFiles = await this.prisma.generatedFile.findMany({
      where: { documentId: doc.id },
      select: { storageKey: true },
    });
    await this.prisma.document.delete({ where: { id: doc.id } });
    const storageKeys = [doc.storageKey, doc.coverStorageKey, ...generatedFiles.map((file) => file.storageKey)]
      .filter((key): key is string => Boolean(key));
    await Promise.all(storageKeys.map((key) => this.storage.removeObject(key).catch(() => undefined)));
    await this.audit.log({ actorId: user.id, action: 'DOCUMENT_DELETE', entityType: 'Document', entityId: id });
    return { deleted: true };
  }

  async blocks(documentId: string, user: AuthUser | undefined, languageCode?: string) {
    await this.access.assert(user, documentId, 'read');
    const doc = await this.prisma.document.findUniqueOrThrow({ where: { id: documentId }, include: { versions: { where: { isCurrent: true }, take: 1 } } });
    const version = doc.versions[0];
    if (!version) throw new NotFoundException('No extracted version');

    const blocks = await this.prisma.contentBlock.findMany({
      where: { documentVersionId: version.id },
      orderBy: [{ path: 'asc' }, { orderIndex: 'asc' }],
    });

    const translations = languageCode
      ? await this.prisma.translation.findMany({
          where: { documentId, targetLanguage: { code: languageCode } },
          include: {
            targetLanguage: { select: { code: true } },
            currentVersion: {
              include: { createdBy: { select: { displayName: true, email: true } } },
            },
          },
        })
      : [];
    const visibleBlocks = blocks.map((block) => this.visualReview.sanitizeBlockMetadata(block, user));
    return {
      blocks: visibleBlocks,
      translations: translations.map((t) => {
        const version = t.currentVersion;
        const attribution: TranslationAttribution = {
          translatorName: (version?.metadata as Record<string, unknown> | null)?.translatorName as string | undefined
            ?? version?.createdBy?.displayName,
          translatorEmail: (version?.metadata as Record<string, unknown> | null)?.translatorEmail as string | undefined
            ?? version?.createdBy?.email,
          provider: version?.provider,
          model: version?.model,
          origin: version?.origin,
          basedOnTranslatorName: (version?.metadata as Record<string, unknown> | null)?.basedOnTranslatorName as string | undefined,
        };
        return {
          id: t.id,
          sourceBlockId: t.sourceBlockId,
          languageCode: t.targetLanguage.code,
          status: t.status,
          text: version?.translatedText ?? null,
          versionId: t.currentVersionId,
          averageScore: t.averageScore,
          translatorName: attribution.translatorName ?? attribution.translatorEmail ?? null,
          credit: version ? buildTranslationCredit(attribution) : null,
          provider: version?.provider ?? null,
          model: version?.model ?? null,
          origin: version?.origin ?? null,
        };
      }),
    };
  }

  async reviewVisual(documentId: string, visualId: string, user: AuthUser, input: VisualReviewInput) {
    return this.visualReview.review(documentId, visualId, user, input);
  }

  async visualUrl(documentId: string, visualId: string, user: AuthUser | undefined) {
    await this.access.assert(user, documentId, 'read');
    const visual = await this.prisma.visualElement.findFirst({ where: { id: visualId, documentId } });
    if (!visual) throw new NotFoundException('Visual element not found');
    const filename = visual.originalStorageKey.split('/').pop() || 'visual';
    const url = await this.storage.presignedGetUrl(visual.originalStorageKey, filename, undefined, 'inline');
    return { url, filename };
  }

  async setPermissions(documentId: string, user: AuthUser, body: {
    userId: string;
    canRead?: boolean;
    canDownloadOriginal?: boolean;
    canDownloadTranslations?: boolean;
    canTranslate?: boolean;
    canCorrect?: boolean;
  }) {
    const doc = await this.access.assert(user, documentId, 'manage');
    const grant = await this.prisma.documentPermission.upsert({
      where: { documentId_userId: { documentId: doc.id, userId: body.userId } },
      create: {
        documentId: doc.id,
        userId: body.userId,
        canRead: body.canRead ?? true,
        canDownloadOriginal: body.canDownloadOriginal ?? false,
        canDownloadTranslations: body.canDownloadTranslations ?? true,
        canTranslate: body.canTranslate ?? true,
        canCorrect: body.canCorrect ?? true,
      },
      update: {
        canRead: body.canRead,
        canDownloadOriginal: body.canDownloadOriginal,
        canDownloadTranslations: body.canDownloadTranslations,
        canTranslate: body.canTranslate,
        canCorrect: body.canCorrect,
      },
    });
    await this.audit.log({ actorId: user.id, action: 'DOCUMENT_PERMISSION_UPDATE', entityType: 'Document', entityId: doc.id, metadata: body as Record<string, unknown> });
    return grant;
  }

  async getPermissions(documentId: string, user: AuthUser) {
    await this.access.assert(user, documentId, 'manage');
    return this.prisma.documentPermission.findMany({ where: { documentId }, include: { user: { select: { id: true, email: true, displayName: true } } } });
  }

  async tasks(documentId: string, user: AuthUser | undefined) {
    await this.access.assert(user, documentId, 'read');
    return this.prisma.translationTask.findMany({
      where: { documentId },
      include: { targetLanguage: true, provider: true, model: true },
      orderBy: { createdAt: 'desc' },
    });
  }

  async requestTranslation(documentId: string, user: AuthUser, body: {
    targetLanguageCodes: string[];
    providerCode?: string;
    style: string;
    qualityLevel: string;
    useTerminology: boolean;
    useTranslationMemory: boolean;
    blockIds?: string[];
    idempotencyKey?: string;
  }) {
    const doc = await this.access.assert(user, documentId, 'translate');
    if (!doc.allowAiTranslation) throw new ForbiddenException('AI translation is disabled for this document');
    if (doc.status !== 'READY') throw new BadRequestException('Document is not ready for translation');
    if (!user.permissions.includes(PERMISSIONS.TRANSLATION_REQUEST)) {
      throw new ForbiddenException('Missing translation:request permission');
    }

    const provider = body.providerCode
      ? await this.prisma.aIProvider.findUnique({ where: { code: body.providerCode } })
      : await this.prisma.aIProvider.findFirst({ where: { isEnabled: true, code: process.env.AI_PROVIDER ?? 'dev-mock' } });
    if (!provider || !provider.isEnabled) throw new BadRequestException('AI provider unavailable');

    const results = [];
    const correlationId = randomUUID();
    for (const code of body.targetLanguageCodes) {
      const language = await this.prisma.language.findUnique({ where: { code } });
      if (!language?.isTargetEnabled) throw new BadRequestException(`Target language unavailable: ${code}`);
      const key = body.idempotencyKey ?? `${documentId}:${code}:${Date.now()}`;
      const existing = await this.prisma.translationTask.findUnique({ where: { idempotencyKey: key } });
      if (existing) {
        results.push(existing);
        continue;
      }
      // A second request for the same document/language must not enqueue a
      // duplicate AI run. Return the in-flight task, or the finished task when
      // it actually produced paragraph text.
      const active = await this.prisma.translationTask.findFirst({
        where: {
          documentId: doc.id,
          targetLanguageId: language.id,
          status: { in: ['QUEUED', 'RUNNING'] },
        },
        orderBy: { createdAt: 'desc' },
      });
      if (active) {
        results.push(active);
        continue;
      }
      const completed = await this.prisma.translationTask.findFirst({
        where: { documentId: doc.id, targetLanguageId: language.id, status: 'COMPLETED' },
        orderBy: { createdAt: 'desc' },
      });
      if (completed) {
        const translatedParagraphs = await this.prisma.translation.count({
          where: {
            documentId: doc.id,
            targetLanguageId: language.id,
            currentVersion: { is: { translatedText: { not: '' } } },
          },
        });
        if (translatedParagraphs > 0) {
          results.push(completed);
          continue;
        }
      }
      const task = await this.prisma.translationTask.create({
        data: {
          documentId: doc.id,
          targetLanguageId: language.id,
          requestedById: user.id,
          providerId: provider.id,
          style: body.style,
          qualityLevel: body.qualityLevel,
          useTerminology: body.useTerminology,
          useTranslationMemory: body.useTranslationMemory,
          idempotencyKey: key,
          correlationId,
          status: 'QUEUED',
        },
      });
      await this.queues.enqueue(QUEUES.TRANSLATE, JOB.TRANSLATE_BLOCKS, {
        taskId: task.id,
        correlationId,
        queuedAt: new Date().toISOString(),
        documentId: doc.id,
        targetLanguageCode: code,
        providerCode: provider.code,
        style: body.style,
        qualityLevel: body.qualityLevel,
        useTerminology: body.useTerminology,
        useTranslationMemory: body.useTranslationMemory,
        blockIds: body.blockIds,
      }, key);
      await this.prisma.documentLanguage.upsert({
        where: { documentId_languageId: { documentId: doc.id, languageId: language.id } },
        create: { documentId: doc.id, languageId: language.id, isPublished: false },
        update: {},
      });
      results.push(task);
    }
    return Promise.all(results.map((task) => this.prisma.translationTask.findUniqueOrThrow({
      where: { id: task.id },
      include: { targetLanguage: true, provider: true, model: true },
    })));
  }
}
