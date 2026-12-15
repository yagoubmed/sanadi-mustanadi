import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TranslationService } from './translation.service';

const corrector = {
  id: 'user1',
  email: 'user@sanadi.local',
  displayName: 'Corrector',
  role: 'USER',
  permissions: ['translation:correct'],
};

const translation = {
  id: 'tr1',
  documentId: 'doc1',
  status: 'PENDING',
  currentVersionId: 'ver1',
  currentVersion: { id: 'ver1' },
  document: {
    id: 'doc1',
    status: 'READY',
    originalLanguageId: 'lang-en',
    originalLanguage: { code: 'en' },
  },
  targetLanguageId: 'lang-ar',
  targetLanguage: { code: 'ar' },
  sourceBlock: { text: 'Source paragraph', wordCount: 2 },
};

function createHarness(existing: Record<string, unknown> | null = null) {
  const prisma = {
    translation: {
      findUnique: vi.fn().mockResolvedValue(translation),
      update: vi.fn().mockResolvedValue(translation),
    },
    translationCorrection: {
      findUnique: vi.fn().mockResolvedValue(existing),
      create: vi.fn().mockResolvedValue({ id: 'corr-new' }),
      upsert: vi.fn().mockImplementation(({ create, update }) => Promise.resolve({ id: 'corr1', ...create, ...update })),
      update: vi.fn().mockImplementation(({ data }) => Promise.resolve({ id: 'corr1', ...data })),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    translationVersion: {
      count: vi.fn().mockResolvedValue(1),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      create: vi.fn().mockResolvedValue({ id: 'ver2' }),
    },
    translationVote: {
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    language: {
      findUnique: vi.fn().mockResolvedValue({ id: 'lang-ar', code: 'ar' }),
    },
    manualTranslationRequest: {
      findUnique: vi.fn().mockResolvedValue(null),
      findFirst: vi.fn().mockResolvedValue({ id: 'req1' }),
      update: vi.fn().mockResolvedValue({}),
    },
    documentPermission: {
      findUnique: vi.fn().mockResolvedValue(null),
    },
  };
  const access = { assert: vi.fn().mockResolvedValue(undefined) };
  const audit = { log: vi.fn().mockResolvedValue(undefined) };
  const credits = { record: vi.fn().mockResolvedValue({ amountUsd: 0, factor: 0.25 }) };
  const service = new TranslationService(prisma as never, access as never, audit as never, credits as never);
  vi.spyOn(service as any, 'upsertMemoryEntry').mockResolvedValue(undefined);
  vi.spyOn(service as any, 'recordApprovalProgress').mockResolvedValue(false);
  return { service, prisma, audit, credits, access };
}

describe('one correction per paragraph per submitter', () => {
  let harness: ReturnType<typeof createHarness>;

  beforeEach(() => {
    harness = createHarness();
  });

  it('creates a single correction when the submitter has none', async () => {
    const result = await harness.service.addCorrection('tr1', corrector, { proposedText: 'First try' });
    expect(harness.prisma.translationCorrection.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { translationId_proposedById: { translationId: 'tr1', proposedById: 'user1' } },
      create: expect.objectContaining({ translationId: 'tr1', proposedById: 'user1', proposedText: 'First try' }),
    }));
    expect(harness.prisma.translationCorrection.create).not.toHaveBeenCalled();
    expect(harness.audit.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'CORRECTION_PROPOSED' }));
    expect(result).toBeTruthy();
  });

  it('updates the existing correction instead of adding another one', async () => {
    harness = createHarness({ id: 'corr1', state: 'PROPOSED', proposedText: 'Old try' });
    await harness.service.addCorrection('tr1', corrector, { proposedText: 'Better try' });
    expect(harness.prisma.translationCorrection.upsert).toHaveBeenCalledWith(expect.objectContaining({
      update: expect.objectContaining({ proposedText: 'Better try', translationVersionId: 'ver1' }),
    }));
    expect(harness.prisma.translationCorrection.create).not.toHaveBeenCalled();
    expect(harness.audit.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'CORRECTION_UPDATED' }));
  });

  it('resubmitting a rejected correction reopens it and clears old votes', async () => {
    harness = createHarness({ id: 'corr1', state: 'REJECTED', proposedText: 'Old try' });
    await harness.service.addCorrection('tr1', corrector, { proposedText: 'Revised try' });
    expect(harness.prisma.translationCorrection.upsert).toHaveBeenCalledWith(expect.objectContaining({
      update: expect.objectContaining({ proposedText: 'Revised try', state: 'PROPOSED', acceptedVersionId: null }),
    }));
    expect(harness.prisma.translationVote.deleteMany).toHaveBeenCalledWith({ where: { correctionId: 'corr1' } });
  });

  it('refuses to edit a correction that was already accepted and paid', async () => {
    harness = createHarness({ id: 'corr1', state: 'ACCEPTED' });
    await expect(harness.service.addCorrection('tr1', corrector, { proposedText: 'Too late' }))
      .rejects.toThrow('Accepted correction cannot be edited');
    expect(harness.prisma.translationCorrection.upsert).not.toHaveBeenCalled();
    expect(harness.credits.record).not.toHaveBeenCalled();
  });

  it('creates an empty suggestion target for a paragraph awaiting its first manual translation', async () => {
    const harness = createHarness();
    harness.prisma.translation.findUnique.mockResolvedValue({
      ...translation,
      currentVersionId: null,
      currentVersion: null,
    });
    harness.prisma.translationVersion.create.mockResolvedValue({ id: 'ver-base' });
    await harness.service.addCorrection('tr1', corrector, { proposedText: 'أول اقتراح' });
    expect(harness.prisma.translationVersion.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        translationId: 'tr1',
        translatedText: '',
        model: 'manual-suggestion-base',
        isCurrent: true,
      }),
    }));
    expect(harness.prisma.translation.update).toHaveBeenCalledWith({
      where: { id: 'tr1' },
      data: { currentVersionId: 'ver-base' },
    });
    expect(harness.prisma.translationCorrection.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({ translationVersionId: 'ver-base' }),
    }));
  });

  it('loads only the current user’s correction for the selected paragraph', async () => {
    harness = createHarness({ id: 'corr1', state: 'PROPOSED', proposedText: 'Mine' });
    await harness.service.myCorrection('tr1', corrector);
    expect(harness.prisma.translationCorrection.findUnique).toHaveBeenCalledWith({
      where: { translationId_proposedById: { translationId: 'tr1', proposedById: 'user1' } },
      select: expect.objectContaining({ proposedText: true, state: true }),
    });
  });
});

