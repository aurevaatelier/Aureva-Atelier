# Security test results — Aureva Atelier

Date: 2026-11-28 · Machine: Windows 11, Node 24.15.0, npm 11.12.1, PostgreSQL 16 (Docker), Chrome
(Playwright 1.65.1). Every result below was produced by actually running the command; summaries
of the output are kept in `docs/security/evidence/`. Nothing here was run against production
(production does not exist yet); all databases used end in `_test` / `_e2e` and are reset by the
suites themselves.

## 1. Summary

| Check                                                     | Command                                                                                                                             | Result                                                                                               |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Baseline API tests (before any change, NestJS 10)         | `npm run test:api`                                                                                                                  | 17 suites, **294/294 passed**                                                                        |
| Reproduction run (new security spec against unfixed code) | `jest test/security-audit.spec.ts`                                                                                                  | failures reproduced F-01, F-02, F-03 ×2, F-04, F-05 ×3, F-06, F-09, F-16, F-17, F-21 (see §3)        |
| Final typecheck (shared, api, api tests, web)             | `npm run typecheck`                                                                                                                 | **pass**                                                                                             |
| Final lint                                                | `npm run lint`                                                                                                                      | **pass** (0 problems)                                                                                |
| Final production build (shared, api, web)                 | `npm run build`                                                                                                                     | **pass** (Next 15.5.29, all `/admin` routes dynamic)                                                 |
| Final API integration + unit tests (NestJS 11)            | `jest --runInBand` in 4 batches (see §2)                                                                                            | 18 suites, **337/337 passed** (294 existing + 43 new)                                                |
| Final end-to-end (Chrome)                                 | `npx playwright test` in 2 batches                                                                                                  | **36/36 passed**                                                                                     |
| Production CSP browser smoke                              | custom Playwright script against `next build && next start`                                                                         | **7/7 steps, 0 CSP violations, 0 page errors**                                                       |
| Compiled API boot                                         | `node apps/api/dist/main.js` (port 4200, test DB)                                                                                   | live/ready `ok`, database `up`; Helmet headers; no `X-Powered-By`; foreign Origin gets no CORS grant |
| Dependency audit (SCA)                                    | `npm audit`                                                                                                                         | before 36 (1 critical, 15 high) → **final 6 (0 critical, 2 high, 4 moderate)**                       |
| Secret scan, git history (all refs) + tree                | pattern scan (`git grep` over `git rev-list --all`)                                                                                 | **no real secrets**; hits are placeholders, CI-local Docker passwords, test fixtures                 |
| Secret scan, browser bundle                               | value + pattern scan of `.next-production/static`                                                                                   | **0** secret values (7 keys checked); 0 source maps                                                  |
| SBOM                                                      | `npm sbom --sbom-format cyclonedx --omit dev`                                                                                       | `docs/security/sbom.cdx.json`, 129 components                                                        |
| SAST                                                      | ESLint (typescript-eslint) + manual review + targeted greps (raw SQL, `dangerouslySetInnerHTML`, `eval`, redirects, outbound fetch) | no further issues; **no dedicated SAST engine (Semgrep/CodeQL) was available or run**                |

## 2. Commands executed (final round)

