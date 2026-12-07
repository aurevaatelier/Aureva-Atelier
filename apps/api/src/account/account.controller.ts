import { Body, Controller, Get, HttpCode, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { changePasswordSchema, updateProfileSchema, type UpdateProfileInput } from '@aureva/shared';
import type { Request } from 'express';
import type { JwtPayload } from '../auth/jwt.strategy';
import { rl } from '../common/rate-limit';
import { CustomerGuard } from '../common/guards/customer.guard';
import { AuthService } from '../auth/auth.service';
import { CheckoutService } from '../checkout/checkout.service';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { PrismaService } from '../prisma/prisma.service';

type UserRequest = Request & { user: JwtPayload };

@UseGuards(CustomerGuard)
@Controller('account')
export class AccountController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly checkout: CheckoutService,
    private readonly auth: AuthService,
  ) {}

  @Get('me')
  async me(@Req() req: UserRequest) {
    return this.profile(req.user.sub);
  }

  @Patch('me')
  async updateMe(
    @Req() req: UserRequest,
    @Body(new ZodValidationPipe(updateProfileSchema)) body: UpdateProfileInput,
  ) {
    await this.auth.updateProfile(req.user.sub, body);
    return this.profile(req.user.sub);
  }

  /** Verifies the current password, then signs out every other session and keeps this one. */
  @Post('change-password')
  @HttpCode(200)
  @Throttle({ default: { limit: rl(5), ttl: 60_000 } })
  changePassword(
    @Req() req: UserRequest,
    @Body(new ZodValidationPipe(changePasswordSchema))
    body: { currentPassword: string; newPassword: string },
  ) {
    return this.auth.changePassword(req.user.sub, body.currentPassword, body.newPassword);
  }

  /** E-mails a new verification link to the account's own address (never one from the request). */
  @Post('verify-email/resend')
  @HttpCode(200)
  @Throttle({ default: { limit: rl(3), ttl: 60_000 } })
  async resendVerification(@Req() req: UserRequest) {
    await this.auth.sendVerification(req.user.sub);
    return { ok: true };
  }

  /**
   * Adds guest orders placed with the account's verified address (e.g. on another device since
   * signing in). Idempotent; a no-op for unverified accounts.
   */
  @Post('orders/link-guest')
  @HttpCode(200)
  @Throttle({ default: { limit: rl(10), ttl: 60_000 } })
  linkGuestOrders(@Req() req: UserRequest) {
    return this.auth.linkGuestOrders(req.user.sub);
  }

  @Get('orders')
  async orders(@Req() req: UserRequest) {
    return { items: await this.checkout.listOrders(req.user.sub) };
  }

  private async profile(id: string) {
    const u = await this.prisma.user.findUniqueOrThrow({
      where: { id },
      select: {
        id: true,
        email: true,
        name: true,
        phone: true,
        createdAt: true,
        emailVerifiedAt: true,
      },
    });
    const { emailVerifiedAt, ...rest } = u;
    return { ...rest, createdAt: u.createdAt.toISOString(), emailVerified: !!emailVerifiedAt };
  }
}