describe('editing an existing correction', () => {
  const correction = {
    id: 'corr1',
    proposedById: 'user1',
    state: 'PROPOSED',
    translationVersion: { translation },
  };

  it('does not let another user edit someone else’s correction', async () => {
    const harness = createHarness();
    harness.prisma.translationCorrection.findUnique.mockResolvedValue({ ...correction, proposedById: 'other' });
    await expect(harness.service.updateCorrection('corr1', corrector, { proposedText: 'Hijack' }))
      .rejects.toThrow('You can only edit your own correction');
    expect(harness.prisma.translationCorrection.update).not.toHaveBeenCalled();
  });

  it('resubmits a rejected correction without creating a second credit entry', async () => {
    const harness = createHarness();
    harness.prisma.translationCorrection.findUnique.mockResolvedValue({ ...correction, state: 'REJECTED' });
    await harness.service.updateCorrection('corr1', corrector, { proposedText: 'Revised' });
    expect(harness.prisma.translationCorrection.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'corr1' },
      data: expect.objectContaining({ proposedText: 'Revised', state: 'PROPOSED', acceptedVersionId: null }),
    }));
    expect(harness.prisma.translationVote.deleteMany).toHaveBeenCalled();
    expect(harness.credits.record).not.toHaveBeenCalled();
    expect(harness.audit.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'CORRECTION_UPDATED' }));
  });

  it('refuses edits to an accepted correction', async () => {
    const harness = createHarness();
    harness.prisma.translationCorrection.findUnique.mockResolvedValue({ ...correction, state: 'ACCEPTED' });
    await expect(harness.service.updateCorrection('corr1', corrector, { proposedText: 'Revised' }))
      .rejects.toThrow('Accepted correction cannot be edited');
  });

  it('closes suggestions once the paragraph is approved', async () => {
    const harness = createHarness({ id: 'corr1', state: 'PROPOSED', proposedText: 'Mine' });
    harness.prisma.translation.findUnique.mockResolvedValue({ ...translation, status: 'APPROVED' });
    await expect(harness.service.addCorrection('tr1', corrector, { proposedText: 'Too late' }))
      .rejects.toThrow(/final/);
    expect(harness.prisma.translationCorrection.upsert).not.toHaveBeenCalled();
  });

  it('only opens manual suggestions for the requested target language', async () => {
    const harness = createHarness();
    harness.prisma.manualTranslationRequest.findFirst.mockResolvedValue(null);
    await expect(harness.service.addCorrection('tr1', corrector, { proposedText: 'Wrong language' }))
      .rejects.toThrow('Not permitted to correct this document');
    expect(harness.prisma.translationCorrection.upsert).not.toHaveBeenCalled();
  });

  it('keeps community corrections open on public documents without a manual request', async () => {
    const harness = createHarness();
    harness.prisma.translation.findUnique.mockResolvedValue({
      ...translation,
      document: { ...translation.document, visibility: 'PUBLIC', allowCommunityCorrections: true },
    });
    harness.prisma.manualTranslationRequest.findFirst.mockResolvedValue(null);
    await harness.service.addCorrection('tr1', corrector, { proposedText: 'Public suggestion' });
    expect(harness.prisma.translationCorrection.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({ proposedText: 'Public suggestion' }),
    }));
  });
});

