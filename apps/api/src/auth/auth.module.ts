import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import type { StringValue } from 'ms';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { MailerService } from '../common/mailer.service';
import { env } from '../common/env';
import { TwoFactorModule } from '../two-factor/two-factor.module';

@Module({
  imports: [
    TwoFactorModule,
    JwtModule.register({
      secret: env.jwtSecret,
      signOptions: { expiresIn: env.jwtExpiresIn as StringValue | number },
    }),
  ],
  controllers: [AuthController],
  providers: [AuthService, PrismaService, AuditService, MailerService],
  exports: [AuthService, JwtModule, PrismaService],
})
export class AuthModule {}
