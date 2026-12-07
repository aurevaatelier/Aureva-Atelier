import { Body, Controller, Get, HttpCode, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { Throttle } from '@nestjs/throttler';
import {
  forgotPasswordSchema,
  resetPasswordSchema,
  loginSchema,
  refreshSchema,
  registerSchema,
  verifyEmailSchema,
  type LoginInput,
  type RegisterInput,
} from '@aureva/shared';
import { Public } from '../common/decorators/public.decorator';
import { rl } from '../common/rate-limit';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { AuthService } from './auth.service';
import type { RequestMeta } from './auth.service';

const metaOf = (req: Request): RequestMeta => ({
  ip: req.ip,
  userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : undefined,
});

// Credential endpoints get a much tighter limit than the global default.
const AUTH_THROTTLE = { default: { limit: rl(10), ttl: 60_000 } };

@Public()
@Throttle(AUTH_THROTTLE)
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('register')
  register(@Body(new ZodValidationPipe(registerSchema)) body: RegisterInput) {
    return this.auth.register(body);
  }

  @Post('login')
  @HttpCode(200)
  login(@Body(new ZodValidationPipe(loginSchema)) body: LoginInput, @Req() req: Request) {
    return this.auth.login(body, metaOf(req));
  }

  @Post('refresh')
  @HttpCode(200)
  refresh(@Body(new ZodValidationPipe(refreshSchema)) body: { refreshToken: string }) {
    return this.auth.refresh(body.refreshToken);
  }

  @Post('logout')
  @HttpCode(204)
  async logout(@Body(new ZodValidationPipe(refreshSchema)) body: { refreshToken: string }) {
    await this.auth.logout(body.refreshToken);
  }

  /** Whether password-reset e-mail can actually be delivered on this deployment. */
  @Get('config')
  config() {
    return this.auth.getConfig();
  }

  /**
   * Always answers the same way, whether or not the address belongs to an account, so it cannot be
   * used to discover who is registered.
   */
  @Post('forgot-password')
  @HttpCode(200)
  @Throttle({ default: { limit: rl(5), ttl: 60_000 } })
  async forgotPassword(@Body(new ZodValidationPipe(forgotPasswordSchema)) body: { email: string }) {
    await this.auth.forgotPassword(body.email);
    return { ok: true };
  }

  @Post('reset-password')
  @HttpCode(200)
  @Throttle({ default: { limit: rl(10), ttl: 60_000 } })
  async resetPassword(
    @Body(new ZodValidationPipe(resetPasswordSchema)) body: { token: string; password: string },
  ) {
    await this.auth.resetPassword(body.token, body.password);
    return { ok: true };
  }

  /**
   * Opens an e-mail verification link (signed in or not - the token identifies the account), then
   * links that address's guest orders to the account.
   */
  @Post('verify-email')
  @HttpCode(200)
  @Throttle({ default: { limit: rl(10), ttl: 60_000 } })
  verifyEmail(@Body(new ZodValidationPipe(verifyEmailSchema)) body: { token: string }) {
    return this.auth.verifyEmail(body.token);
  }
}
