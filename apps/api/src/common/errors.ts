import { HttpException, HttpStatus } from '@nestjs/common';

/**
 * A business-rule failure the UI can act on: carries a stable `code` (and optional details such as
 * the refreshed cart) alongside the human message. Rendered by AllExceptionsFilter.
 */
export class BusinessError extends HttpException {
  constructor(
    public readonly code: string,
    message: string,
    details?: unknown,
    status: HttpStatus = HttpStatus.CONFLICT,
  ) {
    super({ message, code, details }, status);
  }
}
