import { Injectable } from '@nestjs/common';
import type { CallHandler, ExecutionContext, NestInterceptor } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { Observable } from 'rxjs';

/** API paths whose responses are always about one person (or are admin data). */
const PRIVATE_PATH =
  /^\/api\/v\d+\/(admin|account|addresses|auth|orders|cart|checkout|wishlist|reviews)(\/|$)/;

/** True when a response must never be stored by a browser or shared cache. */
export function isPrivateRequest(req: Pick<Request, 'path' | 'headers'>): boolean {
  return (
    !!req.headers.authorization || !!req.headers['x-cart-token'] || PRIVATE_PATH.test(req.path)
  );
}

/**
 * Personal and admin responses (profile, addresses, orders, bag, admin data) get
 * `Cache-Control: private, no-store`, so they are never kept by a proxy, CDN or the browser's
 * back/forward cache on a shared computer. Public catalogue responses are left untouched.
 * A handler that sets its own Cache-Control (via @Header) still wins.
 */
@Injectable()
export class PrivateCacheInterceptor implements NestInterceptor {
  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (ctx.getType() === 'http') {
      const http = ctx.switchToHttp();
      const req = http.getRequest<Request>();
      if (isPrivateRequest(req)) {
        const res = http.getResponse<Response>();
        res.setHeader('Cache-Control', 'private, no-store');
        res.setHeader('Pragma', 'no-cache');
      }
    }
    return next.handle();
  }
}
