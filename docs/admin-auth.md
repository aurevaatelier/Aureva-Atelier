# Admin authentication, roles and two-factor sign-in

Administrators sign in at **/admin/login** with email + password, then a mandatory 6-digit
authenticator (TOTP) code. There is no public admin registration and no default admin.

## First Super Admin (production, one time)

Run against the production database (Render shell, or locally with the production `DATABASE_URL`):

```
npm run admin:create-super -w @aureva/api
```

It asks for name, email and a masked password (nothing is echoed or logged), refuses to run if a
Super Admin already exists, and stores only a bcrypt hash. The new admin must scan a QR code and
save 10 recovery codes on first sign-in before the dashboard opens.

`npm run db:seed` creates an admin only outside production, and only if `ADMIN_EMAIL` and
`ADMIN_PASSWORD` are set. Leave both unset on Render.

## Environment variables

| Variable | Notes |
| --- | --- |
| `TOTP_ENCRYPTION_KEY` | **Required in production.** 32 random bytes: `openssl rand -base64 32`. Dedicated (not a JWT secret). Back it up; losing it forces every admin to re-enrol. |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` | Already required: 64+ random chars, different. |
| `ADMIN_ACCESS_TTL` | Access token lifetime (default `15m`). |
| `ADMIN_IDLE_TIMEOUT_MINUTES` | Idle limit (default 60). |
| `ADMIN_SESSION_MAX_HOURS` | Absolute session limit (default 12). |
| `ADMIN_INVITE_TTL_HOURS` | Invitation lifetime (default 24). |
| `ADMIN_RESET_TTL_MINUTES` | Password-reset link lifetime (default 30). |
| `ADMIN_COOKIE_SAMESITE` | `strict` (default, same-site). Use `none` only with HTTPS for separate domains. |
| `ADMIN_COOKIE_DOMAIN` | Optional. |
| `CORS_ORIGINS`, `APP_URL` | Must be the https storefront origin(s). Invitation and reset links use `APP_URL`. |
| Web: `NEXT_PUBLIC_API_URL`, `API_PROXY_TARGET` | Recommended same-origin setup below. |

## Roles (enforced on the API, deny by default)

| Role | Can do |
| --- | --- |
| SUPER_ADMIN | Everything, including administrators, roles, recovery and the audit log |
| FULL_ADMIN | All store management; cannot manage administrators |
| PRODUCT_ADMIN | Catalogue, products, categories, collections, inventory, homepage |
| ORDER_ADMIN | Orders, fulfilment, returns, customer lookups |
| CONTENT_ADMIN | Homepage content, reviews moderation |

The exact permission map is `apps/api/src/admin/permissions.ts`. Role, disable and session-revoke
changes apply on the next request (the guard re-reads the database every time).

## How sessions work

- Access token: 15 min, held in memory only (never `localStorage`).
- Refresh token: HttpOnly, Secure, SameSite cookie scoped to `/api/v1/admin-auth`; rotated on each
  use, reuse of an old token revokes the whole session family. CSRF: double-submit cookie + Origin check.
- Idle and absolute timeouts end the session; a new 2FA challenge is required.
- Sensitive actions (change role, disable, recover, change password, regenerate codes) ask for the
  password and a fresh code if the last check is older than 10 minutes.
- Passwords are bcrypt-hashed; TOTP secrets are AES-256-GCM encrypted; recovery codes, invitation
  tokens and reset tokens are stored only as hashes and are single-use. Audit logs never contain secrets.

## Everyday operations

- **Add an admin:** Administrators → Invite administrator → choose role. They get an email link
  (24 h, single use), set a password and enrol 2FA. Without e-mail configured, the invitation is
  queued in the database but not sent.
- **Lost phone:** sign in with a recovery code (each works once), then My security → Replace authenticator.
- **Lost phone and recovery codes:** a Super Admin opens Administrators → Recover for that person
  (clears 2FA; they re-enrol at next sign-in and all their sessions end).
- **Lost the only Super Admin:** on the server run `npm run admin:recover -w @aureva/api`
  (requires database access; prompts for the email and a new masked password, removes 2FA and recovery codes, revokes sessions, writes an audit entry).
- **Forgot password:** /admin/forgot-password. A reset never skips 2FA.

## Same-origin deployment (Vercel + Render)

Set on Vercel: `NEXT_PUBLIC_API_URL=/api/v1` and `API_PROXY_TARGET=https://<api>.onrender.com`.
The browser then only talks to the storefront domain, so the admin cookie is first-party and no
CORS is needed. `/admin` is `noindex`, disallowed in `robots.txt` and absent from the sitemap.

## Migration

`apps/api/prisma/migrations/20261207100000_admin_auth_2fa` is additive (new tables and columns,
nothing dropped). Apply with `npx prisma migrate deploy` (never `migrate reset`). Existing admin
accounts keep their password and legacy role, and must enrol 2FA at next sign-in; a Super Admin should
reassign them to one of the new roles.
