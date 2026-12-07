import { Body, Controller, Delete, Get, HttpCode, Param, Post, Query, Req, Res, UnauthorizedException, UseGuards } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { AdminAny, AdminGuard } from '../admin/admin.guard';
import type { AdminRequest } from '../admin/admin.guard';
import { Public } from '../common/decorators/public.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { rl } from '../common/rate-limit';
import type { Env } from '../config/env';
import { AdminAuthService } from './admin-auth.service';
import type { SessionTokens } from './admin-auth.service';
import { AdminManagementService } from './admin-management.service';
import {
  acceptInvitationSchema, adminLoginSchema, challengeSchema, changePasswordSchema, enrollConfirmSchema,
  forgotSchema, reauthSchema, replaceConfirmSchema, resetSchema, tokenQuerySchema, verifySchema,
} from './admin-auth.dto';
import { REFRESH_COOKIE, assertCsrf, clearSessionCookies, readCookie, setSessionCookies } from './admin-session-cookie';
import { contextOf } from './security-audit.service';

// Credential-style endpoints: tight per-IP limits (the account itself also locks after repeated failures).
const CREDENTIAL = { default: { limit: rl(10), ttl: 60_000 } };
const CODE_ENTRY = { default: { limit: rl(10), ttl: 60_000 } };

@Controller('admin-auth')
export class AdminAuthController {
  constructor(
    private readonly auth: AdminAuthService,
    private readonly management: AdminManagementService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  /** Cookie out, access token in the body. The refresh token never appears in a response body. */
  private session(res: Response, result: { admin: unknown; tokens: SessionTokens; [k: string]: unknown }) {
    const { tokens, ...rest } = result;
    const maxAge = this.config.get('ADMIN_SESSION_MAX_HOURS', { infer: true }) * 3_600_000;
    setSessionCookies(res, this.config, tokens.refreshToken, maxAge);
    return { ...rest, accessToken: tokens.accessToken, expiresIn: tokens.expiresIn };
  }

  // ───────────── sign-in ─────────────

  @Public() @Throttle(CREDENTIAL) @Post('login') @HttpCode(200)
  login(@Body(new ZodValidationPipe(adminLoginSchema)) body: { email: string; password: string }, @Req() req: Request) {
    return this.auth.login(body.email, body.password, contextOf(req));
  }

  @Public() @Throttle(CODE_ENTRY) @Post('2fa/enroll/start') @HttpCode(200)
  enrollStart(@Body(new ZodValidationPipe(challengeSchema)) body: { challengeToken: string }) {
    return this.auth.enrollStart(body.challengeToken);
  }

  @Public() @Throttle(CODE_ENTRY) @Post('2fa/enroll/confirm') @HttpCode(200)
  enrollConfirm(@Body(new ZodValidationPipe(enrollConfirmSchema)) body: { challengeToken: string; code: string }, @Req() req: Request) {
    return this.auth.enrollConfirm(body.challengeToken, body.code, contextOf(req));
  }

  @Public() @Throttle(CODE_ENTRY) @Post('2fa/enroll/complete') @HttpCode(200)
  async enrollComplete(@Body(new ZodValidationPipe(challengeSchema)) body: { challengeToken: string }, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return this.session(res, await this.auth.enrollComplete(body.challengeToken, contextOf(req)));
  }

  @Public() @Throttle(CODE_ENTRY) @Post('2fa/verify') @HttpCode(200)
  async verify(@Body(new ZodValidationPipe(verifySchema)) body: { challengeToken: string; code?: string; recoveryCode?: string }, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return this.session(res, await this.auth.verify(body.challengeToken, body, contextOf(req)));
  }

  // ───────────── session (cookie + CSRF) ─────────────

  @Public() @Throttle(CODE_ENTRY) @Post('refresh') @HttpCode(200)
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    assertCsrf(req, this.config);
    const token = readCookie(req, REFRESH_COOKIE);
    if (!token) throw new UnauthorizedException('No session');
    try {
      return this.session(res, await this.auth.refresh(token, contextOf(req)));
    } catch (e) {
      clearSessionCookies(res, this.config);
      throw e;
    }
  }

