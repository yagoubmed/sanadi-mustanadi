import { ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { AuthUser } from '../common/current-user.decorator';
import { DocumentsService } from './documents.service';

const admin: AuthUser = {
  id: 'admin-1',
  email: 'admin@sanadi.local',
  displayName: 'Administrator',
  role: 'ADMIN',
  permissions: ['translation:request'],
};

const doc = {
  id: 'doc-1',
  allowAiTranslation: true,
  status: 'READY',
  storageKey: 'documents/doc-1/original.pdf',
  coverStorageKey: 'documents/doc-1/cover.png',
};

function harness() {
  const prisma = {
    aIProvider: {
      findFirst: vi.fn().mockResolvedValue({ id: 'provider-1', code: 'gemini', isEnabled: true }),
    },
    language: {
      findUnique: vi.fn().mockResolvedValue({ id: 'lang-ar', code: 'ar', isTargetEnabled: true }),
    },
    translationTask: {
      findUnique: vi.fn().mockResolvedValue(null),
      findFirst: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue({ id: 'task-1' }),
      findUniqueOrThrow: vi.fn().mockResolvedValue({
        id: 'task-1',
        status: 'QUEUED',
        targetLanguage: { id: 'lang-ar', code: 'ar', nameEn: 'Arabic' },
        provider: { code: 'gemini', displayName: 'Google Gemini' },
        model: null,
      }),
    },
    translation: { count: vi.fn().mockResolvedValue(0) },
    documentLanguage: { upsert: vi.fn().mockResolvedValue({}) },
    generatedFile: {
      findMany: vi.fn().mockResolvedValue([{ storageKey: 'exports/doc-1/arabic.pdf' }]),
    },
    document: { delete: vi.fn().mockResolvedValue(doc) },
  };
  const storage = { removeObject: vi.fn().mockResolvedValue(undefined) };
  const queues = { enqueue: vi.fn().mockResolvedValue(undefined) };
  const access = {
    assert: vi.fn().mockResolvedValue(doc),
    can: vi.fn().mockResolvedValue(true),
  };
  const audit = { log: vi.fn().mockResolvedValue(undefined) };
  const visualReview = { sanitizeVisual: vi.fn((visual) => visual) };
  const virusScan = { scanBuffer: vi.fn().mockResolvedValue(undefined) };
  const service = new DocumentsService(
    prisma as never,
    storage as never,
    queues as never,
    access as never,
    audit as never,
    visualReview as never,
    virusScan as never,
  );
  return { service, prisma, storage, queues, access, audit, virusScan };
}

describe('document actions', () => {
  it('returns an enriched task DTO immediately after requesting translation', async () => {
    const { service, prisma, queues } = harness();

    const result = await service.requestTranslation('doc-1', admin, {
      targetLanguageCodes: ['ar'],
      style: 'academic',
      qualityLevel: 'standard',
      useTerminology: true,
      useTranslationMemory: true,
      idempotencyKey: 'doc-1:ar:test',
    });

    expect(result[0]!.targetLanguage).toMatchObject({ code: 'ar', nameEn: 'Arabic' });
    expect(prisma.translationTask.findUniqueOrThrow).toHaveBeenCalledWith({
      where: { id: 'task-1' },
      include: { targetLanguage: true, provider: true, model: true },
    });
    expect(queues.enqueue).toHaveBeenCalled();
  });

  it('reuses an in-flight task instead of enqueueing a duplicate AI run', async () => {
    const { service, prisma, queues } = harness();
    const active = { id: 'task-active', status: 'RUNNING' };
    prisma.translationTask.findFirst.mockResolvedValueOnce(active);

    const result = await service.requestTranslation('doc-1', admin, {
      targetLanguageCodes: ['ar'],
      style: 'academic',
      qualityLevel: 'standard',
      useTerminology: true,
      useTranslationMemory: true,
      idempotencyKey: 'doc-1:ar:second-click',
    });

    expect(result).toHaveLength(1);
    expect(prisma.translationTask.create).not.toHaveBeenCalled();
    expect(queues.enqueue).not.toHaveBeenCalled();
  });

  it('deletes document rows and every owned storage object, then audits the action', async () => {
    const { service, prisma, storage, audit } = harness();

    await expect(service.remove('doc-1', admin)).resolves.toEqual({ deleted: true });

    expect(prisma.generatedFile.findMany).toHaveBeenCalledWith({
      where: { documentId: 'doc-1' },
      select: { storageKey: true },
    });
    expect(prisma.document.delete).toHaveBeenCalledWith({ where: { id: 'doc-1' } });
    expect(storage.removeObject.mock.calls.map(([key]) => key)).toEqual(expect.arrayContaining([
      'documents/doc-1/original.pdf',
      'documents/doc-1/cover.png',
      'exports/doc-1/arabic.pdf',
    ]));
    expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({
      actorId: admin.id,
      action: 'DOCUMENT_DELETE',
      entityType: 'Document',
      entityId: 'doc-1',
    }));
  });

  it('rejects uploading identical file content for the same owner', async () => {
    const prisma = {
      language: { findUnique: vi.fn().mockResolvedValue({ id: 'lang-en', code: 'en' }) },
      documentCategory: { findUnique: vi.fn().mockResolvedValue(null) },
      document: { findFirst: vi.fn().mockResolvedValue({ id: 'existing-1', title: 'Existing copy' }) },
    };
    const storage = {
      buildKey: vi.fn().mockReturnValue('originals/probe.txt'),
      putObject: vi.fn().mockResolvedValue(undefined),
    };
    const queues = { enqueue: vi.fn().mockResolvedValue(undefined) };
    const access = { assert: vi.fn(), can: vi.fn() };
    const audit = { log: vi.fn().mockResolvedValue(undefined) };
    const service = new DocumentsService(
      prisma as never,
      storage as never,
      queues as never,
      access as never,
      audit as never,
      { sanitizeVisual: vi.fn() } as never,
      { scanBuffer: vi.fn().mockResolvedValue(undefined) } as never,
    );
    const file = {
      originalname: 'probe.txt',
      mimetype: 'text/plain',
      size: 5,
      buffer: Buffer.from('probe'),
    } as Express.Multer.File;

    await expect(service.upload({
      file,
      user: admin,
      metadata: {
        title: 'Duplicate probe',
        originalLanguageCode: 'en',
        copyrightStatus: 'USER_OWNED',
      },
    })).rejects.toThrow(ConflictException);

    expect(prisma.document.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ ownerId: admin.id, contentHash: expect.any(String) }),
    }));
    expect(storage.putObject).not.toHaveBeenCalled();
    expect(queues.enqueue).not.toHaveBeenCalled();
  });

  it('rejects an invalid cover before storing the original document', async () => {
    const prisma = {
      language: { findUnique: vi.fn() },
      documentCategory: { findUnique: vi.fn() },
      document: { findFirst: vi.fn() },
    };
    const storage = {
      buildKey: vi.fn().mockReturnValue('originals/probe.txt'),
      putObject: vi.fn().mockResolvedValue(undefined),
    };
    const service = new DocumentsService(
      prisma as never,
      storage as never,
      { enqueue: vi.fn() } as never,
      { assert: vi.fn(), can: vi.fn() } as never,
      { log: vi.fn() } as never,
      { sanitizeVisual: vi.fn() } as never,
      { scanBuffer: vi.fn().mockResolvedValue(undefined) } as never,
    );
    const file = {
      originalname: 'probe.txt',
      mimetype: 'text/plain',
      size: 5,
      buffer: Buffer.from('probe'),
    } as Express.Multer.File;
    const cover = {
      originalname: 'cover.svg',
      mimetype: 'image/svg+xml',
      size: 20,
      buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'),
    } as Express.Multer.File;

    await expect(service.upload({
      file,
      cover,
      user: admin,
      metadata: { title: 'Cover probe', originalLanguageCode: 'en', copyrightStatus: 'USER_OWNED' },
    })).rejects.toThrow(/Cover must be a valid JPEG, PNG or WebP image/);

    expect(storage.putObject).not.toHaveBeenCalled();
    expect(prisma.document.findFirst).not.toHaveBeenCalled();
  });

  it('stores a validated cover and links it to the created document', async () => {
    const prisma = {
      language: { findUnique: vi.fn().mockResolvedValue({ id: 'lang-en', code: 'en' }) },
      documentCategory: { findUnique: vi.fn().mockResolvedValue(null) },
      document: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: 'doc-cover' }),
      },
    };
    const storage = {
      buildKey: vi.fn()
        .mockReturnValueOnce('originals/probe.txt')
        .mockReturnValueOnce('covers/cover.png'),
      putObject: vi.fn().mockResolvedValue(undefined),
      presignedGetUrl: vi.fn(),
    };
    const service = new DocumentsService(
      prisma as never,
      storage as never,
      { enqueue: vi.fn().mockResolvedValue(undefined) } as never,
      { assert: vi.fn(), can: vi.fn() } as never,
      { log: vi.fn().mockResolvedValue(undefined) } as never,
      { sanitizeVisual: vi.fn() } as never,
      { scanBuffer: vi.fn().mockResolvedValue(undefined) } as never,
    );
    vi.spyOn(service, 'getById').mockResolvedValue({ id: 'doc-cover' } as never);
    const file = {
      originalname: 'probe.txt',
      mimetype: 'text/plain',
      size: 5,
      buffer: Buffer.from('probe'),
    } as Express.Multer.File;
    const cover = {
      originalname: 'cover.png',
      mimetype: 'image/png',
      size: 8,
      buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    } as Express.Multer.File;

    await service.upload({
      file,
      cover,
      user: admin,
      metadata: { title: 'Cover probe', originalLanguageCode: 'en', copyrightStatus: 'USER_OWNED' },
    });

    expect(storage.putObject).toHaveBeenCalledWith('covers/cover.png', cover.buffer, 'image/png');
    expect(prisma.document.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ coverStorageKey: 'covers/cover.png' }),
    }));
  });
});
