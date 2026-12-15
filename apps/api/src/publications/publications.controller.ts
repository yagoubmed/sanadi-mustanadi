import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import {
  publicationCreateSchema,
  publicationUpdateSchema,
  type PublicationCreateInput,
  type PublicationUpdateInput,
} from '@sanadi/shared';
import { Public } from '../common/public.decorator';
import { CurrentUser, AuthUser } from '../common/current-user.decorator';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { PublicationsService } from './publications.service';

@Controller()
export class PublicationsController {
  constructor(private readonly publications: PublicationsService) {}

  @Public()
  @Get('publications/:id')
  get(@Param('id') id: string, @CurrentUser() user: AuthUser | undefined) {
    return this.publications.get(id, user);
  }

  @Public()
  @Get('publications/:id/content')
  content(
    @Param('id') id: string,
    @CurrentUser() user: AuthUser | undefined,
    @Query('download') download?: string,
  ) {
    return this.publications.content(id, user, download === '1' || download === 'true');
  }

  @Get('me/purchases')
  mine(@CurrentUser() user: AuthUser) {
    return this.publications.myPurchases(user);
  }

  @Get('documents/:id/publications')
  forDocument(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.publications.forDocument(id, user);
  }

  @Post('documents/:id/publications')
  create(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(publicationCreateSchema)) body: PublicationCreateInput,
    @CurrentUser() user: AuthUser,
  ) {
    return this.publications.create(id, user, body);
  }

  @Patch('publications/:id')
  update(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(publicationUpdateSchema)) body: PublicationUpdateInput,
    @CurrentUser() user: AuthUser,
  ) {
    return this.publications.update(id, user, body);
  }

  @Post('publications/:id/unpublish')
  unpublish(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.publications.unpublish(id, user);
  }

  @Post('publications/:id/purchase')
  purchase(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.publications.purchase(id, user);
  }

  @Post('purchases/:id/confirm')
  confirmPurchase(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.publications.confirmPurchase(id, user);
  }

  @Post('purchases/:id/cancel')
  cancelPurchase(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.publications.cancelPurchase(id, user);
  }

  @Post('purchases/:id/refund')
  refundPurchase(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.publications.refundPurchase(id, user);
  }
}
