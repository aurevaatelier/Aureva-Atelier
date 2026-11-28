/**
 * Product reviews (published automatically, moderated after publication). Cloudinary is MOCKED (FakePhotoStorage records uploads, renames and deletions);
 * real uploads are verified separately by scripts/verify-cloudinary-reviews.ts and the browser
 * tests. Eligibility always comes from real orders delivered through the admin API.
 */
import type {
  AdminReviewDetail,
  AdminReviewList,
  OwnReview,
  ReviewPage,
  RatingSummary,
} from '@aureva/shared';
import { REVIEW_PHOTO_STORAGE, type ReviewPhotoStorage } from '../src/reviews/review-photo.storage';
import { hasLocationMetadata, stripImageMetadata } from '../src/reviews/image-metadata';
import { ReviewsService } from '../src/reviews/reviews.service';
import {
  auth,
  createAdmin,
  createCtx,
  orderAsCustomer,
  registerCustomer,
  resetDb,
  seedCatalog,
} from './helpers';
import type { Fixture, TestCtx } from './helpers';

class FakePhotoStorage implements ReviewPhotoStorage {
  configured = true;
  seq = 0;
  uploaded: Buffer[] = [];
  destroyed: string[] = [];
  retired: string[] = [];
  failDestroy = false;
  isConfigured() {
    return this.configured;
  }
  async upload(buffer: Buffer) {
    this.uploaded.push(buffer);
    return {
      publicId: `aureva/reviews/fake${++this.seq}`,
      width: 1200,
      height: 1600,
      bytes: buffer.length,
      format: 'jpg',
    };
  }
  urls(publicId: string) {
    const u = (w: number) =>
      `https://res.cloudinary.com/demo/image/private/s--sig--/w_${w}/${publicId}`;
    return { thumbUrl: u(320), mediumUrl: u(800), largeUrl: u(1600) };
  }
  async retire(publicId: string) {
    this.retired.push(publicId);
    return `${publicId}-r${this.retired.length}`;
  }
  async destroy(publicId: string) {
    if (this.failDestroy) throw new Error('media host down');
    this.destroyed.push(publicId);
  }
}

// A JPEG carrying an EXIF block with a GPS IFD pointer and a recognisable secret, plus a comment.
function jpegWithGps(): Buffer {
  const tiff = Buffer.alloc(38);
  tiff.write('MM', 0, 'latin1');
  tiff.writeUInt16BE(42, 2);
  tiff.writeUInt32BE(8, 4);
  tiff.writeUInt16BE(2, 8);
  tiff.writeUInt16BE(0x0112, 10); // orientation = 6 (rotate 90)
  tiff.writeUInt16BE(3, 12);
  tiff.writeUInt32BE(1, 14);
  tiff.writeUInt16BE(6, 18);
  tiff.writeUInt16BE(0x8825, 22); // GPSInfo pointer
  tiff.writeUInt16BE(4, 24);
  tiff.writeUInt32BE(1, 26);
  tiff.writeUInt32BE(34, 30);
  tiff.writeUInt32BE(0, 34);
  const exif = Buffer.concat([
    Buffer.from('Exif\0\0', 'latin1'),
    tiff,
    Buffer.from('GPS-SECRET-26.8467N-80.9462E'),
  ]);
  const app1 = Buffer.concat([Buffer.from([0xff, 0xe1, 0, 0]), exif]);
  app1.writeUInt16BE(exif.length + 2, 2);
  const com = Buffer.concat([Buffer.from([0xff, 0xfe, 0, 14]), Buffer.from('home-address')]);
  const app0 = Buffer.from([
    0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0,
  ]);
  const scan = Buffer.from([0xff, 0xda, 0, 8, 1, 1, 0, 0, 0x3f, 0, 0x11, 0x22, 0x33, 0xff, 0xd9]);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app0, app1, com, scan]);
}
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from([0, 0, 0, 0]),
  Buffer.from('IEND'),
  Buffer.from([0xae, 0x42, 0x60, 0x82]),
]);

