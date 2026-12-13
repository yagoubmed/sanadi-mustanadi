import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';
import { StorageService } from '../common/storage.service';
import { QueueService } from '../common/queue.service';
import { DocumentAccessService } from '../common/document-access.service';
import { AuditService } from '../common/audit.service';
import { AuthUser } from '../common/current-user.decorator';
import { exportRendererVersion, JOB, QUEUES } from '@sanadi/shared';

export type DownloadFormat = 'pdf' | 'docx' | 'txt' | 'md' | 'tex' | 'original';
export type DownloadKind = 'ORIGINAL' | 'TRANSLATION' | 'BILINGUAL';

@Injectable()
export class DownloadsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly queues: QueueService,
    private readonly access: DocumentAccessService,
    private readonly audit: AuditService,
  ) {}

  async available(documentId: string, user: AuthUser | undefined) {
    const doc = await this.access.assert(user, documentId, 'read');
    const languages = await this.prisma.documentLanguage.findMany({
      where: { documentId, isPublished: true },
      include: { language: true },
    });
    const files = await this.prisma.generatedFile.findMany({
      where: { documentId },
      orderBy: { createdAt: 'desc' },
    });
    const canOriginal = await this.access.can(user, doc, 'downloadOriginal');
    const canTranslations = await this.access.can(user, doc, 'downloadTranslations');
    return {
      original: {
        available: canOriginal,
        format: doc.originalFilename.split('.').pop()?.toLowerCase(),
        filename: doc.originalFilename,
      },
      translations: languages.map((l) => ({
        code: l.language.code,
        name: l.language.nameEn,
        available: canTranslations,
        formats: ['pdf', 'docx', 'txt', 'md', 'tex', 'bilingual'],
      })),
      generatedFiles: files,
    };
  }

  async request(
    documentId: string,
    user: AuthUser | undefined,
    input: { kind: DownloadKind; language?: string; format: DownloadFormat | 'bilingual' },
  ) {
    const doc = await this.access.assert(user, documentId, 'read');

    if (input.kind === 'ORIGINAL') {
      if (!(await this.access.can(user, doc, 'downloadOriginal'))) {
        throw new ForbiddenException('Downloading the original is not permitted');
      }
      const file = await this.prisma.generatedFile.create({
        data: {
          documentId,
          kind: 'ORIGINAL',
          format: doc.originalFilename.split('.').pop()?.toLowerCase() ?? 'bin',
          storageKey: doc.storageKey,
          fileSize: doc.fileSize,
          checksum: 'original',
        },
      });
      await this.recordDownload(doc.id, user, file.id, null, file.format, 'ORIGINAL');
      return { mode: 'READY', fileId: file.id };
    }

    if (!(await this.access.can(user, doc, 'downloadTranslations'))) {
      throw new ForbiddenException('Downloading translations is not permitted');
    }
    const language = await this.prisma.language.findUnique({ where: { code: input.language ?? '' } });
    if (!language) throw new BadRequestException('A valid target language is required');

    const docLang = await this.prisma.documentLanguage.findUnique({
      where: { documentId_languageId: { documentId, languageId: language.id } },
    });
    if (!docLang?.isPublished) throw new ForbiddenException('This translation is not published');

    const isBilingual = input.format === 'bilingual';
    const format = isBilingual ? 'pdf' : input.format;
    if (!['pdf', 'docx', 'txt', 'md', 'tex'].includes(format)) throw new BadRequestException('Unsupported export format');

    const approvedCount = await this.prisma.translation.count({
      where: { documentId, targetLanguageId: language.id, status: 'APPROVED' },
    });
    if (approvedCount === 0) throw new ForbiddenException('No approved translation segments available');

    const existing = await this.prisma.generatedFile.findFirst({
      where: {
        documentId,
        languageId: language.id,
        format,
        isBilingual,
        kind: isBilingual ? 'BILINGUAL' : 'TRANSLATION',
        // Only reuse files produced by the current renderer for this format.
        storageKey: { contains: `-${exportRendererVersion(format)}.` },
      },
      orderBy: { createdAt: 'desc' },
    });
    if (existing) {
      await this.recordDownload(doc.id, user, existing.id, language.id, format, isBilingual ? 'BILINGUAL' : 'TRANSLATION');
      return { mode: 'READY', fileId: existing.id };
    }

    const jobId = `${doc.id}-${language.code}-${format}-${isBilingual ? 'bi' : 'mono'}-${exportRendererVersion(format)}`;
    const exportQueue = this.queues.queue(QUEUES.EXPORT);
    const existingJob = await exportQueue.getJob(jobId);
    if (existingJob) {
      const state = await existingJob.getState();
      const result = existingJob.returnvalue as { fileId?: string; error?: string } | undefined;
      if (state === 'failed' || state === 'completed' || !result?.fileId) await existingJob.remove();
    }
    await this.queues.enqueue(QUEUES.EXPORT, JOB.EXPORT_FILE, {
      documentId: doc.id,
      languageCode: language.code,
      format,
      bilingual: isBilingual,
    }, jobId);

    await this.audit.log({
      actorId: user?.id, action: 'EXPORT_REQUESTED', entityType: 'Document', entityId: doc.id,
      metadata: { language: language.code, format, bilingual: isBilingual },
    });
    return { mode: 'QUEUED', jobId };
  }

  async status(jobId: string) {
    const job = await this.queues.queue(QUEUES.EXPORT).getJob(jobId);
    if (!job) throw new NotFoundException('Export job not found');
    const state = await job.getState();
    const result = job.returnvalue as { fileId?: string; error?: string } | undefined;
    // A failed BullMQ job has no return value, so expose failedReason; otherwise
    // the UI only sees state=failed and an empty error.
    const error = result?.error ?? (state === 'failed' ? job.failedReason ?? 'Export failed' : undefined);
    return { state, progress: job.progress, fileId: result?.fileId, error };
  }

  async url(fileId: string, user: AuthUser | undefined) {
    const file = await this.prisma.generatedFile.findUnique({ where: { id: fileId } });
    if (!file) throw new NotFoundException('Generated file not found');
    const doc = await this.access.assert(user, file.documentId, 'read');
    if (file.kind === 'ORIGINAL') {
      if (!(await this.access.can(user, doc, 'downloadOriginal'))) throw new ForbiddenException('Not permitted');
    } else if (!(await this.access.can(user, doc, 'downloadTranslations'))) {
      throw new ForbiddenException('Not permitted');
    }
    const filename = this.buildFilename(doc.title, file);
    const url = await this.storage.presignedGetUrl(file.storageKey, filename);
    await this.recordDownload(doc.id, user, file.id, file.languageId, file.format, file.kind);
    return { url, expiresInSeconds: Number(process.env.DOWNLOAD_URL_TTL_SECONDS ?? 900), filename };
  }

  async history(user: AuthUser | undefined, documentId?: string) {
    return this.prisma.downloadHistory.findMany({
      where: { ...(user ? { userId: user.id } : {}), ...(documentId ? { documentId } : {}) },
      include: { document: { select: { title: true } } },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
  }

  private async recordDownload(
    documentId: string,
    user: AuthUser | undefined,
    fileId: string | null,
    languageId: string | null,
    format: string,
    kind: string,
  ) {
    await this.prisma.downloadHistory.create({
      data: { documentId, userId: user?.id ?? null, generatedFileId: fileId, languageId, format, kind },
    });
    if (fileId) await this.prisma.generatedFile.update({ where: { id: fileId }, data: { expiresAt: new Date(Date.now() + 7 * 24 * 3600 * 1000) } });
  }

  private buildFilename(title: string, file: { languageId: string | null; format: string; kind: string }): string {
    const safe = title.replace(/[^a-zA-Z0-9\u0600-\u06FF\- ]/g, '_').slice(0, 60);
    const suffix = file.kind === 'ORIGINAL' ? 'original' : file.kind === 'BILINGUAL' ? 'bilingual' : 'translated';
    // Translated TeX is a ZIP project containing main.tex and the figures.
    const extension = file.kind !== 'ORIGINAL' && file.format === 'tex' ? 'zip' : file.format;
    return `${safe}-${suffix}.${extension}`;
  }
}
