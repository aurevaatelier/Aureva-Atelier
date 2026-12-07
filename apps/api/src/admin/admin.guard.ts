import { ForbiddenException, Injectable, SetMetadata, UnauthorizedException } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { AdminRole } from '@prisma/client';
import type { Request } from 'express';
import type { JwtPayload } from '../auth/jwt.strategy';
import { PrismaService } from '../prisma/prisma.service';
import { hasPermission } from './permissions';
import type { Permission } from './permissions';

export const ADMIN_PERMISSION_KEY = 'adminPermissions';
/**
 * The permission(s) a route needs (any one of them). A handler's decorator overrides its
 * controller's. A route with none is refused: authorisation is deny-by-default.
 */
export const Can = (...permissions: Permission[]) => SetMetadata(ADMIN_PERMISSION_KEY, permissions);

export const ADMIN_ANY_KEY = 'adminAny';
/** Any fully signed-in admin may call this route (own profile, own sessions, own security). */
export const AdminAny = () => SetMetadata(ADMIN_ANY_KEY, true);

export interface AdminRequest extends Request {
  user: JwtPayload;
  admin: { id: string; role: AdminRole; sessionId: string | null };
}

/**
 * Runs after the global JwtAuthGuard. Customer tokens are rejected. Every request re-checks the
 * database: the account must still be active with two-factor authentication enrolled, the token
 * must carry a completed 2FA login (`mfa`), the session must not be revoked, and the role must
 * grant the route's permission - so disabling, demoting or revoking takes effect immediately.
 */
@Injectable()
export class AdminGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<AdminRequest>();
    if (req.user?.type !== 'admin') throw new ForbiddenException('Admin access required');
    // Tokens without a completed 2FA login can never reach an admin route.
    if (req.user.mfa !== true) throw new ForbiddenException('Two-factor authentication required');

    const admin = await this.prisma.adminUser.findUnique({
      where: { id: req.user.sub },
      select: {
        id: true,
        role: true,
        isActive: true,
        totpEnabledAt: true,
        sessionsRevokedAt: true,
      },
    });
    if (!admin?.isActive || !admin.totpEnabledAt) throw new ForbiddenException('Admin access required');
    if (admin.sessionsRevokedAt && (req.user.iat ?? 0) * 1000 < admin.sessionsRevokedAt.getTime()) {
      throw new UnauthorizedException('Session revoked');
    }
    if (req.user.sid && !(await this.liveFamily(req.user.sid, admin.id))) {
      throw new UnauthorizedException('Session ended');
    }

    const any = this.reflector.getAllAndOverride<boolean>(ADMIN_ANY_KEY, [ctx.getHandler(), ctx.getClass()]);
    const needed = this.reflector.getAllAndOverride<Permission[]>(ADMIN_PERMISSION_KEY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (!any && (!needed?.length || !needed.some((p) => hasPermission(admin.role, p)))) {
      throw new ForbiddenException('Insufficient permission');
    }
    req.admin = { id: admin.id, role: admin.role, sessionId: req.user.sid ?? null };
    return true;
  }

  private liveFamily(familyId: string, adminUserId: string) {
    return this.prisma.refreshToken.findFirst({
      where: {
        familyId,
        adminUserId,
        revokedAt: null,
        expiresAt: { gt: new Date() },
        OR: [{ absoluteExpiresAt: null }, { absoluteExpiresAt: { gt: new Date() } }],
      },
      select: { id: true },
    });
  }
}
