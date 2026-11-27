# Deployment and operations runbook

Production architecture (decided in Phase 2):

| Piece              | Where                                      | Notes                                    |
| ------------------ | ------------------------------------------ | ---------------------------------------- |
| Source + CI/CD     | GitHub (private repo) + GitHub Actions     | `.github/workflows/ci.yml`, `deploy.yml` |
| Storefront + admin | Vercel (`apps/web`)                        | `apps/web/vercel.json`                   |
| API                | Render web service, always-on              | `render.yaml`                            |
| Database           | Render PostgreSQL 16, private network only | daily backups + point-in-time recovery   |
| Images             | Cloudinary (existing account)              |                                          |
| E-mail             | Resend                                     | needs a verified domain (pending)        |
| Monitoring         | Sentry (API + web)                         | no-op until a DSN is set                 |

Nothing reaches production without passing CI: Render and Vercel automatic Git deploys are off; the
`Deploy production` workflow runs only after `CI` succeeds on `main`.

---

## 1. One-time setup (needs the owner's accounts)

Costs below are list prices to confirm on each provider's pricing page **before** choosing a plan.
Nothing paid is required until step 1.3.

### 1.1 GitHub (free)

1. Create a **private** repository, e.g. `aureva-atelier` (no README/licence - the repo has them).
2. Push from the project folder:
   ```bash
   git remote add origin https://github.com/<you>/aureva-atelier.git
   git push -u origin main phase-2-infrastructure --follow-tags
   ```
3. Open a pull request `phase-2-infrastructure -> main`; CI runs on it. Merge only when green.
4. Branch protection - Settings -> Branches -> Add rule for `main`:
   - Require a pull request before merging
   - Require status checks to pass: **Lint, typecheck and build**, **API tests (Jest + Supertest)**,
     **Browser tests (Playwright)**; require branches to be up to date
   - Do not allow bypassing; block force pushes and deletions
5. Settings -> Environments -> New environment **production**: add yourself as a required reviewer
   (manual approval gate for each production deploy) and restrict it to the `main` branch.

### 1.2 Sentry (free Developer plan is enough to start)

1. Create an organisation and two projects: `aureva-api` (Node.js) and `aureva-web` (Next.js).
2. Copy each project's DSN (Settings -> Client Keys). DSNs are not secret, but keep them in env vars.
3. Optional (source maps): create an auth token with `project:releases` and `org:read`.
4. Verify delivery: `SENTRY_DSN=<api dsn> APP_ENV=production npm run monitoring:test -w @aureva/api`
   -> an issue "Aureva monitoring test" appears in `aureva-api`.

### 1.3 Render (paid - needs approval)

- API **Starter** web service (always-on; the free plan sleeps after inactivity - unusable for a shop).
- PostgreSQL **Basic-256mb** (the free database expires after 30 days and has **no backups**).
- Region: Singapore (closest Render region to India).

Steps:

1. Render -> New -> **Blueprint** -> connect the GitHub repo -> it reads `render.yaml`.
2. Review the two resources and their plans, then fill every `sync: false` variable:
   - `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` - each generated separately with
     `node -e "console.log(require('crypto').randomBytes(64).toString('base64url'))"`
     (paste straight into Render; never save them in a file or chat)
   - `CORS_ORIGINS`, `APP_URL` - the Vercel production URL from 1.4 (https, no trailing slash)
   - `CLOUDINARY_URL`, `SENTRY_DSN` (api project), `RESEND_API_KEY`/`EMAIL_FROM` (may stay empty)
3. First deploy: the pre-deploy step runs `prisma migrate deploy` (creates all tables).
4. Copy the service's **Deploy Hook** URL (Settings) -> GitHub secret `RENDER_DEPLOY_HOOK_URL`.
5. GitHub secret `API_BASE_URL` = `https://<service>.onrender.com/api/v1`.
6. Check: `https://<service>.onrender.com/api/v1/health/ready` -> `{"status":"ok",...}`.

### 1.4 Vercel (Hobby is free but for non-commercial use only - a shop needs **Pro**: approval)

1. Add New -> Project -> import the GitHub repo. **Root Directory: `apps/web`** (framework Next.js;
   install/build commands come from `apps/web/vercel.json`).
