# Security audit — Aureva Atelier

**Date:** 2026-11-28 · **Scope:** the whole repository (API, storefront, admin, shared package,
database schema and migrations, CI/CD and deployment files) · **Branch:** `security/final-audit`
(from `feature/product-reviews` @ `0d191ef`) · **Method:** code inspection, reproduction tests
written _before_ each fix, fixes, regression tests, an independent second audit, and browser tests.

> **Verdict: NOT READY for production release.**
> No critical or high _application_ vulnerability remains open in the code, but the release gate
> fails on: (1) **no admin multi-factor authentication** (F-14, High — ASVS 4.3.1), and (2)
> **critical production controls cannot be verified** because the production environment does not
> exist yet (HTTPS/TLS, database network isolation, trusted-proxy hop count, backups, monitoring).
> See §7. This report does not claim the application is "secure"; it records what was tested.

Companion documents: `SECURITY_INVENTORY.md` (architecture), `THREAT_MODEL.md`,
`API_SECURITY_MATRIX.md` (all 133 endpoints), `SECURITY_TEST_RESULTS.md` (commands and results),
`REMAINING_RISKS.md`, `PRODUCTION_CHECKLIST.md`, `INCIDENT_RESPONSE.md`. Raw evidence summaries
are in `docs/security/evidence/`.

## 1. Summary

|                                      | Count                                                |
| ------------------------------------ | ---------------------------------------------------- |
| Findings identified                  | **30**                                               |
| Critical                             | 1                                                    |
| High                                 | 2                                                    |
| Medium                               | 6                                                    |
| Low                                  | 16                                                   |
| Informational                        | 5                                                    |
| **Fixed and verified**               | **17** (1 critical, 1 high, 4 medium, 9 low, 2 info) |
| Open (documented in REMAINING_RISKS) | **13** (1 high, 2 medium, 7 low, 3 info)             |

Severity is this audit's assessment of impact × likelihood for this application, not the CVSS of a
package advisory. Where a scanner rates something differently, both are given.

**What was already done well** (verified, not assumed): global default-deny authentication;
per-request admin re-check; object-level authorisation on every customer route (proven by the new
route walk); server-side pricing with an amount-free checkout body; idempotent, race-safe order
placement; database CHECK and UNIQUE constraints for stock, coupons, money and reviews; hashed
refresh/reset tokens with rotation and reuse detection; magic-byte upload validation; log
redaction; production boot refusing placeholder secrets; no secrets in git history.

## 2. Findings

`Fixed` = fix implemented, regression test added, test executed and passing, verified a second
way. Evidence references point to `SECURITY_TEST_RESULTS.md` (§ numbers) and test names in
`apps/api/test/security-audit.spec.ts`.

### Critical

**F-10 — Next.js 14.2.35 with known critical advisories (incl. unauthenticated RCE in the image optimizer) — FIXED**

