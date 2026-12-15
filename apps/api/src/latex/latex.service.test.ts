import { NotFoundException } from '@nestjs/common';
import AdmZip from 'adm-zip';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LatexService } from './latex.service';
import { AuthUser } from '../common/current-user.decorator';

const user: AuthUser = {
  id: 'u1',
  email: 'u1@sanadi.local',
  displayName: 'Test User',
  role: 'USER',
  permissions: ['download:translation'],
};

const source = '\\documentclass{article}\n\\begin{document}\nSANADI\n\\end{document}\n';

function createHarness() {
  const doc = {
    id: 'doc1',
    title: 'Test / Document',
    visibility: 'PUBLIC',
    originalFilename: 'paper.tex',
    storageKey: 'uploads/paper.tex',
  };
  const prisma = {
    language: { findUnique: vi.fn().mockResolvedValue({ id: 'lang-ar', code: 'ar' }) },
    generatedFile: {
      findFirst: vi.fn().mockResolvedValue({ id: 'file1' }),
      findUnique: vi.fn().mockResolvedValue({ id: 'file1', documentId: 'doc1', kind: 'LATEX_PREVIEW', storageKey: 'generated/preview.pdf' }),
    },
  };
  const access = { assert: vi.fn().mockResolvedValue(doc), can: vi.fn().mockResolvedValue(true) };
  const queues = { enqueue: vi.fn().mockResolvedValue('job1'), queue: vi.fn() };
  const storage = {
    getObject: vi.fn().mockResolvedValue(Buffer.from(source, 'utf8')),
    presignedGetUrl: vi.fn().mockResolvedValue('https://example.test/preview.pdf'),
  };
  const audit = { log: vi.fn().mockResolvedValue(undefined) };
  const downloads = {
    request: vi.fn().mockResolvedValue({ mode: 'QUEUED', jobId: 'export-job' }),
  };
  const service = new LatexService(
    prisma as never, storage as never, queues as never, access as never,
    audit as never, downloads as never,
  );
  return { service, prisma, access, queues, storage, audit, downloads, doc };
}

describe('LaTeX workspace service', () => {
  let harness: ReturnType<typeof createHarness>;

  beforeEach(() => { harness = createHarness(); });

  it('returns generated LaTeX source as text', async () => {
    const result = await harness.service.source('doc1', user, 'ar');
    expect(result).toMatchObject({ mode: 'READY', source });
    expect(harness.storage.getObject).toHaveBeenCalled();
  });

  it('extracts main.tex from a TeX ZIP bundle', async () => {
    const zip = new AdmZip();
    zip.addFile('main.tex', Buffer.from(source, 'utf8'));
    zip.addFile('images/image-0001.png', Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    harness.storage.getObject.mockResolvedValue(zip.toBuffer());

    const result = await harness.service.source('doc1', user, 'ar');
    expect(result).toMatchObject({ mode: 'READY', source });
  });

  it('loads the uploaded .tex source before a translated export exists', async () => {
    harness.prisma.generatedFile.findFirst.mockResolvedValue(null);
    const result = await harness.service.source('doc1', user, 'ar');
    expect(result).toMatchObject({ mode: 'READY', origin: 'ORIGINAL', source });
    expect(harness.downloads.request).not.toHaveBeenCalled();
  });

  it('loads main.tex from an uploaded LaTeX ZIP project before a translated export exists', async () => {
    harness.prisma.generatedFile.findFirst.mockResolvedValue(null);
    harness.access.assert.mockResolvedValue({
      ...harness.doc, originalFilename: 'paper.zip', storageKey: 'uploads/paper.zip',
    });
    const zip = new AdmZip();
    zip.addFile('paper/main.tex', Buffer.from(source, 'utf8'));
    zip.addFile('paper/images/image-0001.png', Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    harness.storage.getObject.mockResolvedValue(zip.toBuffer());

    const result = await harness.service.source('doc1', user, 'ar');
    expect(result).toMatchObject({ mode: 'READY', origin: 'ORIGINAL', source });
    expect(harness.downloads.request).not.toHaveBeenCalled();
  });

  it('queues a TeX export when no source file exists yet', async () => {
    harness.prisma.generatedFile.findFirst.mockResolvedValue(null);
    harness.access.assert.mockResolvedValue({ ...harness.doc, originalFilename: 'paper.pdf' });
    const result = await harness.service.source('doc1', user, 'ar');
    expect(result).toEqual({ mode: 'QUEUED', jobId: 'export-job' });
    expect(harness.downloads.request).toHaveBeenCalledWith('doc1', user, {
      kind: 'TRANSLATION', language: 'ar', format: 'tex',
    });
  });

  it('queues compilation with a stable idempotency key and audits it', async () => {
    const result = await harness.service.compile('doc1', user, { source, languageCode: 'ar' });
    expect(result).toEqual({ jobId: 'job1' });
    expect(harness.queues.enqueue).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(String),
      expect.objectContaining({ documentId: 'doc1', languageCode: 'ar', source }),
      expect.stringMatching(/^latex-/),
    );
    expect(harness.audit.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'LATEX_COMPILE_REQUESTED' }));
  });

  it('only previews files created by the LaTeX compiler', async () => {
    harness.prisma.generatedFile.findUnique.mockResolvedValue({ id: 'file2', documentId: 'doc1', kind: 'TRANSLATION', storageKey: 'x' });
    await expect(harness.service.previewUrl('file2', user)).rejects.toThrow(NotFoundException);
  });

  it('requests an inline signed preview URL', async () => {
    const result = await harness.service.previewUrl('file1', user);
    expect(result.filename).toBe('Test _ Document-latex-preview.pdf');
    expect(harness.storage.presignedGetUrl).toHaveBeenCalledWith('generated/preview.pdf', result.filename, undefined, 'inline');
  });
});
