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

  @Get('orders')
  async orders(@Req() req: UserRequest) {
    return { items: await this.checkout.listOrders(req.user.sub) };
  }

  private async profile(id: string) {
    const u = await this.prisma.user.findUniqueOrThrow({
      where: { id },
      select: { id: true, email: true, name: true, phone: true, createdAt: true },
    });
    return { ...u, createdAt: u.createdAt.toISOString() };
  }
}
