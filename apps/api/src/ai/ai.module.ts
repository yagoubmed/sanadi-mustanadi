import { Module } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';
import { DocumentAccessService } from '../common/document-access.service';
import { AiController } from './ai.controller';
import { AiService } from './ai.service';

@Module({
  controllers: [AiController],
  providers: [AiService, PrismaService, DocumentAccessService],
})
export class AiModule {}
