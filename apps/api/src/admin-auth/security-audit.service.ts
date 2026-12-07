import { Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { PrismaService } from '../prisma/prisma.service';

export interface RequestContext {
  ip: string | null;
  userAgent: string | null;
  requestId: string | null;
}

export const contextOf = (req: Request): RequestContext => ({
  ip: req.ip ?? null,
  userAgent: (req.headers['user-agent'] ?? '').toString().slice(0, 300) || null,
  requestId: String((req as Request & { id?: unknown }).id ?? req.headers['x-request-id'] ?? '') || null,
});

const FORBIDDEN = /pass|secret|token|code|otp|totp|recovery|hash|key/i;

/** Writes security events. Callers pass identifiers and outcomes only, never credentials. */
@Injectable()
export class SecurityAuditService {
  constructor(private readonly prisma: PrismaService) {}

  async record(input: {
    action: string;
    result: 'SUCCESS' | 'FAILURE' | 'DENIED';
    adminId?: string | null;
    targetId?: string | null;
    ctx?: RequestContext;
    metadata?: Record<string, string | number | boolean | null>;
  }): Promise<void> {
    // Defence in depth: drop anything whose key looks like a credential.
    const metadata = Object.fromEntries(
      Object.entries(input.metadata ?? {}).filter(([k]) => !FORBIDDEN.test(k)),
    );
    await this.prisma.auditLog.create({
      data: {
        adminUserId: input.adminId ?? null,
        action: input.action,
        entityType: 'AdminSecurity',
        entityId: input.targetId ?? input.adminId ?? null,
        targetId: input.targetId ?? null,
        result: input.result,
        metadata,
        ip: input.ctx?.ip ?? null,
        userAgent: input.ctx?.userAgent ?? null,
        requestId: input.ctx?.requestId ?? null,
      },
    });
  }
}