2. Environment variables (Production scope):
   - `NEXT_PUBLIC_API_URL` = `https://<service>.onrender.com/api/v1`
   - `NEXT_PUBLIC_SITE_URL` = the project's production URL, e.g. `https://aureva-atelier.vercel.app`
   - `NEXT_PUBLIC_APP_ENV` = `production`, `NEXT_PUBLIC_SENTRY_DSN` (web project)
   - `SITE_INDEXING` - **leave unset until launch** (site sends `noindex` and robots.txt blocks all)
   - Optional: `SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, `SENTRY_PROJECT` (source maps)
   - Preview scope: same, but point at a staging API if one exists; never `SITE_INDEXING=allow`.
3. Settings -> Deployment Protection: keep **Vercel Authentication** on for Preview deployments.
4. Account Settings -> Tokens -> create `VERCEL_TOKEN`; from the project settings copy the
   Project ID and Team/Org ID -> GitHub secrets `VERCEL_TOKEN`, `VERCEL_PROJECT_ID`, `VERCEL_ORG_ID`.
5. Set the API's `CORS_ORIGINS` and `APP_URL` (Render) to this production URL; redeploy the API.

### 1.5 First production data

Recommended: **do not copy the development database** (it contains test customers, test orders and
a non-product draft). Instead, once, against the empty production database:

```bash
# from a trusted machine, with the production DATABASE_URL (Render -> database -> External URL,
# temporarily allow-list your IP, remove it afterwards) and a strong first-admin password
DATABASE_URL=... ADMIN_EMAIL=... ADMIN_PASSWORD=... npm run db:seed -w @aureva/api
```

This creates the real catalogue (NOOR, AVA, EZA, NYSA, AYRA - products, colours, sizes, SKUs,
collections, categories, image links) and the first admin, and nothing else. Then enter prices,
stock and the shipping fee in the admin.

**Never run the seed again in production**: it re-applies seed values over admin edits and resets
the NOOR image list. **Never** run `prisma migrate reset`, `db push`, test suites or drop commands
against production. Take a backup (section 3) before any manual data work.

---

## 2. Domain (pending purchase) - switching without code changes

All URLs come from environment variables; nothing is hard-coded. When `aurevaatelier.com` (or `.in`)
is bought:

| Record | Host  | Value                                                               |
| ------ | ----- | ------------------------------------------------------------------- |
| A      | `@`   | the IP Vercel shows under Project -> Settings -> Domains            |
| CNAME  | `www` | the target Vercel shows (redirect `www` -> apex in Vercel)          |
| CNAME  | `api` | the target Render shows under Service -> Settings -> Custom Domains |

Use the exact values the dashboards display at that time (do not copy values from elsewhere). Both
platforms issue HTTPS certificates automatically and redirect HTTP to HTTPS. Then update:
`NEXT_PUBLIC_SITE_URL`, `NEXT_PUBLIC_API_URL` (Vercel); `CORS_ORIGINS`, `APP_URL` (Render);
GitHub secret `API_BASE_URL`; verify the Resend sending domain and set `EMAIL_FROM`. Redeploy both.

---

## 3. Backups and restore

**Automatic (Render PostgreSQL, paid plans):** daily snapshots plus point-in-time recovery for the
plan's retention window. Recovery creates a **new** database - the live one is never overwritten.

**Manual logical backups** (before migrations of data, before risky admin work, and weekly):

```bash
infrastructure/db/backup.sh "<DATABASE_URL>" backups          # read-only pg_dump + row-count manifest
infrastructure/db/restore-check.sh backups/<db>-<stamp>.dump   # restore into a scratch DB and compare
```

`restore-check.sh` restores into a brand-new `restore_check_*` database on the local Docker Postgres,
checks the checksum, every table's exact row count and the migration history, then drops it. It
cannot touch a live database. Dumps contain customer data: keep them out of Git (`backups/` is
ignored), store them encrypted, delete old ones.

**Verified on 2026-11-27** against the development database: 33/33 tables, 350 rows, 10 migrations
restored exactly; a tampered manifest and a corrupted dump were both correctly rejected.

### Restoring production after data loss

1. Render -> database -> Recovery -> restore to a point in time **as a new database**.
2. Inspect the new database (row counts, recent orders) before switching anything.
3. Point the API's `DATABASE_URL` at it (Render env var), redeploy, check `/health/ready`.
4. Keep the old database until the new one is confirmed, then delete it.

---

## 4. Rollback

| Situation                                    | Action                                                                                                                                                                                                                                                                                                                                        |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Bad frontend release                         | Vercel -> Deployments -> previous production deployment -> **Instant Rollback**                                                                                                                                                                                                                                                               |
| Bad API release                              | Render -> service -> Events/Deploys -> previous deploy -> **Rollback**                                                                                                                                                                                                                                                                        |
| Return to a known-good version of everything | `git revert <bad commit>` on a branch -> PR -> CI -> merge (deploys automatically). Tags mark known-good points (`phase-1-stable`).                                                                                                                                                                                                           |
| Failed migration                             | The pre-deploy step failed, so the previous API version keeps serving and the deploy stops. Fix the migration in a new commit (never edit an applied migration). If a migration partly applied, restore a backup to a new DB (section 3) or repair forward with a new migration; `prisma migrate resolve` only after inspecting the database. |
| Database corrupted / data deleted            | Section 3 (point-in-time recovery to a new database).                                                                                                                                                                                                                                                                                         |

Prefer forward fixes for schema changes; database rollbacks lose orders placed since the backup.

---

## 5. Launch switches

| Switch             | Where                    | Pre-launch                                                    | At launch |
| ------------------ | ------------------------ | ------------------------------------------------------------- | --------- |
| `CHECKOUT_ENABLED` | Render                   | `false` (shop browsable, orders refused with a polite notice) | `true`    |
| `SITE_INDEXING`    | Vercel (Production only) | unset (noindex + robots.txt blocks all)                       | `allow`   |

---

## 6. Known security risks to remediate

| Risk                                                                                                          | Severity | Plan                                                                                                                                                                   |
| ------------------------------------------------------------------------------------------------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Next.js 14.2.35 has published advisories incl. a **critical** image-optimizer RCE (fixed only in 15.5.24+/16) | Critical | Upgrade Next.js to a patched major before launch (dedicated task; App Router API changes). Interim: Vercel's managed image optimisation reduces exposure.              |
| NestJS 10 stack (express body-parser, multer, js-yaml, lodash) high-severity advisories                       | High     | Upgrade to NestJS 11 + Express 5 (dedicated task, Phase 7). Upload size is capped at 12 MB and type-checked.                                                           |
| Customer and admin tokens in `localStorage` (readable by any XSS)                                             | High     | Phase 7: move refresh tokens to `HttpOnly; Secure; SameSite` cookies with CSRF protection, add a CSP. Until then: no third-party scripts, React escaping, CSP planned. |
| No admin 2FA                                                                                                  | Medium   | Phase 7. Use a long unique admin password meanwhile.                                                                                                                   |
| Sentry browser SDK adds ~36 KB to every page                                                                  | Low      | Accepted for error visibility; tracing/replay compiled out.                                                                                                            |
