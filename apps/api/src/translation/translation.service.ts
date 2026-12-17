import { BadRequestException, ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';
import { DocumentAccessService } from '../common/document-access.service';
import { AuditService } from '../common/audit.service';
import { AuthUser } from '../common/current-user.decorator';
import { CreditsService, countWords } from '../credits/credits.service';
import {
  buildTranslationCredit, embedText, isSimulatedTranslation, normalizeText, textHash,
  vectorLiteral, type ManualTranslationApproveAllInput, type ManualTranslationInput, type TranslationAttribution,
} from '@sanadi/shared';

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

@Injectable()
export class TranslationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: DocumentAccessService,
    private readonly audit: AuditService,
    @Optional() private readonly credits?: CreditsService,
  ) {}

  async translations(documentId: string, user: AuthUser | undefined, language?: string) {
    await this.access.assert(user, documentId, 'read');
    return this.prisma.translation.findMany({
      where: {
        documentId,
        ...(language ? { targetLanguage: { code: language } } : {}),
      },
      include: {
        sourceBlock: { select: { id: true, stableUuid: true, type: true, orderIndex: true, text: true } },
        targetLanguage: true,
        currentVersion: true,
        _count: { select: { reviews: true, reports: true, versions: true } },
      },
      orderBy: { sourceBlock: { orderIndex: 'asc' } },
    });
  }

  /** Only the document owner (or an admin) can open a manual translation workflow. */
  async requestManualTranslation(documentId: string, user: AuthUser, input: { targetLanguageCode: string }) {
    const document = await this.access.assert(user, documentId, 'manage');
    if (document.status !== 'READY') throw new BadRequestException('Document not ready');
    const language = await this.prisma.language.findFirst({
      where: { code: input.targetLanguageCode, isTargetEnabled: true, isActive: true },
      select: { id: true, code: true },
    });
    if (!language) throw new BadRequestException('Target language is not enabled');

    const request = await this.prisma.manualTranslationRequest.upsert({
      where: { documentId_targetLanguageId: { documentId, targetLanguageId: language.id } },
      create: { documentId, targetLanguageId: language.id, requestedById: user.id, status: 'OPEN' },
      update: { status: 'OPEN', completedAt: null, requestedById: user.id },
    });

    // A manual suggestion needs a paragraph row to attach to, even before any
    // canonical text exists. These rows are empty targets, not translations:
    // each translator's proposed text stays a separate correction until one is
    // approved and becomes the paragraph's canonical version.
    const version = await this.prisma.documentVersion.findFirst({
      where: { documentId, isCurrent: true },
      select: { id: true },
      orderBy: { versionNumber: 'desc' },
    });
    let suggestionTargets = 0;
    if (version) {
      const blocks = await this.prisma.contentBlock.findMany({
        where: { documentVersionId: version.id, isTranslatable: true },
        select: { id: true },
      });
      if (blocks.length > 0) {
        const created = await this.prisma.translation.createMany({
          data: blocks.map((block) => ({
            documentId,
            sourceBlockId: block.id,
            targetLanguageId: language.id,
            status: 'PENDING' as const,
          })),
          skipDuplicates: true,
        });
        suggestionTargets = created.count;
      }
    }

    await this.audit.log({
      actorId: user.id, action: 'MANUAL_TRANSLATION_REQUESTED', entityType: 'Document', entityId: documentId,
      metadata: { targetLanguageCode: language.code, suggestionTargets },
    });
    return { ...request, targetLanguageCode: language.code };
  }

  /**
   * Documents whose manual translation is still open and incomplete.
   *
   * An explicit request is not the only way manual work starts: an owner or
   * translator can open the workspace directly, and older requests may have
   * been closed before every paragraph was approved. Listing only `OPEN`
   * request rows made the queue look empty even while translators were working.
   * The queue therefore merges open requests with every document/language pair
   * that already has a current human paragraph and is not fully approved.
   */
  async pendingManualTranslations(user: AuthUser) {
    const store = this.prisma.manualTranslationRequest;
    if (!store) return [];

    const openRequests = await store.findMany({
      where: { status: 'OPEN' },
      include: {
        document: {
          select: {
            id: true, title: true, ownerId: true, visibility: true, underCopyrightReview: true,
            allowOnlineRead: true, allowCommunityCorrections: true, updatedAt: true,
            originalLanguage: { select: { code: true } },
            owner: { select: { displayName: true } },
          },
        },
        targetLanguage: { select: { code: true } },
        requestedBy: { select: { displayName: true } },
      },
      orderBy: { createdAt: 'desc' },
    });

    // A current human version is a manually approved paragraph even when the
    // old translation row still says PENDING. Ignore the empty placeholder
    // version that suggestion-only paragraphs use before a proposal exists.
    const humanPairs = await this.prisma.translation.findMany({
      where: { currentVersion: { is: { origin: 'HUMAN', translatedText: { not: '' } } } },
      select: { documentId: true, targetLanguageId: true },
      distinct: ['documentId', 'targetLanguageId'],
    });

    type Candidate = {
      id: string;
      documentId: string;
      targetLanguageId: string;
      requestedBy: string;
      createdAt: Date;
      request: (typeof openRequests)[number] | null;
    };

    const candidates = new Map<string, Candidate>();
    const documentIds = new Set<string>();
    for (const request of openRequests) {
      const key = `${request.documentId}:${request.targetLanguageId}`;
      candidates.set(key, {
        id: request.id,
        documentId: request.documentId,
        targetLanguageId: request.targetLanguageId,
        requestedBy: request.requestedBy.displayName,
        createdAt: request.createdAt,
        request,
      });
      documentIds.add(request.documentId);
    }
    for (const pair of humanPairs) {
      const key = `${pair.documentId}:${pair.targetLanguageId}`;
      if (candidates.has(key)) continue;
      candidates.set(key, {
        id: `manual-${pair.documentId}-${pair.targetLanguageId}`,
        documentId: pair.documentId,
        targetLanguageId: pair.targetLanguageId,
        requestedBy: '',
        createdAt: new Date(0),
        request: null,
      });
      documentIds.add(pair.documentId);
    }

    const documents = await this.prisma.document.findMany({
      where: { id: { in: [...documentIds] } },
      select: {
        id: true, title: true, ownerId: true, visibility: true, underCopyrightReview: true,
        allowOnlineRead: true, allowCommunityCorrections: true, updatedAt: true,
        originalLanguage: { select: { code: true } },
        owner: { select: { displayName: true } },
      },
    });
    const documentMap = new Map(documents.map((document) => [document.id, document]));

    const languageIds = [...new Set([...candidates.values()].map((candidate) => candidate.targetLanguageId))];
    const languages = await this.prisma.language.findMany({
      where: { id: { in: languageIds } },
      select: { id: true, code: true },
    });
    const languageMap = new Map(languages.map((language) => [language.id, language]));
    // A published (or currently publishing) edition leaves the approved/pending
    // queue: its buyer-facing PDF is already being prepared or is live.
    const publishedEditions = await this.prisma.documentPublication.findMany({
      where: {
        documentId: { in: [...documentIds] },
        status: { in: ['PUBLISHED', 'PROCESSING'] },
      },
      select: { documentId: true, languageId: true },
    });
    const publishedKeys = new Set(publishedEditions.map((edition) => `${edition.documentId}:${edition.languageId}`));

    const items: Array<{
      id: string;
      documentId: string;
      title: string;
      originalLanguageCode: string;
      targetLanguageCode: string;
      requestedBy: string;
      createdAt: Date;
      totalParagraphs: number;
      approvedParagraphs: number;
      pendingParagraphs: number;
      suggestionCount: number;
      canApprove: boolean;
      canSuggest: boolean;
      isOwner: boolean;
    }> = [];
    for (const candidate of candidates.values()) {
      const document = documentMap.get(candidate.documentId);
      const language = languageMap.get(candidate.targetLanguageId);
      if (!document || !language) continue;
      if (publishedKeys.has(`${candidate.documentId}:${candidate.targetLanguageId}`)) continue;

      const [canRead, canCorrect] = await Promise.all([
        this.access.can(user, document as never, 'read'),
        this.access.can(user, document as never, 'correct'),
      ]);
      if (!canRead && !canCorrect) continue;

      const version = await this.prisma.documentVersion.findFirst({
        where: { documentId: candidate.documentId, isCurrent: true },
        select: { id: true },
        orderBy: { versionNumber: 'desc' },
      });
      if (!version) continue;

      const [total, approved, suggestionCount] = await Promise.all([
        this.prisma.contentBlock.count({ where: { documentVersionId: version.id, isTranslatable: true } }),
        this.prisma.translation.count({
          where: {
            documentId: candidate.documentId,
            targetLanguageId: candidate.targetLanguageId,
            sourceBlock: { documentVersionId: version.id },
            OR: [
              { status: 'APPROVED' },
              { currentVersion: { is: { origin: 'HUMAN', translatedText: { not: '' } } } },
            ],
          },
        }),
        this.prisma.translationCorrection.count({
          where: { state: 'PROPOSED', translation: { documentId: candidate.documentId, targetLanguageId: candidate.targetLanguageId } },
        }),
      ]);

      if (approved >= total) {
        // Only an explicit request has a state to close. Human-touched pairs
        // without a request simply drop out once they are complete.
        if (candidate.request) {
          await store.update({ where: { id: candidate.request.id }, data: { status: 'COMPLETED', completedAt: new Date() } });
        }
        continue;
      }

      items.push({
        id: candidate.id,
        documentId: candidate.documentId,
        title: document.title,
        originalLanguageCode: document.originalLanguage.code,
        targetLanguageCode: language.code,
        requestedBy: candidate.request ? candidate.requestedBy : document.owner.displayName,
        createdAt: candidate.request ? candidate.createdAt : document.updatedAt,
        totalParagraphs: total,
        approvedParagraphs: approved,
        pendingParagraphs: Math.max(0, total - approved),
        suggestionCount,
        canApprove: user.role === 'ADMIN' || user.permissions.includes('translation:approve') || document.ownerId === user.id,
        canSuggest: canCorrect,
        isOwner: document.ownerId === user.id,
      });
    }

    items.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    return items;
  }

  /** A manual workflow ends only when every translatable paragraph is approved. */
  private async completeManualTranslationRequest(documentId: string, languageCode?: string | null): Promise<boolean> {
    if (!languageCode) return false;
    const language = await this.prisma.language.findUnique({ where: { code: languageCode }, select: { id: true } });
    if (!language) return false;
    const store = this.prisma.manualTranslationRequest;
    if (!store) return false;
    const request = await store.findUnique({
      where: { documentId_targetLanguageId: { documentId, targetLanguageId: language.id } },
    });
    if (!request || request.status !== 'OPEN') return false;
    const version = await this.prisma.documentVersion.findFirst({
      where: { documentId, isCurrent: true },
      select: { id: true },
      orderBy: { versionNumber: 'desc' },
    });
    if (!version) return false;
    const [total, approved] = await Promise.all([
      this.prisma.contentBlock.count({ where: { documentVersionId: version.id, isTranslatable: true } }),
      this.prisma.translation.count({
        where: {
          documentId,
          targetLanguageId: language.id,
          sourceBlock: { documentVersionId: version.id },
          OR: [
            { status: 'APPROVED' },
            { currentVersion: { is: { origin: 'HUMAN', translatedText: { not: '' } } } },
          ],
        },
      }),
    ]);
    if (total === 0 || approved < total) return false;
    await store.update({ where: { id: request.id }, data: { status: 'COMPLETED', completedAt: new Date() } });
    await this.audit.log({
      actorId: undefined, action: 'MANUAL_TRANSLATION_COMPLETED', entityType: 'Document', entityId: documentId,
      metadata: { targetLanguageCode: languageCode },
    });
    return true;
  }

  async versions(translationId: string, user: AuthUser | undefined) {
    const translation = await this.prisma.translation.findUnique({
      where: { id: translationId },
      include: { document: true },
    });
    if (!translation) throw new NotFoundException('Translation not found');
    await this.access.assert(user, translation.documentId, 'read');
    const versions = await this.prisma.translationVersion.findMany({
      where: { translationId },
      include: { reviews: true, approvals: true, createdBy: { select: { displayName: true, email: true } } },
      orderBy: { versionNumber: 'desc' },
    });
    return versions.map((version) => {
      const attribution: TranslationAttribution = {
        translatorName: (version.metadata as Record<string, unknown> | null)?.translatorName as string | undefined
          ?? version.createdBy?.displayName,
        translatorEmail: (version.metadata as Record<string, unknown> | null)?.translatorEmail as string | undefined
          ?? version.createdBy?.email,
        provider: version.provider,
        model: version.model,
        origin: version.origin,
        basedOnTranslatorName: (version.metadata as Record<string, unknown> | null)?.basedOnTranslatorName as string | undefined,
      };
      return { ...version, credit: buildTranslationCredit(attribution) };
    });
  }

  /**
   * Manual workspace save. Any translator can edit or re-edit a paragraph; a
   * changed paragraph becomes an approved canonical HUMAN version immediately.
   * Unchanged or blank fields are skipped. An explicit per-paragraph approval
   * endpoint handles paragraphs that were already saved but not yet approved.
   */
  async saveManualTranslations(documentId: string, user: AuthUser, input: ManualTranslationInput) {
    if (!user.permissions.includes('translation:correct')) {
      throw new ForbiddenException('Correction permission required');
    }
    const document = await this.access.assert(user, documentId, 'translate');
    if (document.status !== 'READY') throw new BadRequestException('Document not ready');

    const language = await this.prisma.language.findFirst({
      where: { code: input.targetLanguageCode, isTargetEnabled: true, isActive: true },
      select: { id: true, code: true },
    });
    if (!language) throw new BadRequestException('Target language is not enabled');

    const currentVersion = await this.prisma.documentVersion.findFirst({
      where: { documentId, isCurrent: true },
      select: { id: true },
      orderBy: { versionNumber: 'desc' },
    });
    if (!currentVersion) throw new NotFoundException('No extracted version');

    const blockIds = [...new Set(input.items.map((item) => item.sourceBlockId))];
    const blocks = await this.prisma.contentBlock.findMany({
      where: { id: { in: blockIds }, documentVersionId: currentVersion.id },
      select: { id: true, text: true, wordCount: true },
    });
    if (blocks.length !== blockIds.length) {
      throw new BadRequestException('Some paragraphs do not belong to this document');
    }
    const blockMap = new Map(blocks.map((block) => [block.id, block]));

    const saved: Array<{ translationId: string; firstApproval: boolean }> = [];
    let skipped = 0;
    await this.prisma.$transaction(async (tx) => {
      for (const item of input.items) {
        const text = item.text.trim();
        if (!text) { skipped += 1; continue; }
        const block = blockMap.get(item.sourceBlockId);
        if (!block) { skipped += 1; continue; }

        const existing = await tx.translation.findUnique({
          where: {
            sourceBlockId_targetLanguageId: {
              sourceBlockId: item.sourceBlockId,
              targetLanguageId: language.id,
            },
          },
          include: { currentVersion: true },
        });
        if (existing?.currentVersion?.translatedText === text) { skipped += 1; continue; }
        // A changed approved paragraph is not reopened as a suggestion. The
        // manual editor is allowed to correct it, and the new text is approved
        // immediately. Only the first transition from unapproved to approved
        // earns approval credit.
        const firstApproval = existing?.status !== 'APPROVED';

        let translationId = existing?.id;
        if (!translationId) {
          const created = await tx.translation.create({
            data: { documentId, sourceBlockId: item.sourceBlockId, targetLanguageId: language.id, status: 'PENDING' },
            select: { id: true },
          });
          translationId = created.id;
        }
        const versionNumber = await tx.translationVersion.count({ where: { translationId } }) + 1;
        await tx.translationVersion.updateMany({
          where: { translationId, isCurrent: true },
          data: { isCurrent: false },
        });
        const newVersion = await tx.translationVersion.create({
          data: {
            translationId,
            versionNumber,
            translatedText: text,
            provider: 'HUMAN',
            model: 'manual',
            sourceHash: textHash(block.text ?? ''),
            origin: 'HUMAN',
            createdById: user.id,
            isCurrent: true,
            approvedAt: new Date(),
            approvedById: user.id,
            metadata: {
              translatorName: user.displayName,
              translatorEmail: user.email,
              approvedByName: user.displayName,
              approvedById: user.id,
              attribution: buildTranslationCredit({
                translatorName: user.displayName,
                translatorEmail: user.email,
                origin: 'HUMAN',
              }),
              source: 'manual-workspace',
            } as never,
          },
        });
        await tx.translation.update({
          where: { id: translationId },
          data: { currentVersionId: newVersion.id, status: 'APPROVED', averageScore: 0, reviewCount: 0 },
        });
        // An approved paragraph closes the suggestion channel for everyone.
        await tx.translationCorrection.updateMany({
          where: { translationId, state: 'PROPOSED' },
          data: { state: 'REJECTED' },
        });
        saved.push({ translationId, firstApproval });
      }
    }, { timeout: 120000, maxWait: 10000 });

    for (const item of saved) {
      const translation = await this.prisma.translation.findUnique({
        where: { id: item.translationId },
        include: {
          document: { include: { originalLanguage: { select: { code: true } } } },
          currentVersion: true,
          targetLanguage: true,
          sourceBlock: true,
        },
      });
      if (translation?.currentVersion) {
        await this.recordManualApproval(translation, translation.currentVersion.id, user, {
          firstApproval: item.firstApproval,
          source: 'manual-workspace',
        });
      }
    }
    if (saved.length > 0) {
      await this.recordApprovalProgress(documentId, language.code);
      await this.completeManualTranslationRequest(documentId, language.code);
    }

    await this.audit.log({
      actorId: user.id, action: 'MANUAL_TRANSLATION_SAVED', entityType: 'Document', entityId: documentId,
      metadata: {
        targetLanguageCode: language.code,
        saved: saved.length,
        approved: saved.filter((item) => item.firstApproval).length,
        skipped,
      },
    });
    return { saved: saved.length, skipped, targetLanguageCode: language.code };
  }

  /**
   * Explicit per-paragraph acceptance from the manual workspace. It accepts the
   * paragraph's current human text without creating a new version, so a
   * translator can approve a paragraph that was saved before auto-approval was
   * introduced. Editing a paragraph already auto-approves it through the save
   * path, so this operation is idempotent.
   */
  async approveManualTranslation(translationId: string, user: AuthUser) {
    if (!user.permissions.includes('translation:correct')) {
      throw new ForbiddenException('Correction permission required');
    }
    const translation = await this.prisma.translation.findUnique({
      where: { id: translationId },
      include: {
        document: { include: { originalLanguage: { select: { code: true } } } },
        currentVersion: true,
        targetLanguage: true,
        sourceBlock: true,
      },
    });
    if (!translation) throw new NotFoundException('Translation not found');
    await this.access.assert(user, translation.documentId, 'translate');
    if (translation.document.status !== 'READY') throw new BadRequestException('Document not ready');
    const current = translation.currentVersion;
    if (!current || !current.translatedText.trim()) {
      throw new BadRequestException('No translated text to approve');
    }
    if (translation.status === 'APPROVED') {
      return { id: translation.id, status: 'APPROVED' as const, text: current.translatedText };
    }

    const claimed = await this.prisma.translation.updateMany({
      where: { id: translation.id, status: { not: 'APPROVED' } },
      data: { status: 'APPROVED' },
    });
    if (claimed.count === 0) {
      return { id: translation.id, status: 'APPROVED' as const, text: current.translatedText };
    }
    await this.prisma.translationVersion.updateMany({
      where: { translationId: translation.id, isCurrent: true },
      data: { approvedAt: new Date(), approvedById: user.id },
    });
    await this.prisma.translationCorrection.updateMany({
      where: { translationId: translation.id, state: 'PROPOSED' },
      data: { state: 'REJECTED' },
    });
    await this.recordManualApproval(translation, current.id, user, {
      firstApproval: true,
      source: 'manual-approval',
    });
    await this.recordApprovalProgress(translation.documentId, translation.targetLanguage?.code ?? '');
    await this.completeManualTranslationRequest(translation.documentId, translation.targetLanguage?.code);
    await this.audit.log({
      actorId: user.id, action: 'MANUAL_TRANSLATION_APPROVED', entityType: 'Translation', entityId: translation.id,
      metadata: { targetLanguageCode: translation.targetLanguage?.code },
    });
    return { id: translation.id, status: 'APPROVED' as const, text: current.translatedText };
  }

  /**
   * "Accept all" for the manual workspace. Drafts are saved first (the normal
   * save path already auto-approves changed paragraphs), then every filled but
   * still-unapproved paragraph is accepted in one pass. Only the first
   * transition to APPROVED earns credit, so repeated clicks stay idempotent.
   */
  async approveAllManualTranslations(documentId: string, user: AuthUser, input: ManualTranslationApproveAllInput) {
    if (!user.permissions.includes('translation:correct')) {
      throw new ForbiddenException('Correction permission required');
    }
    const document = await this.access.assert(user, documentId, 'translate');
    if (document.status !== 'READY') throw new BadRequestException('Document not ready');

    const language = await this.prisma.language.findFirst({
      where: { code: input.targetLanguageCode, isTargetEnabled: true, isActive: true },
      select: { id: true, code: true },
    });
    if (!language) throw new BadRequestException('Target language is not enabled');

    if (input.items?.length) {
      await this.saveManualTranslations(documentId, user, {
        targetLanguageCode: input.targetLanguageCode,
        items: input.items,
      });
    }

    const candidates = await this.prisma.translation.findMany({
      where: {
        documentId,
        targetLanguageId: language.id,
        status: { not: 'APPROVED' },
        currentVersion: { is: { translatedText: { not: '' } } },
      },
      include: {
        document: { include: { originalLanguage: { select: { code: true } } } },
        currentVersion: true,
        targetLanguage: true,
        sourceBlock: true,
      },
    });

    let approved = 0;
    let skipped = 0;
    for (const translation of candidates) {
      const current = translation.currentVersion;
      if (!current?.translatedText.trim()) { skipped += 1; continue; }
      const claimed = await this.prisma.translation.updateMany({
        where: { id: translation.id, status: { not: 'APPROVED' } },
        data: { status: 'APPROVED' },
      });
      if (claimed.count === 0) { skipped += 1; continue; }
      await this.prisma.translationVersion.updateMany({
        where: { translationId: translation.id, isCurrent: true },
        data: { approvedAt: new Date(), approvedById: user.id },
      });
      await this.prisma.translationCorrection.updateMany({
        where: { translationId: translation.id, state: 'PROPOSED' },
        data: { state: 'REJECTED' },
      });
      await this.recordManualApproval(translation, current.id, user, {
        firstApproval: true,
        source: 'manual-approval-all',
      });
      approved += 1;
    }

    if (approved > 0) {
      await this.recordApprovalProgress(documentId, language.code);
      await this.completeManualTranslationRequest(documentId, language.code);
    }
    await this.audit.log({
      actorId: user.id,
      action: 'MANUAL_TRANSLATION_APPROVED_ALL',
      entityType: 'Document',
      entityId: documentId,
      metadata: { targetLanguageCode: language.code, approved, skipped },
    });
    return { approved, skipped, targetLanguageCode: language.code };
  }

  /** Records the manual approval act, indexes TM and pays the first human approval once. */
  private async recordManualApproval(
    translation: {
      id: string;
      documentId: string;
      document: { originalLanguageId: string; originalLanguage?: { code: string } | null };
      sourceBlockId: string;
      sourceBlock: { text: string | null; type: string; wordCount?: number | null };
      targetLanguageId: string;
      targetLanguage?: { code: string } | null;
    },
    versionId: string,
    user: AuthUser,
    options: { firstApproval: boolean; source: string },
  ) {
    await this.upsertMemoryEntry(translation, versionId, 5);
    if (!options.firstApproval) return null;

    const record = await this.prisma.approvalRecord.create({
      data: {
        translationVersionId: versionId,
        decision: 'APPROVED',
        reviewerCount: 0,
        averageScore: 0,
        criticalReports: 0,
        suspiciousVoting: false,
        reason: options.source,
      },
    });
    let credit: { amountUsd: number; payeeId: string } | null = null;
    if (this.credits) {
      const version = await this.prisma.translationVersion.findUnique({
        where: { id: versionId },
        select: { origin: true, createdById: true },
      });
      if (version?.origin === 'HUMAN' && version.createdById) {
        const payee = await this.prisma.user.findUnique({
          where: { id: version.createdById },
          select: { id: true, email: true, displayName: true },
        });
        if (payee) {
          const entry = await this.credits.record({
            sourceType: 'TRANSLATION_APPROVAL',
            sourceId: record.id,
            payee,
            sourceLanguageId: translation.document.originalLanguageId,
            targetLanguageId: translation.targetLanguageId,
            sourceLanguageCode: translation.document.originalLanguage?.code ?? translation.document.originalLanguageId,
            targetLanguageCode: translation.targetLanguage?.code ?? translation.targetLanguageId,
            sourceWords: translation.sourceBlock?.wordCount || countWords(translation.sourceBlock?.text),
            translationId: translation.id,
            translationVersionId: versionId,
            documentId: translation.documentId,
          });
          credit = { amountUsd: entry.amountUsd, payeeId: payee.id };
        }
      }
    }
    await this.audit.log({
      actorId: user.id, action: 'MANUAL_TRANSLATION_AUTO_APPROVED', entityType: 'Translation', entityId: translation.id,
      metadata: { source: options.source, approvalRecordId: record.id, ...(credit ? { credit } : {}) },
    });
    return { record, credit };
  }

  async addReview(translationId: string, user: AuthUser, input: {
    accuracy: number; grammar: number; readability: number; terminology: number;
    contextPreservation: number; completeness: number; comment?: string;
  }) {
    if (!user.permissions.includes('translation:review')) throw new ForbiddenException('Review permission required');
    const translation = await this.prisma.translation.findUnique({
      where: { id: translationId },
      include: { document: true, currentVersion: true },
    });
    if (!translation) throw new NotFoundException('Translation not found');
    if (translation.status === 'APPROVED') throw new BadRequestException('Approved translations cannot be re-rated');
    if (!translation.currentVersionId) throw new BadRequestException('No translation version available');
    await this.access.assert(user, translation.documentId, 'read');

    const overall = (
      input.accuracy + input.grammar + input.readability + input.terminology +
      input.contextPreservation + input.completeness
    ) / 6;

    const review = await this.prisma.translationReview.upsert({
      where: { translationVersionId_reviewerId: { translationVersionId: translation.currentVersionId, reviewerId: user.id } },
      create: {
        translationId,
        translationVersionId: translation.currentVersionId,
        reviewerId: user.id,
        ...input,
        overallScore: overall,
      },
      update: { ...input, overallScore: overall, createdAt: new Date() },
    });

    await this.recomputeScores(translationId, translation.currentVersionId);
    await this.audit.log({
      actorId: user.id, action: 'TRANSLATION_REVIEW', entityType: 'Translation', entityId: translationId,
      metadata: { overall },
    });
    return review;
  }

  private async recomputeScores(translationId: string, versionId: string): Promise<void> {
    const aggregate = await this.prisma.translationReview.aggregate({
      where: { translationVersionId: versionId },
      _avg: { overallScore: true },
      _count: true,
    });
    await this.prisma.translation.update({
      where: { id: translationId },
      data: {
        averageScore: aggregate._avg.overallScore ?? 0,
        reviewCount: aggregate._count,
      },
    });
  }

  async addCorrection(translationId: string, user: AuthUser, input: { proposedText: string; reason?: string }) {
    if (!user.permissions.includes('translation:correct')) throw new ForbiddenException('Correction permission required');
    const translation = await this.prisma.translation.findUnique({
      where: { id: translationId },
      include: { document: true, currentVersion: true, sourceBlock: true },
    });
    if (!translation) throw new NotFoundException('Translation not found');
    if (translation.status === 'APPROVED') throw new BadRequestException('Approved translations are final and cannot be changed');
    if (translation.document.status !== 'READY') throw new BadRequestException('Document not ready');
    await this.access.assert(user, translation.documentId, 'correct');
    // An open manual request only opens suggestions for its own target
    // language. Owners, admins, explicit document grants and documents that
    // already allow community corrections keep broader correction rights.
    if (user.role !== 'ADMIN' && translation.document.ownerId !== user.id) {
      const grant = await this.prisma.documentPermission.findUnique({
        where: { documentId_userId: { documentId: translation.documentId, userId: user.id } },
      });
      const document = translation.document;
      const communityCorrections = (document.visibility === 'PUBLIC' || document.visibility === 'UNLISTED')
        && document.allowCommunityCorrections;
      if (!grant?.canCorrect && !communityCorrections) {
        const openRequest = await this.prisma.manualTranslationRequest.findFirst({
          where: {
            documentId: translation.documentId,
            targetLanguageId: translation.targetLanguageId,
            status: 'OPEN',
          },
          select: { id: true },
        });
        if (!openRequest) throw new ForbiddenException('Not permitted to correct this document');
      }
    }

    // A manual request creates empty paragraph targets so a translator can
    // propose the first translation. The empty base version is only attached
    // when that first suggestion is actually submitted.
    let baseVersion = translation.currentVersion;
    if (!baseVersion) {
      const versionNumber = await this.prisma.translationVersion.count({ where: { translationId } }) + 1;
      baseVersion = await this.prisma.translationVersion.create({
        data: {
          translationId,
          versionNumber,
          translatedText: '',
          provider: 'SYSTEM',
          model: 'manual-suggestion-base',
          sourceHash: textHash(translation.sourceBlock?.text ?? ''),
          origin: 'HUMAN',
          isCurrent: true,
          metadata: { source: 'manual-suggestion-base', placeholder: true } as never,
        },
      });
      await this.prisma.translation.update({
        where: { id: translationId },
        data: { currentVersionId: baseVersion.id },
      });
    }

    // The same submitter has at most one correction row per paragraph. A new
    // submission updates that row instead of adding another correction.
    const where = { translationId_proposedById: { translationId, proposedById: user.id } };
    const existing = await this.prisma.translationCorrection.findUnique({ where });
    if (existing?.state === 'ACCEPTED') throw new BadRequestException('Accepted correction cannot be edited');
    const resubmitting = existing?.state === 'REJECTED';
    const correction = await this.prisma.translationCorrection.upsert({
      where,
      create: {
        translationId,
        translationVersionId: baseVersion.id,
        proposedById: user.id,
        proposedText: input.proposedText,
        reason: input.reason,
      },
      update: {
        translationVersionId: baseVersion.id,
        proposedText: input.proposedText,
        reason: input.reason,
        ...(resubmitting ? { state: 'PROPOSED' as const, acceptedVersionId: null } : {}),
      },
    });
    if (resubmitting) await this.prisma.translationVote.deleteMany({ where: { correctionId: correction.id } });
    await this.audit.log({
      actorId: user.id,
      action: existing ? 'CORRECTION_UPDATED' : 'CORRECTION_PROPOSED',
      entityType: 'Translation',
      entityId: translationId,
      metadata: { resubmitted: resubmitting },
    });
    return correction;
  }

  async corrections(translationId: string, user: AuthUser | undefined) {
    const translation = await this.prisma.translation.findUnique({ where: { id: translationId }, include: { document: true } });
    if (!translation) throw new NotFoundException('Translation not found');
    await this.access.assert(user, translation.documentId, 'read');
    return this.prisma.translationCorrection.findMany({
      where: { translationId },
      include: { proposedBy: { select: { displayName: true } }, votes: true },
      orderBy: { createdAt: 'desc' },
    });
  }

  async myCorrection(translationId: string, user: AuthUser) {
    const translation = await this.prisma.translation.findUnique({ where: { id: translationId }, include: { document: true } });
    if (!translation) throw new NotFoundException('Translation not found');
    await this.access.assert(user, translation.documentId, 'read');
    return this.prisma.translationCorrection.findUnique({
      where: { translationId_proposedById: { translationId, proposedById: user.id } },
      select: {
        id: true, translationId: true, proposedText: true, reason: true, state: true,
        createdAt: true, updatedAt: true,
        proposedBy: { select: { displayName: true } },
      },
    });
  }

  async updateCorrection(correctionId: string, user: AuthUser, input: { proposedText: string; reason?: string }) {
    if (!user.permissions.includes('translation:correct')) throw new ForbiddenException('Correction permission required');
    const correction = await this.prisma.translationCorrection.findUnique({
      where: { id: correctionId },
      include: { translationVersion: { include: { translation: { include: { document: true } } } } },
    });
    if (!correction) throw new NotFoundException('Correction not found');
    if (correction.proposedById !== user.id) throw new ForbiddenException('You can only edit your own correction');
    if (correction.state === 'ACCEPTED') throw new BadRequestException('Accepted correction cannot be edited');
    const parentTranslation = correction.translationVersion.translation;
    const document = parentTranslation.document;
    if (parentTranslation.status === 'APPROVED') throw new BadRequestException('Approved translations are final and cannot be changed');
    if (document.status !== 'READY') throw new BadRequestException('Document not ready');
    await this.access.assert(user, document.id, 'correct');

    const resubmitting = correction.state === 'REJECTED';
    const updated = await this.prisma.translationCorrection.update({
      where: { id: correctionId },
      data: {
        proposedText: input.proposedText,
        reason: input.reason,
        ...(resubmitting ? { state: 'PROPOSED' as const, acceptedVersionId: null } : {}),
      },
    });
    if (resubmitting) await this.prisma.translationVote.deleteMany({ where: { correctionId } });
    await this.audit.log({
      actorId: user.id,
      action: 'CORRECTION_UPDATED',
      entityType: 'Translation',
      entityId: correction.translationVersion.translation.id,
      metadata: { correctionId, resubmitted: resubmitting },
    });
    return updated;
  }

  async vote(correctionId: string, user: AuthUser, value: number) {
    if (![-1, 1].includes(value)) throw new BadRequestException('Vote must be 1 or -1');
    const correction = await this.prisma.translationCorrection.findUnique({
      where: { id: correctionId },
      include: { translationVersion: { include: { translation: { include: { document: true } } } } },
    });
    if (!correction) throw new NotFoundException('Correction not found');
    if (correction.translationVersion.translation.status === 'APPROVED') {
      throw new BadRequestException('Approved translations are final and cannot be changed');
    }
    await this.access.assert(user, correction.translationVersion.translation.documentId, 'read');
    return this.prisma.translationVote.upsert({
      where: { correctionId_userId: { correctionId, userId: user.id } },
      create: { correctionId, userId: user.id, value },
      update: { value },
    });
  }

  async acceptCorrection(correctionId: string, user: AuthUser) {
    const correction = await this.prisma.translationCorrection.findUnique({
      where: { id: correctionId },
      include: {
        proposedBy: { select: { id: true, email: true, displayName: true } },
        translationVersion: {
          include: {
            translation: {
              include: {
                currentVersion: true,
                targetLanguage: { select: { id: true, code: true } },
                sourceBlock: true,
                document: { include: { originalLanguage: { select: { code: true } } } },
              },
            },
          },
        },
      },
    });
    if (!correction) throw new NotFoundException('Correction not found');
    const document = correction.translationVersion.translation.document;
    const canApprove = user.role === 'ADMIN'
      || user.permissions.includes('translation:approve')
      || document.ownerId === user.id;
    if (!canApprove) throw new ForbiddenException('Reviewer or document owner permission required');
    if (correction.state !== 'PROPOSED') throw new BadRequestException('Correction already resolved');

    const translation = correction.translationVersion.translation;
    if (translation.status === 'APPROVED') throw new BadRequestException('Approved translations are final and cannot be changed');
    const base = translation.currentVersion ?? correction.translationVersion;
    const nextNumber = await this.prisma.translationVersion.count({ where: { translationId: translation.id } }) + 1;
    await this.prisma.translationVersion.updateMany({
      where: { translationId: translation.id, isCurrent: true },
      data: { isCurrent: false },
    });
    const baseMetadata = (base.metadata as Record<string, unknown> | null) ?? {};
    const proposer = correction.proposedBy;
    const translatorName = proposer?.displayName ?? user.displayName;
    const translatorEmail = proposer?.email ?? user.email;
    const newVersion = await this.prisma.translationVersion.create({
      data: {
        translationId: translation.id,
        versionNumber: nextNumber,
        translatedText: correction.proposedText,
        provider: 'HUMAN',
        model: 'community-correction',
        sourceHash: base.sourceHash,
        origin: 'CORRECTION',
        createdById: proposer?.id ?? user.id,
        isCurrent: true,
        approvedAt: new Date(),
        approvedById: user.id,
        metadata: {
          translatorName,
          translatorEmail,
          approvedByName: user.displayName,
          approvedById: user.id,
          basedOnTranslatorName: baseMetadata.translatorName,
          attribution: buildTranslationCredit({
            translatorName,
            translatorEmail,
            origin: 'CORRECTION',
            basedOnTranslatorName: baseMetadata.translatorName as string | undefined,
          }),
        } as never,
      },
    });
    // Accepting a reviewer's chosen suggestion is the approval act itself: the
    // selected text becomes canonical immediately and the paragraph is closed.
    await this.prisma.translation.update({
      where: { id: translation.id },
      data: { currentVersionId: newVersion.id, status: 'APPROVED' },
    });
    await this.prisma.translationCorrection.update({
      where: { id: correction.id },
      data: { state: 'ACCEPTED', acceptedVersionId: newVersion.id },
    });
    // Every alternative suggestion on the same paragraph is resolved so the UI
    // and the API agree that no further manual proposals are open.
    await this.prisma.translationCorrection.updateMany({
      where: { translationId: translation.id, state: 'PROPOSED', id: { not: correction.id } },
      data: { state: 'REJECTED' },
    });
    await this.upsertMemoryEntry(translation, newVersion.id, translation.averageScore || 5);
    await this.recordApprovalProgress(translation.documentId, translation.targetLanguage.code);
    await this.completeManualTranslationRequest(translation.documentId, translation.targetLanguage.code);
    let correctionCredit: { amountUsd: number; factor: number } | null = null;
    if (this.credits && correction.proposedBy) {
      const entry = await this.credits.record({
        sourceType: 'CORRECTION_ACCEPTED',
        sourceId: correction.id,
        payee: correction.proposedBy,
        sourceLanguageId: translation.document.originalLanguageId,
        targetLanguageId: translation.targetLanguageId,
        sourceLanguageCode: translation.document.originalLanguage?.code ?? translation.document.originalLanguageId,
        targetLanguageCode: translation.targetLanguage?.code ?? translation.targetLanguageId,
        sourceWords: translation.sourceBlock?.wordCount || countWords(translation.sourceBlock?.text),
        translationId: translation.id,
        translationVersionId: newVersion.id,
        documentId: translation.documentId,
        useCorrectionFactor: true,
      });
      correctionCredit = { amountUsd: entry.amountUsd, factor: entry.factor };
    }
    await this.audit.log({
      actorId: user.id, action: 'CORRECTION_ACCEPTED', entityType: 'Translation', entityId: translation.id,
      metadata: correctionCredit
        ? { payeeId: correction.proposedBy?.id, ...correctionCredit }
        : undefined,
    });
    return newVersion;
  }

  async report(translationId: string, user: AuthUser, input: { severity: 'MINOR' | 'MAJOR' | 'CRITICAL'; reason: string }) {
    const translation = await this.prisma.translation.findUnique({
      where: { id: translationId },
      include: { currentVersion: true, document: true },
    });
    if (!translation) throw new NotFoundException('Translation not found');
    if (!translation.currentVersionId) throw new BadRequestException('No version to report');
    await this.access.assert(user, translation.documentId, 'read');
    const report = await this.prisma.translationReport.create({
      data: {
        translationId,
        translationVersionId: translation.currentVersionId,
        reporterId: user.id,
        severity: input.severity,
        reason: input.reason,
      },
    });
    await this.audit.log({ actorId: user.id, action: 'TRANSLATION_REPORT', entityType: 'Translation', entityId: translationId, metadata: input });
    return report;
  }

  async evaluateApproval(translationId: string, user: AuthUser | undefined, override?: { reason: string }) {
    const translation = await this.prisma.translation.findUnique({
      where: { id: translationId },
      include: {
        document: { include: { originalLanguage: { select: { code: true } } } },
        currentVersion: true,
        targetLanguage: true,
        sourceBlock: true,
      },
    });
    if (!translation) throw new NotFoundException('Translation not found');
    await this.access.assert(user, translation.documentId, 'read');

    if (override) {
      if (user?.role !== 'ADMIN') throw new ForbiddenException('Only administrators can override approval');
    } else if (!user?.permissions.includes('translation:approve')) {
      throw new ForbiddenException('Approval permission required');
    }
    if (!translation.currentVersion) throw new BadRequestException('No version to approve');
    if (!translation.currentVersion.translatedText.trim()) {
      throw new BadRequestException('No translated text to approve');
    }

    const policy = await this.prisma.approvalPolicy.findFirst({
      where: { OR: [{ documentId: translation.documentId, isActive: true }, { isDefault: true, isActive: true }] },
      orderBy: { documentId: 'desc' },
    });
    const minReviewers = policy?.minReviewers ?? 5;
    const minAverageScore = policy?.minAverageScore ?? 4.5;

    const reviews = await this.prisma.translationReview.findMany({
      where: { translationVersionId: translation.currentVersion.id },
    });
    const distinctReviewers = new Set(reviews.map((r) => r.reviewerId)).size;
    const averageScore = reviews.length
      ? reviews.reduce((sum, r) => sum + r.overallScore, 0) / reviews.length
      : 0;
    const criticalReports = await this.prisma.translationReport.count({
      where: { translationVersionId: translation.currentVersion.id, severity: 'CRITICAL', status: 'OPEN' },
    });

    const suspiciousVoting = await this.detectSuspiciousVoting(translation.currentVersion.id);
    const blockCriticalReports = policy?.blockOnCriticalReports ?? true;
    const blockSuspiciousVoting = policy?.blockOnSuspiciousVoting ?? true;
    const eligible = distinctReviewers >= minReviewers
      && averageScore >= minAverageScore
      && (!blockCriticalReports || criticalReports === 0)
      && (!blockSuspiciousVoting || !suspiciousVoting);

    const decision = override ? 'APPROVED' : eligible ? 'APPROVED' : 'REJECTED';
    const firstApproval = decision === 'APPROVED' && translation.status !== 'APPROVED';
    const record = await this.prisma.approvalRecord.create({
      data: {
        translationVersionId: translation.currentVersion.id,
        policyId: policy?.id,
        decision,
        reviewerCount: distinctReviewers,
        averageScore,
        criticalReports,
        suspiciousVoting,
        overrideById: override ? user?.id : null,
        reason: override?.reason,
      },
    });

    if (decision === 'APPROVED') {
      await this.prisma.translation.update({
        where: { id: translationId },
        data: { status: 'APPROVED' },
      });
      await this.prisma.translationVersion.update({
        where: { id: translation.currentVersion.id },
        data: { approvedAt: new Date(), approvedById: user?.id ?? null },
      });
      // Approval is a hard stop: no community suggestion may reopen a canonical
      // paragraph, regardless of which channel submitted it.
      await this.prisma.translationCorrection.updateMany({
        where: { translationId: translation.id, state: 'PROPOSED' },
        data: { state: 'REJECTED' },
      });
      await this.upsertMemoryEntry(translation, translation.currentVersion.id, averageScore);
      await this.recordApprovalProgress(translation.documentId, translation.targetLanguage?.code ?? '');
      await this.completeManualTranslationRequest(translation.documentId, translation.targetLanguage?.code);
    }

    let approvalCredit: { amountUsd: number; payeeId: string } | null = null;
    // Only human-authored versions earn the manual translation rate. AI output has no
    // human translator; a correction-derived version was already paid at acceptance.
    if (this.credits && firstApproval && translation.currentVersion.origin === 'HUMAN'
        && translation.currentVersion.createdById) {
      const payee = await this.prisma.user.findUnique({
        where: { id: translation.currentVersion.createdById },
        select: { id: true, email: true, displayName: true },
      });
      if (payee) {
        const entry = await this.credits.record({
          sourceType: 'TRANSLATION_APPROVAL',
          sourceId: record.id,
          payee,
          sourceLanguageId: translation.document.originalLanguageId,
          targetLanguageId: translation.targetLanguageId,
          sourceLanguageCode: translation.document.originalLanguage?.code ?? translation.document.originalLanguageId,
          targetLanguageCode: translation.targetLanguage?.code ?? translation.targetLanguageId,
          sourceWords: translation.sourceBlock?.wordCount || countWords(translation.sourceBlock?.text),
          translationId: translation.id,
          translationVersionId: translation.currentVersion.id,
          documentId: translation.documentId,
        });
        approvalCredit = { amountUsd: entry.amountUsd, payeeId: payee.id };
      }
    }

    await this.audit.log({
      actorId: user?.id, action: 'APPROVAL_EVALUATED', entityType: 'Translation', entityId: translationId,
      metadata: {
        decision, distinctReviewers, averageScore, criticalReports, suspiciousVoting, override: Boolean(override),
        ...(approvalCredit ? { credit: approvalCredit } : {}),
      },
    });
    return { decision, eligible, reviewerCount: distinctReviewers, averageScore, criticalReports, suspiciousVoting, record };
  }

  /**
   * Track how many paragraphs are approved without exposing the edition. A
   * language becomes visible in the library only through an explicit
   * publication with its chosen free/paid terms.
   */
  private async recordApprovalProgress(documentId: string, languageCode: string): Promise<boolean> {
    if (!languageCode) return false;
    const document = await this.prisma.document.findUnique({
      where: { id: documentId },
      select: { status: true },
    });
    if (!document || document.status !== 'READY') return false;

    const language = await this.prisma.language.findUnique({
      where: { code: languageCode },
      select: { id: true },
    });
    if (!language) return false;

    const version = await this.prisma.documentVersion.findFirst({
      where: { documentId, isCurrent: true },
      select: { id: true },
      orderBy: { versionNumber: 'desc' },
    });
    if (!version) return false;

    const [translatable, approved] = await Promise.all([
      this.prisma.contentBlock.count({ where: { documentVersionId: version.id, isTranslatable: true } }),
      this.prisma.translation.count({
        where: {
          documentId,
          targetLanguageId: language.id,
          sourceBlock: { documentVersionId: version.id },
          OR: [
            { status: 'APPROVED' },
            { currentVersion: { is: { origin: 'HUMAN', translatedText: { not: '' } } } },
          ],
        },
      }),
    ]);
    if (translatable === 0 || approved < translatable) return false;

    await this.prisma.documentLanguage.upsert({
      where: { documentId_languageId: { documentId, languageId: language.id } },
      create: {
        documentId,
        languageId: language.id,
        approvedCount: approved,
        segmentCount: translatable,
      },
      update: {
        approvedCount: approved,
        segmentCount: translatable,
      },
    });
    return true;
  }

  private async detectSuspiciousVoting(versionId: string): Promise<boolean> {
    const since = new Date(Date.now() - 60 * 60 * 1000);
    const corrections = await this.prisma.translationCorrection.findMany({
      where: { translationVersionId: versionId },
      select: { id: true },
    });
    if (corrections.length === 0) return false;
    const votes = await this.prisma.translationVote.findMany({
      where: { correctionId: { in: corrections.map((c) => c.id) }, createdAt: { gte: since } },
    });
    const perUser = new Map<string, number>();
    for (const vote of votes) perUser.set(vote.userId, (perUser.get(vote.userId) ?? 0) + 1);
    return [...perUser.values()].some((count) => count > 10);
  }

  private async upsertMemoryEntry(
    translation: {
      id: string;
      documentId: string;
      document: { originalLanguageId: string };
      sourceBlockId: string;
      sourceBlock: { text: string | null; type: string };
      targetLanguageId: string;
    },
    versionId: string,
    qualityScore: number,
  ): Promise<void> {
    const version = await this.prisma.translationVersion.findUniqueOrThrow({ where: { id: versionId } });
    const sourceText = translation.sourceBlock.text ?? '';
    if (!sourceText.trim() || !version.translatedText.trim()) return;
    // Simulated output must never pollute reusable memory, including human edits of mock output.
    const allVersions = await this.prisma.translationVersion.findMany({
      where: { translationId: translation.id },
      select: { provider: true, model: true },
      orderBy: { versionNumber: 'asc' },
    });
    if (allVersions.some((candidate) => isSimulatedTranslation(candidate)) || isSimulatedTranslation(version)) return;

    const existing = await this.prisma.translationMemory.findFirst({
      where: {
        sourceBlockId: translation.sourceBlockId,
        targetLanguageId: translation.targetLanguageId,
        translationVersionId: versionId,
      },
    });
    if (existing) return;

    const acceptedVisual = await this.prisma.visualElement.findFirst({
      where: { contentBlockId: translation.sourceBlockId, reviewStatus: 'ACCEPTED' },
      select: { kind: true, reviewedSuggestion: true, reviewedById: true },
    });
    const reviewedSuggestion = asRecord(acceptedVisual?.reviewedSuggestion);
    const { vector, provider } = await embedText(sourceText);
    const memory = await this.prisma.translationMemory.create({
      data: {
        sourceBlockId: translation.sourceBlockId,
        sourceLanguageId: translation.document.originalLanguageId,
        targetLanguageId: translation.targetLanguageId,
        sourceText,
        normalizedSourceText: normalizeText(sourceText),
        translatedText: version.translatedText,
        context: {
          documentId: translation.documentId,
          blockType: translation.sourceBlock.type,
          embeddingProvider: provider,
          ...(reviewedSuggestion ? {
            reviewedVisual: {
              kind: acceptedVisual?.kind,
              summary: reviewedSuggestion.summary,
              details: reviewedSuggestion.details,
              reviewedById: acceptedVisual?.reviewedById,
              status: 'ACCEPTED',
              source: reviewedSuggestion.source,
            },
          } : {}),
        } as never,
        translationVersionId: versionId,
        provider: version.provider,
        model: version.model,
        qualityScore,
        approvalStatus: 'APPROVED',
      },
    });
    await this.prisma.$executeRaw`UPDATE "TranslationMemory" SET embedding = ${vectorLiteral(vector)}::vector WHERE id = ${memory.id}`;
  }

  async publish(documentId: string, languageCode: string, user: AuthUser) {
    await this.access.assert(user, documentId, 'manage');
    const language = await this.prisma.language.findUniqueOrThrow({ where: { code: languageCode } });
    // The explicit publications workflow owns visibility and sale terms, so
    // this legacy route can only expose an already published PDF edition.
    const publication = await this.prisma.documentPublication.findUnique({
      where: { documentId_languageId: { documentId, languageId: language.id } },
    });
    if (!publication || publication.status !== 'PUBLISHED') {
      throw new BadRequestException(
        'Publish this edition through the publications workflow (PDF, free or paid)',
      );
    }
    const translations = await this.prisma.translation.count({
      where: { documentId, targetLanguageId: language.id, status: 'APPROVED' },
    });
    const total = await this.prisma.translation.count({ where: { documentId, targetLanguageId: language.id } });
    return this.prisma.documentLanguage.update({
      where: { documentId_languageId: { documentId, languageId: language.id } },
      data: { isPublished: true, publishedAt: new Date(), approvedCount: translations, segmentCount: total },
    });
  }
}
