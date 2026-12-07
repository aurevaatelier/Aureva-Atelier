import { BadRequestException } from '@nestjs/common';
import type { PipeTransform } from '@nestjs/common';
import type { ZodType, ZodTypeDef } from 'zod';

/** Largest array any endpoint accepts is 100 (wishlist merge); this leaves ample headroom. */
const MAX_ARRAY_LENGTH = 200;
/** Total array elements and object keys in one request. */
const MAX_NODES = 5000;
const MAX_REPORTED_ISSUES = 20;

/**
 * Rejects oversized input BEFORE schema validation (GHSA-mrhx-c7xc-m3w5). Zod records one issue per
 * failing element and keeps going even after `.max()` has failed, so a small request body holding a
 * huge array could otherwise allocate tens of megabytes. No 3.x release is patched.
 */
export function assertBoundedInput(value: unknown): void {
  const stack: unknown[] = [value];
  let nodes = 0;
  while (stack.length) {
    const current = stack.pop();
    if (typeof current !== 'object' || current === null || Buffer.isBuffer(current)) continue;
    const children = Array.isArray(current) ? current : Object.values(current);
    nodes += children.length;
    if ((Array.isArray(current) && current.length > MAX_ARRAY_LENGTH) || nodes > MAX_NODES) {
      throw new BadRequestException('body: too many items in one request');
    }
    for (const child of children) stack.push(child);
  }
}

/** Usage: @Body(new ZodValidationPipe(loginSchema)) dto: LoginInput */
export class ZodValidationPipe<T> implements PipeTransform<unknown, T> {
  constructor(// Input type is left open: schemas with defaults/transforms accept a different shape than they output.
    private readonly schema: ZodType<T, ZodTypeDef, unknown>) {}

  transform(value: unknown): T {
    assertBoundedInput(value);
    const result = this.schema.safeParse(value);
    if (!result.success) {
      throw new BadRequestException(
        result.error.issues
          .slice(0, MAX_REPORTED_ISSUES)
          .map((i) => `${i.path.join('.') || 'body'}: ${i.message}`),
      );
    }
    return result.data;
  }
}
