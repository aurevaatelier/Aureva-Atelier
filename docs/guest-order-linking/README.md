# Automatic guest-order linking

Orders placed without signing in are added to a customer's account once the customer **proves they
control the e-mail address** the order was placed with.

## How it works

1. Guest checkout is unchanged. Every order stores the contact e-mail (`orders.email`, trimmed and
   lower-cased by `emailSchema`) and `userId = NULL`.
2. Registration creates the account **unverified** and queues an `email_verification` e-mail with a
   single-use link (`/account/verify-email?token=…`, valid 24 h, only the newest link works).
3. Opening the link and pressing **Confirm my email** sets `users.emailVerifiedAt` and links every
   guest order with that address (`POST /auth/verify-email`).
4. After that, guest orders placed later with the same address are linked:
   - at every sign-in (`POST /auth/login` returns `linkedOrders`),
   - on every order-history retrieval (`GET /orders` links first, so the orders are in that same
     response; no time limit on how old they are), and
   - whenever My Orders or the account overview opens (`POST /account/orders/link-guest`), so a
     device that is already signed in picks them up without signing in again.
5. A completed password reset also marks the address verified, because the reset link was delivered
   to that inbox.

Once linked, an order is an ordinary customer order: details, tracking, cancellation, returns,
refunds and reviews all use the existing ownership check (`order.userId === session user`). Delivered
orders still inside the 30-day review window get the usual homepage review reminder.

## Security rules

| Rule | Where |
| --- | --- |
| Nothing links until `emailVerifiedAt` is set | `GuestOrderLinkingService.linkForUser` |
| User id and address come from the database (via the verified token or the JWT subject), never from the request body | `AuthService`, `AccountController` |
| Only `userId IS NULL` orders are touched; an order owned by anyone is never moved | conditional `UPDATE … WHERE "userId" IS NULL … RETURNING` |
| Concurrent / repeated runs are safe: each row is claimed once, others skip it | same statement, one transaction |
| Tokens: 32 random bytes, SHA-256 hash stored, 24 h expiry, single use, newest only | `email_verification_tokens` |
| A token verifies only the address it was sent to (`token.email` must equal `user.email`) | `AuthService.verifyEmail` |
| Resend: signed-in customers only, own address only, max 3 per hour, same answer every time; endpoint throttled | `POST /account/verify-email/resend` |
| Registration never reveals whether guest orders exist for an address | `register` returns no count |
| Every link is audited (`audit_logs`, action `order.guest_linked`, metadata: user id, order number, trigger; no e-mail) | linking transaction |
| The confirm page sends the token only on a button press, so mail scanners cannot use it up; `referrer: no-referrer`, `noindex` | `/account/verify-email` |
| Linking failures never block sign-in; they are retried at the next sign-in or My Orders visit | `AuthService.safeLink` |

Why this is safe: each guest order's confirmation e-mail, which carries the order's private access
link, already went to that address. Linking gives the verified inbox owner nothing new.

**Changing e-mail addresses:** there is no change-email feature today. If one is added, it must
clear `emailVerifiedAt`. Old links then stop working (they are bound to the old address), and
orders are not transferred until the new address is verified.

## Database (migration `20261202120000_guest_order_linking`, additive only)

- `orders.linkedAt TIMESTAMP NULL`: when a guest order was linked. Nothing else on orders,
  payments, inventory or address snapshots changes.
- New table `email_verification_tokens` (`userId`, `email`, `tokenHash` unique, `expiresAt`,
  `usedAt`, `createdAt`; index `userId, createdAt`).
- Matching ignores case and surrounding whitespace in the stored address
  (`lower(btrim(email))`). Migration `20261206100000_guest_order_email_lookup` adds a partial
  expression index `orders_guest_email_norm_idx` (guest orders only); no data changes.
- On linking, `coupon_usages.userId` of those orders is set as well, so per-customer coupon limits
  stay correct.

Legacy data check (dev DB, 2026-12-02): 3 guest orders, all matching a registered address; 0
non-normalised e-mails on orders or users; 0 customer orders whose e-mail differs from the owner's.
No account is verified yet, so nothing links until each customer confirms their address.

## API

| Method | Path | Auth | Result |
| --- | --- | --- | --- |
| POST | `/auth/register` | public | now also `emailVerified: false`; queues the verification e-mail |
| POST | `/auth/login` | public | now also `emailVerified`, `linkedOrders` |
| POST | `/auth/verify-email` `{ token }` | public (token) | `{ linkedOrders }` · 400 for an invalid, used or expired link |
| GET | `/auth/config` | public | now also `emailVerification` (false without an e-mail provider) |
| GET | `/account/me` | customer | now also `emailVerified` |
| POST | `/account/verify-email/resend` | customer | `{ ok: true }` always |
| POST | `/account/orders/link-guest` | customer | `{ linkedOrders }` (0 when unverified) |

## Not available in this codebase

Invoice downloads and reorder do not exist yet, so there is nothing to extend. When they are built
on the usual `userId` ownership check, linked orders will work with them automatically.

## Tests

- `apps/api/test/guest-order-linking.spec.ts`: 21 integration tests (all 12 required scenarios,
  plus token expiry and reuse, address binding, the resend cap, coupon ledger, audit log and
  preserved order data).
- `e2e/guest-order-linking.spec.ts`: 3 browser tests; screenshots are in `screenshots/`.

## Before launch

- Configure `RESEND_API_KEY`. Without it the verification e-mails stay queued and customers
  cannot verify. The account page then says confirmation "will be available shortly".
