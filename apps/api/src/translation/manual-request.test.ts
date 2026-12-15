import { describe, expect, it, vi } from 'vitest';
import { TranslationService } from './translation.service';

const owner = {
  id: 'owner1',
  email: 'owner@sanadi.local',
  displayName: 'Document Owner',
  role: 'USER',
  permissions: ['translation:correct'],
};

const otherUser = {
  ...owner,
  id: 'user2',
  email: 'other@sanadi.local',
  displayName: 'Other User',
};

const documentUpdatedAt = new Date('2026-12-03T00:00:00Z');

const document = {
  id: 'doc1',
  title: 'Manual document',
  ownerId: owner.id,
  status: 'READY',
  visibility: 'PRIVATE',
  underCopyrightReview: false,
  allowOnlineRead: true,
  allowCommunityCorrections: true,
  updatedAt: documentUpdatedAt,
  originalLanguage: { code: 'en' },
  owner: { displayName: owner.displayName },
};

function createHarness() {
  const prisma = {
    language: {
      findFirst: vi.fn().mockResolvedValue({ id: 'lang-ar', code: 'ar' }),
      findUnique: vi.fn().mockResolvedValue({ id: 'lang-ar', code: 'ar' }),
      findMany: vi.fn().mockResolvedValue([{ id: 'lang-ar', code: 'ar' }]),
    },
    document: {
      findMany: vi.fn().mockResolvedValue([document]),
    },
    manualTranslationRequest: {
      upsert: vi.fn().mockResolvedValue({
        id: 'req1', documentId: 'doc1', targetLanguageId: 'lang-ar', requestedById: owner.id, status: 'OPEN',
      }),
      findMany: vi.fn().mockResolvedValue([]),
      findUnique: vi.fn().mockResolvedValue(null),
      update: vi.fn().mockResolvedValue({}),
    },
    documentVersion: {
      findFirst: vi.fn().mockResolvedValue({ id: 'dv1' }),
    },
    documentPublication: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    contentBlock: {
      count: vi.fn().mockResolvedValue(4),
      findMany: vi.fn().mockResolvedValue([{ id: 'block1' }, { id: 'block2' }]),
    },
    translation: {
      count: vi.fn().mockResolvedValue(1),
      findMany: vi.fn().mockResolvedValue([]),
      createMany: vi.fn().mockResolvedValue({ count: 2 }),
    },
    translationCorrection: {
      count: vi.fn().mockResolvedValue(2),
    },
  };
  const access = {
    assert: vi.fn().mockResolvedValue(document),
    can: vi.fn().mockResolvedValue(true),
  };
  const audit = { log: vi.fn().mockResolvedValue(undefined) };
  const service = new TranslationService(prisma as never, access as never, audit as never);
  return { service, prisma, access, audit };
}

