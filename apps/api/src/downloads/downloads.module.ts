import { Module } from '@nestjs/common';
import { DownloadsController } from './downloads.controller';
import { DownloadsService } from './downloads.service';
import { PrismaService } from '../common/prisma.service';
import { StorageService } from '../common/storage.service';
import { QueueService } from '../common/queue.service';
import { DocumentAccessService } from '../common/document-access.service';
import { AuditService } from '../common/audit.service';

@Module({
  controllers: [DownloadsController],
  providers: [DownloadsService, PrismaService, StorageService, QueueService, DocumentAccessService, AuditService],
})
export class DownloadsModule {}
