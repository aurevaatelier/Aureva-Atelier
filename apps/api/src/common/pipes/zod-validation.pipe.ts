import { BadRequestException } from '@nestjs/common';
import type { PipeTransform } from '@nestjs/common';
import type { ZodType, ZodTypeDef } from 'zod';

/** Usage: @Body(new ZodValidationPipe(loginSchema)) dto: LoginInput */
export class ZodValidationPipe<T> implements PipeTransform<unknown, T> {
  constructor(// Input type is left open: schemas with defaults/transforms accept a different shape than they output.
    private readonly schema: ZodType<T, ZodTypeDef, unknown>) {}

  transform(value: unknown): T {
    const result = this.schema.safeParse(value);
    if (!result.success) {
      throw new BadRequestException(
        result.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`),
      );
    }
    return result.data;
  }
}
