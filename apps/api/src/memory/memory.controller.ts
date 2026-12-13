import { Controller, Get, Query } from '@nestjs/common';
import { MemoryService } from './memory.service';

@Controller('translation-memory')
export class MemoryController {
  constructor(private readonly memory: MemoryService) {}

  @Get('search')
  search(@Query() query: { sourceText: string; sourceLanguage: string; targetLanguage: string; limit?: string; minScore?: string }) {
    return this.memory.search({
      sourceText: query.sourceText ?? '',
      sourceLanguage: query.sourceLanguage ?? '',
      targetLanguage: query.targetLanguage ?? '',
      limit: query.limit ? Number(query.limit) : undefined,
      minScore: query.minScore ? Number(query.minScore) : undefined,
    });
  }

  @Get('entries')
  entries(@Query() query: {
    sourceLanguage?: string;
    targetLanguage?: string;
    search?: string;
    page?: string;
    pageSize?: string;
    sort?: string;
  }) {
    return this.memory.entries({
      sourceLanguage: query.sourceLanguage,
      targetLanguage: query.targetLanguage,
      search: query.search,
      page: query.page ? Number(query.page) : undefined,
      pageSize: query.pageSize ? Number(query.pageSize) : undefined,
      sort: query.sort,
    });
  }

  @Get('dashboard')
  dashboard() {
    return this.memory.dashboard();
  }
}
