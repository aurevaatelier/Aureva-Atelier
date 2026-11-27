# Aureva Atelier

Premium Indian ethnic fashion e-commerce platform (monorepo, npm workspaces).

| Path | What |
|---|---|
| `apps/web` | Next.js 14 (App Router) storefront, customer account and admin, Tailwind CSS |
| `apps/api` | NestJS 10 REST API, Prisma 5 + PostgreSQL 16, JWT auth |
| `packages/shared` | Zod schemas, enums and types shared by web and api |
| `e2e` | Playwright browser tests (storefront, account, checkout, admin) |
| `infrastructure/docker` | Docker Compose (PostgreSQL) and the API Dockerfile |
| `docs/phase-6-orders.md` | Order lifecycle and the full checkout / orders / admin-orders API reference |
| `docs/deployment.md` | **Production runbook**: hosting setup, secrets, domain, backups, rollback, launch switches |
| `.github/workflows` | CI (required checks) and the production deploy that runs only after CI passes |
| `render.yaml`, `apps/web/vercel.json` | API + database (Render) and storefront (Vercel) configuration |

## Status at a glance

**Working (covered by automated tests):** catalogue, collections, category pages, search, product
pages with colour/size variants and per-variant stock, guest and customer bag, coupons, a 5-step
checkout with **cash on delivery**, customer registration / sign-in / password reset / profile /
address book, order history, tracking page, customer cancellation and return requests, and the
admin (products, images, prices, stock, shipping fee, coupons, orders, status changes with
tracking details, notes, cancellations, return decisions, CSV export).

**Infrastructure (Phase 2):** CI/CD, hosting configuration, health probes, error monitoring
(Sentry, inactive until a DSN is set), backup/restore scripts, a checkout kill-switch and a
no-indexing gate for the pre-launch site. Hosting accounts, the domain and live deployment are
pending - see [`docs/deployment.md`](docs/deployment.md).

