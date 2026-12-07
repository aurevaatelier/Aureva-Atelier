import { Logger, Module } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import type { Env } from '../config/env';
import { NotificationsModule } from '../notifications/notifications.module';
import { PrismaService } from '../prisma/prisma.service';
import { AdminGuard } from '../admin/admin.guard';
import { AdminAuthController } from './admin-auth.controller';
import { AdminAuthService } from './admin-auth.service';
import { AdminManagementController } from './admin-management.controller';
import { AdminManagementService } from './admin-management.service';
import { SecurityAuditService } from './security-audit.service';

/** Emails that must never exist as administrators in production (development/demo leftovers). */
const KNOWN_DEMO_ADMINS = ['admin@example.com', 'admin@aureva.test', 'e2e.admin@example.com', 'demo@aureva.com'];

@Module({
  imports: [JwtModule.register({}), NotificationsModule],
  controllers: [AdminAuthController, AdminManagementController],
  providers: [AdminAuthService, AdminManagementService, SecurityAuditService, AdminGuard],
  exports: [AdminAuthService, SecurityAuditService],
})
export class AdminAuthModule implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  /** Refuses to boot in production while a known demo administrator exists. */
  async onModuleInit() {
    if (this.config.get('NODE_ENV', { infer: true }) !== 'production') return;
    const found = await this.prisma.adminUser.findMany({ where: { email: { in: KNOWN_DEMO_ADMINS } }, select: { email: true } });
    if (found.length) {
      throw new Error(`Refusing to start: demo administrator account(s) exist in production (${found.map((f) => f.email).join(', ')}). Remove them.`);
    }
    new Logger('AdminAuth').log('No demo administrators found.');
  }
}
