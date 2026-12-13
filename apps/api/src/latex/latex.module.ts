import { Module } from '@nestjs/common';
import { LatexController } from './latex.controller';
import { LatexService } from './latex.service';
import { PrismaService } from '../common/prisma.service';
import { StorageService } from '../common/storage.service';
import { QueueService } from '../common/queue.service';
import { DocumentAccessService } from '../common/document-access.service';
import { AuditService } from '../common/audit.service';
import { DownloadsModule } from '../downloads/downloads.module';
import { DownloadsService } from '../downloads/downloads.service';

@Module({
  imports: [DownloadsModule],
  controllers: [LatexController],
  providers: [
    LatexService,
    PrismaService,
    StorageService,
    QueueService,
    DocumentAccessService,
    AuditService,
    DownloadsService,
  ],
})
export class LatexModule {}
