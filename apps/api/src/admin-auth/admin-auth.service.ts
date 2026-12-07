import { randomUUID, timingSafeEqual } from 'node:crypto';
import { ForbiddenException, HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService, type JwtSignOptions } from '@nestjs/jwt';
import type { AdminUser } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { generateSecret, generateSync, generateURI } from 'otplib';
import * as QRCode from 'qrcode';
import { BusinessError } from '../common/errors';
import type { Env } from '../config/env';
import { NotificationService } from '../notifications/notification.service';
import { PrismaService } from '../prisma/prisma.service';
import type { JwtPayload } from '../auth/jwt.strategy';
import { permissionsFor } from '../admin/permissions';
import {
  decryptSecret,
  encryptSecret,
  generateRecoveryCodes,
  hashRecoveryCode,
  newToken,
  resolveKey,
  sha256,
} from './admin-crypto';
import { SecurityAuditService } from './security-audit.service';
import type { RequestContext } from './security-audit.service';

const BCRYPT_ROUNDS = 12;
/** Compared against when the e-mail is unknown so timing does not reveal which accounts exist. */
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', BCRYPT_ROUNDS);
const MAX_LOGIN_FAILURES = 5;
const LOCK_MINUTES = 15;
const MAX_CHALLENGE_ATTEMPTS = 5;
/** Accepted clock drift for authenticator codes, in seconds (one 30 s step either way). */
const TOTP_TOLERANCE_SECONDS = 30;
/** Sensitive operations need a password + code entered within this many minutes. */
export const FRESH_AUTH_MINUTES = 10;

export interface SessionTokens {
  accessToken: string;
  /** Delivered to the browser only as an HttpOnly cookie. */
  refreshToken: string;
  /** Seconds until the access token expires. */
  expiresIn: number;
}

export interface AdminSummary {
  id: string;
  email: string;
  name: string;
  role: AdminUser['role'];
  permissions: readonly string[];
}

const summary = (a: AdminUser): AdminSummary => ({
  id: a.id,
  email: a.email,
  name: a.name,
  role: a.role,
  permissions: permissionsFor(a.role),
});

const fail = (code: string, message: string, status = HttpStatus.UNAUTHORIZED) =>
  new BusinessError(code, message, undefined, status);

const ttlSeconds = (ttl: string): number => {
  const m = /^(\d+)([smhd])$/.exec(ttl);
  if (!m) return 900;
  return Number(m[1]) * { s: 1, m: 60, h: 3600, d: 86400 }[m[2] as 's' | 'm' | 'h' | 'd'];
};