  @Public() @Post('logout') @HttpCode(204)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    assertCsrf(req, this.config);
    await this.auth.logout(readCookie(req, REFRESH_COOKIE), contextOf(req));
    clearSessionCookies(res, this.config);
  }

  // ───────────── password reset & invitations (public) ─────────────

  @Public() @Throttle({ default: { limit: rl(5), ttl: 60_000 } }) @Post('forgot-password') @HttpCode(200)
  async forgot(@Body(new ZodValidationPipe(forgotSchema)) body: { email: string }, @Req() req: Request) {
    await this.auth.forgotPassword(body.email, contextOf(req));
    return { ok: true };
  }

  @Public() @Throttle(CREDENTIAL) @Post('reset-password') @HttpCode(200)
  async reset(@Body(new ZodValidationPipe(resetSchema)) body: { token: string; password: string }, @Req() req: Request) {
    await this.auth.resetPassword(body.token, body.password, contextOf(req));
    return { ok: true };
  }

  @Public() @Throttle(CREDENTIAL) @Get('invitation')
  invitation(@Query(new ZodValidationPipe(tokenQuerySchema)) q: { token: string }) {
    return this.management.invitationInfo(q.token);
  }

  @Public() @Throttle(CREDENTIAL) @Post('invitation/accept') @HttpCode(200)
  accept(@Body(new ZodValidationPipe(acceptInvitationSchema)) body: { token: string; password: string }, @Req() req: Request) {
    return this.management.accept(body.token, body.password, contextOf(req));
  }

  // ───────────── signed-in admin: own account & security ─────────────

  @UseGuards(AdminGuard) @AdminAny() @Get('me')
  me(@Req() req: AdminRequest) {
    return this.auth.me(req.admin.id);
  }

  @UseGuards(AdminGuard) @AdminAny() @Throttle(CREDENTIAL) @Post('reauth') @HttpCode(200)
  async reauth(@Body(new ZodValidationPipe(reauthSchema)) body: { password: string; code?: string; recoveryCode?: string }, @Req() req: AdminRequest, @Res({ passthrough: true }) res: Response) {
    return this.session(res, await this.auth.reauthenticate(req.admin.id, req.admin.sessionId, body, contextOf(req)));
  }

  @UseGuards(AdminGuard) @AdminAny() @Get('sessions')
  sessions(@Req() req: AdminRequest) {
    return this.auth.listSessions(req.admin.id, req.admin.sessionId);
  }

  @UseGuards(AdminGuard) @AdminAny() @Delete('sessions/:id') @HttpCode(204)
  async revokeSession(@Param('id') id: string, @Req() req: AdminRequest) {
    await this.auth.revokeOwnSession(req.admin.id, id, contextOf(req));
  }

  @UseGuards(AdminGuard) @AdminAny() @Throttle(CREDENTIAL) @Post('password') @HttpCode(200)
  async password(@Body(new ZodValidationPipe(changePasswordSchema)) body: { currentPassword: string; newPassword: string }, @Req() req: AdminRequest) {
    this.auth.assertFresh(req.user);
    await this.auth.changePassword(req.admin.id, req.admin.sessionId, body, contextOf(req));
    return { ok: true };
  }

  @UseGuards(AdminGuard) @AdminAny() @Throttle(CREDENTIAL) @Post('recovery-codes') @HttpCode(200)
  recoveryCodes(@Body(new ZodValidationPipe(reauthSchema)) body: { password: string; code?: string; recoveryCode?: string }, @Req() req: AdminRequest) {
    return this.auth.regenerateRecoveryCodes(req.admin.id, body, contextOf(req));
  }

  @UseGuards(AdminGuard) @AdminAny() @Throttle(CREDENTIAL) @Post('2fa/replace/start') @HttpCode(200)
  replaceStart(@Body(new ZodValidationPipe(reauthSchema)) body: { password: string; code?: string; recoveryCode?: string }, @Req() req: AdminRequest) {
    return this.auth.replaceStart(req.admin.id, body, contextOf(req));
  }

  @UseGuards(AdminGuard) @AdminAny() @Throttle(CODE_ENTRY) @Post('2fa/replace/confirm') @HttpCode(200)
  replaceConfirm(@Body(new ZodValidationPipe(replaceConfirmSchema)) body: { code: string }, @Req() req: AdminRequest) {
    return this.auth.replaceConfirm(req.admin.id, req.admin.sessionId, body.code, contextOf(req));
  }
}
