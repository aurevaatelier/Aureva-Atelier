import { Catch, HttpException, HttpStatus, Logger } from '@nestjs/common';
import type { ArgumentsHost, ExceptionFilter } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Request, Response } from 'express';
import type { ApiError } from '@aureva/shared';
import { Sentry } from '../../instrument';
import { scrubUrl } from '../redact';

/** Single place where every error becomes the same JSON envelope. */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const req = ctx.getRequest<Request>();
    const res = ctx.getResponse<Response>();

    const { statusCode, error, message, code, details } = this.normalise(exception);

    if (statusCode === 401 || statusCode === 403 || statusCode === 429) {
      // Security events: denied access and rate-limit hits. Structured (no request body, no
      // headers, query values scrubbed) so the log cannot carry credentials or be forged by
      // newlines in user input.
      const user = (req as Request & { user?: { sub?: string; type?: string } }).user;
      this.logger.warn(
        {
          event:
            statusCode === 429
              ? 'security.rate_limited'
              : statusCode === 401
                ? 'security.unauthenticated'
                : 'security.forbidden',
          method: req.method,
          route: req.route?.path ?? 'unmatched',
          path: scrubUrl(req.originalUrl ?? req.url),
          ip: req.ip,
          requestId: req.id,
          subjectType: user?.type,
          subject: user?.sub,
          code,
        },
        'Request denied',
      );
    }

    if (statusCode >= 500) {
      this.logger.error(
        { err: exception, path: scrubUrl(req.url), requestId: req.id },
        'Unhandled exception',
      );
      // Deliberate 503s (readiness probe while the database is down) are reported by the health
      // check itself, rate-limited; everything else server-side goes to monitoring.
      const deliberate503 = exception instanceof HttpException && statusCode === 503;
      if (!deliberate503) {
        Sentry.withScope((scope) => {
          scope.setTag('request_id', String(req.id ?? ''));
          scope.setTag('route', `${req.method} ${req.route?.path ?? 'unmatched'}`);
          Sentry.captureException(exception);
        });
      }
    }

    const body: ApiError = {
      statusCode,
      error,
      message,
      // never echo secrets from the query string (guest-order and reset tokens)
      path: scrubUrl(req.url),
      timestamp: new Date().toISOString(),
      requestId: req.id !== undefined ? String(req.id) : undefined,
      ...(code && { code }),
      ...(details !== undefined && { details }),
    };
    res.status(statusCode).json(body);
  }

  private normalise(
    exception: unknown,
  ): Pick<ApiError, 'statusCode' | 'error' | 'message' | 'code' | 'details'> {
    if (exception instanceof HttpException) {
      const statusCode = exception.getStatus();
      const response = exception.getResponse();
      const body = typeof response === 'string' ? {} : (response as Record<string, unknown>);
      const message =
        typeof response === 'string'
          ? response
          : ((body.message as string | string[] | undefined) ?? exception.message);
      return {
        statusCode,
        error: HttpStatus[statusCode] ?? 'Error',
        message,
        code: typeof body.code === 'string' ? body.code : undefined,
        details: body.details,
      };
    }
    if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      if (exception.code === 'P2002') {
        return { statusCode: 409, error: 'Conflict', message: 'Resource already exists' };
      }
      if (exception.code === 'P2025') {
        return { statusCode: 404, error: 'Not Found', message: 'Resource not found' };
      }
    }
    // Client errors raised by Express middleware before Nest sees the request (body-parser's
    // http-errors: body too large, unsupported charset, ...) carry a 4xx status and `expose: true`.
    // They are the client's fault - answer with that status, never as a 500 reported to monitoring.
    const e = exception as { status?: unknown; statusCode?: unknown; expose?: unknown } | null;
    const status = typeof e?.status === 'number' ? e.status : e?.statusCode;
    if (typeof status === 'number' && status >= 400 && status < 500 && e?.expose === true) {
      return {
        statusCode: status,
        error: HttpStatus[status] ?? 'Error',
        message: status === 413 ? 'Request body is too large' : 'Invalid request',
      };
    }
    // Never leak internals for unknown errors.
    return { statusCode: 500, error: 'Internal Server Error', message: 'Something went wrong' };
  }
}
