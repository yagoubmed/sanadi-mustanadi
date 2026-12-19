import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DownloadsService } from './downloads.service';
import { AuthUser } from '../common/current-user.decorator';

const user: AuthUser = {
  id: 'u1',
  email: 'u1@sanadi.local',
  displayName: 'Test User',
  role: 'USER',
  permissions: ['download:original', 'download:translation'],
};

function createHarness(overrides: { approvedCount?: number; published?: boolean; existingFile?: unknown } = {}) {
  const doc = {
    id: 'doc1',
    title: 'Test Document',
    originalFilename: 'source.pdf',
    storageKey: 'uploads/source.pdf',
    fileSize: 1024,
    visibility: 'PUBLIC',
  };
  const prisma = {
    language: { findUnique: vi.fn().mockResolvedValue({ id: 'lang-ar', code: 'ar' }) },
    documentLanguage: {
      findUnique: vi.fn().mockResolvedValue({ isPublished: overrides.published ?? true }),
    },
    translation: { count: vi.fn().mockResolvedValue(overrides.approvedCount ?? 3) },
    generatedFile: {
      findFirst: vi.fn().mockResolvedValue(overrides.existingFile ?? null),
      findUnique: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue({ id: 'file1' }),
      update: vi.fn().mockResolvedValue({}),
    },
    downloadHistory: { create: vi.fn().mockResolvedValue({}) },
  };
  const access = {
    assert: vi.fn().mockResolvedValue(doc),
    can: vi.fn().mockResolvedValue(true),
  };
  const queues = {
    queue: vi.fn().mockReturnValue({ getJob: vi.fn().mockResolvedValue(null) }),
    enqueue: vi.fn().mockResolvedValue('job1'),
  };
  const audit = { log: vi.fn().mockResolvedValue(undefined) };
  const storage = { presignedGetUrl: vi.fn().mockResolvedValue('https://storage.example.test/signed-file') };
  const service = new DownloadsService(prisma as never, storage as never, queues as never, access as never, audit as never);
  return { service, prisma, access, queues, storage };
}

