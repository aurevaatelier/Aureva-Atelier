import { Catch, HttpException, HttpStatus, Logger } from '@nestjs/common';
import type { ArgumentsHost, ExceptionFilter } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Request, Response } from 'express';
import type { ApiError } from '@aureva/shared';

/** Single place where every error becomes the same JSON envelope. */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const req = ctx.getRequest<Request>();
    const res = ctx.getResponse<Response>();

    const { statusCode, error, message, code, details } = this.normalise(exception);

    if (statusCode >= 500) {
      this.logger.error(
        { err: exception, path: req.url, requestId: req.id },
        'Unhandled exception',
      );
    }

    const body: ApiError = {
      statusCode,
      error,
      message,
      path: req.url,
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
    // Never leak internals for unknown errors.
    return { statusCode: 500, error: 'Internal Server Error', message: 'Something went wrong' };
  }
}
