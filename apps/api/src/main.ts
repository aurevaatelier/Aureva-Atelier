// Monitoring first: it must load before the modules it instruments.
import { Sentry } from './instrument';
import 'reflect-metadata';
import { VersioningType } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { Logger } from 'nestjs-pino';
import type { Server } from 'node:http';
import { AppModule } from './app.module';
import { clientIp } from './common/http/client-ip';
import type { Env } from './config/env';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bufferLogs: true });
  const config = app.get(ConfigService<Env, true>);
  const logger = app.get(Logger);
  app.useLogger(logger);
  const isProd = config.get('NODE_ENV', { infer: true }) === 'production';

  // Behind a platform load balancer the client IP arrives in X-Forwarded-For. Trusting exactly the
  // configured number of hops makes rate limits per-client (not per-load-balancer) without letting
  // clients spoof their address.
  app.set('trust proxy', config.get('TRUST_PROXY_HOPS', { infer: true }));
  // Where hop counting is not enough (platform edge plus the storefront proxy), see client-ip.ts.
  app.use(
    clientIp({
      header: config.get('CLIENT_IP_HEADER', { infer: true }),
      secret: config.get('PROXY_SHARED_SECRET', { infer: true }),
    }),
  );

  // Security headers
  app.use(helmet());

  // CORS: explicit allow-list only
  const origins = config
    .get('CORS_ORIGINS', { infer: true })
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  app.enableCors({
    origin: origins,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-Id', 'X-Cart-Token', 'X-CSRF-Token'],
    exposedHeaders: ['X-Request-Id'],
    maxAge: 600,
  });

  // Routes are served at /<prefix>/v1/...
  const prefix = config.get('API_GLOBAL_PREFIX', { infer: true });
  app.setGlobalPrefix(prefix);
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
  // SIGTERM (deploys, scaling) closes the HTTP server and the database pool cleanly.
  app.enableShutdownHooks();

  // Interactive API docs at /<prefix>/docs. Never published in production.
  if (!isProd) {
    const doc = SwaggerModule.createDocument(
      app,
      new DocumentBuilder()
        .setTitle('Aureva Atelier API')
        .setDescription(
          'Checkout, orders, returns and admin order management. Amounts are integer paise.',
        )
        .setVersion('1')
        .addBearerAuth()
        .build(),
    );
    SwaggerModule.setup(`${prefix}/docs`, app, doc);
  }

  // Timeouts: abandon slow requests; keep idle connections open slightly longer than the load
  // balancer does (it closes them first, avoiding sporadic 502s on reused sockets).
  const server = app.getHttpServer() as Server;
  server.requestTimeout = config.get('REQUEST_TIMEOUT_MS', { infer: true });
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;

  const port = config.get('API_PORT', { infer: true });
  await app.listen(port, '0.0.0.0');
  logger.log(`API listening on port ${port} at /${prefix}/v1`);
}

bootstrap().catch(async (err: unknown) => {
  // A failed start (bad configuration, database unreachable) is reported, then the process exits
  // so the platform keeps the previous healthy deployment running.
  // eslint-disable-next-line no-console
  console.error('Fatal: API failed to start:', err instanceof Error ? err.message : err);
  Sentry.captureException(err);
  await Sentry.flush(2000);
  process.exit(1);
});
