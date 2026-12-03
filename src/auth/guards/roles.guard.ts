import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ANY_ROLE_KEY, IS_PUBLIC_KEY, ROLES_KEY } from '../auth.constants';
import type { UserRole } from '../entities/user.entity';

// Global role guard. Runs after JwtAuthGuard (so req.user is set). Only enforces
// when a route/controller declares @Roles(...); otherwise any authenticated user
// passes. This is where server-side owner-only endpoints are enforced.
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const roles = this.reflector.getAllAndOverride<UserRole[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const targets = [context.getHandler(), context.getClass()];
    const user = context
      .switchToHttp()
      .getRequest<{ user?: { role?: UserRole } }>().user;

    // 'registrar' (ID Registration tablet) is confined to routes that name it
    // in @Roles or are marked @AnyRole(): it never reaches admin/POS routes,
    // which mostly carry no @Roles at all.
    if (
      user?.role === 'registrar' &&
      !roles?.includes('registrar') &&
      !this.reflector.getAllAndOverride<boolean>(ANY_ROLE_KEY, targets) &&
      !this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, targets)
    ) {
      throw new ForbiddenException('Accès réservé.');
    }
    if (!roles || roles.length === 0) return true;

    if (!user?.role || !roles.includes(user.role)) {
      throw new ForbiddenException('Accès réservé.');
    }
    return true;
  }
}
