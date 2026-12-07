import type { ExecutionContext } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import type { ClientRequest } from './common/http/client-ip';
import { LoggerModule } from 'nestjs-pino';
import { AccountModule } from './account/account.module';
import { AdminAuthModule } from './admin-auth/admin-auth.module';
import { AdminModule } from './admin/admin.module';
import { AuthModule } from './auth/auth.module';
import { JwtAuthGuard } from './auth/jwt-auth.guard';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { PrivateCacheInterceptor } from './common/interceptors/private-cache.interceptor';
import { validateEnv } from './config/env';
import type { Env } from './config/env';
import { CartModule } from './cart/cart.module';
import { WishlistModule } from './wishlist/wishlist.module';
import { HomepageModule } from './homepage/homepage.module';
import { ReviewsModule } from './reviews/reviews.module';
import { CatalogModule } from './catalog/catalog.module';
import { CheckoutModule } from './checkout/checkout.module';
import { DeliveryModule } from './delivery/delivery.module';
import { HealthModule } from './health/health.module';
import { MaintenanceModule } from './maintenance/maintenance.module';
import { NewsletterModule } from './newsletter/newsletter.module';
import { NotificationsModule } from './notifications/notifications.module';
import { OrdersModule } from './orders/orders.module';
import { PrismaModule } from './prisma/prisma.module';
import { scrubQuery, scrubUrl } from './common/redact';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      // Works from apps/api (npm workspace) and from the repo root.
      envFilePath: ['.env', '../../.env'],
      validate: validateEnv,
    }),
    LoggerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => {
        const isProd = config.get('NODE_ENV', { infer: true }) === 'production';
        return {
          pinoHttp: {
            level: config.get('LOG_LEVEL', { infer: true }),
            genReqId: (req, res) => {
              const incoming = req.headers['x-request-id'];
              const id = typeof incoming === 'string' && incoming ? incoming : randomUUID();
              res.setHeader('x-request-id', id);
              return id;
            },
            // Credentials never reach the logs: auth/cart headers are censored, and access tokens
            // in query strings (guest order links) are filtered. Request bodies are not logged.
            redact: {
              paths: [
                'req.headers.authorization',
                'req.headers.cookie',
                'req.headers["x-cart-token"]',
                'req.headers["x-proxy-secret"]',
                'res.headers["set-cookie"]',
              ],
              censor: '[Filtered]',
            },
            serializers: {
              req: (req: { url?: string; query?: Record<string, unknown> }) => ({
                ...req,
                url: req.url && scrubUrl(req.url),
                query: req.query && scrubQuery(req.query),
              }),
            },
            autoLogging: { ignore: (req) => /\/health(\/(live|ready))?$/.test(req.url ?? '') },
            transport: isProd
              ? undefined
              : { target: 'pino-pretty', options: { singleLine: true, colorize: true } },
          },
        };
      },
    }),
    ThrottlerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        // Server rendering reads for every visitor from one address, so it is not limited.
        skipIf: (context: ExecutionContext) =>
          !!context.switchToHttp().getRequest<ClientRequest>().storefrontServerRead,
        throttlers: [
          {
            ttl: config.get('THROTTLE_TTL_MS', { infer: true }),
            limit: config.get('THROTTLE_LIMIT', { infer: true }),
          },
        ],
      }),
    }),
    PrismaModule,
    NotificationsModule,
    HealthModule,
    AuthModule,
    AdminAuthModule,
    AdminModule,
    CatalogModule,
    CartModule,
    WishlistModule,
    CheckoutModule,
    OrdersModule,
    DeliveryModule,
    AccountModule,
    MaintenanceModule,
    NewsletterModule,
    HomepageModule,
    ReviewsModule,
  ],
  providers: [
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_INTERCEPTOR, useClass: PrivateCacheInterceptor },
  ],
})
export class AppModule {}
