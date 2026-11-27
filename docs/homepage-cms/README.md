# Homepage Management (CMS)

Admins manage the homepage hero, banners, announcement bar, featured collections, section order and
media from **Admin → Homepage Management** (`/admin/homepage`). Nothing changes for customers until
**Publish**; every publish is a version that can be restored.

## How it works

- **One versioned document.** The homepage is a JSON document validated by `homepageContentSchema`
  (`packages/shared/src/homepage.ts`) on the API and the web app. `HomepageConfiguration` (a single row)
  holds the working **draft**. Each publish writes an immutable `HomepageRevision`, and the live homepage
  is whichever revision `publishedRevisionId` points to.
- **Atomic publish / rollback.** Both run in one transaction under a row lock (`SELECT … FOR UPDATE`):
  1. validate the draft;
  2. insert the revision;
  3. move the pointer.

  Any failure rolls back the whole transaction, so the previous homepage stays live. A rollback publishes
  a *copy* of an older revision, so history is never rewritten.
- **No lost edits.** Draft saves carry `baseVersion`. A save based on an older version gets **409**
  instead of overwriting another admin's work.
- **Media library (`HomepageMedia`).** Stores the Cloudinary public id, URL, type, size, dimensions
  and duration. Deletion is refused while the live homepage or the draft uses an item. Deleted items
  are soft-deleted (the file stays on Cloudinary) so older revisions remain restorable. Product
  photographs are never copied here: hero slots can *reference* a catalogue product instead.
- **Customers get published content only.** Draft data is only exposed by admin-only routes.
  Publishing calls `/api/revalidate` (tag `homepage`), so the change is live without a deployment;
  pages also revalidate every 60 s.

### Section types

| Kind | How it is managed |
| --- | --- |
| Built-in sections: hero, shop by category, new arrivals, featured collection, collection spotlight, brand story, craftsmanship, testimonials, newsletter | Exist exactly once each. They can be reordered and shown/hidden, but not deleted. |
| Banners | Can be created, duplicated, deleted and placed anywhere in the order. |

The "featured products" requirement is met by the existing *Featured collection* section. There is no
separate featured-products query, and adding one would change the catalogue API, which was out of scope.

### Shipping claims

- Announcements and hero highlights use the `{{free_shipping_threshold}}` token. The API fills it in
  from the active shipping methods (the highest `freeAboveAmount`, so the claim is true for every method).
- If no free-shipping rule exists, lines that use the token are hidden.
- Publishing is **blocked** for any "free/complimentary shipping/delivery" text that does not use the token.

## Uploads

| | Images | Videos |
| --- | --- | --- |
| Formats | JPEG, PNG, WebP, AVIF | MP4, WebM, MOV |
| Limit | 10 MB | 50 MB, ≤ 60 s (5–30 s recommended) |
| Path | Browser → API (magic-byte check, declared type must match) → Cloudinary | Browser → Cloudinary directly, with a short-lived signed ticket; the API then inspects the stored file via Cloudinary's Admin API and deletes it if unacceptable |
| Customers receive | `c_limit,f_auto,q_auto,w_<n>` (AVIF/WebP/JPEG, no crop or upscale) | Silent H.264 renditions: desktop ≤1280×1280 @ ≤2 Mbps, phones ≤960×960 @ ≤1 Mbps. They are generated in the background at upload, and the original is never served. |

How the signed video ticket is protected:
- The ticket pins `public_id` (chosen by the server), `allowed_formats`, `overwrite=false` and the
  renditions, so the browser cannot choose or overwrite any other asset.
- The API secret never leaves the server.
- Finalising only accepts ids inside the configured folder.

Video playback:
- Starts only when on screen, muted and inline, with no browser controls or fullscreen.
- Has one accessible play/pause button.
- Pauses when off screen or when the tab is hidden.
- Waits for the visitor if they prefer reduced motion.
- Falls back to the poster if the video fails to load.
- The poster sits underneath the video, so loading never shifts the layout.

`HOMEPAGE_MEDIA_FOLDER` (optional) sets the Cloudinary folder. The default is `aureva-atelier/homepage`;
the browser tests use `aureva-atelier/e2e-homepage` and delete it afterwards.

## API

Public: `GET /api/v1/homepage` (published content only).

Admin endpoints (all under `/api/v1/admin/homepage`):
- Access: reads are open to any active admin. Writes need `SUPER_ADMIN` or `MANAGER`.
- Every write is rate-limited and written to `audit_logs` (`entityType = 'Homepage'`).

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/` | draft, live version, history, publish problems, options |
| GET | `/preview` | draft resolved exactly like the public homepage |
| PATCH | `/` | save draft (`baseVersion` + hero / announcements / collections / sections) |
| POST | `/sections` | add a banner, or duplicate one (`{ duplicateOf }`) |
| PATCH / DELETE | `/sections/:id` | show/hide, edit a banner / delete a banner |
| PATCH | `/reorder` | full section order |
| POST | `/discard` | draft ← live |
| POST | `/publish` | `{ baseVersion, note? }` |
| POST | `/rollback` | `{ revisionId }` |
| GET / POST | `/media` | library (search, type, usage filters) / image upload (multipart `file`) |
| POST | `/media/video-ticket`, `/media/video` | signed video upload, then verify and register |
| POST | `/media/:id/refresh` | re-check a processing video |
| PATCH / DELETE | `/media/:id` | alt text / remove (409 while in use) |

## Migration

`apps/api/prisma/migrations/20261128090000_homepage_cms` is additive only:
- two enums and three new tables;
- no existing table is altered.

It seeds the homepage exactly as it was hardcoded before as **revision 1** and the initial draft. That
includes the hero button pointing at the catalogue's featured collection. Apply it with
`npm run db:deploy` (`prisma migrate deploy`); never reset.

## Verification

```bash
npm test -w @aureva/api -- homepage          # API rules, Cloudinary MOCKED
npx playwright test e2e/homepage.spec.ts     # browser, REAL Cloudinary uploads (skipped without CLOUDINARY_URL)
cd apps/api && npx ts-node scripts/verify-cloudinary-homepage.ts   # REAL upload/delivery checks, self-cleaning
node scripts/measure-homepage.mjs http://localhost:3200            # lab performance probe
```

Results: `cloudinary-verification.json`. Screenshots: `screenshots/`.
