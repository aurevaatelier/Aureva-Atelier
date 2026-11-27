# Phase 6 — Checkout & order management

Interactive API docs (Swagger UI) are served at **`/api/docs`** whenever `NODE_ENV` is not `production`
(for local development: <http://localhost:4000/api/docs>). Request bodies there are generated from the
same Zod schemas that validate them.

All routes are under the versioned prefix, e.g. `GET /api/v1/orders`. Money is integer paise.

## Order lifecycle

```
PENDING ─► CONFIRMED ─► PROCESSING ─► PACKED ─► SHIPPED ─► OUT_FOR_DELIVERY ─► DELIVERED ─► RETURN_REQUESTED
   │           │             │           │                                                    ├─► RETURN_APPROVED ─► RETURNED
   └───────────┴─────────────┴───────────┴──► CANCELLED                                      └─► RETURN_REJECTED
```

* The table lives in `packages/shared/src/enums.ts` (`ORDER_TRANSITIONS`) and is enforced by one function,
  `OrdersService.transition`, which locks the order row, so concurrent requests are serialised.
* Customers may cancel from `PENDING`, `CONFIRMED`, `PROCESSING`. Admins may also cancel `PACKED`.
* Every transition writes an `order_status_history` row (who, when, why).
* Cash-on-delivery orders are created `CONFIRMED` with stock committed; the COD payment becomes `PAID` on `DELIVERED`.

## Endpoints

### Checkout
| Method | Path | Notes |
|---|---|---|
| GET | `/checkout/config` | payment methods, guest checkout flag |
| POST | `/checkout/quote` | server-priced bag for the chosen delivery method + address check |
| POST | `/checkout/validate` | dry run of placing the order; lists every blocker |
| POST | `/checkout/orders` | place the order. Idempotent on `idempotencyKey`. The body carries **no prices** |

### Addresses (customer) — also served at `/account/addresses`
`GET /addresses` · `POST /addresses` · `PATCH /addresses/:id` · `DELETE /addresses/:id` · `POST /addresses/:id/default`

### Orders (customer)
| Method | Path | Notes |
|---|---|---|
| GET | `/orders` | my orders, paginated (`page`, `pageSize`) |
| GET | `/orders/:ref` | by id or order number. Owner, or a guest with `?token=` |
| GET | `/orders/:ref/history` | status timeline |
| POST | `/orders/:ref/cancel` | `{ reason }` — only before the order is packed |
| POST | `/orders/:ref/return` | `{ reason, details? }` — delivered orders, inside `RETURN_WINDOW_DAYS` |
| GET | `/orders/:ref/return` | my return request |

A missing order and someone else's order both return `404`.

### Admin (`Authorization: Bearer <admin token>`)
| Method | Path | Roles |
|---|---|---|
| GET | `/admin/orders` (`q`, `status`, `paymentStatus`, `from`, `to`, `page`, `pageSize`) | any admin |
| GET | `/admin/orders/export` (same filters) → CSV | SUPER_ADMIN, MANAGER |
| GET | `/admin/orders/:id` | any admin |
| PATCH | `/admin/orders/:id/status` | SUPER_ADMIN, MANAGER |
| POST | `/admin/orders/:id/notes` | SUPER_ADMIN, MANAGER, SUPPORT |
| POST | `/admin/orders/:id/cancel` | SUPER_ADMIN, MANAGER |
| POST | `/admin/orders/:id/return-decision` `{ decision: APPROVE\|REJECT, adminNote? }` | SUPER_ADMIN, MANAGER |
| POST | `/admin/orders/:id/refunds/:refundId/confirm` `{ providerRefundId }` | SUPER_ADMIN, MANAGER |

Every admin change is written to `audit_logs`.

## Stock, coupons, refunds, e-mail

* **Stock** moves only through `InventoryService` with atomic conditional `UPDATE`s inside the order transaction,
  so concurrent buyers cannot oversell; each change adds an `inventory_transactions` row (ledger).
  `inventory_reservations` records `HELD` (payment in flight, expires), `COMMITTED` (sold), `RELEASED`.
  Cancellation restores stock exactly once; the database also refuses negative stock (CHECK constraints).
* **Coupons** are validated and claimed on the server inside the order transaction (`coupon_usages`);
  cancelling gives the use back.
* **Refunds** are created `REQUESTED` and become `COMPLETED` only when an admin records the payment provider's
  confirmation reference. The application never marks a refund successful on its own.
* **E-mail** (Resend) goes through a transactional outbox (`notifications`): written in the same transaction as the
  event, delivered by a worker with exponential back-off (max `EMAIL_MAX_ATTEMPTS`). Failures never affect an order.
  Without `RESEND_API_KEY` mail is queued but not sent.

## Configuration (`.env`)

| Variable | Default | Purpose |
|---|---|---|
| `RETURN_WINDOW_DAYS` | `7` | days after delivery a return may be requested — **set to your policy** |
| `APP_URL` | `http://localhost:3000` | links in e-mails |
| `RESEND_API_KEY` | — | enables sending |
| `EMAIL_FROM` | `Aureva Atelier <orders@example.com>` | must be a Resend-verified sender |
| `EMAIL_MAX_ATTEMPTS` | `6` | retries before an e-mail is marked `FAILED` |
| `EMAIL_WORKER_INTERVAL_SECONDS` | `15` | `0` disables the worker |

## Database

```bash
npm run db:migrate          # dev: applies 20261126160039_order_management
npm run db:deploy           # production
```

The migration is additive and non-destructive; it back-fills a history row and a coupon-usage row for existing orders.

## Tests

```bash
docker compose -f infrastructure/docker/docker-compose.yml up -d   # Postgres
# one-off: create + migrate the throwaway databases
docker exec aureva-postgres psql -U aureva -d postgres -c "CREATE DATABASE aureva_test"
docker exec aureva-postgres psql -U aureva -d postgres -c "CREATE DATABASE aureva_e2e"
DATABASE_URL=postgresql://<user>:<pw>@localhost:5432/aureva_test npm run db:deploy
DATABASE_URL=postgresql://<user>:<pw>@localhost:5432/aureva_e2e  npm run db:deploy

npm run test:api            # Jest + Supertest (refuses to run unless the database name ends in _test)
npm run test:e2e            # Playwright: API on :4100, web on :3100, database aureva_e2e
```
