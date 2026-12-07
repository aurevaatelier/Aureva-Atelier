# Production data migration plan

Prepared 2026-12-07 from the local development database `aureva` (commit `ee54c55`, 18 migrations).
Status: **draft, waiting for owner decisions**. No production database exists yet.

## Backup

| Item | Value |
| --- | --- |
| File | `backups/aureva-20261207T063457Z.dump` (ignored by Git) |
| Restore test | Passed: 46/46 tables, 728 rows, 18 migrations, restored into a scratch database that was then dropped |

The backup contains personal data and password hashes. Keep a copy off this laptop, encrypted.

## Method

1. Create an empty production database and apply all migrations (`prisma migrate deploy`).
2. Import an explicit allow-list of tables and rows (below), keeping the existing IDs so relationships hold.
3. Never restore the development dump into production, and never run the seed there.
4. Compare every imported row with the source, then record counts.

The development database is only read. Nothing in it is deleted.

Steps 2 and 4 are done by `apps/api/prisma/import-catalogue.ts` (dry run unless `--apply`; refuses a
target that already holds data). It copies no stock, so every size is sold out until approved
quantities are entered in the admin. Tested into a scratch database on 2026-12-07.

## Transfer

| Table | Rows | Notes |
| --- | --- | --- |
| categories | 7 | 4 active, 3 retired (stay inactive) |
| collections | 5 | |
| products | 5 | All genuine products |
| _CollectionToProduct | 5 | |
| product_variants | 56 | |
| product_images | 47 | 22 on Cloudinary, 25 served from the web app's `public/` folder (all committed) |
| inventory | pending | Only owner-approved quantities (decision 3) |
| shipping_methods | 1 | Fee pending decision 4 |
| homepage_configuration | 1 | Draft equals the published content |
| homepage_revisions | 1 | Published version only; admin author reference cleared |

Product `ratingCount` and `ratingSum` are reset to 0 because no genuine reviews exist.
`reservedQuantity` is 0. No inventory history is copied.

## Exclude

| Table | Source rows | Evidence |
| --- | --- | --- |
| users | 2 | Both pending confirmation (decision 6) |
| admin_users | 2 | Seeded demo admin and a development Super Admin; never migrated |
| admin_recovery_codes / admin_auth_challenges | 10 / 1 | Belong to the above |
| refresh_tokens | 117 | Development sessions |
| addresses | 9 | 1 account address, 8 left over from deleted orders |
| carts / cart_items | 139 / 12 | Development carts |
| wishlists | 1 | Development account |
| reviews / review_photos / review_reminders | 2 / 1 / 1 | Reviews have no order line behind them; text is throwaway |
| review_moderation_logs | 3 | History of the above |
| notifications | 31 | All PENDING: copying them would send e-mails |
| audit_logs | 162 | Development activity |
| inventory_transactions | 32 | Test sales, cancellations and manual adjustments |
| homepage_revisions | 27 older | Editing history |
| homepage_media | 7 | Not used by the published homepage (decision 5). Cloudinary files are not deleted |
| coupons | 1 | Pending decision 2 |

Already empty: orders, order_items, order_notes, order_status_history, payments, shipments, refunds,
return_requests, inventory_reservations, coupon_usages, newsletter_subscribers, review_reports,
review_helpful_votes, admin_invitations, admin_password_resets, password_reset_tokens,
email_verification_tokens.

## Owner decisions

1. Resolved 2026-12-07: the junk draft "Polynomial DP with Large Convolutions" was removed from the development database at the owner's request (it is still in the backup).
2. Coupon `AVA` (₹100 off, inactive, never used): genuine or test?
3. Stock: the real physical count for each product, colour and size. Current figures include test sales.
4. Delivery fee: currently ₹0 for every order, while the site advertises free shipping above ₹2,999.
5. The 7 uploaded homepage images and videos: keep any in the production media library?
6. The 2 customer accounts: confirm both are test accounts.
7. Prices: confirm the table below.

| Product | Status | Price | Sale price | Note |
| --- | --- | --- | --- | --- |
| NOOR | Active | ₹1,000 | ₹800 | 3 variants also override to ₹1,000 |
| Ava | Active | ₹1,000 | none | |
| Eza | Active | none | none | Only 6 variants priced (₹1,000 override) |
| Nysa | Active | ₹1,000 | none | |
| Ayra | Draft | none | none | Stays hidden until priced |

## Shared Cloudinary account

Development and production use the same Cloudinary account. After launch, point local development at
separate folders (`HOMEPAGE_MEDIA_FOLDER`, `REVIEW_MEDIA_FOLDER`) or a separate account, so development
cleanup can never touch live media.
