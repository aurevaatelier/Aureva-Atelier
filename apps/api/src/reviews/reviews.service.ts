import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import type { ReviewPhoto, ReviewStatus } from '@prisma/client';
import {
  REVIEW_BODY_MAX,
  REVIEW_BODY_MIN,
  REVIEW_PHOTO_MAX_COUNT,
  REVIEW_TRANSITIONS,
  reviewerDisplayName,
  roundRating,
  type AccountReviews,
  type AdminReviewDetail,
  type AdminReviewList,
  type AdminReviewQuery,
  type GalleryPhoto,
  type OwnReview,
  type PublicReview,
  type RatingSummary,
  type ReviewableItem,
  type ReviewListQuery,
  type ReviewModerationAction,
  type ReviewPage,
  type ReviewPhotoView,
  type ReviewReportReason,
  type UploadedReviewPhoto,
} from '@aureva/shared';
import type { Db } from '../cart/cart.service';
import { BusinessError } from '../common/errors';
import type { Env } from '../config/env';
import { NotificationService } from '../notifications/notification.service';
import type { TemplateName } from '../notifications/templates';
import { PrismaService } from '../prisma/prisma.service';
import {
  MalformedImageError,
  sniffReviewImage,
  stripImageMetadata,
  type ReviewImageType,
} from './image-metadata';
import { ReviewRemindersService } from './review-reminders.service';
import { REVIEW_PHOTO_STORAGE, type ReviewPhotoStorage } from './review-photo.storage';
import { normaliseForDuplicateCheck, reviewSpamReason } from './spam';

type Tx = Prisma.TransactionClient;

export interface ModeratorActor {
  id: string;
  name: string | null;
  ip?: string;
  userAgent?: string;
}

/** Unattached uploads older than this are treated as abandoned and destroyed. */
const ABANDONED_UPLOAD_MS = 24 * 60 * 60 * 1000;
/** A customer cannot hoard more unattached uploads than this. */
const MAX_PENDING_UPLOADS = 10;

const DECLARED: Record<string, ReviewImageType> = {
  'image/jpeg': 'jpeg',
  'image/jpg': 'jpeg',
  'image/png': 'png',
  'image/webp': 'webp',
};

const publishedWhere = (productId: string): Prisma.ReviewWhereInput => ({
  productId,
  status: 'PUBLISHED',
});

const visiblePhoto: Prisma.ReviewPhotoWhereInput = { status: 'VISIBLE', orphanedAt: null };

/**
 * Orders that prove a purchase: the customer's own, delivered at some point (later returns keep
 * the proof), never cancelled.
 */
const deliveredItemWhere = (userId: string, productId?: string): Prisma.OrderItemWhereInput => ({
  order: { userId, deliveredAt: { not: null }, status: { not: 'CANCELLED' } },
  variant: productId ? { productId } : { isNot: null },
});

