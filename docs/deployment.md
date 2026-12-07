# Deployment and operations runbook

| Piece              | Where                                    | Configuration                  |
| ------------------ | ---------------------------------------- | ------------------------------ |
| Source and CI      | GitHub (private), GitHub Actions         | `.github/workflows/`           |
| Storefront + admin | Netlify Free                             | `netlify.toml`                 |
| API                | Render Free web service, Singapore       | `render.yaml`                  |
| Database           | Neon Free PostgreSQL                     | direct (non-pooler) connection |
| Images             | Cloudinary                               |                                |
| E-mail             | Resend Free                              | needs a verified domain        |
| Domain             | `aurevaatelier.in`, DNS at GoDaddy       | `www` redirects to the apex    |
| Payments           | Cash on Delivery only                    | no payment gateway             |

The browser talks only to the storefront domain. Netlify proxies `/api/v1` to Render.

## 1. Free-plan limits

Read from the providers' own pages on 2026-12-07. Check them again before relying on them.

| Provider | Included each month                                                             | When it runs out                                                             |
| -------- | ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Netlify  | 300 credits: 15 per production deploy, 20 per GB bandwidth, 2 per 10k requests  | **Site shows "Site not available"** until next month. No card, no charge.    |
| Render   | 750 instance hours; sleeps after 15 idle minutes, about 1 minute to wake        | Free services suspended until next month. With a card on file, overage bills |
| Neon     | 100 compute hours, 1 GB storage, 5 GB transfer, 6 hour point-in-time restore    | Database suspended (or writes fail when storage is full). Data is kept       |
| Resend   | 3,000 e-mails, 100 per day                                                      | Sends rejected, not queued by Resend (our queue records the failure)         |

To stay at zero cost: **do not add a payment method to Render**, and deploy sparingly (each Netlify
production deploy uses 5% of the month).

Risks accepted by choosing free plans:

- Render's documentation says of free instances: *"Do not use them for production applications."*
  They may be restarted at any time, and Render may suspend one with unusually high traffic.
- The first visitor after a quiet spell waits about a minute for data that is not cached.
- No uptime guarantee on any of the four.

The first thing worth paying for is an always-on Render instance.

## 2. First deployment

Order matters: database, API, storefront, e-mail, domain, administrator.

### 2.1 Neon

Create a project in Singapore (PostgreSQL 16). Copy the **direct** connection string (host without
`-pooler`) with `sslmode=require`. Never commit it.

### 2.2 Render

New -> Blueprint -> select the repository. Confirm the plan reads **Free**. Fill every
`sync: false` value. Generate new JWT secrets and `TOTP_ENCRYPTION_KEY` for production; keep a copy
of the TOTP key in a password manager, because losing it disables every enrolled authenticator.

The build applies pending migrations (`prisma migrate deploy`). Free instances have no shell and no
one-off jobs, so database tasks run from a trusted computer against Neon.

Check `https://<service>.onrender.com/api/v1/health/ready`.

### 2.3 Netlify

The site (`aureva-atelier`) is not connected to the repository; releases are uploaded with the
Netlify CLI. Set the site variables `API_PROXY_TARGET` (`https://<service>.onrender.com`) and
`API_SERVER_URL` (`https://<service>.onrender.com/api/v1`). Leave `SITE_INDEXING` unset until launch.
New sites on the team require a Netlify login to view; switch this off under Project configuration
-> Visitor access when the shop should be public.

**Never build the storefront for Netlify on Windows.** The upload succeeds, but every page then
crashes with `ERR_MODULE_NOT_FOUND` because Windows paths end up inside the server function. To
deploy by hand, run in a Linux environment (WSL, or a `node:24` container) from a clean clone:

```bash
npm ci && npx netlify-cli deploy --build --prod --filter @aureva/web
```

A "Published" deploy is not proof the site works: always open the homepage and a product page.

### 2.4 Catalogue data

Follow [production-data-migration-plan.md](production-data-migration-plan.md). Never copy the
development database, and never run the seed, `migrate reset`, `db push` or tests against
production.

### 2.5 E-mail and domain

Add the domain in Resend and in Netlify, then create at GoDaddy **exactly** the records each
dashboard shows. Keep the existing `_dmarc` record. Netlify issues the HTTPS certificate once DNS
resolves. Then set on Render: `APP_URL=https://aurevaatelier.in`,
`CORS_ORIGINS=https://aurevaatelier.in`, `RESEND_API_KEY` and the sender settings from
`render.yaml`:

