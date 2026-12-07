import { JwtService } from '@nestjs/jwt';
import type { AdminRole } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { generateSync } from 'otplib';
import { AdminAuthModule } from '../src/admin-auth/admin-auth.module';
import { resolveKey, decryptSecret } from '../src/admin-auth/admin-crypto';
import { auth, createAdmin, createCtx, registerCustomer, resetDb } from './helpers';
import type { TestCtx } from './helpers';

const PASSWORD = 'Correct-Horse-9!';
const A = '/api/v1/admin-auth';
const code = (secret: string, offsetSeconds = 0) =>
  generateSync({ secret, epoch: Math.floor(Date.now() / 1000) + offsetSeconds });
const cookiesOf = (res: { headers: Record<string, unknown> }) =>
  ((res.headers['set-cookie'] as string[] | undefined) ?? []).map((c) => c.split(';')[0]!);

describe('administrator authentication, 2FA and management', () => {
  let ctx: TestCtx;
  const key = () =>
    resolveKey({ JWT_ACCESS_SECRET: process.env.JWT_ACCESS_SECRET!, NODE_ENV: 'test' });

  beforeAll(async () => {
    ctx = await createCtx();
  });
  afterAll(async () => ctx.close());
  beforeEach(async () => {
    await resetDb(ctx.prisma);
  });

  /** An admin who has a password but has not set up 2FA yet. */
  const rawAdmin = (email: string, role: AdminRole = 'SUPER_ADMIN') =>
    ctx.prisma.adminUser.create({
      data: { email, name: 'Test Admin', role, passwordHash: bcrypt.hashSync(PASSWORD, 4) },
    });

  const login = (email: string, password = PASSWORD) =>
    ctx.http().post(`${A}/login`).send({ email, password });

  /** Full first-time sign-in; returns what a browser would hold afterwards. */
  async function enrol(email: string) {
    const l = await login(email).expect(200);
    expect(l.body.step).toBe('enroll');
    const challengeToken = l.body.challengeToken as string;
    const start = await ctx.http().post(`${A}/2fa/enroll/start`).send({ challengeToken }).expect(200);
    const secret = (start.body.manualKey as string).replace(/\s/g, '');
    const confirm = await ctx
      .http()
      .post(`${A}/2fa/enroll/confirm`)
      .send({ challengeToken, code: code(secret) })
      .expect(200);
    const done = await ctx.http().post(`${A}/2fa/enroll/complete`).send({ challengeToken }).expect(200);
    return {
      secret,
      recoveryCodes: confirm.body.recoveryCodes as string[],
      accessToken: done.body.accessToken as string,
      cookies: cookiesOf(done),
      done,
    };
  }

  /** Only the current 30 s step (+/- one) is accepted, so tests that need several fresh codes reset replay tracking. */
  const rewind = (email: string) =>
    ctx.prisma.adminUser.updateMany({ where: { email }, data: { totpLastStep: null } });

  /** Signs in an already-enrolled admin with the current code. */
  async function signIn(email: string, secret: string) {
    await rewind(email);
    const l = await login(email).expect(200);
    expect(l.body.step).toBe('verify');
    return ctx
      .http()
      .post(`${A}/2fa/verify`)
      .send({ challengeToken: l.body.challengeToken, code: code(secret) });
  }

  const staleToken = (sub: string, email: string, ageMinutes: number) =>
    ctx.app.get(JwtService, { strict: false }).signAsync(
      { sub, email, type: 'admin', mfa: true, authAt: Math.floor(Date.now() / 1000) - ageMinutes * 60 },
      { secret: process.env.JWT_ACCESS_SECRET, expiresIn: '15m' },
    );

  // ───────────────────────── password step ─────────────────────────

  it('rejects wrong passwords and unknown accounts identically, issuing no token', async () => {
    await rawAdmin('boss@example.com');
    const wrong = await login('boss@example.com', 'nope').expect(401);
    const unknown = await login('nobody@example.com').expect(401);
    expect(wrong.body.message).toBe(unknown.body.message);
    expect(wrong.body.accessToken).toBeUndefined();
    expect(JSON.stringify(wrong.body)).not.toMatch(/token/i);
  });

  it('locks the account after repeated failures', async () => {
    await rawAdmin('lock@example.com');
    for (let i = 0; i < 5; i++) await login('lock@example.com', 'bad').expect(401);
    await login('lock@example.com').expect(429);
  });

  it('the old password-only admin login endpoint is gone', async () => {
    await ctx.http().post('/api/v1/auth/admin/login').send({ email: 'a@b.co', password: PASSWORD }).expect(404);
  });

  // ───────────────────────── first-time enrolment ─────────────────────────

  it('first login must enrol 2FA: no tokens until a valid code and acknowledged recovery codes', async () => {
    const admin = await rawAdmin('first@example.com');
    const l = await login('first@example.com').expect(200);
    expect(l.body.step).toBe('enroll');
    expect(l.body.accessToken).toBeUndefined();
    expect(cookiesOf(l)).toHaveLength(0);

    // The challenge is not an access token.
    await ctx.http().get('/api/v1/admin/orders').set('Authorization', `Bearer ${l.body.challengeToken}`).expect(401);

    const start = await ctx.http().post(`${A}/2fa/enroll/start`).send({ challengeToken: l.body.challengeToken }).expect(200);
    expect(start.body.qrDataUrl).toMatch(/^data:image\/png;base64,/);
    expect(start.body.otpauthUri).toContain('otpauth://totp/');
    expect(start.body.otpauthUri).toContain('Aureva');
    const secret = (start.body.manualKey as string).replace(/\s/g, '');

    // A wrong code does not activate anything.
    await ctx.http().post(`${A}/2fa/enroll/confirm`).send({ challengeToken: l.body.challengeToken, code: '000000' }).expect(401);
    expect((await ctx.prisma.adminUser.findUniqueOrThrow({ where: { id: admin.id } })).totpEnabledAt).toBeNull();

    // Completing before confirming is refused.
    await ctx.http().post(`${A}/2fa/enroll/complete`).send({ challengeToken: l.body.challengeToken }).expect(403);

    const confirm = await ctx.http().post(`${A}/2fa/enroll/confirm`).send({ challengeToken: l.body.challengeToken, code: code(secret) }).expect(200);
    expect(confirm.body.recoveryCodes).toHaveLength(10);
    expect(confirm.body.accessToken).toBeUndefined(); // still no session

    const done = await ctx.http().post(`${A}/2fa/enroll/complete`).send({ challengeToken: l.body.challengeToken }).expect(200);
    expect(done.body.accessToken).toBeTruthy();
    expect(JSON.stringify(done.body)).not.toContain('refreshToken');
    const cookies = (done.headers['set-cookie'] as unknown as string[]).join('\n');
    expect(cookies).toMatch(/aureva_admin_rt=.*HttpOnly/i);
    expect(cookies).toMatch(/SameSite=Strict/i);
    await ctx.http().get('/api/v1/admin/orders').set(auth(done.body.accessToken)).expect(200);
  });

  it('stores the authenticator secret encrypted and recovery codes only as hashes', async () => {
    const admin = await rawAdmin('enc@example.com');
    const { secret, recoveryCodes } = await enrol('enc@example.com');
    const row = await ctx.prisma.adminUser.findUniqueOrThrow({ where: { id: admin.id } });
    expect(row.totpSecretEnc).toBeTruthy();
    expect(row.totpSecretEnc).not.toContain(secret);
    expect(decryptSecret(row.totpSecretEnc!, key())).toBe(secret);
    const stored = await ctx.prisma.adminRecoveryCode.findMany({ where: { adminUserId: admin.id } });
    expect(stored).toHaveLength(10);
    for (const c of recoveryCodes) expect(stored.some((s) => s.codeHash.includes(c.replace('-', '')))).toBe(false);
    expect(await ctx.prisma.$queryRawUnsafe(`SELECT 1 FROM admin_recovery_codes WHERE "codeHash" = '${recoveryCodes[0]}'`)).toEqual([]);
  });

  it('cannot reach admin APIs without a completed 2FA login (direct API bypass attempts)', async () => {
    const admin = await rawAdmin('bypass@example.com', 'SUPER_ADMIN');
    const jwt = ctx.app.get(JwtService, { strict: false });
    const sign = (claims: object) =>
      jwt.signAsync({ sub: admin.id, email: admin.email, type: 'admin', ...claims }, { secret: process.env.JWT_ACCESS_SECRET, expiresIn: '15m' });
    // No mfa claim.
    await ctx.http().get('/api/v1/admin/orders').set(auth(await sign({}))).expect(403);
    // mfa claim forged on an admin that never enrolled.
    await ctx.http().get('/api/v1/admin/orders').set(auth(await sign({ mfa: true, authAt: Date.now() / 1000 }))).expect(403);
    // Wrong signature.
    const forged = await jwt.signAsync({ sub: admin.id, email: admin.email, type: 'admin', mfa: true }, { secret: 'x'.repeat(40) });
    await ctx.http().get('/api/v1/admin/orders').set(auth(forged)).expect(401);
  });

  // ───────────────────────── second factor ─────────────────────────

  it('requires an authenticator code on later logins; replays and out-of-window codes fail', async () => {
    await rawAdmin('totp@example.com');
    const { secret } = await enrol('totp@example.com');

    const l = await login('totp@example.com').expect(200);
    expect(l.body.step).toBe('verify');
    expect(l.body.accessToken).toBeUndefined();

    // Outside the ±30 s tolerance.
    await ctx.http().post(`${A}/2fa/verify`).send({ challengeToken: l.body.challengeToken, code: code(secret, -120) }).expect(401);
    await ctx.http().post(`${A}/2fa/verify`).send({ challengeToken: l.body.challengeToken, code: code(secret, 120) }).expect(401);
    // Malformed.
    await ctx.http().post(`${A}/2fa/verify`).send({ challengeToken: l.body.challengeToken, code: 'abcdef' }).expect(400);

    const good = code(secret, 30);
    const ok = await ctx.http().post(`${A}/2fa/verify`).send({ challengeToken: l.body.challengeToken, code: good }).expect(200);
    expect(ok.body.accessToken).toBeTruthy();
    await ctx.http().get('/api/v1/admin/orders').set(auth(ok.body.accessToken)).expect(200);

    // The same code can never be used again, even on a fresh challenge.
    const again = await login('totp@example.com').expect(200);
    await ctx.http().post(`${A}/2fa/verify`).send({ challengeToken: again.body.challengeToken, code: good }).expect(401);
    // The challenge itself is single use too.
    await ctx.http().post(`${A}/2fa/verify`).send({ challengeToken: l.body.challengeToken, code: code(secret, 60) }).expect(401);
  });

  it('ends a challenge after too many wrong codes', async () => {
    await rawAdmin('brute@example.com');
    const { secret } = await enrol('brute@example.com');
    const l = await login('brute@example.com').expect(200);
    for (let i = 0; i < 4; i++) await ctx.http().post(`${A}/2fa/verify`).send({ challengeToken: l.body.challengeToken, code: '123456' }).expect(401);
    await ctx.http().post(`${A}/2fa/verify`).send({ challengeToken: l.body.challengeToken, code: '123456' }).expect(429);
    // Even the right code no longer works on that challenge.
    await ctx.http().post(`${A}/2fa/verify`).send({ challengeToken: l.body.challengeToken, code: code(secret, 30) }).expect(401);
  });

  it('refuses an expired challenge', async () => {
    await rawAdmin('exp@example.com');
    const { secret } = await enrol('exp@example.com');
    const l = await login('exp@example.com').expect(200);
    await ctx.prisma.adminAuthChallenge.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    await ctx.http().post(`${A}/2fa/verify`).send({ challengeToken: l.body.challengeToken, code: code(secret, 30) }).expect(401);
  });

  // ───────────────────────── recovery codes ─────────────────────────

  it('recovery codes sign in once; regeneration invalidates the old set', async () => {
    const admin = await rawAdmin('rec@example.com');
    const { secret, recoveryCodes } = await enrol('rec@example.com');

    const l1 = await login('rec@example.com').expect(200);
    const used = await ctx.http().post(`${A}/2fa/verify`).send({ challengeToken: l1.body.challengeToken, recoveryCode: recoveryCodes[0] }).expect(200);
    expect(used.body.recoveryCodesLeft).toBe(9);

    const l2 = await login('rec@example.com').expect(200);
    await ctx.http().post(`${A}/2fa/verify`).send({ challengeToken: l2.body.challengeToken, recoveryCode: recoveryCodes[0] }).expect(401);

    // Regenerate (password + code).
    await rewind('rec@example.com');
    const regen = await ctx.http().post(`${A}/recovery-codes`).set(auth(used.body.accessToken)).send({ password: PASSWORD, code: code(secret) }).expect(200);
    expect(regen.body.recoveryCodes).toHaveLength(10);
    const l3 = await login('rec@example.com').expect(200);
    await ctx.http().post(`${A}/2fa/verify`).send({ challengeToken: l3.body.challengeToken, recoveryCode: recoveryCodes[1] }).expect(401);
    const l4 = await login('rec@example.com').expect(200);
    await ctx.http().post(`${A}/2fa/verify`).send({ challengeToken: l4.body.challengeToken, recoveryCode: regen.body.recoveryCodes[0] }).expect(200);
    expect(await ctx.prisma.auditLog.count({ where: { adminUserId: admin.id, action: 'admin.recovery_code_used' } })).toBeGreaterThanOrEqual(2);
  });

  it('replacing the authenticator needs password + code, invalidates the old secret and signs out other sessions', async () => {
    await rawAdmin('swap@example.com');
    const { secret: oldSecret } = await enrol('swap@example.com');
    const s1 = await signIn('swap@example.com', oldSecret);
    const s2 = await signIn('swap@example.com', oldSecret);
    expect(s1.status).toBe(200);
    await rewind('swap@example.com');
    await ctx.http().post(`${A}/2fa/replace/start`).set(auth(s2.body.accessToken)).send({ password: 'wrong', code: code(oldSecret) }).expect(403);
    await rewind('swap@example.com');
    const start = await ctx.http().post(`${A}/2fa/replace/start`).set(auth(s2.body.accessToken)).send({ password: PASSWORD, code: code(oldSecret) }).expect(200);
    const newSecret = (start.body.manualKey as string).replace(/\s/g, '');
    const done = await ctx.http().post(`${A}/2fa/replace/confirm`).set(auth(s2.body.accessToken)).send({ code: code(newSecret) }).expect(200);
    expect(done.body.recoveryCodes).toHaveLength(10);
    // The other session is gone, this one continues.
    await ctx.http().get('/api/v1/admin/orders').set(auth(s1.body.accessToken)).expect(401);
    await ctx.http().get(`${A}/me`).set(auth(s2.body.accessToken)).expect(200);
    // Old secret no longer works; new one does.
    const l = await login('swap@example.com').expect(200);
    await rewind('swap@example.com');
    await ctx.http().post(`${A}/2fa/verify`).send({ challengeToken: l.body.challengeToken, code: code(oldSecret) }).expect(401);
    await rewind('swap@example.com');
    await ctx.http().post(`${A}/2fa/verify`).send({ challengeToken: l.body.challengeToken, code: code(newSecret) }).expect(200);
  });

  // ───────────────────────── sessions & cookies ─────────────────────────

  it('refresh uses the HttpOnly cookie with CSRF, rotates, and detects reuse', async () => {
    await rawAdmin('sess@example.com');
    const { cookies } = await enrol('sess@example.com');
    const rt = cookies.find((c) => c.startsWith('aureva_admin_rt='))!;
    const csrf = cookies.find((c) => c.startsWith('aureva_admin_csrf='))!;
    const csrfValue = csrf.split('=')[1]!;

    await ctx.http().post(`${A}/refresh`).send().expect(403); // no CSRF, no cookie
    await ctx.http().post(`${A}/refresh`).set('Cookie', `${rt}; ${csrf}`).expect(403); // CSRF header missing
    await ctx.http().post(`${A}/refresh`).set('Cookie', `${rt}; ${csrf}`).set('X-CSRF-Token', 'wrong').expect(403);
    await ctx.http().post(`${A}/refresh`).set('Cookie', `${rt}; ${csrf}`).set('X-CSRF-Token', csrfValue).set('Origin', 'https://evil.example').expect(403);

    const ok = await ctx.http().post(`${A}/refresh`).set('Cookie', `${rt}; ${csrf}`).set('X-CSRF-Token', csrfValue).expect(200);
    expect(ok.body.accessToken).toBeTruthy();
    expect(JSON.stringify(ok.body)).not.toContain('refreshToken');
    const rotated = cookiesOf(ok).find((c) => c.startsWith('aureva_admin_rt='))!;
    expect(rotated).not.toBe(rt);

    // Replaying the old cookie is treated as theft: the whole session is revoked.
    const reuse = await ctx.http().post(`${A}/refresh`).set('Cookie', `${rt}; ${csrf}`).set('X-CSRF-Token', csrfValue).expect(401);
    expect(reuse.body.code ?? reuse.body.message).toBeTruthy();
    await ctx.http().post(`${A}/refresh`).set('Cookie', `${rotated}; ${csrf}`).set('X-CSRF-Token', csrfValue).expect(401);
    await ctx.http().get('/api/v1/admin/orders').set(auth(ok.body.accessToken)).expect(401);
  });

  it('logout revokes the session at once; admins can list and revoke their own sessions', async () => {
    await rawAdmin('out@example.com');
    const e = await enrol('out@example.com');
    const second = await signIn('out@example.com', e.secret);
    const list = await ctx.http().get(`${A}/sessions`).set(auth(e.accessToken)).expect(200);
    expect(list.body).toHaveLength(2);
    const other = list.body.find((s: { current: boolean }) => !s.current);
    await ctx.http().delete(`${A}/sessions/${other.id}`).set(auth(e.accessToken)).expect(204);
    await ctx.http().get('/api/v1/admin/orders').set(auth(second.body.accessToken)).expect(401);

    const csrf = e.cookies.find((c) => c.startsWith('aureva_admin_csrf='))!;
    const rt = e.cookies.find((c) => c.startsWith('aureva_admin_rt='))!;
    await ctx.http().post(`${A}/logout`).set('Cookie', `${rt}; ${csrf}`).set('X-CSRF-Token', csrf.split('=')[1]!).expect(204);
    await ctx.http().get('/api/v1/admin/orders').set(auth(e.accessToken)).expect(401);
  });

  it('a disabled administrator loses access immediately', async () => {
    const admin = await rawAdmin('off@example.com');
    const { accessToken } = await enrol('off@example.com');
    await ctx.http().get('/api/v1/admin/orders').set(auth(accessToken)).expect(200);
    await ctx.prisma.adminUser.update({ where: { id: admin.id }, data: { isActive: false } });
    await ctx.http().get('/api/v1/admin/orders').set(auth(accessToken)).expect(403);
    await login('off@example.com').expect(401);
  });

  // ───────────────────────── password reset ─────────────────────────

  it('password reset: no enumeration, single use, ends sessions, and 2FA is still required', async () => {
    const admin = await rawAdmin('pw@example.com');
    const { secret, accessToken } = await enrol('pw@example.com');
    const a = await ctx.http().post(`${A}/forgot-password`).send({ email: 'pw@example.com' }).expect(200);
    const b = await ctx.http().post(`${A}/forgot-password`).send({ email: 'ghost@example.com' }).expect(200);
    expect(a.body).toEqual(b.body);

    const note = await ctx.prisma.notification.findFirstOrThrow({ where: { template: 'admin_password_reset', toEmail: 'pw@example.com' } });
    const token = new URL((note.payload as { ctaUrl: string }).ctaUrl).searchParams.get('token')!;
    await ctx.http().post(`${A}/reset-password`).send({ token, password: 'short' }).expect(400);
    await ctx.http().post(`${A}/reset-password`).send({ token, password: 'Brand-New-Pass-77!' }).expect(200);
    await ctx.http().post(`${A}/reset-password`).send({ token, password: 'Another-Pass-88!' }).expect(400);

    await ctx.http().get('/api/v1/admin/orders').set(auth(accessToken)).expect(401); // sessions revoked
    await login('pw@example.com').expect(401); // old password dead
    const l = await login('pw@example.com', 'Brand-New-Pass-77!').expect(200);
    expect(l.body.step).toBe('verify'); // 2FA not bypassed, not disabled
    expect(l.body.accessToken).toBeUndefined();
    await ctx.http().post(`${A}/2fa/verify`).send({ challengeToken: l.body.challengeToken, code: code(secret, 30) }).expect(200);
    expect((await ctx.prisma.adminUser.findUniqueOrThrow({ where: { id: admin.id } })).totpEnabledAt).not.toBeNull();
  });

  // ───────────────────────── roles & permissions ─────────────────────────

  it('enforces the role matrix on the backend', async () => {
    const tokens: Record<string, string> = {};
    for (const role of ['SUPER_ADMIN', 'FULL_ADMIN', 'PRODUCT_ADMIN', 'ORDER_ADMIN', 'CONTENT_ADMIN'] as const) {
      tokens[role] = await createAdmin(ctx, `${role.toLowerCase()}@example.com`, role);
    }
    const customer = await registerCustomer(ctx, 'cust@example.com');
    const get = (path: string, token?: string) => {
      const r = ctx.http().get(path);
      return token ? r.set(auth(token)) : r;
    };
    const matrix: [string, Record<string, number>][] = [
      ['/api/v1/admin/products', { SUPER_ADMIN: 200, FULL_ADMIN: 200, PRODUCT_ADMIN: 200, ORDER_ADMIN: 403, CONTENT_ADMIN: 200 }],
      ['/api/v1/admin/orders', { SUPER_ADMIN: 200, FULL_ADMIN: 200, PRODUCT_ADMIN: 403, ORDER_ADMIN: 200, CONTENT_ADMIN: 403 }],
      ['/api/v1/admin/homepage', { SUPER_ADMIN: 200, FULL_ADMIN: 200, PRODUCT_ADMIN: 403, ORDER_ADMIN: 403, CONTENT_ADMIN: 200 }],
      ['/api/v1/admin/administrators', { SUPER_ADMIN: 200, FULL_ADMIN: 403, PRODUCT_ADMIN: 403, ORDER_ADMIN: 403, CONTENT_ADMIN: 403 }],
      ['/api/v1/admin/audit-logs', { SUPER_ADMIN: 200, FULL_ADMIN: 403, PRODUCT_ADMIN: 403, ORDER_ADMIN: 403, CONTENT_ADMIN: 403 }],
    ];
    for (const [path, expected] of matrix) {
      for (const [role, status] of Object.entries(expected)) {
        const res = await get(path, tokens[role]);
        expect({ path, role, status: res.status }).toEqual({ path, role, status });
      }
      await get(path, customer.token).expect(403); // customers
      await get(path).expect(401); // anonymous
    }
    // Writes: a product admin cannot touch orders or the homepage.
    await ctx.http().post('/api/v1/admin/homepage/publish').set(auth(tokens.PRODUCT_ADMIN!)).send({ baseVersion: 1 }).expect(403);
    await ctx.http().patch('/api/v1/admin/orders/x/status').set(auth(tokens.PRODUCT_ADMIN!)).send({}).expect(403);
  });

  it('role changes apply immediately to an existing session', async () => {
    const token = await createAdmin(ctx, 'demote@example.com', 'PRODUCT_ADMIN');
    await ctx.http().get('/api/v1/admin/products').set(auth(token)).expect(200);
    await ctx.prisma.adminUser.update({ where: { email: 'demote@example.com' }, data: { role: 'ORDER_ADMIN' } });
    await ctx.http().get('/api/v1/admin/products').set(auth(token)).expect(403);
    await ctx.http().get('/api/v1/admin/orders').set(auth(token)).expect(200);
  });

  // ───────────────────────── administrator management ─────────────────────────

  const invitationToken = async (email: string) => {
    const note = await ctx.prisma.notification.findFirstOrThrow({ where: { template: 'admin_invitation', toEmail: email }, orderBy: { createdAt: 'desc' } });
    return new URL((note.payload as { ctaUrl: string }).ctaUrl).searchParams.get('token')!;
  };

  it('Super Admin invites; the invitee sets a password, enrols 2FA and gets only their role', async () => {
    const superToken = await createAdmin(ctx, 'super@example.com', 'SUPER_ADMIN');
    await ctx.http().post('/api/v1/admin/administrators/invitations').set(auth(superToken)).send({ name: 'Olive Orders', email: 'olive@example.com', role: 'ORDER_ADMIN' }).expect(201);
    const token = await invitationToken('olive@example.com');
    expect((await ctx.prisma.adminInvitation.findFirstOrThrow()).tokenHash).not.toContain(token); // hashed

    const info = await ctx.http().get(`${A}/invitation`).query({ token }).expect(200);
    expect(info.body).toMatchObject({ email: 'olive@example.com', role: 'ORDER_ADMIN' });
    await ctx.http().post(`${A}/invitation/accept`).send({ token, password: 'weak' }).expect(400);
    const accepted = await ctx.http().post(`${A}/invitation/accept`).send({ token, password: 'Olive-Strong-Pass-1!' }).expect(200);
    // Single use.
    await ctx.http().post(`${A}/invitation/accept`).send({ token, password: 'Olive-Strong-Pass-1!' }).expect(400);
    await ctx.http().get(`${A}/invitation`).query({ token }).expect(400);

    // No access before 2FA is enrolled.
    const early = await login('olive@example.com', 'Olive-Strong-Pass-1!').expect(200);
    expect(early.body.step).toBe('enroll');
    // A newer password check replaces the older challenge: the invitation's own is now dead.
    await ctx.http().post(`${A}/2fa/enroll/start`).send({ challengeToken: accepted.body.challengeToken }).expect(401);
    const challengeToken = early.body.challengeToken as string;
    const start = await ctx.http().post(`${A}/2fa/enroll/start`).send({ challengeToken }).expect(200);
    const secret = (start.body.manualKey as string).replace(/\s/g, '');
    await ctx.http().post(`${A}/2fa/enroll/confirm`).send({ challengeToken, code: code(secret) }).expect(200);
    const done = await ctx.http().post(`${A}/2fa/enroll/complete`).send({ challengeToken }).expect(200);
    await ctx.http().get('/api/v1/admin/orders').set(auth(done.body.accessToken)).expect(200);
    await ctx.http().get('/api/v1/admin/products').set(auth(done.body.accessToken)).expect(403);
    await ctx.http().get('/api/v1/admin/administrators').set(auth(done.body.accessToken)).expect(403);
  });

  it('invitations: 24 h expiry, resend replaces the old link, cancel kills it, no duplicates, customers are not promoted', async () => {
    const superToken = await createAdmin(ctx, 'super2@example.com', 'SUPER_ADMIN');
    const invite = (email: string, role = 'FULL_ADMIN') =>
      ctx.http().post('/api/v1/admin/administrators/invitations').set(auth(superToken)).send({ name: 'Invitee', email, role });

    await registerCustomer(ctx, 'shopper@example.com'); // an existing customer
    await invite('shopper@example.com').expect(201);
    expect(await ctx.prisma.adminUser.count({ where: { email: 'shopper@example.com' } })).toBe(0); // not an admin until accepted

    const first = await invitationToken('shopper@example.com');
    const row = await ctx.prisma.adminInvitation.findFirstOrThrow();
    expect(Math.round((row.expiresAt.getTime() - Date.now()) / 3_600_000)).toBe(24);

    await ctx.http().post(`/api/v1/admin/administrators/invitations/${row.id}/resend`).set(auth(superToken)).expect(200);
    const second = await invitationToken('shopper@example.com');
    expect(second).not.toBe(first);
    await ctx.http().get(`${A}/invitation`).query({ token: first }).expect(400); // old link dead

    await ctx.prisma.adminInvitation.updateMany({ where: { cancelledAt: null }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await ctx.http().get(`${A}/invitation`).query({ token: second }).expect(400); // expired

    await invite('cancelme@example.com').expect(201);
    const t = await invitationToken('cancelme@example.com');
    const inv = await ctx.prisma.adminInvitation.findFirstOrThrow({ where: { email: 'cancelme@example.com' } });
    await ctx.http().delete(`/api/v1/admin/administrators/invitations/${inv.id}`).set(auth(superToken)).expect(204);
    await ctx.http().get(`${A}/invitation`).query({ token: t }).expect(400);

    await invite('super2@example.com').expect(409); // already an administrator
    await invite('x@example.com', 'MANAGER').expect(400); // legacy role not assignable
  });

  it('sensitive operations need a recent password + 2FA check', async () => {
    const admin = await rawAdmin('stale@example.com', 'SUPER_ADMIN');
    await ctx.prisma.adminUser.update({ where: { id: admin.id }, data: { totpEnabledAt: new Date() } });
    const stale = await staleToken(admin.id, admin.email, 30);
    const res = await ctx.http().post('/api/v1/admin/administrators/invitations').set(auth(stale)).send({ name: 'Some One', email: 'some@example.com', role: 'FULL_ADMIN' }).expect(403);
    expect(res.body.code ?? res.body.message?.code).toBe('REAUTH_REQUIRED');
    // Reading is allowed without it.
    await ctx.http().get('/api/v1/admin/administrators').set(auth(stale)).expect(200);
  });

  it('privilege escalation and removing the last Super Admin are blocked', async () => {
    const superToken = await createAdmin(ctx, 'only@example.com', 'SUPER_ADMIN');
    const full = await ctx.prisma.adminUser.create({ data: { email: 'full@example.com', name: 'Full', role: 'FULL_ADMIN', passwordHash: 'x', totpEnabledAt: new Date() } });
    const fullToken = await createAdmin(ctx, 'full2@example.com', 'FULL_ADMIN');
    const only = await ctx.prisma.adminUser.findUniqueOrThrow({ where: { email: 'only@example.com' } });

    // A non-super admin cannot promote anyone, including themselves.
    await ctx.http().patch(`/api/v1/admin/administrators/${full.id}`).set(auth(fullToken)).send({ role: 'SUPER_ADMIN' }).expect(403);
    await ctx.http().post('/api/v1/admin/administrators/invitations').set(auth(fullToken)).send({ name: 'Evil', email: 'evil@example.com', role: 'SUPER_ADMIN' }).expect(403);
    // The last Super Admin cannot be demoted or disabled (also not by themselves).
    await ctx.http().patch(`/api/v1/admin/administrators/${only.id}`).set(auth(superToken)).send({ role: 'FULL_ADMIN' }).expect(409);
    await ctx.http().patch(`/api/v1/admin/administrators/${only.id}`).set(auth(superToken)).send({ isActive: false }).expect(409);
    // Normal changes work, and disabling revokes sessions.
    await ctx.http().patch(`/api/v1/admin/administrators/${full.id}`).set(auth(superToken)).send({ role: 'PRODUCT_ADMIN' }).expect(200);
    await ctx.http().patch(`/api/v1/admin/administrators/${full.id}`).set(auth(superToken)).send({ isActive: false }).expect(200);
    expect((await ctx.prisma.adminUser.findUniqueOrThrow({ where: { id: full.id } })).isActive).toBe(false);
    // With a second Super Admin the first may be demoted - but never to change their own role.
    await ctx.prisma.adminUser.create({ data: { email: 'second@example.com', name: 'S2', role: 'SUPER_ADMIN', passwordHash: 'x', totpEnabledAt: new Date() } });
    await ctx.http().patch(`/api/v1/admin/administrators/${only.id}`).set(auth(superToken)).send({ role: 'FULL_ADMIN' }).expect(403);
  });

  it('Super Admin can revoke sessions, start recovery for an admin and read their activity', async () => {
    const superToken = await createAdmin(ctx, 'boss2@example.com', 'SUPER_ADMIN');
    await rawAdmin('target@example.com', 'ORDER_ADMIN');
    const { accessToken } = await enrol('target@example.com');
    const target = await ctx.prisma.adminUser.findUniqueOrThrow({ where: { email: 'target@example.com' } });
    await ctx.http().post(`/api/v1/admin/administrators/${target.id}/revoke-sessions`).set(auth(superToken)).expect(200);
    await ctx.http().get('/api/v1/admin/orders').set(auth(accessToken)).expect(401);

    // Recovery: the old password and 2FA stop working; only the e-mailed link re-enrols.
    await ctx.http().post(`/api/v1/admin/administrators/${target.id}/recovery`).set(auth(superToken)).expect(200);
    await login('target@example.com').expect(401);
    const token = await invitationToken('target@example.com');
    const acc = await ctx.http().post(`${A}/invitation/accept`).send({ token, password: 'Recovered-Pass-5!' }).expect(200);
    expect(acc.body.challengeToken).toBeTruthy();
    expect((await ctx.prisma.adminUser.findUniqueOrThrow({ where: { id: target.id } })).totpEnabledAt).toBeNull();

    const activity = await ctx.http().get(`/api/v1/admin/administrators/${target.id}/activity`).set(auth(superToken)).expect(200);
    expect(activity.body.map((a: { action: string }) => a.action)).toEqual(expect.arrayContaining(['admin.recovery_started', 'admin.sessions_revoked']));
    // Super Admins are recovered by the server-side command, not through the UI.
    const boss = await ctx.prisma.adminUser.findUniqueOrThrow({ where: { email: 'boss2@example.com' } });
    await ctx.http().post(`/api/v1/admin/administrators/${boss.id}/recovery`).set(auth(superToken)).expect(403);
  });

  // ───────────────────────── audit log ─────────────────────────

  it('records security events without ever storing secrets', async () => {
    const admin = await rawAdmin('audit@example.com');
    await login('audit@example.com', 'wrong').expect(401);
    const { secret, recoveryCodes } = await enrol('audit@example.com');
    const l = await login('audit@example.com').expect(200);
    await ctx.http().post(`${A}/2fa/verify`).send({ challengeToken: l.body.challengeToken, code: '111111' }).expect(401);
    await ctx.http().post(`${A}/2fa/verify`).send({ challengeToken: l.body.challengeToken, recoveryCode: recoveryCodes[2] }).expect(200);

    const logs = await ctx.prisma.auditLog.findMany({ where: { entityType: 'AdminSecurity' }, orderBy: { createdAt: 'asc' } });
    const actions = logs.map((x) => `${x.action}:${x.result}`);
    expect(actions).toEqual(expect.arrayContaining([
      'admin.login:FAILURE', 'admin.2fa_enroll:SUCCESS', 'admin.login:SUCCESS', 'admin.2fa_verify:FAILURE', 'admin.recovery_code_used:SUCCESS',
    ]));
    for (const row of logs) {
      expect(row.ip === null || typeof row.ip === 'string').toBe(true);
      expect(row.requestId).toBeDefined();
    }
    const dump = JSON.stringify(logs);
    expect(dump).not.toContain(secret);
    expect(dump).not.toContain(PASSWORD);
    for (const c of recoveryCodes) expect(dump).not.toContain(c);
    expect(logs.some((x) => x.adminUserId === admin.id)).toBe(true);
  });

  it('the audit log is readable only by Super Admins', async () => {
    const superToken = await createAdmin(ctx, 'sa@example.com', 'SUPER_ADMIN');
    const full = await createAdmin(ctx, 'fa@example.com', 'FULL_ADMIN');
    await ctx.http().get('/api/v1/admin/audit-logs').set(auth(superToken)).expect(200);
    await ctx.http().get('/api/v1/admin/audit-logs').set(auth(full)).expect(403);
  });

  // ───────────────────────── production safety ─────────────────────────

  it('refuses to start in production while a demo administrator exists', async () => {
    await rawAdmin('e2e.admin@example.com');
    const config = { get: (k: string) => (k === 'NODE_ENV' ? 'production' : undefined) };
    const mod = new AdminAuthModule(ctx.prisma as never, config as never);
    await expect(mod.onModuleInit()).rejects.toThrow(/demo administrator/i);
    await ctx.prisma.adminUser.deleteMany();
    await expect(mod.onModuleInit()).resolves.toBeUndefined();
    const dev = new AdminAuthModule(ctx.prisma as never, { get: () => 'development' } as never);
    await rawAdmin('e2e.admin@example.com');
    await expect(dev.onModuleInit()).resolves.toBeUndefined();
  });
});
