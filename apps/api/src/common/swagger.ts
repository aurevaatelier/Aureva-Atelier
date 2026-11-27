import { applyDecorators } from '@nestjs/common';
import { ApiBody, ApiQuery } from '@nestjs/swagger';
import type { ZodTypeAny } from 'zod';
import { zodToJsonSchema } from 'zod-to-json-schema';

/**
 * Documents a request body in Swagger from the very Zod schema that validates it, so the docs can
 * never disagree with the API.
 */
export const ZodBody = (schema: ZodTypeAny) =>
  applyDecorators(
    ApiBody({
      // zod's generics are too deep for the converter's signature; the cast is local to this call.
      schema: (zodToJsonSchema as (s: unknown, o: unknown) => Record<string, unknown>)(schema, {
        target: 'openApi3',
        $refStrategy: 'none',
      }),
    }),
  );

/** Documents each top-level field of a query schema as a Swagger query parameter. */
export const ZodQueryDoc = (names: string[]) =>
  applyDecorators(...names.map((name) => ApiQuery({ name, required: false })));
