# Threat model — Aureva Atelier

Audit date: 2026-11-28. Method: STRIDE per actor and asset, grounded in the code inspected for
`SECURITY_INVENTORY.md`. "Control" names the mechanism that exists; "Status" is what the audit
verified (see `SECURITY_TEST_RESULTS.md` for the evidence).

## Assets

| #   | Asset                                                                 | Why it matters                     |
| --- | --------------------------------------------------------------------- | ---------------------------------- |
| A1  | Customer PII (name, e-mail, phone, addresses, order history)          | privacy law (DPDP Act 2023), trust |
| A2  | Customer and admin credentials / sessions                             | account takeover, admin takeover   |
| A3  | Order and payment state (status, totals, refunds)                     | money, fulfilment                  |
| A4  | Inventory and prices                                                  | overselling, selling below cost    |
| A5  | Catalogue and homepage content                                        | defacement, phishing links         |
| A6  | Reviews (content, ratings, photos)                                    | reputation, stored XSS             |
| A7  | Secrets (JWT keys, DB URL, Cloudinary, Resend, Sentry, deploy tokens) | full compromise                    |
| A8  | Availability of storefront and API                                    | revenue                            |

## Actors

| Actor                                 | Capability assumed                                                      |
| ------------------------------------- | ----------------------------------------------------------------------- |
| T1 Unauthenticated attacker           | any HTTP request, scripted, from many IPs; can create customer accounts |
| T2 Authenticated customer (malicious) | valid customer token; tampers with ids, bodies, headers, concurrency    |
| T3 Compromised customer account       | attacker holds a victim's password or tokens                            |
| T4 Malicious or compromised admin     | valid admin token with SUPPORT / MANAGER / SUPER_ADMIN role             |
| T5 Supply-chain / infrastructure      | vulnerable dependency, leaked CI secret, misconfigured host             |

## Threats, controls, status

### T1 — unauthenticated attacker

| Threat (STRIDE)                                                       | Target | Control                                                                                                                                                | Status                                                                         |
| --------------------------------------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------ |
| S: credential stuffing / brute force on customer and admin login      | A2     | 10 req/min/IP + **new** lockout per account+IP (10 customer / 5 admin) and per account across IPs (50 / 25) per 15 min, identical for unknown accounts | Fixed (F-05), verified                                                         |
| D: lock a real admin out by failing on purpose                        | A2, A8 | per-source counting: an attacker's IP locks only itself; only a 25-IP distributed attack locks the account                                             | Verified (second audit)                                                        |
| I: discover registered e-mails                                        | A1     | identical 401s; **new** dummy bcrypt for unknown e-mails; generic forgot-password                                                                      | Fixed for login (F-06); **registration still reveals existing e-mails (R-06)** |
| S: forge or tamper tokens (`alg:none`, re-signed, expired, wrong key) | A2     | HS256 with 64-char production secrets; **new** algorithm pinning                                                                                       | Verified (test suite)                                                          |
| I: read another person's order via guessable link                     | A1, A3 | order number + secret token; **new** 256-bit CSPRNG token; constant-time compare; 404 for both "missing" and "not yours"                               | Fixed (F-02)                                                                   |
| T: price / discount manipulation in checkout                          | A3, A4 | body carries no amounts; server recomputes everything inside the order transaction                                                                     | Verified                                                                       |
| T: coupon abuse (over-limit, concurrent redemption)                   | A3     | atomic `usedCount` claim; **new** per-customer advisory lock                                                                                           | Fixed (F-21); guests can still use a new e-mail per order (R-07)               |
| E: reach admin or customer functions                                  | all    | global default-deny JWT guard; route walk proves every non-public route → 401                                                                          | Verified                                                                       |
| T: SQL injection                                                      | all    | Prisma parameterised queries, tagged-template raw SQL only                                                                                             | Verified (inspection + probes)                                                 |
| T: stored / reflected XSS                                             | A5, A6 | React escaping; JSON-LD `<` escaped; admin `href`s validated (`isSafeHref`); review text plain; **new** CSP                                            | Verified + CSP added (F-08)                                                    |
| S: phishing via open redirect after login                             | A2     | **new** `safeRelativePath`                                                                                                                             | Fixed (F-01)                                                                   |
| D: resource exhaustion                                                | A8     | throttling, 100 kB JSON limit, upload size limits, pagination caps, query timeouts; **upgrade** removes multer/body-parser DoS CVEs                    | Fixed (F-10, F-11)                                                             |
| E: RCE / SSRF through framework (Next.js image optimizer, multer)     | all    | **upgrade** Next 15.5.x, NestJS 11                                                                                                                     | Fixed (F-10, F-11)                                                             |
| I: cached personal pages / responses on shared devices or proxies     | A1     | **new** `private, no-store` for personal API responses; admin pages dynamic (`no-store`)                                                               | Fixed (F-09)                                                                   |

