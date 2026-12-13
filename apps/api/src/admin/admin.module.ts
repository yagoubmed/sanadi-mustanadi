import { Module } from '@nestjs/common';
import { AdminController, CopyrightController, NotificationsController } from './admin.controller';
import { AdminService } from './admin.service';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { DocumentsModule } from '../documents/documents.module';

@Module({
  imports: [DocumentsModule],
  controllers: [AdminController, NotificationsController, CopyrightController],
  providers: [AdminService, PrismaService, AuditService],
})
export class AdminModule {}