describe('Product reviews', () => {
  let ctx: TestCtx;
  let fx: Fixture;
  let manager: string;
  let support: string;
  const storage = new FakePhotoStorage();

  beforeAll(async () => {
    ctx = await createCtx([[REVIEW_PHOTO_STORAGE, storage]]);
  });
  afterAll(() => ctx.close());
  beforeEach(async () => {
    await resetDb(ctx.prisma);
    Object.assign(storage, {
      configured: true,
      seq: 0,
      uploaded: [],
      destroyed: [],
      retired: [],
      failDestroy: false,
    });
    fx = await seedCatalog(ctx.prisma, { S: 50, M: 50 });
    manager = await createAdmin(ctx, 'manager@example.com', 'MANAGER');
    support = await createAdmin(ctx, 'support@example.com', 'SUPPORT');
  });

  const status = (orderId: string, s: string, extra: object = {}) =>
    ctx
      .http()
      .patch(`/api/v1/admin/orders/${orderId}/status`)
      .set(auth(manager))
      .send({ status: s, ...extra })
      .expect(200);

  /** A customer whose order of the test dress has been delivered (named so display names can be checked). */
  async function deliveredCustomer(email: string, name = 'Asha Verma') {
    const c = await orderAsCustomer(ctx, email, fx.variants.S);
    await ctx.prisma.user.update({ where: { id: c.userId }, data: { name } });
    for (const s of ['PROCESSING', 'PACKED']) await status(c.order.id, s);
    await status(c.order.id, 'SHIPPED', { carrier: 'BlueDart', trackingNumber: 'BD1' });
    await status(c.order.id, 'DELIVERED');
    return c;
  }

  const body = (over: object = {}) => ({
    rating: 5,
    title: 'Beautiful work',
    body: 'The embroidery is even finer in person.',
    ...over,
  });
  const submit = (token: string, over: object = {}, productId = fx.productId) =>
    ctx.http().post(`/api/v1/products/${productId}/reviews`).set(auth(token)).send(body(over));
  const moderate = (id: string, action: string, reason?: string, token = manager) =>
    ctx
      .http()
      .patch(`/api/v1/admin/reviews/${id}/moderation`)
      .set(auth(token))
      .send({ action, reason });
  const summary = async () =>
    (await ctx.http().get(`/api/v1/products/${fx.productId}/reviews/summary`).expect(200))
      .body as RatingSummary;
  const list = async (qs = '', token?: string) => {
    const r = ctx.http().get(`/api/v1/products/${fx.productId}/reviews${qs}`);
    return (await (token ? r.set(auth(token)) : r).expect(200)).body as ReviewPage;
  };
  const productCard = async () =>
    (await ctx.http().get('/api/v1/products').expect(200)).body.items.find(
      (p: { id: string }) => p.id === fx.productId,
    );
  const upload = (token: string, buf: Buffer, type = 'image/jpeg', name = 'photo.jpg') =>
    ctx
      .http()
      .post('/api/v1/reviews/photos')
      .set(auth(token))
      .attach('file', buf, { filename: name, contentType: type });

  // ───────────── eligibility ─────────────

  it('1. a valid review from a delivered customer is published immediately, no approval needed', async () => {
    const c = await deliveredCustomer('a@example.com');
    const eligible = (
      await ctx.http().get('/api/v1/account/reviews/eligible').set(auth(c.token)).expect(200)
    ).body;
    expect(eligible).toEqual([
      expect.objectContaining({
        productId: fx.productId,
        size: 'S',
        color: 'Blue',
        reviewId: null,
      }),
    ]);
    const r = (await submit(c.token).expect(201)).body as OwnReview;
    expect(r).toMatchObject({
      status: 'PUBLISHED',
      rating: 5,
      purchased: { color: 'Blue', size: 'S' },
    });
    expect(r.publishedAt).not.toBeNull();
    const row = await ctx.prisma.review.findUniqueOrThrow({ where: { id: r.id } });
    expect(row.isVerifiedPurchase).toBe(true);
    expect(row.orderItemId).not.toBeNull();
    // public straight away: product page, summary and product card
    expect((await list()).items.map((x) => x.id)).toEqual([r.id]);
    expect(await summary()).toMatchObject({ count: 1, average: 5 });
    expect((await productCard()).rating).toEqual({ average: 5, count: 1 });
    // the homepage reminder for this product is completed
    const reminder = await ctx.prisma.reviewReminder.findFirstOrThrow({
      where: { userId: c.userId },
    });
    expect(reminder.completedAt).not.toBeNull();
    // e-mail queued in the outbox (Resend is not configured in tests)
    expect(
      await ctx.prisma.notification.count({
        where: { template: 'review_submitted', toEmail: 'a@example.com' },
      }),
    ).toBe(1);
  });

  it('2. anonymous visitors and admins cannot submit reviews', async () => {
    await submit('').expect(401);
    await ctx.http().post(`/api/v1/products/${fx.productId}/reviews`).send(body()).expect(401);
    await submit(manager).expect(403);
  });

  it('3. a customer who never bought the product cannot review it (and cannot fake the flag)', async () => {
    const c = await registerCustomer(ctx, 'never@example.com');
    const res = await submit(c.token, { isVerifiedPurchase: true, userId: 'someone' }).expect(403);
    expect(res.body.code).toBe('REVIEW_NOT_ELIGIBLE');
    expect(await ctx.prisma.review.count()).toBe(0);
  });

  it('4. an order that has not been delivered cannot be reviewed', async () => {
    const c = await orderAsCustomer(ctx, 'wait@example.com', fx.variants.S);
    await status(c.order.id, 'PROCESSING');
    await status(c.order.id, 'PACKED');
    await status(c.order.id, 'SHIPPED', { carrier: 'X', trackingNumber: '1' });
    await submit(c.token).expect(403);
  });

  it('5. a cancelled order cannot be reviewed', async () => {
    const c = await orderAsCustomer(ctx, 'cancel@example.com', fx.variants.S);
    await ctx
      .http()
      .post(`/api/v1/orders/${c.order.id}/cancel`)
      .set(auth(c.token))
      .send({ reason: 'Changed my mind' })
      .expect(200);
    await submit(c.token).expect(403);
  });

  it('keeps the verified purchase if the delivered item is later returned', async () => {
    const c = await deliveredCustomer('ret@example.com');
    await ctx.prisma.order.update({ where: { id: c.order.id }, data: { status: 'RETURNED' } });
    const r = (await submit(c.token).expect(201)).body;
    expect(
      (await ctx.prisma.review.findUniqueOrThrow({ where: { id: r.id } })).isVerifiedPurchase,
    ).toBe(true);
  });

  it('6. a second review of the same product is refused', async () => {
    const c = await deliveredCustomer('dup@example.com');
    await submit(c.token).expect(201);
    expect((await submit(c.token).expect(409)).body.code).toBe('ALREADY_REVIEWED');
  });

  it('19. concurrent submissions create exactly one review', async () => {
    const c = await deliveredCustomer('race@example.com');
    const results = await Promise.all(Array.from({ length: 5 }, () => submit(c.token)));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(4);
    expect(await ctx.prisma.review.count()).toBe(1);
  });

  it('7. invalid ratings and texts are rejected with clear messages', async () => {
    const c = await deliveredCustomer('bad@example.com');
    for (const rating of [0, 6, 4.5, '5', null]) await submit(c.token, { rating }).expect(400);
    const short = await submit(c.token, { body: 'Too short' }).expect(400);
    expect(short.body.message.join(' ')).toMatch(/at least 10 characters/);
    await submit(c.token, { title: 'x'.repeat(101) }).expect(400);
    await submit(c.token, { body: 'y'.repeat(2001) }).expect(400);
    // A low rating is perfectly valid.
    await submit(c.token, { rating: 1, body: 'Not what I expected, the fit was off.' }).expect(201);
  });

  // ───────────── photos ─────────────

  it('8. photo uploads are checked by real file signature, type and size', async () => {
    const c = await deliveredCustomer('photo@example.com');
    await upload(c.token, Buffer.from('<svg onload=alert(1)></svg>'), 'image/png', 'x.png').expect(
      415,
    );
    await upload(c.token, jpegWithGps(), 'image/png', 'x.png').expect(415); // label != content
    await upload(c.token, PNG, 'image/gif', 'x.gif').expect(415);
    await upload(c.token, Buffer.concat([jpegWithGps(), Buffer.alloc(5 * 1024 * 1024)])).expect(
      413,
    );
    expect(storage.uploaded).toHaveLength(0);
    await upload('', jpegWithGps()).expect(401);
    storage.configured = false;
    expect((await upload(c.token, jpegWithGps()).expect(503)).body.code).toBe(
      'PHOTO_UPLOADS_UNAVAILABLE',
    );
  });

  it('removes location and other metadata before the photo leaves the server', async () => {
    const c = await deliveredCustomer('gps@example.com');
    const original = jpegWithGps();
    expect(hasLocationMetadata(original)).toBe(true);
    await upload(c.token, original).expect(201);
    const sent = storage.uploaded[0]!;
    expect(hasLocationMetadata(sent)).toBe(false);
    expect(sent.includes(Buffer.from('GPS-SECRET'))).toBe(false);
    expect(sent.includes(Buffer.from('home-address'))).toBe(false);
    // Orientation survives (so the photo is not shown sideways) and the image data is untouched.
    const stripped = stripImageMetadata(original, 'jpeg');
    expect(stripped.includes(Buffer.from([0x01, 0x12, 0x00, 0x03]))).toBe(true);
    expect(stripped.subarray(-15).equals(original.subarray(-15))).toBe(true);
  });

  it('9. at most 5 photos per review, each owned by the reviewer', async () => {
    const c = await deliveredCustomer('five@example.com');
    const ids: string[] = [];
    for (let i = 0; i < 6; i++)
      ids.push((await upload(c.token, jpegWithGps()).expect(201)).body.id);
    await submit(c.token, { photoIds: ids }).expect(400);
    const other = await deliveredCustomer('thief@example.com', 'Ravi Kumar');
    const r = await submit(other.token, { photoIds: [ids[0]] }).expect(422);
    expect(r.body.code).toBe('PHOTO_NOT_AVAILABLE');
    const ok = (await submit(c.token, { photoIds: ids.slice(0, 5) }).expect(201)).body as OwnReview;
    expect(ok.photos).toHaveLength(5);
  });

  it('20. photos of deleted reviews, removed photos and abandoned uploads are cleaned up safely', async () => {
    const c = await deliveredCustomer('clean@example.com');
    const a = (await upload(c.token, jpegWithGps()).expect(201)).body.id;
    const b = (await upload(c.token, jpegWithGps()).expect(201)).body.id;
    const kept = (await upload(c.token, jpegWithGps()).expect(201)).body.id;
    const abandoned = (await upload(c.token, jpegWithGps()).expect(201)).body.id;
    await ctx.http().delete(`/api/v1/reviews/photos/${b}`).set(auth(c.token)).expect(200);
    const r = (await submit(c.token, { photoIds: [a] }).expect(201)).body as OwnReview;
    // The reviewer's attached photo cannot be removed through the "pending upload" route.
    await ctx.http().delete(`/api/v1/reviews/photos/${a}`).set(auth(c.token)).expect(404);

    const svc = ctx.app.get(ReviewsService);
    storage.failDestroy = true;
    await ctx.http().delete(`/api/v1/reviews/${r.id}`).set(auth(c.token)).expect(200);
    expect((await svc.cleanupPhotos()).failed).toBe(2); // host down: rows kept for a retry
    expect(await ctx.prisma.reviewPhoto.count()).toBe(4);
    storage.failDestroy = false;
    expect((await svc.cleanupPhotos()).destroyed).toBe(2);
    // "abandoned" is only cleaned once it is a day old; "kept" is still a fresh upload.
    await ctx.prisma.reviewPhoto.update({
      where: { id: abandoned },
      data: { createdAt: new Date(Date.now() - 25 * 3600_000) },
    });
    expect((await svc.cleanupPhotos()).destroyed).toBe(1);
    expect((await ctx.prisma.reviewPhoto.findMany()).map((p) => p.id)).toEqual([kept]);
    expect(storage.destroyed).toHaveLength(3);
  });

  // ───────────── ownership & privacy ─────────────

  it("10. a customer cannot edit or delete someone else's review", async () => {
    const a = await deliveredCustomer('owner@example.com');
    const b = await deliveredCustomer('other@example.com', 'Ravi Kumar');
    const r = (await submit(a.token).expect(201)).body as OwnReview;
    await ctx
      .http()
      .patch(`/api/v1/reviews/${r.id}`)
      .set(auth(b.token))
      .send(body({ rating: 1 }))
      .expect(404);
    await ctx.http().delete(`/api/v1/reviews/${r.id}`).set(auth(b.token)).expect(404);
    expect((await ctx.prisma.review.findUniqueOrThrow({ where: { id: r.id } })).rating).toBe(5);
  });

  it('11. hidden reviews leave the public page and rating; public data never exposes contact details', async () => {
    const c = await deliveredCustomer('private@example.com', 'Asha Verma');
    const r = (
      await submit(c.token, { body: '<img src=x onerror=alert(1)> lovely piece' }).expect(201)
    ).body;
    await moderate(r.id, 'hide', 'Checking a report').expect(200);
    expect((await list()).total).toBe(0);
    expect((await summary()).count).toBe(0);
    expect((await productCard()).rating).toBeNull();
    await moderate(r.id, 'restore').expect(200);
    const page = await list();
    expect(page.items[0]!.author).toBe('Asha V.');
    // stored and returned as plain text; the storefront renders it as text, never as HTML
    expect(page.items[0]!.body).toBe('<img src=x onerror=alert(1)> lovely piece');
    const json = JSON.stringify(page);
    for (const secret of ['private@example.com', 'Verma', c.orderNumber, '9876543210', 'MG Road'])
      expect(json).not.toContain(secret);
  });

  // ───────────── moderation ─────────────

  it('12/13. admins hide (reason required) and restore published reviews; transitions are enforced', async () => {
    const a = await deliveredCustomer('hide@example.com');
    const r = (await submit(a.token).expect(201)).body;
    await moderate(r.id, 'hide').expect(400); // reason required
    await moderate(r.id, 'hide', 'ab').expect(400);
    const hidden = (await moderate(r.id, 'hide', 'Abusive language').expect(200))
      .body as AdminReviewDetail;
    expect(hidden.status).toBe('HIDDEN');
    await moderate(r.id, 'hide', 'again').expect(409);
    await moderate(r.id, 'approve').expect(409); // no approval step for published/hidden reviews
    const restored = (await moderate(r.id, 'restore').expect(200)).body as AdminReviewDetail;
    expect(restored.status).toBe('PUBLISHED');
    await moderate(r.id, 'restore').expect(409);

    const logs = await ctx.prisma.reviewModerationLog.findMany({
      where: { actorType: 'ADMIN' },
      orderBy: { createdAt: 'asc' },
    });
    expect(logs.map((l) => [l.action, l.reason])).toEqual([
      ['admin.hide', 'Abusive language'],
      ['admin.restore', null],
    ]);
    expect(await ctx.prisma.auditLog.count({ where: { entityType: 'Review' } })).toBe(2);
  });

  it('legacy PENDING reviews can still be approved or rejected (with a reason the customer sees)', async () => {
    const a = await deliveredCustomer('appr@example.com');
    const b = await deliveredCustomer('rej@example.com', 'Ravi Kumar');
    const legacy = async (userId: string, rating: number) =>
      (
        await ctx.prisma.review.create({
          data: {
            productId: fx.productId,
            userId,
            rating,
            body: 'Written before automatic publishing.',
            status: 'PENDING',
            isVerifiedPurchase: true,
          },
        })
      ).id;
    const ra = await legacy(a.userId, 5);
    const rb = await legacy(b.userId, 1);
    expect((await moderate(ra, 'approve').expect(200)).body.status).toBe('PUBLISHED');
    await moderate(rb, 'reject').expect(400); // reason required
    await moderate(rb, 'reject', 'Contains a phone number').expect(200);
    await moderate(rb, 'approve').expect(409); // REJECTED -> PUBLISHED is not a lifecycle step
    const mine = (await ctx.http().get('/api/v1/account/reviews').set(auth(b.token)).expect(200))
      .body;
    expect(mine.reviews[0]).toMatchObject({
      status: 'REJECTED',
      rejectionReason: 'Contains a phone number',
    });
    expect(await summary()).toMatchObject({ count: 1, average: 5 });
  });

  it("14. customers and SUPPORT admins cannot moderate; nobody can rewrite a customer's words", async () => {
    const c = await deliveredCustomer('mod@example.com');
    const r = (await submit(c.token).expect(201)).body;
    await moderate(r.id, 'hide', 'Spam', c.token).expect(403);
    await moderate(r.id, 'hide', 'Spam', support).expect(403);
    await ctx
      .http()
      .patch(`/api/v1/admin/reviews/${r.id}/photos/x`)
      .set(auth(support))
      .send({ hidden: true, reason: 'Unrelated' })
      .expect(403);
    await ctx
      .http()
      .delete(`/api/v1/admin/reviews/${r.id}`)
      .set(auth(support))
      .send({ reason: 'Spam' })
      .expect(403);
    expect((await ctx.prisma.review.findUniqueOrThrow({ where: { id: r.id } })).status).toBe(
      'PUBLISHED',
    );
    await ctx.http().get('/api/v1/admin/reviews').set(auth(support)).expect(200);
    await ctx.http().get('/api/v1/admin/reviews').expect(401);
    await ctx
      .http()
      .patch(`/api/v1/admin/reviews/${r.id}`)
      .set(auth(manager))
      .send({ rating: 5 })
      .expect(404);
    // moderation payloads with extra fields cannot change content
    await ctx
      .http()
      .patch(`/api/v1/admin/reviews/${r.id}/moderation`)
      .set(auth(manager))
      .send({ action: 'hide', reason: 'Checking it', rating: 1, body: 'x' })
      .expect(200);
    expect(await ctx.prisma.review.findUniqueOrThrow({ where: { id: r.id } })).toMatchObject({
      rating: 5,
      body: body().body,
    });
  });

  // ───────────── ratings ─────────────

  it('15/16. averages, counts and distribution use published reviews only, through every change', async () => {
    const ratings = [5, 4, 4, 1];
    const ids: string[] = [];
    for (const [i, rating] of ratings.entries()) {
      const c = await deliveredCustomer(`r${i}@example.com`, `Person ${i} Example`);
      if (i < 3) ids.push((await submit(c.token, { rating }).expect(201)).body.id);
      else ids.push(c.token);
    }
    let s = await summary();
    expect(s).toMatchObject({
      count: 3,
      average: 4.3,
      distribution: { 5: 1, 4: 2, 3: 0, 2: 0, 1: 0 },
    });
    expect((await productCard()).rating).toEqual({ average: 4.3, count: 3 });

    // a 1-star review is published immediately, exactly like a 5-star one
    ids[3] = (await submit(ids[3]!, { rating: 1 }).expect(201)).body.id;
    s = await summary();
    expect(s.distribution[1]).toBe(1);
    expect(s).toMatchObject({ count: 4, average: 3.5 });

    await moderate(ids[0]!, 'hide', 'Reported for spam').expect(200);
    expect(await summary()).toMatchObject({ count: 3, average: 3 });
    expect((await productCard()).rating).toEqual({ average: 3, count: 3 });

    await moderate(ids[0]!, 'restore').expect(200);
    expect((await summary()).count).toBe(4);

    await ctx
      .http()
      .delete(`/api/v1/admin/reviews/${ids[3]}`)
      .set(auth(manager))
      .send({ reason: 'Duplicate account' })
      .expect(200);
    expect(await summary()).toMatchObject({ count: 3, average: 4.3 });
    const p = await ctx.prisma.product.findUniqueOrThrow({ where: { id: fx.productId } });
    expect([p.ratingCount, p.ratingSum]).toEqual([3, 13]);
  });

  it('edited reviews stay published and the rating is recomputed at once', async () => {
    const c = await deliveredCustomer('edit@example.com');
    const keep = (await upload(c.token, jpegWithGps()).expect(201)).body.id;
    const drop = (await upload(c.token, jpegWithGps()).expect(201)).body.id;
    const r = (await submit(c.token, { photoIds: [keep, drop] }).expect(201)).body;
    const added = (await upload(c.token, jpegWithGps()).expect(201)).body.id;
    const edited = (
      await ctx
        .http()
        .patch(`/api/v1/reviews/${r.id}`)
        .set(auth(c.token))
        .send(body({ rating: 2, body: 'Changed my mind about the fit.', photoIds: [keep, added] }))
        .expect(200)
    ).body as OwnReview;
    expect(edited).toMatchObject({ status: 'PUBLISHED', rating: 2, publishedAt: r.publishedAt });
    expect(await summary()).toMatchObject({ count: 1, average: 2 });
    expect((await productCard()).rating).toEqual({ average: 2, count: 1 });
    const pub = (await list()).items[0]!;
    expect(pub.body).toBe('Changed my mind about the fit.');
    expect(pub.photos.map((p) => p.id)).toEqual([keep, added]);
    // only the photo taken out was re-addressed (old links to it stop working)
    expect(storage.retired).toHaveLength(1);
    const row = await ctx.prisma.review.findUniqueOrThrow({ where: { id: r.id } });
    expect([row.isVerifiedPurchase, row.orderItemId]).toEqual([true, expect.any(String)]);
    expect(
      await ctx.prisma.reviewModerationLog.findFirst({ where: { action: 'customer.edit' } }),
    ).toMatchObject({ fromStatus: 'PUBLISHED', toStatus: 'PUBLISHED' });
  });

  it('editing a hidden review never restores it', async () => {
    const c = await deliveredCustomer('hidden-edit@example.com');
    const r = (await submit(c.token).expect(201)).body;
    await moderate(r.id, 'hide', 'Abusive language').expect(200);
    const edited = (
      await ctx
        .http()
        .patch(`/api/v1/reviews/${r.id}`)
        .set(auth(c.token))
        .send(body({ body: 'Edited after it was hidden.' }))
        .expect(200)
    ).body as OwnReview;
    expect(edited.status).toBe('HIDDEN');
    expect((await summary()).count).toBe(0);
  });

  it('concurrent submissions and moderation keep the product rating exactly in step with published reviews', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 6; i++) {
      const c = await deliveredCustomer(`c${i}@example.com`);
      ids.push(c.token);
    }
    // concurrent submissions, then concurrent hides
    const created = await Promise.all(
      ids.map((t, i) => submit(t, { rating: (i % 5) + 1 }).expect(201)),
    );
    let p = await ctx.prisma.product.findUniqueOrThrow({ where: { id: fx.productId } });
    expect([p.ratingCount, p.ratingSum]).toEqual([6, 1 + 2 + 3 + 4 + 5 + 1]);
    await Promise.all(
      created.slice(0, 3).map((r) => moderate(r.body.id, 'hide', 'Spam wave').expect(200)),
    );
    p = await ctx.prisma.product.findUniqueOrThrow({ where: { id: fx.productId } });
    expect([p.ratingCount, p.ratingSum]).toEqual([3, 4 + 5 + 1]);
  });

  // ───────────── votes & reports ─────────────

  it('17. one helpful vote per customer, removable, never on your own review', async () => {
    const author = await deliveredCustomer('author@example.com');
    const voter = await registerCustomer(ctx, 'voter@example.com');
    const r = (await submit(author.token).expect(201)).body;
    await Promise.all(
      [1, 2, 3].map(() =>
        ctx.http().post(`/api/v1/reviews/${r.id}/helpful`).set(auth(voter.token)).expect(200),
      ),
    );
    expect((await list('', voter.token)).items[0]).toMatchObject({
      helpfulCount: 1,
      viewer: { votedHelpful: true, isOwn: false },
    });
    await ctx.http().post(`/api/v1/reviews/${r.id}/helpful`).set(auth(author.token)).expect(403);
    await ctx.http().delete(`/api/v1/reviews/${r.id}/helpful`).set(auth(voter.token)).expect(200);
    await ctx.http().delete(`/api/v1/reviews/${r.id}/helpful`).set(auth(voter.token)).expect(200);
    expect((await list()).items[0]!.helpfulCount).toBe(0);
    await ctx.http().post(`/api/v1/reviews/${r.id}/helpful`).expect(401);
  });

  it('18. reports are de-duplicated and reach the moderation dashboard', async () => {
    const author = await deliveredCustomer('rep-author@example.com');
    const reporter = await registerCustomer(ctx, 'reporter@example.com');
    const r = (await submit(author.token).expect(201)).body;
    const send = () =>
      ctx
        .http()
        .post(`/api/v1/reviews/${r.id}/report`)
        .set(auth(reporter.token))
        .send({ reason: 'PERSONAL_INFORMATION', details: 'Has a phone number' });
    expect((await send().expect(200)).body).toEqual({ reported: true, duplicate: false });
    expect((await send().expect(200)).body).toEqual({ reported: true, duplicate: true });
    await ctx
      .http()
      .post(`/api/v1/reviews/${r.id}/report`)
      .set(auth(reporter.token))
      .send({ reason: 'NOT_A_REASON' })
      .expect(400);
    await ctx
      .http()
      .post(`/api/v1/reviews/${r.id}/report`)
      .set(auth(author.token))
      .send({ reason: 'SPAM' })
      .expect(403);

    const dash = (
      await ctx.http().get('/api/v1/admin/reviews?reported=true').set(auth(manager)).expect(200)
    ).body as AdminReviewList;
    expect(dash.stats.reported).toBe(1);
    expect(dash.items).toEqual([expect.objectContaining({ id: r.id, openReports: 1 })]);
    const detail = (
      await ctx.http().get(`/api/v1/admin/reviews/${r.id}`).set(auth(manager)).expect(200)
    ).body as AdminReviewDetail;
    expect(detail.reports[0]).toMatchObject({ reason: 'PERSONAL_INFORMATION', status: 'OPEN' });
    await ctx
      .http()
      .patch(`/api/v1/admin/reviews/${r.id}/reports`)
      .set(auth(manager))
      .send({ action: 'dismiss' })
      .expect(200);
    expect(
      (await ctx.http().get('/api/v1/admin/reviews?reported=true').set(auth(manager)).expect(200))
        .body.stats.reported,
    ).toBe(0);
  });

  // ───────────── listing ─────────────

  it('filters, sorts and paginates on the server', async () => {
    const plan: [number, boolean][] = [
      [5, true],
      [1, false],
      [4, false],
      [5, false],
      [3, true],
      [2, false],
      [4, false],
    ];
    for (const [i, [rating, photo]] of plan.entries()) {
      const c = await deliveredCustomer(`l${i}@example.com`);
      const photoIds = photo ? [(await upload(c.token, jpegWithGps()).expect(201)).body.id] : [];
      await submit(c.token, { rating, photoIds }).expect(201);
    }
    const all = await list('?pageSize=3');
    expect([all.total, all.items.length, all.hasMore]).toEqual([7, 3, true]);
    const p3 = await list('?pageSize=3&page=3');
    expect([p3.items.length, p3.hasMore]).toEqual([1, false]);
    expect((await list('?rating=5')).items.map((r) => r.rating)).toEqual([5, 5]);
    expect((await list('?withPhotos=true')).total).toBe(2);
    expect((await list('?verified=true')).total).toBe(7);
    expect((await list('?sort=highest')).items.map((r) => r.rating)).toEqual([5, 5, 4, 4, 3, 2]);
    expect((await list('?sort=lowest&pageSize=2')).items.map((r) => r.rating)).toEqual([1, 2]);
    await ctx.http().get(`/api/v1/products/${fx.productId}/reviews?pageSize=500`).expect(400);
    const gallery = (
      await ctx.http().get(`/api/v1/products/${fx.productId}/reviews/photos`).expect(200)
    ).body;
    expect(gallery.total).toBe(2);
    expect(gallery.items[0].review).toEqual(
      expect.objectContaining({ rating: expect.any(Number), author: 'Asha V.' }),
    );
    expect((await summary()).photoCount).toBe(2);
  });

  it('hidden photos disappear from the public review and gallery, and are re-addressed', async () => {
    const c = await deliveredCustomer('ph@example.com');
    const pid = (await upload(c.token, jpegWithGps()).expect(201)).body.id;
    const r = (await submit(c.token, { photoIds: [pid] }).expect(201)).body;
    expect((await list()).items[0]!.photos).toHaveLength(1);
    await ctx
      .http()
      .patch(`/api/v1/admin/reviews/${r.id}/photos/${pid}`)
      .set(auth(manager))
      .send({ hidden: true })
      .expect(400); // a reason is required to remove a published photo
    await ctx
      .http()
      .patch(`/api/v1/admin/reviews/${r.id}/photos/${pid}`)
      .set(auth(manager))
      .send({ hidden: true, reason: 'Unrelated photograph' })
      .expect(200);
    expect(
      await ctx.prisma.reviewModerationLog.findFirst({ where: { action: 'admin.hide_photo' } }),
    ).toMatchObject({ reason: 'Unrelated photograph' });
    expect((await list()).items[0]!.photos).toHaveLength(0);
    expect((await summary()).photoCount).toBe(0);
    expect(storage.retired).toHaveLength(1);
  });

  it('admin responses are public, removable, and e-mailed to the customer', async () => {
    const c = await deliveredCustomer('resp@example.com');
    const r = (await submit(c.token).expect(201)).body;
    await ctx
      .http()
      .post(`/api/v1/admin/reviews/${r.id}/response`)
      .set(auth(manager))
      .send({ response: 'Thank you, Asha!' })
      .expect(200);
    expect((await list()).items[0]!.adminResponse?.body).toBe('Thank you, Asha!');
    expect(await ctx.prisma.notification.count({ where: { template: 'review_response' } })).toBe(1);
    await ctx
      .http()
      .post(`/api/v1/admin/reviews/${r.id}/response`)
      .set(auth(manager))
      .send({ response: '' })
      .expect(200);
    expect((await list()).items[0]!.adminResponse).toBeNull();
  });

  // ───────────── e-mail ─────────────

  it('invites customers once after delivery and respects their e-mail preference', async () => {
    const c = await deliveredCustomer('invite@example.com');
    expect(
      await ctx.prisma.notification.count({
        where: { template: 'review_invitation', toEmail: 'invite@example.com' },
      }),
    ).toBe(1);
    const n = await ctx.prisma.notification.findFirstOrThrow({
      where: { template: 'review_invitation' },
    });
    expect(n.payload).toMatchObject({
      productNames: ['Test Dress in Blue'],
      ctaLabel: 'Write a review',
    });

    const quiet = await orderAsCustomer(ctx, 'quiet@example.com', fx.variants.S);
    await ctx
      .http()
      .patch('/api/v1/account/review-preferences')
      .set(auth(quiet.token))
      .send({ reviewEmails: false })
      .expect(200);
    for (const s of ['PROCESSING', 'PACKED']) await status(quiet.order.id, s);
    await status(quiet.order.id, 'SHIPPED', { carrier: 'X', trackingNumber: '2' });
    await status(quiet.order.id, 'DELIVERED');
    expect(
      await ctx.prisma.notification.count({
        where: { toEmail: 'quiet@example.com', template: { startsWith: 'review_' } },
      }),
    ).toBe(0);
    await submit(quiet.token).expect(201);
    expect(
      await ctx.prisma.notification.count({
        where: { toEmail: 'quiet@example.com', template: { startsWith: 'review_' } },
      }),
    ).toBe(0);
    void c;
  });

  it('customers can delete their own review, which updates the rating', async () => {
    const c = await deliveredCustomer('del@example.com');
    const r = (await submit(c.token).expect(201)).body;
    await ctx.http().delete(`/api/v1/reviews/${r.id}`).set(auth(c.token)).expect(200);
    expect(await summary()).toMatchObject({ count: 0, average: null });
    expect(
      await ctx.prisma.reviewModerationLog.count({ where: { action: 'customer.delete' } }),
    ).toBe(1);
    // ... and may review again
    await submit(c.token).expect(201);
  });

  // ───────────── automatic checks (no admin approval) ─────────────

  it('spam and contact details are refused automatically; harsh opinions and markup are not', async () => {
    const c = await deliveredCustomer('spam@example.com');
    for (const text of [
      'Great deals at https://cheap-kurtis.example/now',
      'Visit www.discounts.shop for more!',
      'Buy here: bestkurtis.com amazing',
      'Mail me at seller@spam.com for wholesale',
      'Call 98765 43210 for cheap copies',
      'Amaaaaaaaaaaaaazing piece honestly',
      '1234567 !!! ??? ...',
    ]) {
      const res = await submit(c.token, { body: text }).expect(422);
      expect(res.body.code).toBe('REVIEW_SPAM');
    }
    // honest, harsh and markup-looking text are all accepted (stored as plain text)
    const ok = (
      await submit(c.token, {
        rating: 1,
        body: 'Terrible fit, I would not buy again.Me and my sister both <b>returned</b> it.',
      }).expect(201)
    ).body as OwnReview;
    expect(ok.status).toBe('PUBLISHED');
    expect((await list()).items[0]!.body).toContain('<b>returned</b>');
    // the refused attempts left nothing behind
    expect(await ctx.prisma.review.count()).toBe(1);
  });

  it('refuses the same review text on a second product of the same customer', async () => {
    const second = await ctx.prisma.product.create({
      data: {
        name: 'Garden Kurta',
        slug: 'garden-kurta',
        status: 'ACTIVE',
        basePrice: 150000,
        categoryId: (await ctx.prisma.category.findFirstOrThrow()).id,
      },
    });
    const v = await ctx.prisma.productVariant.create({
      data: { productId: second.id, size: 'M', color: 'Ivory', sku: 'GK-M' },
    });
    await ctx.prisma.inventory.create({ data: { variantId: v.id, quantity: 5 } });
    const c = await deliveredCustomer('copy@example.com');
    await submit(c.token).expect(201);
    // deliver the second product to the same customer
    const order = await ctx.prisma.order.findUniqueOrThrow({ where: { id: c.order.id } });
    const item = await ctx.prisma.orderItem.findFirstOrThrow({ where: { orderId: order.id } });
    await ctx.prisma.orderItem.create({
      data: { ...item, id: undefined, variantId: v.id, productName: 'Garden Kurta', sku: 'GK-M' },
    });
    const dup = await submit(
      c.token,
      { body: `  ${body().body.toUpperCase()}!! ` },
      second.id,
    ).expect(422);
    expect(dup.body.code).toBe('REVIEW_DUPLICATE_TEXT');
    await submit(c.token, { body: 'A lighter fabric, perfect for summer.' }, second.id).expect(201);
  });

  it('publishes eligible legacy PENDING reviews once, and leaves the rest for an admin', async () => {
    const good = await deliveredCustomer('good@example.com');
    const spam = await deliveredCustomer('spammy@example.com', 'Ravi Kumar');
    const reported = await deliveredCustomer('reported@example.com', 'Meera Shah');
    const stranger = await registerCustomer(ctx, 'stranger@example.com');
    const rejected = await deliveredCustomer('rejected@example.com', 'Nina Das');
    const mk = (userId: string, text: string, status: 'PENDING' | 'REJECTED' = 'PENDING') =>
      ctx.prisma.review.create({
        data: {
          productId: fx.productId,
          userId,
          rating: 2,
          body: text,
          status,
          isVerifiedPurchase: true,
        },
      });
    const g = await mk(good.userId, 'Honest legacy review, a little short.');
    const s = await mk(spam.userId, 'Cheap copies at www.fakes.shop today');
    const r = await mk(reported.userId, 'A review someone has reported.');
    const n = await mk(stranger.userId, 'Never received this piece at all.');
    const x = await mk(rejected.userId, 'Rejected earlier by the team.', 'REJECTED');
    await ctx.prisma.reviewReport.create({
      data: { reviewId: r.id, userId: good.userId, reason: 'OFFENSIVE' },
    });

    const svc = ctx.app.get(ReviewsService);
    const dry = await svc.publishEligiblePending(false);
    expect(dry).toMatchObject({ pending: 4, eligible: 1, published: 0 });
    expect(await ctx.prisma.review.count({ where: { status: 'PUBLISHED' } })).toBe(0);

    const run = await svc.publishEligiblePending(true);
    expect(run.published).toBe(1);
    const reasons = Object.fromEntries(run.results.map((x) => [x.id, x.reason ?? 'published']));
    expect(reasons).toEqual({
      [g.id]: 'published',
      [s.id]: 'spam check',
      [r.id]: 'has open reports',
      [n.id]: 'no delivered purchase',
    });
    const statuses = Object.fromEntries(
      (await ctx.prisma.review.findMany()).map((x) => [x.id, x.status]),
    );
    expect(statuses).toEqual({
      [g.id]: 'PUBLISHED',
      [s.id]: 'PENDING',
      [r.id]: 'PENDING',
      [n.id]: 'PENDING',
      [x.id]: 'REJECTED',
    });
    expect(await summary()).toMatchObject({ count: 1, average: 2 });
    expect(
      await ctx.prisma.reviewModerationLog.count({ where: { action: 'system.auto_publish' } }),
    ).toBe(1);
    // running it again changes nothing
    expect((await svc.publishEligiblePending(true)).published).toBe(0);
  });
});
