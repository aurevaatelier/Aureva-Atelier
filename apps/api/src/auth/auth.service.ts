import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  HttpStatus,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { Prisma } from '@prisma/client';
import type {
  AuthConfig,
  AuthTokens,
  LoginInput,
  RegisterInput,
  UpdateProfileInput,
} from '@aureva/shared';
import { BusinessError } from '../common/errors';
import type { Env } from '../config/env';
import { NotificationService } from '../notifications/notification.service';
import { PrismaService } from '../prisma/prisma.service';
import type { JwtPayload } from './jwt.strategy';

const BCRYPT_ROUNDS = 12;
const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService<Env, true>,
    private readonly mail: NotificationService,
  ) {}

  async register(input: RegisterInput) {
    const exists = await this.prisma.user.findUnique({ where: { email: input.email } });
    if (exists) throw new ConflictException('An account with this email already exists');

    const user = await this.prisma.user.create({
      data: {
        email: input.email,
        name: input.name,
        phone: input.phone,
        passwordHash: await bcrypt.hash(input.password, BCRYPT_ROUNDS),
      },
      select: { id: true, email: true, name: true },
    });
    return { user, tokens: await this.issueTokens(user.id, user.email, 'user') };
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
    return {
      user: { id: user.id, email: user.email, name: user.name },
      tokens: await this.issueTokens(user.id, user.email, 'user'),
    };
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
    return { passwordResetEmail: this.mail.emailEnabled };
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
      await tx.user.update({ where: { id: row.userId }, data: { passwordHash } });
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
