import { UnauthorizedException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { AuthService } from './auth.service';

vi.mock('bcryptjs', () => ({ compare: vi.fn().mockResolvedValue(true) }));

import * as bcrypt from 'bcryptjs';

const user = (twoFactorEnabled = false) => ({
  id: 'user1',
  email: 'user@example.test',
  displayName: 'Test User',
  passwordHash: 'hash',
  isActive: true,
  twoFactorEnabled,
  role: { name: 'USER' },
});

function createHarness(twoFactorEnabled = false) {
  const prisma = {
    user: { findUnique: vi.fn().mockResolvedValue(user(twoFactorEnabled)) },
  };
  const jwt = {
    signAsync: vi.fn().mockResolvedValue('signed-token'),
    verifyAsync: vi.fn().mockResolvedValue({ sub: 'user1', purpose: 'two-factor-challenge' }),
  };
  const twoFactor = { verifyLoginCode: vi.fn().mockResolvedValue(true) };
  const service = new AuthService(
    prisma as never,
    jwt as never,
    { log: vi.fn() } as never,
    {} as never,
    twoFactor as never,
  );
  return { service, prisma, jwt, twoFactor };
}

describe('login two-factor enforcement', () => {
  it('keeps password-only sign-in for existing accounts without 2FA', async () => {
    const { service, jwt, twoFactor } = createHarness();

    await expect(service.login({ email: ' USER@example.test ', password: 'password' }))
      .resolves.toMatchObject({ token: 'signed-token', user: { id: 'user1' } });
    expect(jwt.signAsync).toHaveBeenCalledWith(
      { sub: 'user1', email: 'user@example.test', role: 'USER' },
    );
    expect(twoFactor.verifyLoginCode).not.toHaveBeenCalled();
  });

  it('returns only a short-lived challenge for accounts with 2FA enabled', async () => {
    const { service, jwt } = createHarness(true);

    await expect(service.login({ email: 'user@example.test', password: 'password' }))
      .resolves.toEqual({ requiresTwoFactor: true, challengeToken: 'signed-token' });
    expect(jwt.signAsync).toHaveBeenCalledWith(
      { sub: 'user1', purpose: 'two-factor-challenge' },
      { expiresIn: '5m' },
    );
  });

  it('issues a normal session only after a valid challenge and TOTP', async () => {
    const { service, jwt, twoFactor } = createHarness(true);

    await expect(service.completeTwoFactorLogin('challenge', '123456'))
      .resolves.toMatchObject({ token: 'signed-token', user: { id: 'user1' } });
    expect(twoFactor.verifyLoginCode).toHaveBeenCalledWith('user1', '123456');
    expect(jwt.verifyAsync).toHaveBeenCalledWith('challenge');
  });

  it('rejects invalid codes, expired challenges, and non-challenge JWTs', async () => {
    const { service, jwt, twoFactor } = createHarness(true);
    twoFactor.verifyLoginCode.mockResolvedValue(false);
    await expect(service.completeTwoFactorLogin('challenge', '000000'))
      .rejects.toThrow(UnauthorizedException);
    expect(jwt.signAsync).not.toHaveBeenCalled();

    jwt.verifyAsync.mockRejectedValueOnce(new Error('expired'));
    await expect(service.completeTwoFactorLogin('expired', '123456'))
      .rejects.toThrow(UnauthorizedException);
    jwt.verifyAsync.mockResolvedValueOnce({ sub: 'user1', purpose: 'access' });
    await expect(service.completeTwoFactorLogin('access-token', '123456'))
      .rejects.toThrow(UnauthorizedException);
  });
});
