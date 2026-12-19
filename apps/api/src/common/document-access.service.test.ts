import { describe, expect, it, vi } from 'vitest';
import { DocumentAccessService } from './document-access.service';

const document = {
  id: 'doc1',
  ownerId: 'owner1',
  visibility: 'PRIVATE',
  underCopyrightReview: false,
  allowOnlineRead: false,
  allowDownloadOriginal: false,
  allowDownloadTranslations: false,
  allowCommunityCorrections: false,
  status: 'READY',
};

const translator = {
  id: 'translator1',
  email: 'translator@sanadi.local',
  displayName: 'Translator',
  role: 'TRANSLATOR',
  permissions: ['translation:correct'],
};

function createHarness(
  openRequest: { id: string } | null = null,
  humanWork: { id: string } | null = null,
  grant: Record<string, boolean> | null = null,
) {
  const prisma = {
    documentPermission: { findUnique: vi.fn().mockResolvedValue(grant) },
    manualTranslationRequest: { findFirst: vi.fn().mockResolvedValue(openRequest) },
    translation: { findFirst: vi.fn().mockResolvedValue(humanWork) },
  };
  const service = new DocumentAccessService(prisma as never);
  return { service, prisma };
}

describe('document access for manual translation requests', () => {
  it('lets a translator read a private document with a manual request', async () => {
    const { service, prisma } = createHarness({ id: 'req1' });
    await expect(service.can(translator, document as never, 'read')).resolves.toBe(true);
    expect(prisma.manualTranslationRequest.findFirst).toHaveBeenCalledWith({
      where: { documentId: 'doc1' },
      select: { id: true },
    });
  });

  it('opens correction and manual workspace access for the request', async () => {
    const { service } = createHarness({ id: 'req1' });
    await expect(service.can(translator, document as never, 'correct')).resolves.toBe(true);
    await expect(service.can(translator, document as never, 'translate')).resolves.toBe(true);
  });

  it('keeps the manual translation accessible after the request completes', async () => {
    const { service } = createHarness({ id: 'req1' });
    await expect(service.can(translator, document as never, 'read')).resolves.toBe(true);
    await expect(service.can(translator, document as never, 'translate')).resolves.toBe(true);
  });

  it('keeps the private document closed without a manual request or human work', async () => {
    const { service, prisma } = createHarness(null, null);
    await expect(service.can(translator, document as never, 'read')).resolves.toBe(false);
    await expect(service.can(translator, document as never, 'translate')).resolves.toBe(false);
    expect(prisma.translation.findFirst).toHaveBeenCalledWith({
      where: {
        documentId: 'doc1',
        currentVersion: { is: { origin: 'HUMAN', translatedText: { not: '' } } },
      },
      select: { id: true },
    });
  });

  it('opens manual work that exists without a request row', async () => {
    const { service } = createHarness(null, { id: 'tr1' });
    await expect(service.can(translator, document as never, 'read')).resolves.toBe(true);
    await expect(service.can(translator, document as never, 'correct')).resolves.toBe(true);
    await expect(service.can(translator, document as never, 'translate')).resolves.toBe(true);
    await expect(service.can(translator, document as never, 'downloadOriginal')).resolves.toBe(false);
  });

  it('does not let signed-in readers without translation permission through', async () => {
    const { service, prisma } = createHarness({ id: 'req1' });
    const reader = { ...translator, role: 'USER', permissions: [] };
    await expect(service.can(reader, document as never, 'read')).resolves.toBe(false);
    expect(prisma.manualTranslationRequest.findFirst).not.toHaveBeenCalled();
  });

  it('does not open download access through a manual request', async () => {
    const { service } = createHarness({ id: 'req1' });
    await expect(service.can(translator, document as never, 'downloadOriginal')).resolves.toBe(false);
  });

  it('still lets the owner and admins read without a request', async () => {
    const { service, prisma } = createHarness(null);
    await expect(service.can({ ...translator, id: 'owner1' }, document as never, 'read')).resolves.toBe(true);
    await expect(service.can({ ...translator, role: 'ADMIN' }, document as never, 'read')).resolves.toBe(true);
    expect(prisma.manualTranslationRequest.findFirst).not.toHaveBeenCalled();
  });

  it('honors per-user document permissions for each action', async () => {
    const { service, prisma } = createHarness(null, null, {
      canRead: true,
      canDownloadOriginal: false,
      canDownloadTranslations: true,
      canTranslate: false,
      canCorrect: false,
    });

    await expect(service.can(translator, document as never, 'read')).resolves.toBe(true);
    await expect(service.can(translator, document as never, 'downloadOriginal')).resolves.toBe(false);
    await expect(service.can(translator, document as never, 'downloadTranslations')).resolves.toBe(true);
    expect(prisma.documentPermission.findUnique).toHaveBeenCalled();
  });

  it('denies access while a document is under copyright review', async () => {
    const { service, prisma } = createHarness({ id: 'req1' });

    await expect(service.can(translator, { ...document, underCopyrightReview: true } as never, 'read'))
      .resolves.toBe(false);
    expect(prisma.documentPermission.findUnique).not.toHaveBeenCalled();
  });
});
