import { BadRequestException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { AuthUser } from '../common/current-user.decorator';
import { AdminService } from './admin.service';

const admin: AuthUser = {
  id: 'admin-1',
  email: 'admin@sanadi.local',
  displayName: 'Administrator',
  role: 'ADMIN',
  permissions: ['admin:access'],
};

function harness(options: { adminCount?: number; targetRole?: string; targetActive?: boolean } = {}) {
  const prisma = {
    $transaction: vi.fn((operations: Promise<unknown>[]) => Promise.all(operations)),
    user: {
      findMany: vi.fn().mockResolvedValue([{ id: 'u-1' }]),
      count: vi.fn().mockResolvedValue(options.adminCount ?? 2),
      findUnique: vi.fn().mockResolvedValue({
        id: 'u-1',
        email: 'user@example.com',
        role: { name: options.targetRole ?? 'USER' },
        isActive: options.targetActive ?? true,
      }),
      update: vi.fn().mockResolvedValue({
        id: 'u-1', email: 'user@example.com', role: { name: 'USER' },
        passwordHash: 'secret-hash-must-never-be-returned',
      }),
      delete: vi.fn().mockResolvedValue({ id: 'u-1' }),
    },
    role: { findUnique: vi.fn().mockResolvedValue({ id: 'role-user', name: 'USER' }) },
    document: {
      findMany: vi.fn().mockResolvedValue([{ id: 'doc-owned' }]),
      update: vi.fn().mockResolvedValue({ id: 'doc-1', status: 'READY' }),
      count: vi.fn().mockResolvedValue(2),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    translationReview: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
    translationCorrection: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
    translationReport: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
    copyrightReport: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
    translationTask: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }), count: vi.fn().mockResolvedValue(0) },
    visualReviewRecord: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
    visualElement: { updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
    translationVersion: { updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
    terminology: { updateMany: vi.fn().mockResolvedValue({ count: 0 }), count: vi.fn().mockResolvedValue(0) },
    notification: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
    passwordResetToken: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
    translation: { count: vi.fn().mockResolvedValue(0) },
    translationMemory: { count: vi.fn().mockResolvedValue(0) },
    documentLanguage: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
    language: {
      delete: vi.fn().mockResolvedValue({ id: 'lang-1' }),
      findUnique: vi.fn().mockResolvedValue(null),
      findFirst: vi.fn().mockImplementation(({ where }) => Promise.resolve(
        ['en', 'lang-en'].includes(where.code) ? { id: 'lang-en' }
          : ['ar', 'lang-ar'].includes(where.code) ? { id: 'lang-ar' } : null,
      )),
    },
    translationCreditEntry: {
      findMany: vi.fn().mockResolvedValue([{ id: 'credit-1', amountUsd: 1.25 }]),
      count: vi.fn().mockResolvedValue(1),
      findUnique: vi.fn().mockResolvedValue({
        id: 'credit-1', payeeId: 'u-1', amountUsd: 1.25, status: 'OUTSTANDING',
      }),
      update: vi.fn().mockResolvedValue({ id: 'credit-1', status: 'SETTLED' }),
      aggregate: vi.fn().mockResolvedValue({ _sum: { amountUsd: 1.25 }, _count: 1 }),
    },
    translationCreditRate: {
      findUnique: vi.fn().mockResolvedValue(null),
      findFirst: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue({ id: 'rate-1' }),
      update: vi.fn().mockResolvedValue({ id: 'rate-1' }),
      delete: vi.fn().mockResolvedValue({ id: 'rate-1' }),
    },
    auditLog: { create: vi.fn().mockResolvedValue({}) },
  };
  const audit = { log: vi.fn().mockResolvedValue(undefined) };
  const documents = { remove: vi.fn().mockResolvedValue({ deleted: true }) };
  const service = new AdminService(prisma as never, audit as never, documents as never);
  return { service, prisma, audit, documents };
}

describe('admin management service', () => {
  it('clamps page size and returns a total for paginated user lists', async () => {
    const { service, prisma } = harness();
    const result = await service.usersPaged(1, 500, 'test');
    expect(result).toEqual({ items: [{ id: 'u-1' }], total: 2 });
    expect(prisma.user.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 100 }));
  });

  it('never returns a password hash from user mutations', async () => {
    const { service } = harness();
    const result = await service.setRole('u-1', 'USER' as never, admin);
    expect(result).not.toHaveProperty('passwordHash');
  });

  it('refuses to change the acting administrator own role', async () => {
    const { service } = harness();
    await expect(service.setRole(admin.id, 'USER' as never, admin)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuses to disable the last active administrator', async () => {
    const { service } = harness({ adminCount: 1, targetRole: 'ADMIN', targetActive: true });
    await expect(service.setActive('u-1', false, admin)).rejects.toThrow(/last active administrator/);
  });

  it('removes owned documents through the document service before deleting a user', async () => {
    const { service, documents, prisma } = harness();
    await expect(service.deleteUser('u-1', admin)).resolves.toEqual({ deleted: true });
    expect(documents.remove).toHaveBeenCalledWith('doc-owned', admin);
    expect(prisma.user.delete).toHaveBeenCalledWith({ where: { id: 'u-1' } });
  });

  it('refuses to delete the last administrator', async () => {
    const { service } = harness({ adminCount: 1, targetRole: 'ADMIN', targetActive: true });
    await expect(service.deleteUser('u-1', admin)).rejects.toThrow(/last active administrator/);
  });

  it('only writes allowlisted document fields', async () => {
    const { service, prisma } = harness();
    await service.updateDocument('doc-1', { status: 'READY' as never, visibility: 'PUBLIC' as never }, admin);
    expect(prisma.document.update).toHaveBeenCalledWith({
      where: { id: 'doc-1' },
      data: { status: 'READY', visibility: 'PUBLIC' },
    });
  });

  it('refuses to delete a language still referenced by documents', async () => {
    const { service } = harness();
    await expect(service.deleteLanguage('lang-1', admin)).rejects.toThrow(/still referenced/);
  });

  it('settles a credit manually with a note and an audit entry', async () => {
    const { service, prisma, audit } = harness();
    await service.settleCreditEntry('credit-1', admin, { note: 'Cash settlement' });
    expect(prisma.translationCreditEntry.update).toHaveBeenCalledWith({
      where: { id: 'credit-1' },
      data: expect.objectContaining({ status: 'SETTLED', settledById: admin.id, settlementNote: 'Cash settlement' }),
    });
    expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({
      action: 'ADMIN_CREDIT_SETTLED',
      metadata: expect.objectContaining({ payeeId: 'u-1', amountUsd: 1.25 }),
    }));
  });

  it('creates a language-pair rate only once and audits it', async () => {
    const { service, prisma, audit } = harness();
    const input = {
      sourceLanguageId: 'lang-en', targetLanguageId: 'lang-ar',
      usdPerWords: 5, wordBase: 20, correctionFactor: 0.25,
    };
    await service.createCreditRate(input, admin);
    expect(prisma.translationCreditRate.create).toHaveBeenCalledWith({ data: input });
    prisma.translationCreditRate.findUnique.mockResolvedValueOnce({ id: 'rate-1' });
    await expect(service.createCreditRate(input, admin)).rejects.toThrow(/already exists/);
    expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'ADMIN_CREDIT_RATE_CREATE' }));
  });

  it('lists credit entries with pagination', async () => {
    const { service, prisma } = harness();
    await expect(service.creditEntriesPaged(1, 500, 'translator')).resolves.toEqual({
      items: [{ id: 'credit-1', amountUsd: 1.25 }], total: 1,
    });
    expect(prisma.translationCreditEntry.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 100 }));
  });

  it('updates the price and word base for a language pair and audits it', async () => {
    const { service, prisma, audit } = harness();
    prisma.translationCreditRate.findUnique.mockResolvedValueOnce({
      id: 'rate-1', sourceLanguageId: 'lang-en', targetLanguageId: 'lang-ar',
      usdPerWords: 1, wordBase: 100, correctionFactor: 0.25, isActive: true,
    });
    await service.updateCreditRate('rate-1', { usdPerWords: 5, wordBase: 20 }, admin);
    expect(prisma.translationCreditRate.update).toHaveBeenCalledWith({
      where: { id: 'rate-1' },
      data: expect.objectContaining({
        sourceLanguageId: 'lang-en', targetLanguageId: 'lang-ar',
        usdPerWords: 5, wordBase: 20, correctionFactor: 0.25, isActive: true,
      }),
    });
    expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({
      action: 'ADMIN_CREDIT_RATE_UPDATE',
      metadata: expect.objectContaining({ usdPerWords: 5, wordBase: 20 }),
    }));
  });
});