```bash
npm run typecheck                                    # exit 0
npm run lint                                         # exit 0
npm run build                                        # exit 0
cd apps/api
node ../../node_modules/jest/bin/jest.js --runInBand test/reviews.spec.ts test/addresses.spec.ts \
     test/checkout.spec.ts test/auth.spec.ts                                   # 122 passed
node ../../node_modules/jest/bin/jest.js --runInBand test/homepage.spec.ts test/admin.spec.ts \
     test/orders.spec.ts test/review-reminders.spec.ts test/inventory.spec.ts \
     test/admin-product-search.spec.ts                                         # 92 passed
node ../../node_modules/jest/bin/jest.js --runInBand test/hardening.spec.ts test/wishlist.spec.ts \
     test/unit.spec.ts test/sku.spec.ts test/checkout-disabled.spec.ts test/health.spec.ts \
     test/ratelimit.spec.ts                                                    # 80 passed
node ../../node_modules/jest/bin/jest.js --runInBand test/security-audit.spec.ts   # 43 passed
cd ../..
npx playwright test e2e/account.spec.ts e2e/admin-product-search.spec.ts e2e/admin-sku.spec.ts \
     e2e/homepage.spec.ts                                                      # 17 passed
npx playwright test e2e/orders.spec.ts e2e/review-reminder.spec.ts e2e/reviews.spec.ts \
     e2e/wishlist.spec.ts                                                      # 19 passed
npm audit --json                                     # 6 advisories (0 critical)
```

Why batches: in this environment a single long-running jest process was twice terminated from
outside (exit 127, no test failure recorded, the last suite in progress had passing results).
Each batch ran in the foreground to completion. Every suite passed in its batch; no test was
skipped, retried or excluded.

## 3. Security regression suite (`apps/api/test/security-audit.spec.ts`, 43 tests)

Status before the fix ("Before") comes from running the same test against the unfixed code;
"—" means the test guards a property that already held (it passed before and after).

| Test                                                                                            | Finding              | Before                         | After   |
| ----------------------------------------------------------------------------------------------- | -------------------- | ------------------------------ | ------- |
| discovers the full route table (all allow-listed public routes exist)                           | —                    | —                              | pass    |
| rejects anonymous calls (401) on every non-public route                                         | function-level authz | pass¹                          | pass    |
| rejects customer tokens (403) on every admin route                                              | function-level authz | pass¹                          | pass    |
| rejects the SUPPORT role (403) on every admin write except notes and media status               | role tiers           | (added in 2nd audit)           | pass    |
| rejects admin tokens (403) on every customer-only route                                         | tenant separation    | pass¹                          | pass    |
| rejects expired, tampered, unsigned (`alg:none`), refresh-keyed and HS512 tokens                | F-17                 | **fail** (HS512 accepted only) | pass    |
| refuses an access token presented as a refresh token                                            | —                    | pass                           | pass    |
| suspended customer cannot keep refreshing                                                       | F-03                 | **fail**                       | pass    |
| deactivated admin cannot refresh                                                                | F-03                 | **fail**                       | pass    |
| one refresh token cannot be redeemed twice, even concurrently                                   | F-04                 | **fail**                       | pass    |
| a logged-out session cannot be refreshed                                                        | —                    | pass                           | pass    |
| locks a customer account after repeated failures, even with the right password                  | F-05                 | **fail**                       | pass    |
| locks admin sign-in after 5 failures; failures logged without e-mail/password                   | F-05, F-19           | **fail**                       | pass    |
| locking behaves identically for unknown addresses                                               | F-05                 | **fail**                       | pass    |
| attacker at one IP cannot lock the real admin out from another IP                               | F-05 (2nd audit)     | (added)                        | pass    |
| a distributed attack (25 IPs) still locks the account                                           | F-05 (2nd audit)     | (added)                        | pass    |
| unknown e-mail costs a full password check (timing)                                             | F-06                 | **fail** (≈6 ms vs ≈390 ms)    | pass    |
| guest order token is 256-bit random                                                             | F-02                 | **fail** (25-char cuid)        | pass    |
| order opens only with the exact token; arrays and near-misses refused                           | F-02                 | pass                           | pass    |
| personal/admin responses `no-store`; public catalogue unchanged                                 | F-09                 | **fail**                       | pass    |
| repeated `ids` on guest-wishlist endpoint is not a 500                                          | F-16                 | **fail** (500)                 | pass    |
| once-per-customer coupon cannot be used twice by simultaneous orders                            | F-21                 | **fail** (3 of 3 orders)       | pass    |
| client-sent price fields never change what is charged                                           | price manipulation   | pass                           | pass    |
| customer cannot set status, e-mail or role via profile                                          | mass assignment      | pass                           | pass    |
| registration cannot create an admin or pre-verified account                                     | privilege escalation | pass                           | pass    |
| JSON body over 100 kB ⇒ 413                                                                     | F-22                 | **fail** (500)                 | pass    |
| malformed JSON ⇒ 400 without parser internals                                                   | —                    | pass                           | pass    |
| arrays above schema `.max()` rejected                                                           | resource exhaustion  | pass                           | pass    |
| denied requests logged as structured events without credentials                                 | F-19                 | (added with fix)               | pass    |
| error body never echoes a guest-order token                                                     | F-24                 | (added with fix)               | pass    |
| SQL metacharacters treated as data                                                              | SQLi                 | pass                           | pass    |
| prototype-pollution payloads do not reach the prototype                                         | prototype pollution  | pass                           | pass    |
| `safeRelativePath`: 11 cases incl. `/\evil.com`, `/<TAB>/evil.com`, `//evil.com`, `javascript:` | F-01                 | **3 fail**                     | 11 pass |

