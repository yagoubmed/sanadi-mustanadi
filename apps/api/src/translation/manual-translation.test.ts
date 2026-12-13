import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TranslationService } from './translation.service';

const translator = {
  id: 'user1',
  email: 'user@sanadi.local',
  displayName: 'Manual Translator',
  role: 'USER',
  permissions: ['translation:correct'],
};

const input = {
  targetLanguageCode: 'ar',
  items: [{ sourceBlockId: 'block1', text: 'فقرة مترجمة يدويًا' }],
};

const approvedTranslation = {
  id: 'tr1',
  documentId: 'doc1',
  status: 'PENDING',
  currentVersionId: 'ver2',
  currentVersion: { id: 'ver2', translatedText: input.items[0]!.text, origin: 'HUMAN', createdById: translator.id },
  document: { id: 'doc1', status: 'READY', originalLanguageId: 'lang-en', originalLanguage: { code: 'en' } },
  targetLanguageId: 'lang-ar',
  targetLanguage: { code: 'ar' },
  sourceBlockId: 'block1',
  sourceBlock: { text: 'Source paragraph', type: 'PARAGRAPH', wordCount: 2 },
};

function createHarness(existing: Record<string, unknown> | null = null) {
  const tx = {
    translation: {
      findUnique: vi.fn().mockResolvedValue(existing),
      create: vi.fn().mockResolvedValue({ id: 'tr1' }),
      update: vi.fn().mockResolvedValue({}),
    },
    translationVersion: {
      count: vi.fn().mockResolvedValue(existing ? 1 : 0),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      create: vi.fn().mockResolvedValue({ id: 'ver2' }),
    },
    translationCorrection: {
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
  };
  const prisma = {
    language: {
      findFirst: vi.fn().mockResolvedValue({ id: 'lang-ar', code: 'ar' }),
      findUnique: vi.fn().mockResolvedValue({ id: 'lang-ar', code: 'ar' }),
    },
    documentVersion: { findFirst: vi.fn().mockResolvedValue({ id: 'dv1' }) },
    contentBlock: { findMany: vi.fn().mockResolvedValue([{ id: 'block1', text: 'Source paragraph', wordCount: 2 }]) },
    translation: {
      findUnique: vi.fn().mockResolvedValue(approvedTranslation),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    translationVersion: {
      create: vi.fn(),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findUnique: vi.fn().mockResolvedValue({ origin: 'HUMAN', createdById: translator.id }),
    },
    translationCorrection: {
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    user: {
      findUnique: vi.fn().mockResolvedValue({ id: translator.id, email: translator.email, displayName: translator.displayName }),
    },
    approvalRecord: {
      create: vi.fn().mockResolvedValue({ id: 'approval1' }),
    },
    $transaction: vi.fn().mockImplementation((callback: (client: typeof tx) => Promise<unknown>) => callback(tx)),
  };
  const access = { assert: vi.fn().mockResolvedValue({ id: 'doc1', status: 'READY' }) };
  const audit = { log: vi.fn().mockResolvedValue(undefined) };
  const service = new TranslationService(prisma as never, access as never, audit as never);
  vi.spyOn(service as any, 'recordManualApproval').mockResolvedValue(null);
  vi.spyOn(service as any, 'recordApprovalProgress').mockResolvedValue(false);
  vi.spyOn(service as any, 'completeManualTranslationRequest').mockResolvedValue(false);
  return { service, prisma, tx, access, audit };
}

describe('manual translation workspace', () => {
  let harness: ReturnType<typeof createHarness>;

  beforeEach(() => {
    harness = createHarness();
  });

  it('stores a new human version and approves it immediately', async () => {
    const result = await harness.service.saveManualTranslations('doc1', translator, input);
    expect(result).toEqual({ saved: 1, skipped: 0, targetLanguageCode: 'ar' });
    expect(harness.access.assert).toHaveBeenCalledWith(translator, 'doc1', 'translate');
    expect(harness.tx.translation.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        sourceBlockId: 'block1',
        targetLanguageId: 'lang-ar',
        status: 'PENDING',
      }),
    }));
    expect(harness.tx.translationVersion.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        origin: 'HUMAN',
        provider: 'HUMAN',
        model: 'manual',
        createdById: translator.id,
        translatedText: input.items[0]!.text,
        approvedById: translator.id,
        approvedAt: expect.any(Date),
      }),
    }));
    expect(harness.tx.translation.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: 'APPROVED', currentVersionId: 'ver2' }),
    }));
    expect(harness.tx.translationCorrection.updateMany).toHaveBeenCalledWith({
      where: { translationId: 'tr1', state: 'PROPOSED' },
      data: { state: 'REJECTED' },
    });
    expect((harness.service as any).recordManualApproval).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'tr1' }),
      'ver2',
      translator,
      { firstApproval: true, source: 'manual-workspace' },
    );
    expect(harness.audit.log).toHaveBeenCalledWith(expect.objectContaining({
      action: 'MANUAL_TRANSLATION_SAVED',
      metadata: expect.objectContaining({ saved: 1, approved: 1 }),
    }));
  });

  it('replaces an existing pending translation with an approved human version', async () => {
    harness = createHarness({
      id: 'tr1',
      status: 'PENDING',
      currentVersion: { id: 'ver1', translatedText: 'ترجمة قديمة' },
    });
    const result = await harness.service.saveManualTranslations('doc1', translator, input);
    expect(result.saved).toBe(1);
    expect(harness.tx.translation.create).not.toHaveBeenCalled();
    expect(harness.tx.translationVersion.updateMany).toHaveBeenCalledWith({
      where: { translationId: 'tr1', isCurrent: true },
      data: { isCurrent: false },
    });
  });

  it('lets a translator edit an already approved paragraph and keeps it approved', async () => {
    harness = createHarness({
      id: 'tr1',
      status: 'APPROVED',
      currentVersion: { id: 'ver1', translatedText: 'ترجمة معتمدة قديمة' },
    });
    const result = await harness.service.saveManualTranslations('doc1', translator, input);
    expect(result.saved).toBe(1);
    expect(harness.tx.translationVersion.create).toHaveBeenCalled();
    expect(harness.tx.translation.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: 'APPROVED' }),
    }));
    expect((harness.service as any).recordManualApproval).toHaveBeenCalledWith(
      expect.anything(),
      'ver2',
      translator,
      { firstApproval: false, source: 'manual-workspace' },
    );
  });

  it('skips unchanged and empty fields without creating versions', async () => {
    harness = createHarness({
      id: 'tr1',
      status: 'APPROVED',
      currentVersion: { id: 'ver1', translatedText: input.items[0]!.text },
    });
    const result = await harness.service.saveManualTranslations('doc1', translator, {
      targetLanguageCode: 'ar',
      items: [input.items[0]!, { sourceBlockId: 'block1', text: '   ' }],
    });
    expect(result).toEqual({ saved: 0, skipped: 2, targetLanguageCode: 'ar' });
    expect(harness.tx.translationVersion.create).not.toHaveBeenCalled();
  });

  it('requires the correction permission', async () => {
    await expect(harness.service.saveManualTranslations('doc1', {
      ...translator,
      permissions: ['document:upload'],
    }, input)).rejects.toThrow(/Correction permission required/);
  });

  it('rejects paragraphs that do not belong to the document', async () => {
    harness.prisma.contentBlock.findMany.mockResolvedValueOnce([]);
    await expect(harness.service.saveManualTranslations('doc1', translator, input))
      .rejects.toThrow(/do not belong to this document/);
  });
});

