import { Module } from '@nestjs/common';
import { PublicationsController } from './publications.controller';
import { PublicationsService } from './publications.service';
import { PrismaService } from '../common/prisma.service';
import { StorageService } from '../common/storage.service';
import { QueueService } from '../common/queue.service';
import { DocumentAccessService } from '../common/document-access.service';
import { AuditService } from '../common/audit.service';
import { VirusScanService } from '../common/virus-scan.service';

@Module({
  controllers: [PublicationsController],
  providers: [PublicationsService, PrismaService, StorageService, QueueService, DocumentAccessService, AuditService, VirusScanService],
  exports: [PublicationsService],
})
export class PublicationsModule {}