describe('download request validation', () => {
  let harness: ReturnType<typeof createHarness>;

  beforeEach(() => {
    harness = createHarness();
  });

  it('requires a valid target language for translated downloads', async () => {
    harness.prisma.language.findUnique.mockResolvedValue(null);
    await expect(harness.service.request('doc1', user, {
      kind: 'TRANSLATION', language: 'zz', format: 'pdf',
    })).rejects.toThrow(BadRequestException);
  });

  it('rejects an unsupported export format', async () => {
    await expect(harness.service.request('doc1', user, {
      kind: 'TRANSLATION', language: 'ar', format: 'exe' as never,
    })).rejects.toThrow('Unsupported export format');
  });

  it('accepts LaTeX as a translated export format', async () => {
    const result = await harness.service.request('doc1', user, {
      kind: 'TRANSLATION', language: 'ar', format: 'tex',
    });
    expect(result).toMatchObject({ mode: 'QUEUED', jobId: expect.stringContaining('doc1-ar-tex') });
    expect(harness.queues.enqueue).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(String),
      expect.objectContaining({ format: 'tex', bilingual: false }),
      expect.any(String),
    );
  });

  it('rejects downloads of unpublished language editions', async () => {
    harness = createHarness({ published: false });
    await expect(harness.service.request('doc1', user, {
      kind: 'TRANSLATION', language: 'ar', format: 'pdf',
    })).rejects.toThrow(ForbiddenException);
  });

  it('rejects translated downloads without approved segments', async () => {
    harness = createHarness({ approvedCount: 0 });
    await expect(harness.service.request('doc1', user, {
      kind: 'TRANSLATION', language: 'ar', format: 'pdf',
    })).rejects.toThrow('No approved translation segments available');
  });

  it('maps bilingual requests to a PDF export job with bilingual=true', async () => {
    const result = await harness.service.request('doc1', user, {
      kind: 'BILINGUAL', language: 'ar', format: 'bilingual',
    });
    expect(result).toMatchObject({ mode: 'QUEUED', jobId: expect.stringContaining('doc1-ar-pdf-bi') });
    expect(harness.queues.enqueue).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(String),
      expect.objectContaining({ format: 'pdf', bilingual: true }),
      expect.any(String),
    );
  });

  it('reuses an existing generated file and records the download', async () => {
    harness = createHarness({ existingFile: { id: 'existing1' } });
    const result = await harness.service.request('doc1', user, {
      kind: 'TRANSLATION', language: 'ar', format: 'docx',
    });
    expect(result).toEqual({ mode: 'READY', fileId: 'existing1' });
    expect(harness.prisma.downloadHistory.create).toHaveBeenCalled();
    expect(harness.queues.enqueue).not.toHaveBeenCalled();
  });

  it('respects disabled original-download permission', async () => {
    harness.access.can.mockResolvedValue(false);
    await expect(harness.service.request('doc1', user, { kind: 'ORIGINAL', format: 'original' }))
      .rejects.toThrow('Downloading the original is not permitted');
  });

  it('creates signed storage downloads only after document and download permission checks', async () => {
    const file = {
      id: 'file1', documentId: 'doc1', languageId: null, format: 'pdf',
      kind: 'ORIGINAL', storageKey: 'uploads/source.pdf',
    };
    harness.prisma.generatedFile.findUnique.mockResolvedValue(file);

    await expect(harness.service.url('file1', user)).resolves.toMatchObject({
      url: 'https://storage.example.test/signed-file',
      filename: 'Test Document-original.pdf',
    });
    expect(harness.access.assert).toHaveBeenCalledWith(user, 'doc1', 'read');
    expect(harness.access.can).toHaveBeenCalledWith(user, expect.anything(), 'downloadOriginal');
    expect(harness.storage.presignedGetUrl).toHaveBeenCalledWith(
      'uploads/source.pdf',
      'Test Document-original.pdf',
    );
    expect(harness.prisma.downloadHistory.create).toHaveBeenCalled();
  });

  it('does not create a signed URL when the caller lacks document download permission', async () => {
    harness.prisma.generatedFile.findUnique.mockResolvedValue({
      id: 'file1', documentId: 'doc1', languageId: null, format: 'pdf',
      kind: 'ORIGINAL', storageKey: 'uploads/source.pdf',
    });
    harness.access.can.mockResolvedValue(false);

    await expect(harness.service.url('file1', user)).rejects.toThrow('Not permitted');
    expect(harness.storage.presignedGetUrl).not.toHaveBeenCalled();
    expect(harness.prisma.downloadHistory.create).not.toHaveBeenCalled();
  });

  it('reports the failure reason when an export job fails', async () => {
    harness.queues.queue.mockReturnValue({
      getJob: vi.fn().mockResolvedValue({
        getState: vi.fn().mockResolvedValue('failed'),
        progress: 0,
        returnvalue: undefined,
        failedReason: 'Invalid bucket name: "sanadi"',
      }),
    });
    await expect(harness.service.status('job1')).resolves.toEqual({
      state: 'failed',
      progress: 0,
      fileId: undefined,
      error: 'Invalid bucket name: "sanadi"',
    });
  });

  it('names translated TeX downloads as ZIP bundles but keeps original .tex uploads as .tex', () => {
    const build = (harness.service as unknown as {
      buildFilename: (title: string, file: { languageId: string | null; format: string; kind: string }) => string;
    }).buildFilename.bind(harness.service);
    expect(build('Test Document', { languageId: 'lang-ar', format: 'tex', kind: 'TRANSLATION' }))
      .toBe('Test Document-translated.zip');
    expect(build('Test Document', { languageId: 'lang-ar', format: 'tex', kind: 'BILINGUAL' }))
      .toBe('Test Document-bilingual.zip');
    expect(build('Test Document', { languageId: null, format: 'tex', kind: 'ORIGINAL' }))
      .toBe('Test Document-original.tex');
  });
});
