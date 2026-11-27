import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import type { JwtPayload } from '../../auth/jwt.strategy';

type UserRequest = Request & { user: JwtPayload };

/** Customer-only: an admin token must not read or edit a shopper's account. */
@Injectable()
export class CustomerGuard implements CanActivate {
  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest<UserRequest>();
    if (req.user?.type !== 'user') throw new ForbiddenException('Customer access required');
    return true;
  }
}
