# Production security checklist — Aureva Atelier

For the person deploying. Tick each box only after running the check shown and seeing the expected
result. Replace `API` with the public API origin (e.g. `https://api.example.in`) and `WEB` with
the storefront origin. Deployment mechanics are in `docs/deployment.md`; this list is only the
security gate. Items marked ★ block launch.

## 0. Before deploying

- [ ] ★ Branch `security/final-audit` reviewed, merged, and CI green on `main` (lint, typecheck, build, API tests, e2e).
- [ ] ★ Admin MFA implemented, **or** REMAINING_RISKS R-01 formally accepted with the interim controls listed there.
- [ ] Decisions recorded for every other row in `REMAINING_RISKS.md`.
- [ ] `SCARF_ANALYTICS=false` set in GitHub Actions and Render/Vercel build environments.

## 1. Secrets and configuration (Render / Vercel dashboards)

- [ ] ★ `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` generated fresh (64+ random chars each, different), never reused from any `.env`:
      `node -e "console.log(require('crypto').randomBytes(64).toString('base64url'))"`
- [ ] ★ API refuses to boot with a weak config — the deploy log shows no `Unsafe production configuration` error (the app exits on placeholders, short/identical secrets, wildcard or http `CORS_ORIGINS`, non-https `APP_URL`, `sslmode=disable`, debug logging, `RATE_LIMIT_OVERRIDE`).
- [ ] ★ `CORS_ORIGINS` = exact storefront origin(s) only, https.
- [ ] ★ `NODE_ENV=production`, `LOG_LEVEL=info`; **unset**: `RATE_LIMIT_OVERRIDE`, `CHECKOUT_THROTTLE_LIMIT`, `THROTTLE_LIMIT` (unless deliberately tuned).
- [ ] Only `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_SITE_URL`, `NEXT_PUBLIC_APP_ENV`, `NEXT_PUBLIC_SENTRY_DSN` are `NEXT_PUBLIC_*` in Vercel.
- [ ] `SENTRY_AUTH_TOKEN` only in the Vercel **build** environment; source maps are deleted after upload — check: `curl -s -o /dev/null -w '%{http_code}' WEB/_next/static/chunks/main-app.js.map` ⇒ `404`.
- [ ] `CHECKOUT_ENABLED=false` until payments and fulfilment are approved; `SITE_INDEXING` unset until launch.

## 2. HTTPS, headers, proxy

- [ ] ★ HTTPS only, valid certificates on WEB and API: `curl -sI http://<domain>` redirects to https; `curl -sI WEB` shows `strict-transport-security: max-age=63072000; includeSubDomains; preload`.
- [ ] ★ Storefront headers: `curl -sI WEB | grep -iE 'content-security-policy|x-frame-options|x-content-type-options|referrer-policy|permissions-policy'` — CSP contains `frame-ancestors 'none'`, `upgrade-insecure-requests`, and `connect-src` lists the real API origin (if the API origin differs from the build-time `NEXT_PUBLIC_API_URL`, rebuild).
- [ ] ★ Admin not cacheable / not indexed: `curl -sI WEB/admin` ⇒ `cache-control: private, no-cache, no-store…` and `x-robots-tag: noindex`.
- [ ] ★ API headers: `curl -sI API/api/v1/health/live` ⇒ HSTS, `x-content-type-options: nosniff`, **no** `x-powered-by`.
- [ ] ★ CORS: `curl -sI -H 'Origin: https://evil.example' API/api/v1/categories | grep -i access-control-allow-origin` ⇒ nothing.
- [ ] ★ Swagger disabled: `curl -s -o /dev/null -w '%{http_code}' API/api/docs` ⇒ `404`.
- [ ] ★ `TRUST_PROXY_HOPS` correct: make 11 bad sign-ins from one machine ⇒ the 11th is `429`; from a second network the first attempt is **not** `429` (proves the limiter keys on the real client IP, not the load balancer).
- [ ] Browser check on the live site: open DevTools console on home, product, bag, checkout, account, admin — no `Refused to … Content Security Policy` messages.

## 3. Database

- [ ] ★ Render Postgres has no public access (`ipAllowList: []` in `render.yaml`): connecting from your laptop with the external URL fails.
- [ ] ★ API connects with TLS (Render internal URL; `sslmode` not disabled).
- [ ] Least privilege (R-08): runtime role has only `SELECT/INSERT/UPDATE/DELETE` on app tables; migrations run with the owner role in `preDeployCommand`.
- [ ] ★ Backups: paid plan with daily backups + PITR enabled; **one restore drill** into a new database done and verified (`infrastructure/db/restore-check.sh`, row counts match).
- [ ] Test/e2e databases cannot reach production: CI uses its own Postgres service; no production `DATABASE_URL` in GitHub secrets.

## 4. Application behaviour on the live stack

- [ ] ★ Smoke: `API/api/v1/health/ready` ⇒ `{"status":"ok","checks":{"database":"up"}}`.
- [ ] ★ Admin account: exactly the intended admins exist (`SELECT email, role, "isActive" FROM admin_users;`), each with a unique strong password; seed/dev admins removed.
- [ ] Sign in as a customer and as an admin; place a COD test order; cancel it; check the order e-mail arrives (Resend domain verified, SPF/DKIM/DMARC set).
- [ ] Anonymous `curl API/api/v1/admin/orders` ⇒ `401`; with a customer token ⇒ `403`.
- [ ] Guest order link works only with its token; the token in the link is 43 characters.

## 5. Monitoring and response

- [ ] Sentry DSN set for API and web; trigger a test error and see it arrive; alert rule to e-mail/phone.
- [ ] Uptime monitor on `API/api/v1/health/ready` and `WEB/`.
- [ ] Log retention configured (R-21) and someone knows where `auth.login_failed`, `auth.login_locked`, `security.forbidden`, `security.rate_limited` events are searched.
- [ ] `INCIDENT_RESPONSE.md` read by everyone on call; contact list filled in.

## 6. CI/CD

- [ ] GitHub: branch protection on `main` (required CI checks, no force-push), 2FA required for the organisation.
- [ ] Secrets `RENDER_DEPLOY_HOOK_URL`, `VERCEL_TOKEN`, `API_BASE_URL` exist only as GitHub Actions secrets; Vercel token scoped to the one project.
- [ ] Dependabot (or Renovate) security updates enabled; `npm audit --omit=dev` reviewed before each release.
