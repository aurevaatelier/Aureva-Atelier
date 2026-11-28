# Product reviews

Customers who **received** a product can rate it (1–5 stars), write a review and add up to 5
photographs. **Valid reviews are published immediately** (no admin approval); admins moderate
after publication. Only published reviews count towards ratings. A homepage popup reminds
customers to review what was delivered (see [Homepage review reminder](#homepage-review-reminder)).

## Rules

- **Who can review.** A customer can review a product only if one of their own orders with that
  product was delivered and the order is not cancelled. This is checked on the server from real
  orders; a later return keeps the proof. So every review is a *verified purchase*, and the flag is
  never accepted from the browser.
- **One review per product.** Each customer can review each product once (a database unique
  constraint, so concurrent submissions create exactly one). Customers can edit or delete their
  review. A valid edit is published at once and the rating recomputed; a review an admin hid or
  rejected keeps that status when edited (never restored automatically).
- **Automatic checks (instead of approval):** verified delivered purchase, rating 1–5, text
  length, spam rules (links, e-mail addresses, phone numbers, repeated characters, no words,
  repeated words), the same text already posted on another product, photo signature/type/size
  checks, rate limits (10 submissions/min, 20 uploads/min). Never the rating: one star publishes
  exactly like five. Text is stored and rendered as plain text (no HTML).
- **Lifecycle:**

  | Move | Who |
  | --- | --- |
  | `→ PUBLISHED` | customer submits a valid review (automatic) |
  | `PUBLISHED → HIDDEN` | admin hides (reason required, logged) |
  | `HIDDEN → PUBLISHED` | admin restores |
  | `PENDING → PUBLISHED / REJECTED` | admin approve / reject - **legacy reviews only** (written before automatic publishing; the buttons only appear for them) |

  Nothing else is allowed (409).
- **Admins cannot change a review.** There is no endpoint that edits a review's text or rating.
  Admins can hide (reason), restore, respond, remove individual photos (reason), resolve or
  dismiss reports and delete (reason). The dashboard opens on published reviews, filterable by
  product, rating, date, status and reported.
- **Everything is logged.** Each action is written to `review_moderation_logs` (which survives
  deletion) and to `audit_logs`.

## Ratings

Products store `ratingCount` and `ratingSum`. These are **recomputed from published reviews**,
never incremented, inside the same transaction as any publish, hide, restore, edit or delete. That
transaction first locks the product row, so concurrent moderation cannot leave a stale total.

- **Average:** sum ÷ count, rounded to one decimal place.
- **Distribution:** computed on demand from published reviews.
- **No reviews means no rating:** `rating: null` on product cards, and "No reviews yet" on the page.
- **Listings:** every listing (shop, categories, collections, search, related, wishlist, homepage)
  reads the stored totals, with no extra queries per product.

## Photos

| Step | What happens |
| --- | --- |
| Upload (`POST /reviews/photos`, customer, ≤ 5 MB, 20/min) | The declared type must be JPEG, PNG or WebP **and** match the file's real signature. |
| On our server | EXIF (including GPS), XMP, IPTC, comments and PNG/WebP text chunks are removed byte-wise. A JPEG keeps only its orientation, so phone photos are not sideways. |
| Cloudinary (`aureva/reviews`, `type: private`) | Re-encoded on arrival: at most 2400 px, `q_auto:good`, metadata stripped again. The original has no public URL. |
| Delivery | Signed, size-limited URLs only (thumbnail 320 px, medium 800 px, large 1600 px; `f_auto,q_auto`). They are issued publicly **only** for visible photos of published reviews. |
| Publication | Photos are public (signed URLs) as soon as the review is published. |
| Unpublishing | When a review is hidden, a photo is removed by an admin, or the customer takes a photo out of their review, the photo is renamed on Cloudinary, so every link handed out before returns 404. |
| Cleanup | The maintenance sweep destroys removed photos, photos of deleted reviews, and uploads never submitted within 24 h. It deletes on Cloudinary first and only then removes the row, so a failure is retried on the next sweep. |

## E-mail

These templates use the existing outbox:

| Template | Sent when |
| --- | --- |
| `review_invitation` | An order is delivered (once per order, registered customers only) |
| `review_submitted` | A customer's review is published ("Your review is published") |
| `review_published` | An admin approves a legacy pending review |
| `review_rejected` | An admin rejects a legacy pending review (includes the reason) |
| `review_response` | An admin replies to a published review |

All of these respect the customer's **"E-mail me about reviews"** setting (`users.reviewEmails`, on
My Reviews). Resend is not configured, so these messages are queued and verified in the outbox
(see the API tests), but **real delivery is pending** until a sending domain exists.

## API

**Public** (`/api/v1`): the published reviews only.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/products/:productId/reviews` | A page of reviews. Query: `sort=recent\|highest\|lowest\|helpful`, `rating=1..5`, `withPhotos`, `verified`, `page`, `pageSize≤20` |
| GET | `/products/:productId/reviews/summary` | Average, count, distribution, photo count |
| GET | `/products/:productId/reviews/photos` | Customer photo gallery (with each photo's review) |

**Customer** (a customer token is required; identity always comes from the token):

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/products/:productId/reviews` | Submit a review. Body: `rating, title?, body, photoIds[]` |
| PATCH / DELETE | `/reviews/:reviewId` | Edit or delete your own review |
| POST | `/reviews/photos` | Upload a photo (multipart `file`) |
| DELETE | `/reviews/photos/:photoId` | Remove a photo you uploaded but have not submitted |
| POST / DELETE | `/reviews/:reviewId/helpful` | Add or remove your helpful vote (idempotent) |
| POST | `/reviews/:reviewId/report` | Report a review: `reason, details?` (one per customer) |
| GET | `/account/reviews`, `/account/reviews/eligible` | Your reviews, and the products you can review |
| GET / PATCH | `/account/review-preferences` | Your review e-mail setting |
| GET | `/account/review-reminders` | Due homepage reminders (popup fields only; `Cache-Control: private, no-store`) |
| POST | `/account/review-reminders/:id/shown` | The popup showed it (counts once per due period, starts the 72 h cooldown) |
| POST | `/account/review-reminders/:id/dismiss` | Maybe Later / close (72 h) - 404 for another customer's reminder |
| POST | `/account/review-reminders/dismiss` | `{ ids }` - dismiss the whole popup (up to 20) |

**Admin** (reads: any admin; actions: `SUPER_ADMIN` or `MANAGER`):

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/admin/reviews` | Stats and the review table. Filters: `status, rating, product, reported, from, to` |
| GET | `/admin/reviews/:reviewId` | Full review, photos, reports and history |
| PATCH | `/admin/reviews/:reviewId/moderation` | `{ action: hide\|restore, reason? }` (reason required to hide); `approve\|reject` for legacy pending only |
| POST | `/admin/reviews/:reviewId/response` | Set the official response (empty text removes it) |
| PATCH | `/admin/reviews/:reviewId/photos/:photoId` | Remove or restore one photo: `{ hidden, reason }` (reason required to remove) |
| PATCH | `/admin/reviews/:reviewId/reports` | Resolve or dismiss reports: `{ action: resolve\|dismiss }` |
| DELETE | `/admin/reviews/:reviewId` | Delete a review: `{ reason }` |

## Homepage review reminder

After an order is delivered, the customer's next signed-in homepage visit shows **"Your order has
arrived!"**: the purchased photo, colour, size, delivery date, a star rating, **Write a Review**
(opens the same review form inside the same sheet, with the chosen stars) and **Maybe Later**.
Several delivered pieces are offered one at a time ("1 of 3"). Desktop: centred modal; phone:
bottom sheet; reduced motion respected.

| Rule | Value |
| --- | --- |
| Created | When the order is delivered (`ReviewsService.onOrderDelivered`, inside the delivery transaction) - one per customer and product, unique, so repeated delivery events or repeat purchases never duplicate it. Guests get none. |
| First shown | Next signed-in homepage visit |
| Cooldown | 72 h after it is shown, after Maybe Later and after the close icon (stored in the database, so it applies on every device) |
| Limit | 3 automatic showings per product, none after 30 days from delivery |
| Stops | As soon as the product is reviewed from anywhere (popup, product page, My Reviews, order page) |

Performance: the homepage only gains a small client component. It waits for the page `load`
event and browser idle time, sends **one** request per page load for signed-in customers (none for
guests), never polls, and loads the popup, the review form and the photo uploader on demand.

**Shiprocket (Phase 4):** a verified delivery webhook must call `reviews.onOrderDelivered(tx,
orderId)` in the same transaction that records the delivery. Delivery is order-level today, so a
partly delivered order cannot occur yet; per-item delivery would pass only the delivered lines.

**Storefront caches:** after a review is published, edited or deleted, the browser calls
`/api/revalidate/ratings` (customer token verified by the API; at most once per 10 s per server)
to refresh cached listings. Product pages and review sections are never cached.

## Migration

`20261128100000_product_reviews`:

- **Enum:** renames `ReviewStatus.APPROVED` to `PUBLISHED` in place and adds `HIDDEN`, so no row
  changes meaning.
- **Additions:**
  - review columns: the order-line link, purchase snapshot, rejection reason, response, helpful
    count and timestamps;
  - product columns: `ratingCount` and `ratingSum`;
  - `users.reviewEmails`;
  - the tables `review_photos`, `review_helpful_votes`, `review_reports` and
    `review_moderation_logs`, with unique constraints and indexes;
  - CHECK constraints on the rating totals, helpful counts and photo order.
- **Backfill:** existing published reviews get a publication date, and product totals are seeded
  from them.
- **No data is removed.** Apply it with `npm run db:deploy`.

`20261128200000_review_reminders_autopublish` (additive):

- table `review_reminders` (unique `userId + productId`, index on due lookups, CHECK constraints);
- new reviews default to `PUBLISHED`;
- backfill: one reminder per customer and product delivered in the last 30 days and not yet
  reviewed (guests skipped).

**Existing pending reviews** are published by a separate, re-runnable script (dry run by default):

```bash
cd apps/api && npx ts-node scripts/publish-pending-reviews.ts           # report only
cd apps/api && npx ts-node scripts/publish-pending-reviews.ts --apply   # publish the eligible ones
```

Only reviews that pass every new-review check are published (logged as `system.auto_publish`);
the rest stay pending for an admin, with the reason printed. Rejected and hidden reviews are never
touched.

## Verification

```bash
npm test -w @aureva/api -- review                         # review + reminder API tests, Cloudinary MOCKED
npx playwright test e2e/reviews.spec.ts e2e/review-reminder.spec.ts   # browser, REAL uploads (skipped without CLOUDINARY_URL)
cd apps/api && npx ts-node scripts/verify-cloudinary-reviews.ts   # REAL privacy / EXIF / retire checks, self-cleaning
```

Results: `cloudinary-verification.json`. Screenshots (test data only): `screenshots/`.