¹ The first run of these four failed only because of a test-harness bug (Express 4 throws on
`app.router`); after correcting the harness they passed on the unfixed code. They are recorded
as "pass" because the property already held.

## 4. Independent verification (second method per fix)

| Finding              | First method                             | Second, independent method                                                                             |
| -------------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| F-01 open redirect   | unit tests of `safeRelativePath`         | Chrome, production build: `/account?next=/%5Cevil.example` stays on site                               |
| F-02 order token     | API test (format)                        | code inspection: `randomBytes(32)`; constant-time compare; array/near-miss test                        |
| F-03 / F-04 refresh  | API tests                                | code inspection of the atomic `updateMany` and status check                                            |
| F-05 lockout         | HTTP tests                               | direct service-level tests with explicit client IPs (per-source vs distributed)                        |
| F-06 timing          | measured latency test                    | code inspection: single `bcrypt.compare` on every path                                                 |
| F-08 CSP             | headers read from `next start` with curl | Chrome run with `securitypolicyviolation` listener: 0 violations                                       |
| F-09 caching         | API header test                          | curl on production `next start`: `/admin` ⇒ `private, no-store`, `X-Robots-Tag: noindex`               |
| F-10 / F-11 upgrades | `npm audit`                              | full API + e2e suites on new versions; compiled API boot; image optimizer probe (400 for foreign host) |
| F-16, F-21, F-22     | API tests                                | code inspection of the fix paths                                                                       |
| Function-level authz | runtime route walk (Express router)      | static decorator parser over controllers — identical 133 routes / 40 public                            |

## 5. Not executed / not verifiable here

| Item                                                                                   | Why                                                                   | Where tracked                 |
| -------------------------------------------------------------------------------------- | --------------------------------------------------------------------- | ----------------------------- |
| Payment gateway tests (signature, webhook replay, duplicate capture, sandbox)          | no gateway integrated (cash on delivery only)                         | Phase 3; REMAINING_RISKS R-18 |
| TLS / HSTS on real domains, DNS, reverse proxy, `TRUST_PROXY_HOPS` against Render's LB | production hosts not created                                          | PRODUCTION_CHECKLIST §1–2     |
| Database least privilege, network isolation, backups/restore on Render                 | production database not created                                       | PRODUCTION_CHECKLIST §3       |
| Dedicated SAST engine, DAST scanner, penetration test                                  | tools not available on this machine                                   | REMAINING_RISKS R-19          |
| Load / distributed rate-limit test                                                     | single-instance local environment                                     | R-09                          |
| e2e baseline on Next 14 (before the upgrade)                                           | not run before upgrading; avoided running in the owner's working tree | —                             |
| Email delivery (Resend)                                                                | no API key on this machine; outbox behaviour covered by API tests     | PRODUCTION_CHECKLIST §4       |
