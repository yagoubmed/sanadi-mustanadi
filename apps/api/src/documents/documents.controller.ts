import {
  BadRequestException, Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post, Query, UploadedFiles, UseInterceptors,
} from '@nestjs/common';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import multer from 'multer';
import { Public } from '../common/public.decorator';
import { CurrentUser, AuthUser } from '../common/current-user.decorator';
import { DocumentsService } from './documents.service';
import { env } from '../common/env';
import { translateRequestSchema, visualReviewSchema } from '@sanadi/shared';
import { ZodValidationPipe } from '../common/zod-validation.pipe';

@Controller('documents')
export class DocumentsController {
  constructor(private readonly documents: DocumentsService) {}

  @Public()
  @Get()
  list(
    @CurrentUser() user: AuthUser | undefined,
    @Query('mine') mine?: string,
    @Query('visibility') visibility?: string,
    @Query('page', new ParseIntPipe({ optional: true })) page = 1,
    @Query('pageSize', new ParseIntPipe({ optional: true })) pageSize = 20,
  ) {
    return this.documents.list(user, { mine: mine === 'true', visibility, page, pageSize });
  }

  @Post('upload')
  @UseInterceptors(FileFieldsInterceptor([
    { name: 'file', maxCount: 1 },
    { name: 'cover', maxCount: 1 },
  ], {
    storage: multer.memoryStorage(),
    limits: { fileSize: env.maxUploadBytes, files: 2 },
  }))
  upload(
    @UploadedFiles() files: { file?: Express.Multer.File[]; cover?: Express.Multer.File[] },
    @Body('metadata') metadataJson: string,
    @CurrentUser() user: AuthUser,
  ) {
    const file = files.file?.[0];
    const cover = files.cover?.[0];
    if (!file) throw new BadRequestException('A file is required');
    let metadata: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(metadataJson);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('not an object');
      }
      metadata = parsed as Record<string, unknown>;
    } catch {
      throw new BadRequestException('metadata must be a JSON object');
    }
    return this.documents.upload({ file, cover, metadata, user });
  }

  @Public()
  @Get(':id')
  get(@Param('id') id: string, @CurrentUser() user: AuthUser | undefined) {
    return this.documents.getById(id, user);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() body: Record<string, unknown>, @CurrentUser() user: AuthUser) {
    return this.documents.update(id, user, body);
  }

  @Delete(':id')
  remove(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.documents.remove(id, user);
  }

  @Public()
  @Get(':id/blocks')
  blocks(@Param('id') id: string, @Query('language') language: string | undefined, @CurrentUser() user: AuthUser | undefined) {
    return this.documents.blocks(id, user, language);
  }

  @Get(':id/tasks')
  tasks(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.documents.tasks(id, user);
  }

  @Post(':id/visuals/:visualId/review')
  reviewVisual(
    @Param('id') id: string,
    @Param('visualId') visualId: string,
    @Body(new ZodValidationPipe(visualReviewSchema)) body: Parameters<DocumentsService['reviewVisual']>[3],
    @CurrentUser() user: AuthUser,
  ) {
    return this.documents.reviewVisual(id, visualId, user, body);
  }

  @Public()
  @Get(':id/visuals/:visualId/url')
  visualUrl(
    @Param('id') id: string,
    @Param('visualId') visualId: string,
    @CurrentUser() user: AuthUser | undefined,
  ) {
    return this.documents.visualUrl(id, visualId, user);
  }

  @Post(':id/translate')
  translate(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(translateRequestSchema)) body: Parameters<DocumentsService['requestTranslation']>[2],
    @CurrentUser() user: AuthUser,
  ) {
    return this.documents.requestTranslation(id, user, body);
  }

  @Get(':id/permissions')
  permissions(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.documents.getPermissions(id, user);
  }

  @Patch(':id/permissions')
  setPermissions(
    @Param('id') id: string,
    @Body() body: { userId: string; canRead?: boolean; canDownloadOriginal?: boolean; canDownloadTranslations?: boolean; canTranslate?: boolean; canCorrect?: boolean },
    @CurrentUser() user: AuthUser,
  ) {
    return this.documents.setPermissions(id, user, body);
  }
}
