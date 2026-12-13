import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { latexCompileSchema } from '@sanadi/shared';
import { CurrentUser, AuthUser } from '../common/current-user.decorator';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { LatexService } from './latex.service';

@Controller()
export class LatexController {
  constructor(private readonly latex: LatexService) {}

  @Get('documents/:id/latex/source')
  source(
    @Param('id') id: string,
    @Query('language') language: string,
    @CurrentUser() user: AuthUser | undefined,
  ) {
    return this.latex.source(id, user, language);
  }

  @Post('documents/:id/latex/compile')
  compile(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(latexCompileSchema)) body: { source: string; languageCode: string },
    @CurrentUser() user: AuthUser,
  ) {
    return this.latex.compile(id, user, body);
  }

  @Get('latex/compile/status/:jobId')
  status(@Param('jobId') jobId: string, @CurrentUser() user: AuthUser) {
    return this.latex.compileStatus(jobId, user);
  }

  @Get('latex/preview/:fileId/url')
  preview(@Param('fileId') fileId: string, @CurrentUser() user: AuthUser) {
    return this.latex.previewUrl(fileId, user);
  }
}
