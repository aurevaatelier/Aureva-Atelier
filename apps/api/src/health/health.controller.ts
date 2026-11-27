import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import type { HealthResponse } from '@aureva/shared';
import { Public } from '../common/decorators/public.decorator';
import { PrismaService } from '../prisma/prisma.service';

@Controller('health')
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  @Public()
  @SkipThrottle()
  @Get()
  async check(): Promise<HealthResponse> {
    let database: HealthResponse['database'] = 'up';
    try {
      await this.prisma.$queryRaw`SELECT 1`;
    } catch {
      database = 'down';
    }
    const body: HealthResponse = {
      status: database === 'up' ? 'ok' : 'error',
      version: process.env.npm_package_version ?? '0.1.0',
      uptime: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
      database,
    };
    if (database === 'down') throw new ServiceUnavailableException(body);
    return body;
  }
}
