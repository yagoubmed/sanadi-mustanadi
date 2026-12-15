import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import {
  CorrectionState, MemoryApproval, ReportStatus, RoleName, TaskStatus, TranslationStatus,
} from '@prisma/client';
import { RequirePermission } from '../common/require-permission.decorator';
import { PERMISSIONS } from '@sanadi/shared';
import { CurrentUser, AuthUser } from '../common/current-user.decorator';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { AdminService } from './admin.service';
import {
  activeUpdateSchema, adminDocumentPatchSchema, categorySchema, correctionStateUpdateSchema,
  createLanguageSchema, createNotificationSchema, createUserSchema, copyrightReportResolveSchema,
  creditQuerySchema, creditRateSchema, memoryApprovalUpdateSchema, paginationSchema, policySchema,
  providerSchema, providerToggleSchema, settleCreditSchema, updateCreditRateSchema,
  reportStatusUpdateSchema, reviewUpdateSchema, roleUpdateSchema, taskStatusUpdateSchema,
  translationStatusUpdateSchema, updateCategorySchema, updateLanguageSchema, updatePolicySchema,
  updateUserSchema, PaginationInput, CreditQueryInput, CreditRateInput,
  UpdateCreditRateInput, SettleCreditInput,
} from './admin.schemas';

@Controller('admin')
@RequirePermission(PERMISSIONS.ADMIN_ACCESS)
export class AdminController {
  constructor(private readonly admin: AdminService) {}

  // Users ------------------------------------------------------------------
  @Get('users/paged')
  usersPaged(@Query(new ZodValidationPipe(paginationSchema)) query: PaginationInput) {
    return this.admin.usersPaged(query.page, query.pageSize, query.search);
  }

  /** Kept for the acceptance suite and integrations: returns a plain array. */
  @Get('users')
  users(@Query('page') page?: string, @Query('pageSize') pageSize?: string) {
    return this.admin.users(Number(page ?? 1), Number(pageSize ?? 20));
  }

  @Post('users')
  createUser(
    @Body(new ZodValidationPipe(createUserSchema)) body: Parameters<AdminService['createUser']>[0],
    @CurrentUser() user: AuthUser,
  ) {
    return this.admin.createUser(body, user);
  }