@Injectable()
export class ReviewsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ReviewsService.name);
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: NotificationService,
    private readonly config: ConfigService<Env, true>,
    @Inject(REVIEW_PHOTO_STORAGE) private readonly storage: ReviewPhotoStorage,
    private readonly reminders: ReviewRemindersService,
  ) {}

  // ───────────── background cleanup ─────────────

  onModuleInit(): void {
    const seconds = this.config.get('MAINTENANCE_INTERVAL_SECONDS', { infer: true });
    if (seconds <= 0) return;
    this.timer = setInterval(() => {
      this.cleanupPhotos().catch((e) => this.logger.error(e));
    }, seconds * 1000);
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /**
   * Destroys photos nobody will use: removed by the customer, left over from a deleted review, or
   * uploaded and never submitted. The Cloudinary file is removed first; the row only goes once that
   * succeeded, so a failure is simply retried on the next sweep.
   */
  async cleanupPhotos(now = new Date()): Promise<{ destroyed: number; failed: number }> {
    const cutoff = new Date(now.getTime() - ABANDONED_UPLOAD_MS);
    const doomed = await this.prisma.reviewPhoto.findMany({
      where: {
        OR: [{ orphanedAt: { not: null } }, { reviewId: null, createdAt: { lt: cutoff } }],
      },
      take: 50,
    });
    let destroyed = 0;
    let failed = 0;
    for (const p of doomed) {
      try {
        await this.storage.destroy(p.publicId);
        // Only delete if it is still unattached/orphaned (it may have been attached meanwhile).
        const gone = await this.prisma.reviewPhoto.deleteMany({
          where: {
            id: p.id,
            OR: [{ orphanedAt: { not: null } }, { reviewId: null, createdAt: { lt: cutoff } }],
          },
        });
        destroyed += gone.count;
      } catch (err) {
        failed++;
        this.logger.warn(`review photo cleanup failed for ${p.id}: ${(err as Error).message}`);
      }
    }
    return { destroyed, failed };
  }

  // ───────────── shaping ─────────────

  private photoView(p: Pick<ReviewPhoto, 'id' | 'publicId' | 'width' | 'height'>): ReviewPhotoView {
    return { id: p.id, width: p.width, height: p.height, ...this.storage.urls(p.publicId) };
  }

  private adminResponse(r: { adminResponse: string | null; adminRespondedAt: Date | null }) {
    return r.adminResponse && r.adminRespondedAt
      ? { body: r.adminResponse, at: r.adminRespondedAt.toISOString() }
      : null;
  }

  // ───────────── ratings ─────────────

  /**
   * Recomputes a product's rating from its published reviews, under a lock on the product row so
   * concurrent moderations cannot overwrite each other with stale totals. Call inside the
   * transaction that changed a review.
   */
  async recomputeRating(tx: Tx, productId: string): Promise<void> {
    await tx.$queryRaw`SELECT id FROM products WHERE id = ${productId} FOR UPDATE`;
    const agg = await tx.review.aggregate({
      where: publishedWhere(productId),
      _count: { _all: true },
      _sum: { rating: true },
    });
    await tx.product.update({
      where: { id: productId },
      data: { ratingCount: agg._count._all, ratingSum: agg._sum.rating ?? 0 },
    });
  }

  async summary(productId: string): Promise<RatingSummary> {
    await this.requireProduct(productId);
    const [groups, photoCount] = await Promise.all([
      this.prisma.review.groupBy({
        by: ['rating'],
        where: publishedWhere(productId),
        _count: { _all: true },
      }),
      this.prisma.reviewPhoto.count({
        where: { ...visiblePhoto, review: publishedWhere(productId) },
      }),
    ]);
    const distribution = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 } as RatingSummary['distribution'];
    let count = 0;
    let sum = 0;
    for (const g of groups) {
      distribution[g.rating as 1 | 2 | 3 | 4 | 5] = g._count._all;
      count += g._count._all;
      sum += g.rating * g._count._all;
    }
    return { average: roundRating(sum, count), count, distribution, photoCount };
  }

  // ───────────── public reads ─────────────

  private async requireProduct(productId: string) {
    const p = await this.prisma.product.findFirst({
      where: { id: productId, status: 'ACTIVE' },
      select: { id: true, name: true },
    });
    if (!p) throw new NotFoundException('Product not found');
    return p;
  }

  async list(productId: string, q: ReviewListQuery, viewerId: string | null): Promise<ReviewPage> {
    await this.requireProduct(productId);
    const where: Prisma.ReviewWhereInput = {
      ...publishedWhere(productId),
      ...(q.rating && { rating: q.rating }),
      ...(q.verified && { isVerifiedPurchase: true }),
      ...(q.withPhotos && { photos: { some: visiblePhoto } }),
    };
    const orderBy: Prisma.ReviewOrderByWithRelationInput[] = {
      recent: [{ publishedAt: 'desc' }, { id: 'desc' }],
      highest: [{ rating: 'desc' }, { publishedAt: 'desc' }, { id: 'desc' }],
      lowest: [{ rating: 'asc' }, { publishedAt: 'desc' }, { id: 'desc' }],
      helpful: [{ helpfulCount: 'desc' }, { publishedAt: 'desc' }, { id: 'desc' }],
    }[q.sort] as Prisma.ReviewOrderByWithRelationInput[];

    const [total, rows] = await Promise.all([
      this.prisma.review.count({ where }),
      this.prisma.review.findMany({
        where,
        orderBy,
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: {
          user: { select: { name: true } },
          photos: { where: visiblePhoto, orderBy: { sortOrder: 'asc' } },
        },
      }),
    ]);

    const ids = rows.map((r) => r.id);
    const [votes, reports] = viewerId
      ? await Promise.all([
          this.prisma.reviewHelpfulVote.findMany({
            where: { userId: viewerId, reviewId: { in: ids } },
            select: { reviewId: true },
          }),
          this.prisma.reviewReport.findMany({
            where: { userId: viewerId, reviewId: { in: ids } },
            select: { reviewId: true },
          }),
        ])
      : [[], []];
    const voted = new Set(votes.map((v) => v.reviewId));
    const reported = new Set(reports.map((v) => v.reviewId));

    const items: PublicReview[] = rows.map((r) => ({
      id: r.id,
      author: reviewerDisplayName(r.user.name),
      rating: r.rating,
      title: r.title || null,
      body: r.body ?? '',
      verifiedPurchase: r.isVerifiedPurchase,
      purchased: { color: r.purchasedColor, size: r.purchasedSize },
      publishedAt: (r.publishedAt ?? r.updatedAt).toISOString(),
      photos: r.photos.map((p) => this.photoView(p)),
      helpfulCount: r.helpfulCount,
      adminResponse: this.adminResponse(r),
      viewer: {
        isOwn: viewerId === r.userId,
        votedHelpful: voted.has(r.id),
        reported: reported.has(r.id),
      },
    }));
    return {
      items,
      total,
      page: q.page,
      pageSize: q.pageSize,
      hasMore: q.page * q.pageSize < total,
    };
  }

  async gallery(
    productId: string,
    page: number,
    pageSize = 24,
  ): Promise<{ items: GalleryPhoto[]; total: number; hasMore: boolean }> {
    await this.requireProduct(productId);
    const where: Prisma.ReviewPhotoWhereInput = {
      ...visiblePhoto,
      review: publishedWhere(productId),
    };
    const [total, rows] = await Promise.all([
      this.prisma.reviewPhoto.count({ where }),
      this.prisma.reviewPhoto.findMany({
        where,
        orderBy: [{ review: { publishedAt: 'desc' } }, { sortOrder: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: { review: { include: { user: { select: { name: true } } } } },
      }),
    ]);
    return {
      total,
      hasMore: page * pageSize < total,
      items: rows.map((p) => ({
        ...this.photoView(p),
        review: {
          id: p.review!.id,
          author: reviewerDisplayName(p.review!.user.name),
          rating: p.review!.rating,
          title: p.review!.title || null,
          body: p.review!.body ?? '',
        },
      })),
    };
  }

  // ───────────── eligibility ─────────────

  async eligible(userId: string): Promise<ReviewableItem[]> {
    const items = await this.prisma.orderItem.findMany({
      where: deliveredItemWhere(userId),
      orderBy: { order: { deliveredAt: 'desc' } },
      include: {
        order: { select: { orderNumber: true, deliveredAt: true } },
        variant: {
          select: {
            productId: true,
            product: { select: { slug: true, name: true, status: true } },
          },
        },
      },
    });
    const reviewed = new Map(
      (
        await this.prisma.review.findMany({
          where: { userId },
          select: { id: true, productId: true },
        })
      ).map((r) => [r.productId, r.id]),
    );
    // One entry per product: the most recent delivery.
    const seen = new Set<string>();
    const out: ReviewableItem[] = [];
    for (const i of items) {
      const v = i.variant;
      if (!v || v.product.status !== 'ACTIVE' || seen.has(v.productId)) continue;
      seen.add(v.productId);
      out.push({
        productId: v.productId,
        productSlug: v.product.slug,
        productName: v.product.name,
        imageUrl: i.imageUrl,
        color: i.color,
        size: i.size,
        orderNumber: i.order.orderNumber,
        deliveredAt: i.order.deliveredAt!.toISOString(),
        reviewId: reviewed.get(v.productId) ?? null,
      });
    }
    return out;
  }

  /** The delivered order line proving this customer bought this product, or a 403. */
  private async proofOfPurchase(db: Db, userId: string, productId: string) {
    const item = await db.orderItem.findFirst({
      where: deliveredItemWhere(userId, productId),
      orderBy: { order: { deliveredAt: 'desc' } },
      select: { id: true, color: true, size: true },
    });
    if (!item) {
      throw new BusinessError(
        'REVIEW_NOT_ELIGIBLE',
        'You can review a piece once it has been delivered to you.',
        undefined,
        403,
      );
    }
    return item;
  }

  // ───────────── photos ─────────────

  async uploadPhoto(
    userId: string,
    file: { buffer: Buffer; mimetype: string; size: number },
  ): Promise<UploadedReviewPhoto> {
    const declared = DECLARED[file.mimetype?.toLowerCase()];
    const actual = sniffReviewImage(file.buffer);
    if (!declared || !actual || declared !== actual) {
      throw new BusinessError(
        'PHOTO_INVALID',
        'Upload a JPEG, PNG or WebP photo. The file content must match its type.',
        undefined,
        415,
      );
    }
    if (!this.storage.isConfigured()) {
      throw new BusinessError(
        'PHOTO_UPLOADS_UNAVAILABLE',
        'Photo uploads are not available right now. You can still submit your review without photos.',
        undefined,
        503,
      );
    }
    const pending = await this.prisma.reviewPhoto.count({
      where: { ownerId: userId, reviewId: null, orphanedAt: null },
    });
    if (pending >= MAX_PENDING_UPLOADS) {
      throw new BusinessError(
        'TOO_MANY_PENDING_PHOTOS',
        'You have several photos waiting to be attached. Submit or remove them first.',
        undefined,
        429,
      );
    }
    let clean: Buffer;
    try {
      clean = stripImageMetadata(file.buffer, actual);
    } catch (e) {
      if (e instanceof MalformedImageError) {
        throw new BusinessError(
          'PHOTO_INVALID',
          'This photo file appears to be damaged.',
          undefined,
          415,
        );
      }
      throw e;
    }
    const stored = await this.storage.upload(clean);
    const row = await this.prisma.reviewPhoto.create({
      data: { ownerId: userId, ...stored },
    });
    return { ...this.photoView(row), bytes: row.bytes };
  }

  /** Removes a photo the customer uploaded and has not submitted (or is editing out). */
  async removePendingPhoto(userId: string, photoId: string): Promise<void> {
    const res = await this.prisma.reviewPhoto.updateMany({
      where: { id: photoId, ownerId: userId, reviewId: null, orphanedAt: null },
      data: { orphanedAt: new Date() },
    });
    if (!res.count) throw new NotFoundException('Photo not found');
  }

  /**
   * Attaches exactly these photos (in this order) to a review. Each must belong to the customer and
   * be unattached or already on this review; photos dropped from the review become orphans.
   */
  private async setPhotos(tx: Tx, userId: string, reviewId: string, photoIds: string[]) {
    if (photoIds.length > REVIEW_PHOTO_MAX_COUNT) {
      throw new BusinessError(
        'TOO_MANY_PHOTOS',
        `Up to ${REVIEW_PHOTO_MAX_COUNT} photos.`,
        undefined,
        422,
      );
    }
    const current = await tx.reviewPhoto.findMany({ where: { reviewId, orphanedAt: null } });
    const dropped = current.filter((p) => !photoIds.includes(p.id)).map((p) => p.id);
    if (dropped.length) {
      await tx.reviewPhoto.updateMany({
        where: { id: { in: dropped } },
        data: { reviewId: null, orphanedAt: new Date() },
      });
    }
    for (const [sortOrder, id] of photoIds.entries()) {
      const res = await tx.reviewPhoto.updateMany({
        where: {
          id,
          ownerId: userId,
          orphanedAt: null,
          OR: [{ reviewId: null }, { reviewId }],
        },
        data: { reviewId, sortOrder },
      });
      if (res.count !== 1) {
        throw new BusinessError(
          'PHOTO_NOT_AVAILABLE',
          'One of the photos is no longer available. Remove it and try again.',
          undefined,
          422,
        );
      }
    }
    return current.filter((p) => dropped.includes(p.id));
  }

  // ───────────── customer writes ─────────────

  /**
   * Automatic checks that replace pre-publication moderation: spam patterns, and the same text
   * pasted on another product. Never the rating: one star publishes exactly like five.
   */
  private async screen(
    userId: string,
    input: { title: string; body: string },
    except: { productId: string } | { reviewId: string },
  ) {
    const spam = reviewSpamReason(input.title, input.body);
    if (spam) throw new BusinessError('REVIEW_SPAM', spam, undefined, 422);
    const mine = await this.prisma.review.findMany({
      where: {
        userId,
        ...('productId' in except
          ? { productId: { not: except.productId } }
          : { id: { not: except.reviewId } }),
      },
      select: { body: true },
      take: 200,
    });
    const text = normaliseForDuplicateCheck(input.body);
    if (mine.some((r) => normaliseForDuplicateCheck(r.body ?? '') === text)) {
      throw new BusinessError(
        'REVIEW_DUPLICATE_TEXT',
        'You have already posted this exact review for another piece. Please describe this piece.',
        undefined,
        422,
      );
    }
  }

  /** Valid reviews are published immediately; the rating is recomputed in the same transaction. */
  async create(
    userId: string,
    productId: string,
    input: { rating: number; title: string; body: string; photoIds: string[] },
  ): Promise<OwnReview> {
    const product = await this.requireProduct(productId);
    const proof = await this.proofOfPurchase(this.prisma, userId, productId);
    if (await this.prisma.review.findUnique({ where: { productId_userId: { productId, userId } } }))
      throw this.alreadyReviewed();
    await this.screen(userId, input, { productId });
    let reviewId: string;
    try {
      reviewId = await this.prisma.$transaction(async (tx) => {
        // Lock the product row FIRST: inserting a review takes a key-share lock on it (foreign
        // key), so taking FOR UPDATE only afterwards (in recomputeRating) deadlocks two concurrent
        // submissions.
        await tx.$queryRaw`SELECT id FROM products WHERE id = ${productId} FOR UPDATE`;
        const now = new Date();
        const r = await tx.review.create({
          data: {
            productId,
            userId,
            orderItemId: proof.id,
            rating: input.rating,
            title: input.title || null,
            body: input.body,
            status: 'PUBLISHED',
            submittedAt: now,
            publishedAt: now,
            isVerifiedPurchase: true,
            purchasedColor: proof.color,
            purchasedSize: proof.size,
          },
        });
        await this.setPhotos(tx, userId, r.id, input.photoIds);
        await this.recomputeRating(tx, productId);
        await this.reminders.complete(tx, userId, productId, now);
        await this.log(tx, r.id, null, 'customer.submit', null, 'PUBLISHED', null, 'CUSTOMER');
        await this.notify(tx, userId, 'review_submitted', [product.name]);
        return r.id;
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw this.alreadyReviewed();
      }
      throw err;
    }
    return this.own(userId, reviewId);
  }

  private alreadyReviewed() {
    return new BusinessError(
      'ALREADY_REVIEWED',
      'You have already reviewed this piece. You can edit your review from My Reviews.',
      undefined,
      409,
    );
  }

  /**
   * Valid edits are published immediately (a published review stays published, with its rating
   * recomputed). A review an admin hid or rejected keeps that status: editing never restores it
   * automatically. The verified-purchase link is never changed.
   */
  async update(
    userId: string,
    reviewId: string,
    input: { rating: number; title: string; body: string; photoIds: string[] },
  ): Promise<OwnReview> {
    const owned = await this.prisma.review.findUnique({
      where: { id: reviewId },
      select: { userId: true },
    });
    if (!owned || owned.userId !== userId) throw new NotFoundException('Review not found');
    await this.screen(userId, input, { reviewId });
    const dropped = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM reviews WHERE id = ${reviewId} FOR UPDATE`;
      const r = await tx.review.findUnique({ where: { id: reviewId } });
      if (!r || r.userId !== userId) throw new NotFoundException('Review not found');
      const now = new Date();
      const to: ReviewStatus =
        r.status === 'PUBLISHED' || r.status === 'PENDING' ? 'PUBLISHED' : r.status;
      await tx.review.update({
        where: { id: reviewId },
        data: {
          rating: input.rating,
          title: input.title || null,
          body: input.body,
          status: to,
          submittedAt: now,
          ...(to === 'PUBLISHED' && { publishedAt: r.publishedAt ?? now }),
        },
      });
      const removed = await this.setPhotos(tx, userId, reviewId, input.photoIds);
      if (to === 'PUBLISHED' || r.status === 'PUBLISHED') {
        await this.recomputeRating(tx, r.productId);
      }
      await this.log(tx, reviewId, null, 'customer.edit', r.status, to, null, 'CUSTOMER', {
        ratingFrom: r.rating,
        ratingTo: input.rating,
      });
      return r.status === 'PUBLISHED' ? removed : [];
    });
    // Photos taken out of a public review stop resolving straight away; the sweep destroys them.
    for (const p of dropped) {
      try {
        const next = await this.storage.retire(p.publicId);
        await this.prisma.reviewPhoto.update({ where: { id: p.id }, data: { publicId: next } });
      } catch (err) {
        this.logger.warn(`could not retire review photo ${p.id}: ${(err as Error).message}`);
      }
    }
    return this.own(userId, reviewId);
  }

  async remove(userId: string, reviewId: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM reviews WHERE id = ${reviewId} FOR UPDATE`;
      const r = await tx.review.findUnique({ where: { id: reviewId } });
      if (!r || r.userId !== userId) throw new NotFoundException('Review not found');
      await this.deleteInTx(tx, r, null, 'customer.delete', null, 'CUSTOMER');
    });
  }

  private async deleteInTx(
    tx: Tx,
    r: { id: string; productId: string; status: ReviewStatus; rating: number; userId: string },
    adminId: string | null,
    action: string,
    reason: string | null,
    actorType: 'ADMIN' | 'CUSTOMER',
  ) {
    // Photos become orphans: the sweep removes them from Cloudinary, then from the database.
    await tx.reviewPhoto.updateMany({
      where: { reviewId: r.id },
      data: { reviewId: null, orphanedAt: new Date() },
    });
    await this.log(tx, r.id, adminId, action, r.status, null, reason, actorType, {
      productId: r.productId,
      rating: r.rating,
      userId: r.userId,
    });
    await tx.review.delete({ where: { id: r.id } });
    if (r.status === 'PUBLISHED') await this.recomputeRating(tx, r.productId);
  }

  // ───────────── helpful votes & reports ─────────────

  private async publishedOther(reviewId: string, userId: string) {
    const r = await this.prisma.review.findUnique({
      where: { id: reviewId },
      select: { id: true, status: true, userId: true },
    });
    if (!r || r.status !== 'PUBLISHED') throw new NotFoundException('Review not found');
    if (r.userId === userId) {
      throw new BusinessError(
        'OWN_REVIEW',
        'You cannot do that on your own review.',
        undefined,
        403,
      );
    }
  }

  private async syncHelpful(tx: Tx, reviewId: string): Promise<number> {
    const n = await tx.reviewHelpfulVote.count({ where: { reviewId } });
    await tx.review.update({ where: { id: reviewId }, data: { helpfulCount: n } });
    return n;
  }

  /** Idempotent: voting twice keeps one vote. */
  async vote(userId: string, reviewId: string, helpful: boolean) {
    await this.publishedOther(reviewId, userId);
    const helpfulCount = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM reviews WHERE id = ${reviewId} FOR UPDATE`;
      if (helpful) {
        await tx.reviewHelpfulVote.createMany({
          data: [{ reviewId, userId }],
          skipDuplicates: true,
        });
      } else {
        await tx.reviewHelpfulVote.deleteMany({ where: { reviewId, userId } });
      }
      return this.syncHelpful(tx, reviewId);
    });
    return { helpfulCount, votedHelpful: helpful };
  }

  /** One report per customer per review; repeating it changes nothing. */
  async report(userId: string, reviewId: string, reason: ReviewReportReason, details?: string) {
    await this.publishedOther(reviewId, userId);
    const res = await this.prisma.reviewReport.createMany({
      data: [{ reviewId, userId, reason, details: details || null }],
      skipDuplicates: true,
    });
    return { reported: true, duplicate: res.count === 0 };
  }

  // ───────────── account ─────────────

  private async ownRows(userId: string, reviewId?: string) {
    return this.prisma.review.findMany({
      where: { userId, ...(reviewId && { id: reviewId }) },
      orderBy: { submittedAt: 'desc' },
      include: {
        product: {
          select: {
            id: true,
            slug: true,
            name: true,
            images: { where: { isPrimary: true }, take: 1, select: { url: true } },
          },
        },
        orderItem: { select: { imageUrl: true } },
        photos: { where: { orphanedAt: null }, orderBy: { sortOrder: 'asc' } },
      },
    });
  }

  private toOwn(r: Awaited<ReturnType<ReviewsService['ownRows']>>[number]): OwnReview {
    return {
      id: r.id,
      status: r.status,
      rating: r.rating,
      title: r.title || null,
      body: r.body ?? '',
      rejectionReason: r.status === 'REJECTED' ? r.rejectionReason : null,
      adminResponse: this.adminResponse(r),
      submittedAt: r.submittedAt.toISOString(),
      publishedAt: r.publishedAt?.toISOString() ?? null,
      product: {
        id: r.product.id,
        slug: r.product.slug,
        name: r.product.name,
        imageUrl: r.orderItem?.imageUrl || r.product.images[0]?.url || null,
      },
      purchased: { color: r.purchasedColor, size: r.purchasedSize },
      photos: r.photos.map((p) => ({ ...this.photoView(p), hidden: p.status === 'HIDDEN' })),
    };
  }

  async own(userId: string, reviewId: string): Promise<OwnReview> {
    const [r] = await this.ownRows(userId, reviewId);
    if (!r) throw new NotFoundException('Review not found');
    return this.toOwn(r);
  }

  async account(userId: string): Promise<AccountReviews> {
    const [eligible, rows] = await Promise.all([this.eligible(userId), this.ownRows(userId)]);
    return { eligible, reviews: rows.map((r) => this.toOwn(r)) };
  }

  async preferences(userId: string) {
    const u = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { reviewEmails: true },
    });
    return u;
  }

  async setPreferences(userId: string, reviewEmails: boolean) {
    await this.prisma.user.update({ where: { id: userId }, data: { reviewEmails } });
    return { reviewEmails };
  }

  // ───────────── notifications ─────────────

  /** Queues a review e-mail inside the caller's transaction, if the customer wants them. */
  private async notify(
    tx: Tx,
    userId: string,
    template: TemplateName,
    productNames: string[],
    extra: { reason?: string | null; response?: string | null } = {},
  ) {
    const u = await tx.user.findUnique({
      where: { id: userId },
      select: { email: true, name: true, reviewEmails: true, status: true },
    });
    if (!u || !u.reviewEmails || u.status !== 'ACTIVE') return;
    await this.mail.enqueue(tx, {
      orderId: null,
      template,
      to: u.email,
      payload: {
        orderNumber: '',
        customerName: u.name.split(/\s+/)[0],
        productNames,
        orderUrl: this.mail.siteUrl('/account/reviews'),
        ctaUrl: this.mail.siteUrl('/account/reviews'),
        ctaLabel: 'Go to My Reviews',
        ...extra,
      },
    });
  }

  // ───────────── moderation ─────────────

  private log(
    tx: Tx,
    reviewId: string | null,
    adminId: string | null,
    action: string,
    from: ReviewStatus | null,
    to: ReviewStatus | null,
    reason: string | null,
    actorType: 'ADMIN' | 'CUSTOMER' | 'SYSTEM' = 'ADMIN',
    metadata?: object,
  ) {
    return tx.reviewModerationLog.create({
      data: {
        reviewId,
        adminUserId: adminId,
        actorType,
        action,
        fromStatus: from,
        toStatus: to,
        reason,
        metadata: metadata as Prisma.InputJsonValue | undefined,
      },
    });
  }

  private audit(tx: Tx, actor: ModeratorActor, action: string, reviewId: string, metadata: object) {
    return tx.auditLog.create({
      data: {
        adminUserId: actor.id,
        action,
        entityType: 'Review',
        entityId: reviewId,
        metadata: metadata as Prisma.InputJsonValue,
        ip: actor.ip,
        userAgent: actor.userAgent,
      },
    });
  }

  /**
   * Moves a review through its lifecycle. The rating is recomputed in the same transaction, so a
   * product's average can never disagree with its published reviews. The review's text and rating
   * are never changed here.
   */
  async moderate(
    reviewId: string,
    action: ReviewModerationAction,
    reason: string | undefined,
    actor: ModeratorActor,
  ) {
    const { from, to } = REVIEW_TRANSITIONS[action];
    const leftPublic = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM reviews WHERE id = ${reviewId} FOR UPDATE`;
      const r = await tx.review.findUnique({
        where: { id: reviewId },
        include: { product: { select: { name: true } } },
      });
      if (!r) throw new NotFoundException('Review not found');
      if (r.status !== from) {
        throw new BusinessError(
          'INVALID_REVIEW_TRANSITION',
          `A ${r.status.toLowerCase()} review cannot be ${action === 'approve' ? 'approved' : `${action}d`}.`,
          { status: r.status },
          409,
        );
      }
      await tx.review.update({
        where: { id: reviewId },
        data: {
          status: to,
          ...(to === 'PUBLISHED' && {
            publishedAt: r.publishedAt ?? new Date(),
            rejectionReason: null,
          }),
          ...(to === 'REJECTED' && { rejectionReason: reason ?? null }),
        },
      });
      if (from === 'PUBLISHED' || to === 'PUBLISHED') await this.recomputeRating(tx, r.productId);
      await this.log(tx, reviewId, actor.id, `admin.${action}`, from, to, reason ?? null);
      await this.audit(tx, actor, `review.${action}`, reviewId, {
        from,
        to,
        reason: reason ?? null,
      });
      if (action === 'approve')
        await this.notify(tx, r.userId, 'review_published', [r.product.name]);
      if (action === 'reject')
        await this.notify(tx, r.userId, 'review_rejected', [r.product.name], {
          reason: reason ?? null,
        });
      return from === 'PUBLISHED';
    });
    if (leftPublic) await this.retirePhotos(reviewId);
    return this.adminDetail(reviewId);
  }

  /**
   * One-off move to automatic publishing: publishes PENDING reviews (submitted while approval was
   * required) that pass every check a new review must pass - delivered purchase by the reviewer,
   * rating 1-5, text length and spam rules, no open reports, and photos owned by the reviewer.
   * Anything else stays PENDING for an admin, with the reason returned. Rejected and hidden
   * reviews are never touched. Dry run unless `apply` is set.
   */
  async publishEligiblePending(apply: boolean) {
    const rows = await this.prisma.review.findMany({
      where: { status: 'PENDING' },
      orderBy: { submittedAt: 'asc' },
      include: {
        photos: { where: { orphanedAt: null } },
        _count: { select: { reports: { where: { status: 'OPEN' } } } },
      },
    });
    const results: { id: string; productId: string; published: boolean; reason?: string }[] = [];
    for (const r of rows) {
      const body = (r.body ?? '').trim();
      let reason: string | null = null;
      if (!Number.isInteger(r.rating) || r.rating < 1 || r.rating > 5) reason = 'invalid rating';
      else if (body.length < REVIEW_BODY_MIN || body.length > REVIEW_BODY_MAX)
        reason = 'review text length';
      else if (reviewSpamReason(r.title ?? '', body)) reason = 'spam check';
      else if (r._count.reports > 0) reason = 'has open reports';
      else if (r.photos.some((p) => p.ownerId !== r.userId)) reason = 'photo not owned by reviewer';
      else {
        const proof = await this.prisma.orderItem.findFirst({
          where: deliveredItemWhere(r.userId, r.productId),
          select: { id: true },
        });
        if (!proof) reason = 'no delivered purchase';
      }
      if (reason || !apply) {
        results.push({
          id: r.id,
          productId: r.productId,
          published: false,
          ...(reason && { reason }),
        });
        continue;
      }
      await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM reviews WHERE id = ${r.id} FOR UPDATE`;
        const moved = await tx.review.updateMany({
          where: { id: r.id, status: 'PENDING' },
          data: { status: 'PUBLISHED', publishedAt: new Date(), isVerifiedPurchase: true },
        });
        if (!moved.count) return;
        await this.recomputeRating(tx, r.productId);
        await this.reminders.complete(tx, r.userId, r.productId, new Date());
        await this.log(
          tx,
          r.id,
          null,
          'system.auto_publish',
          'PENDING',
          'PUBLISHED',
          null,
          'SYSTEM',
        );
      });
      results.push({ id: r.id, productId: r.productId, published: true });
    }
    return {
      pending: rows.length,
      eligible: results.filter((x) => x.published || !x.reason).length,
      published: results.filter((x) => x.published).length,
      results,
    };
  }

  /**
   * Photos that were public get a new Cloudinary id, so links handed out while the review was
   * published stop working. Best effort, after the transaction; failures are logged.
   */
  private async retirePhotos(reviewId: string, onlyIds?: string[]) {
    const photos = await this.prisma.reviewPhoto.findMany({
      where: { reviewId, orphanedAt: null, ...(onlyIds && { id: { in: onlyIds } }) },
    });
    for (const p of photos) {
      try {
        const next = await this.storage.retire(p.publicId);
        await this.prisma.reviewPhoto.update({ where: { id: p.id }, data: { publicId: next } });
      } catch (err) {
        this.logger.warn(`could not retire review photo ${p.id}: ${(err as Error).message}`);
      }
    }
  }

  async respond(reviewId: string, response: string, actor: ModeratorActor) {
    await this.prisma.$transaction(async (tx) => {
      const r = await tx.review.findUnique({
        where: { id: reviewId },
        include: { product: { select: { name: true } } },
      });
      if (!r) throw new NotFoundException('Review not found');
      await tx.review.update({
        where: { id: reviewId },
        data: response
          ? { adminResponse: response, adminRespondedAt: new Date() }
          : { adminResponse: null, adminRespondedAt: null },
      });
      await this.log(
        tx,
        reviewId,
        actor.id,
        response ? 'admin.respond' : 'admin.remove_response',
        r.status,
        r.status,
        null,
      );
      await this.audit(
        tx,
        actor,
        response ? 'review.respond' : 'review.remove_response',
        reviewId,
        {},
      );
      if (response && r.status === 'PUBLISHED')
        await this.notify(tx, r.userId, 'review_response', [r.product.name], { response });
    });
    return this.adminDetail(reviewId);
  }

  async setPhotoHidden(
    reviewId: string,
    photoId: string,
    hidden: boolean,
    actor: ModeratorActor,
    reason?: string,
  ) {
    const wasPublicAndVisible = await this.prisma.$transaction(async (tx) => {
      const p = await tx.reviewPhoto.findFirst({
        where: { id: photoId, reviewId, orphanedAt: null },
        include: { review: { select: { status: true } } },
      });
      if (!p) throw new NotFoundException('Photo not found');
      await tx.reviewPhoto.update({
        where: { id: photoId },
        data: { status: hidden ? 'HIDDEN' : 'VISIBLE' },
      });
      await this.log(
        tx,
        reviewId,
        actor.id,
        hidden ? 'admin.hide_photo' : 'admin.show_photo',
        null,
        null,
        reason ?? null,
        'ADMIN',
        { photoId },
      );
      await this.audit(tx, actor, hidden ? 'review.photo.hide' : 'review.photo.show', reviewId, {
        photoId,
        reason: reason ?? null,
      });
      return hidden && p.status === 'VISIBLE' && p.review?.status === 'PUBLISHED';
    });
    if (wasPublicAndVisible) await this.retirePhotos(reviewId, [photoId]);
    return this.adminDetail(reviewId);
  }

  async resolveReports(reviewId: string, action: 'resolve' | 'dismiss', actor: ModeratorActor) {
    await this.prisma.$transaction(async (tx) => {
      const n = await tx.reviewReport.updateMany({
        where: { reviewId, status: 'OPEN' },
        data: {
          status: action === 'resolve' ? 'RESOLVED' : 'DISMISSED',
          resolvedAt: new Date(),
          resolvedById: actor.id,
        },
      });
      if (!n.count)
        throw new BusinessError(
          'NO_OPEN_REPORTS',
          'This review has no open reports.',
          undefined,
          409,
        );
      await this.log(tx, reviewId, actor.id, `admin.reports_${action}`, null, null, null, 'ADMIN', {
        count: n.count,
      });
      await this.audit(tx, actor, `review.reports.${action}`, reviewId, { count: n.count });
    });
    return this.adminDetail(reviewId);
  }

  async adminDelete(reviewId: string, reason: string, actor: ModeratorActor) {
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM reviews WHERE id = ${reviewId} FOR UPDATE`;
      const r = await tx.review.findUnique({ where: { id: reviewId } });
      if (!r) throw new NotFoundException('Review not found');
      await this.deleteInTx(tx, r, actor.id, 'admin.delete', reason, 'ADMIN');
      await this.audit(tx, actor, 'review.delete', reviewId, {
        reason,
        status: r.status,
        rating: r.rating,
      });
    });
  }

  // ───────────── admin reads ─────────────

  async adminList(q: AdminReviewQuery): Promise<AdminReviewList> {
    const where: Prisma.ReviewWhereInput = {
      ...(q.status && { status: q.status }),
      ...(q.rating && { rating: q.rating }),
      ...(q.reported && { reports: { some: { status: 'OPEN' } } }),
      ...(q.product && {
        product: {
          OR: [
            { name: { contains: q.product, mode: 'insensitive' } },
            { slug: { contains: q.product.toLowerCase() } },
          ],
        },
      }),
      ...((q.from || q.to) && {
        submittedAt: {
          ...(q.from && { gte: new Date(`${q.from}T00:00:00.000Z`) }),
          ...(q.to && { lt: new Date(new Date(`${q.to}T00:00:00.000Z`).getTime() + 86_400_000) }),
        },
      }),
    };
    const [total, rows, byStatus, reported, avg] = await Promise.all([
      this.prisma.review.count({ where }),
      this.prisma.review.findMany({
        where,
        orderBy: [{ submittedAt: 'desc' }, { id: 'desc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: {
          user: { select: { name: true } },
          product: {
            select: {
              id: true,
              name: true,
              slug: true,
              images: { where: { isPrimary: true }, take: 1, select: { url: true } },
            },
          },
          photos: { where: { orphanedAt: null }, orderBy: { sortOrder: 'asc' } },
          _count: { select: { reports: { where: { status: 'OPEN' } } } },
        },
      }),
      this.prisma.review.groupBy({ by: ['status'], _count: { _all: true } }),
      this.prisma.review.count({ where: { reports: { some: { status: 'OPEN' } } } }),
      this.prisma.review.aggregate({
        where: { status: 'PUBLISHED' },
        _avg: { rating: true },
        _count: { _all: true },
      }),
    ]);
    const n = (s: ReviewStatus) => byStatus.find((b) => b.status === s)?._count._all ?? 0;
    return {
      stats: {
        total: byStatus.reduce((t, b) => t + b._count._all, 0),
        pending: n('PENDING'),
        published: n('PUBLISHED'),
        rejected: n('REJECTED'),
        hidden: n('HIDDEN'),
        reported,
        averagePublished:
          avg._count._all > 0 && avg._avg.rating !== null
            ? Math.round(avg._avg.rating * 10) / 10
            : null,
      },
      items: rows.map((r) => ({
        id: r.id,
        status: r.status,
        rating: r.rating,
        title: r.title || null,
        bodyPreview: (r.body ?? '').slice(0, 160),
        author: reviewerDisplayName(r.user.name),
        verifiedPurchase: r.isVerifiedPurchase,
        submittedAt: r.submittedAt.toISOString(),
        product: {
          id: r.product.id,
          name: r.product.name,
          slug: r.product.slug,
          imageUrl: r.product.images[0]?.url ?? null,
        },
        photoCount: r.photos.length,
        thumbs: r.photos.slice(0, 3).map((p) => this.storage.urls(p.publicId).thumbUrl),
        openReports: r._count.reports,
      })),
      total,
      page: q.page,
      pageSize: q.pageSize,
    };
  }

  async adminDetail(reviewId: string): Promise<AdminReviewDetail> {
    const r = await this.prisma.review.findUnique({
      where: { id: reviewId },
      include: {
        user: { select: { name: true } },
        product: {
          select: {
            id: true,
            name: true,
            slug: true,
            images: { where: { isPrimary: true }, take: 1, select: { url: true } },
          },
        },
        orderItem: { select: { order: { select: { orderNumber: true } } } },
        photos: { where: { orphanedAt: null }, orderBy: { sortOrder: 'asc' } },
        reports: { orderBy: { createdAt: 'desc' } },
        logs: { orderBy: { createdAt: 'desc' } },
      },
    });
    if (!r) throw new NotFoundException('Review not found');
    const adminIds = [...new Set(r.logs.map((l) => l.adminUserId).filter((x): x is string => !!x))];
    const admins = new Map(
      (
        await this.prisma.adminUser.findMany({
          where: { id: { in: adminIds } },
          select: { id: true, name: true },
        })
      ).map((a) => [a.id, a.name]),
    );
    return {
      id: r.id,
      status: r.status,
      rating: r.rating,
      title: r.title || null,
      body: r.body ?? '',
      author: reviewerDisplayName(r.user.name),
      verifiedPurchase: r.isVerifiedPurchase,
      submittedAt: r.submittedAt.toISOString(),
      publishedAt: r.publishedAt?.toISOString() ?? null,
      rejectionReason: r.rejectionReason,
      adminResponse: this.adminResponse(r),
      product: {
        id: r.product.id,
        name: r.product.name,
        slug: r.product.slug,
        imageUrl: r.product.images[0]?.url ?? null,
      },
      purchased: {
        color: r.purchasedColor,
        size: r.purchasedSize,
        orderNumber: r.orderItem?.order.orderNumber ?? null,
      },
      helpfulCount: r.helpfulCount,
      photoCount: r.photos.length,
      openReports: r.reports.filter((x) => x.status === 'OPEN').length,
      photos: r.photos.map((p) => ({ ...this.photoView(p), hidden: p.status === 'HIDDEN' })),
      reports: r.reports.map((x) => ({
        id: x.id,
        reason: x.reason,
        details: x.details,
        status: x.status,
        createdAt: x.createdAt.toISOString(),
      })),
      history: r.logs.map((l) => ({
        action: l.action,
        fromStatus: l.fromStatus,
        toStatus: l.toStatus,
        reason: l.reason,
        by:
          l.actorType === 'CUSTOMER'
            ? 'Customer'
            : l.adminUserId
              ? (admins.get(l.adminUserId) ?? 'Admin')
              : 'System',
        at: l.createdAt.toISOString(),
      })),
    };
  }

  /**
   * The single entry point for "this order was delivered", called inside the transaction that
   * records the delivery (the admin status update today; a verified Shiprocket webhook must call
   * this same method). Idempotent: repeated delivery events create no duplicate e-mail or reminder.
   */
  async onOrderDelivered(tx: Db, orderId: string): Promise<void> {
    await this.queueInvitation(tx, orderId);
    await this.reminders.createForOrder(tx, orderId);
  }

  /**
   * Invites a registered customer to review what they received - once per order, and only if
   * they accept review e-mails.
   */
  async queueInvitation(tx: Db, orderId: string): Promise<void> {
    const order = await tx.order.findUnique({
      where: { id: orderId },
      select: { userId: true, items: { select: { productName: true } } },
    });
    if (!order?.userId) return;
    const already = await tx.notification.count({
      where: { orderId, template: 'review_invitation' },
    });
    if (already) return;
    const u = await tx.user.findUnique({
      where: { id: order.userId },
      select: { email: true, name: true, reviewEmails: true, status: true },
    });
    if (!u || !u.reviewEmails || u.status !== 'ACTIVE') return;
    await this.mail.enqueue(tx, {
      orderId,
      template: 'review_invitation',
      to: u.email,
      payload: {
        orderNumber: '',
        customerName: u.name.split(/\s+/)[0],
        productNames: [...new Set(order.items.map((i) => i.productName))],
        orderUrl: this.mail.siteUrl('/account/reviews'),
        ctaUrl: this.mail.siteUrl('/account/reviews'),
        ctaLabel: 'Write a review',
      },
    });
  }
}
