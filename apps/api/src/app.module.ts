import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtAuthGuard } from './common/jwt-auth.guard';
import { PermissionGuard } from './common/permission.guard';
import { AuthModule } from './auth/auth.module';
import { DocumentsModule } from './documents/documents.module';
import { TranslationModule } from './translation/translation.module';
import { LibraryModule } from './library/library.module';
import { AdminModule } from './admin/admin.module';
import { DownloadsModule } from './downloads/downloads.module';
import { MemoryModule } from './memory/memory.module';
import { HealthModule } from './health/health.module';
import { AiModule } from './ai/ai.module';
import { LatexModule } from './latex/latex.module';
import { CreditsModule } from './credits/credits.module';
import { PublicationsModule } from './publications/publications.module';

@Module({
  imports: [
    AuthModule,
    DocumentsModule,
    TranslationModule,
    LibraryModule,
    AdminModule,
    DownloadsModule,
    MemoryModule,
    HealthModule,
    AiModule,
    LatexModule,
    CreditsModule,
    PublicationsModule,
  ],
  providers: [
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: PermissionGuard },
  ],
})
export class AppModule {}
