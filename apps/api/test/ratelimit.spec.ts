import type { TestCtx } from './helpers';

// Use the real (strict) limits in this file only. The limits are read when the controllers are
// loaded, so the override must be removed BEFORE the app modules load. A static import would be
// hoisted above this line, which is why the helpers (and through them the app) are loaded with a
// dynamic import inside beforeAll. Jest gives each spec file its own module registry, so this
// does not affect the other spec files.
delete process.env.RATE_LIMIT_OVERRIDE;

/** Credential endpoints have their own, much tighter, rate limits than the rest of the API. */
describe('Rate limiting on authentication endpoints', () => {
  let ctx: TestCtx;
  beforeAll(async () => {
    const { createCtx, resetDb } = await import('./helpers');
    ctx = await createCtx();
    await resetDb(ctx.prisma);
  });
  afterAll(() => ctx.close());

  it('throttles repeated sign-in attempts (429) after 10 in a minute', async () => {
    const codes: number[] = [];
    for (let i = 0; i < 12; i++) {
      codes.push(
        (
          await ctx
            .http()
            .post('/api/v1/auth/login')
            .send({ email: 'x@example.com', password: 'Passw0rd!x' })
        ).status,
      );
    }
    expect(codes.slice(0, 10).every((c) => c === 401)).toBe(true);
    expect(codes.slice(10)).toEqual([429, 429]);
  });

  it('throttles password-reset requests (429) after 5 in a minute', async () => {
    const codes: number[] = [];
    for (let i = 0; i < 7; i++) {
      codes.push(
        (await ctx.http().post('/api/v1/auth/forgot-password').send({ email: 'x@example.com' }))
          .status,
      );
    }
    expect(codes.slice(0, 5).every((c) => c === 200)).toBe(true);
    expect(codes.slice(5)).toEqual([429, 429]);
  });
});
