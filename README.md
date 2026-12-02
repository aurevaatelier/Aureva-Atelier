# Aureva Atelier

Aureva Atelier is an Indian ethnic fashion storefront and commerce platform. The repository is an
npm-workspaces monorepo with a Next.js web application, a NestJS API, and shared TypeScript
schemas.

## Implemented features

- Product catalogue, collections, search, product variants, SKU management, and inventory.
- Customer accounts, addresses, order history, shopping cart, and wishlist.
- Cash-on-delivery checkout, coupons, order management, cancellation, and return requests.
- Admin tools for products, homepage content, inventory, reviews, and orders.
- Verified-purchase reviews, photo uploads, moderation, and post-delivery review reminders.
- PostgreSQL persistence, database migrations, structured API logging, health checks, and backup
  and restore scripts.

Online payments, courier booking and tracking, tax calculation, and production email delivery are
not configured. Review and transactional email messages are queued; Resend delivery requires a
verified sending domain and deployment credentials. See [deployment notes](docs/deployment.md) and
[feature documentation](docs/).

## Technology and structure

| Path | Purpose |
| --- | --- |
| `apps/web` | Next.js 14 storefront, customer account, and admin interface |
| `apps/api` | NestJS 10 REST API, Prisma schema, migrations, and API tests |
| `packages/shared` | Shared Zod schemas, enums, and TypeScript types |
| `e2e` | Playwright browser tests |
| `infrastructure` | PostgreSQL Docker Compose, API image, and database backup/restore scripts |
| `docs` | Deployment runbook, order lifecycle, and homepage/review feature details |
| `assets/originals` | Preserved source product photography |

The browser application calls the API over HTTP. The API validates requests with schemas from
`packages/shared`, applies commerce rules, and stores data in PostgreSQL through Prisma. Product,
homepage, and review media use Cloudinary when configured. The API includes a Resend-backed email
outbox; actual email delivery depends on deployment configuration.

## Requirements

- Node.js 24 and npm (see `.nvmrc`).
- Docker with Docker Compose for local PostgreSQL 16 and database-backed tests.
- Google Chrome or Playwright Chromium for browser tests.

## Local development

From the repository root:

```powershell
Copy-Item .env.example .env
Copy-Item .env.example apps/api/.env
npm install
npm run db:up
npm run build -w @aureva/shared
npm run db:migrate
npm run db:seed -w @aureva/api
```

Set the local values in `.env` and `apps/api/.env` as needed. The seed creates sample catalogue
data and the first admin only when `ADMIN_EMAIL` and `ADMIN_PASSWORD` are configured. Do not use
development credentials in a deployed environment.

Start the API and storefront in separate terminals:

```sh
npm run dev:api
npm run dev:web
```

The API health endpoint is `http://localhost:4000/api/v1/health`; the storefront is
`http://localhost:3000`. The API serves Swagger documentation at `/api/docs` outside production.

## Environment configuration

`.env.example` documents local development settings. `.env.production.example` lists deployment
variable names without deployment credentials; set those values in the hosting provider's secret
store. `apps/api/.env` is also read by Prisma CLI commands. Keep real `.env` files out of Git, and
never put secrets in `NEXT_PUBLIC_*` variables because those values are exposed to browsers.

Important settings include `DATABASE_URL`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`,
`CLOUDINARY_URL`, `RESEND_API_KEY`, `ADMIN_EMAIL`, and `ADMIN_PASSWORD`. The production runbook
documents hosting configuration and launch safeguards in [`docs/deployment.md`](docs/deployment.md).

## Database migrations

Use `npm run db:migrate` during local development. It applies or creates migrations against the
configured development database. For an existing database in a deployment, use
`npm run db:deploy` to apply committed migrations. Review migration changes before deployment;
never reset a database containing customer or order data.

## Quality checks and tests

```sh
npm run lint
npm run typecheck
npm run test:api
npm run test:e2e
npm run build
```

API and browser suites require PostgreSQL databases named with `_test` and `_e2e` suffixes. They
clear their test data, so point them only at isolated test databases. The browser suite starts its
own API and web servers and uses separate ports. Run `npx playwright install chromium` if the
bundled browser is not installed; set `E2E_BROWSER_CHANNEL=chromium` to use it. `npm run build`
builds the shared package, API, and web application for production.

## Deployment

Hosting configuration and operational procedures are documented in
[`docs/deployment.md`](docs/deployment.md). Render hosts the API and PostgreSQL; Vercel hosts the
web application. The GitHub Actions CI workflow runs on `main`; the production deployment workflow
can proceed only after CI succeeds and the production environment and deployment secrets are
configured. Review the deployment workflow and environment settings before enabling a production
release.

## Security reporting

Please report suspected vulnerabilities privately. See [`SECURITY.md`](SECURITY.md) for the
reporting process. Do not include credentials, customer information, or production database dumps
in issues or pull requests.