describe('accepting a manual suggestion', () => {
  const reviewer = { ...corrector, id: 'reviewer1', permissions: ['translation:approve'] };
  const correction = {
    id: 'corr1',
    state: 'PROPOSED',
    proposedById: 'user1',
    proposedText: 'الترجمة المقترحة',
    proposedBy: { id: 'user1', email: corrector.email, displayName: 'Proposer Name' },
    translationVersion: {
      id: 'ver1',
      translation: {
        ...translation,
        targetLanguage: { id: 'lang-ar', code: 'ar' },
        document: { ...translation.document, visibility: 'PRIVATE' },
      },
    },
  };

  it('makes the accepted text canonical and final', async () => {
    const harness = createHarness();
    harness.prisma.translationCorrection.findUnique.mockResolvedValue(correction);
    const version = await harness.service.acceptCorrection('corr1', reviewer);
    expect(harness.prisma.translationVersion.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        translatedText: 'الترجمة المقترحة',
        approvedById: 'reviewer1',
        createdById: 'user1',
        isCurrent: true,
        metadata: expect.objectContaining({
          translatorName: 'Proposer Name',
          approvedByName: 'Corrector',
        }),
      }),
    }));
    expect(harness.prisma.translation.update).toHaveBeenCalledWith({
      where: { id: 'tr1' },
      data: { currentVersionId: 'ver2', status: 'APPROVED' },
    });
    expect(harness.prisma.translationCorrection.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ translationId: 'tr1', state: 'PROPOSED' }),
      data: { state: 'REJECTED' },
    }));
    expect(harness.audit.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'CORRECTION_ACCEPTED' }));
    expect(version.id).toBe('ver2');
  });

  it('does not reopen an already approved paragraph', async () => {
    const harness = createHarness();
    harness.prisma.translationCorrection.findUnique.mockResolvedValue({
      ...correction,
      translationVersion: {
        ...correction.translationVersion,
        translation: { ...translation, status: 'APPROVED', targetLanguage: { id: 'lang-ar', code: 'ar' } },
      },
    });
    await expect(harness.service.acceptCorrection('corr1', reviewer)).rejects.toThrow(/final/);
    expect(harness.prisma.translationVersion.create).not.toHaveBeenCalled();
  });

  it('lets the document owner approve a suggestion without the reviewer role', async () => {
    const harness = createHarness();
    harness.prisma.translationCorrection.findUnique.mockResolvedValue({
      ...correction,
      translationVersion: {
        ...correction.translationVersion,
        translation: {
          ...translation,
          document: { ...translation.document, ownerId: corrector.id },
          targetLanguage: { id: 'lang-ar', code: 'ar' },
        },
      },
    });
    await harness.service.acceptCorrection('corr1', corrector);
    expect(harness.prisma.translation.update).toHaveBeenCalledWith({
      where: { id: 'tr1' },
      data: { currentVersionId: 'ver2', status: 'APPROVED' },
    });
  });

  it('does not let an unrelated user approve a suggestion', async () => {
    const harness = createHarness();
    harness.prisma.translationCorrection.findUnique.mockResolvedValue(correction);
    await expect(harness.service.acceptCorrection('corr1', corrector))
      .rejects.toThrow(/owner permission required/);
    expect(harness.prisma.translationVersion.create).not.toHaveBeenCalled();
  });
});
