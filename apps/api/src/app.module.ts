import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { JwtAuthGuard } from './common/jwt-auth.guard';
import { CacheService } from './common/cache.service';
import { MetricsModule } from './metrics/metrics.module';
import { TwoFactorModule } from './two-factor/two-factor.module';
import { PermissionGuard } from './common/permission.guard';
import { AuthModule } from './auth/auth.module';
import { env } from './common/env';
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
    JwtModule.register({
      global: true,
      secret: env.jwtSecret,
      signOptions: { expiresIn: env.jwtExpiresIn as any },
    }),
    ThrottlerModule.forRoot([
      {
        ttl: 60000,
        limit: 30, // 30 requests per minute per IP by default
      },
    ]),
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
    MetricsModule,
    TwoFactorModule,
  ],
  providers: [
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: PermissionGuard },
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    CacheService,
  ],
})
export class AppModule {}