describe('per-paragraph manual approval', () => {
  it('approves the current saved paragraph for any translator', async () => {
    const harness = createHarness();
    const result = await harness.service.approveManualTranslation('tr1', translator);
    expect(result).toEqual({ id: 'tr1', status: 'APPROVED', text: input.items[0]!.text });
    expect(harness.access.assert).toHaveBeenCalledWith(translator, 'doc1', 'translate');
    expect(harness.prisma.translation.updateMany).toHaveBeenCalledWith({
      where: { id: 'tr1', status: { not: 'APPROVED' } },
      data: { status: 'APPROVED' },
    });
    expect(harness.prisma.translationVersion.updateMany).toHaveBeenCalledWith({
      where: { translationId: 'tr1', isCurrent: true },
      data: { approvedAt: expect.any(Date), approvedById: translator.id },
    });
    expect(harness.prisma.translationCorrection.updateMany).toHaveBeenCalledWith({
      where: { translationId: 'tr1', state: 'PROPOSED' },
      data: { state: 'REJECTED' },
    });
    expect((harness.service as any).recordManualApproval).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'tr1' }),
      'ver2',
      translator,
      { firstApproval: true, source: 'manual-approval' },
    );
    expect(harness.audit.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'MANUAL_TRANSLATION_APPROVED' }));
  });

  it('is idempotent for an already approved paragraph', async () => {
    const harness = createHarness();
    harness.prisma.translation.findUnique.mockResolvedValue({ ...approvedTranslation, status: 'APPROVED' });
    const result = await harness.service.approveManualTranslation('tr1', translator);
    expect(result.status).toBe('APPROVED');
    expect(harness.prisma.translation.updateMany).not.toHaveBeenCalled();
    expect((harness.service as any).recordManualApproval).not.toHaveBeenCalled();
  });

  it('refuses to approve an empty paragraph', async () => {
    const harness = createHarness();
    harness.prisma.translation.findUnique.mockResolvedValue({
      ...approvedTranslation,
      currentVersion: { ...approvedTranslation.currentVersion, translatedText: '   ' },
    });
    await expect(harness.service.approveManualTranslation('tr1', translator))
      .rejects.toThrow('No translated text to approve');
  });

  it('requires the correction permission', async () => {
    const harness = createHarness();
    await expect(harness.service.approveManualTranslation('tr1', {
      ...translator,
      permissions: [],
    })).rejects.toThrow(/Correction permission required/);
  });
});
