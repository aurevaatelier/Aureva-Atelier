import { ForbiddenException, Injectable, SetMetadata } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { AdminRole } from '@prisma/client';
import type { Request } from 'express';
import type { JwtPayload } from '../auth/jwt.strategy';
import { PrismaService } from '../prisma/prisma.service';

export const ADMIN_ROLES_KEY = 'adminRoles';
/** Restrict an admin route to specific roles. With no roles, any active admin may read. */
export const AdminRoles = (...roles: AdminRole[]) => SetMetadata(ADMIN_ROLES_KEY, roles);

export interface AdminRequest extends Request {
  user: JwtPayload;
  admin: { id: string; role: AdminRole };
}

/**
 * Runs after the global JwtAuthGuard. Customer tokens are rejected, and the admin is re-checked
 * against the database so a deactivated admin loses access before their token expires.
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

    const admin = await this.prisma.adminUser.findUnique({
      where: { id: req.user.sub },
      select: { id: true, role: true, isActive: true },
    });
    if (!admin?.isActive) throw new ForbiddenException('Admin access required');

    const roles = this.reflector.getAllAndOverride<AdminRole[]>(ADMIN_ROLES_KEY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (roles?.length && !roles.includes(admin.role)) {
      throw new ForbiddenException('Insufficient role');
    }
    req.admin = { id: admin.id, role: admin.role };
    return true;
  }
}
