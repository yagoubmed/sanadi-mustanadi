import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PublicationsService } from './publications.service';
import { AuthUser } from '../common/current-user.decorator';

const owner: AuthUser = {
  id: 'owner1',
  email: 'owner@sanadi.local',
  displayName: 'Owner',
  role: 'USER',
  permissions: [],
};

const buyer: AuthUser = {
  id: 'buyer1',
  email: 'buyer@sanadi.local',
  displayName: 'Buyer',
  role: 'USER',
  permissions: [],
};

const admin: AuthUser = {
  ...owner,
  id: 'admin1',
  role: 'ADMIN',
};

const language = {
  id: 'lang-en',
  code: 'en',
  nameAr: 'Ø§Ù„Ø¥Ù†Ø¬Ù„ÙŠØ²ÙŠØ©',
  nameEn: 'English',
  nameFr: 'Anglais',
  direction: 'ltr',
};

function publication(overrides: Record<string, unknown> = {}) {
  return {
    id: 'pub1',
    documentId: 'doc1',
    languageId: language.id,
    title: 'Published Document',
    summary: 'Summary',
    isOriginal: true,
    access: 'FREE',
    priceCents: 0,
    currency: 'USD',
    status: 'PUBLISHED',
    publishedAt: new Date('2026-12-12T00:00:00Z'),
    salesCount: 0,
    grossCents: 0,
    errorMessage: null,
    generatedFileId: 'file1',
    publishedById: owner.id,
    createdAt: new Date('2026-12-12T00:00:00Z'),
    updatedAt: new Date('2026-12-12T00:00:00Z'),
    language,
    generatedFile: { id: 'file1', storageKey: 'generated/pub1.pdf' },
    document: {
      id: 'doc1',
      title: 'Published Document',
      authorName: null,
      ownerId: owner.id,
      coverStorageKey: null,
      originalFilename: 'source.pdf',
      originalLanguageId: language.id,
      status: 'READY',
    },
    ...overrides,
  };
}

