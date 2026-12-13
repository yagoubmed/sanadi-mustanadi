import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { Public } from '../common/public.decorator';
import { CurrentUser, AuthUser } from '../common/current-user.decorator';
import { DownloadsService } from './downloads.service';

@Controller()
export class DownloadsController {
  constructor(private readonly downloads: DownloadsService) {}

  @Public()
  @Get('documents/:id/downloads')
  available(@Param('id') id: string, @CurrentUser() user: AuthUser | undefined) {
    return this.downloads.available(id, user);
  }

  @Public()
  @Post('documents/:id/download')
  request(
    @Param('id') id: string,
    @Body() body: { kind: 'ORIGINAL' | 'TRANSLATION' | 'BILINGUAL'; language?: string; format: 'pdf' | 'docx' | 'txt' | 'md' | 'tex' | 'original' | 'bilingual' },
    @CurrentUser() user: AuthUser | undefined,
  ) {
    return this.downloads.request(id, user, body);
  }

  @Get('downloads/status/:jobId')
  status(@Param('jobId') jobId: string) {
    return this.downloads.status(jobId);
  }

  @Public()
  @Get('downloads/:fileId/url')
  url(@Param('fileId') fileId: string, @CurrentUser() user: AuthUser | undefined) {
    return this.downloads.url(fileId, user);
  }

  @Get('me/downloads')
  history(@CurrentUser() user: AuthUser) {
    return this.downloads.history(user);
  }
}