- _Where:_ `apps/web` (`next@14.2.35`), `/_next/image` is used by 29 components with AVIF enabled.
- _Root cause:_ framework two majors behind; 26 advisories (GHSA-2xp9-vwfh-vxw4, GHSA-2464-fhr4-w9xw, GHSA-p293-qw3h-jr36 RCE; SSRF, request smuggling, cache poisoning, DoS).
- _Fix (approved by the owner):_ upgraded to **Next 15.5.29 + React 19.3** (every listed advisory's fixed range). Migrated 12 route files to async `params`/`searchParams`, React 19 `useRef` typings; fixed lockfile hoisting so exactly one React/`@types/react` exists.
- _Verification:_ `npm audit` no longer reports any Next advisory except a moderate inherited from its bundled build-time PostCSS (F-12); web typecheck, lint, production build, 36/36 e2e, production-mode CSP smoke; `/_next/image` refuses non-allow-listed hosts (400).

### High

**F-11 — NestJS 10 / multer / body-parser denial-of-service advisories — FIXED**

- _Root cause:_ `@nestjs/platform-express@10` pinned `multer@2.0.2` (9 DoS advisories) and Express 4 / `body-parser@1.20` (compressed-body DoS).
- _Fix (approved):_ upgraded the NestJS family to **11.2.12** (Express 5.2.1, multer 2.5.0, body-parser 2.4.0), `@nestjs/config` 4, `jwt` 11, `passport` 11, `swagger` 11, `terminus` 11, `cli` 11.
- _Upgrade defect found and fixed:_ the first install left `@nestjs/platform-express` nested under `apps/api`, so the hoisted `@nestjs/core` could not load it — **`node dist/main.js` would have failed in production** (jest's resolver masked it; the e2e API boot exposed it). Fixed by hoisting; the compiled API was then booted with `node dist/main.js` and probed.
- _Verification:_ 337/337 API tests, 36/36 e2e, compiled-API boot + health/headers/CORS probe.

**F-14 — No multi-factor authentication for administrators — OPEN (R-01)**

- ASVS 4.3.1 requires MFA on administrative interfaces. Admin accounts are protected by password
  (bcrypt-12), the new lockout, and per-request `isActive` checks only. Needs a TOTP enrolment flow,
  a schema change and an admin UI — a feature, not a patch; left for an owner decision.

### Medium

**F-01 — Open redirect after sign-in / registration (CWE-601) — FIXED**

- _Where:_ `apps/web/src/components/account/auth/auth-forms.tsx` `safeNext`.
- _Root cause:_ `?next=` was accepted if it started with `/` but not `//`; browsers treat `\` as `/` and drop tabs, so `/\evil.com` and `/%09/evil.com` resolve to `https://evil.com/` (reproduced: `scratchpad` URL-parser check and the failing tests below).
- _Fix:_ new `safeRelativePath` in `packages/shared/src/redirect.ts`: rejects backslashes and control characters and requires the value to resolve to the same origin.
- _Verification:_ 11 unit cases (3 failed before the fix); browser check in production mode — `/account?next=/%5Cevil.example` stays on site.

**F-03 — Suspended customers and deactivated admins could keep refreshing their session (CWE-613) — FIXED**

- _Where:_ `AuthService.refresh` (`apps/api/src/auth/auth.service.ts`).
- _Root cause:_ refresh validated the token row but never the account status, so a suspended customer kept full access indefinitely through refresh.
- _Fix:_ refresh checks `users.status = ACTIVE` / `admin_users.isActive`, and that the stored token belongs to the token's subject.
- _Verification:_ 2 tests (both failed before the fix); access tokens still live up to 15 min (R-05).

**F-05 — No per-account protection against brute force / credential stuffing (CWE-307) — FIXED (and refined by the second audit)**

- _Root cause:_ only a per-IP limit (10/min), which a distributed attack bypasses.
- _Fix:_ sign-in failures are recorded in `audit_logs` (keyed by a SHA-256 of the e-mail, never the address) and checked before the password: per **account + client IP** (customer 10, admin 5 per 15 min) and per **account across all IPs** (customer 50, admin 25). Unknown e-mails behave identically. Response: 429 `LOGIN_LOCKED`.
- _Second-audit correction:_ the first version locked the account for everyone after 5 admin failures — an attacker could keep the real admin locked out indefinitely. The per-source/per-account split removes that while still stopping distributed attacks.
- _Verification:_ 5 tests (lockout, admin lockout + log contents, unknown-address parity, attacker-IP cannot lock owner, distributed attack still locks).

**F-08 — No Content-Security-Policy on the storefront and admin (CWE-1021, defence in depth for CWE-79) — FIXED**

- _Fix:_ `apps/web/next.config.mjs` sends a CSP: scripts/styles self only, images/media self + Cloudinary, `connect-src` self + API origin + Cloudinary upload + Sentry, `frame-ancestors 'none'` (`'self'` only for the admin draft preview), `object-src 'none'`, `base-uri`/`form-action 'self'`, `upgrade-insecure-requests` when the API is https. `'unsafe-inline'` for scripts remains (App Router bootstrap without nonces — R-02).
- _Verification:_ headers read from `next start`; Chrome smoke test of storefront, bag, customer and admin sign-in, admin pages — **0 CSP violations, 0 page errors**; 36/36 e2e with the development policy.

**F-15 — Session tokens in Web Storage (customer `localStorage`, admin `sessionStorage`) — OPEN (R-03)**

- Any XSS could read tokens. Mitigated (not removed) by React escaping and the new CSP. Moving to `httpOnly` cookies is an architectural change already planned for a later phase.

**F-27 — Application connects to PostgreSQL as the database owner — OPEN (R-08)**

- Render's default role owns the schema; the running API therefore has DDL rights it does not need. Requires separate migration and runtime roles in the hosting account (not created yet).

### Low

| ID   | Finding                                                                                                                                                                                                                                                        | Status                                | Fix / reason                                                                                                                                                                                                              |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F-02 | Guest-order access token from `cuid()` (time + counter + ~41 random bits; ASVS 3.2.2 needs ≥ 64) — CWE-330                                                                                                                                                     | **Fixed**                             | `randomBytes(32)` (256-bit) per new order; constant-time comparison; non-string tokens rejected. Existing orders keep old tokens (R-10).                                                                                  |
| F-04 | Refresh token could be redeemed by several simultaneous requests (CWE-367)                                                                                                                                                                                     | **Fixed**                             | atomic `updateMany … WHERE revokedAt IS NULL`; losers get 401 (reproduced: >1 success before).                                                                                                                            |
| F-06 | Sign-in response time revealed registered e-mails (~6 ms vs ~390 ms) — CWE-208                                                                                                                                                                                 | **Fixed**                             | dummy bcrypt comparison for unknown e-mails and suspended accounts.                                                                                                                                                       |
| F-07 | Registration answers 409 for an existing e-mail (CWE-204)                                                                                                                                                                                                      | Open (R-06)                           | UX trade-off; rate-limited 10/min/IP. Removing it needs e-mail verification.                                                                                                                                              |
| F-09 | Personal and admin API responses and admin pages had no `no-store` (CWE-524)                                                                                                                                                                                   | **Fixed**                             | `PrivateCacheInterceptor` (`private, no-store`); `/admin/*` rendered dynamically (`no-store`) and `X-Robots-Tag: noindex`.                                                                                                |
| F-12 | Remaining dependency advisories that need further majors: `zod@3` (tool: High — memory exhaustion on oversized collections), `postcss` in Next's build (tool: High, build-time only), `next` (moderate via that PostCSS), `@nestjs/cli` dev tooling (moderate) | Open (R-04)                           | Assessed Low: request bodies are capped at 100 kB (tested 413) and arrays carry `.max()`; PostCSS only processes the shop's own CSS at build time; the CLI never runs in production.                                      |
| F-13 | Local Postgres published on all interfaces with a well-known password                                                                                                                                                                                          | **Fixed**                             | compose binds `127.0.0.1` (applies when the container is recreated).                                                                                                                                                      |
| F-16 | `GET /wishlist/guest-products?ids=a&ids=b` → 500 (type confusion, CWE-20)                                                                                                                                                                                      | **Fixed**                             | array/string normalisation.                                                                                                                                                                                               |
| F-19 | No security event log for failed sign-ins, denied access, rate limits (CWE-778)                                                                                                                                                                                | **Fixed**                             | structured `warn` events (`auth.login_failed`, `auth.login_locked`, `auth.refresh_reuse`, `auth.refresh_inactive`, `security.unauthenticated/forbidden/rate_limited`) without credentials; failures also in `audit_logs`. |
| F-20 | Per-customer coupon limit is per e-mail for guests — a new e-mail per order bypasses it                                                                                                                                                                        | Open (R-07)                           | business decision (require sign-in for limited coupons, or phone-based limits).                                                                                                                                           |
| F-21 | Simultaneous orders could all redeem a once-per-customer coupon (CWE-362)                                                                                                                                                                                      | **Fixed**                             | transaction-scoped advisory lock per (coupon, customer); reproduced 3/3 before, 1/3 after.                                                                                                                                |
| F-22 | Request body over 100 kB answered **500** and reported to Sentry as an unhandled exception (CWE-755; monitoring-quota abuse)                                                                                                                                   | **Fixed** (found in the second audit) | filter maps body-parser 4xx errors to their status (413).                                                                                                                                                                 |
| F-23 | Newsletter subscribe re-subscribes an address that had opted out, without confirmation                                                                                                                                                                         | Open (R-13)                           | needs double opt-in e-mail.                                                                                                                                                                                               |
| F-28 | Rate limits are in-memory per API instance                                                                                                                                                                                                                     | Open (R-09)                           | correct for one instance; use Redis storage or an edge rule before scaling out. Sign-in lockout is database-backed and already shared.                                                                                    |
| F-29 | Password policy below ASVS 2.1 (min 8 not 12; composition rules; no breached-password check)                                                                                                                                                                   | Open (R-16)                           | owner policy decision; changing it affects sign-up conversion.                                                                                                                                                            |
| F-30 | No notification e-mail after a password change or reset (ASVS 2.2.3)                                                                                                                                                                                           | Open (R-17)                           | small feature; e-mail outbox already exists.                                                                                                                                                                              |

### Informational

| ID   | Finding                                                                                       | Status                                                                                                                                      |
| ---- | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| F-17 | JWT algorithm not pinned (an HS512 token signed with the real secret was accepted)            | **Fixed** — `algorithms: ['HS256']` on every verify; sign explicitly HS256                                                                  |
| F-18 | Admin product-photo originals keep EXIF metadata (review photos are re-encoded and stripped)  | Open (R-11)                                                                                                                                 |
| F-24 | Error responses echoed the request URL including `?token=`                                    | **Fixed** — `path` is scrubbed with the existing redactor (tested)                                                                          |
| F-25 | `@scarf/scarf` (via `swagger-ui-dist`) runs an install-time analytics script                  | Open (R-14) — set `SCARF_ANALYTICS=false` in CI/hosting                                                                                     |
| F-26 | `CHECKOUT_THROTTLE_LIMIT` (test-only) is not refused in production like `RATE_LIMIT_OVERRIDE` | Open (R-15)                                                                                                                                 |
| —    | Two admin writes outside role restriction                                                     | Verified as intended: `POST /admin/orders/:id/notes` (SUPPORT allowed by design) and `POST /admin/homepage/media/:id/refresh` (status poll) |

(30 findings: F-10 critical; F-11, F-14 high; F-01/03/05/08/15/27 medium; 16 low; F-17/18/24/25/26
informational. The role-review row is a confirmation, not a finding. IDs are stable references
used across all documents.)

## 3. Areas audited with no vulnerability found

| Area                                                                                                   | Evidence                                                                                                                                                                                                        |
| ------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Function-level authorisation                                                                           | route walk over all 133 routes: anonymous ⇒ 401 (93), customer on admin ⇒ 403 (59), SUPPORT on admin writes ⇒ 403, admin on customer routes ⇒ 403 (34)                                                          |
| Object-level authorisation / IDOR (orders, addresses, reviews, photos, reminders, wishlist, bag items) | existing specs (`orders`, `addresses`, `reviews`, `wishlist`, e2e "cannot open someone else's order") + `userId` filters inspected in every service                                                             |
| Mass assignment / privilege escalation                                                                 | new tests: profile and registration ignore `role`, `status`, `email`, `passwordHash`, `emailVerifiedAt`, `type`; no admin-management endpoint exists                                                            |
| SQL injection                                                                                          | Prisma only; all 25 raw SQL sites are tagged templates; probes in search and order lookup                                                                                                                       |
| XSS                                                                                                    | React escaping everywhere; the two `dangerouslySetInnerHTML` uses are JSON-LD with `<` escaped; admin `href`s validated by `isSafeHref`; e-mail templates escaped                                               |
| CSRF                                                                                                   | API uses `Authorization: Bearer`, no cookies, strict CORS allow-list (verified: unknown origin gets no `Access-Control-Allow-Origin`) — not applicable                                                          |
| SSRF                                                                                                   | no server-side request to a user-supplied URL; Next image optimizer limited to `res.cloudinary.com` (and patched, F-10)                                                                                         |
| Prototype pollution                                                                                    | JSON body and query probes (`__proto__`, `constructor.prototype`) do not reach the prototype                                                                                                                    |
| Path traversal / file overwrite                                                                        | uploads go to Cloudinary with server-generated random ids, `overwrite: false`; no local file writes                                                                                                             |
| Price, discount, shipping manipulation                                                                 | checkout body has no amounts; client-sent `total/grandTotal/unitPrice/discount` ignored (tested)                                                                                                                |
| Duplicate orders                                                                                       | idempotency key (unique) + simultaneous double-submit test                                                                                                                                                      |
| Overselling / negative stock                                                                           | conditional stock UPDATEs + CHECK constraints + concurrency tests                                                                                                                                               |
| Refunds                                                                                                | amount fixed to the paid amount; one active refund per order under a row lock; COMPLETED only with a unique provider reference (admin, SUPER_ADMIN/MANAGER)                                                     |
| Reviews                                                                                                | delivered-order proof, one per product per customer (unique index), rating CHECK 1–5, spam screen, 10/min; auto-publish preserved                                                                               |
| Secrets                                                                                                | no real secret in git history or tree; none in the browser bundle; no source maps served; production boot rejects placeholder/short/identical JWT secrets, wildcard/http CORS, `sslmode=disable`, debug logging |
| Payment gateway (signatures, webhooks, replay)                                                         | **Not applicable** — cash on delivery only; `ONLINE` is disabled. Must be audited in Phase 3                                                                                                                    |

## 4. Changes made

| File                                                                                    | Change                                                                                                                                            |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/api/src/auth/auth.service.ts`, `auth.controller.ts`                               | lockout (F-05), dummy bcrypt (F-06), refresh status/owner checks and atomic single use (F-03, F-04), HS256 pinning (F-17), security events (F-19) |
| `apps/api/src/auth/jwt.strategy.ts`, `common/guards/optional-auth.guard.ts`             | `algorithms: ['HS256']`                                                                                                                           |
| `apps/api/src/checkout/checkout.service.ts`                                             | 256-bit order access token (F-02); per-customer coupon lock (F-21)                                                                                |
| `apps/api/src/orders/orders.service.ts`                                                 | constant-time guest token comparison (F-02)                                                                                                       |
| `apps/api/src/wishlist/wishlist.controller.ts`                                          | query normalisation (F-16)                                                                                                                        |
| `apps/api/src/common/interceptors/private-cache.interceptor.ts` (new), `app.module.ts`  | `private, no-store` (F-09)                                                                                                                        |
| `apps/api/src/common/filters/all-exceptions.filter.ts`                                  | security event logging (F-19), scrubbed `path` (F-24), 413 handling (F-22)                                                                        |
| `apps/api/src/maintenance/maintenance.service.ts`                                       | prune sign-in failures older than 90 days                                                                                                         |
| `packages/shared/src/redirect.ts` (new), `index.ts`; `apps/web/.../auth-forms.tsx`      | `safeRelativePath` (F-01)                                                                                                                         |
| `apps/web/next.config.mjs`                                                              | CSP, tightened Permissions-Policy, admin `X-Robots-Tag` (F-08, F-09)                                                                              |
| `apps/web/src/app/admin/layout.tsx` (new)                                               | admin pages dynamic ⇒ `no-store`, `noindex` (F-09)                                                                                                |
| `apps/web/src/components/admin/homepage/homepage-manager.tsx`                           | "Published — the homepage is live" now shown after the storefront cache is refreshed (was shown before; exposed by the upgrade's e2e run)         |
| 12 files under `apps/web/src/app/**/page.tsx`, `catalog-shell.tsx`, `cart-provider.tsx` | Next 15 / React 19 migration (no behaviour change)                                                                                                |
| `apps/api/package.json`, `apps/web/package.json`, `package-lock.json`                   | NestJS 11, Next 15, React 19 (F-10, F-11); `npm audit fix` (non-breaking)                                                                         |
| `infrastructure/docker/docker-compose.yml`                                              | Postgres bound to loopback (F-13)                                                                                                                 |
| `playwright.config.ts`                                                                  | e2e web server starts with an empty data cache (test isolation after the DB reset)                                                                |
| `apps/api/test/security-audit.spec.ts` (new)                                            | 43 security regression tests                                                                                                                      |
| `docs/security/sbom.cdx.json` (new)                                                     | CycloneDX SBOM of production dependencies (129 components)                                                                                        |

No database migration was added; no existing data was changed; no test was disabled or weakened.

## 5. OWASP ASVS 4.0.3 — Level 2 status (selected requirements)

| Req.                              | Requirement (short)                                                               | Status             | Justification                                                                                                     |
| --------------------------------- | --------------------------------------------------------------------------------- | ------------------ | ----------------------------------------------------------------------------------------------------------------- |
| 2.1.1                             | Passwords ≥ 12 characters                                                         | FAILED             | minimum is 8 (F-29)                                                                                               |
| 2.1.7                             | Breached-password check                                                           | FAILED             | not implemented (F-29)                                                                                            |
| 2.1.9                             | No composition rules                                                              | FAILED             | letter + digit required (F-29)                                                                                    |
| 2.2.1                             | Anti-automation on authentication                                                 | VERIFIED           | per-IP throttle + per-account/per-source lockout, tests                                                           |
| 2.2.3                             | Notify after credential changes                                                   | FAILED             | no e-mail on password change/reset (F-30)                                                                         |
| 2.4.1 / 2.4.4                     | Approved password hashing, adequate cost                                          | VERIFIED           | bcrypt cost 12                                                                                                    |
| 2.5.1–2.5.6                       | Recovery: random, time-limited, single-use, no hints                              | VERIFIED           | existing tests (auth.spec)                                                                                        |
| 2.7 / 2.8                         | Out-of-band / OTP                                                                 | NOT APPLICABLE     | no OTP or SMS flows exist                                                                                         |
| 3.2.1                             | New session token on sign-in                                                      | VERIFIED           | tokens minted per login                                                                                           |
| 3.2.2                             | ≥ 64 bits of entropy                                                              | VERIFIED           | signed JWTs; refresh `jti`; guest token now 256 bits (F-02)                                                       |
| 3.2.3                             | Tokens stored securely in the browser                                             | PARTIALLY VERIFIED | admin `sessionStorage` acceptable; customer `localStorage` (F-15)                                                 |
| 3.3.1                             | Logout invalidates the session                                                    | PARTIALLY VERIFIED | refresh revoked; access token valid ≤ 15 min (R-05)                                                               |
| 3.3.2                             | Re-authentication / absolute timeout                                              | PARTIALLY VERIFIED | 7-day refresh with rotation; no absolute lifetime cap                                                             |
| 3.3.3                             | Terminate other sessions after password change                                    | VERIFIED           | auth.spec                                                                                                         |
| 3.3.4                             | User can view and end active sessions                                             | FAILED             | no session list UI (R-05)                                                                                         |
| 3.5.3                             | Stateless tokens use signatures and a fixed algorithm                             | VERIFIED           | HS256 pinned, tampered/`none`/wrong-key tokens rejected (tests)                                                   |
| 4.1.1 / 4.1.2 / 4.1.3 / 4.1.5     | Server-side access control, untamperable attributes, least privilege, fail closed | VERIFIED           | default-deny guard; route walks; role tiers                                                                       |
| 4.2.1                             | IDOR protection                                                                   | VERIFIED           | ownership filters + tests                                                                                         |
| 4.2.2                             | CSRF protection                                                                   | NOT APPLICABLE     | bearer tokens, no cookies                                                                                         |
| 4.3.1                             | MFA on admin interfaces                                                           | FAILED             | F-14                                                                                                              |
| 5.1.1                             | HTTP parameter pollution                                                          | VERIFIED           | F-16 fix + token array test                                                                                       |
| 5.1.2                             | Mass assignment                                                                   | VERIFIED           | tests                                                                                                             |
| 5.1.3 / 5.1.4                     | Allow-list input validation                                                       | VERIFIED           | zod schemas on 70 endpoints; others take no body or path ids only                                                 |
| 5.1.5                             | Redirects to allow-listed destinations only                                       | VERIFIED           | F-01                                                                                                              |
| 5.2.6                             | SSRF protection                                                                   | VERIFIED           | no user-controlled outbound URLs                                                                                  |
| 5.3.3 / 5.3.4                     | Output encoding; parameterised queries                                            | VERIFIED           | React escaping; Prisma                                                                                            |
| 7.1.1 / 7.1.2                     | No credentials or unnecessary PII in logs                                         | VERIFIED           | redaction tests; e-mail hashed in sign-in log                                                                     |
| 7.1.3 / 7.2.1 / 7.2.2             | Security events, authentication and access-control failures logged                | VERIFIED           | F-19 test                                                                                                         |
| 7.3.1                             | Log injection protection                                                          | VERIFIED           | structured JSON logging (pino)                                                                                    |
| 7.4.1                             | Generic error messages                                                            | VERIFIED           | unknown errors ⇒ "Something went wrong"; F-22                                                                     |
| 8.1.1 / 8.2.1                     | Sensitive responses not cached                                                    | VERIFIED           | F-09 tests + header check                                                                                         |
| 8.3.1                             | Sensitive data not in query strings                                               | PARTIALLY VERIFIED | guest order and reset links carry a token in the URL (scrubbed from logs, `no-referrer` on the confirmation page) |
| 9.1.1–9.1.3                       | TLS everywhere, strong configuration                                              | NOT VERIFIED       | production hosts do not exist yet                                                                                 |
| 9.2.2                             | TLS to the database                                                               | PARTIALLY VERIFIED | boot refuses `sslmode=disable`; live connection not inspected                                                     |
| 10.3.2                            | Dependency integrity                                                              | VERIFIED           | lockfile + `npm ci` in CI                                                                                         |
| 12.1.1 / 12.2.1 / 12.4.1 / 12.5.2 | Upload size, content validation, stored outside web root, never executed          | VERIFIED           | hardening/reviews specs, inspection                                                                               |
| 13.1.3                            | No secrets in API URLs                                                            | PARTIALLY VERIFIED | guest order token in query (by design, scrubbed)                                                                  |
| 13.2.1 / 13.2.5                   | Allowed methods; content-type validation                                          | VERIFIED           | CORS method list; Express JSON parsing                                                                            |
| 14.2.1                            | Components up to date                                                             | PARTIALLY VERIFIED | 6 advisories need further majors (F-12)                                                                           |
| 14.3.2 / 14.3.3                   | Debug off in production; no version headers                                       | VERIFIED           | Swagger disabled, log-level guard; `X-Powered-By` absent on API and web                                           |
| 14.4.3                            | Content-Security-Policy                                                           | PARTIALLY VERIFIED | in place; `'unsafe-inline'` for scripts (R-02)                                                                    |
| 14.4.4–14.4.7                     | nosniff, HSTS, Referrer-Policy, frame-ancestors                                   | VERIFIED           | headers read from production builds of both apps                                                                  |
| 14.5.3                            | CORS allow-list                                                                   | VERIFIED           | probe with a foreign origin                                                                                       |

## 6. Independent second audit (Phase 18)

Performed after the fixes, with different methods from the first pass:

1. **Mechanical route inventory** (decorator parser) versus the **runtime router walk** — same 133 routes and 40 public routes.
2. **New authorisation dimension** not covered before: every admin write with a SUPPORT token (403 everywhere except the two intended routes).
3. **Re-examined my own fixes**: found and fixed the targeted-lockout DoS in the first F-05 design; restricted `upgrade-insecure-requests` so local production builds still work; confirmed the private-cache rule does not touch public catalogue caching.
4. **New issues found:** F-22 (413 ⇒ 500), F-23 (newsletter consent), F-29/F-30 (ASVS policy gaps), F-25/F-26 (supply chain / config).
5. **Upgrade regressions found by running the real stack:** duplicate `@nestjs/common` / React / rxjs copies and a non-resolvable HTTP driver (would have broken production boot) — fixed; homepage publish toast shown before the cache refresh — fixed.
6. **Re-checked** every first-pass finding still holds after the major upgrades (full suite re-run on NestJS 11 / Next 15).
7. **Browser-level verification** in production mode (CSP, open redirect) — a different method from the API tests.

## 7. Release gate

| Gate condition                                    | State                                                                                                            |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Unresolved critical vulnerabilities               | none                                                                                                             |
| Unresolved high vulnerabilities                   | **1 — admin MFA missing (F-14)** → blocks                                                                        |
| Authentication / admin authorisation bypass       | none found (route walks, token tests)                                                                            |
| Customer data exposure                            | none found                                                                                                       |
| Exposed active credentials                        | none (no real credentials anywhere in git or bundles)                                                            |
| Payment verification bypass / unauthorised refund | none found; no gateway exists yet                                                                                |
| Failing security regression tests                 | none (43/43)                                                                                                     |
| Failing critical functional tests                 | none (337/337 API, 36/36 e2e, builds pass)                                                                       |
| Unverified critical production controls           | **yes — TLS, DB network isolation, proxy hops, backups, monitoring, secrets in the hosting dashboards** → blocks |

**NOT READY.** Path to CONDITIONALLY READY: implement admin MFA (or have the owner formally accept
R-01 for a limited launch with a single strong admin password and IP allow-listing), deploy to the
real hosts and complete `PRODUCTION_CHECKLIST.md` §1–§4.

## 8. Manual actions required

1. Review and merge branch `security/final-audit` (changes are **not committed** yet — see the hand-over note).
2. Recreate the local Postgres container to apply the loopback binding (`npm run db:down && npm run db:up`; data volume is kept).
3. Decide R-01 (admin MFA), R-16 (password policy), R-06 (registration enumeration).
4. Set `SCARF_ANALYTICS=false` in CI and hosting build environments.
5. Complete `PRODUCTION_CHECKLIST.md` when the Render/Vercel/DNS accounts exist.
6. Run this audit's payment section again when Razorpay is integrated (Phase 3).
