import { describe, expect, it } from 'vitest';
import { roleHasPermission } from './rbac';
import { RoleName } from '@prisma/client';

describe('role permissions', () => {
  it('does not allow guests to upload documents', () => {
    expect(roleHasPermission(RoleName.GUEST, 'document:upload')).toBe(false);
  });

  it('allows reviewers to review and administrators everything', () => {
    expect(roleHasPermission(RoleName.TRANSLATOR, 'translation:review')).toBe(true);
    expect(roleHasPermission(RoleName.ADMIN, 'admin:access')).toBe(true);
  });

  it('does not grant regular users approval rights', () => {
    expect(roleHasPermission(RoleName.USER, 'translation:approve')).toBe(false);
  });
});