function createHarness() {
  const prisma = {
    documentPublication: {
      findUnique: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
      create: vi.fn(),
      update: vi.fn(),
      upsert: vi.fn(),
    },
    documentPurchase: {
      findUnique: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      findUniqueOrThrow: vi.fn(),
    },
    document: { update: vi.fn().mockResolvedValue({}) },
    documentVersion: { findFirst: vi.fn().mockResolvedValue({ id: 'dv1' }) },
    contentBlock: { count: vi.fn().mockResolvedValue(5) },
    translation: {
      count: vi.fn().mockResolvedValue(5),
      findMany: vi.fn().mockResolvedValue([]),
      groupBy: vi.fn().mockResolvedValue([]),
    },
    language: { findUnique: vi.fn().mockResolvedValue(language), findMany: vi.fn().mockResolvedValue([language]) },
    documentLanguage: {
      upsert: vi.fn().mockResolvedValue({}),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    generatedFile: { create: vi.fn().mockResolvedValue({ id: 'file1' }) },
    downloadHistory: { create: vi.fn().mockResolvedValue({}) },
    $transaction: vi.fn(async (callback: (tx: typeof prisma) => unknown) => callback(prisma)),
  } as any;
  const storage = {
    presignedGetUrl: vi.fn().mockResolvedValue('http://minio/pub1.pdf'),
    putObject: vi.fn().mockResolvedValue(undefined),
    buildKey: vi.fn((folder: string, name: string) => `${folder}/${name}`),
  };
  const access = {
    assert: vi.fn().mockResolvedValue({
      id: 'doc1',
      title: 'Published Document',
      ownerId: owner.id,
      status: 'READY',
      visibility: 'PUBLIC',
      allowOnlineRead: true,
      originalLanguageId: language.id,
      mimeType: 'application/pdf',
      originalFilename: 'source.pdf',
      storageKey: 'uploads/source.pdf',
      fileSize: 1024,
      contentHash: 'hash',
      underCopyrightReview: false,
    }),
  };
  const queues = { enqueue: vi.fn().mockResolvedValue('job1') };
  const audit = { log: vi.fn().mockResolvedValue(undefined) };
  const virusScan = { scanBuffer: vi.fn().mockResolvedValue(undefined) };
  const service = new PublicationsService(
    prisma as never,
    storage as never,
    queues as never,
    access as never,
    audit as never,
    virusScan as never,
  );
  return { service, prisma, storage, access, queues, audit };
}

describe('public publication access', () => {
  let harness: ReturnType<typeof createHarness>;

  beforeEach(() => {
    harness = createHarness();
  });

  it('lets an anonymous visitor read a published free edition', async () => {
    harness.prisma.documentPublication.findUnique.mockResolvedValue(publication());
    const result = await harness.service.content('pub1', undefined, false);

    expect(result).toMatchObject({ url: 'http://minio/pub1.pdf', filename: 'Published Document-en.pdf' });
    expect(harness.prisma.downloadHistory.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ kind: 'PUBLICATION_READ', userId: null }),
    });
  });

  it('marks a download as an attachment and records the buyer', async () => {
    harness.prisma.documentPublication.findUnique.mockResolvedValue(publication());
    await harness.service.content('pub1', buyer, true);

    expect(harness.storage.presignedGetUrl).toHaveBeenCalledWith(
      'generated/pub1.pdf',
      'Published Document-en.pdf',
      undefined,
      'attachment',
    );
    expect(harness.prisma.downloadHistory.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ kind: 'PUBLICATION_DOWNLOAD', userId: buyer.id }),
    });
  });

  it('rejects anonymous content for a paid edition until it is purchased', async () => {
    harness.prisma.documentPublication.findUnique.mockResolvedValue(publication({ access: 'PAID', priceCents: 500 }));
    await expect(harness.service.content('pub1', undefined, false)).rejects.toThrow(ForbiddenException);
    expect(harness.prisma.downloadHistory.create).not.toHaveBeenCalled();
  });

  it('hides unpublished editions from visitors but keeps them for the owner', async () => {
    harness.prisma.documentPublication.findUnique.mockResolvedValue(publication({ status: 'UNPUBLISHED' }));
    await expect(harness.service.get('pub1', buyer)).rejects.toThrow(NotFoundException);
    const managed = await harness.service.get('pub1', owner);
    expect(managed.canManage).toBe(true);
  });

  it('lists every published language edition so readers can switch between them', async () => {
    harness.prisma.documentPublication.findUnique.mockResolvedValue(publication());
    harness.prisma.documentPublication.findMany.mockResolvedValue([
      {
        ...publication(),
        id: 'pub2',
        languageId: 'lang-ar',
        isOriginal: false,
        access: 'PAID',
        priceCents: 500,
        language: { ...language, id: 'lang-ar', code: 'ar', nameEn: 'Arabic', nameAr: 'Ø§Ù„Ø¹Ø±Ø¨ÙŠØ©', nameFr: 'Arabe' },
      },
    ]);

    const result = await harness.service.get('pub1', buyer);

    expect(result.editions).toHaveLength(2);
    expect(result.editions?.[0]).toMatchObject({ id: 'pub1', languageCode: 'en' });
    expect(result.editions?.[1]).toMatchObject({ id: 'pub2', languageCode: 'ar', access: 'PAID' });
  });

  it('does not expose a processing edition to visitors', async () => {
    harness.prisma.documentPublication.findUnique.mockResolvedValue(
      publication({ status: 'PROCESSING', generatedFileId: null, generatedFile: null }),
    );
    await expect(harness.service.content('pub1', undefined, false)).rejects.toThrow(NotFoundException);
    await expect(harness.service.content('pub1', owner, false)).rejects.toThrow(/still being prepared/);
  });
});

