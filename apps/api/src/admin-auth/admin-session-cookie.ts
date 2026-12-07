import { randomBytes, timingSafeEqual } from 'node:crypto';
import { ForbiddenException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import type { Env } from '../config/env';

export const REFRESH_COOKIE = 'aureva_admin_rt';
export const CSRF_COOKIE = 'aureva_admin_csrf';

export function readCookie(req: Request, name: string): string | undefined {
  const header = req.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return undefined;
}

/** Cookie attributes from configuration. Production is always Secure. */
function attrs(config: ConfigService<Env, true>) {
  const prod = config.get('NODE_ENV', { infer: true }) === 'production';
  const sameSite = config.get('ADMIN_COOKIE_SAMESITE', { infer: true });
  const secure = prod || config.get('ADMIN_COOKIE_SECURE', { infer: true }) === 'true' || sameSite === 'none';
  return { secure, sameSite, domain: config.get('ADMIN_COOKIE_DOMAIN', { infer: true }) || undefined };
}

/**
 * The refresh token lives only in an HttpOnly cookie scoped to the admin-auth routes, so page
 * scripts can never read it. A second, readable cookie carries the CSRF token (double submit).
 */
export function setSessionCookies(res: Response, config: ConfigService<Env, true>, refreshToken: string, maxAgeMs: number) {
  const a = attrs(config);
  const prefix = config.get('API_GLOBAL_PREFIX', { infer: true });
  res.cookie(REFRESH_COOKIE, refreshToken, { httpOnly: true, secure: a.secure, sameSite: a.sameSite, domain: a.domain, path: `/${prefix}/v1/admin-auth`, maxAge: maxAgeMs });
  res.cookie(CSRF_COOKIE, randomBytes(24).toString('base64url'), { httpOnly: false, secure: a.secure, sameSite: a.sameSite, domain: a.domain, path: '/', maxAge: maxAgeMs });
}

export function clearSessionCookies(res: Response, config: ConfigService<Env, true>) {
  const a = attrs(config);
  const prefix = config.get('API_GLOBAL_PREFIX', { infer: true });
  res.clearCookie(REFRESH_COOKIE, { httpOnly: true, secure: a.secure, sameSite: a.sameSite, domain: a.domain, path: `/${prefix}/v1/admin-auth` });
  res.clearCookie(CSRF_COOKIE, { secure: a.secure, sameSite: a.sameSite, domain: a.domain, path: '/' });
}

/**
 * CSRF protection for the cookie-authenticated routes (refresh, logout): the X-CSRF-Token header
 * must equal the CSRF cookie, and a browser-supplied Origin must be an allowed origin.
 */
export function assertCsrf(req: Request, config: ConfigService<Env, true>) {
  const cookie = readCookie(req, CSRF_COOKIE);
  const header = req.headers['x-csrf-token'];
  const sent = Array.isArray(header) ? header[0] : header;
  const equal = !!cookie && !!sent && cookie.length === sent.length && timingSafeEqual(Buffer.from(cookie), Buffer.from(sent));
  if (!equal) throw new ForbiddenException('Invalid CSRF token');
  const origin = req.headers.origin;
  if (origin) {
    const allowed = config.get('CORS_ORIGINS', { infer: true }).split(',').map((o) => o.trim());
    if (!allowed.includes(origin)) throw new ForbiddenException('Origin not allowed');
  }
}