| Setting             | Address                 | Used for                                               |
| ------------------- | ----------------------- | ------------------------------------------------------ |
| `EMAIL_FROM_ORDERS` | orders@aurevaatelier.in | Orders, shipping, delivery, cancellation, returns, refunds |
| `EMAIL_FROM_ACCOUNT` | noreply@aurevaatelier.in | Email confirmation, password reset, reviews          |
| `EMAIL_FROM_ADMIN`  | admin@aurevaatelier.in  | Administrator invitations, resets, security notices    |
| `EMAIL_REPLY_TO`    | a monitored inbox       | Customer replies; shown in every footer                |

These are sending addresses only: no mailbox exists on the domain, so keep `EMAIL_REPLY_TO` set.

How sending behaves:

- Mail is written to the `notifications` table in the same transaction as the order, and sent
  afterwards. A provider failure never changes the order.
- Failures are retried with growing delays up to `EMAIL_MAX_ATTEMPTS`, then marked `FAILED`. A daily
  or rate limit does not use up an attempt. Each message carries its id as Resend's idempotency key.
- Retries run only while the API is awake; anything due is sent after the next visit wakes it.
- There is no admin screen for failed mail yet. Check the API log or the `notifications` table, and
  the delivery status in the Resend dashboard.

To keep Neon within its free hours, the mail worker queries the database only when something is
queued or due, housekeeping runs every 30 minutes, and Render's health check uses `/health/live`.

### 2.6 First Super Admin

From the owner's own computer, with `NODE_ENV=production`, the production `DATABASE_URL` and the
production `TOTP_ENCRYPTION_KEY` in that terminal only:

```bash
npm run admin:setup -w @aureva/api
```

The owner types the password privately and then enrols Google Authenticator at `/admin/login`.
Store the recovery codes offline.

### 2.7 Checks that only work after deployment

- **Visitor addresses behind the proxies:** the API reads the caller from `CLIENT_IP_HEADER`
  (`true-client-ip`), and accepts the address the storefront forwards only with
  `PROXY_SHARED_SECRET`, which must be identical on Render and Netlify. In the Render logs, confirm a
  request made through the website is attributed to your own address.
- Cold start: leave the API idle for 20 minutes, then load the shop and a product page.
- HTTPS on the apex, `www` redirect, no `[CONFIRM` text or `/design-system` page visible.

## 3. Everyday releases

Merge to `main`, wait for CI to pass, then run **Actions -> Deploy production**. It deploys the API,
waits until the API reports the new commit, then builds and uploads the storefront. Repository
secrets: `RENDER_DEPLOY_HOOK_URL`, `NETLIFY_AUTH_TOKEN`, `NETLIFY_SITE_ID`, `API_BASE_URL`.

## 4. Delivery settings

Admin -> Delivery rules: switch Cash on Delivery on or off (off pauses all new orders), allow only
certain PIN codes, or block some. Entries are whole PIN codes or their first digits. No courier is
integrated, so **confirm courier coverage by hand before creating a shipment**.

## 5. Backups and restore

Neon keeps only 6 hours of history, so take a weekly dump from a trusted computer, and one before
any manual data work:

```bash
infrastructure/db/backup.sh "<DATABASE_URL>" backups
infrastructure/db/restore-check.sh backups/<db>-<stamp>.dump
```

Dumps contain customer data. Keep them out of Git (`backups/` is ignored), encrypt them, keep a copy
away from that computer, and delete old ones. Never upload an unencrypted dump anywhere.

To recover: restore into a **new** Neon branch or database, inspect it, point `DATABASE_URL` at it,
redeploy. Keep the old one until the new one is confirmed.

## 6. Rollback

| Situation        | Action                                                                       |
| ---------------- | ---------------------------------------------------------------------------- |
| Bad storefront   | Netlify -> Deploys -> previous deploy -> Publish                             |
| Bad API          | Render -> Deploys -> Rollback (free plan: only the two previous deploys)     |
| Bad code overall | `git revert`, push, run the deploy workflow                                  |
| Failed migration | The build fails and the old API keeps running. Fix with a **new** migration  |

## 7. Launch switches

| Switch             | Where   | Before launch | At launch (owner approval only) |
| ------------------ | ------- | ------------- | ------------------------------- |
| `CHECKOUT_ENABLED` | Render  | `false`       | `true`                          |
| `SITE_INDEXING`    | Netlify | unset         | `allow`                         |

## 8. Known residual security risks

- Customer access tokens are kept in `localStorage`, readable if a script injection ever occurred.
- Admin lockout is per account: someone who knows an admin e-mail can lock it for 15 minutes at a
  time.
- `zod` 3 has an advisory (GHSA-mrhx-c7xc-m3w5) with no 3.x fix. The API rejects oversized input
  before validation; moving to zod 4 remains the real fix.
- Development and production share one Cloudinary account.
