# Incident response checklist — Aureva Atelier

For whoever is on call. Work top to bottom, write down what you did and when (UTC) in the
incident log, and do not delete evidence (logs, database rows, Sentry events) while responding.

**Roles:** Incident lead (decides, communicates) · Operator (runs the commands) · Scribe.
In a two-person team the lead is also the scribe.

## 0. First 15 minutes (every incident)

- [ ] Open an incident log (date, who noticed, what was seen, time).
- [ ] Classify severity:
      **SEV-1** customer data exposed, admin account or payment flow compromised, site down ·
      **SEV-2** single-account compromise, abuse in progress, degraded checkout ·
      **SEV-3** suspicious activity, no confirmed impact.
- [ ] If a release caused it: roll back first (Render → _Rollback_ to the previous deploy;
      Vercel → _Promote_ the previous deployment), investigate second.
- [ ] To stop new orders without taking the site down: set `CHECKOUT_ENABLED=false` on the API and
      restart. The storefront stays browsable; bags are kept.
- [ ] Preserve evidence: export the relevant Render logs and Sentry events before they rotate.

### Where the evidence is

| Source                                     | What it shows                                                                                                                                                                                                          |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Render API logs (JSON, pino)               | every request with `x-request-id`; security events: `auth.login_failed`, `auth.login_locked`, `auth.refresh_reuse`, `auth.refresh_inactive`, `security.unauthenticated`, `security.forbidden`, `security.rate_limited` |
| `audit_logs` table                         | every admin change (actor, action, entity, IP, user agent) and sign-in failures (`action = 'auth.login_failed'`, keyed by a hash of the e-mail)                                                                        |
| `order_status_history`, `inventory_ledger` | who changed an order / stock and when                                                                                                                                                                                  |
| `refresh_tokens`                           | active sessions per user/admin (`revokedAt IS NULL`)                                                                                                                                                                   |
| Sentry                                     | server and browser exceptions                                                                                                                                                                                          |

Useful read-only queries (run with a read-only connection when possible):

```sql
-- Admin activity in a window
SELECT "createdAt", "adminUserId", action, "entityType", "entityId", ip
FROM audit_logs WHERE "createdAt" > now() - interval '24 hours' ORDER BY "createdAt" DESC;

-- Sign-in failures by IP (credential stuffing?)
SELECT ip, count(*) FROM audit_logs
WHERE action = 'auth.login_failed' AND "createdAt" > now() - interval '1 hour'
GROUP BY ip ORDER BY 2 DESC LIMIT 20;
```

## 1. Credential compromise

### 1a. A customer account

- [ ] Suspend it: `UPDATE users SET status = 'SUSPENDED' WHERE id = '…';` (sign-in and token
      refresh stop at once; an access token already issued expires within 15 minutes).
- [ ] Revoke sessions: `DELETE FROM refresh_tokens WHERE "userId" = '…';`
- [ ] Review the account's orders, addresses and reviews changed during the window.
- [ ] Reactivate only after the owner resets the password via "Forgot password".

### 1b. An admin account

- [ ] Deactivate: `UPDATE admin_users SET "isActive" = false WHERE id = '…';` — `AdminGuard` refuses
      the very next request; refresh is refused too.
- [ ] Revoke sessions: `DELETE FROM refresh_tokens WHERE "adminUserId" = '…';`
- [ ] Pull everything the account did: `SELECT * FROM audit_logs WHERE "adminUserId" = '…' ORDER BY "createdAt";`
- [ ] Revert unauthorised changes (prices, stock, coupons, homepage content, review moderation,
      order status) from the audit log metadata.
- [ ] Set a new password hash (seed script / bcrypt cost 12) before reactivating.

### 1c. A platform secret leaked (JWT keys, DB URL, Cloudinary, Resend, deploy tokens)

- [ ] **JWT secrets**: generate new values (`node -e "console.log(require('crypto').randomBytes(64).toString('base64url'))"`),
      set both in Render, redeploy. Every session and reset link becomes invalid; everyone signs in again.
- [ ] **DATABASE_URL**: rotate the database password in Render, update the service, redeploy; check
      `pg_stat_activity` for unknown clients.
- [ ] **CLOUDINARY_URL**: regenerate the API secret in Cloudinary, update Render; review the media library for unknown uploads.
- [ ] **RESEND_API_KEY**: revoke in Resend, create a new key; review the send log for unknown mail.
- [ ] **GitHub / Render deploy hook / Vercel token**: revoke and recreate; review recent deploys.
- [ ] Remove the secret from wherever it leaked (if in git: rotate first, then rewrite history — rotation is what actually protects you).

## 2. Customer data exposure

- [ ] Stop the leak (rollback, `CHECKOUT_ENABLED=false`, or block the endpoint) and confirm with a request that it is closed.
- [ ] Establish scope: which records, which fields, which customers, which time window, from the
      request logs (`x-request-id`, route, IP) and the database.
- [ ] Legal: under India's DPDP Act 2023 the Data Protection Board and affected Data Principals
      must be informed of a personal data breach; CERT-In expects cyber incidents to be reported
      within 6 hours. Confirm exact obligations with counsel — do not delay the internal steps.
- [ ] Notify affected customers in plain language: what happened, what data, what we did, what they should do.
- [ ] Add a regression test for the cause before closing.

## 3. Payment fraud

Current state: cash on delivery only. A COD payment becomes PAID only when an admin marks the
order DELIVERED; refunds become COMPLETED only when an admin records the provider's refund reference.

- [ ] Suspicious orders: cancel via admin (stock and coupon are returned automatically, refund opened if paid).
- [ ] Coupon abuse: deactivate the coupon (`PATCH /admin/coupons/:id` `isActive:false`); review `coupon_usages`.
- [ ] Unexpected refund completions: `SELECT * FROM audit_logs WHERE action = 'order.refund.confirm' …` and
      reconcile each `providerRefundId` with the bank/gateway statement.
- [ ] Phase 3 (online payments) must extend this section: gateway dashboard checks, webhook
      signature failures, disputed captures.

## 4. Database recovery

Render Postgres (paid plan) keeps daily backups and point-in-time recovery; `infrastructure/db/backup.sh`
makes an extra logical dump, `restore-check.sh` proves a dump restores. See `docs/deployment.md`.

- [ ] Decide the recovery point (the last moment the data was known good).
- [ ] **Never restore over the live database.** Restore into a new database first (Render → _Recover_ creates a new instance).
- [ ] Verify the restored copy: row counts of `orders`, `users`, `inventory`; latest order timestamps; `prisma migrate status`.
- [ ] Put the shop in maintenance (`CHECKOUT_ENABLED=false`), point `DATABASE_URL` at the restored
      database, redeploy, run the smoke checks (`/api/v1/health/ready`, sign in, view an order).
- [ ] Re-enter orders placed between the recovery point and the incident from e-mails / logs.
- [ ] Keep the damaged database (renamed) until the incident is closed.

## 5. Abuse in progress (credential stuffing, scraping, DoS)

- [ ] Check `security.rate_limited` and `auth.login_failed` volume per IP in the logs.
- [ ] Per-account lockout and per-IP limits apply automatically. For a large attack add an edge
      rule (Render / Cloudflare / Vercel firewall) — the in-memory rate limiter is per instance (R-09).
- [ ] If a single customer account is the target, it is already locked per 15-minute window; tell the customer to reset their password.

## 6. Close-out

- [ ] Root cause, timeline, impact and fixes written into the incident log.
- [ ] Regression test merged; `SECURITY_AUDIT.md` / `REMAINING_RISKS.md` updated.
- [ ] Rotate anything that might have been exposed, even if not proven.
