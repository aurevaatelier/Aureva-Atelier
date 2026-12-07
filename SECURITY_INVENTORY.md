# Security inventory — Aureva Atelier

Audit date: 2026-11-28 · Branch: `security/final-audit` (from `feature/product-reviews` @ `0d191ef`)

This is the Phase 1 map of what the application is made of, where its trust boundaries are and
which data is sensitive. Findings are in `SECURITY_AUDIT.md`; every endpoint is listed in
`API_SECURITY_MATRIX.md`.

## 1. Architecture

| Part                  | Technology                                                                                                 | Where it runs (planned)                                           |
| --------------------- | ---------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| Storefront + admin UI | Next.js (App Router) — upgraded in this audit from 14.2.35 to 15.5.x, React 19                             | Vercel (`apps/web/vercel.json`)                                   |
| API                   | NestJS — upgraded in this audit from 10.4 to 11.2, Express 5                                               | Render web service (`render.yaml`)                                |
| Database              | PostgreSQL 16 via Prisma 5                                                                                 | Render managed Postgres, private network only (`ipAllowList: []`) |
| Shared code           | `packages/shared` — zod schemas, types, pure helpers                                                       | compiled into both apps                                           |
| Images / video        | Cloudinary (product photos public; review photos `type: private`, signed URLs)                             | SaaS                                                              |
| E-mail                | Resend (outbox table + background worker; no key ⇒ queued, not sent)                                       | SaaS                                                              |
| Monitoring            | Sentry (no-op without DSN)                                                                                 | SaaS                                                              |
| CI/CD                 | GitHub Actions `ci.yml` (lint, typecheck, build, API tests, e2e) → `deploy.yml` (Render hook + Vercel CLI) | GitHub                                                            |

The storefront and admin console are one Next.js app on one origin (`/admin/*`). The API is a
separate origin; the browser calls it with `Authorization: Bearer` tokens (no cookies), so CORS is
an explicit allow-list and CSRF does not apply to the API (see `SECURITY_AUDIT.md` §CSRF).

**Not present (yet):** no online payment gateway (only cash on delivery; `ONLINE` is disabled in
`checkout/config`), no courier integration, no OTP / SMS, no admin MFA, no admin-user management
endpoints (admins are created by the seed script / directly in the database).

## 2. Frontend routes (`apps/web/src/app`)

| Area           | Routes                                                                                                                                                                                               | Rendering / data                                                                                 |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Storefront     | `/`, `/shop`, `/new-arrivals`, `/best-sellers`, `/collections`, `/collections/[slug]`, `/products/[slug]`, `/search`, `/[section]/[[...rest]]`, `/about-us`, `/returns`, `/status`, `/design-system` | server-rendered from public API data, 60 s revalidation                                          |
| Shopper        | `/cart`, `/checkout`, `/order-confirmation/[orderNumber]` (guest: `?token=`), `/wishlist`                                                                                                            | client components; bag identified by `X-Cart-Token`                                              |
| Account        | `/account`, `/account/*` (orders, track, addresses, reviews, reset-password)                                                                                                                         | client components, customer token in `localStorage`                                              |
| Admin          | `/admin`, `/admin/homepage`, `/admin/orders`, `/admin/orders/[orderId]`, `/admin/reviews`, `/admin/preview/[id]`, `/admin/preview/homepage`                                                          | client components, admin token in `sessionStorage`; **all authorisation is enforced by the API** |
| Route handlers | `POST /api/revalidate` (admin token verified by calling the API), `POST /api/revalidate/ratings` (customer token verified by the API, throttled)                                                     | server                                                                                           |
| SEO            | `robots.ts`, `sitemap.ts`                                                                                                                                                                            | `SITE_INDEXING=allow` required to be indexed at all                                              |

The frontend admin "guard" is cosmetic only (no token ⇒ sign-in form). It is not a security
control and the audit does not rely on it.

## 3. Backend API

