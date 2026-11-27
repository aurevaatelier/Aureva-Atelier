/**
 * Per-route request limits for sensitive endpoints. `RATE_LIMIT_OVERRIDE` (used only by automated
 * tests, which make many requests in a minute) replaces the numbers; unset in every real
 * environment, so the strict defaults apply.
 */
export const rl = (limit: number): number => Number(process.env.RATE_LIMIT_OVERRIDE) || limit;
