import { UnauthorizedException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { JwtAuthGuard } from './jwt-auth.guard';

describe('JWT session validation', () => {
  it('rejects expired bearer sessions', async () => {
    const guard = new JwtAuthGuard(
      { verifyAsync: vi.fn().mockRejectedValue(new Error('expired')) } as never,
      {} as never,
      { getAllAndOverride: vi.fn().mockReturnValue(false) } as never,
    );
    const context = {
      getHandler: () => undefined,
      getClass: () => undefined,
      switchToHttp: () => ({ getRequest: () => ({ headers: { authorization: 'Bearer expired-token' } }) }),
    } as never;

    await expect(guard.canActivate(context)).rejects.toThrow(UnauthorizedException);
  });

  it('does not accept a two-factor challenge token as an authenticated session', async () => {
    const findUnique = vi.fn();
    const guard = new JwtAuthGuard(
      { verifyAsync: vi.fn().mockResolvedValue({ sub: 'user1', purpose: 'two-factor-challenge' }) } as never,
      { user: { findUnique } } as never,
      { getAllAndOverride: vi.fn().mockReturnValue(false) } as never,
    );
    const context = {
      getHandler: () => undefined,
      getClass: () => undefined,
      switchToHttp: () => ({ getRequest: () => ({ headers: { authorization: 'Bearer challenge-token' } }) }),
    } as never;

    await expect(guard.canActivate(context)).rejects.toThrow('Invalid token payload');
    expect(findUnique).not.toHaveBeenCalled();
  });
});