describe('manual translation requests', () => {
  it('lets the owner open one request per document and target language', async () => {
    const { service, prisma, access, audit } = createHarness();
    const result = await service.requestManualTranslation('doc1', owner, { targetLanguageCode: 'ar' });

    expect(access.assert).toHaveBeenCalledWith(owner, 'doc1', 'manage');
    expect(prisma.manualTranslationRequest.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { documentId_targetLanguageId: { documentId: 'doc1', targetLanguageId: 'lang-ar' } },
      create: expect.objectContaining({ status: 'OPEN', requestedById: owner.id }),
      update: expect.objectContaining({ status: 'OPEN', completedAt: null, requestedById: owner.id }),
    }));
    expect(prisma.translation.createMany).toHaveBeenCalledWith({
      data: [
        { documentId: 'doc1', sourceBlockId: 'block1', targetLanguageId: 'lang-ar', status: 'PENDING' },
        { documentId: 'doc1', sourceBlockId: 'block2', targetLanguageId: 'lang-ar', status: 'PENDING' },
      ],
      skipDuplicates: true,
    });
    expect(result).toEqual(expect.objectContaining({ id: 'req1', targetLanguageCode: 'ar', status: 'OPEN' }));
    expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({
      action: 'MANUAL_TRANSLATION_REQUESTED',
      entityId: 'doc1',
      metadata: expect.objectContaining({ suggestionTargets: 2 }),
    }));
  });

  it('lists only incomplete requests with paragraph progress', async () => {
    const { service, prisma, access } = createHarness();
    prisma.manualTranslationRequest.findMany.mockResolvedValue([{
      id: 'req1',
      documentId: 'doc1',
      targetLanguageId: 'lang-ar',
      createdAt: new Date('2026-12-02T00:00:00Z'),
      document,
      targetLanguage: { code: 'ar' },
      requestedBy: { displayName: owner.displayName },
    }]);

    const items = await service.pendingManualTranslations(owner);

    expect(access.can).toHaveBeenCalled();
    expect(items).toEqual([{
      id: 'req1',
      documentId: 'doc1',
      title: 'Manual document',
      originalLanguageCode: 'en',
      targetLanguageCode: 'ar',
      requestedBy: owner.displayName,
      createdAt: new Date('2026-12-02T00:00:00Z'),
      totalParagraphs: 4,
      approvedParagraphs: 1,
      pendingParagraphs: 3,
      suggestionCount: 2,
      canApprove: true,
      canSuggest: true,
      isOwner: true,
    }]);
    expect(prisma.translation.count).toHaveBeenCalledWith({
      where: {
        documentId: 'doc1',
        targetLanguageId: 'lang-ar',
        sourceBlock: { documentVersionId: 'dv1' },
        OR: [
          { status: 'APPROVED' },
          { currentVersion: { is: { origin: 'HUMAN', translatedText: { not: '' } } } },
        ],
      },
    });
    expect(prisma.manualTranslationRequest.update).not.toHaveBeenCalled();
  });

  it('lists manual work that has no request row yet', async () => {
    const { service, prisma, access } = createHarness();
    prisma.translation.findMany.mockResolvedValue([
      { documentId: 'doc1', targetLanguageId: 'lang-ar' },
    ]);

    const items = await service.pendingManualTranslations(owner);

    expect(access.can).toHaveBeenCalled();
    expect(items).toEqual([{
      id: 'manual-doc1-lang-ar',
      documentId: 'doc1',
      title: 'Manual document',
      originalLanguageCode: 'en',
      targetLanguageCode: 'ar',
      requestedBy: owner.displayName,
      createdAt: documentUpdatedAt,
      totalParagraphs: 4,
      approvedParagraphs: 1,
      pendingParagraphs: 3,
      suggestionCount: 2,
      canApprove: true,
      canSuggest: true,
      isOwner: true,
    }]);
  });

  it('omits requests the current user cannot see', async () => {
    const { service, prisma, access } = createHarness();
    prisma.manualTranslationRequest.findMany.mockResolvedValue([{
      id: 'req1',
      documentId: 'doc1',
      targetLanguageId: 'lang-ar',
      createdAt: new Date(),
      document,
      targetLanguage: { code: 'ar' },
      requestedBy: { displayName: owner.displayName },
    }]);
    access.can.mockResolvedValue(false);

    await expect(service.pendingManualTranslations(otherUser)).resolves.toEqual([]);
  });

  it('omits languages that already have a published or processing edition', async () => {
    const { service, prisma, access } = createHarness();
    prisma.translation.findMany.mockResolvedValue([
      { documentId: 'doc1', targetLanguageId: 'lang-ar' },
    ]);
    prisma.documentPublication.findMany.mockResolvedValue([
      { documentId: 'doc1', languageId: 'lang-ar' },
    ]);

    await expect(service.pendingManualTranslations(owner)).resolves.toEqual([]);
    expect(access.can).not.toHaveBeenCalled();
  });

  it('closes a request only when every translatable paragraph is approved', async () => {
    const { service, prisma, audit } = createHarness();
    prisma.manualTranslationRequest.findUnique.mockResolvedValue({ id: 'req1', status: 'OPEN' });
    prisma.contentBlock.count.mockResolvedValue(4);
    prisma.translation.count.mockResolvedValue(4);

    const completed = await (service as unknown as {
      completeManualTranslationRequest: (documentId: string, languageCode?: string | null) => Promise<boolean>;
    }).completeManualTranslationRequest('doc1', 'ar');

    expect(prisma.translation.count).toHaveBeenCalledWith({
      where: {
        documentId: 'doc1',
        targetLanguageId: 'lang-ar',
        sourceBlock: { documentVersionId: 'dv1' },
        OR: [
          { status: 'APPROVED' },
          { currentVersion: { is: { origin: 'HUMAN', translatedText: { not: '' } } } },
        ],
      },
    });
    expect(completed).toBe(true);
    expect(prisma.manualTranslationRequest.update).toHaveBeenCalledWith({
      where: { id: 'req1' },
      data: { status: 'COMPLETED', completedAt: expect.any(Date) },
    });
    expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({
      action: 'MANUAL_TRANSLATION_COMPLETED',
      entityId: 'doc1',
    }));
  });
});
