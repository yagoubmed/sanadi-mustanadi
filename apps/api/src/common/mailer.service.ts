import { Injectable, Logger } from '@nestjs/common';
import * as nodemailer from 'nodemailer';
import { env } from './env';

/**
 * Real SMTP delivery. Nothing is silently mocked: when SMTP is not configured
 * the caller is told explicitly so the password-reset flow can surface a
 * clearly labeled local link instead of pretending an email was sent.
 */
@Injectable()
export class MailerService {
  private readonly logger = new Logger(MailerService.name);

  get configured(): boolean {
    return Boolean(env.smtpHost && env.smtpFrom);
  }

  async sendPasswordReset(email: string, resetUrl: string): Promise<void> {
    if (!this.configured) throw new Error('SMTP is not configured (set SMTP_HOST, SMTP_FROM and credentials)');

    const transport = nodemailer.createTransport({
      host: env.smtpHost,
      port: env.smtpPort,
      secure: env.smtpSecure,
      auth: env.smtpUser ? { user: env.smtpUser, pass: env.smtpPass } : undefined,
    });
    await transport.sendMail({
      from: env.smtpFrom,
      to: email,
      subject: 'SANADI MUSTANADI — password reset',
      text: `Use this link to reset your password (valid for ${env.passwordResetTtlMinutes} minutes):\n${resetUrl}\n\nIf you did not request this, ignore this message.`,
      html: `<p>Use this link to reset your password (valid for ${env.passwordResetTtlMinutes} minutes):</p><p><a href="${resetUrl}">${resetUrl}</a></p><p>If you did not request this, ignore this message.</p>`,
    });
    this.logger.log(`Password reset email sent to ${email}`);
  }
}