133 endpoints (+5 legacy aliases under `/account/addresses`) in 18 controllers, all under
`/api/v1`. Default-deny: `JwtAuthGuard` is a global guard; only handlers marked `@Public()` skip it.

| Group                                                                                    | Count | Guard                                | Notes                                                                                                                       |
| ---------------------------------------------------------------------------------------- | ----- | ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| Public catalogue, reviews (read), homepage, health, delivery, newsletter, guest wishlist | 20    | `@Public()`                          | read-only except newsletter subscribe                                                                                       |
| Auth                                                                                     | 8     | `@Public()`, 5–10 req/min/IP         | login, admin login, register, refresh, logout, forgot/reset password, config                                                |
| Cart & checkout                                                                          | 10    | `@Public()` + `OptionalAuthGuard`    | guest identified by 48-hex-char cart token; prices always server-side                                                       |
| Guest order view                                                                         | 2     | `@Public()` + `OptionalAuthGuard`    | owner's token or the order's secret access token                                                                            |
| Customer                                                                                 | 34    | JWT + `CustomerGuard`                | account, addresses, orders (cancel/return), wishlist, reviews, reminders                                                    |
| Admin                                                                                    | 59    | JWT + `AdminGuard` (+ `@AdminRoles`) | catalogue, SKU/variants, images, inventory, pricing, coupons, shipping, homepage CMS, orders, refunds, reviews, maintenance |

Roles: `SUPER_ADMIN`, `MANAGER` (all writes), `SUPPORT` (read + order notes only).
`AdminGuard` re-reads the admin row on every request, so deactivation is immediate.

## 4. Authentication & session mechanisms

| Mechanism               | Implementation                                                                                                                                                                                                                                        |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Password storage        | bcrypt, cost 12 (`bcryptjs`)                                                                                                                                                                                                                          |
| Password policy         | 8–72 chars, a letter and a digit (`passwordSchema`)                                                                                                                                                                                                   |
| Access token            | JWT HS256, 15 min, `{sub, email, type: 'user'                                                                                                                                                                                                         | 'admin'}`, secret `JWT_ACCESS_SECRET` |
| Refresh token           | JWT HS256, 7 days, separate secret, `jti`; SHA-256 stored in `refresh_tokens`; rotated on every use; reuse ⇒ all sessions revoked                                                                                                                     |
| Logout                  | revokes the presented refresh token (access token expires naturally ≤ 15 min)                                                                                                                                                                         |
| Password reset          | 256-bit random token, SHA-256 stored, 60 min, single use, newest-only, 3/hour/account, generic response                                                                                                                                               |
| Password change         | requires current password, deletes all other refresh tokens                                                                                                                                                                                           |
| Brute force             | 10 req/min/IP on auth routes (`@nestjs/throttler`), **plus (new) database-backed lockout** per 15 min: per account + client IP (customer 10, admin 5) and per account across all IPs (customer 50, admin 25); identical behaviour for unknown e-mails |
| Guest order access      | per-order secret token in the confirmation link — **(new) 256-bit CSPRNG** instead of `cuid()`                                                                                                                                                        |
| Token storage (browser) | customer: `localStorage`; admin: `sessionStorage` — see REMAINING_RISKS R-03                                                                                                                                                                          |
| Admin MFA               | **not implemented** — REMAINING_RISKS R-01                                                                                                                                                                                                            |

## 5. Data model & sensitive data (Prisma, 15 migrations)

