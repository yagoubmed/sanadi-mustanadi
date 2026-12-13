import { Module } from '@nestjs/common';
import { DocumentsController } from './documents.controller';
import { DocumentsService } from './documents.service';
import { PrismaService } from '../common/prisma.service';
import { StorageService } from '../common/storage.service';
import { QueueService } from '../common/queue.service';
import { DocumentAccessService } from '../common/document-access.service';
import { AuditService } from '../common/audit.service';
import { VisualReviewService } from './visual-review.service';

@Module({
  controllers: [DocumentsController],
  providers: [DocumentsService, VisualReviewService, PrismaService, StorageService, QueueService, DocumentAccessService, AuditService],
  exports: [DocumentsService, VisualReviewService],
})
export class DocumentsModule {}
