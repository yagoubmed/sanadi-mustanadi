import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';
import { DocumentAccessService } from '../common/document-access.service';
import { AuditService } from '../common/audit.service';
import { AuthUser } from '../common/current-user.decorator';
import { PERMISSIONS } from '@sanadi/shared';

type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonRecord : null;
}

function cloneRecord(value: unknown): JsonRecord {
  return asRecord(value) ? JSON.parse(JSON.stringify(value)) as JsonRecord : {};
}

export interface VisualReviewInput {
  decision: 'ACCEPTED' | 'REJECTED';
  note?: string;
  editedSummary?: string;
  editedDetails?: Record<string, unknown>;
}

/**
 * AI visual review is opt-in and advisory. Only an accepted, attributed review
 * may enter public readers, exports and translation memory context.
 */
@Injectable()
export class VisualReviewService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: DocumentAccessService,
    private readonly audit: AuditService,
  ) {}

  canSeeUnreviewed(user: AuthUser | undefined): boolean {
    return Boolean(user && (user.role === 'ADMIN' || user.permissions.includes(PERMISSIONS.TRANSLATION_REVIEW)));
  }

  sanitizeVisual<T extends {
    coordinates?: unknown;
    reviewedSuggestion?: unknown;
    reviewStatus?: string;
  }>(visual: T, user: AuthUser | undefined): T {
    const coordinates = cloneRecord(visual.coordinates);
    if (!coordinates.aiSuggestion && !coordinates.reviewedSuggestion) return visual;

    const accepted = visual.reviewStatus === 'ACCEPTED' && asRecord(visual.reviewedSuggestion);
    if (accepted) {
      coordinates.aiSuggestion = accepted;
      return { ...visual, coordinates };
    }
    if (this.canSeeUnreviewed(user)) {
      return { ...visual, coordinates };
    }

    delete coordinates.aiSuggestion;
    delete coordinates.reviewedSuggestion;
    coordinates.aiSuggestionWithheld = true;
    return { ...visual, coordinates, reviewedSuggestion: null };
  }

  sanitizeBlockMetadata<T extends { metadata?: unknown }>(block: T, user: AuthUser | undefined): T {
    const metadata = cloneRecord(block.metadata);
    const suggestion = asRecord(metadata.aiVisionSuggestion);
    if (!suggestion) return block;
    if (suggestion.status === 'ACCEPTED' || this.canSeeUnreviewed(user)) return { ...block, metadata };

    delete metadata.aiVisionSuggestion;
    return { ...block, metadata };
  }

  async review(documentId: string, visualId: string, user: AuthUser, input: VisualReviewInput) {
    if (user.role !== 'ADMIN' && !user.permissions.includes(PERMISSIONS.TRANSLATION_REVIEW)) {
      throw new ForbiddenException('Visual review permission required');
    }
    await this.access.assert(user, documentId, 'read');
    const visual = await this.prisma.visualElement.findFirst({ where: { id: visualId, documentId } });
    if (!visual) throw new NotFoundException('Visual element not found');

    const coordinates = cloneRecord(visual.coordinates);
    const original = asRecord(coordinates.aiSuggestion) ?? asRecord(visual.reviewedSuggestion);
    if (!original) throw new BadRequestException('This visual element has no AI suggestion to review');

    const edited = Boolean(input.editedSummary || input.editedDetails);
    const reviewedAt = new Date();
    const reviewedSuggestion: JsonRecord = {
      ...original,
      kind: original.kind ?? 'IMAGE',
      summary: input.editedSummary ?? original.summary,
      details: input.editedDetails ?? original.details ?? {},
      confidence: original.confidence ?? 50,
      simulated: false,
      reviewRequired: false,
      status: input.decision,
      source: 'AI_SUGGESTION_HUMAN_REVIEW',
      edited,
      reviewedBy: { id: user.id, name: user.displayName, email: user.email },
      reviewedAt: reviewedAt.toISOString(),
    };
    coordinates.aiSuggestion = reviewedSuggestion;

    const updated = await this.prisma.visualElement.update({
      where: { id: visual.id },
      data: {
        reviewStatus: input.decision,
        reviewedSuggestion: reviewedSuggestion as never,
        reviewedById: user.id,
        reviewedAt,
        reviewNote: input.note,
        coordinates: coordinates as never,
      },
    });

    if (visual.contentBlockId) {
      const block = await this.prisma.contentBlock.findUnique({ where: { id: visual.contentBlockId } });
      if (block) {
        const metadata = cloneRecord(block.metadata);
        metadata.aiVisionSuggestion = reviewedSuggestion;
        metadata.verifiedVisualReview = input.decision === 'ACCEPTED';
        await this.prisma.contentBlock.update({
          where: { id: block.id },
          data: { metadata: metadata as never },
        });
      }
    }

    await this.prisma.visualReviewRecord.create({
      data: {
        visualElementId: visual.id,
        reviewerId: user.id,
        decision: input.decision,
        originalSuggestion: original as never,
        reviewedSuggestion: reviewedSuggestion as never,
        note: input.note,
      },
    });
    await this.audit.log({
      actorId: user.id,
      action: 'VISUAL_SUGGESTION_REVIEW',
      entityType: 'VisualElement',
      entityId: visual.id,
      metadata: { documentId, decision: input.decision, edited, provider: original.provider ?? null, model: original.model ?? null },
    });
    return this.sanitizeVisual(updated, user);
  }
}