describe('paid purchases', () => {
  let harness: ReturnType<typeof createHarness>;

  beforeEach(() => {
    harness = createHarness();
  });

  it('opens a pending manual purchase request instead of granting access', async () => {
    harness.prisma.documentPublication.findUnique.mockResolvedValue(publication({ access: 'PAID', priceCents: 500 }));
    harness.prisma.documentPurchase.create.mockResolvedValue({ id: 'purchase1', status: 'PENDING', amountCents: 500 });
    const result = await harness.service.purchase('pub1', buyer);

    expect(result).toMatchObject({ id: 'purchase1', status: 'PENDING' });
    expect(harness.prisma.documentPurchase.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ publicationId: 'pub1', buyerId: buyer.id, status: 'PENDING', paymentMethod: 'MANUAL' }),
    });
    expect(harness.audit.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'PURCHASE_REQUESTED' }));
  });

  it('rejects a purchase request for a free edition', async () => {
    harness.prisma.documentPublication.findUnique.mockResolvedValue(publication());
    await expect(harness.service.purchase('pub1', buyer)).rejects.toThrow('This publication is free');
  });

  it('rejects a purchase request from the owner who already manages the edition', async () => {
    harness.prisma.documentPublication.findUnique.mockResolvedValue(publication({ access: 'PAID', priceCents: 500 }));
    await expect(harness.service.purchase('pub1', owner)).rejects.toThrow(BadRequestException);
  });

  it('lets only the seller or an administrator confirm a pending payment', async () => {
    const pending = {
      id: 'purchase1',
      publicationId: 'pub1',
      buyerId: buyer.id,
      status: 'PENDING',
      amountCents: 500,
      publication: { document: { ownerId: owner.id } },
    };
    harness.prisma.documentPurchase.findUnique.mockResolvedValue(pending);
    await expect(harness.service.confirmPurchase('purchase1', buyer)).rejects.toThrow(ForbiddenException);
    expect(harness.prisma.documentPurchase.updateMany).not.toHaveBeenCalled();
  });

  it('confirms a payment once and counts the sale', async () => {
    const pending = {
      id: 'purchase1',
      publicationId: 'pub1',
      buyerId: buyer.id,
      status: 'PENDING',
      amountCents: 500,
      publication: { document: { ownerId: owner.id } },
    };
    harness.prisma.documentPurchase.findUnique.mockResolvedValue(pending);
    harness.prisma.documentPurchase.updateMany.mockResolvedValue({ count: 1 });
    harness.prisma.documentPurchase.findUniqueOrThrow.mockResolvedValue({ ...pending, status: 'PAID' });

    const result = await harness.service.confirmPurchase('purchase1', owner);

    expect(result).toMatchObject({ status: 'PAID' });
    expect(harness.prisma.documentPurchase.updateMany).toHaveBeenCalledWith({
      where: { id: 'purchase1', status: 'PENDING' },
      data: expect.objectContaining({ status: 'PAID', confirmedById: owner.id }),
    });
    expect(harness.prisma.documentPublication.update).toHaveBeenCalledWith({
      where: { id: 'pub1' },
      data: { salesCount: { increment: 1 }, grossCents: { increment: 500 } },
    });
  });

  it('grants access after confirmation and revokes it after a refund', async () => {
    harness.prisma.documentPublication.findUnique.mockResolvedValue(publication({ access: 'PAID', priceCents: 500 }));
    harness.prisma.documentPurchase.findUnique.mockResolvedValue({
      id: 'purchase1', status: 'PAID', amountCents: 500, currency: 'USD', createdAt: new Date(), confirmedAt: new Date(),
    });
    await expect(harness.service.content('pub1', buyer, false)).resolves.toMatchObject({ url: 'http://minio/pub1.pdf' });

    harness.prisma.documentPurchase.findUnique.mockResolvedValue({ id: 'purchase1', status: 'PAID', publicationId: 'pub1', amountCents: 500 });
    harness.prisma.documentPurchase.findUniqueOrThrow.mockResolvedValue({ id: 'purchase1', status: 'REFUNDED' });
    harness.prisma.documentPurchase.updateMany.mockResolvedValue({ count: 1 });
    await harness.service.refundPurchase('purchase1', admin);

    expect(harness.prisma.documentPublication.update).toHaveBeenCalledWith({
      where: { id: 'pub1' },
      data: { salesCount: { decrement: 1 }, grossCents: { decrement: 500 } },
    });
    expect(harness.prisma.downloadHistory.create).toHaveBeenCalledTimes(1);
  });
});

