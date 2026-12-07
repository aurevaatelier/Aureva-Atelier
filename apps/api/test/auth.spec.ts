import { createHash } from 'node:crypto';
import { NotificationService } from '../src/notifications/notification.service';
import { auth, createAdmin, createCtx, mintToken, registerCustomer, resetDb } from './helpers';
import type { TestCtx } from './helpers';

const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');
const PW = 'Passw0rd!x';

describe('Authentication, account and password recovery', () => {
  let ctx: TestCtx;

  beforeAll(async () => {
    ctx = await createCtx();
  });
  afterAll(() => ctx.close());
  beforeEach(async () => {
    await resetDb(ctx.prisma);
    ctx.mail.sent = [];
  });

  const register = (email: string, extra: Record<string, unknown> = {}) =>
    ctx
      .http()
      .post('/api/v1/auth/register')
      .send({ name: 'Asha Verma', email, password: PW, ...extra });
  const login = (email: string, password: string) =>
    ctx.http().post('/api/v1/auth/login').send({ email, password });

  /** The reset link is e-mailed; pull the token out of the queued message. */
  async function latestResetToken(email: string): Promise<string> {
    const n = await ctx.prisma.notification.findFirstOrThrow({
      where: { template: 'password_reset', toEmail: email },
      orderBy: { createdAt: 'desc' },
    });
    const url = (n.payload as { orderUrl: string }).orderUrl;
    return new URL(url).searchParams.get('token')!;
  }

  describe('registration and login', () => {
    it('registers, stores only a bcrypt hash, and returns tokens', async () => {
      const res = await register('asha@example.com', { phone: '9876543210' });
      expect(res.status).toBe(201);
      expect(res.body.user).toMatchObject({ email: 'asha@example.com', name: 'Asha Verma' });
      expect(res.body.tokens.accessToken).toEqual(expect.any(String));
      expect(JSON.stringify(res.body)).not.toContain('passwordHash');
      const row = await ctx.prisma.user.findUniqueOrThrow({ where: { email: 'asha@example.com' } });
      expect(row.passwordHash).toMatch(/^\$2[aby]\$/);
      expect(row.passwordHash).not.toContain(PW);
    });

    it('rejects a duplicate account (409) without creating a second one', async () => {
      await register('asha@example.com').expect(201);
      const dup = await register('ASHA@example.com');
      expect(dup.status).toBe(409);
      expect(await ctx.prisma.user.count()).toBe(1);
    });

    it('rejects weak passwords, bad emails and bad phones (400)', async () => {
      expect((await register('a@example.com', { password: 'short1' })).status).toBe(400);
      expect((await register('a@example.com', { password: 'allletters' })).status).toBe(400);
      expect((await register('not-an-email')).status).toBe(400);
      expect((await register('b@example.com', { phone: '12345' })).status).toBe(400);
      expect(await ctx.prisma.user.count()).toBe(0);
    });

    it('signs in with the right password', async () => {
      await register('asha@example.com').expect(201);
      const res = await login('asha@example.com', PW);
      expect(res.status).toBe(200);
      expect(res.body.tokens.refreshToken).toEqual(expect.any(String));
    });

    it('gives the same 401 for a wrong password and an unknown email (no account enumeration)', async () => {
      await register('asha@example.com').expect(201);
      const wrong = await login('asha@example.com', 'WrongPass1!');
      const unknown = await login('nobody@example.com', PW);
      expect(wrong.status).toBe(401);
      expect(unknown.status).toBe(401);
      expect(wrong.body.message).toBe(unknown.body.message);
    });

    it('does not let a suspended customer sign in', async () => {
      await register('asha@example.com').expect(201);
      await ctx.prisma.user.update({
        where: { email: 'asha@example.com' },
        data: { status: 'SUSPENDED' },
      });
      expect((await login('asha@example.com', PW)).status).toBe(401);
    });
  });

  describe('protected account routes', () => {
    it('rejects anonymous, garbage-token and admin-token access', async () => {
      await ctx.http().get('/api/v1/account/me').expect(401);
      await ctx.http().get('/api/v1/account/me').set(auth('not.a.token')).expect(401);
      const admin = await createAdmin(ctx, 'admin@example.com');
      await ctx.http().get('/api/v1/account/me').set(auth(admin)).expect(403);
      await ctx.http().get('/api/v1/addresses').expect(401);
    });

    it('returns the signed-in customer’s own profile and no secrets', async () => {
      const c = await registerCustomer(ctx, 'asha@example.com');
      const res = await ctx.http().get('/api/v1/account/me').set(auth(c.token));
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ email: 'asha@example.com', name: 'Test Customer' });
      expect(JSON.stringify(res.body)).not.toMatch(/password|hash/i);
    });

    it('updates the profile, and refuses a mobile number already used by another account', async () => {
      const a = await registerCustomer(ctx, 'a@example.com');
      const b = await registerCustomer(ctx, 'b@example.com');
      const ok = await ctx
        .http()
        .patch('/api/v1/account/me')
        .set(auth(a.token))
        .send({ name: 'Asha V', phone: '9876543210' });
      expect(ok.status).toBe(200);
      expect(ok.body).toMatchObject({ name: 'Asha V', phone: '9876543210' });
      const clash = await ctx
        .http()
        .patch('/api/v1/account/me')
        .set(auth(b.token))
        .send({ name: 'Bea', phone: '9876543210' });
      expect(clash.status).toBe(409);
      await ctx
        .http()
        .patch('/api/v1/account/me')
        .set(auth(a.token))
        .send({ name: 'A', phone: '12' })
        .expect(400);
    });
  });

  describe('forgot / reset password', () => {
    it('answers identically for registered and unregistered addresses (no enumeration)', async () => {
      await register('asha@example.com').expect(201);
      const known = await ctx
        .http()
        .post('/api/v1/auth/forgot-password')
        .send({ email: 'asha@example.com' });
      const unknown = await ctx
        .http()
        .post('/api/v1/auth/forgot-password')
        .send({ email: 'ghost@example.com' });
      expect(known.status).toBe(200);
      expect(unknown.status).toBe(200);
      expect(known.body).toEqual(unknown.body);
      // ...but only the real account got a token and an e-mail
      expect(await ctx.prisma.passwordResetToken.count()).toBe(1);
      expect(await ctx.prisma.notification.count({ where: { template: 'password_reset' } })).toBe(
        1,
      );
    });

    it('stores only a hash of the token, with a one-hour expiry, and e-mails a link', async () => {
      await register('asha@example.com').expect(201);
      await ctx
        .http()
        .post('/api/v1/auth/forgot-password')
        .send({ email: 'asha@example.com' })
        .expect(200);
      const token = await latestResetToken('asha@example.com');
      const row = await ctx.prisma.passwordResetToken.findFirstOrThrow();
      expect(row.tokenHash).toBe(sha256(token));
      expect(row.tokenHash).not.toContain(token);
      const minutes = (row.expiresAt.getTime() - Date.now()) / 60_000;
      expect(minutes).toBeGreaterThan(55);
      expect(minutes).toBeLessThanOrEqual(60);
      expect(token.length).toBeGreaterThan(30);

      const svc = ctx.app.get(NotificationService);
      await svc.processDue();
      // Registration also e-mails an address-verification link; the reset link is the other one.
      expect(ctx.mail.sent).toHaveLength(2);
      const reset = ctx.mail.sent.find((m) => m.html.includes('/account/reset-password?token='));
      expect(reset!.subject).toMatch(/reset/i);
    });

    it('resets the password, once: the old password stops working and the link cannot be reused', async () => {
      const reg = await register('asha@example.com').expect(201);
      await ctx
        .http()
        .post('/api/v1/auth/forgot-password')
        .send({ email: 'asha@example.com' })
        .expect(200);
      const token = await latestResetToken('asha@example.com');

      const done = await ctx
        .http()
        .post('/api/v1/auth/reset-password')
        .send({ token, password: 'BrandNew9!' });
      expect(done.status).toBe(200);
      expect((await login('asha@example.com', PW)).status).toBe(401);
      expect((await login('asha@example.com', 'BrandNew9!')).status).toBe(200);

      // existing sessions are signed out
      const refresh = await ctx
        .http()
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: reg.body.tokens.refreshToken });
      expect(refresh.status).toBe(401);

      // single use
      const again = await ctx
        .http()
        .post('/api/v1/auth/reset-password')
        .send({ token, password: 'Another9!x' });
      expect(again.status).toBe(400);
    });

    it('rejects an expired, unknown or malformed token, and a weak new password', async () => {
      await register('asha@example.com').expect(201);
      await ctx
        .http()
        .post('/api/v1/auth/forgot-password')
        .send({ email: 'asha@example.com' })
        .expect(200);
      const token = await latestResetToken('asha@example.com');

      expect(
        (
          await ctx
            .http()
            .post('/api/v1/auth/reset-password')
            .send({ token: 'x'.repeat(40), password: 'BrandNew9!' })
        ).status,
      ).toBe(400);
      expect(
        (
          await ctx
            .http()
            .post('/api/v1/auth/reset-password')
            .send({ token: 'short', password: 'BrandNew9!' })
        ).status,
      ).toBe(400);
      expect(
        (await ctx.http().post('/api/v1/auth/reset-password').send({ token, password: 'weak' }))
          .status,
      ).toBe(400);

      await ctx.prisma.passwordResetToken.updateMany({
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      const expired = await ctx
        .http()
        .post('/api/v1/auth/reset-password')
        .send({ token, password: 'BrandNew9!' });
      expect(expired.status).toBe(400);
      expect(expired.body.message).toMatch(/invalid or has expired/i);
      // the original password still works
      expect((await login('asha@example.com', PW)).status).toBe(200);
    });

    it('only the newest link works', async () => {
      await register('asha@example.com').expect(201);
      await ctx
        .http()
        .post('/api/v1/auth/forgot-password')
        .send({ email: 'asha@example.com' })
        .expect(200);
      const first = await latestResetToken('asha@example.com');
      await ctx
        .http()
        .post('/api/v1/auth/forgot-password')
        .send({ email: 'asha@example.com' })
        .expect(200);
      const second = await latestResetToken('asha@example.com');
      expect(second).not.toBe(first);
      expect(
        (
          await ctx
            .http()
            .post('/api/v1/auth/reset-password')
            .send({ token: first, password: 'BrandNew9!' })
        ).status,
      ).toBe(400);
      expect(
        (
          await ctx
            .http()
            .post('/api/v1/auth/reset-password')
            .send({ token: second, password: 'BrandNew9!' })
        ).status,
      ).toBe(200);
    });

    it('reports whether reset e-mail can actually be delivered', async () => {
      const res = await ctx.http().get('/api/v1/auth/config');
      expect(res.status).toBe(200);
      // the fake sender is enabled in tests
      expect(res.body).toEqual({ passwordResetEmail: true, emailVerification: true });
    });
  });

  describe('change password', () => {
    it('requires the current password; on success signs out other sessions but keeps this one', async () => {
      const reg = await register('asha@example.com').expect(201);
      const other = await login('asha@example.com', PW).expect(200); // a second device
      const token = reg.body.tokens.accessToken as string;

      const wrong = await ctx
        .http()
        .post('/api/v1/account/change-password')
        .set(auth(token))
        .send({ currentPassword: 'Nope1234!', newPassword: 'BrandNew9!' });
      expect(wrong.status).toBe(422); // not 401: that would make the browser drop the session
      expect(wrong.body.code).toBe('WRONG_PASSWORD');

      const ok = await ctx
        .http()
        .post('/api/v1/account/change-password')
        .set(auth(token))
        .send({ currentPassword: PW, newPassword: 'BrandNew9!' });
      expect(ok.status).toBe(200);
      expect(ok.body.tokens.accessToken).toEqual(expect.any(String));
      // the other device's refresh token no longer works; the new one does
      expect(
        (
          await ctx
            .http()
            .post('/api/v1/auth/refresh')
            .send({ refreshToken: other.body.tokens.refreshToken })
        ).status,
      ).toBe(401);
      expect(
        (
          await ctx
            .http()
            .post('/api/v1/auth/refresh')
            .send({ refreshToken: ok.body.tokens.refreshToken })
        ).status,
      ).toBe(200);
      expect((await login('asha@example.com', 'BrandNew9!')).status).toBe(200);
      expect((await login('asha@example.com', PW)).status).toBe(401);
    });

    it('requires authentication and a strong new password', async () => {
      await ctx
        .http()
        .post('/api/v1/account/change-password')
        .send({ currentPassword: PW, newPassword: 'BrandNew9!' })
        .expect(401);
      const c = await registerCustomer(ctx, 'weak@example.com');
      await ctx
        .http()
        .post('/api/v1/account/change-password')
        .set(auth(c.token))
        .send({ currentPassword: 'Passw0rd!x', newPassword: 'weak' })
        .expect(400);
    });
  });

  it('never logs or returns a password or reset token in error responses', async () => {
    const res = await ctx
      .http()
      .post('/api/v1/auth/reset-password')
      .send({ token: 'z'.repeat(40), password: 'BrandNew9!' });
    expect(JSON.stringify(res.body)).not.toContain('BrandNew9!');
    expect(JSON.stringify(res.body)).not.toContain('z'.repeat(40));
    void mintToken; // (helper imported for parity with other specs)
  });
});
