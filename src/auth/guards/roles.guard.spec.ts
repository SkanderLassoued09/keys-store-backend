import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ANY_ROLE_KEY, IS_PUBLIC_KEY, ROLES_KEY } from '../auth.constants';
import { RolesGuard } from './roles.guard';

function run(meta: Record<string, unknown>, role?: string) {
  const reflector = {
    getAllAndOverride: (key: string) => meta[key],
  } as unknown as Reflector;
  const ctx = {
    getHandler: () => null,
    getClass: () => null,
    switchToHttp: () => ({
      getRequest: () => ({ user: role ? { role } : undefined }),
    }),
  } as unknown as ExecutionContext;
  return () => new RolesGuard(reflector).canActivate(ctx);
}

describe('RolesGuard', () => {
  it('lets admin/employee use routes without @Roles', () => {
    expect(run({}, 'admin')()).toBe(true);
    expect(run({}, 'employee')()).toBe(true);
  });

  it('keeps registrar out of routes without @Roles (admin / POS)', () => {
    expect(run({}, 'registrar')).toThrow(ForbiddenException);
    expect(run({ [ROLES_KEY]: ['admin'] }, 'registrar')).toThrow(
      ForbiddenException,
    );
  });

  it('opens @Roles("registrar") routes to registrar only', () => {
    const meta = { [ROLES_KEY]: ['registrar'] };
    expect(run(meta, 'registrar')()).toBe(true);
    expect(run(meta, 'admin')).toThrow(ForbiddenException);
    expect(run(meta, 'employee')).toThrow(ForbiddenException);
  });

  it('allows registrar on @AnyRole and @Public routes', () => {
    expect(run({ [ANY_ROLE_KEY]: true }, 'registrar')()).toBe(true);
    expect(run({ [IS_PUBLIC_KEY]: true }, 'registrar')()).toBe(true);
  });
});
