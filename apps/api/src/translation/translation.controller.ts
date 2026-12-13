import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { Public } from '../common/public.decorator';
import { CurrentUser, AuthUser } from '../common/current-user.decorator';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { correctionSchema, manualTranslationApproveAllSchema, manualTranslationRequestSchema, manualTranslationSchema, reportSchema, reviewSchema } from '@sanadi/shared';
import { TranslationService } from './translation.service';

@Controller()
export class TranslationController {
  constructor(private readonly translations: TranslationService) {}

  @Public()
  @Get('documents/:id/translations')
  list(@Param('id') id: string, @Query('language') language: string | undefined, @CurrentUser() user: AuthUser | undefined) {
    return this.translations.translations(id, user, language);
  }

  @Get('translations/:id/versions')
  versions(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.translations.versions(id, user);
  }

  @Post('translations/:id/reviews')
  review(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(reviewSchema)) body: Parameters<TranslationService['addReview']>[2],
    @CurrentUser() user: AuthUser,
  ) {
    return this.translations.addReview(id, user, body);
  }

  @Post('translations/:id/corrections')
  correct(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(correctionSchema)) body: Parameters<TranslationService['addCorrection']>[2],
    @CurrentUser() user: AuthUser,
  ) {
    return this.translations.addCorrection(id, user, body);
  }

  @Get('translations/:id/corrections')
  corrections(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.translations.corrections(id, user);
  }

  // The correction form loads this row when a paragraph is selected. It is the
  // single correction the current user owns for that paragraph, if any.
  @Get('translations/:id/corrections/mine')
  myCorrection(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.translations.myCorrection(id, user);
  }

  @Post('documents/:id/manual-translation/request')
  requestManualTranslation(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(manualTranslationRequestSchema)) body: Parameters<TranslationService['requestManualTranslation']>[2],
    @CurrentUser() user: AuthUser,
  ) {
    return this.translations.requestManualTranslation(id, user, body);
  }

  @Get('manual-translation-requests')
  pendingManualTranslations(@CurrentUser() user: AuthUser) {
    return this.translations.pendingManualTranslations(user);
  }

  @Post('documents/:id/manual-translation')
  saveManualTranslation(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(manualTranslationSchema)) body: Parameters<TranslationService['saveManualTranslations']>[2],
    @CurrentUser() user: AuthUser,
  ) {
    return this.translations.saveManualTranslations(id, user, body);
  }

  @Post('translations/:id/manual-approval')
  approveManualTranslation(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.translations.approveManualTranslation(id, user);
  }

  @Post('documents/:id/manual-translation/approve-all')
  approveAllManualTranslations(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(manualTranslationApproveAllSchema)) body: Parameters<TranslationService['approveAllManualTranslations']>[2],
    @CurrentUser() user: AuthUser,
  ) {
    return this.translations.approveAllManualTranslations(id, user, body);
  }

  @Patch('corrections/:id')
  updateCorrection(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(correctionSchema)) body: Parameters<TranslationService['updateCorrection']>[2],
    @CurrentUser() user: AuthUser,
  ) {
    return this.translations.updateCorrection(id, user, body);
  }

  @Post('corrections/:id/vote')
  vote(@Param('id') id: string, @Body() body: { value: number }, @CurrentUser() user: AuthUser) {
    return this.translations.vote(id, user, body.value);
  }

  @Post('corrections/:id/accept')
  accept(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.translations.acceptCorrection(id, user);
  }

  @Post('translations/:id/reports')
  report(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(reportSchema)) body: Parameters<TranslationService['report']>[2],
    @CurrentUser() user: AuthUser,
  ) {
    return this.translations.report(id, user, body);
  }

  @Post('translations/:id/approve')
  approve(
    @Param('id') id: string,
    @Body() body: { override?: { reason: string } },
    @CurrentUser() user: AuthUser,
  ) {
    return this.translations.evaluateApproval(id, user, body?.override);
  }

  @Post('documents/:id/publish/:language')
  publish(@Param('id') id: string, @Param('language') language: string, @CurrentUser() user: AuthUser) {
    return this.translations.publish(id, language, user);
  }
}