describe('publishing editions', () => {
  let harness: ReturnType<typeof createHarness>;

  beforeEach(() => {
    harness = createHarness();
  });

  it('refuses to publish an incomplete translation', async () => {
    harness.prisma.translation.count.mockResolvedValue(1);
    harness.prisma.language.findUnique.mockResolvedValue({ ...language, id: 'lang-ar', code: 'ar' });

    await expect(harness.service.create('doc1', owner, {
      languageCode: 'ar', access: 'FREE',
    })).rejects.toThrow(/incomplete \(1\/5\)/);
    expect(harness.queues.enqueue).not.toHaveBeenCalled();
  });

  it('requires a positive price for a paid publication', async () => {
    await expect(harness.service.create('doc1', owner, {
      languageCode: 'en', access: 'PAID', priceCents: 0,
    })).rejects.toThrow('A paid publication needs a sale price greater than zero');
  });

  it('publishes the original PDF directly and makes the document readable', async () => {
    harness.access.assert.mockResolvedValue({
      id: 'doc1', title: 'Published Document', ownerId: owner.id, status: 'READY', visibility: 'PRIVATE',
      allowOnlineRead: false, originalLanguageId: language.id, mimeType: 'application/pdf',
      originalFilename: 'source.pdf', storageKey: 'uploads/source.pdf', fileSize: 1024, contentHash: 'hash',
      underCopyrightReview: false,
    });
    harness.prisma.documentPublication.upsert.mockResolvedValue({ id: 'pub1' });
    harness.prisma.documentPublication.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(publication());
    harness.prisma.generatedFile.create.mockResolvedValue({ id: 'file1' });

    const result = await harness.service.create('doc1', owner, {
      languageCode: 'en', access: 'FREE', summary: 'Edition',
    });

    expect(result).toMatchObject({ id: 'pub1', status: 'PUBLISHED' });
    expect(harness.prisma.generatedFile.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ kind: 'PUBLICATION', storageKey: 'uploads/source.pdf' }),
    });
    expect(harness.prisma.document.update).toHaveBeenCalledWith({
      where: { id: 'doc1' },
      data: { visibility: 'PUBLIC', allowOnlineRead: true },
    });
    expect(harness.queues.enqueue).not.toHaveBeenCalled();
  });

  it('queues PDF generation for a non-PDF original and tracks it as processing', async () => {
    harness.access.assert.mockResolvedValue({
      id: 'doc1', title: 'Published Document', ownerId: owner.id, status: 'READY', visibility: 'PUBLIC',
      allowOnlineRead: true, originalLanguageId: language.id, mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      originalFilename: 'source.docx', storageKey: 'uploads/source.docx', fileSize: 1024, contentHash: 'hash',
      underCopyrightReview: false,
    });
    harness.prisma.documentPublication.upsert.mockResolvedValue({ id: 'pub1', status: 'PROCESSING' });
    harness.prisma.documentPublication.findUnique.mockResolvedValue(
      publication({ status: 'PROCESSING', generatedFileId: null, generatedFile: null }),
    );

    await harness.service.create('doc1', owner, { languageCode: 'en', access: 'FREE' });

    expect(harness.queues.enqueue).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(String),
      expect.objectContaining({ format: 'pdf', bilingual: false, publication: { id: 'pub1', isOriginal: true } }),
      expect.stringContaining('publication-pub1-'),
    );
  });

  it('reuses the existing PDF when an original edition is republished', async () => {
    harness.access.assert.mockResolvedValue({
      id: 'doc1', title: 'Published Document', ownerId: owner.id, status: 'READY', visibility: 'PUBLIC',
      allowOnlineRead: true, originalLanguageId: language.id, mimeType: 'application/pdf',
      originalFilename: 'source.pdf', storageKey: 'uploads/source.pdf', fileSize: 1024, contentHash: 'hash',
      underCopyrightReview: false,
    });
    harness.prisma.documentPublication.findUnique.mockResolvedValue(publication({ generatedFileId: 'file1' }));
    harness.prisma.documentPublication.update.mockResolvedValue({ id: 'pub1' });

    await harness.service.create('doc1', owner, { languageCode: 'en', access: 'FREE' });

    expect(harness.queues.enqueue).not.toHaveBeenCalled();
    expect(harness.prisma.generatedFile.create).not.toHaveBeenCalled();
  });

  it('publishes a manually uploaded translation replacement as-is without reprocessing', async () => {
    const existing = publication({ isOriginal: false, generatedFileId: 'old-file' });
    harness.prisma.documentPublication.findUnique.mockResolvedValue(existing);
    harness.prisma.generatedFile.create.mockResolvedValue({ id: 'manual-file' });
    harness.prisma.documentPublication.update.mockResolvedValue({
      ...existing, generatedFileId: 'manual-file',
    });
    const file = {
      originalname: 'reviewed.pdf',
      mimetype: 'application/pdf',
      size: 4096,
      buffer: Buffer.from('reviewed bytes'),
    };

    await harness.service.replaceFile('pub1', owner, file);

    expect(harness.storage.putObject).toHaveBeenCalledWith(
      'publications/doc1/en/reviewed.pdf', file.buffer, 'application/pdf',
    );
    expect(harness.prisma.generatedFile.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        kind: 'PUBLICATION_MANUAL_UPLOAD',
        storageKey: 'publications/doc1/en/reviewed.pdf',
        fileSize: 4096,
        checksum: expect.any(String),
      }),
    });
    expect(harness.queues.enqueue).not.toHaveBeenCalled();
  });

  it('unpublishes an edition and removes its language from the published set', async () => {
    harness.prisma.documentPublication.findUnique
      .mockResolvedValueOnce(publication({ isOriginal: false, status: 'PUBLISHED' }))
      .mockResolvedValueOnce(publication({ isOriginal: false, status: 'UNPUBLISHED', publishedAt: null }));
    harness.prisma.documentPublication.update.mockResolvedValue({
      ...publication({ isOriginal: false, status: 'UNPUBLISHED', publishedAt: null }),
    });

    const result = await harness.service.unpublish('pub1', owner);

    expect(result).toMatchObject({ status: 'UNPUBLISHED' });
    expect(harness.prisma.documentLanguage.updateMany).toHaveBeenCalledWith({
      where: { documentId: 'doc1', languageId: language.id },
      data: { isPublished: false },
    });
  });
});

