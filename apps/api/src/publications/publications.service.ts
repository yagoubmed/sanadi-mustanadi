import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { PublicationCreateInput, PublicationUpdateInput, JOB, QUEUES, exportRendererVersion } from '@sanadi/shared';
import { PrismaService } from '../common/prisma.service';
import { StorageService } from '../common/storage.service';
import { QueueService } from '../common/queue.service';
import { DocumentAccessService } from '../common/document-access.service';
import { AuditService } from '../common/audit.service';
import { AuthUser } from '../common/current-user.decorator';
import { VirusScanService } from '../common/virus-scan.service';

const publicationInclude = {
  language: true,
  generatedFile: true,
  document: {
    select: {
      id: true,
      title: true,
      authorName: true,
      ownerId: true,
      coverStorageKey: true,
      originalFilename: true,
      originalLanguageId: true,
      status: true,
    },
  },
} satisfies Prisma.DocumentPublicationInclude;

type PublicationRow = Prisma.DocumentPublicationGetPayload<{ include: typeof publicationInclude }>;

export interface PurchaseSummary {
  id: string;
  status: string;
  amountCents: number;
  currency: string;
  createdAt: Date;
  confirmedAt: Date | null;
}

@Injectable()
export class PublicationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly queues: QueueService,
    private readonly access: DocumentAccessService,
    private readonly audit: AuditService,
    private readonly virusScan: VirusScanService,
  ) {}

  private findRow(id: string): Promise<PublicationRow | null> {
    return this.prisma.documentPublication.findUnique({
      where: { id },
      include: publicationInclude,
    });
  }

  private async coverUrl(pub: PublicationRow): Promise<string | null> {
    if (!pub.document.coverStorageKey) return null;
    return this.storage.presignedGetUrl(
      pub.document.coverStorageKey,
      pub.document.originalFilename,
      undefined,
      'inline',
    );
  }

  private isManager(user: AuthUser | undefined, pub: PublicationRow): boolean {
    return Boolean(user && (user.role === 'ADMIN' || pub.document.ownerId === user.id));
  }

  private purchaseSummary(purchase: {
    id: string;
    status: string;
    amountCents: number;
    currency: string;
    createdAt: Date;
    confirmedAt: Date | null;
  } | null): PurchaseSummary | null {
    if (!purchase) return null;
    return {
      id: purchase.id,
      status: purchase.status,
      amountCents: purchase.amountCents,
      currency: purchase.currency,
      createdAt: purchase.createdAt,
      confirmedAt: purchase.confirmedAt,
    };
  }

  private async shape(
    pub: PublicationRow,
    user?: AuthUser,
    purchase: PurchaseSummary | null = null,
  ) {
    const canManage = this.isManager(user, pub);
    return {
      id: pub.id,
      documentId: pub.documentId,
      title: pub.title,
      summary: pub.summary,
      isOriginal: pub.isOriginal,
      access: pub.access,
      priceCents: pub.priceCents,
      currency: pub.currency,
      status: pub.status,
      publishedAt: pub.publishedAt,
      salesCount: pub.salesCount,
      grossCents: pub.grossCents,
      errorMessage: pub.errorMessage,
      language: {
        code: pub.language.code,
        nameAr: pub.language.nameAr,
        nameEn: pub.language.nameEn,
        nameFr: pub.language.nameFr,
        direction: pub.language.direction,
      },
      document: {
        id: pub.document.id,
        title: pub.document.title,
        authorName: pub.document.authorName,
        coverUrl: await this.coverUrl(pub),
      },
      canManage,
      hasAccess: canManage || (pub.status === 'PUBLISHED' && (
        pub.access === 'FREE' || purchase?.status === 'PAID'
      )),
      contentReady: Boolean(pub.generatedFileId && pub.status === 'PUBLISHED'),
      purchase,
    };
  }

  private async currentPurchase(publicationId: string, user?: AuthUser) {
    if (!user) return null;
    return this.prisma.documentPurchase.findUnique({
      where: { publicationId_buyerId: { publicationId, buyerId: user.id } },
      select: { id: true, status: true, amountCents: true, currency: true, createdAt: true, confirmedAt: true },
    });
  }

  async get(id: string, user: AuthUser | undefined) {
    const pub = await this.findRow(id);
    if (!pub) throw new NotFoundException('Publication not found');
    const canManage = this.isManager(user, pub);
    if (!canManage && (pub.status === 'UNPUBLISHED' || pub.status === 'FAILED')) {
      throw new NotFoundException('Publication not found');
    }
    const purchase = await this.currentPurchase(id, user);
    // Other published languages of the same document. The reader page uses
    // these to switch editions instead of always falling back to one page.
    const siblings = await this.prisma.documentPublication.findMany({
      where: {
        documentId: pub.documentId,
        status: 'PUBLISHED',
        id: { not: pub.id },
      },
      include: { language: { select: { code: true, nameAr: true, nameEn: true, nameFr: true } } },
      orderBy: [{ isOriginal: 'desc' }, { createdAt: 'asc' }],
    });
    const editions = [pub, ...siblings].map((edition) => ({
      id: edition.id,
      languageCode: edition.language.code,
      nameAr: edition.language.nameAr,
      nameEn: edition.language.nameEn,
      nameFr: edition.language.nameFr,
      isOriginal: edition.isOriginal,
      access: edition.access,
      priceCents: edition.priceCents,
      currency: edition.currency,
    }));
    return { ...(await this.shape(pub, user, this.purchaseSummary(purchase))), editions };
  }

  async content(id: string, user: AuthUser | undefined, download: boolean) {
    const pub = await this.findRow(id);
    if (!pub) throw new NotFoundException('Publication not found');
    const canManage = this.isManager(user, pub);
    if (!canManage && pub.status !== 'PUBLISHED') {
      throw new NotFoundException('Publication not found');
    }
    const purchase = await this.currentPurchase(id, user);
    const allowed = canManage || pub.access === 'FREE' || purchase?.status === 'PAID';
    if (!allowed) throw new ForbiddenException('PURCHASE_REQUIRED');
    if (!pub.generatedFile) {
      throw new BadRequestException('The publication PDF is still being prepared');
    }

    const filename = this.filename(pub);
    const url = await this.storage.presignedGetUrl(
      pub.generatedFile.storageKey,
      filename,
      undefined,
      download ? 'attachment' : 'inline',
    );
    await this.prisma.downloadHistory.create({
      data: {
        documentId: pub.documentId,
        userId: user?.id ?? null,
        generatedFileId: pub.generatedFile.id,
        languageId: pub.languageId,
        format: 'pdf',
        kind: download ? 'PUBLICATION_DOWNLOAD' : 'PUBLICATION_READ',
      },
    });
    return {
      url,
      filename,
      expiresInSeconds: Number(process.env.DOWNLOAD_URL_TTL_SECONDS ?? 900),
    };
  }

  private filename(pub: PublicationRow): string {
    const safe = pub.title.replace(/[^a-zA-Z0-9\u0600-\u06FF\- ]/g, '_').slice(0, 60) || 'publication';
    return `${safe}-${pub.language.code}.pdf`;
  }

  /** Editions available on the owner's document page: original plus every translated language. */
  async forDocument(documentId: string, user: AuthUser) {
    const doc = await this.access.assert(user, documentId, 'manage');
    const version = await this.prisma.documentVersion.findFirst({
      where: { documentId, isCurrent: true },
      orderBy: { versionNumber: 'desc' },
      select: { id: true },
    });
    const publications = await this.prisma.documentPublication.findMany({
      where: { documentId },
      include: publicationInclude,
      orderBy: { createdAt: 'asc' },
    });
    const publicationByLanguage = new Map(publications.map((pub) => [pub.languageId, pub]));

    const total = version
      ? await this.prisma.contentBlock.count({ where: { documentVersionId: version.id, isTranslatable: true } })
      : 0;
    const distinctLanguages = await this.prisma.translation.findMany({
      where: { documentId },
      select: { targetLanguageId: true },
      distinct: ['targetLanguageId'],
    });
    const languageIds = new Set<string>([
      doc.originalLanguageId,
      ...publications.map((pub) => pub.languageId),
      ...distinctLanguages.map((row) => row.targetLanguageId),
    ]);
    const languages = await this.prisma.language.findMany({ where: { id: { in: [...languageIds] } } });
    const approvedGroups = version
      ? await this.prisma.translation.groupBy({
          by: ['targetLanguageId'],
          where: {
            documentId,
            status: 'APPROVED',
            sourceBlock: { documentVersionId: version.id },
          },
          _count: { _all: true },
        })
      : [];
    const approvedByLanguage = new Map(approvedGroups.map((row) => [row.targetLanguageId, row._count._all]));

    const editions = (await Promise.all(languages.map(async (language) => {
      const isOriginal = language.id === doc.originalLanguageId;
      const approved = isOriginal ? total : approvedByLanguage.get(language.id) ?? 0;
      const publication = publicationByLanguage.get(language.id);
      return {
        languageCode: language.code,
        nameAr: language.nameAr,
        nameEn: language.nameEn,
        nameFr: language.nameFr,
        direction: language.direction,
        isOriginal,
        translatableCount: total,
        approvedCount: approved,
        complete: doc.status === 'READY' && total > 0 && approved >= total,
        publication: publication ? await this.shape(publication, user) : null,
      };
    }))).sort((a, b) => Number(b.isOriginal) - Number(a.isOriginal) || a.languageCode.localeCompare(b.languageCode));

    const purchases = await this.prisma.documentPurchase.findMany({
      where: { publicationId: { in: publications.map((pub) => pub.id) } },
      include: { buyer: { select: { id: true, displayName: true, email: true } } },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });

    return {
      publications: await Promise.all(publications.map((pub) => this.shape(pub, user))),
      editions,
      purchases: purchases.map((purchase) => ({
        id: purchase.id,
        publicationId: purchase.publicationId,
        buyer: purchase.buyer,
        amountCents: purchase.amountCents,
        currency: purchase.currency,
        status: purchase.status,
        paymentMethod: purchase.paymentMethod,
        paymentReference: purchase.paymentReference,
        createdAt: purchase.createdAt,
        confirmedAt: purchase.confirmedAt,
      })),
    };
  }

  async create(documentId: string, user: AuthUser, input: PublicationCreateInput) {
    const doc = await this.access.assert(user, documentId, 'manage');
    if (doc.status !== 'READY') throw new BadRequestException('The document must be fully extracted before publishing');
    if (doc.underCopyrightReview) throw new BadRequestException('A document under copyright review cannot be published');

    const language = await this.prisma.language.findUnique({ where: { code: input.languageCode } });
    if (!language) throw new BadRequestException('A valid language is required');
    const isOriginal = language.id === doc.originalLanguageId;

    if (!isOriginal) {
      const version = await this.prisma.documentVersion.findFirst({
        where: { documentId, isCurrent: true },
        orderBy: { versionNumber: 'desc' },
        select: { id: true },
      });
      if (!version) throw new BadRequestException('The document has no extracted content');
      const [total, approved] = await Promise.all([
        this.prisma.contentBlock.count({ where: { documentVersionId: version.id, isTranslatable: true } }),
        this.prisma.translation.count({
          where: {
            documentId,
            targetLanguageId: language.id,
            status: 'APPROVED',
            sourceBlock: { documentVersionId: version.id },
          },
        }),
      ]);
      if (total === 0 || approved < total) {
        throw new BadRequestException(
          `The translation is incomplete (${approved}/${total}). Approve every paragraph before publishing.`,
        );
      }
    }

    const access = input.access ?? 'FREE';
    const priceCents = access === 'PAID' ? Math.round(input.priceCents ?? 0) : 0;
    if (access === 'PAID' && priceCents < 1) {
      throw new BadRequestException('A paid publication needs a sale price greater than zero');
    }
    const currency = (input.currency ?? 'USD').toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) throw new BadRequestException('Currency must be a three-letter code');

    if (doc.visibility !== 'PUBLIC' || !doc.allowOnlineRead) {
      await this.prisma.document.update({
        where: { id: documentId },
        data: { visibility: 'PUBLIC', allowOnlineRead: true },
      });
    }

    const existing = await this.prisma.documentPublication.findUnique({
      where: { documentId_languageId: { documentId, languageId: language.id } },
      include: { generatedFile: true },
    });
    const shared = {
      isOriginal,
      title: input.title?.trim() || doc.title,
      summary: input.summary?.trim() || null,
      access,
      priceCents,
      currency,
      publishedById: user.id,
      errorMessage: null,
    } as const;

    // Reuse a snapshot only when it already matches the source: the original
    // upload is itself a PDF, or it was converted/patched directly from that
    // upload. Older snapshots rebuilt from extracted blocks must be regenerated.
    // A manual replacement is always kept byte-for-byte as the owner supplied it.
    const wordOriginal = doc.mimeType !== 'application/pdf'
      && !/\.pdf$/i.test(doc.originalFilename)
      && /\.(docx|docm|dotx|odt|rtf)$/i.test(doc.originalFilename);
    const manualUpload = existing?.generatedFile?.kind === 'PUBLICATION_MANUAL_UPLOAD';
    const pdfSource = doc.mimeType === 'application/pdf' || /\.pdf$/i.test(doc.originalFilename);
    const translatedOverlay = pdfSource && !isOriginal;
    const needsFreshConversion = !manualUpload && (
      wordOriginal
        ? (isOriginal
          ? existing?.generatedFile?.kind !== 'PUBLICATION_ORIGINAL_CONVERSION'
          : existing?.generatedFile?.kind !== 'PUBLICATION_TRANSLATED_CONVERSION')
        // PDF sources must be re-rendered when the page-preserving renderer changes.
        : translatedOverlay && !existing?.generatedFile?.storageKey?.includes(`-${exportRendererVersion('pdf')}.`)
    );
    // After an explicit unpublish, regenerate on the next publish so the latest
    // renderer/translation state is used. Manual owner uploads stay byte-for-byte.
    const unpublished = existing?.status === 'UNPUBLISHED';
    if (existing?.generatedFileId && !needsFreshConversion && !(unpublished && !manualUpload)) {
      const publication = await this.prisma.documentPublication.update({
        where: { id: existing.id },
        data: { ...shared, status: 'PUBLISHED', publishedAt: existing.publishedAt ?? new Date() },
      });
      if (!isOriginal) await this.publishLanguage(documentId, language.id);
      await this.audit.log({
        actorId: user.id, action: 'PUBLICATION_PUBLISHED', entityType: 'DocumentPublication', entityId: publication.id,
        metadata: { documentId, languageCode: language.code, access, priceCents, currency, reusedPdf: true },
      });
      return this.get(publication.id, user);
    }

    const originalPdf = isOriginal && (doc.mimeType === 'application/pdf' || /\.pdf$/i.test(doc.originalFilename));
    if (originalPdf) {
      const file = await this.prisma.generatedFile.create({
        data: {
          documentId,
          languageId: language.id,
          format: 'pdf',
          kind: 'PUBLICATION',
          storageKey: doc.storageKey,
          fileSize: doc.fileSize,
          checksum: doc.contentHash ?? 'original',
        },
      });
      const publication = await this.prisma.documentPublication.upsert({
        where: { documentId_languageId: { documentId, languageId: language.id } },
        create: {
          documentId,
          languageId: language.id,
          ...shared,
          status: 'PUBLISHED',
          generatedFileId: file.id,
          publishedAt: new Date(),
        },
        update: {
          ...shared,
          status: 'PUBLISHED',
          generatedFileId: file.id,
          publishedAt: new Date(),
        },
      });
      await this.audit.log({
        actorId: user.id, action: 'PUBLICATION_PUBLISHED', entityType: 'DocumentPublication', entityId: publication.id,
        metadata: { documentId, languageCode: language.code, access, priceCents, currency, originalFile: true },
      });
      return this.get(publication.id, user);
    }

    const publication = await this.prisma.documentPublication.upsert({
      where: { documentId_languageId: { documentId, languageId: language.id } },
      create: {
        documentId,
        languageId: language.id,
        ...shared,
        status: 'PROCESSING',
      },
      update: {
        ...shared,
        status: 'PROCESSING',
        generatedFileId: null,
        publishedAt: null,
      },
    });

    try {
      await this.queues.enqueue(QUEUES.EXPORT, JOB.EXPORT_FILE, {
        documentId,
        languageCode: language.code,
        format: 'pdf',
        bilingual: false,
        publication: { id: publication.id, isOriginal },
      }, `publication-${publication.id}-${Date.now()}`);
    } catch (error) {
      await this.prisma.documentPublication.update({
        where: { id: publication.id },
        data: {
          status: 'FAILED',
          errorMessage: error instanceof Error ? error.message : 'Could not queue the PDF generation',
        },
      });
      throw error;
    }

    await this.audit.log({
      actorId: user.id, action: 'PUBLICATION_QUEUED', entityType: 'DocumentPublication', entityId: publication.id,
      metadata: { documentId, languageCode: language.code, access, priceCents, currency },
    });
    return this.get(publication.id, user);
  }

  private async publishLanguage(documentId: string, languageId: string) {
    await this.prisma.documentLanguage.upsert({
      where: { documentId_languageId: { documentId, languageId } },
      create: { documentId, languageId, isPublished: true, publishedAt: new Date() },
      update: { isPublished: true, publishedAt: new Date() },
    });
  }

  async update(id: string, user: AuthUser, input: PublicationUpdateInput) {
    const pub = await this.findRow(id);
    if (!pub) throw new NotFoundException('Publication not found');
    if (!this.isManager(user, pub)) throw new ForbiddenException('Not permitted to manage this publication');

    const access = input.access ?? pub.access;
    const priceCents = access === 'PAID'
      ? Math.round(input.priceCents ?? pub.priceCents)
      : 0;
    if (access === 'PAID' && priceCents < 1) {
      throw new BadRequestException('A paid publication needs a sale price greater than zero');
    }
    const currency = (input.currency ?? pub.currency).toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) throw new BadRequestException('Currency must be a three-letter code');

    const publication = await this.prisma.documentPublication.update({
      where: { id },
      data: {
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.summary !== undefined ? { summary: input.summary || null } : {}),
        access,
        priceCents,
        currency,
      },
    });
    await this.audit.log({
      actorId: user.id, action: 'PUBLICATION_UPDATED', entityType: 'DocumentPublication', entityId: id,
      metadata: { access, priceCents, currency },
    });
    return this.get(publication.id, user);
  }


  async replaceFile(id: string, user: AuthUser, file: { originalname: string; mimetype: string; size: number; buffer: Buffer }) {
    const pub = await this.findRow(id);
    if (!pub) throw new NotFoundException('Publication not found');
    if (!this.isManager(user, pub)) throw new ForbiddenException('Not permitted to manage this publication');
    if (pub.status !== 'PUBLISHED') throw new BadRequestException('Publish the edition before replacing its file');

    const isPdf = file.mimetype === 'application/pdf' || /\.pdf$/i.test(file.originalname);
    if (!isPdf) throw new BadRequestException('Only PDF files are supported for publication replacement');
    if (!file.buffer?.length) throw new BadRequestException('An empty file cannot be published');

    await this.virusScan.scanBuffer(file.buffer, file.originalname);

    const storageKey = this.storage.buildKey('publications/' + pub.documentId + '/' + pub.language.code, file.originalname);
    await this.storage.putObject(storageKey, file.buffer, 'application/pdf');

    const generatedFile = await this.prisma.generatedFile.create({
      data: {
        documentId: pub.documentId,
        languageId: pub.languageId,
        format: 'pdf',
        kind: 'PUBLICATION_MANUAL_UPLOAD',
        storageKey,
        fileSize: file.size,
        checksum: createHash('sha256').update(file.buffer).digest('hex'),
      },
    });

    await this.prisma.documentPublication.update({
      where: { id },
      data: {
        generatedFileId: generatedFile.id,
        status: 'PUBLISHED',
        publishedAt: pub.publishedAt ?? new Date(),
        errorMessage: null,
      },
    });

    if (!pub.isOriginal) {
      await this.publishLanguage(pub.documentId, pub.languageId);
    }

    await this.audit.log({
      actorId: user.id,
      action: 'PUBLICATION_FILE_REPLACED',
      entityType: 'DocumentPublication',
      entityId: id,
      metadata: {
        documentId: pub.documentId,
        languageCode: pub.language.code,
        filename: file.originalname,
        fileSize: file.size,
        generatedFileId: generatedFile.id,
      },
    });

    return this.get(id, user);
  }
  async unpublish(id: string, user: AuthUser) {
    const pub = await this.findRow(id);
    if (!pub) throw new NotFoundException('Publication not found');
    if (!this.isManager(user, pub)) throw new ForbiddenException('Not permitted to manage this publication');

    const publication = await this.prisma.documentPublication.update({
      where: { id },
      data: { status: 'UNPUBLISHED', publishedAt: null, errorMessage: null },
    });
    if (!pub.isOriginal) {
      await this.prisma.documentLanguage.updateMany({
        where: { documentId: pub.documentId, languageId: pub.languageId },
        data: { isPublished: false },
      });
    }
    await this.audit.log({
      actorId: user.id, action: 'PUBLICATION_UNPUBLISHED', entityType: 'DocumentPublication', entityId: id,
    });
    return this.get(publication.id, user);
  }

  async purchase(id: string, user: AuthUser) {
    const pub = await this.findRow(id);
    if (!pub) throw new NotFoundException('Publication not found');
    if (pub.status !== 'PUBLISHED') throw new BadRequestException('This publication is not available');
    if (pub.access === 'FREE') throw new BadRequestException('This publication is free');
    if (this.isManager(user, pub)) throw new BadRequestException('You already have access to this publication');

    const existing = await this.prisma.documentPurchase.findUnique({
      where: { publicationId_buyerId: { publicationId: id, buyerId: user.id } },
    });
    if (existing?.status === 'PAID' || existing?.status === 'PENDING') return existing;

    const purchase = existing
      ? await this.prisma.documentPurchase.update({
          where: { id: existing.id },
          data: {
            amountCents: pub.priceCents,
            currency: pub.currency,
            status: 'PENDING',
            paymentMethod: 'MANUAL',
            paymentReference: null,
            confirmedById: null,
            confirmedAt: null,
          },
        })
      : await this.prisma.documentPurchase.create({
          data: {
            publicationId: id,
            buyerId: user.id,
            amountCents: pub.priceCents,
            currency: pub.currency,
            status: 'PENDING',
            paymentMethod: 'MANUAL',
          },
        });

    await this.audit.log({
      actorId: user.id, action: 'PURCHASE_REQUESTED', entityType: 'DocumentPurchase', entityId: purchase.id,
      metadata: { publicationId: id, amountCents: purchase.amountCents, currency: purchase.currency },
    });
    return purchase;
  }

  async confirmPurchase(purchaseId: string, user: AuthUser) {
    const purchase = await this.prisma.documentPurchase.findUnique({
      where: { id: purchaseId },
      include: { publication: { include: { document: { select: { ownerId: true } } } } },
    });
    if (!purchase) throw new NotFoundException('Purchase not found');
    if (!(user.role === 'ADMIN' || purchase.publication.document.ownerId === user.id)) {
      throw new ForbiddenException('Only the seller or an administrator can confirm this payment');
    }
    if (purchase.status === 'PAID') return purchase;
    if (purchase.status !== 'PENDING') throw new BadRequestException('This purchase is not awaiting payment');

    const updated = await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.documentPurchase.updateMany({
        where: { id: purchaseId, status: 'PENDING' },
        data: { status: 'PAID', confirmedById: user.id, confirmedAt: new Date() },
      });
      if (claimed.count === 0) return tx.documentPurchase.findUniqueOrThrow({ where: { id: purchaseId } });
      await tx.documentPublication.update({
        where: { id: purchase.publicationId },
        data: { salesCount: { increment: 1 }, grossCents: { increment: purchase.amountCents } },
      });
      return tx.documentPurchase.findUniqueOrThrow({ where: { id: purchaseId } });
    });

    await this.audit.log({
      actorId: user.id, action: 'PURCHASE_CONFIRMED', entityType: 'DocumentPurchase', entityId: purchaseId,
      metadata: { publicationId: purchase.publicationId, amountCents: purchase.amountCents, currency: purchase.currency },
    });
    return updated;
  }

  async cancelPurchase(purchaseId: string, user: AuthUser) {
    const purchase = await this.prisma.documentPurchase.findUnique({
      where: { id: purchaseId },
      include: { publication: { include: { document: { select: { ownerId: true } } } } },
    });
    if (!purchase) throw new NotFoundException('Purchase not found');
    const canManage = user.role === 'ADMIN' || purchase.publication.document.ownerId === user.id;
    if (purchase.buyerId !== user.id && !canManage) throw new ForbiddenException('Not permitted');
    if (purchase.status !== 'PENDING') throw new BadRequestException('Only a pending purchase can be cancelled');

    const updated = await this.prisma.documentPurchase.update({
      where: { id: purchaseId },
      data: { status: 'CANCELLED' },
    });
    await this.audit.log({
      actorId: user.id, action: 'PURCHASE_CANCELLED', entityType: 'DocumentPurchase', entityId: purchaseId,
    });
    return updated;
  }

  async refundPurchase(purchaseId: string, user: AuthUser) {
    if (user.role !== 'ADMIN') throw new ForbiddenException('Only an administrator can refund a purchase');
    const purchase = await this.prisma.documentPurchase.findUnique({ where: { id: purchaseId } });
    if (!purchase) throw new NotFoundException('Purchase not found');
    if (purchase.status !== 'PAID') throw new BadRequestException('Only a paid purchase can be refunded');

    const updated = await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.documentPurchase.updateMany({
        where: { id: purchaseId, status: 'PAID' },
        data: { status: 'REFUNDED' },
      });
      if (claimed.count === 0) return tx.documentPurchase.findUniqueOrThrow({ where: { id: purchaseId } });
      await tx.documentPublication.update({
        where: { id: purchase.publicationId },
        data: { salesCount: { decrement: 1 }, grossCents: { decrement: purchase.amountCents } },
      });
      return tx.documentPurchase.findUniqueOrThrow({ where: { id: purchaseId } });
    });
    await this.audit.log({
      actorId: user.id, action: 'PURCHASE_REFUNDED', entityType: 'DocumentPurchase', entityId: purchaseId,
    });
    return updated;
  }

  async myPurchases(user: AuthUser) {
    const purchases = await this.prisma.documentPurchase.findMany({
      where: { buyerId: user.id },
      include: {
        publication: {
          include: {
            language: true,
            document: { select: { id: true, title: true, ownerId: true } },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    return purchases.map((purchase) => ({
      id: purchase.id,
      status: purchase.status,
      amountCents: purchase.amountCents,
      currency: purchase.currency,
      paymentMethod: purchase.paymentMethod,
      createdAt: purchase.createdAt,
      confirmedAt: purchase.confirmedAt,
      publication: {
        id: purchase.publication.id,
        title: purchase.publication.title,
        access: purchase.publication.access,
        status: purchase.publication.status,
        languageCode: purchase.publication.language.code,
        languageNameAr: purchase.publication.language.nameAr,
        languageNameEn: purchase.publication.language.nameEn,
        languageNameFr: purchase.publication.language.nameFr,
        documentId: purchase.publication.document.id,
        documentTitle: purchase.publication.document.title,
      },
    }));
  }
}





