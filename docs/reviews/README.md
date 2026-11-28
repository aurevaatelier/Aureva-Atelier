# Product reviews

Customers who **received** a product can rate it (1–5 stars), write a review and add up to 5
photographs. An admin approves every review before it appears, and only published reviews count
towards ratings.

## Rules

- **Who can review.** A customer can review a product only if one of their own orders with that
  product was delivered and the order is not cancelled. This is checked on the server from real
  orders; a later return keeps the proof. So every review is a *verified purchase*, and the flag is
  never accepted from the browser.
- **One review per product.** Each customer can review each product once (a database unique
  constraint, so concurrent submissions create exactly one). Customers can edit or delete their
  review. An edit goes back to moderation, and while it waits, the review leaves the public page and
  the rating.
- **Lifecycle:**

  | Move | Admin action |
  | --- | --- |
  | `PENDING → PUBLISHED` | approve |
  | `PENDING → REJECTED` | reject (the reason is shown to the customer) |
  | `PUBLISHED → HIDDEN` | unpublish (the reason is logged) |
  | `HIDDEN → PUBLISHED` | restore |

  Nothing else is allowed (409).
- **Admins cannot change a review.** There is no endpoint that edits a review's text or rating.
  Admins can publish, reject, hide, respond, hide individual photos, resolve reports and delete
  (with a reason). Low ratings are published like any other.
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
| Unpublishing | When a review is hidden or edited, or a photo is hidden, the photo is renamed on Cloudinary, so every link handed out before returns 404. |
| Cleanup | The maintenance sweep destroys removed photos, photos of deleted reviews, and uploads never submitted within 24 h. It deletes on Cloudinary first and only then removes the row, so a failure is retried on the next sweep. |

## E-mail

These templates use the existing outbox:

| Template | Sent when |
| --- | --- |
| `review_invitation` | An order is delivered (once per order, registered customers only) |
| `review_submitted` | A customer submits or edits a review |
| `review_published` | An admin approves a review |
| `review_rejected` | An admin rejects a review (includes the reason) |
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

**Admin** (reads: any admin; actions: `SUPER_ADMIN` or `MANAGER`):

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/admin/reviews` | Stats and the review table. Filters: `status, rating, product, reported, from, to` |
| GET | `/admin/reviews/:reviewId` | Full review, photos, reports and history |
| PATCH | `/admin/reviews/:reviewId/moderation` | `{ action: approve\|reject\|hide\|restore, reason? }` |
| POST | `/admin/reviews/:reviewId/response` | Set the official response (empty text removes it) |
| PATCH | `/admin/reviews/:reviewId/photos/:photoId` | Hide or show one photo: `{ hidden }` |
| PATCH | `/admin/reviews/:reviewId/reports` | Resolve or dismiss reports: `{ action: resolve\|dismiss }` |
| DELETE | `/admin/reviews/:reviewId` | Delete a review: `{ reason }` |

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

## Verification

```bash
npm test -w @aureva/api -- reviews                        # 27 API tests, Cloudinary MOCKED
npx playwright test e2e/reviews.spec.ts                   # browser, REAL private uploads (skipped without CLOUDINARY_URL)
cd apps/api && npx ts-node scripts/verify-cloudinary-reviews.ts   # REAL privacy / EXIF / retire checks, self-cleaning
```

Results: `cloudinary-verification.json`. Screenshots (test data only): `screenshots/`.
