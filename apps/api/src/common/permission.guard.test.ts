import { ForbiddenException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { PermissionGuard } from './permission.guard';
import { AuthUser } from './current-user.decorator';

function context(user?: AuthUser) {
  return {
    getHandler: () => () => undefined,
    getClass: () => class TestController {},
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  } as never;
}

function guard(required?: string[]) {
  const reflector = {
    getAllAndOverride: () => required,
  } as never;
  return new PermissionGuard(reflector);
}

const user = (role: string, permissions: string[] = []): AuthUser => ({
  id: 'u1',
  email: 'u1@sanadi.local',
  displayName: 'Test User',
  role: role as AuthUser['role'],
  permissions,
});

describe('endpoint permission guard', () => {
  it('allows endpoints with no explicit permission requirement', () => {
    expect(guard().canActivate(context())).toBe(true);
  });

  it('allows a user whose permissions include the required permission', () => {
    expect(guard(['translation:review']).canActivate(context(user('TRANSLATOR', ['translation:review'])))).toBe(true);
  });

  it('allows an administrator through the role-permission matrix', () => {
    expect(guard(['admin:access']).canActivate(context(user('ADMIN')))).toBe(true);
  });

  it('rejects a regular user asking for approval rights', () => {
    expect(() => guard(['translation:approve']).canActivate(context(user('USER', ['document:upload']))))
      .toThrow(ForbiddenException);
  });

  it('rejects unauthenticated requests to protected endpoints', () => {
    expect(() => guard(['document:upload']).canActivate(context())).toThrow('Authentication required');
  });

  it('requires every listed permission', () => {
    const partial = user('USER', ['translation:review']);
    expect(() => guard(['translation:review', 'translation:approve']).canActivate(context(partial)))
      .toThrow('Missing permission');
  });
});
