import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import * as speakeasy from 'speakeasy';
import { describe, expect, it, vi } from 'vitest';
import { TwoFactorService } from './two-factor.service';

function createHarness() {
  const user = {
    id: 'user1',
    email: 'user@example.test',
    twoFactorEnabled: false,
    twoFactorSecret: null as string | null,
  };
  const prisma = {
    user: {
      findUnique: vi.fn().mockImplementation(async () => ({ ...user })),
      update: vi.fn().mockImplementation(async ({ data }) => Object.assign(user, data)),
    },
  };
  return { service: new TwoFactorService(prisma as never), prisma, user };
}

describe('two-factor setup and management', () => {
  it('enables only after a valid TOTP and requires a valid code to disable', async () => {
    const { service, prisma, user } = createHarness();
    const setup = await service.generateSecret(user.id);
    expect(setup.qrCode).toContain('data:image/png;base64,');
    expect(setup.otpauthUrl).toContain('otpauth://totp/');
    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: user.id },
      data: { twoFactorSecret: setup.secret },
    });

    const code = speakeasy.totp({ secret: setup.secret, encoding: 'base32' });
    await expect(service.verifyCode(user.id, code)).resolves.toBe(true);
    expect(user.twoFactorEnabled).toBe(true);

    const invalidCode = speakeasy.totp({
      secret: setup.secret,
      encoding: 'base32',
      time: Math.floor(Date.now() / 1000) - 300,
    });
    await expect(service.disableTwoFactor(user.id, invalidCode)).rejects.toThrow(UnauthorizedException);
    await service.disableTwoFactor(user.id, code);
    expect(prisma.user.update).toHaveBeenLastCalledWith({
      where: { id: user.id },
      data: { twoFactorEnabled: false, twoFactorSecret: null },
    });
  });

  it('does not replace an already-enabled authenticator secret', async () => {
    const { service, user, prisma } = createHarness();
    user.twoFactorEnabled = true;

    await expect(service.generateSecret(user.id)).rejects.toThrow(BadRequestException);
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('rejects login verification when 2FA is not enabled', async () => {
    const { service, user } = createHarness();

    await expect(service.verifyLoginCode(user.id, '123456')).resolves.toBe(false);
  });
});
