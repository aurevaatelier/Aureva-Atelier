import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { AdminRole } from '@prisma/client';
import { Can, AdminGuard } from '../admin/admin.guard';
import type { AdminRequest } from '../admin/admin.guard';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { rl } from '../common/rate-limit';
import { AdminAuthService } from './admin-auth.service';
import { AdminManagementService } from './admin-management.service';
import { auditQuerySchema, inviteSchema, updateAdminSchema } from './admin-auth.dto';
import { contextOf } from './security-audit.service';

/** Super Admin only. Every change needs a recent password + authenticator check (assertFresh). */
@UseGuards(AdminGuard)
@Throttle({ default: { limit: rl(60), ttl: 60_000 } })
@Controller('admin')
export class AdminManagementController {
  constructor(
    private readonly svc: AdminManagementService,
    private readonly auth: AdminAuthService,
  ) {}

  @Can('administrators.manage') @Get('administrators')
  list() {
    return this.svc.list();
  }

  @Can('administrators.manage') @Post('administrators/invitations') @HttpCode(201)
  invite(@Body(new ZodValidationPipe(inviteSchema)) body: { name: string; email: string; role: AdminRole }, @Req() req: AdminRequest) {
    this.auth.assertFresh(req.user);
    return this.svc.invite(req.admin.id, body, contextOf(req));
  }

  @Can('administrators.manage') @Post('administrators/invitations/:id/resend') @HttpCode(200)
  resend(@Param('id') id: string, @Req() req: AdminRequest) {
    this.auth.assertFresh(req.user);
    return this.svc.resend(req.admin.id, id, contextOf(req));
  }

  @Can('administrators.manage') @Delete('administrators/invitations/:id') @HttpCode(204)
  async cancel(@Param('id') id: string, @Req() req: AdminRequest) {
    this.auth.assertFresh(req.user);
    await this.svc.cancel(req.admin.id, id, contextOf(req));
  }

  @Can('administrators.manage') @Patch('administrators/:id') @HttpCode(200)
  async update(@Param('id') id: string, @Body(new ZodValidationPipe(updateAdminSchema)) body: { role?: AdminRole; isActive?: boolean }, @Req() req: AdminRequest) {
    this.auth.assertFresh(req.user);
    await this.svc.update(req.admin.id, id, body, contextOf(req));
    return { ok: true };
  }

  @Can('administrators.manage') @Post('administrators/:id/revoke-sessions') @HttpCode(200)
  async revoke(@Param('id') id: string, @Req() req: AdminRequest) {
    this.auth.assertFresh(req.user);
    await this.svc.revokeSessions(req.admin.id, id, contextOf(req));
    return { ok: true };
  }

  @Can('administrators.manage') @Post('administrators/:id/recovery') @HttpCode(200)
  async recovery(@Param('id') id: string, @Req() req: AdminRequest) {
    this.auth.assertFresh(req.user);
    await this.svc.startRecovery(req.admin.id, id, contextOf(req));
    return { ok: true };
  }

  @Can('administrators.manage') @Get('administrators/:id/activity')
  activity(@Param('id') id: string) {
    return this.svc.activity(id);
  }

  @Can('audit.read') @Get('audit-logs')
  auditLog(@Query(new ZodValidationPipe(auditQuerySchema)) q: { action?: string; result?: string; page: number; pageSize: number }) {
    return this.svc.auditLog(q);
  }
}