  @Patch('users/:id')
  updateUser(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateUserSchema)) body: Parameters<AdminService['updateUser']>[1],
    @CurrentUser() user: AuthUser,
  ) {
    return this.admin.updateUser(id, body, user);
  }

  @Delete('users/:id')
  deleteUser(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.admin.deleteUser(id, user);
  }

  @Patch('users/:id/role')
  setRole(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(roleUpdateSchema)) body: { role: RoleName },
    @CurrentUser() user: AuthUser,
  ) {
    return this.admin.setRole(id, body.role, user);
  }

  @Patch('users/:id/active')
  setActive(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(activeUpdateSchema)) body: { isActive: boolean },
    @CurrentUser() user: AuthUser,
  ) {
    return this.admin.setActive(id, body.isActive, user);
  }

  // Documents --------------------------------------------------------------
  @Get('documents')
  documents(@Query(new ZodValidationPipe(paginationSchema)) query: PaginationInput) {
    return this.admin.documentsPaged(query.page, query.pageSize, query.search, query.status);
  }

  @Patch('documents/:id')
  updateDocument(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(adminDocumentPatchSchema)) body: Parameters<AdminService['updateDocument']>[1],
    @CurrentUser() user: AuthUser,
  ) {
    return this.admin.updateDocument(id, body, user);
  }

  @Delete('documents/:id')
  deleteDocument(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.admin.deleteDocument(id, user);
  }

  // Tasks, translations, reviews, corrections, reports, memory ------------
  @Get('tasks')
  tasks(@Query(new ZodValidationPipe(paginationSchema)) query: PaginationInput) {
    return this.admin.tasksPaged(query.page, query.pageSize, query.status);
  }

  @Patch('tasks/:id/status')
  setTaskStatus(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(taskStatusUpdateSchema)) body: { status: TaskStatus },
    @CurrentUser() user: AuthUser,
  ) {
    return this.admin.setTaskStatus(id, body.status, user);
  }

  @Delete('tasks/:id')
  deleteTask(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.admin.deleteTask(id, user);
  }

  @Get('translations')
  translations(@Query(new ZodValidationPipe(paginationSchema)) query: PaginationInput) {
    return this.admin.translationsPaged(query.page, query.pageSize, query.status);
  }

  @Patch('translations/:id/status')
  setTranslationStatus(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(translationStatusUpdateSchema)) body: { status: TranslationStatus },
    @CurrentUser() user: AuthUser,
  ) {
    return this.admin.setTranslationStatus(id, body.status, user);
  }

  @Delete('translations/:id')
  deleteTranslation(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.admin.deleteTranslation(id, user);
  }

  @Get('reviews')
  reviews(@Query(new ZodValidationPipe(paginationSchema)) query: PaginationInput) {
    return this.admin.reviewsPaged(query.page, query.pageSize);
  }

  @Patch('reviews/:id')
  updateReview(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(reviewUpdateSchema)) body: { comment?: string | null },
    @CurrentUser() user: AuthUser,
  ) {
    return this.admin.updateReview(id, body, user);
  }

  @Delete('reviews/:id')
  deleteReview(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.admin.deleteReview(id, user);
  }

  @Get('corrections')
  corrections(@Query(new ZodValidationPipe(paginationSchema)) query: PaginationInput) {
    return this.admin.correctionsPaged(query.page, query.pageSize);
  }

  @Patch('corrections/:id/state')
  setCorrectionState(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(correctionStateUpdateSchema)) body: { state: CorrectionState },
    @CurrentUser() user: AuthUser,
  ) {
    return this.admin.setCorrectionState(id, body.state, user);
  }

  @Delete('corrections/:id')
  deleteCorrection(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.admin.deleteCorrection(id, user);
  }

  @Get('reports')
  reports(@Query(new ZodValidationPipe(paginationSchema)) query: PaginationInput) {
    return this.admin.reportsPaged(query.page, query.pageSize);
  }

  @Patch('reports/:id/status')
  setReportStatus(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(reportStatusUpdateSchema)) body: { status: ReportStatus },
    @CurrentUser() user: AuthUser,
  ) {
    return this.admin.setReportStatus(id, body.status, user);
  }

  @Delete('reports/:id')
  deleteReport(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.admin.deleteReport(id, user);
  }

  @Get('memory')
  memory(@Query(new ZodValidationPipe(paginationSchema)) query: PaginationInput) {
    return this.admin.memoryPaged(query.page, query.pageSize);
  }

  @Patch('memory/:id/approval')
  setMemoryApproval(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(memoryApprovalUpdateSchema)) body: { status: MemoryApproval },
    @CurrentUser() user: AuthUser,
  ) {
    return this.admin.setMemoryApproval(id, body.status, user);
  }

  @Delete('memory/:id')
  deleteMemory(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.admin.deleteMemory(id, user);
  }

  // Configuration ----------------------------------------------------------
  @Get('languages')
  languages() {
    return this.admin.languages();
  }

  @Post('languages')
  createLanguage(
    @Body(new ZodValidationPipe(createLanguageSchema)) body: Parameters<AdminService['createLanguage']>[0],
    @CurrentUser() user: AuthUser,
  ) {
    return this.admin.createLanguage(body, user);
  }

  @Patch('languages/:id')
  updateLanguage(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateLanguageSchema)) body: Parameters<AdminService['updateLanguage']>[1],
    @CurrentUser() user: AuthUser,
  ) {
    return this.admin.updateLanguage(id, body, user);
  }

  @Delete('languages/:id')
  deleteLanguage(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.admin.deleteLanguage(id, user);
  }

  @Get('categories')
  categories() {
    return this.admin.categories();
  }

  @Post('categories')
  createCategory(
    @Body(new ZodValidationPipe(categorySchema)) body: Parameters<AdminService['createCategory']>[0],
    @CurrentUser() user: AuthUser,
  ) {
    return this.admin.createCategory(body, user);
  }

  @Patch('categories/:id')
  updateCategory(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateCategorySchema)) body: Parameters<AdminService['updateCategory']>[1],
    @CurrentUser() user: AuthUser,
  ) {
    return this.admin.updateCategory(id, body, user);
  }

  @Delete('categories/:id')
  deleteCategory(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.admin.deleteCategory(id, user);
  }

  @Get('providers')
  providers() {
    return this.admin.providers();
  }

  @Post('providers')
  createProvider(
    @Body(new ZodValidationPipe(providerSchema)) body: Parameters<AdminService['createProvider']>[0],
    @CurrentUser() user: AuthUser,
  ) {
    return this.admin.createProvider(body, user);
  }

  @Patch('providers/:code')
  toggleProvider(
    @Param('code') code: string,
    @Body(new ZodValidationPipe(providerToggleSchema)) body: { isEnabled: boolean },
    @CurrentUser() user: AuthUser,
  ) {
    return this.admin.setProviderEnabled(code, body.isEnabled, user);
  }

  @Delete('providers/:code')
  deleteProvider(@Param('code') code: string, @CurrentUser() user: AuthUser) {
    return this.admin.deleteProvider(code, user);
  }

  @Get('policies')
  policies() {
    return this.admin.policies();
  }

  @Post('policies')
  createPolicy(
    @Body(new ZodValidationPipe(policySchema)) body: Parameters<AdminService['createPolicy']>[0],
    @CurrentUser() user: AuthUser,
  ) {
    return this.admin.createPolicy(body, user);
  }

  @Patch('policies/:id')
  updatePolicy(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updatePolicySchema)) body: Parameters<AdminService['updatePolicy']>[1],
    @CurrentUser() user: AuthUser,
  ) {
    return this.admin.updatePolicy(id, body, user);
  }

  @Delete('policies/:id')
  deletePolicy(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.admin.deletePolicy(id, user);
  }

  // Copyright, notifications, audit ---------------------------------------
  @Get('copyright-reports')
  copyrightReportsPaged(@Query(new ZodValidationPipe(paginationSchema)) query: PaginationInput) {
    return this.admin.copyrightReportsPaged(query.page, query.pageSize);
  }

  @Patch('copyright-reports/:id')
  resolveReport(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(copyrightReportResolveSchema)) body: Parameters<AdminService['resolveCopyrightReport']>[1],
    @CurrentUser() user: AuthUser,
  ) {
    return this.admin.resolveCopyrightReport(id, body, user);
  }

  @Delete('copyright-reports/:id')
  deleteCopyrightReport(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.admin.deleteCopyrightReport(id, user);
  }

  @Get('notifications')
  notificationsPaged(@Query(new ZodValidationPipe(paginationSchema)) query: PaginationInput) {
    return this.admin.notificationsPaged(query.page, query.pageSize);
  }

  @Post('notifications')
  createNotification(
    @Body(new ZodValidationPipe(createNotificationSchema)) body: Parameters<AdminService['createNotification']>[0],
    @CurrentUser() user: AuthUser,
  ) {
    return this.admin.createNotification(body, user);
  }

  @Delete('notifications/:id')
  deleteNotification(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.admin.deleteNotification(id, user);
  }

  @Get('audit')
  auditLogs(@Query(new ZodValidationPipe(paginationSchema)) query: PaginationInput) {
    return this.admin.auditLogs(query.page, query.pageSize);
  }

  // Translator credit ledger ------------------------------------------------

  @Get('credit-entries')
  creditEntries(
    @Query(new ZodValidationPipe(creditQuerySchema)) query: CreditQueryInput,
  ) {
    return this.admin.creditEntriesPaged(query.page, query.pageSize, query.search, query.status);
  }

  @Post('credit-entries/:id/settle')
  settleCredit(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(settleCreditSchema)) body: SettleCreditInput,
    @CurrentUser() user: AuthUser,
  ) {
    return this.admin.settleCreditEntry(id, user, body);
  }

  @Get('credit-rates')
  creditRates() {
    return this.admin.creditRates();
  }

  @Post('credit-rates')
  createCreditRate(
    @Body(new ZodValidationPipe(creditRateSchema)) body: CreditRateInput,
    @CurrentUser() user: AuthUser,
  ) {
    return this.admin.createCreditRate(body, user);
  }

  @Patch('credit-rates/:id')
  updateCreditRate(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateCreditRateSchema)) body: UpdateCreditRateInput,
    @CurrentUser() user: AuthUser,
  ) {
    return this.admin.updateCreditRate(id, body, user);
  }

  @Delete('credit-rates/:id')
  deleteCreditRate(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.admin.deleteCreditRate(id, user);
  }

  @Get('analytics')
  analytics() {
    return this.admin.analytics();
  }
}

@Controller('notifications')
export class NotificationsController {
  constructor(private readonly admin: AdminService) {}

  @Get()
  list(@CurrentUser() user: AuthUser) {
    return this.admin.notifications(user.id);
  }

  @Patch(':id/read')
  read(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.admin.markRead(id, user);
  }
}

@Controller('documents/:id/copyright-report')
export class CopyrightController {
  constructor(private readonly admin: AdminService) {}

  @Post()
  report(@Param('id') id: string, @Body() body: { reason: string; details?: string; evidenceUrl?: string }, @CurrentUser() user: AuthUser) {
    return this.admin.reportCopyright(id, user, body);
  }
}
