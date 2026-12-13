import { Module } from '@nestjs/common';
import { LibraryController } from './library.controller';
import { LibraryService } from './library.service';
import { PrismaService } from '../common/prisma.service';
import { DocumentAccessService } from '../common/document-access.service';
import { StorageService } from '../common/storage.service';

@Module({
  controllers: [LibraryController],
  providers: [LibraryService, PrismaService, DocumentAccessService, StorageService],
})
export class LibraryModule {}
