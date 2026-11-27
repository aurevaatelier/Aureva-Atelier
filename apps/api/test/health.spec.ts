import { createCtx, resetDb } from './helpers';
import type { TestCtx } from './helpers';

describe('health probes', () => {
  let ctx: TestCtx;
  beforeAll(async () => {
    ctx = await createCtx();
    await resetDb(ctx.prisma);
  });
  afterAll(() => ctx.close());

  it('liveness answers without touching dependencies', async () => {
    const res = await ctx.http().get('/api/v1/health/live');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });

  it('readiness reports the database and exposes nothing sensitive', async () => {
    const res = await ctx.http().get('/api/v1/health/ready');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok', checks: { database: 'up' } });
    expect(JSON.stringify(res.body)).not.toMatch(/postgres|password|localhost|:5432/i);
  });

  it('readiness returns 503 when the database is unreachable', async () => {
    const prisma = ctx.app.get((await import('../src/prisma/prisma.service')).PrismaService);
    const spy = jest
      .spyOn(prisma, '$queryRaw')
      .mockRejectedValueOnce(new Error('connection refused'));
    const res = await ctx.http().get('/api/v1/health/ready');
    spy.mockRestore();
    expect(res.status).toBe(503);
    expect(res.body.message).toBe('Not ready');
    expect(JSON.stringify(res.body)).not.toContain('connection refused');
  });

  it('health probes are public and not rate limited', async () => {
    const codes = await Promise.all(
      Array.from({ length: 30 }, () => ctx.http().get('/api/v1/health/live')),
    );
    expect(codes.every((r) => r.status === 200)).toBe(true);
  });

  it('the legacy /health endpoint still works', async () => {
    const res = await ctx.http().get('/api/v1/health');
    expect(res.status).toBe(200);
    expect(res.body.database).toBe('up');
  });
});
