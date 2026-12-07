import { timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import type { NextFunction, Request, Response } from 'express';

/**
 * Finds the visitor's real address, which rate limits and audit logs depend on.
 *
 * - `header` (e.g. "true-client-ip") is set by the hosting platform's edge, which overwrites any
 *   value the caller sends.
 * - The storefront reaches the API through its own proxy, so that header then holds the proxy's
 *   address. The storefront therefore sends the visitor's address in X-Client-IP, which is believed
 *   only together with the shared secret.
 */
export interface ClientIpOptions {
  header?: string;
  secret?: string;
}

export type ClientRequest = Request & {
  /** A read made by the storefront's own server rendering, on behalf of many visitors. */
  storefrontServerRead?: boolean;
};

const matches = (given: unknown, secret: string) => {
  if (typeof given !== 'string') return false;
  const a = Buffer.from(given);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
};

const address = (value: unknown) => (typeof value === 'string' && isIP(value) ? value : undefined);

export function clientIp({ header, secret }: ClientIpOptions) {
  return (req: ClientRequest, _res: Response, next: NextFunction) => {
    const trusted = !!secret && matches(req.headers['x-proxy-secret'], secret);
    const forwarded = trusted ? address(req.headers['x-client-ip']) : undefined;
    const ip = forwarded ?? (header ? address(req.headers[header.toLowerCase()]) : undefined);
    if (ip) Object.defineProperty(req, 'ip', { value: ip, configurable: true });
    req.storefrontServerRead = trusted && !forwarded && ['GET', 'HEAD'].includes(req.method);
    // Never let the secret reach logs or error reports further down the line.
    delete req.headers['x-proxy-secret'];
    next();
  };
}