@Injectable()
export class AdminAuthService {
  private readonly key: Buffer;

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService<Env, true>,
    private readonly mail: NotificationService,
    private readonly audit: SecurityAuditService,
  ) {
    this.key = resolveKey({
      TOTP_ENCRYPTION_KEY: config.get('TOTP_ENCRYPTION_KEY', { infer: true }),
      JWT_ACCESS_SECRET: config.get('JWT_ACCESS_SECRET', { infer: true }),
      NODE_ENV: config.get('NODE_ENV', { infer: true }),
    });
  }

  // ───────────── step 1: password ─────────────

  /**
   * Checks e-mail + password and returns a short-lived challenge. No access or refresh token is
   * issued here: those exist only after the second factor (or a completed enrolment).
   */
  async login(email: string, password: string, ctx: RequestContext) {
    const admin = await this.prisma.adminUser.findUnique({ where: { email } });
    if (admin?.lockedUntil && admin.lockedUntil > new Date()) {
      await this.audit.record({ action: 'admin.login', result: 'DENIED', adminId: admin.id, ctx, metadata: { reason: 'locked' } });
      throw fail('ACCOUNT_LOCKED', 'Too many failed attempts. Try again in a few minutes.', HttpStatus.TOO_MANY_REQUESTS);
    }
    const ok = await bcrypt.compare(password, admin?.passwordHash ?? DUMMY_HASH);
    if (!admin || !ok || !admin.isActive) {
      if (admin) await this.registerFailure(admin, ctx, 'admin.login');
      else await this.audit.record({ action: 'admin.login', result: 'FAILURE', ctx, metadata: { reason: 'unknown_account' } });
      throw fail('INVALID_CREDENTIALS', 'Invalid email or password');
    }
    await this.prisma.adminUser.update({ where: { id: admin.id }, data: { failedLoginCount: 0, lockedUntil: null } });
    const purpose = admin.totpEnabledAt ? 'VERIFY' : 'ENROLL';
    const challengeToken = await this.createChallenge(admin.id, purpose, ctx);
    await this.audit.record({ action: 'admin.password_ok', result: 'SUCCESS', adminId: admin.id, ctx, metadata: { next: purpose } });
    return {
      step: purpose === 'VERIFY' ? ('verify' as const) : ('enroll' as const),
      challengeToken,
      expiresIn: this.config.get('ADMIN_CHALLENGE_TTL_SECONDS', { infer: true }),
    };
  }

  /** Creates an enrolment challenge for an admin whose password was just set (invitation / reset). */
  async enrollmentChallenge(adminId: string, ctx: RequestContext): Promise<string> {
    return this.createChallenge(adminId, 'ENROLL', ctx);
  }

  private async createChallenge(adminId: string, purpose: 'VERIFY' | 'ENROLL', ctx: RequestContext) {
    // One open challenge per admin: a new password check cancels older ones.
    await this.prisma.adminAuthChallenge.updateMany({
      where: { adminUserId: adminId, consumedAt: null },
      data: { consumedAt: new Date() },
    });
    const token = newToken();
    await this.prisma.adminAuthChallenge.create({
      data: {
        adminUserId: adminId,
        tokenHash: sha256(token),
        purpose,
        ip: ctx.ip,
        userAgent: ctx.userAgent,
        expiresAt: new Date(Date.now() + this.config.get('ADMIN_CHALLENGE_TTL_SECONDS', { infer: true }) * 1000),
      },
    });
    return token;
  }

  private async openChallenge(token: string, purpose: 'VERIFY' | 'ENROLL') {
    const row = await this.prisma.adminAuthChallenge.findUnique({
      where: { tokenHash: sha256(token) },
      include: { adminUser: true },
    });
    if (!row || row.consumedAt || row.expiresAt <= new Date() || row.purpose !== purpose || !row.adminUser.isActive) {
      throw fail('CHALLENGE_INVALID', 'This sign-in step has expired. Please sign in again.');
    }
    return row;
  }

  // ───────────── first-time enrolment ─────────────

  /** Generates (or regenerates) the authenticator secret for an enrolment challenge. */
  async enrollStart(challengeToken: string) {
    const ch = await this.openChallenge(challengeToken, 'ENROLL');
    if (ch.adminUser.totpEnabledAt) throw fail('ALREADY_ENROLLED', 'Two-factor authentication is already set up.');
    return this.beginSecret(ch.adminUser);
  }

  private async beginSecret(admin: AdminUser) {
    const secret = generateSecret();
    await this.prisma.adminUser.update({
      where: { id: admin.id },
      data: { totpPendingEnc: encryptSecret(secret, this.key) },
    });
    const otpauthUri = generateURI({ issuer: 'Aureva Atelier', label: admin.email, secret });
    return { manualKey: secret.match(/.{1,4}/g)!.join(' '), otpauthUri, qrDataUrl: await QRCode.toDataURL(otpauthUri, { margin: 1, width: 240 }) };
  }

  /** Activates 2FA only after a valid code, then issues the one-time recovery codes. */
  async enrollConfirm(challengeToken: string, code: string, ctx: RequestContext) {
    const ch = await this.openChallenge(challengeToken, 'ENROLL');
    await this.bumpAttempts(ch.id, ch.attempts, ch.adminUserId, 'admin.2fa_enroll', ctx);
    const admin = ch.adminUser;
    if (!admin.totpPendingEnc) throw fail('NO_PENDING_SECRET', 'Start the authenticator setup first.', HttpStatus.BAD_REQUEST);
    const step = this.checkCode(decryptSecret(admin.totpPendingEnc, this.key), code);
    if (step === null) {
      await this.audit.record({ action: 'admin.2fa_enroll', result: 'FAILURE', adminId: admin.id, ctx });
      throw fail('INVALID_CODE', 'That code is not correct. Check the time on your phone and try again.');
    }
    const recoveryCodes = generateRecoveryCodes();
    await this.prisma.$transaction(async (tx) => {
      await tx.adminUser.update({
        where: { id: admin.id },
        data: {
          totpSecretEnc: admin.totpPendingEnc,
          totpPendingEnc: null,
          totpEnabledAt: new Date(),
          totpLastStep: step,
        },
      });
      await tx.adminRecoveryCode.deleteMany({ where: { adminUserId: admin.id } });
      await tx.adminRecoveryCode.createMany({
        data: recoveryCodes.map((c) => ({ adminUserId: admin.id, codeHash: hashRecoveryCode(c, this.key) })),
      });
      await tx.adminAuthChallenge.update({ where: { id: ch.id }, data: { enrolled: true, attempts: 0 } });
    });
    await this.audit.record({ action: 'admin.2fa_enroll', result: 'SUCCESS', adminId: admin.id, ctx });
    return { recoveryCodes };
  }

  /** The admin confirms the recovery codes are saved; only now does the dashboard open. */
  async enrollComplete(challengeToken: string, ctx: RequestContext) {
    const ch = await this.openChallenge(challengeToken, 'ENROLL');
    if (!ch.enrolled || !ch.adminUser.totpEnabledAt) {
      throw fail('ENROLLMENT_INCOMPLETE', 'Finish the authenticator setup first.', HttpStatus.FORBIDDEN);
    }
    await this.consume(ch.id);
    return this.openSession(ch.adminUser, ctx, 'enroll');
  }

  // ───────────── step 2: authenticator or recovery code ─────────────

  async verify(
    challengeToken: string,
    input: { code?: string; recoveryCode?: string },
    ctx: RequestContext,
  ) {
    const ch = await this.openChallenge(challengeToken, 'VERIFY');
    await this.bumpAttempts(ch.id, ch.attempts, ch.adminUserId, 'admin.2fa_verify', ctx);
    const admin = ch.adminUser;
    let method: 'totp' | 'recovery';
    if (input.recoveryCode) {
      method = 'recovery';
      if (!(await this.useRecoveryCode(admin.id, input.recoveryCode))) return this.rejectSecondFactor(admin, ctx, 'recovery');
    } else {
      method = 'totp';
      if (!admin.totpSecretEnc || !(await this.acceptTotp(admin, input.code ?? ''))) {
        return this.rejectSecondFactor(admin, ctx, 'totp');
      }
    }
    await this.consume(ch.id);
    await this.prisma.adminUser.update({ where: { id: admin.id }, data: { failedLoginCount: 0, lockedUntil: null } });
    if (method === 'recovery') {
      const left = await this.prisma.adminRecoveryCode.count({ where: { adminUserId: admin.id, usedAt: null } });
      await this.audit.record({ action: 'admin.recovery_code_used', result: 'SUCCESS', adminId: admin.id, ctx, metadata: { remaining: left } });
    }
    return { ...(await this.openSession(admin, ctx, method)), recoveryCodesLeft: method === 'recovery'
      ? await this.prisma.adminRecoveryCode.count({ where: { adminUserId: admin.id, usedAt: null } })
      : undefined };
  }

  private async rejectSecondFactor(admin: AdminUser, ctx: RequestContext, method: string): Promise<never> {
    await this.registerFailure(admin, ctx, 'admin.2fa_verify', { method });
    throw fail('INVALID_CODE', 'That code is not correct or has already been used.');
  }

  /** Returns true when the code is valid AND newer than any code accepted before (no replay). */
  private async acceptTotp(admin: AdminUser, code: string): Promise<boolean> {
    if (!admin.totpSecretEnc) return false;
    const step = this.checkCode(decryptSecret(admin.totpSecretEnc, this.key), code);
    if (step === null) return false;
    // Atomic compare-and-set: two concurrent requests with the same code cannot both pass.
    const claimed = await this.prisma.adminUser.updateMany({
      where: { id: admin.id, OR: [{ totpLastStep: null }, { totpLastStep: { lt: step } }] },
      data: { totpLastStep: step },
    });
    return claimed.count === 1;
  }

  /**
   * The 30-second time step a valid code belongs to, or null. The current step and one either side
   * are accepted (small clock drift); the matched step is what replay protection records.
   */
  private checkCode(secret: string, code: string): number | null {
    const given = code.trim();
    if (!/^\d{6}$/.test(given)) return null;
    const now = Math.floor(Date.now() / 1000);
    let matched: number | null = null;
    // Check every candidate (no early exit) so timing does not reveal which step matched.
    for (const offset of [-TOTP_TOLERANCE_SECONDS, 0, TOTP_TOLERANCE_SECONDS]) {
      const epoch = now + offset;
      const expected = generateSync({ secret, epoch });
      if (expected.length === given.length && timingSafeEqual(Buffer.from(expected), Buffer.from(given))) {
        matched = Math.floor(epoch / 30);
      }
    }
    return matched;
  }

  private async useRecoveryCode(adminId: string, code: string): Promise<boolean> {
    const used = await this.prisma.adminRecoveryCode.updateMany({
      where: { adminUserId: adminId, codeHash: hashRecoveryCode(code, this.key), usedAt: null },
      data: { usedAt: new Date() },
    });
    return used.count === 1;
  }

  /** Counts a try against the challenge; too many ends it so the password must be re-entered. */
  private async bumpAttempts(id: string, attempts: number, adminId: string, action: string, ctx: RequestContext) {
    if (attempts + 1 >= MAX_CHALLENGE_ATTEMPTS) {
      await this.prisma.adminAuthChallenge.update({ where: { id }, data: { consumedAt: new Date(), attempts: { increment: 1 } } });
      await this.audit.record({ action, result: 'DENIED', adminId, ctx, metadata: { reason: 'too_many_attempts' } });
      throw fail('CHALLENGE_INVALID', 'Too many incorrect codes. Please sign in again.', HttpStatus.TOO_MANY_REQUESTS);
    }
    await this.prisma.adminAuthChallenge.update({ where: { id }, data: { attempts: { increment: 1 } } });
  }

  private async registerFailure(admin: AdminUser, ctx: RequestContext, action: string, extra: Record<string, string> = {}) {
    const next = admin.failedLoginCount + 1;
    const lock = next >= MAX_LOGIN_FAILURES;
    await this.prisma.adminUser.update({
      where: { id: admin.id },
      data: { failedLoginCount: lock ? 0 : next, lockedUntil: lock ? new Date(Date.now() + LOCK_MINUTES * 60_000) : undefined },
    });
    await this.audit.record({ action, result: 'FAILURE', adminId: admin.id, ctx, metadata: { ...extra, locked: lock } });
  }

  private consume(id: string) {
    return this.prisma.adminAuthChallenge.update({ where: { id }, data: { consumedAt: new Date() } });
  }

  // ───────────── sessions ─────────────

  private async openSession(admin: AdminUser, ctx: RequestContext, via: string) {
    await this.prisma.adminUser.update({ where: { id: admin.id }, data: { lastLoginAt: new Date() } });
    await this.audit.record({ action: 'admin.login', result: 'SUCCESS', adminId: admin.id, ctx, metadata: { via } });
    const familyId = randomUUID();
    const absolute = new Date(Date.now() + this.config.get('ADMIN_SESSION_MAX_HOURS', { infer: true }) * 3_600_000);
    const tokens = await this.issue(admin, familyId, Math.floor(Date.now() / 1000), absolute, ctx);
    return { admin: summary(admin), tokens };
  }

  private async issue(admin: AdminUser, familyId: string, authAt: number, absolute: Date, ctx: RequestContext): Promise<SessionTokens> {
    const payload: JwtPayload = { sub: admin.id, email: admin.email, type: 'admin', mfa: true, sid: familyId, authAt };
    const accessTtl = this.config.get('ADMIN_ACCESS_TTL', { infer: true });
    const accessToken = await this.jwt.signAsync(payload, {
      secret: this.config.get('JWT_ACCESS_SECRET', { infer: true }),
      expiresIn: accessTtl as JwtSignOptions['expiresIn'],
    });
    const idleMs = this.config.get('ADMIN_IDLE_TIMEOUT_MINUTES', { infer: true }) * 60_000;
    const expiresAt = new Date(Math.min(Date.now() + idleMs, absolute.getTime()));
    const refreshToken = await this.jwt.signAsync(payload, {
      secret: this.config.get('JWT_REFRESH_SECRET', { infer: true }),
      expiresIn: Math.max(Math.floor((expiresAt.getTime() - Date.now()) / 1000), 1),
      jwtid: randomUUID(),
    });
    await this.prisma.refreshToken.create({
      data: {
        tokenHash: sha256(refreshToken),
        adminUserId: admin.id,
        familyId,
        expiresAt,
        absoluteExpiresAt: absolute,
        lastUsedAt: new Date(),
        userAgent: ctx.userAgent,
        ip: ctx.ip,
      },
    });
    return { accessToken, refreshToken, expiresIn: ttlSeconds(accessTtl) };
  }

  /** Rotates the refresh token. Presenting an already-rotated token revokes the whole session. */
  async refresh(refreshToken: string, ctx: RequestContext) {
    let payload: JwtPayload;
    try {
      payload = await this.jwt.verifyAsync<JwtPayload>(refreshToken, {
        secret: this.config.get('JWT_REFRESH_SECRET', { infer: true }),
      });
    } catch {
      throw fail('SESSION_ENDED', 'Your session has ended. Please sign in again.');
    }
    if (payload.type !== 'admin' || !payload.sid) throw fail('SESSION_ENDED', 'Your session has ended. Please sign in again.');
    const stored = await this.prisma.refreshToken.findUnique({ where: { tokenHash: sha256(refreshToken) } });
    if (!stored || !stored.adminUserId || stored.expiresAt <= new Date() || (stored.absoluteExpiresAt && stored.absoluteExpiresAt <= new Date())) {
      throw fail('SESSION_ENDED', 'Your session has ended. Please sign in again.');
    }
    if (stored.revokedAt) {
      if (stored.familyId) await this.revokeFamily(stored.familyId);
      await this.audit.record({ action: 'admin.refresh_reuse', result: 'DENIED', adminId: stored.adminUserId, ctx });
      throw fail('SESSION_ENDED', 'Your session has ended. Please sign in again.');
    }
    const admin = await this.prisma.adminUser.findUnique({ where: { id: stored.adminUserId } });
    if (!admin || !admin.isActive || !admin.totpEnabledAt || (admin.sessionsRevokedAt && (payload.iat ?? 0) * 1000 < admin.sessionsRevokedAt.getTime())) {
      throw fail('SESSION_ENDED', 'Your session has ended. Please sign in again.');
    }
    // Compare-and-set so two simultaneous refreshes cannot both succeed.
    const claimed = await this.prisma.refreshToken.updateMany({ where: { id: stored.id, revokedAt: null }, data: { revokedAt: new Date() } });
    if (claimed.count !== 1) throw fail('SESSION_ENDED', 'Your session has ended. Please sign in again.');
    const tokens = await this.issue(admin, stored.familyId ?? payload.sid, payload.authAt ?? 0, stored.absoluteExpiresAt ?? new Date(Date.now() + 3_600_000), ctx);
    return { admin: summary(admin), tokens };
  }

  async logout(refreshToken: string | undefined, ctx: RequestContext): Promise<void> {
    if (!refreshToken) return;
    const stored = await this.prisma.refreshToken.findUnique({ where: { tokenHash: sha256(refreshToken) } });
    if (stored?.familyId) await this.revokeFamily(stored.familyId);
    if (stored?.adminUserId) await this.audit.record({ action: 'admin.logout', result: 'SUCCESS', adminId: stored.adminUserId, ctx });
  }

  revokeFamily(familyId: string) {
    return this.prisma.refreshToken.updateMany({ where: { familyId, revokedAt: null }, data: { revokedAt: new Date() } });
  }

  /** Ends every session of an admin immediately (access tokens too, via sessionsRevokedAt). */
  async revokeAllSessions(adminId: string, exceptFamily?: string) {
    await this.prisma.refreshToken.updateMany({
      where: { adminUserId: adminId, revokedAt: null, ...(exceptFamily ? { NOT: { familyId: exceptFamily } } : {}) },
      data: { revokedAt: new Date() },
    });
    if (!exceptFamily) await this.prisma.adminUser.update({ where: { id: adminId }, data: { sessionsRevokedAt: new Date() } });
  }

  async listSessions(adminId: string, currentSid: string | null) {
    const rows = await this.prisma.refreshToken.findMany({
      where: { adminUserId: adminId, revokedAt: null, expiresAt: { gt: new Date() }, familyId: { not: null } },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map((r) => ({
      id: r.familyId!,
      current: r.familyId === currentSid,
      ip: r.ip,
      userAgent: r.userAgent,
      lastUsedAt: r.lastUsedAt,
      signedInAt: r.createdAt,
      expiresAt: r.absoluteExpiresAt ?? r.expiresAt,
    }));
  }

  async revokeOwnSession(adminId: string, familyId: string, ctx: RequestContext) {
    const owns = await this.prisma.refreshToken.count({ where: { adminUserId: adminId, familyId } });
    if (!owns) throw fail('NOT_FOUND', 'Session not found.', HttpStatus.NOT_FOUND);
    await this.revokeFamily(familyId);
    await this.audit.record({ action: 'admin.session_revoked', result: 'SUCCESS', adminId, ctx });
  }

  // ───────────── profile & re-authentication ─────────────

  async me(adminId: string) {
    const admin = await this.prisma.adminUser.findUniqueOrThrow({ where: { id: adminId } });
    const recoveryLeft = await this.prisma.adminRecoveryCode.count({ where: { adminUserId: adminId, usedAt: null } });
    return { ...summary(admin), recoveryCodesLeft: recoveryLeft, lastLoginAt: admin.lastLoginAt };
  }

  /** Throws unless the admin entered password + code within FRESH_AUTH_MINUTES. */
  assertFresh(user: JwtPayload): void {
    const age = Date.now() / 1000 - (user.authAt ?? 0);
    if (age > FRESH_AUTH_MINUTES * 60) {
      throw new ForbiddenException({ code: 'REAUTH_REQUIRED', message: 'Please confirm your password and a fresh authenticator code first.' });
    }
  }

  /** Password + a code proves presence now; returns a new session pair marked as freshly authenticated. */
  async reauthenticate(
    adminId: string,
    sid: string | null,
    input: { password: string; code?: string; recoveryCode?: string },
    ctx: RequestContext,
  ) {
    const admin = await this.checkPasswordAndSecondFactor(adminId, input, ctx, 'admin.reauth');
    if (sid) await this.revokeFamily(sid);
    const family = sid ?? randomUUID();
    const absolute = new Date(Date.now() + this.config.get('ADMIN_SESSION_MAX_HOURS', { infer: true }) * 3_600_000);
    return { admin: summary(admin), tokens: await this.issue(admin, family, Math.floor(Date.now() / 1000), absolute, ctx) };
  }

  private async checkPasswordAndSecondFactor(
    adminId: string,
    input: { password: string; code?: string; recoveryCode?: string },
    ctx: RequestContext,
    action: string,
  ): Promise<AdminUser> {
    const admin = await this.prisma.adminUser.findUniqueOrThrow({ where: { id: adminId } });
    if (admin.lockedUntil && admin.lockedUntil > new Date()) {
      throw fail('ACCOUNT_LOCKED', 'Too many failed attempts. Try again in a few minutes.', HttpStatus.TOO_MANY_REQUESTS);
    }
    const passwordOk = await bcrypt.compare(input.password, admin.passwordHash);
    const second = input.recoveryCode
      ? await this.useRecoveryCode(admin.id, input.recoveryCode)
      : await this.acceptTotp(admin, input.code ?? '');
    if (!passwordOk || !second) {
      await this.registerFailure(admin, ctx, action);
      throw fail('INVALID_CREDENTIALS', 'Your password or code is not correct.', HttpStatus.FORBIDDEN);
    }
    await this.audit.record({ action, result: 'SUCCESS', adminId, ctx });
    return admin;
  }

  // ───────────── password ─────────────

  async changePassword(
    adminId: string,
    sid: string | null,
    input: { currentPassword: string; newPassword: string },
    ctx: RequestContext,
  ) {
    const admin = await this.prisma.adminUser.findUniqueOrThrow({ where: { id: adminId } });
    if (!(await bcrypt.compare(input.currentPassword, admin.passwordHash))) {
      await this.registerFailure(admin, ctx, 'admin.password_change');
      throw fail('INVALID_CREDENTIALS', 'Your current password is not correct.', HttpStatus.FORBIDDEN);
    }
    await this.setPassword(adminId, input.newPassword);
    // Every other session ends; this one continues.
    await this.revokeAllSessions(adminId, sid ?? undefined);
    await this.audit.record({ action: 'admin.password_change', result: 'SUCCESS', adminId, ctx });
    await this.notify(admin, 'Your administrator password was changed.');
  }

  async setPassword(adminId: string, password: string) {
    await this.prisma.adminUser.update({
      where: { id: adminId },
      data: { passwordHash: await bcrypt.hash(password, BCRYPT_ROUNDS), passwordChangedAt: new Date(), failedLoginCount: 0, lockedUntil: null },
    });
  }

  async forgotPassword(email: string, ctx: RequestContext): Promise<void> {
    const admin = await this.prisma.adminUser.findUnique({ where: { email } });
    // Same response whether or not the account exists; at most 3 e-mails an hour per account.
    if (!admin || !admin.isActive) return;
    const recent = await this.prisma.adminPasswordReset.count({ where: { adminUserId: admin.id, createdAt: { gt: new Date(Date.now() - 3_600_000) } } });
    if (recent >= 3) return;
    const token = newToken();
    await this.prisma.$transaction(async (tx) => {
      await tx.adminPasswordReset.updateMany({ where: { adminUserId: admin.id, usedAt: null }, data: { usedAt: new Date() } });
      await tx.adminPasswordReset.create({
        data: {
          adminUserId: admin.id,
          tokenHash: sha256(token),
          expiresAt: new Date(Date.now() + this.config.get('ADMIN_RESET_TTL_MINUTES', { infer: true }) * 60_000),
        },
      });
      await this.mail.enqueue(tx, {
        orderId: null,
        template: 'admin_password_reset',
        to: admin.email,
        payload: { orderNumber: '', customerName: admin.name, orderUrl: this.mail.siteUrl('/admin/login'), ctaUrl: this.mail.siteUrl(`/admin/reset-password?token=${token}`) },
      });
    });
    await this.audit.record({ action: 'admin.password_reset_requested', result: 'SUCCESS', adminId: admin.id, ctx });
  }

  /** Sets a new password. Two-factor authentication is NOT touched: it is still required to sign in. */
  async resetPassword(token: string, password: string, ctx: RequestContext): Promise<void> {
    const row = await this.prisma.adminPasswordReset.findUnique({ where: { tokenHash: sha256(token) }, include: { adminUser: true } });
    if (!row || row.usedAt || row.expiresAt <= new Date()) throw fail('RESET_INVALID', 'This reset link is invalid or has expired.', HttpStatus.BAD_REQUEST);
    const claimed = await this.prisma.adminPasswordReset.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: new Date() } });
    if (claimed.count !== 1) throw fail('RESET_INVALID', 'This reset link is invalid or has expired.', HttpStatus.BAD_REQUEST);
    await this.setPassword(row.adminUserId, password);
    await this.revokeAllSessions(row.adminUserId);
    await this.audit.record({ action: 'admin.password_reset', result: 'SUCCESS', adminId: row.adminUserId, ctx });
    await this.notify(row.adminUser, 'Your administrator password was reset.');
  }

  // ───────────── recovery codes & replacing the authenticator ─────────────

  async regenerateRecoveryCodes(
    adminId: string,
    input: { password: string; code?: string; recoveryCode?: string },
    ctx: RequestContext,
  ) {
    const admin = await this.checkPasswordAndSecondFactor(adminId, input, ctx, 'admin.recovery_regenerate');
    const codes = generateRecoveryCodes();
    await this.prisma.$transaction([
      this.prisma.adminRecoveryCode.deleteMany({ where: { adminUserId: adminId } }),
      this.prisma.adminRecoveryCode.createMany({ data: codes.map((c) => ({ adminUserId: adminId, codeHash: hashRecoveryCode(c, this.key) })) }),
    ]);
    await this.notify(admin, 'Your recovery codes were regenerated. The previous codes no longer work.');
    return { recoveryCodes: codes };
  }

  /** Replacement authenticator: re-authenticate (password + current code or recovery code), then scan a new QR. */
  async replaceStart(adminId: string, input: { password: string; code?: string; recoveryCode?: string }, ctx: RequestContext) {
    const admin = await this.checkPasswordAndSecondFactor(adminId, input, ctx, 'admin.2fa_replace_start');
    return this.beginSecret(admin);
  }

  async replaceConfirm(adminId: string, sid: string | null, code: string, ctx: RequestContext) {
    const admin = await this.prisma.adminUser.findUniqueOrThrow({ where: { id: adminId } });
    if (!admin.totpPendingEnc) throw fail('NO_PENDING_SECRET', 'Start the replacement first.', HttpStatus.BAD_REQUEST);
    const step = this.checkCode(decryptSecret(admin.totpPendingEnc, this.key), code);
    if (step === null) {
      await this.audit.record({ action: 'admin.2fa_replace', result: 'FAILURE', adminId, ctx });
      throw fail('INVALID_CODE', 'That code is not correct.', HttpStatus.BAD_REQUEST);
    }
    const recoveryCodes = generateRecoveryCodes();
    await this.prisma.$transaction(async (tx) => {
      await tx.adminUser.update({
        where: { id: adminId },
        // The old secret is gone for good once the new one is confirmed.
        data: { totpSecretEnc: admin.totpPendingEnc, totpPendingEnc: null, totpEnabledAt: new Date(), totpLastStep: step },
      });
      await tx.adminRecoveryCode.deleteMany({ where: { adminUserId: adminId } });
      await tx.adminRecoveryCode.createMany({ data: recoveryCodes.map((c) => ({ adminUserId: adminId, codeHash: hashRecoveryCode(c, this.key) })) });
    });
    await this.revokeAllSessions(adminId, sid ?? undefined);
    await this.audit.record({ action: 'admin.2fa_replace', result: 'SUCCESS', adminId, ctx });
    await this.notify(admin, 'Your authenticator app was replaced. Other sessions were signed out.');
    return { recoveryCodes };
  }

  /** E-mail notice of a security change; failures to queue never block the change itself. */
  async notify(admin: Pick<AdminUser, 'email' | 'name'>, reason: string) {
    try {
      await this.mail.enqueue(this.prisma, {
        orderId: null,
        template: 'admin_security_notice',
        to: admin.email,
        payload: { orderNumber: '', customerName: admin.name, reason, orderUrl: this.mail.siteUrl('/admin/login'), ctaUrl: this.mail.siteUrl('/admin/login') },
      });
    } catch {
      /* the audit log already holds the event */
    }
  }

}

