import { ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { AuthUser } from '../common/current-user.decorator';
import { VisualReviewService } from './visual-review.service';

const reviewer: AuthUser = {
  id: 'reviewer-1',
  email: 'reviewer@sanadi.local',
  displayName: 'Reviewer',
  role: 'TRANSLATOR',
  permissions: ['translation:review'],
};
const reader: AuthUser = {
  id: 'reader-1',
  email: 'reader@sanadi.local',
  displayName: 'Reader',
  role: 'USER',
  permissions: [],
};

const suggestion = {
  kind: 'TABLE',
  summary: 'A table of measurements',
  details: { rows: 3 },
  confidence: 72,
  provider: 'gemini',
  model: 'gemini-3.1-flash-lite',
  simulated: false,
  reviewRequired: true,
  status: 'PENDING_REVIEW',
};

function coordinates(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function harness() {
  const visual = {
    id: 'visual-1',
    documentId: 'doc-1',
    contentBlockId: 'block-1',
    kind: 'TABLE',
    reviewStatus: 'PENDING_REVIEW',
    coordinates: { regions: [], semantic: { kind: 'TABLE' }, aiSuggestion: suggestion },
  };
  const prisma = {
    visualElement: {
      findFirst: vi.fn().mockResolvedValue(visual),
      update: vi.fn().mockImplementation(({ data }) => Promise.resolve({ ...visual, ...data })),
    },
    contentBlock: {
      findUnique: vi.fn().mockResolvedValue({ id: 'block-1', metadata: { source: 'embedded-image' } }),
      update: vi.fn().mockResolvedValue({}),
    },
    visualReviewRecord: { create: vi.fn().mockResolvedValue({}) },
  };
  const access = { assert: vi.fn().mockResolvedValue({ id: 'doc-1' }) };
  const audit = { log: vi.fn().mockResolvedValue(undefined) };
  const service = new VisualReviewService(prisma as never, access as never, audit as never);
  return { service, visual, prisma, access, audit };
}

describe('visual suggestion review', () => {
  it('withholds pending AI output from ordinary readers but shows it to reviewers', () => {
    const { service, visual } = harness();
    const forReader = service.sanitizeVisual(visual, reader);
    expect(coordinates(forReader.coordinates).aiSuggestion).toBeUndefined();
    expect(coordinates(forReader.coordinates).aiSuggestionWithheld).toBe(true);
    expect(coordinates(service.sanitizeVisual(visual, reviewer).coordinates).aiSuggestion).toEqual(suggestion);
  });

  it('refuses review without translation review permission', async () => {
    const { service, prisma } = harness();
    await expect(service.review('doc-1', 'visual-1', reader, { decision: 'ACCEPTED' }))
      .rejects.toThrow(ForbiddenException);
    expect(prisma.visualElement.findFirst).not.toHaveBeenCalled();
  });

  it('accepts with an edited summary and persists reviewer attribution and audit', async () => {
    const { service, prisma, audit } = harness();
    const result = await service.review('doc-1', 'visual-1', reviewer, {
      decision: 'ACCEPTED',
      editedSummary: 'Reviewed table of measurements',
      note: 'Checked against the source image',
    });
    expect(result.reviewStatus).toBe('ACCEPTED');
    expect(coordinates(result.coordinates).aiSuggestion).toMatchObject({
      status: 'ACCEPTED',
      summary: 'Reviewed table of measurements',
      reviewRequired: false,
      simulated: false,
      source: 'AI_SUGGESTION_HUMAN_REVIEW',
      edited: true,
      reviewedBy: { id: reviewer.id, name: reviewer.displayName },
    });
    expect(prisma.visualReviewRecord.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ decision: 'ACCEPTED', reviewerId: reviewer.id }),
    }));
    expect(prisma.contentBlock.update).toHaveBeenCalled();
    expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'VISUAL_SUGGESTION_REVIEW' }));
  });

  it('rejects AI output and keeps it hidden from ordinary readers', async () => {
    const { service, visual } = harness();
    const result = await service.review('doc-1', 'visual-1', reviewer, { decision: 'REJECTED' });
    expect(result.reviewStatus).toBe('REJECTED');
    const visible = service.sanitizeVisual(result, reader);
    expect(coordinates(visible.coordinates).aiSuggestion).toBeUndefined();
    expect(coordinates(visible.coordinates).aiSuggestionWithheld).toBe(true);
    expect(visual.reviewStatus).toBe('PENDING_REVIEW');
  });
});
