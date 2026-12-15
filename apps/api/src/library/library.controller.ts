import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { Public } from '../common/public.decorator';
import { CurrentUser, AuthUser } from '../common/current-user.decorator';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { searchSchema } from '@sanadi/shared';
import { LibraryService } from './library.service';

@Controller()
export class LibraryController {
  constructor(private readonly library: LibraryService) {}

  @Public()
  @Get('languages')
  languages() {
    return this.library.languages();
  }

  @Public()
  @Get('categories')
  categories() {
    return this.library.categories();
  }

  @Public()
  @Get('library/search')
  search(@Query(new ZodValidationPipe(searchSchema)) query: ReturnType<typeof searchSchema['parse']>, @CurrentUser() user: AuthUser | undefined) {
    return this.library.search(query, user);
  }

  @Public()
  @Get('library/featured')
  featured(@CurrentUser() user: AuthUser | undefined) {
    return this.library.featured(user);
  }

  @Post('documents/:id/bookmark')
  bookmark(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.library.toggleBookmark(id, user);
  }

  @Get('me/bookmarks')
  bookmarks(@CurrentUser() user: AuthUser) {
    return this.library.bookmarks(user);
  }

  @Post('documents/:id/reading')
  reading(
    @Param('id') id: string,
    @Body() body: { language?: string; progress?: number; lastBlockId?: string },
    @CurrentUser() user: AuthUser | undefined,
  ) {
    return this.library.recordReading(id, user, body.language, body.progress, body.lastBlockId);
  }

  @Get('me/history')
  history(@CurrentUser() user: AuthUser) {
    return this.library.history(user);
  }
}
