import { Controller, Get, Logger, ServiceUnavailableException } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import type { HealthResponse } from '@aureva/shared';
import { Public } from '../common/decorators/public.decorator';
import { Sentry } from '../instrument';
import { PrismaService } from '../prisma/prisma.service';

const DB_TIMEOUT_MS = 3000;
const ALERT_EVERY_MS = 5 * 60_000;
/** Set by Render (or SOURCE_COMMIT elsewhere); lets the deploy pipeline confirm what is live. */
const COMMIT = (process.env.RENDER_GIT_COMMIT || process.env.SOURCE_COMMIT || '').slice(0, 12);

/**
 * Probes for the hosting platform and uptime monitors. Responses never contain hosts, connection
 * strings or error text - only up/down.
 *
 *   GET /health/live   the process is running (no dependencies; use for restarts)
 *   GET /health/ready  the API can serve traffic: database reachable (use for routing/deploys)
 *   GET /health        same as ready, with version/uptime (kept for existing clients)
 */
@Public()
@SkipThrottle()
@Controller('health')
export class HealthController {
  private readonly logger = new Logger(HealthController.name);
  private lastAlert = 0;

  constructor(private readonly prisma: PrismaService) {}

  @Get('live')
  live(): { status: 'ok' } {
    return { status: 'ok' };
  }

  @Get('ready')
  async ready(): Promise<{ status: 'ok'; checks: { database: 'up' } }> {
    const database = await this.database();
    if (database === 'down') {
      throw new ServiceUnavailableException({
        status: 'error',
        checks: { database },
        message: 'Not ready',
      });
    }
    return { status: 'ok', checks: { database } };
  }

  @Get()
  async check(): Promise<HealthResponse> {
    const database = await this.database();
    const body: HealthResponse = {
      status: database === 'up' ? 'ok' : 'error',
      version: process.env.npm_package_version ?? '0.1.0',
      uptime: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
      database,
      ...(COMMIT && { commit: COMMIT }),
    };
    if (database === 'down') throw new ServiceUnavailableException(body);
    return body;
  }

  private async database(): Promise<'up' | 'down'> {
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        this.prisma.$queryRaw`SELECT 1`,
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('database check timed out')), DB_TIMEOUT_MS);
        }),
      ]);
      return 'up';
    } catch (err) {
      this.logger.error(`Database health check failed: ${(err as Error).message}`);
      if (Date.now() - this.lastAlert > ALERT_EVERY_MS) {
        this.lastAlert = Date.now();
        Sentry.captureMessage('Database unreachable from health check', 'error');
      }
      return 'down';
    } finally {
      clearTimeout(timer);
    }
  }
}
