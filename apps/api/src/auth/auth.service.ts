import { createHash, randomBytes } from 'node:crypto';
import { BadRequestException, Injectable, ConflictException, Logger, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { PrismaService } from '../common/prisma.service';
import { ROLE_PERMISSIONS } from '../common/rbac';
import { RoleName, Permission as PrismaPermission } from '@prisma/client';
import { AuthUser } from '../common/current-user.decorator';
import { AuditService } from '../common/audit.service';
import { MailerService } from '../common/mailer.service';
import { env } from '../common/env';
import { TwoFactorService } from '../two-factor/two-factor.service';

export type LoginResult =
  | { token: string; user: AuthUser }
  | { requiresTwoFactor: true; challengeToken: string };

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly audit: AuditService,
    private readonly mailer: MailerService,
    private readonly twoFactor: TwoFactorService,
  ) {}

  async register(input: {
    email: string;
    password: string;
    displayName: string;
    interfaceLang?: string;
  }): Promise<{ token: string; user: AuthUser }> {
    const email = input.email.toLowerCase().trim();
    const existing = await this.prisma.user.findUnique({ where: { email } });
    if (existing) throw new ConflictException('Email already registered');

    const role = await this.prisma.role.findUnique({ where: { name: RoleName.USER } });
    if (!role) throw new Error('Role seed missing: USER');

    const user = await this.prisma.user.create({
      data: {
        email,
        passwordHash: await bcrypt.hash(input.password, 12),
        displayName: input.displayName,
        interfaceLang: input.interfaceLang ?? 'ar',
        roleId: role.id,
      },
    });

    const authUser = this.toAuthUser(user.id, email, user.displayName, RoleName.USER);
    return { token: await this.sign(authUser), user: authUser };
  }

  async login(input: { email: string; password: string }): Promise<LoginResult> {
    const email = input.email.toLowerCase().trim();
    const user = await this.prisma.user.findUnique({
      where: { email },
      include: { role: true },
    });
    if (!user || !user.isActive) throw new UnauthorizedException('Invalid credentials');
    const valid = await bcrypt.compare(input.password, user.passwordHash);
    if (!valid) throw new UnauthorizedException('Invalid credentials');
    if (user.twoFactorEnabled) {
      return {
        requiresTwoFactor: true,
        challengeToken: await this.jwt.signAsync(
          { sub: user.id, purpose: 'two-factor-challenge' },
          { expiresIn: '5m' },
        ),
      };
    }
    const authUser = this.toAuthUser(user.id, user.email, user.displayName, user.role.name);
    return { token: await this.sign(authUser), user: authUser };
  }

  async completeTwoFactorLogin(challengeToken: string, token: string): Promise<{ token: string; user: AuthUser }> {
    let payload: { sub?: string; purpose?: string };
    try {
      payload = await this.jwt.verifyAsync(challengeToken);
    } catch {
      throw new UnauthorizedException('Invalid or expired two-factor challenge');
    }
    if (payload.purpose !== 'two-factor-challenge' || !payload.sub) {
      throw new UnauthorizedException('Invalid or expired two-factor challenge');
    }

    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      include: { role: true },
    });
    if (!user || !user.isActive || !user.twoFactorEnabled
      || !(await this.twoFactor.verifyLoginCode(user.id, token))) {
      throw new UnauthorizedException('Invalid or expired two-factor challenge');
    }

    const authUser = this.toAuthUser(user.id, user.email, user.displayName, user.role.name);
    return { token: await this.sign(authUser), user: authUser };
  }

  /** Returns a generic message so accounts cannot be enumerated; a local recovery link is returned only when SMTP is not configured. */
  async requestPasswordReset(emailRaw: string): Promise<{ message: string; devResetUrl?: string }> {
    const email = emailRaw.toLowerCase().trim();
    const user = await this.prisma.user.findUnique({ where: { email } });
    const generic = 'If that address has an account, a password reset link has been sent.';
    if (!user || !user.isActive) return { message: generic };

    const token = randomBytes(32).toString('base64url');
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const expiresAt = new Date(Date.now() + env.passwordResetTtlMinutes * 60_000);
    await this.prisma.$transaction([
      this.prisma.passwordResetToken.updateMany({ where: { userId: user.id, usedAt: null }, data: { usedAt: new Date() } }),
      this.prisma.passwordResetToken.create({ data: { userId: user.id, tokenHash, expiresAt } }),
    ]);

    const locale = ['ar', 'en', 'fr'].includes(user.interfaceLang) ? user.interfaceLang : 'ar';
    const resetUrl = `${env.webOrigin}/${locale}/reset-password?token=${encodeURIComponent(token)}`;
    if (this.mailer.configured) {
      try {
        await this.mailer.sendPasswordReset(email, resetUrl);
      } catch (error) {
        this.logger.error(`Password reset email failed for ${email}`, error instanceof Error ? error.stack : undefined);
        throw new ServiceUnavailableException('Could not send the reset email. Try again later or contact an administrator.');
      }
    }

    await this.audit.log({
      actorId: user.id,
      action: 'PASSWORD_RESET_REQUESTED',
      entityType: 'User',
      entityId: user.id,
      metadata: { emailDelivered: this.mailer.configured },
    });

    // Without SMTP there is no inbox to check, so surface a clearly labeled local link
    // rather than silently pretending an email was delivered.
    return this.mailer.configured
      ? { message: generic }
      : { message: 'SMTP is not configured. Use the local recovery link below to reset your password.', devResetUrl: resetUrl };
  }

  async resetPassword(token: string, password: string): Promise<{ message: string }> {
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const record = await this.prisma.passwordResetToken.findUnique({ where: { tokenHash } });
    if (!record || record.usedAt || record.expiresAt.getTime() < Date.now()) {
      throw new BadRequestException('This password reset link is invalid or has expired.');
    }

    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id: record.userId }, data: { passwordHash: await bcrypt.hash(password, 12) } }),
      this.prisma.passwordResetToken.updateMany({ where: { userId: record.userId, usedAt: null }, data: { usedAt: new Date() } }),
    ]);
    await this.audit.log({
      actorId: record.userId,
      action: 'PASSWORD_RESET_COMPLETED',
      entityType: 'User',
      entityId: record.userId,
    });
    return { message: 'Password updated. You can now sign in.' };
  }

  async profile(userId: string): Promise<AuthUser> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { role: true },
    });
    if (!user) throw new UnauthorizedException();
    return this.toAuthUser(user.id, user.email, user.displayName, user.role.name);
  }

  private toAuthUser(id: string, email: string, displayName: string, role: RoleName): AuthUser {
    return {
      id,
      email,
      displayName,
      role,
      permissions: [...ROLE_PERMISSIONS[role]],
    };
  }

  private sign(user: AuthUser): Promise<string> {
    return this.jwt.signAsync({ sub: user.id, email: user.email, role: user.role });
  }
}

export type { PrismaPermission };
