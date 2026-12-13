import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import AdmZip from 'adm-zip';
import { JOB, LATEX_RENDERER_VERSION, QUEUES, latexCompileSchema, type LatexCompileData } from '@sanadi/shared';
import { PrismaService } from '../common/prisma.service';
import { StorageService } from '../common/storage.service';
import { QueueService } from '../common/queue.service';
import { DocumentAccessService } from '../common/document-access.service';
import { AuditService } from '../common/audit.service';
import { DownloadsService } from '../downloads/downloads.service';
import { AuthUser } from '../common/current-user.decorator';

interface CompileResult {
  fileId?: string;
  error?: string;
}

@Injectable()
export class LatexService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly queues: QueueService,
    private readonly access: DocumentAccessService,
    private readonly audit: AuditService,
    private readonly downloads: DownloadsService,
  ) {}

  /** Returns the current generated LaTeX source, or the export job that will create it. */
  async source(documentId: string, user: AuthUser | undefined, languageCode: string) {
    const doc = await this.access.assert(user, documentId, 'read');
    if (!(await this.access.can(user, doc, 'downloadTranslations'))) {
      throw new ForbiddenException('Downloading translations is not permitted');
    }
    const language = await this.prisma.language.findUnique({ where: { code: languageCode } });
    if (!language) throw new BadRequestException('A valid language is required');

    const file = await this.prisma.generatedFile.findFirst({
      where: {
        documentId,
        languageId: language.id,
        format: 'tex',
        kind: 'TRANSLATION',
        // Only ZIP bundles from the figure-preserving renderer.
        storageKey: { contains: `-${LATEX_RENDERER_VERSION}.` },
      },
      orderBy: { createdAt: 'desc' },
    });
    if (!file) {
      // A .tex upload or a ZIP LaTeX project already contains compilable source;
      // offer it until a translated export exists.
      if (/\.(tex|zip)$/i.test(doc.originalFilename) && await this.access.can(user, doc, 'downloadOriginal')) {
        const original = await this.storage.getObject(doc.storageKey);
        return { mode: 'READY' as const, fileId: doc.id, languageCode, origin: 'ORIGINAL' as const, source: latexSourceFromBundle(original) };
      }
      const requested = await this.downloads.request(documentId, user, {
        kind: 'TRANSLATION', language: languageCode, format: 'tex',
      });
      if (requested.mode === 'QUEUED') {
        if (!requested.jobId) throw new BadRequestException('LaTeX source export did not return a job id');
        return { mode: 'QUEUED' as const, jobId: requested.jobId };
      }
      if (!requested.fileId) throw new BadRequestException('LaTeX source export did not return a file id');
      return this.readSource(requested.fileId, languageCode);
    }
    return this.readSource(file.id, languageCode);
  }

  async compile(documentId: string, user: AuthUser, input: LatexCompileData) {
    const doc = await this.access.assert(user, documentId, 'read');
    if (!(await this.access.can(user, doc, 'downloadTranslations'))) {
      throw new ForbiddenException('Compiling translations is not permitted');
    }
    const language = await this.prisma.language.findUnique({ where: { code: input.languageCode } });
    if (!language) throw new BadRequestException('A valid language is required');

    const digest = createHash('sha256')
      .update(`${documentId}:${input.languageCode}:${user.id}:${input.source}`)
      .digest('hex')
      .slice(0, 20);
    const jobId = await this.queues.enqueue(QUEUES.LATEX, JOB.COMPILE_LATEX, {
      documentId,
      languageCode: input.languageCode,
      source: input.source,
      requestedById: user.id,
    }, `latex-${digest}`);

    await this.audit.log({
      actorId: user.id,
      action: 'LATEX_COMPILE_REQUESTED',
      entityType: 'Document',
      entityId: documentId,
      metadata: { language: input.languageCode, sourceBytes: Buffer.byteLength(input.source) },
    });
    return { jobId };
  }

  async compileStatus(jobId: string, user: AuthUser) {
    const job = await this.queues.queue(QUEUES.LATEX).getJob(jobId);
    if (!job) throw new NotFoundException('LaTeX compilation job not found');
    const documentId = String(job.data.documentId ?? '');
    await this.access.assert(user, documentId, 'read');
    const state = await job.getState();
    const result = job.returnvalue as CompileResult | undefined;
    const log = typeof job.data.compileLog === 'string' ? job.data.compileLog.slice(-6000) : undefined;
    return {
      state,
      progress: job.progress,
      fileId: result?.fileId,
      error: result?.error ?? job.failedReason ?? undefined,
      log,
    };
  }

  async previewUrl(fileId: string, user: AuthUser | undefined) {
    const file = await this.prisma.generatedFile.findUnique({ where: { id: fileId } });
    if (!file || file.kind !== 'LATEX_PREVIEW') throw new NotFoundException('LaTeX preview not found');
    const doc = await this.access.assert(user, file.documentId, 'read');
    if (!(await this.access.can(user, doc, 'downloadTranslations'))) {
      throw new ForbiddenException('Not permitted');
    }
    const title = doc.title.replace(/[^a-zA-Z0-9\u0600-\u06FF\- ]/g, '_').slice(0, 60);
    const filename = `${title}-latex-preview.pdf`;
    const url = await this.storage.presignedGetUrl(file.storageKey, filename, undefined, 'inline');
    return { url, filename };
  }

  private async readSource(fileId: string, languageCode: string) {
    const file = await this.prisma.generatedFile.findUnique({ where: { id: fileId } });
    if (!file) throw new NotFoundException('Generated LaTeX source not found');
    const buffer = await this.storage.getObject(file.storageKey);
    return { mode: 'READY' as const, fileId: file.id, languageCode, source: latexSourceFromBundle(buffer) };
  }
}

/** TeX exports are ZIP bundles; older or uploaded sources are plain .tex. */
export function latexSourceFromBundle(buffer: Buffer): string {
  if (buffer.subarray(0, 2).toString('latin1') !== 'PK') return buffer.toString('utf8');
  const zip = new AdmZip(buffer);
  const entry = zip.getEntry('main.tex')
    ?? zip.getEntries().find((candidate) => candidate.entryName.toLowerCase().endsWith('.tex'));
  return entry ? entry.getData().toString('utf8') : buffer.toString('utf8');
}
