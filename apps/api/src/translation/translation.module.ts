import { Module } from '@nestjs/common';
import { TranslationController } from './translation.controller';
import { TranslationService } from './translation.service';
import { PrismaService } from '../common/prisma.service';
import { DocumentAccessService } from '../common/document-access.service';
import { AuditService } from '../common/audit.service';
import { CreditsModule } from '../credits/credits.module';

@Module({
  imports: [CreditsModule],
  controllers: [TranslationController],
  providers: [TranslationService, PrismaService, DocumentAccessService, AuditService],
  exports: [TranslationService],
})
export class TranslationModule {}
