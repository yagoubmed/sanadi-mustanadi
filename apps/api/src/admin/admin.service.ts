import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import {
  CorrectionState, CreditEntryStatus, DocumentStatus, MemoryApproval, Prisma, ReportStatus, RoleName,
  TaskStatus, TranslationStatus, Visibility,
} from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { AuthUser } from '../common/current-user.decorator';

import { DocumentsService } from '../documents/documents.service';
import {
  AdminDocumentPatch, CategoryInput, CreateLanguageInput, CreateNotificationInput,
  CreateUserInput, CreditRateInput, PolicyInput, ProviderInput, SettleCreditInput,
  UpdateCreditRateInput, UpdateLanguageInput, UpdatePolicyInput, UpdateUserInput,
} from './admin.schemas';

@Injectable()
export class AdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly documents: DocumentsService,
  ) {}

  private pageArgs(page?: number, pageSize?: number) {
    const p = Number.isFinite(page) && (page ?? 0) > 0 ? Math.floor(page as number) : 1;
    const size = Math.min(100, Math.max(1, Number.isFinite(pageSize) && (pageSize ?? 0) > 0 ? Math.floor(pageSize as number) : 20));
    return { skip: (p - 1) * size, take: size };
  }

  private safeUser<T extends { passwordHash?: unknown }>(user: T): Omit<T, 'passwordHash'> {
    const { passwordHash: _passwordHash, ...rest } = user;
    return rest;
  }

  private async assertNotSelf(actor: AuthUser, userId: string, action: string) {
    if (actor.id === userId) throw new BadRequestException(`You cannot ${action} your own administrator account here`);
  }

  /** Prevents locking the system out by demoting, disabling or deleting the final active admin. */
  private async assertNotLastAdmin(userId: string, action: string, nextIsAdmin = false, nextIsActive = false) {
    const target = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { role: { select: { name: true } }, isActive: true },
    });
    if (!target) throw new NotFoundException('User not found');
    const wasAdmin = target.role.name === RoleName.ADMIN;
    if ((wasAdmin && target.isActive) || (nextIsAdmin && nextIsActive)) {
      const admins = await this.prisma.user.count({ where: { role: { name: RoleName.ADMIN }, isActive: true } });
      const losesAdmin = wasAdmin && (!nextIsAdmin || !nextIsActive);
      if (admins <= 1 && losesAdmin) {
        throw new BadRequestException(`Cannot ${action} the last active administrator`);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Users
  // ---------------------------------------------------------------------------

  users(page = 1, pageSize = 20) {
    return this.prisma.user.findMany({
      select: { id: true, email: true, displayName: true, isActive: true, role: true, createdAt: true },
      skip: (page - 1) * pageSize,
      take: pageSize,
      orderBy: { createdAt: 'desc' },
    });
  }

  async usersPaged(page = 1, pageSize = 20, search = '') {
    const { skip, take } = this.pageArgs(page, pageSize);
    const q = search.trim();
    const where: Prisma.UserWhereInput = q
      ? { OR: [{ email: { contains: q, mode: 'insensitive' } }, { displayName: { contains: q, mode: 'insensitive' } }] }
      : {};
    const [items, total] = await this.prisma.$transaction([
      this.prisma.user.findMany({
        where,
        select: {
          id: true, email: true, displayName: true, isActive: true, interfaceLang: true, createdAt: true,
          role: { select: { name: true } },
          _count: { select: { ownedDocuments: true, tasks: true } },
        },
        skip, take, orderBy: { createdAt: 'desc' },
      }),
      this.prisma.user.count({ where }),
    ]);
    return { items, total };
  }

  async createUser(input: CreateUserInput, actor: AuthUser) {
    const email = input.email.toLowerCase().trim();
    if (await this.prisma.user.findUnique({ where: { email } })) throw new BadRequestException('Email already registered');
    const role = await this.prisma.role.findUnique({ where: { name: input.role } });
    if (!role) throw new BadRequestException('Unknown role');
    const created = await this.prisma.user.create({
      data: {
        email,
        passwordHash: await bcrypt.hash(input.password, 12),
        displayName: input.displayName,
        interfaceLang: input.interfaceLang,
        isActive: input.isActive,
        roleId: role.id,
      },
      include: { role: { select: { name: true } } },
    });
    await this.audit.log({ actorId: actor.id, action: 'ADMIN_USER_CREATE', entityType: 'User', entityId: created.id, metadata: { email, role: input.role } });
    return this.safeUser(created);
  }

  async updateUser(userId: string, input: UpdateUserInput, actor: AuthUser) {
    const data: Prisma.UserUpdateInput = {};
    if (input.displayName !== undefined) data.displayName = input.displayName;
    if (input.interfaceLang !== undefined) data.interfaceLang = input.interfaceLang;
    if (input.email !== undefined) {
      data.email = input.email.toLowerCase().trim();
      const existing = await this.prisma.user.findUnique({ where: { email: data.email as string } });
      if (existing && existing.id !== userId) throw new BadRequestException('Email already registered');
    }
    const updated = await this.prisma.user.update({
      where: { id: userId }, data, include: { role: { select: { name: true } } },
    });
    await this.audit.log({ actorId: actor.id, action: 'ADMIN_USER_UPDATE', entityType: 'User', entityId: userId, metadata: input as Record<string, unknown> });
    return this.safeUser(updated);
  }

  async setRole(userId: string, role: RoleName, actor: AuthUser) {
    await this.assertNotSelf(actor, userId, 'change the role of');
    const roleRecord = await this.prisma.role.findUnique({ where: { name: role } });
    if (!roleRecord) throw new BadRequestException('Unknown role');
    await this.assertNotLastAdmin(userId, 'demote', role === RoleName.ADMIN, true);
    const updated = await this.prisma.user.update({
      where: { id: userId }, data: { roleId: roleRecord.id }, include: { role: { select: { name: true } } },
    });
    await this.audit.log({ actorId: actor.id, action: 'USER_ROLE_CHANGE', entityType: 'User', entityId: userId, metadata: { role } });
    return this.safeUser(updated);
  }

  async setActive(userId: string, isActive: boolean, actor: AuthUser) {
    await this.assertNotSelf(actor, userId, 'disable');
    await this.assertNotLastAdmin(userId, 'disable', false, isActive);
    const updated = await this.prisma.user.update({
      where: { id: userId }, data: { isActive }, include: { role: { select: { name: true } } },
    });
    await this.audit.log({ actorId: actor.id, action: 'USER_ACTIVE_CHANGE', entityType: 'User', entityId: userId, metadata: { isActive } });
    return this.safeUser(updated);
  }

  async deleteUser(userId: string, actor: AuthUser) {
    await this.assertNotSelf(actor, userId, 'delete');
    const target = await this.prisma.user.findUnique({ where: { id: userId }, select: { email: true } });
    if (!target) throw new NotFoundException('User not found');
    await this.assertNotLastAdmin(userId, 'delete');

    // Owned documents are removed through the document service so that stored
    // files are cleaned up as well as the database rows.
    const owned = await this.prisma.document.findMany({ where: { ownerId: userId }, select: { id: true } });
    for (const doc of owned) await this.documents.remove(doc.id, actor);

    await this.prisma.$transaction([
      this.prisma.visualReviewRecord.deleteMany({ where: { reviewerId: userId } }),
      this.prisma.translationReview.deleteMany({ where: { reviewerId: userId } }),
      this.prisma.translationCorrection.deleteMany({ where: { proposedById: userId } }),
      this.prisma.translationReport.deleteMany({ where: { reporterId: userId } }),
      this.prisma.copyrightReport.deleteMany({ where: { reporterId: userId } }),
      this.prisma.translationTask.deleteMany({ where: { requestedById: userId } }),
      this.prisma.visualElement.updateMany({
        where: { reviewedById: userId },
        data: { reviewedById: null, reviewNote: null, reviewedAt: null, reviewStatus: 'NOT_REVIEWED' },
      }),
      this.prisma.translationVersion.updateMany({ where: { createdById: userId }, data: { createdById: null } }),
      this.prisma.terminology.updateMany({ where: { createdById: userId }, data: { createdById: null } }),
      this.prisma.notification.deleteMany({ where: { userId } }),
      this.prisma.passwordResetToken.deleteMany({ where: { userId } }),
    ]);
    await this.prisma.user.delete({ where: { id: userId } });
    await this.audit.log({ actorId: actor.id, action: 'ADMIN_USER_DELETE', entityType: 'User', entityId: userId, metadata: { email: target.email, ownedDocuments: owned.length } });
    return { deleted: true };
  }

  // ---------------------------------------------------------------------------
  // Documents
  // ---------------------------------------------------------------------------

  async documentsPaged(page = 1, pageSize = 20, search = '', statusRaw?: string) {
    const { skip, take } = this.pageArgs(page, pageSize);
    const q = search.trim();
    const status = Object.values(DocumentStatus).includes(statusRaw as DocumentStatus) ? statusRaw as DocumentStatus : undefined;
    const where: Prisma.DocumentWhereInput = {
      ...(status ? { status } : {}),
      ...(q ? {
        OR: [
          { title: { contains: q, mode: 'insensitive' } },
          { originalFilename: { contains: q, mode: 'insensitive' } },
          { owner: { email: { contains: q, mode: 'insensitive' } } },
        ],
      } : {}),
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.document.findMany({
        where,
        select: {
          id: true, title: true, originalFilename: true, status: true, visibility: true,
          underCopyrightReview: true, createdAt: true,
          owner: { select: { id: true, email: true, displayName: true } },
          originalLanguage: { select: { code: true } },
          category: { select: { slug: true, nameEn: true } },
          _count: { select: { blocks: true, translations: true, downloadHistory: true } },
        },
        skip, take, orderBy: { createdAt: 'desc' },
      }),
      this.prisma.document.count({ where }),
    ]);
    return { items, total };
  }

  async updateDocument(documentId: string, input: AdminDocumentPatch, actor: AuthUser) {
    const data: Prisma.DocumentUpdateInput = {};
    for (const [key, value] of Object.entries(input)) {
      if (value !== undefined) (data as Record<string, unknown>)[key] = value;
    }
    const updated = await this.prisma.document.update({ where: { id: documentId }, data });
    await this.audit.log({ actorId: actor.id, action: 'ADMIN_DOCUMENT_UPDATE', entityType: 'Document', entityId: documentId, metadata: input as Record<string, unknown> });
    return updated;
  }

  async deleteDocument(documentId: string, actor: AuthUser) {
    const result = await this.documents.remove(documentId, actor);
    await this.audit.log({ actorId: actor.id, action: 'ADMIN_DOCUMENT_DELETE', entityType: 'Document', entityId: documentId });
    return result;
  }

  // ---------------------------------------------------------------------------
  // Translation tasks and segments
  // ---------------------------------------------------------------------------

  async tasksPaged(page = 1, pageSize = 20, statusRaw?: string) {
    const { skip, take } = this.pageArgs(page, pageSize);
    const status = Object.values(TaskStatus).includes(statusRaw as TaskStatus) ? statusRaw as TaskStatus : undefined;
    const where: Prisma.TranslationTaskWhereInput = status ? { status } : {};
    const [items, total] = await this.prisma.$transaction([
      this.prisma.translationTask.findMany({
        where,
        select: {
          id: true, status: true, progress: true, processedBlocks: true, totalBlocks: true,
          errorMessage: true, correlationId: true, createdAt: true,
          document: { select: { id: true, title: true } },
          targetLanguage: { select: { code: true } },
          requestedBy: { select: { email: true } },
        },
        skip, take, orderBy: { createdAt: 'desc' },
      }),
      this.prisma.translationTask.count({ where }),
    ]);
    return { items, total };
  }

  async setTaskStatus(taskId: string, status: TaskStatus, actor: AuthUser) {
    const task = await this.prisma.translationTask.findUnique({ where: { id: taskId }, select: { status: true } });
    if (!task) throw new NotFoundException('Translation task not found');
    if (task.status === TaskStatus.RUNNING && status !== TaskStatus.CANCELLED) {
      throw new BadRequestException('A running task can only be cancelled');
    }
    const updated = await this.prisma.translationTask.update({ where: { id: taskId }, data: { status } });
    await this.audit.log({ actorId: actor.id, action: 'ADMIN_TASK_STATUS', entityType: 'TranslationTask', entityId: taskId, metadata: { from: task.status, to: status } });
    return updated;
  }

  async deleteTask(taskId: string, actor: AuthUser) {
    const task = await this.prisma.translationTask.findUnique({ where: { id: taskId }, select: { status: true } });
    if (!task) throw new NotFoundException('Translation task not found');
    if (task.status === TaskStatus.RUNNING) throw new BadRequestException('Cancel the running task before deleting it');
    await this.prisma.translationTask.delete({ where: { id: taskId } });
    await this.audit.log({ actorId: actor.id, action: 'ADMIN_TASK_DELETE', entityType: 'TranslationTask', entityId: taskId });
    return { deleted: true };
  }

  async translationsPaged(page = 1, pageSize = 20, statusRaw?: string) {
    const { skip, take } = this.pageArgs(page, pageSize);
    const status = Object.values(TranslationStatus).includes(statusRaw as TranslationStatus) ? statusRaw as TranslationStatus : undefined;
    const where: Prisma.TranslationWhereInput = status ? { status } : {};
    const [items, total] = await this.prisma.$transaction([
      this.prisma.translation.findMany({
        where,
        select: {
          id: true, status: true, averageScore: true, reviewCount: true, updatedAt: true,
          document: { select: { id: true, title: true } },
          targetLanguage: { select: { code: true } },
          currentVersion: { select: { translatedText: true, provider: true, model: true } },
        },
        skip, take, orderBy: { updatedAt: 'desc' },
      }),
      this.prisma.translation.count({ where }),
    ]);
    return { items, total };
  }

  async setTranslationStatus(translationId: string, status: TranslationStatus, actor: AuthUser) {
    const updated = await this.prisma.translation.update({ where: { id: translationId }, data: { status } });
    await this.audit.log({ actorId: actor.id, action: 'ADMIN_TRANSLATION_STATUS', entityType: 'Translation', entityId: translationId, metadata: { status } });
    return updated;
  }

  async deleteTranslation(translationId: string, actor: AuthUser) {
    await this.prisma.translation.delete({ where: { id: translationId } });
    await this.audit.log({ actorId: actor.id, action: 'ADMIN_TRANSLATION_DELETE', entityType: 'Translation', entityId: translationId });
    return { deleted: true };
  }

  // ---------------------------------------------------------------------------
  // Reviews, corrections, reports and translation memory
  // ---------------------------------------------------------------------------

  async reviewsPaged(page = 1, pageSize = 20) {
    const { skip, take } = this.pageArgs(page, pageSize);
    const [items, total] = await this.prisma.$transaction([
      this.prisma.translationReview.findMany({
        select: {
          id: true, overallScore: true, comment: true, createdAt: true,
          reviewer: { select: { email: true } },
          translation: { select: { id: true, document: { select: { title: true } }, targetLanguage: { select: { code: true } } } },
        },
        skip, take, orderBy: { createdAt: 'desc' },
      }),
      this.prisma.translationReview.count(),
    ]);
    return { items, total };
  }

  async updateReview(reviewId: string, input: { comment?: string | null }, actor: AuthUser) {
    const updated = await this.prisma.translationReview.update({ where: { id: reviewId }, data: input });
    await this.audit.log({ actorId: actor.id, action: 'ADMIN_REVIEW_UPDATE', entityType: 'TranslationReview', entityId: reviewId });
    return updated;
  }

  async deleteReview(reviewId: string, actor: AuthUser) {
    await this.prisma.translationReview.delete({ where: { id: reviewId } });
    await this.audit.log({ actorId: actor.id, action: 'ADMIN_REVIEW_DELETE', entityType: 'TranslationReview', entityId: reviewId });
    return { deleted: true };
  }

  async correctionsPaged(page = 1, pageSize = 20) {
    const { skip, take } = this.pageArgs(page, pageSize);
    const [items, total] = await this.prisma.$transaction([
      this.prisma.translationCorrection.findMany({
        select: {
          id: true, proposedText: true, reason: true, state: true, createdAt: true,
          proposedBy: { select: { email: true } },
          translationVersion: { select: { translatedText: true, translation: { select: { document: { select: { title: true } } } } } },
        },
        skip, take, orderBy: { createdAt: 'desc' },
      }),
      this.prisma.translationCorrection.count(),
    ]);
    return { items, total };
  }

  async setCorrectionState(correctionId: string, state: CorrectionState, actor: AuthUser) {
    const updated = await this.prisma.translationCorrection.update({ where: { id: correctionId }, data: { state } });
    await this.audit.log({ actorId: actor.id, action: 'ADMIN_CORRECTION_STATE', entityType: 'TranslationCorrection', entityId: correctionId, metadata: { state } });
    return updated;
  }

  async deleteCorrection(correctionId: string, actor: AuthUser) {
    await this.prisma.translationCorrection.delete({ where: { id: correctionId } });
    await this.audit.log({ actorId: actor.id, action: 'ADMIN_CORRECTION_DELETE', entityType: 'TranslationCorrection', entityId: correctionId });
    return { deleted: true };
  }

  async reportsPaged(page = 1, pageSize = 20) {
    const { skip, take } = this.pageArgs(page, pageSize);
    const [items, total] = await this.prisma.$transaction([
      this.prisma.translationReport.findMany({
        select: {
          id: true, reason: true, severity: true, status: true, createdAt: true,
          reporter: { select: { email: true } },
          translation: { select: { id: true, document: { select: { title: true } } } },
        },
        skip, take, orderBy: { createdAt: 'desc' },
      }),
      this.prisma.translationReport.count(),
    ]);
    return { items, total };
  }

  async setReportStatus(reportId: string, status: ReportStatus, actor: AuthUser) {
    const updated = await this.prisma.translationReport.update({
      where: { id: reportId },
      data: { status, resolvedById: actor.id, resolvedAt: new Date() },
    });
    await this.audit.log({ actorId: actor.id, action: 'ADMIN_REPORT_STATUS', entityType: 'TranslationReport', entityId: reportId, metadata: { status } });
    return updated;
  }

  async deleteReport(reportId: string, actor: AuthUser) {
    await this.prisma.translationReport.delete({ where: { id: reportId } });
    await this.audit.log({ actorId: actor.id, action: 'ADMIN_REPORT_DELETE', entityType: 'TranslationReport', entityId: reportId });
    return { deleted: true };
  }

  async memoryPaged(page = 1, pageSize = 20) {
    const { skip, take } = this.pageArgs(page, pageSize);
    const [items, total] = await this.prisma.$transaction([
      this.prisma.translationMemory.findMany({
        select: {
          id: true, sourceText: true, translatedText: true, approvalStatus: true, reuseCount: true,
          qualityScore: true, provider: true, model: true, createdAt: true,
          sourceLanguage: { select: { code: true } },
          targetLanguage: { select: { code: true } },
        },
        skip, take, orderBy: { createdAt: 'desc' },
      }),
      this.prisma.translationMemory.count(),
    ]);
    return { items, total };
  }

  async setMemoryApproval(memoryId: string, status: MemoryApproval, actor: AuthUser) {
    const updated = await this.prisma.translationMemory.update({
      where: { id: memoryId }, data: { approvalStatus: status, reviewerId: actor.id },
    });
    await this.audit.log({ actorId: actor.id, action: 'ADMIN_MEMORY_APPROVAL', entityType: 'TranslationMemory', entityId: memoryId, metadata: { status } });
    return updated;
  }

  async deleteMemory(memoryId: string, actor: AuthUser) {
    await this.prisma.translationMemory.delete({ where: { id: memoryId } });
    await this.audit.log({ actorId: actor.id, action: 'ADMIN_MEMORY_DELETE', entityType: 'TranslationMemory', entityId: memoryId });
    return { deleted: true };
  }

  // ---------------------------------------------------------------------------
  // Configuration
  // ---------------------------------------------------------------------------

  languages() {
    return this.prisma.language.findMany({ orderBy: { code: 'asc' } });
  }

  async createLanguage(input: CreateLanguageInput, actor: AuthUser) {
    const created = await this.prisma.language.create({
      data: { ...input, code: input.code.toLowerCase(), direction: input.direction ?? 'ltr' },
    });
    await this.audit.log({ actorId: actor.id, action: 'LANGUAGE_CREATE', entityType: 'Language', entityId: created.id });
    return created;
  }

  async updateLanguage(languageId: string, input: UpdateLanguageInput, actor: AuthUser) {
    if (input.code) {
      const existing = await this.prisma.language.findUnique({ where: { code: input.code.toLowerCase() } });
      if (existing && existing.id !== languageId) throw new BadRequestException('Language code already exists');
    }
    const updated = await this.prisma.language.update({
      where: { id: languageId },
      data: { ...input, ...(input.code ? { code: input.code.toLowerCase() } : {}) },
    });
    await this.audit.log({ actorId: actor.id, action: 'ADMIN_LANGUAGE_UPDATE', entityType: 'Language', entityId: languageId, metadata: input as Record<string, unknown> });
    return updated;
  }

  async deleteLanguage(languageId: string, actor: AuthUser) {
    const [documents, translations, tasks, memory, terminology] = await this.prisma.$transaction([
      this.prisma.document.count({ where: { originalLanguageId: languageId } }),
      this.prisma.translation.count({ where: { targetLanguageId: languageId } }),
      this.prisma.translationTask.count({ where: { targetLanguageId: languageId } }),
      this.prisma.translationMemory.count({ where: { OR: [{ sourceLanguageId: languageId }, { targetLanguageId: languageId }] } }),
      this.prisma.terminology.count({ where: { targetLanguageId: languageId } }),
    ]);
    if (documents + translations + tasks + memory + terminology > 0) {
      throw new BadRequestException('Language is still referenced by documents, translations, tasks, memory or terminology');
    }
    await this.prisma.documentLanguage.deleteMany({ where: { languageId } });
    await this.prisma.language.delete({ where: { id: languageId } });
    await this.audit.log({ actorId: actor.id, action: 'ADMIN_LANGUAGE_DELETE', entityType: 'Language', entityId: languageId });
    return { deleted: true };
  }

  categories() {
    return this.prisma.documentCategory.findMany({ orderBy: { nameEn: 'asc' } });
  }

  async createCategory(input: CategoryInput, actor: AuthUser) {
    const created = await this.prisma.documentCategory.create({ data: input });
    await this.audit.log({ actorId: actor.id, action: 'CATEGORY_CREATE', entityType: 'DocumentCategory', entityId: created.id });
    return created;
  }

  async updateCategory(categoryId: string, input: Partial<CategoryInput>, actor: AuthUser) {
    const updated = await this.prisma.documentCategory.update({ where: { id: categoryId }, data: input });
    await this.audit.log({ actorId: actor.id, action: 'ADMIN_CATEGORY_UPDATE', entityType: 'DocumentCategory', entityId: categoryId, metadata: input as Record<string, unknown> });
    return updated;
  }

  async deleteCategory(categoryId: string, actor: AuthUser) {
    await this.prisma.document.updateMany({ where: { categoryId }, data: { categoryId: null } });
    await this.prisma.documentCategory.delete({ where: { id: categoryId } });
    await this.audit.log({ actorId: actor.id, action: 'ADMIN_CATEGORY_DELETE', entityType: 'DocumentCategory', entityId: categoryId });
    return { deleted: true };
  }

  providers() {
    return this.prisma.aIProvider.findMany({ include: { models: true }, orderBy: { code: 'asc' } });
  }

  async createProvider(input: ProviderInput, actor: AuthUser) {
    const code = input.code.toLowerCase();
    if (await this.prisma.aIProvider.findUnique({ where: { code } })) throw new BadRequestException('Provider already exists');
    const created = await this.prisma.aIProvider.create({ data: { code, displayName: input.displayName, isEnabled: input.isEnabled } });
    await this.audit.log({ actorId: actor.id, action: 'ADMIN_PROVIDER_CREATE', entityType: 'AIProvider', entityId: created.id });
    return created;
  }

  async setProviderEnabled(code: string, isEnabled: boolean, actor: AuthUser) {
    const updated = await this.prisma.aIProvider.update({ where: { code }, data: { isEnabled } });
    await this.audit.log({ actorId: actor.id, action: 'AI_PROVIDER_TOGGLE', entityType: 'AIProvider', entityId: updated.id, metadata: { isEnabled } });
    return updated;
  }

  async deleteProvider(code: string, actor: AuthUser) {
    const provider = await this.prisma.aIProvider.findUnique({ where: { code }, select: { id: true } });
    if (!provider) throw new NotFoundException('Provider not found');
    const tasks = await this.prisma.translationTask.count({ where: { providerId: provider.id } });
    if (tasks > 0) throw new BadRequestException('Provider is still referenced by translation tasks; disable it instead');
    await this.prisma.aIProvider.delete({ where: { id: provider.id } });
    await this.audit.log({ actorId: actor.id, action: 'ADMIN_PROVIDER_DELETE', entityType: 'AIProvider', entityId: provider.id });
    return { deleted: true };
  }

  policies() {
    return this.prisma.approvalPolicy.findMany({ orderBy: { createdAt: 'desc' } });
  }

  async createPolicy(input: PolicyInput, actor: AuthUser) {
    if (input.isDefault) await this.prisma.approvalPolicy.updateMany({ where: { isDefault: true }, data: { isDefault: false } });
    const created = await this.prisma.approvalPolicy.create({ data: input as Prisma.ApprovalPolicyCreateInput });
    await this.audit.log({ actorId: actor.id, action: 'APPROVAL_POLICY_CREATE', entityType: 'ApprovalPolicy', entityId: created.id });
    return created;
  }

  async updatePolicy(policyId: string, input: UpdatePolicyInput, actor: AuthUser) {
    if (input.isDefault) await this.prisma.approvalPolicy.updateMany({ where: { isDefault: true, id: { not: policyId } }, data: { isDefault: false } });
    const updated = await this.prisma.approvalPolicy.update({ where: { id: policyId }, data: input as Prisma.ApprovalPolicyUpdateInput });
    await this.audit.log({ actorId: actor.id, action: 'ADMIN_POLICY_UPDATE', entityType: 'ApprovalPolicy', entityId: policyId, metadata: input as Record<string, unknown> });
    return updated;
  }

  async deletePolicy(policyId: string, actor: AuthUser) {
    const policy = await this.prisma.approvalPolicy.findUnique({ where: { id: policyId }, select: { isDefault: true } });
    if (!policy) throw new NotFoundException('Policy not found');
    if (policy.isDefault) throw new BadRequestException('A default approval policy cannot be deleted; unset default first');
    const approvals = await this.prisma.approvalRecord.count({ where: { policyId } });
    if (approvals > 0) throw new BadRequestException('Policy is referenced by approval records');
    await this.prisma.approvalPolicy.delete({ where: { id: policyId } });
    await this.audit.log({ actorId: actor.id, action: 'ADMIN_POLICY_DELETE', entityType: 'ApprovalPolicy', entityId: policyId });
    return { deleted: true };
  }

  // ---------------------------------------------------------------------------
  // Copyright reports, notifications and audit trail
  // ---------------------------------------------------------------------------

  async copyrightReportsPaged(page = 1, pageSize = 20) {
    const { skip, take } = this.pageArgs(page, pageSize);
    const [items, total] = await this.prisma.$transaction([
      this.prisma.copyrightReport.findMany({
        select: {
          id: true, reason: true, details: true, status: true, resolution: true, createdAt: true,
          document: { select: { id: true, title: true } },
          reporter: { select: { email: true } },
        },
        skip, take, orderBy: { createdAt: 'desc' },
      }),
      this.prisma.copyrightReport.count(),
    ]);
    return { items, total };
  }

  copyrightReports() {
    return this.prisma.copyrightReport.findMany({
      include: { document: { select: { title: true } }, reporter: { select: { displayName: true } } },
      orderBy: { createdAt: 'desc' },
    });
  }

  async resolveCopyrightReport(id: string, input: { status: string; resolution: string; restrictDocument?: boolean }, actor: AuthUser) {
    const report = await this.prisma.copyrightReport.findUniqueOrThrow({ where: { id } });
    const updated = await this.prisma.copyrightReport.update({
      where: { id },
      data: { status: input.status, resolution: input.resolution, handledById: actor.id },
    });
    if (input.restrictDocument) {
      await this.prisma.document.update({
        where: { id: report.documentId },
        data: { underCopyrightReview: true, visibility: Visibility.PRIVATE },
      });
    }
    await this.audit.log({ actorId: actor.id, action: 'COPYRIGHT_REPORT_RESOLVE', entityType: 'CopyrightReport', entityId: id, metadata: input });
    return updated;
  }

  async deleteCopyrightReport(id: string, actor: AuthUser) {
    await this.prisma.copyrightReport.delete({ where: { id } });
    await this.audit.log({ actorId: actor.id, action: 'ADMIN_COPYRIGHT_REPORT_DELETE', entityType: 'CopyrightReport', entityId: id });
    return { deleted: true };
  }

  async notificationsPaged(page = 1, pageSize = 20) {
    const { skip, take } = this.pageArgs(page, pageSize);
    const [items, total] = await this.prisma.$transaction([
      this.prisma.notification.findMany({
        select: {
          id: true, type: true, title: true, body: true, isRead: true, createdAt: true,
          user: { select: { id: true, email: true } },
        },
        skip, take, orderBy: { createdAt: 'desc' },
      }),
      this.prisma.notification.count(),
    ]);
    return { items, total };
  }

  async createNotification(input: CreateNotificationInput, actor: AuthUser) {
    if (!await this.prisma.user.findUnique({ where: { id: input.userId }, select: { id: true } })) {
      throw new NotFoundException('User not found');
    }
    const created = await this.prisma.notification.create({ data: input });
    await this.audit.log({ actorId: actor.id, action: 'ADMIN_NOTIFICATION_CREATE', entityType: 'Notification', entityId: created.id, metadata: { userId: input.userId } });
    return created;
  }

  async deleteNotification(id: string, actor: AuthUser) {
    await this.prisma.notification.delete({ where: { id } });
    await this.audit.log({ actorId: actor.id, action: 'ADMIN_NOTIFICATION_DELETE', entityType: 'Notification', entityId: id });
    return { deleted: true };
  }

  async auditLogs(page = 1, pageSize = 20) {
    const { skip, take } = this.pageArgs(page, pageSize);
    const [items, total] = await this.prisma.$transaction([
      this.prisma.auditLog.findMany({
        select: {
          id: true, action: true, entityType: true, entityId: true, metadata: true, ipAddress: true, createdAt: true,
          actor: { select: { email: true } },
        },
        skip, take, orderBy: { createdAt: 'desc' },
      }),
      this.prisma.auditLog.count(),
    ]);
    // The audit trail is intentionally read-only: it is the evidence of every admin action.
    return { items, total };
  }

  // Translator credit ledger ------------------------------------------------

  async creditEntriesPaged(page = 1, pageSize = 20, search = '', status?: CreditEntryStatus) {
    const { skip, take } = this.pageArgs(page, pageSize);
    const q = search.trim();
    const where: Prisma.TranslationCreditEntryWhereInput = {
      ...(status ? { status } : {}),
      ...(q ? {
        OR: [
          { payeeName: { contains: q, mode: 'insensitive' } },
          { payeeEmail: { contains: q, mode: 'insensitive' } },
          { sourceLanguageCode: { contains: q, mode: 'insensitive' } },
          { targetLanguageCode: { contains: q, mode: 'insensitive' } },
        ],
      } : {}),
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.translationCreditEntry.findMany({
        where,
        include: {
          payee: { select: { id: true, displayName: true, email: true } },
          settledBy: { select: { id: true, displayName: true, email: true } },
        },
        skip, take, orderBy: { createdAt: 'desc' },
      }),
      this.prisma.translationCreditEntry.count({ where }),
    ]);
    return { items, total };
  }

  creditRates() {
    return this.prisma.translationCreditRate.findMany({
      include: { sourceLanguage: { select: { code: true } }, targetLanguage: { select: { code: true } } },
      orderBy: [{ sourceLanguage: { code: 'asc' } }, { targetLanguage: { code: 'asc' } }],
    });
  }

  /** Accepts either stable language IDs or their short codes (e.g. `en`, `ar`). */
  private async assertLanguagesExist(source: string, target: string) {
    const resolve = async (value: string) => {
      const byId = await this.prisma.language.findUnique({ where: { id: value }, select: { id: true } });
      return byId ?? await this.prisma.language.findFirst({ where: { code: value }, select: { id: true } });
    };
    const sourceLanguage = await resolve(source);
    const targetLanguage = await resolve(target);
    if (!sourceLanguage || !targetLanguage) throw new BadRequestException('Both languages must exist');
    if (sourceLanguage.id === targetLanguage.id) throw new BadRequestException('Source and target languages must differ');
    return { sourceLanguageId: sourceLanguage.id, targetLanguageId: targetLanguage.id };
  }

  async createCreditRate(input: CreditRateInput, actor: AuthUser) {
    const pair = await this.assertLanguagesExist(input.sourceLanguageId, input.targetLanguageId);
    const existing = await this.prisma.translationCreditRate.findUnique({
      where: { sourceLanguageId_targetLanguageId: pair },
    });
    if (existing) throw new BadRequestException('A rate already exists for this language pair');
    const data = { ...input, ...pair };
    const rate = await this.prisma.translationCreditRate.create({ data });
    await this.audit.log({
      actorId: actor.id, action: 'ADMIN_CREDIT_RATE_CREATE', entityType: 'TranslationCreditRate', entityId: rate.id,
      metadata: data,
    });
    return rate;
  }

  async updateCreditRate(id: string, input: UpdateCreditRateInput, actor: AuthUser) {
    const existing = await this.prisma.translationCreditRate.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Credit rate not found');
    const pair = await this.assertLanguagesExist(
      input.sourceLanguageId ?? existing.sourceLanguageId,
      input.targetLanguageId ?? existing.targetLanguageId,
    );
    const { sourceLanguageId, targetLanguageId } = pair;
    const rate = await this.prisma.translationCreditRate.update({
      where: { id },
      data: {
        sourceLanguageId,
        targetLanguageId,
        usdPerWords: input.usdPerWords ?? existing.usdPerWords,
        wordBase: input.wordBase ?? existing.wordBase,
        correctionFactor: input.correctionFactor ?? existing.correctionFactor,
        isActive: input.isActive ?? existing.isActive,
      },
    });
    await this.audit.log({
      actorId: actor.id, action: 'ADMIN_CREDIT_RATE_UPDATE', entityType: 'TranslationCreditRate', entityId: id,
      metadata: input,
    });
    return rate;
  }

  async deleteCreditRate(id: string, actor: AuthUser) {
    await this.prisma.translationCreditRate.delete({ where: { id } });
    await this.audit.log({
      actorId: actor.id, action: 'ADMIN_CREDIT_RATE_DELETE', entityType: 'TranslationCreditRate', entityId: id,
    });
    return { deleted: true };
  }

  async settleCreditEntry(id: string, actor: AuthUser, input: SettleCreditInput) {
    const entry = await this.prisma.translationCreditEntry.findUnique({ where: { id } });
    if (!entry) throw new NotFoundException('Credit entry not found');
    if (entry.status === CreditEntryStatus.SETTLED) throw new BadRequestException('Credit entry is already settled');
    const settled = await this.prisma.translationCreditEntry.update({
      where: { id },
      data: { status: CreditEntryStatus.SETTLED, settledById: actor.id, settledAt: new Date(), settlementNote: input.note },
    });
    await this.audit.log({
      actorId: actor.id, action: 'ADMIN_CREDIT_SETTLED', entityType: 'TranslationCreditEntry', entityId: id,
      metadata: { payeeId: entry.payeeId, amountUsd: entry.amountUsd, note: input.note },
    });
    return settled;
  }

  async analytics() {
    const [
      users, activeUsers, documents, publicDocuments, segments, approved, pending, rejected,
      tasks, downloads, readingSessions, memoryEntries, providers, reports, corrections,
      outstandingCredits, settledCredits,
    ] = await this.prisma.$transaction([
      this.prisma.user.count(),
      this.prisma.user.count({ where: { isActive: true } }),
      this.prisma.document.count(),
      this.prisma.document.count({ where: { visibility: 'PUBLIC' } }),
      this.prisma.translation.count(),
      this.prisma.translation.count({ where: { status: 'APPROVED' } }),
      this.prisma.translation.count({ where: { status: 'PENDING' } }),
      this.prisma.translation.count({ where: { status: 'REJECTED' } }),
      this.prisma.translationTask.count(),
      this.prisma.downloadHistory.count(),
      this.prisma.readingHistory.count(),
      this.prisma.translationMemory.count(),
      this.prisma.aIProvider.count(),
      this.prisma.translationReport.count(),
      this.prisma.translationCorrection.count(),
      this.prisma.translationCreditEntry.aggregate({
        where: { status: CreditEntryStatus.OUTSTANDING }, _sum: { amountUsd: true }, _count: true,
      }),
      this.prisma.translationCreditEntry.aggregate({
        where: { status: CreditEntryStatus.SETTLED }, _sum: { amountUsd: true },
      }),
    ]);
    const byLanguage = await this.prisma.translation.groupBy({
      by: ['targetLanguageId'],
      _count: true,
    });
    const languages = await this.prisma.language.findMany({ where: { id: { in: byLanguage.map((b) => b.targetLanguageId) } } });
    return {
      users, activeUsers, documents, publicDocuments, segments, approved, pending, rejected,
      tasks, downloads, readingSessions, memoryEntries, providers, reports, corrections,
      outstandingCreditUsd: Math.round((outstandingCredits._sum.amountUsd ?? 0) * 10000) / 10000,
      outstandingCreditCount: outstandingCredits._count,
      settledCreditUsd: Math.round((settledCredits._sum.amountUsd ?? 0) * 10000) / 10000,
      byLanguage: byLanguage.map((b) => ({ language: languages.find((l) => l.id === b.targetLanguageId)?.code, count: b._count })),
    };
  }

  notifications(userId: string) {
    return this.prisma.notification.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: 50 });
  }

  async markRead(id: string, user: AuthUser) {
    return this.prisma.notification.updateMany({ where: { id, userId: user.id }, data: { isRead: true } });
  }

  async reportCopyright(documentId: string, user: AuthUser, input: { reason: string; details?: string; evidenceUrl?: string }) {
    const created = await this.prisma.copyrightReport.create({
      data: {
        documentId,
        reporterId: user.id,
        reason: input.reason,
        details: input.details,
        evidenceUrl: input.evidenceUrl,
      },
    });
    await this.audit.log({ actorId: user.id, action: 'COPYRIGHT_REPORT_CREATE', entityType: 'Document', entityId: documentId });
    return created;
  }
}
