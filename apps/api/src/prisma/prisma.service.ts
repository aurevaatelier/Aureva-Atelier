import { Injectable, Logger } from '@nestjs/common';
import type { OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

/**
 * Applies DATABASE_CONNECTION_LIMIT / DATABASE_POOL_TIMEOUT to the connection string. Managed
 * PostgreSQL plans cap connections, and a platform-provided DATABASE_URL cannot easily be edited,
 * so the pool size is configured separately. Parameters already in the URL win.
 */
export function withPoolSettings(url: string | undefined, env = process.env): string | undefined {
  if (!url) return url;
  try {
    const u = new URL(url);
    if (env.DATABASE_CONNECTION_LIMIT && !u.searchParams.has('connection_limit')) {
      u.searchParams.set('connection_limit', env.DATABASE_CONNECTION_LIMIT);
    }
    if (env.DATABASE_POOL_TIMEOUT && !u.searchParams.has('pool_timeout')) {
      u.searchParams.set('pool_timeout', env.DATABASE_POOL_TIMEOUT);
    }
    return u.toString();
  } catch {
    return url;
  }
}

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);

  constructor() {
    super({ datasources: { db: { url: withPoolSettings(process.env.DATABASE_URL) } } });
  }

  async onModuleInit(): Promise<void> {
    await this.$connect();
    this.logger.log('Connected to PostgreSQL');
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}
