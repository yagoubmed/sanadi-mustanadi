import { Job } from 'bullmq';
import { PrismaClient } from '@prisma/client';
import { getProviderChain } from '../ai/providers';
import { recordAiCall } from '../ai/metrics';
import { containsLatexCommand, stripResidualLatex } from '../documents/parse';
import { Logger } from '../logger';
import {
  buildTranslationCredit, embedText, isSimulatedTranslation, normalizeText, textHash, vectorLiteral,
} from '@sanadi/shared';
import type { ReviewedVisualContext, TranslationResult } from '../ai/provider';
import { hasRetriesRemaining, requireCompleteTranslationOutput } from './translation-output';

const prisma = new PrismaClient();

interface TranslationJobData {
  taskId: string;
  documentId: string;
  targetLanguageCode: string;
  providerCode: string;
  style: string;
  qualityLevel: string;
  useTerminology: boolean;
  useTranslationMemory: boolean;
  blockIds?: string[];
  correlationId?: string;
  queuedAt?: string;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

export async function processTranslation(job: Job<TranslationJobData>): Promise<{ segments: number; warnings: string[] }> {
  const data = job.data;
  const logContext = { correlationId: data.correlationId, taskId: data.taskId, documentId: data.documentId };
  const queuedAtMs = data.queuedAt ? new Date(data.queuedAt).getTime() : NaN;
  const queueWaitMs = Number.isFinite(queuedAtMs) ? Math.max(0, Date.now() - queuedAtMs) : undefined;
  Logger.log(`Translation job started for ${data.targetLanguageCode}`, logContext);
  const task = await prisma.translationTask.findUniqueOrThrow({
    where: { id: data.taskId },
    include: {
      targetLanguage: true,
      requestedBy: { select: { id: true, displayName: true, email: true } },
      document: { include: { originalLanguage: true, versions: { where: { isCurrent: true }, take: 1 } } },
    },
  });
  if (task.status === 'COMPLETED') return { segments: 0, warnings: ['Already completed'] };

  try {
  await prisma.translationTask.update({
    where: { id: task.id },
    data: { status: 'RUNNING', startedAt: new Date(), errorMessage: null },
  });

  const version = task.document.versions[0];
  if (!version) throw new Error('Document has no extracted version');

  const blocks = await prisma.contentBlock.findMany({
    where: {
      documentVersionId: version.id,
      isTranslatable: true,
      ...(data.blockIds && data.blockIds.length ? { id: { in: data.blockIds } } : {}),
    },
    orderBy: { orderIndex: 'asc' },
  });
  await prisma.translationTask.update({ where: { id: task.id }, data: { totalBlocks: blocks.length } });
  if (blocks.length === 0) throw new Error('No translatable blocks found');

  const terminology = data.useTerminology
    ? (await prisma.terminology.findMany({
        where: { documentId: task.documentId, targetLanguageId: task.targetLanguageId },
      })).map((t) => ({ source: t.sourceTerm, target: t.targetTerm }))
    : [];

  const providerChain = getProviderChain(data.providerCode);
  const firstProvider = providerChain[0];
  if (!firstProvider) throw new Error(`No configured AI provider for ${data.providerCode}`);
  let providerCode = firstProvider.code;
  let providerModel = firstProvider.model;
  const warnings: string[] = [];
  const latexDocument = /\.(tex|zip)$/i.test(task.document.originalFilename);
  let latexCleanupWarned = false;
  const cleanLatex = (text: string): string => {
    if (!latexDocument || !containsLatexCommand(text)) return text;
    if (!latexCleanupWarned) {
      warnings.push('Removed residual LaTeX commands so translation text contains prose only.');
      latexCleanupWarned = true;
    }
    return stripResidualLatex(text);
  };
  let reused = 0;
  let translatedCount = 0;
  let fallbackWarned = false;

  const pending: { blockId: string; text: string; type: string }[] = [];
  const reuseResults = new Map<string, {
    text: string;
    provider: string;
    model: string;
    translatorName?: string | null;
    translatorEmail?: string | null;
    translatorId?: string | null;
  }>();

  for (const block of blocks) {
    const sourceText = cleanLatex(block.text ?? '');
    if (!sourceText.trim()) continue;

    if (data.useTranslationMemory) {
      const { vector } = await embedText(sourceText);
      const vectorRows = await prisma.$queryRaw<Array<{ id: string; score: number }>>`
        SELECT tm."id" AS id,
               1 - (tm."embedding" <=> ${vectorLiteral(vector)}::vector) AS score
        FROM "TranslationMemory" tm
        JOIN "ContentBlock" cb ON cb."id" = tm."sourceBlockId"
        JOIN "Document" d ON d."id" = cb."documentId"
        WHERE tm."sourceLanguageId" = ${task.document.originalLanguageId}
          AND tm."targetLanguageId" = ${task.targetLanguageId}
          AND tm."approvalStatus"::text = 'APPROVED'
          AND tm."qualityScore" >= 4.5
          AND tm."provider" <> 'dev-mock'
          AND tm."model" <> 'mock-v1'
          AND tm."embedding" IS NOT NULL
          AND d."allowPublicTmReuse" = true
          AND d."underCopyrightReview" = false
        ORDER BY tm."embedding" <=> ${vectorLiteral(vector)}::vector
        LIMIT 5
      `;
      const threshold = Number(process.env.TM_VECTOR_REUSE_THRESHOLD ?? 0.85);
      const vectorMatchId = vectorRows.find((row) => Number(row.score) >= threshold)?.id;
      if (vectorMatchId) {
        const candidate = await prisma.translationMemory.findUnique({
          where: { id: vectorMatchId },
          include: {
            sourceBlock: { include: { document: { select: { allowPublicTmReuse: true, underCopyrightReview: true } } } },
            translationVersion: { include: { createdBy: { select: { id: true, displayName: true, email: true } } } },
          },
        });
        if (candidate && !isSimulatedTranslation(candidate)
          && candidate.sourceBlock.document.allowPublicTmReuse
          && !candidate.sourceBlock.document.underCopyrightReview) {
          reuseResults.set(block.id, {
            text: cleanLatex(candidate.translatedText),
            provider: candidate.provider,
            model: candidate.model,
            translatorName: candidate.translationVersion.createdBy?.displayName,
            translatorEmail: candidate.translationVersion.createdBy?.email,
            translatorId: candidate.translationVersion.createdBy?.id,
          });
          await prisma.translationMemory.update({ where: { id: candidate.id }, data: { reuseCount: { increment: 1 } } });
          reused += 1;
          continue;
        }
      }

      const matches = await prisma.translationMemory.findMany({
        where: {
          targetLanguageId: task.targetLanguageId,
          sourceLanguageId: task.document.originalLanguageId,
          approvalStatus: 'APPROVED',
          qualityScore: { gte: 4.5 },
          provider: { not: 'dev-mock' },
          model: { not: 'mock-v1' },
          OR: [
            { normalizedSourceText: normalizeText(sourceText) },
            { sourceText },
          ],
        },
        include: {
          sourceBlock: { include: { document: { select: { allowPublicTmReuse: true, underCopyrightReview: true } } } },
          translationVersion: { include: { createdBy: { select: { id: true, displayName: true, email: true } } } },
        },
        take: 1,
      });
      const match = matches.find((m) => !isSimulatedTranslation(m)
        && m.sourceBlock.document.allowPublicTmReuse
        && !m.sourceBlock.document.underCopyrightReview);
      if (match) {
        reuseResults.set(block.id, {
          text: cleanLatex(match.translatedText),
          provider: match.provider,
          model: match.model,
          translatorName: match.translationVersion.createdBy?.displayName,
          translatorEmail: match.translationVersion.createdBy?.email,
          translatorId: match.translationVersion.createdBy?.id,
        });
        await prisma.translationMemory.update({ where: { id: match.id }, data: { reuseCount: { increment: 1 } } });
        reused += 1;
        continue;
      }
    }
    pending.push({ blockId: block.id, text: sourceText, type: block.type });
  }

  const chunkSize = 12;
  for (let i = 0; i < pending.length; i += chunkSize) {
    const chunk = pending.slice(i, i + chunkSize);
    // Only human-accepted visual descriptions may inform translation context.
    const acceptedVisuals = await prisma.visualElement.findMany({
      where: { contentBlockId: { in: chunk.map((unit) => unit.blockId) }, reviewStatus: 'ACCEPTED' },
      select: { contentBlockId: true, kind: true, reviewedSuggestion: true, reviewedById: true },
    });
    const visualContext: ReviewedVisualContext[] = acceptedVisuals.flatMap((visual) => {
      const suggestion = asRecord(visual.reviewedSuggestion);
      if (!visual.contentBlockId || typeof suggestion?.summary !== 'string' || !suggestion.summary.trim()) return [];
      return [{
        blockId: visual.contentBlockId,
        kind: visual.kind,
        summary: suggestion.summary,
        details: asRecord(suggestion.details) ?? undefined,
        reviewedBy: visual.reviewedById ?? undefined,
      }];
    });
    const request = {
      units: chunk,
      sourceLanguage: task.document.originalLanguage.code,
      targetLanguage: task.targetLanguage.code,
      style: data.style,
      qualityLevel: data.qualityLevel,
      terminology,
      previousContext: blocks.slice(Math.max(0, i - 3), i).map((b) => b.text ?? ''),
      visualContext,
    };
    const errors: string[] = [];
    let result: TranslationResult | undefined;
    for (const candidate of providerChain) {
      const startedAt = Date.now();
      try {
        result = await candidate.translate(request);
        await recordAiCall(prisma, {
          ...logContext,
          userId: task.requestedById,
          kind: 'TRANSLATION',
          provider: result.provider,
          model: result.model,
          status: result.simulated ? 'SUCCESS_SIMULATED' : 'SUCCESS',
          startedAt,
          queueWaitMs,
          usage: result.usage,
        });
        if (candidate !== firstProvider && !fallbackWarned) {
          warnings.push(`Provider fallback used: ${candidate.code}. ${errors.join(' | ')}`);
          fallbackWarned = true;
        }
        providerCode = result.provider;
        providerModel = result.model;
        break;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        errors.push(`${candidate.code}: ${message}`);
        await recordAiCall(prisma, {
          ...logContext,
          userId: task.requestedById,
          kind: 'TRANSLATION',
          provider: candidate.code,
          model: candidate.model,
          status: 'FAILURE',
          startedAt,
          queueWaitMs,
          errorMessage: message,
        });
      }
    }
    if (!result) throw new Error(`All translation providers failed: ${errors.join(' | ')}`);
    warnings.push(...result.warnings);

    const completedTranslations = requireCompleteTranslationOutput(
      chunk.map((unit) => unit.blockId),
      result.translations,
    );
    for (const output of completedTranslations) {
      const translated = cleanLatex(output.text);
      if (translated.trim()) {
        reuseResults.set(output.blockId, {
          text: translated,
          provider: result.provider,
          model: result.model,
        });
        translatedCount += 1;
      }
    }
    const progress = Math.min(100, Math.round(((i + chunkSize) / pending.length) * 100));
    await prisma.translationTask.update({
      where: { id: task.id },
      data: { processedBlocks: Math.min(pending.length, i + chunkSize), progress },
    });
    await job.updateProgress(progress);
  }

  for (const block of blocks) {
    const result = reuseResults.get(block.id);
    if (!result) continue;
    const sourceHash = textHash(block.text ?? '');
    const existing = await prisma.translation.findUnique({
      where: { sourceBlockId_targetLanguageId: { sourceBlockId: block.id, targetLanguageId: task.targetLanguageId } },
      include: { versions: { orderBy: { versionNumber: 'desc' }, take: 1 } },
    });
    const nextVersion = (existing?.versions[0]?.versionNumber ?? 0) + 1;
    const simulated = result.provider === 'dev-mock' || result.model === 'mock-v1';
    const attribution = {
      translatorName: task.requestedBy.displayName,
      translatorEmail: task.requestedBy.email,
      provider: result.provider,
      model: result.model,
      origin: 'AI',
      basedOnTranslatorName: result.translatorName && result.translatorName !== task.requestedBy.displayName
        ? result.translatorName
        : undefined,
    };
    const createdVersion = await prisma.translationVersion.create({
      data: {
        translationId: existing?.id ?? (await prisma.translation.create({
          data: {
            documentId: task.documentId,
            sourceBlockId: block.id,
            targetLanguageId: task.targetLanguageId,
            status: 'PENDING',
          },
        })).id,
        versionNumber: nextVersion,
        translatedText: result.text,
        provider: result.provider,
        model: result.model,
        style: data.style,
        qualityLevel: data.qualityLevel,
        sourceHash,
        origin: 'AI',
        createdById: task.requestedById,
        isCurrent: true,
        metadata: {
          simulated,
          ...attribution,
          attribution: buildTranslationCredit(attribution),
        } as never,
      },
    });
    await prisma.translationVersion.updateMany({
      where: { translationId: createdVersion.translationId, id: { not: createdVersion.id } },
      data: { isCurrent: false },
    });
    await prisma.translation.update({
      where: { id: createdVersion.translationId },
      data: { currentVersionId: createdVersion.id, status: 'PENDING' },
    });
  }

  const publishedSegments = await prisma.translation.count({
    where: { documentId: task.documentId, targetLanguageId: task.targetLanguageId },
  });
  await prisma.documentLanguage.upsert({
    where: { documentId_languageId: { documentId: task.documentId, languageId: task.targetLanguageId } },
    create: { documentId: task.documentId, languageId: task.targetLanguageId, segmentCount: publishedSegments },
    update: { segmentCount: publishedSegments },
  });

  await prisma.translationTask.update({
    where: { id: task.id },
    data: { status: 'COMPLETED', progress: 100, completedAt: new Date(), processedBlocks: blocks.length },
  });
  await prisma.notification.create({
    data: {
      userId: task.requestedById,
      type: 'TRANSLATION_COMPLETED',
      title: 'Translation completed',
      body: `${task.targetLanguage.nameEn}: ${blocks.length} segments processed (${reused} reused from memory).${providerCode === 'dev-mock' || providerModel === 'mock-v1' ? ' DEMO PROVIDER - NOT REAL AI OUTPUT.' : ''}`,
      data: { documentId: task.documentId, taskId: task.id } as never,
    },
  });

  return { segments: blocks.length, warnings: [...warnings, `reused:${reused}`, `translated:${translatedCount}`] };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    Logger.error('Translation job failed', error, logContext);
    const retryPending = hasRetriesRemaining(job.attemptsMade, job.opts.attempts);
    await prisma.translationTask.update({
      where: { id: task.id },
      data: {
        status: retryPending ? 'QUEUED' : 'FAILED',
        errorMessage: retryPending ? null : message.slice(0, 4000),
        completedAt: retryPending ? null : new Date(),
      },
    });
    if (!retryPending) {
      await prisma.notification.create({
        data: {
          userId: task.requestedById,
          type: 'TRANSLATION_FAILED',
          title: 'Translation failed',
          body: `${task.targetLanguage.nameEn}: ${message.slice(0, 500)}`,
          data: { documentId: task.documentId, taskId: task.id } as never,
        },
      });
    }
    throw error;
  }
}
