import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AdminRole } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { BusinessError } from '../common/errors';
import type { Env } from '../config/env';
import { NotificationService } from '../notifications/notification.service';
import { PrismaService } from '../prisma/prisma.service';
import { ASSIGNABLE_ROLES } from '../admin/permissions';
import { newToken, sha256 } from './admin-crypto';
import { AdminAuthService } from './admin-auth.service';
import { SecurityAuditService } from './security-audit.service';
import type { RequestContext } from './security-audit.service';

const fail = (code: string, message: string, status = HttpStatus.BAD_REQUEST) =>
  new BusinessError(code, message, undefined, status);

@Injectable()
export class AdminManagementService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
    private readonly mail: NotificationService,
    private readonly audit: SecurityAuditService,
    private readonly auth: AdminAuthService,
  ) {}

  private assertRole(role: AdminRole) {
    if (!ASSIGNABLE_ROLES.includes(role)) throw fail('ROLE_INVALID', 'That role cannot be assigned.', HttpStatus.UNPROCESSABLE_ENTITY);
  }

  // ───────────── list ─────────────

  async list() {
    const [admins, invitations] = await Promise.all([
      this.prisma.adminUser.findMany({ orderBy: { createdAt: 'asc' } }),
      this.prisma.adminInvitation.findMany({
        where: { acceptedAt: null },
        orderBy: { createdAt: 'desc' },
        include: { invitedBy: { select: { name: true } } },
      }),
    ]);
    const now = new Date();
    return {
      admins: admins.map((a) => ({
        id: a.id,
        name: a.name,
        email: a.email,
        role: a.role,
        status: !a.isActive ? 'DISABLED' : a.totpEnabledAt ? 'ACTIVE' : 'SETUP_PENDING',
        twoFactor: !!a.totpEnabledAt,
        createdAt: a.createdAt,
        lastLoginAt: a.lastLoginAt,
      })),
      invitations: invitations.map((i) => ({
        id: i.id,
        name: i.name,
        email: i.email,
        role: i.role,
        status: i.cancelledAt ? 'CANCELLED' : i.expiresAt <= now ? 'EXPIRED' : 'PENDING',
        expiresAt: i.expiresAt,
        createdAt: i.createdAt,
        invitedBy: i.invitedBy?.name ?? null,
      })),
    };
  }

  // ───────────── invitations ─────────────

  async invite(actorId: string, input: { name: string; email: string; role: AdminRole }, ctx: RequestContext) {
    this.assertRole(input.role);
    if (await this.prisma.adminUser.findUnique({ where: { email: input.email } })) {
      throw fail('ADMIN_EXISTS', 'An administrator with this e-mail already exists.', HttpStatus.CONFLICT);
    }
    // Duplicate invitations for one address are not allowed: a new one replaces the pending one.
    const inv = await this.issueInvitation({ email: input.email, name: input.name, role: input.role, invitedById: actorId });
    await this.audit.record({ action: 'admin.invite', result: 'SUCCESS', adminId: actorId, ctx, metadata: { role: input.role, invitationId: inv } });
    return { id: inv };
  }

  private async issueInvitation(input: { email: string; name: string; role: AdminRole; invitedById: string | null; adminUserId?: string; reason?: string }) {
    const token = newToken();
    const id = await this.prisma.$transaction(async (tx) => {
      await tx.adminInvitation.updateMany({ where: { email: input.email, acceptedAt: null, cancelledAt: null }, data: { cancelledAt: new Date() } });
      const row = await tx.adminInvitation.create({
        data: {
          email: input.email,
          name: input.name,
          role: input.role,
          tokenHash: sha256(token),
          invitedById: input.invitedById,
          adminUserId: input.adminUserId ?? null,
          expiresAt: new Date(Date.now() + this.config.get('ADMIN_INVITE_TTL_HOURS', { infer: true }) * 3_600_000),
        },
      });
      await this.mail.enqueue(tx, {
        orderId: null,
        template: 'admin_invitation',
        to: input.email,
        payload: {
          orderNumber: '',
          customerName: input.name,
          reason: input.reason,
          orderUrl: this.mail.siteUrl('/admin/login'),
          ctaUrl: this.mail.siteUrl(`/admin/accept-invitation?token=${token}`),
        },
      });
      return row.id;
    });
    return id;
  }

  async resend(actorId: string, id: string, ctx: RequestContext) {
    const inv = await this.prisma.adminInvitation.findUnique({ where: { id } });
    if (!inv || inv.acceptedAt) throw fail('NOT_FOUND', 'Invitation not found.', HttpStatus.NOT_FOUND);
    const newId = await this.issueInvitation({ email: inv.email, name: inv.name, role: inv.role, invitedById: actorId, adminUserId: inv.adminUserId ?? undefined });
    await this.audit.record({ action: 'admin.invite_resend', result: 'SUCCESS', adminId: actorId, ctx, metadata: { invitationId: newId } });
    return { id: newId };
  }

  async cancel(actorId: string, id: string, ctx: RequestContext) {
    const res = await this.prisma.adminInvitation.updateMany({ where: { id, acceptedAt: null, cancelledAt: null }, data: { cancelledAt: new Date() } });
    if (res.count !== 1) throw fail('NOT_FOUND', 'Invitation not found or already closed.', HttpStatus.NOT_FOUND);
    await this.audit.record({ action: 'admin.invite_cancel', result: 'SUCCESS', adminId: actorId, ctx, metadata: { invitationId: id } });
  }

  /** What the invitation page shows before the invitee chooses a password. */
  async invitationInfo(token: string) {
    const inv = await this.usableInvitation(token);
    return { name: inv.name, email: inv.email, role: inv.role };
  }

  private async usableInvitation(token: string) {
    const inv = await this.prisma.adminInvitation.findUnique({ where: { tokenHash: sha256(token) } });
    if (!inv || inv.acceptedAt || inv.cancelledAt || inv.expiresAt <= new Date()) {
      throw fail('INVITATION_INVALID', 'This invitation is invalid, already used or has expired.');
    }
    return inv;
  }

  /** The invitee chooses a password; 2FA enrolment follows. Single use. */
  async accept(token: string, password: string, ctx: RequestContext) {
    const inv = await this.usableInvitation(token);
    const passwordHash = await bcrypt.hash(password, 12);
    const adminId = await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.adminInvitation.updateMany({ where: { id: inv.id, acceptedAt: null, cancelledAt: null }, data: { acceptedAt: new Date() } });
      if (claimed.count !== 1) throw fail('INVITATION_INVALID', 'This invitation is invalid, already used or has expired.');
      if (inv.adminUserId) {
        // Recovery invitation: the account exists; its old password is replaced and 2FA re-enrolled.
        await tx.adminUser.update({ where: { id: inv.adminUserId }, data: { passwordHash, passwordChangedAt: new Date(), isActive: true, failedLoginCount: 0, lockedUntil: null } });
        return inv.adminUserId;
      }
      const existing = await tx.adminUser.findUnique({ where: { email: inv.email } });
      if (existing) throw fail('ADMIN_EXISTS', 'An administrator with this e-mail already exists.', HttpStatus.CONFLICT);
      const created = await tx.adminUser.create({ data: { email: inv.email, name: inv.name, role: inv.role, passwordHash, passwordChangedAt: new Date() } });
      await tx.adminInvitation.update({ where: { id: inv.id }, data: { adminUserId: created.id } });
      return created.id;
    });
    await this.audit.record({ action: 'admin.invite_accept', result: 'SUCCESS', adminId, ctx });
    return { challengeToken: await this.auth.enrollmentChallenge(adminId, ctx) };
  }

  // ───────────── role / status / sessions / recovery ─────────────

  private async otherActiveSupers(excludeId: string): Promise<number> {
    return this.prisma.adminUser.count({ where: { role: 'SUPER_ADMIN', isActive: true, id: { not: excludeId } } });
  }

  async update(actorId: string, targetId: string, input: { role?: AdminRole; isActive?: boolean }, ctx: RequestContext) {
    const target = await this.prisma.adminUser.findUnique({ where: { id: targetId } });
    if (!target) throw fail('NOT_FOUND', 'Administrator not found.', HttpStatus.NOT_FOUND);
    if (input.role) this.assertRole(input.role);
    const demoting = input.role !== undefined && input.role !== 'SUPER_ADMIN' && target.role === 'SUPER_ADMIN';
    const disabling = input.isActive === false && target.isActive;
    if ((demoting || disabling) && target.role === 'SUPER_ADMIN' && (await this.otherActiveSupers(targetId)) === 0) {
      await this.audit.record({ action: 'admin.update', result: 'DENIED', adminId: actorId, targetId, ctx, metadata: { reason: 'last_super_admin' } });
      throw fail('LAST_SUPER_ADMIN', 'The last active Super Admin cannot be demoted or disabled.', HttpStatus.CONFLICT);
    }
    if (targetId === actorId && input.role && input.role !== target.role) {
      await this.audit.record({ action: 'admin.update', result: 'DENIED', adminId: actorId, targetId, ctx, metadata: { reason: 'self_role_change' } });
      throw fail('SELF_ROLE_CHANGE', 'You cannot change your own role.', HttpStatus.FORBIDDEN);
    }
    await this.prisma.adminUser.update({
      where: { id: targetId },
      data: { ...(input.role && { role: input.role }), ...(input.isActive !== undefined && { isActive: input.isActive }) },
    });
    // The guard re-reads role and status on every request, so a change applies at once; a disabled
    // admin additionally loses every session.
    if (input.isActive === false) await this.auth.revokeAllSessions(targetId);
    if (input.role && input.role !== target.role) await this.auth.revokeAllSessions(targetId);
    await this.audit.record({
      action: input.role && input.role !== target.role ? 'admin.role_change' : input.isActive === false ? 'admin.disable' : 'admin.activate',
      result: 'SUCCESS', adminId: actorId, targetId, ctx,
      metadata: { from: target.role, to: input.role ?? target.role, isActive: input.isActive ?? target.isActive },
    });
  }

  async revokeSessions(actorId: string, targetId: string, ctx: RequestContext) {
    if (!(await this.prisma.adminUser.count({ where: { id: targetId } }))) throw fail('NOT_FOUND', 'Administrator not found.', HttpStatus.NOT_FOUND);
    await this.auth.revokeAllSessions(targetId);
    await this.audit.record({ action: 'admin.sessions_revoked', result: 'SUCCESS', adminId: actorId, targetId, ctx });
  }

  /**
   * Starts recovery for an administrator who lost both authenticator and recovery codes: sessions
   * end, the password stops working, 2FA is cleared, and a one-time e-mailed link lets them choose a
   * new password and enrol a new authenticator. A password alone can never re-enrol.
   */
  async startRecovery(actorId: string, targetId: string, ctx: RequestContext) {
    const target = await this.prisma.adminUser.findUnique({ where: { id: targetId } });
    if (!target) throw fail('NOT_FOUND', 'Administrator not found.', HttpStatus.NOT_FOUND);
    if (target.role === 'SUPER_ADMIN') {
      throw fail('USE_CLI', 'Super Admin recovery is done with the emergency command on the server.', HttpStatus.FORBIDDEN);
    }
    await this.prisma.$transaction([
      this.prisma.adminUser.update({
        where: { id: targetId },
        data: { totpSecretEnc: null, totpPendingEnc: null, totpEnabledAt: null, totpLastStep: null, passwordHash: await bcrypt.hash(newToken(), 12) },
      }),
      this.prisma.adminRecoveryCode.deleteMany({ where: { adminUserId: targetId } }),
    ]);
    await this.auth.revokeAllSessions(targetId);
    await this.issueInvitation({ email: target.email, name: target.name, role: target.role, invitedById: actorId, adminUserId: target.id, reason: 'The Super Admin started account recovery for you.' });
    await this.audit.record({ action: 'admin.recovery_started', result: 'SUCCESS', adminId: actorId, targetId, ctx });
  }

  async activity(targetId: string, take = 100) {
    const rows = await this.prisma.auditLog.findMany({
      where: { OR: [{ adminUserId: targetId }, { targetId }] },
      orderBy: { createdAt: 'desc' },
      take,
    });
    return rows.map(this.view);
  }

  async auditLog(filter: { action?: string; result?: string; page: number; pageSize: number }) {
    const where = {
      entityType: 'AdminSecurity',
      ...(filter.action && { action: { startsWith: filter.action } }),
      ...(filter.result && { result: filter.result }),
    };
    const [total, rows] = await Promise.all([
      this.prisma.auditLog.count({ where }),
      this.prisma.auditLog.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (filter.page - 1) * filter.pageSize, take: filter.pageSize, include: { adminUser: { select: { name: true, email: true } } } }),
    ]);
    return { total, page: filter.page, pageSize: filter.pageSize, items: rows.map((r) => ({ ...this.view(r), admin: r.adminUser })) };
  }

  private view = (r: { id: string; action: string; result: string | null; adminUserId: string | null; targetId: string | null; ip: string | null; userAgent: string | null; requestId: string | null; createdAt: Date; metadata: unknown }) => ({
    id: r.id, action: r.action, result: r.result, adminId: r.adminUserId, targetId: r.targetId, ip: r.ip, userAgent: r.userAgent, requestId: r.requestId, createdAt: r.createdAt, metadata: r.metadata,
  });
}