**Not built yet** - see [Pending work](#pending-work): online payments (Razorpay), courier
integration (Shiprocket), GST/tax, e-mail delivery in production, the wishlist page, legal pages.

## Requirements

- Node.js 24 (see `.nvmrc`) and npm
- Docker (Docker Desktop on Windows/macOS) for PostgreSQL - it must be running for the API and for
  every test command
- Google Chrome for the browser tests (or Playwright's bundled Chromium, see [Testing](#testing))

## Quick start (development)

```bash
cp .env.example .env              # then edit values; also copy it to apps/api/.env (Prisma CLI reads it there)
npm install
npm run db:up                     # PostgreSQL 16 on :5432 (Docker)
npm run build -w @aureva/shared   # the shared package must be built before the api/web use it
npm run db:migrate                # applies migrations and generates the Prisma client
npm run db:seed -w @aureva/api    # sample catalogue (NOOR, AVA, ...) and the first admin
npm run dev:api                   # http://localhost:4000/api/v1/health
npm run dev:web                   # http://localhost:3000
```

The seed deliberately does **not** invent prices, stock or the shipping fee: products show
"Price to be announced" and cannot be bought until an admin enters them (Admin -> Products, and
Admin -> Shipping & coupons). Swagger UI is at <http://localhost:4000/api/docs> outside production.

## Commands

| Command | What it does |
|---|---|
| `npm run dev:web` / `npm run dev:api` | Run the storefront / API in watch mode |
| `npm run build` | Production build of shared, api and web (no network access needed, see [Fonts](#fonts)) |
| `npm run lint` | ESLint over `apps/` and `packages/` |
| `npm run typecheck` | TypeScript (`--noEmit`) for shared, api, api tests and web |
| `npm run format` | Prettier |
| `npm run test:api` | API unit + integration tests (Jest + Supertest) |
| `npm run test:e2e` | Browser tests (Playwright) |
| `npm run db:up` / `npm run db:down` | Start / stop the PostgreSQL container |
| `npm run db:migrate` | Development: create/apply migrations (`prisma migrate dev`) |
| `npm run db:deploy` | Production: apply existing migrations only (`prisma migrate deploy`) |
| `npm run db:seed -w @aureva/api` | Seed the catalogue and the first admin |
| `npm run prisma:studio -w @aureva/api` | Browse the database |
| `npm run images:upload -w @aureva/api` | Upload the original product photos to Cloudinary (needs `CLOUDINARY_URL`) |
| `npm run monitoring:test -w @aureva/api` | Send one labelled test error to Sentry (needs `SENTRY_DSN`) |
| `infrastructure/db/backup.sh <DATABASE_URL>` | Read-only logical backup + row-count manifest (Docker) |
| `infrastructure/db/restore-check.sh <file.dump>` | Restore into a scratch DB, verify every table, drop it |

## Testing

Both suites use **their own databases** and never touch your development data. Each refuses to run
against a database whose name does not end in the expected suffix, because they empty every table.

| Suite | Command | Database | Notes |
|---|---|---|---|
| API (Jest + Supertest) | `npm run test:api` | `<your db>_test` (or `TEST_DATABASE_URL`) | 11 suites, 214 tests. Real PostgreSQL; e-mail provider faked. |
| Browser (Playwright) | `npm run test:e2e` | `<your db>_e2e` (or `E2E_DATABASE_URL`) | 13 tests. Starts its own API on :4100 and web on :3100 (build folder `.next-e2e`), so it does not disturb running dev servers. |

The `_test` / `_e2e` databases must exist and be migrated once:

```bash
# from apps/api, with DATABASE_URL pointing at the _test (or _e2e) database
npx prisma migrate deploy
```

Playwright uses the installed Google Chrome. To use the bundled browser instead:
`npx playwright install chromium`, then run with `E2E_BROWSER_CHANNEL=chromium`.

## Database

Schema: `apps/api/prisma/schema.prisma`; migrations in `apps/api/prisma/migrations`. Money is stored
as integer paise. CHECK constraints enforce review ratings (1-5), non-negative stock and price rules.
Refresh tokens and password-reset tokens are stored hashed.

## Environment variables

Copy `.env.example` to `.env` (and to `apps/api/.env`) for local development. Staging/production
names are listed in `.env.production.example`; their values live only in the hosting dashboards.
Never commit real values. In production the API refuses to start with weak or placeholder JWT
secrets (64+ random characters, different from each other), wildcard or non-https CORS origins, a
non-https `APP_URL`, debug logging, a TLS-disabled database URL or the test-only rate-limit override.

**API** (`apps/api`, validated at boot in `src/config/env.ts`)

| Variable | Purpose |
|---|---|
| `NODE_ENV` | `development`, `test` or `production` |
| `APP_ENV` | Deployment label for logs/monitoring (`production`, `staging`) |
| `TRUST_PROXY_HOPS` | Reverse proxies in front of the API (Render: `1`) so rate limits see the real client IP |
| `REQUEST_TIMEOUT_MS` | Abandon requests after this long (default 30000) |
| `DATABASE_CONNECTION_LIMIT`, `DATABASE_POOL_TIMEOUT` | Prisma pool size / wait (optional) |
| `CHECKOUT_ENABLED` | `false` keeps the shop browsable but refuses new orders (pre-launch) |
| `SENTRY_DSN`, `SENTRY_TRACES_SAMPLE_RATE` | API error monitoring (nothing is sent without a DSN) |
| `API_PORT`, `API_GLOBAL_PREFIX` | Port (default 4000) and route prefix (default `api`) |
| `CORS_ORIGINS` | Comma-separated allowed browser origins |
| `LOG_LEVEL` | pino log level |
| `DATABASE_URL` | PostgreSQL connection string |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` | Token secrets, at least 32 characters each |
| `JWT_ACCESS_TTL`, `JWT_REFRESH_TTL` | Token lifetimes (default 15m / 7d) |
| `THROTTLE_TTL_MS`, `THROTTLE_LIMIT` | Global rate limit window and count |
| `CHECKOUT_THROTTLE_LIMIT` | Orders per minute per client (default 20) |
| `CLOUDINARY_URL` | Product image storage; admin uploads are disabled without it |
| `GUEST_CHECKOUT_ENABLED` | `false` requires an account to check out |
| `CART_ABANDON_DAYS`, `MAINTENANCE_INTERVAL_SECONDS` | Abandoned-cart window; background sweeper interval (0 disables) |
| `RETURN_WINDOW_DAYS` | Days after delivery a return may be requested |
| `APP_URL` | Public storefront URL used in e-mail links |
| `PASSWORD_RESET_TTL_MINUTES` | Reset-link lifetime (default 60) |
| `RESEND_API_KEY`, `EMAIL_FROM` | E-mail provider. Without a key, e-mails are queued in the database but **not sent** |
| `EMAIL_MAX_ATTEMPTS`, `EMAIL_WORKER_INTERVAL_SECONDS` | E-mail retry limit; worker interval (0 disables) |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | Used only by `db:seed` to create the first admin |

**Web** (`apps/web`)

| Variable | Purpose |
|---|---|
| `NEXT_PUBLIC_API_URL` | API base URL (built into the client bundle at build time) |
| `NEXT_PUBLIC_SITE_URL` | Canonical site URL (metadata, sitemap, robots) |
| `LISTING_PAGE_SIZE` | Products per listing page (default 12) |
| `NEXT_DIST_DIR` | Alternative build folder (used by the browser tests) |
| `NEXT_PUBLIC_APP_ENV`, `NEXT_PUBLIC_SENTRY_DSN` | Browser/server error monitoring (the DSN is a public key) |
| `SITE_INDEXING` | `allow` lets search engines index the site; anything else sends `noindex` (keep unset until launch) |
| `SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, `SENTRY_PROJECT` | Build-time source-map upload (optional; never `NEXT_PUBLIC`) |

**Tests only:** `TEST_DATABASE_URL`, `E2E_DATABASE_URL`, `E2E_BROWSER_CHANNEL`,
`RATE_LIMIT_OVERRIDE` (raises the strict per-route limits for test runs; never set it elsewhere).

## Fonts

Cormorant Garamond (display) and Jost (body) are **self-hosted** in `apps/web/src/fonts` and loaded
with `next/font/local`, so builds never download from Google Fonts. They are the same builds Google
Fonts serves (Cormorant Garamond v4.001, Jost v3.710, from the official `google/fonts` repository,
SIL Open Font License - licence files alongside), as variable woff2 files subset to Google's "latin"
range plus the currency block U+20A0-20C4, which carries the rupee sign that Cormorant draws. Jost
itself has no rupee glyph, so body-text prices use the system fallback, exactly as before.
Characters outside that range (e.g. Central-European or Vietnamese letters typed into product text)
fall back to the system font.

## Architecture notes

- **API:** base URL `/api/v1`. Every route needs a bearer token unless marked `@Public()`. Errors
  share one JSON envelope (`statusCode, error, message, path, timestamp, requestId`). Validation uses
  the Zod schemas from `@aureva/shared`. Logging is pino (JSON in production) with `x-request-id`
  propagation and auth headers redacted. Security: helmet, CORS allow-list, global throttle plus
  stricter limits on sign-in, password reset and checkout.
- **Auth:** customers and admins are separate credential stores and token types. Access tokens 15m,
  rotating refresh tokens with reuse detection. Admin roles: `SUPER_ADMIN`, `MANAGER` (write),
  `SUPPORT` (read-only); every admin change is written to `audit_logs`.
- **Server is the source of truth for money:** the browser sends variant IDs and quantities only.
  Prices, discounts, shipping and totals are computed by the API; amount fields in an order request
  are ignored.
- **Health:** `GET /api/v1/health/live` (process up), `/health/ready` (database reachable; 503 if
  not), `/health` (status, version, deployed commit). Responses never include hosts or credentials.
- **Production hardening:** Express `trust proxy` set from `TRUST_PROXY_HOPS` (forged
  `X-Forwarded-For` cannot dodge rate limits), request/keep-alive timeouts, Swagger off, generic 5xx
  messages, structured JSON logs with auth headers, cart tokens and query-string tokens redacted,
  image uploads checked by declared type **and** file signature, graceful shutdown on SIGTERM.
- **Stock safety:** each order line is committed with one conditional update inside the order
  transaction, so concurrent orders cannot oversell; DB CHECK constraints back this up. Orders are
  idempotent on a client `idempotencyKey`. Order numbers: `AA-<year>-<6 digits>`.

## Storefront

- **Pages:** `/` (homepage), `/shop`, `/new-arrivals`, `/best-sellers`, category pages
  (`/chikankari-kurtis`, `/dresses`, ...), `/collections`, `/collections/[slug]`,
  `/products/[slug]`, `/search?q=`, `/cart`, `/checkout`, `/order-confirmation/[orderNumber]`,
  `/about-us`, `/returns` (exchange & return policy). `/kurtis` and `/chikankari` redirect.
- **Placeholders ("coming soon"):** `/wishlist`, `/contact`, `/shipping`, `/size-guide`, `/faq`,
  `/privacy-policy`, `/terms`, `/refund-policy`, `/care-guide`. The contact phone number in
  `apps/web/src/lib/site.ts` is a placeholder.
- **Listings** show one card per colourway; filters (category, collection, colour, size, fabric,
  in-stock, price) and sorting are query parameters, so every view is shareable. Clean URLs are
  canonical; filtered/sorted/search URLs are `noindex,follow`. Catalogue pages cache for 60s and the
  admin purges the cache (`/api/revalidate`) after each change.
- **SEO:** per-page metadata, canonical URLs, Open Graph, Product and Organization JSON-LD,
  `sitemap.xml` and `robots.txt`.
- **Wishlist:** the heart button stores items in the browser (localStorage); there is no wishlist
  page or server-side wishlist yet.

## Customer account

`/account` (sign in), `/account/register`, `/account/forgot-password`, `/account/reset-password`,
`/account/orders` (+ order detail and `/track`), `/account/addresses` (add, edit, default, delete),
`/account/settings` (profile, change password). Tokens are kept in `localStorage` with silent
refresh. A guest bag is merged into the customer bag at sign-in.

## Cart and checkout

- **Bag:** `GET/POST /cart/items`, `PATCH/DELETE /cart/items/:id`, `POST/DELETE /cart/coupon`.
  Guests are identified by an `X-Cart-Token` the API issues. Lines that become invalid (price or
  stock changed) are flagged and block checkout.
- **Checkout steps:** information -> address -> delivery -> review -> payment -> confirmation.
  `GET /checkout/config`, `POST /checkout/quote`, `POST /checkout/validate`, `POST /checkout/orders`.
- **Payment:** cash on delivery only (order CONFIRMED, payment PENDING until delivered). Online
  payment is listed as unavailable.
- **Coupons** (admin-created): percentage (optional cap) or fixed, minimum order, total and
  per-customer limits, start/expiry; re-validated and claimed atomically at order time.
- **Shipping:** methods live in `shipping_methods` and are edited in the admin. Orders at/above
  `freeAboveAmount` ship free. The fee below it is not seeded: until an admin sets it, such orders
  cannot be placed. The PIN checker accepts every valid PIN; courier serviceability is not integrated.
- **Tax:** not calculated (`taxTotal` is 0).
- **Abandoned checkout:** a sweeper cancels expired PENDING orders, releases reserved stock and
  coupon use, and marks stale bags ABANDONED (`POST /admin/maintenance/run` runs it on demand).

Order lifecycle, cancellation/return rules and the orders API are documented in
[`docs/phase-6-orders.md`](docs/phase-6-orders.md).

## Admin

`/admin` (sign in with an `AdminUser`; the seed creates one from `ADMIN_EMAIL` / `ADMIN_PASSWORD`).

- **Products:** create/edit, colours, sizes, SKUs, per-size stock, regular/sale price, descriptions
  and labelled details, collection membership, featured flag, publish/unpublish and preview, image
  upload (Cloudinary), alt text, primary image and order. The publish gate (`422 PUBLISH_BLOCKED`)
  requires only a description and one photo per colour; price, SKUs and stock can be added later,
  but nothing can be bought until they exist.
- **Shipping & coupons:** shipping fee and free-shipping threshold; coupon management.
- **Orders:** search and filters, status changes along the allowed lifecycle (carrier and tracking
  number recorded when shipping), internal notes, cancellations, return decisions, manual refund
  confirmation, CSV export.
- There is no sales dashboard (KPIs), customer management or low-stock report yet.

### Catalogue data and images

- **NOOR** (four colourways) and **AVA** (summer dress, seeded as a draft), plus other seeded
  families. Only facts from the product briefs are seeded; prices, stock and (for AVA) fabric and
  SKU codes are entered by an admin.
- **Publishing AVA:** Admin -> Products -> Ava -> Publish, then Make visible on the AVA Summer
  Collection.
- **Images:** originals are preserved byte-for-byte in `assets/originals/`. Web copies live in
  `apps/web/public/products`. With `CLOUDINARY_URL` set, `npm run images:upload -w @aureva/api`
  uploads the originals untransformed, and `npm run db:seed -w @aureva/api` points the catalogue at
  them. Delivery URLs add `f_auto,q_auto`; removing an image in the admin only unlinks it.

## Pending work

Not implemented - do not assume any of these exist:

- **Payments:** Razorpay (or any online gateway), payment verification, webhooks, gateway refunds.
- **Shipping:** Shiprocket (or any courier), PIN serviceability, live rates, shipment/AWB creation,
  automatic tracking updates. Tracking details are currently typed in by an admin.
- **Tax:** GST calculation and invoices.
- **E-mail in production:** needs `RESEND_API_KEY` and a verified sending domain.
- **Storefront:** wishlist page, product reviews UI, legal and policy pages (privacy, terms,
  shipping, refund), contact page and real contact details.
- **Admin:** sales dashboard, customer management, low-stock report.
- **Operations (external, see `docs/deployment.md`):** GitHub remote, Render/Vercel/Sentry
  accounts and secrets, the domain and DNS, Resend domain verification, first live deploy.
- **Security upgrades:** Next.js (critical advisory in 14.x), NestJS 11, cookie-based sessions
  instead of `localStorage` tokens, CSP, admin 2FA.
