import { Injectable } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type { Request } from 'express';
import type { JwtPayload } from '../../auth/jwt.strategy';
import type { Env } from '../../config/env';

export interface MaybeAuthedRequest extends Request {
  user?: JwtPayload;
}

/**
 * For routes that work for guests *and* signed-in customers (cart, checkout). A valid bearer token
 * sets `req.user`; a missing or invalid one is simply ignored - it never rejects the request.
 */
@Injectable()
export class OptionalAuthGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<MaybeAuthedRequest>();
    const header = req.headers.authorization;
    if (header?.startsWith('Bearer ')) {
      try {
        const payload = await this.jwt.verifyAsync<JwtPayload>(header.slice(7), {
          secret: this.config.get('JWT_ACCESS_SECRET', { infer: true }),
          algorithms: ['HS256'],
        });
        if (payload.type === 'user') req.user = payload;
      } catch {
        /* expired / invalid token: treat as a guest */
      }
    }
    return true;
  }
}
