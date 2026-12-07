import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  HttpStatus,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { Prisma } from '@prisma/client';
import type {
  AuthConfig,
  AuthTokens,
  GuestOrderLinkResult,
  LoginInput,
  RegisterInput,
  UpdateProfileInput,
} from '@aureva/shared';
import { BusinessError } from '../common/errors';
import type { Env } from '../config/env';
import { NotificationService } from '../notifications/notification.service';
import { GuestOrderLinkingService } from '../orders/guest-order-linking.service';
import { PrismaService } from '../prisma/prisma.service';
import type { JwtPayload } from './jwt.strategy';

const BCRYPT_ROUNDS = 12;
const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');
/** E-mail verification links work once, for 24 hours. */
const VERIFY_TTL_MS = 24 * 3_600_000;
/** At most this many verification e-mails per account per hour. */
const VERIFY_SENDS_PER_HOUR = 3;

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService<Env, true>,
    private readonly mail: NotificationService,
    private readonly linking: GuestOrderLinkingService,
  ) {}

  /**
   * New accounts start unverified. A verification link is e-mailed straight away; guest orders
   * placed with this address are linked only after that link is opened, never on registration.
   */
  async register(input: RegisterInput) {
    const exists = await this.prisma.user.findUnique({ where: { email: input.email } });
    if (exists) throw new ConflictException('An account with this email already exists');

    const passwordHash = await bcrypt.hash(input.password, BCRYPT_ROUNDS);
    const user = await this.prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: { email: input.email, name: input.name, phone: input.phone, passwordHash },
        select: { id: true, email: true, name: true },
      });
      await this.queueVerification(tx, created);
      return created;
    });
    return {
      user,
      emailVerified: false,
      tokens: await this.issueTokens(user.id, user.email, 'user'),
    };
  }

  async adminLogin(input: LoginInput) {
    const admin = await this.prisma.adminUser.findUnique({ where: { email: input.email } });
    const ok =
      admin && admin.isActive && (await bcrypt.compare(input.password, admin.passwordHash));
    if (!admin || !ok) throw new UnauthorizedException('Invalid email or password');
    await this.prisma.adminUser.update({
      where: { id: admin.id },
      data: { lastLoginAt: new Date() },
    });
    return {
      admin: { id: admin.id, email: admin.email, name: admin.name, role: admin.role },
      tokens: await this.issueTokens(admin.id, admin.email, 'admin'),
    };
  }

  async login(input: LoginInput) {
    const user = await this.prisma.user.findUnique({ where: { email: input.email } });
    // Same error for unknown email and wrong password - no account enumeration.
    const ok =
      user && user.status === 'ACTIVE' && (await bcrypt.compare(input.password, user.passwordHash));
    if (!user || !ok) throw new UnauthorizedException('Invalid email or password');
    const tokens = await this.issueTokens(user.id, user.email, 'user');
    // Verified customers pick up guest orders placed since their last visit (any device).
    const linkedOrders = user.emailVerifiedAt ? await this.safeLink(user.id, 'login') : 0;
    return {
      user: { id: user.id, email: user.email, name: user.name },
      emailVerified: !!user.emailVerifiedAt,
      linkedOrders,
      tokens,
    };
  }

  // ───────────── e-mail verification ─────────────

  /**
   * Sends (another) verification link to the signed-in customer's own address. The address comes
   * from the database, never from the request. Quietly capped per hour; same answer either way.
   */
  async sendVerification(userId: string): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, name: true, status: true, emailVerifiedAt: true },
    });
    if (!user || user.status !== 'ACTIVE' || user.emailVerifiedAt) return;
    const recent = await this.prisma.emailVerificationToken.count({
      where: { userId: user.id, createdAt: { gt: new Date(Date.now() - 3_600_000) } },
    });
    if (recent >= VERIFY_SENDS_PER_HOUR) return;
    await this.prisma.$transaction((tx) => this.queueVerification(tx, user));
  }

  /**
   * Opens a verification link. Works signed in or not (the link may be opened on another device):
   * the token alone identifies the account. Single use, expiring, and only valid for the address
   * it was sent to. Afterwards, guest orders placed with that address are linked to the account.
   */
  async verifyEmail(token: string): Promise<GuestOrderLinkResult> {
    const invalid = () =>
      new BadRequestException(
        'This verification link is invalid or has expired. Please request a new one.',
      );
    const row = await this.prisma.emailVerificationToken.findUnique({
      where: { tokenHash: sha256(token) },
    });
    if (!row || row.usedAt || row.expiresAt <= new Date()) throw invalid();

    await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.emailVerificationToken.updateMany({
        where: { id: row.id, usedAt: null },
        data: { usedAt: new Date() },
      });
      if (claimed.count !== 1) throw invalid();
      const user = await tx.user.findUnique({
        where: { id: row.userId },
        select: { email: true, status: true, emailVerifiedAt: true },
      });
      // The link proves control of `row.email` only: if the account's address is different
      // (e.g. changed since), it verifies nothing.
      if (!user || user.status !== 'ACTIVE' || user.email !== row.email) throw invalid();
      if (!user.emailVerifiedAt) {
        await tx.user.update({ where: { id: row.userId }, data: { emailVerifiedAt: new Date() } });
      }
    });
    return { linkedOrders: await this.safeLink(row.userId, 'email_verified') };
  }

  /** Explicit sync for a signed-in customer (My Orders). No-op until the address is verified. */
  async linkGuestOrders(userId: string): Promise<GuestOrderLinkResult> {
    return { linkedOrders: await this.linking.linkForUser(userId, 'account') };
  }

  /** Linking must never block signing in or verifying: a failure is retried on the next login. */
  private async safeLink(userId: string, trigger: 'login' | 'email_verified'): Promise<number> {
    try {
      return await this.linking.linkForUser(userId, trigger);
    } catch (err) {
      this.logger.error(`guest-order linking failed for user ${userId}: ${String(err)}`);
      return 0;
    }
  }

  private async queueVerification(
    tx: Prisma.TransactionClient,
    user: { id: string; email: string; name: string },
  ): Promise<void> {
    const token = randomBytes(32).toString('base64url');
    // Only the newest link works.
    await tx.emailVerificationToken.updateMany({
      where: { userId: user.id, usedAt: null },
      data: { usedAt: new Date() },
    });
    await tx.emailVerificationToken.create({
      data: {
        userId: user.id,
        email: user.email,
        tokenHash: sha256(token),
        expiresAt: new Date(Date.now() + VERIFY_TTL_MS),
      },
    });
    await this.mail.enqueue(tx, {
      orderId: null,
      template: 'email_verification',
      to: user.email,
      payload: {
        orderNumber: '',
        customerName: user.name,
        orderUrl: `${this.mail.appUrl}/account/verify-email?token=${token}`,
      },
    });
  }

  // ───────────── profile & password ─────────────

  async updateProfile(userId: string, input: UpdateProfileInput): Promise<void> {
    try {
      await this.prisma.user.update({
        where: { id: userId },
        data: { name: input.name, phone: input.phone ?? null },
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictException('That mobile number is already linked to another account');
      }
      throw err;
    }
  }

  /**
   * Verifies the current password, stores the new hash, signs out every other session and returns
   * fresh tokens so the caller's own session continues.
   */
  async changePassword(userId: string, current: string, next: string) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (!(await bcrypt.compare(current, user.passwordHash))) {
      // 422, not 401: a 401 would make the browser try to refresh its session and sign the user out.
      throw new BusinessError(
        'WRONG_PASSWORD',
        'Your current password is incorrect.',
        undefined,
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
    const passwordHash = await bcrypt.hash(next, BCRYPT_ROUNDS);
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id: userId }, data: { passwordHash } }),
      // Delete (not "revoke"): a stale token from another device is then simply unknown, rather
      // than looking like token theft - which would also sign out this session.
      this.prisma.refreshToken.deleteMany({ where: { userId } }),
    ]);
    return { tokens: await this.issueTokens(user.id, user.email, 'user') };
  }

  // ───────────── password recovery ─────────────

  getConfig(): AuthConfig {
    const delivered = this.mail.emailEnabled;
    return { passwordResetEmail: delivered, emailVerification: delivered };
  }

  /**
   * Starts a reset. The response never depends on whether the address is registered. Only a SHA-256
   * hash of the token is stored; the token itself exists only in the e-mailed link.
   */
  async forgotPassword(email: string): Promise<void> {
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user || user.status !== 'ACTIVE') return;

    // Quietly cap how many links one account can be sent per hour.
    const recent = await this.prisma.passwordResetToken.count({
      where: { userId: user.id, createdAt: { gt: new Date(Date.now() - 3_600_000) } },
    });
    if (recent >= 3) return;

    const token = randomBytes(32).toString('base64url');
    const ttl = this.config.get('PASSWORD_RESET_TTL_MINUTES', { infer: true });
    await this.prisma.$transaction(async (tx) => {
      // Only the newest link works.
      await tx.passwordResetToken.updateMany({
        where: { userId: user.id, usedAt: null },
        data: { usedAt: new Date() },
      });
      await tx.passwordResetToken.create({
        data: {
          userId: user.id,
          tokenHash: sha256(token),
          expiresAt: new Date(Date.now() + ttl * 60_000),
        },
      });
      await this.mail.enqueue(tx, {
        orderId: null,
        template: 'password_reset',
        to: user.email,
        payload: {
          orderNumber: '',
          customerName: user.name,
          orderUrl: `${this.mail.appUrl}/account/reset-password?token=${token}`,
        },
      });
    });
  }

  async resetPassword(token: string, password: string): Promise<void> {
    const invalid = () =>
      new BadRequestException(
        'This reset link is invalid or has expired. Please request a new one.',
      );
    const row = await this.prisma.passwordResetToken.findUnique({
      where: { tokenHash: sha256(token) },
    });
    if (!row || row.usedAt || row.expiresAt <= new Date()) throw invalid();

    const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
    await this.prisma.$transaction(async (tx) => {
      // Single use: only the request that flips usedAt may proceed.
      const claimed = await tx.passwordResetToken.updateMany({
        where: { id: row.id, usedAt: null },
        data: { usedAt: new Date() },
      });
      if (claimed.count !== 1) throw invalid();
      const user = await tx.user.findUniqueOrThrow({
        where: { id: row.userId },
        select: { emailVerifiedAt: true },
      });
      await tx.user.update({
        where: { id: row.userId },
        // The reset link was e-mailed to the account's address, so using it proves control of
        // that inbox - the same proof a verification link gives.
        data: { passwordHash, emailVerifiedAt: user.emailVerifiedAt ?? new Date() },
      });
      await tx.refreshToken.deleteMany({ where: { userId: row.userId } });
    });
  }

  /** Rotation: the presented refresh token is revoked and a new pair is issued. */
  async refresh(refreshToken: string): Promise<AuthTokens> {
    let payload: JwtPayload;
    try {
      payload = await this.jwt.verifyAsync<JwtPayload>(refreshToken, {
        secret: this.config.get('JWT_REFRESH_SECRET', { infer: true }),
      });
    } catch {
      throw new UnauthorizedException('Invalid refresh token');
    }

    const stored = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: sha256(refreshToken) },
    });
    if (!stored || stored.expiresAt < new Date()) {
      throw new UnauthorizedException('Invalid refresh token');
    }
    if (stored.revokedAt) {
      // Reuse of a rotated token => assume theft, revoke every session for this user.
      await this.prisma.refreshToken.updateMany({
        where: { ...this.ownerWhere(payload), revokedAt: null },
        data: { revokedAt: new Date() },
      });
      throw new UnauthorizedException('Refresh token reuse detected');
    }
    await this.prisma.refreshToken.update({
      where: { id: stored.id },
      data: { revokedAt: new Date() },
    });
    return this.issueTokens(payload.sub, payload.email, payload.type);
  }

  async logout(refreshToken: string): Promise<void> {
    await this.prisma.refreshToken.updateMany({
      where: { tokenHash: sha256(refreshToken), revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  private ownerWhere(p: JwtPayload) {
    return p.type === 'admin' ? { adminUserId: p.sub } : { userId: p.sub };
  }

  private async issueTokens(
    subjectId: string,
    email: string,
    type: JwtPayload['type'],
  ): Promise<AuthTokens> {
    const payload: JwtPayload = { sub: subjectId, email, type };
    const accessToken = await this.jwt.signAsync(payload, {
      secret: this.config.get('JWT_ACCESS_SECRET', { infer: true }),
      expiresIn: this.config.get('JWT_ACCESS_TTL', { infer: true }),
    });
    // jti guarantees uniqueness even when two tokens are minted in the same second.
    const refreshToken = await this.jwt.signAsync(payload, {
      secret: this.config.get('JWT_REFRESH_SECRET', { infer: true }),
      expiresIn: this.config.get('JWT_REFRESH_TTL', { infer: true }),
      jwtid: randomUUID(),
    });
    const { exp } = this.jwt.decode(refreshToken) as { exp: number };
    await this.prisma.refreshToken.create({
      data: {
        tokenHash: sha256(refreshToken),
        ...(type === 'admin' ? { adminUserId: subjectId } : { userId: subjectId }),
        expiresAt: new Date(exp * 1000),
      },
    });
    return { accessToken, refreshToken };
  }
}