### T2 — malicious customer

| Threat                                                                              | Target     | Control                                                                                | Status                                 |
| ----------------------------------------------------------------------------------- | ---------- | -------------------------------------------------------------------------------------- | -------------------------------------- |
| IDOR on orders, addresses, reviews, photos, reminders, wishlist, cart items         | A1, A3, A6 | every query filtered by `userId` from the token; foreign ids ⇒ 404                     | Verified (existing tests + route walk) |
| Cancel / return / refund someone else's order                                       | A3         | `findForViewer({ userId })` before every state change                                  | Verified                               |
| Mass assignment (role, status, email, verified flag)                                | A2         | zod schemas strip unknown keys; services use parsed fields only                        | Verified (new tests)                   |
| Review abuse: review without purchase, duplicate reviews, rating out of range, spam | A6         | delivered-order proof, unique `(productId, userId)`, DB CHECK 1–5, spam screen, 10/min | Verified                               |
| Concurrency: oversell, double cancel, double restock                                | A4         | conditional stock UPDATEs, row locks, CHECK constraints, compare-and-set transitions   | Verified (existing tests)              |
| Upload malicious file (SVG/HTML/polyglot) as a review photo                         | A6, A8     | magic-byte sniffing, 5 MB, Cloudinary re-encode, private storage                       | Verified                               |

### T3 — compromised customer account

| Threat                                          | Control                                                    | Status                                                |
| ----------------------------------------------- | ---------------------------------------------------------- | ----------------------------------------------------- |
| Keep access after the owner resets the password | reset/change deletes all refresh tokens                    | Verified                                              |
| Keep access after the shop suspends the account | **new** refresh checks status; access token lives ≤ 15 min | Fixed (F-03); 15-min window documented (R-05)         |
| Token theft via XSS                             | CSP; tokens are in `localStorage`                          | Partially mitigated — R-03 (move to httpOnly cookies) |
| Replay a stolen refresh token                   | rotation + reuse detection + **new** atomic single use     | Fixed (F-04)                                          |

### T4 — malicious or compromised admin

| Threat                           | Control                                                                                                  | Status                                                   |
| -------------------------------- | -------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| SUPPORT performs writes          | `@AdminRoles` on every write; route walk + existing tests                                                | Verified                                                 |
| Admin password guessed / phished | lockout (new), bcrypt-12; **no MFA**                                                                     | **Open — R-01 (High)**                                   |
| Deactivated admin keeps working  | `AdminGuard` re-reads `isActive`; **new** refresh check                                                  | Verified / Fixed                                         |
| Untraceable changes              | `audit_logs` for product, inventory, pricing, coupon, order, refund, review moderation, homepage, export | Verified (inspection)                                    |
| Fake a refund completion         | refund confirmation requires a unique provider reference; COMPLETED only once                            | Verified; real gateway verification arrives with Phase 3 |
| Exfiltrate all customers         | CSV export limited to SUPER_ADMIN/MANAGER, audit-logged, formula-injection safe                          | Verified; no rate limit beyond global (accepted)         |
| Admin escalates own role         | no admin-management endpoints exist                                                                      | N/A (roles changed only in the database)                 |

### T5 — supply chain and infrastructure

| Threat                     | Control                                                                                   | Status                                      |
| -------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------- |
| Known-vulnerable framework | Next 14.2.35 (critical), NestJS 10 / multer / body-parser (high)                          | **Upgraded** in this audit                  |
| Secrets in git             | `.gitignore`, history scan (no real secrets found), production boot refuses placeholders  | Verified                                    |
| Secret in browser bundle   | only `NEXT_PUBLIC_API_URL / SITE_URL / APP_ENV / SENTRY_DSN` are public                   | Verified (source + built bundle scan)       |
| Database exposed           | Render DB `ipAllowList: []` (private); dev compose now bound to 127.0.0.1                 | Config verified; live host **not verified** |
| Over-privileged DB role    | app uses the database owner role (Render default)                                         | **Open — R-08**                             |
| CI secret theft            | `permissions: contents: read`; deploy only from `main` after CI; no `pull_request_target` | Verified (files)                            |

## Out of scope / not modelled

Physical and social-engineering attacks against staff, Cloudinary/Resend/Render/Vercel platform
compromise, and payment-gateway threats (no gateway exists yet — re-run this model in Phase 3).