| Data               | Tables                                                                                                         | Sensitivity        | Protection                                                                          |
| ------------------ | -------------------------------------------------------------------------------------------------------------- | ------------------ | ----------------------------------------------------------------------------------- |
| Credentials        | `users.passwordHash`, `admin_users.passwordHash`                                                               | secret             | bcrypt-12; never selected into responses                                            |
| Session secrets    | `refresh_tokens.tokenHash`, `password_reset_tokens.tokenHash`                                                  | secret             | only SHA-256 stored                                                                 |
| Guest order secret | `orders.accessToken`                                                                                           | secret (bearer)    | unique; random; scrubbed from logs                                                  |
| Customer PII       | `users` (email, name, phone), `addresses`, `orders` (email, phone, address snapshot), `newsletter_subscribers` | personal           | ownership checks on every read; `private, no-store` responses                       |
| Payment            | `payments` (provider, method, status, amount, provider ids)                                                    | financial metadata | **no card data or CVV is stored anywhere** (no card flow exists)                    |
| Reviews            | `reviews`, `review_photos` (private Cloudinary ids), votes, reports                                            | user content       | escaped on render; photos re-encoded and served via signed URLs                     |
| Security log       | `audit_logs` (admin actions; **(new)** sign-in failures keyed by a hash, never the e-mail)                     | internal           | admin-only by absence of any read endpoint; pruned after 90 days for login failures |

Integrity is enforced in the database as well as in code: CHECK constraints (non-negative stock,
`reservedQuantity ≤ quantity`, coupon `usedCount ≤ usageLimit`, non-negative money, rating 1–5,
positive quantities, positive refunds, sale < regular price, SKU format), unique keys (SKU,
idempotency key, order number, access token, provider payment/refund ids, one review per
product per customer, one default address per customer) and an order-number sequence.

## 6. Third-party integrations

| Service               | Direction                                                                                                                                | Credentials                                                   | Notes                                                                     |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Cloudinary            | API → Cloudinary (uploads, rename, destroy); browser → Cloudinary (admin video upload with a signed, short-lived ticket; image delivery) | `CLOUDINARY_URL` (server only)                                | review photos private + signed URLs; product images public                |
| Resend                | API → Resend                                                                                                                             | `RESEND_API_KEY` (server only)                                | HTML-escaped templates                                                    |
| Sentry                | API and browser → Sentry                                                                                                                 | DSN (public by design), `SENTRY_AUTH_TOKEN` (build-time only) | request bodies, cookies, auth headers and sensitive query values scrubbed |
| Razorpay / Shiprocket | not integrated                                                                                                                           | placeholders only in `render.yaml` comments                   | Phase 3 / 4                                                               |

No server-side request is ever made to a URL supplied by a user (no SSRF surface found).

## 7. Deployment configuration inspected

`render.yaml`, `apps/web/vercel.json`, `infrastructure/docker/api.Dockerfile` (multi-stage,
non-root `node` user), `infrastructure/docker/docker-compose.yml` (local only),
`.github/workflows/ci.yml` (`permissions: contents: read`), `.github/workflows/deploy.yml`
(secrets via `${{ secrets.* }}`, runs only after CI succeeds on `main`),
`infrastructure/db/backup.sh`, `restore-check.sh`, `.env.example`, `.env.production.example`.
The live Render/Vercel/Sentry/DNS configuration does **not** exist yet and was not inspected —
see `PRODUCTION_CHECKLIST.md`.

## 8. Trust boundaries

```
 Browser (untrusted) ──HTTPS──▶ Next.js on Vercel ──(server fetch, public data only)──▶ API
     │                                                                                   ▲
     └──────────────HTTPS + Bearer token / X-Cart-Token (CORS allow-list)────────────────┘
 API ──private network──▶ PostgreSQL        API ──HTTPS──▶ Cloudinary / Resend / Sentry
 Admin browser ──(signed upload ticket)──▶ Cloudinary
```

1. **Internet → API**: every request is untrusted; zod validation (unknown keys stripped), global
   JWT guard, per-route customer/admin guards, ownership filters in queries, throttling.
2. **Customer ↔ customer**: separated by `userId` from the verified token in every query;
   foreign ids behave as "not found".
3. **Customer → admin**: separate token type and credential store; `AdminGuard` checks type and
   the live admin row.
4. **Admin role tiers**: `@AdminRoles` on every write.
5. **API → database**: Prisma parameterised queries; the 25 raw-SQL sites all use tagged
   templates (no `$queryRawUnsafe` in application code).
6. **Browser → third parties**: limited by the new Content-Security-Policy.
