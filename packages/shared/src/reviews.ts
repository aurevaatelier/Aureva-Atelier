import { z } from 'zod';
import { stripControlChars } from './homepage';
import {
  REVIEW_BODY_MAX,
  REVIEW_BODY_MIN,
  REVIEW_PAGE_SIZE,
  REVIEW_PHOTO_MAX_COUNT,
  REVIEW_REPORT_REASONS,
  REVIEW_SORTS,
  REVIEW_STATUSES,
  REVIEW_TITLE_MAX,
  type ReviewStatus,
  type ReviewReportReason,
} from './review-constants';

export * from './review-constants';

/*
 * Product reviews. Only customers who bought and received a product can review it, so every
 * review is a verified purchase. Valid reviews are published as soon as they are submitted;
 * admins moderate after publication (hide, restore, delete). Only published reviews count
 * towards ratings.
 */

/** Plain text: control characters stripped (newlines kept), trimmed. Always rendered as text. */
const text = (max: number) =>
  z
    .string()
    .max(max * 2)
    .transform((s) =>
      s
        .split('\n')
        .map((line) => stripControlChars(line.replace(/\r$/, '')))
        .join('\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim(),
    )
    .pipe(z.string().max(max));

export const reviewInputSchema = z.object({
  rating: z
    .number({ invalid_type_error: 'Choose a star rating', required_error: 'Choose a star rating' })
    .int('Choose a whole number of stars')
    .min(1, 'Choose a star rating')
    .max(5, 'Ratings go up to 5 stars'),
  title: text(REVIEW_TITLE_MAX).optional().default(''),
  body: text(REVIEW_BODY_MAX).pipe(
    z.string().min(REVIEW_BODY_MIN, `Write at least ${REVIEW_BODY_MIN} characters`),
  ),
  photoIds: z
    .array(z.string().min(1).max(40))
    .max(REVIEW_PHOTO_MAX_COUNT, `Up to ${REVIEW_PHOTO_MAX_COUNT} photos`)
    .default([])
    .refine((ids) => new Set(ids).size === ids.length, 'Duplicate photo'),
});
export type ReviewInput = z.input<typeof reviewInputSchema>;

export const reviewListQuerySchema = z.object({
  sort: z.enum(REVIEW_SORTS).default('recent'),
  rating: z.coerce.number().int().min(1).max(5).optional(),
  withPhotos: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
  verified: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
  page: z.coerce.number().int().min(1).max(500).default(1),
  pageSize: z.coerce.number().int().min(1).max(20).default(REVIEW_PAGE_SIZE),
});
export type ReviewListQuery = z.infer<typeof reviewListQuerySchema>;

export const reviewReportSchema = z.object({
  reason: z.enum(REVIEW_REPORT_REASONS),
  details: text(500).optional(),
});

// ───────────── admin ─────────────

export const REVIEW_MODERATION_ACTIONS = ['approve', 'reject', 'hide', 'restore'] as const;
export type ReviewModerationAction = (typeof REVIEW_MODERATION_ACTIONS)[number];

/**
 * Allowed lifecycle moves. New reviews are published on submission, so the normal workflow is
 * PUBLISHED→HIDDEN (reason required) and HIDDEN→PUBLISHED. approve/reject only apply to legacy
 * PENDING reviews submitted before automatic publishing.
 */
export const REVIEW_TRANSITIONS: Record<
  ReviewModerationAction,
  { from: ReviewStatus; to: ReviewStatus }
> = {
  approve: { from: 'PENDING', to: 'PUBLISHED' },
  reject: { from: 'PENDING', to: 'REJECTED' },
  hide: { from: 'PUBLISHED', to: 'HIDDEN' },
  restore: { from: 'HIDDEN', to: 'PUBLISHED' },
};

export const reviewModerationSchema = z
  .object({
    action: z.enum(REVIEW_MODERATION_ACTIONS),
    reason: text(500).optional(),
  })
  .refine((v) => !['reject', 'hide'].includes(v.action) || (v.reason ?? '').length >= 3, {
    message: 'Give a reason (kept in the moderation log; shown to the customer for rejections)',
    path: ['reason'],
  });

export const reviewResponseSchema = z.object({
  /** empty string removes the response */
  response: text(1000),
});
export const reviewPhotoModerationSchema = z
  .object({ hidden: z.boolean(), reason: text(500).optional() })
  .refine((v) => !v.hidden || (v.reason ?? '').length >= 3, {
    message: 'Give a reason for removing this photo',
    path: ['reason'],
  });

export const reviewReminderDismissSchema = z.object({
  ids: z.array(z.string().min(1).max(40)).min(1).max(20),
});
export const reviewReportResolutionSchema = z.object({
  action: z.enum(['resolve', 'dismiss']),
});
export const reviewAdminDeleteSchema = z.object({
  reason: text(500).pipe(z.string().min(3, 'Give a reason for deleting this review')),
});

export const adminReviewQuerySchema = z.object({
  status: z.enum(REVIEW_STATUSES).optional(),
  rating: z.coerce.number().int().min(1).max(5).optional(),
  product: z.string().trim().max(100).optional(),
  reported: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
  from: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  to: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
});
export type AdminReviewQuery = z.infer<typeof adminReviewQuerySchema>;

// ───────────── responses ─────────────

export interface RatingSummary {
  /** published reviews only; null when there are none (never a made-up rating) */
  average: number | null;
  count: number;
  distribution: Record<1 | 2 | 3 | 4 | 5, number>;
  photoCount: number;
}

/** A customer photo, delivered only through signed, size-limited URLs. */
export interface ReviewPhotoView {
  id: string;
  thumbUrl: string;
  mediumUrl: string;
  largeUrl: string;
  width: number;
  height: number;
}

export interface PublicReview {
  id: string;
  /** "Asha V." - never an email, phone or address */
  author: string;
  rating: number;
  title: string | null;
  body: string;
  verifiedPurchase: boolean;
  purchased: { color: string | null; size: string | null };
  publishedAt: string;
  photos: ReviewPhotoView[];
  helpfulCount: number;
  adminResponse: { body: string; at: string } | null;
  /** for the signed-in viewer */
  viewer: { isOwn: boolean; votedHelpful: boolean; reported: boolean };
}

export interface ReviewPage {
  items: PublicReview[];
  total: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
}

export interface GalleryPhoto extends ReviewPhotoView {
  review: { id: string; author: string; rating: number; title: string | null; body: string };
}

export interface ReviewableItem {
  productId: string;
  productSlug: string;
  productName: string;
  imageUrl: string | null;
  color: string | null;
  size: string | null;
  orderNumber: string;
  deliveredAt: string;
  /** set when the customer already reviewed this product */
  reviewId: string | null;
}

/** One product in the homepage "Your order has arrived" popup. Only what the popup shows. */
export interface ReviewReminderItem {
  id: string;
  productId: string;
  productSlug: string;
  productName: string;
  /** the purchased variant's photo */
  imageUrl: string | null;
  color: string | null;
  size: string | null;
  deliveredAt: string;
}

export interface OwnReview {
  id: string;
  status: ReviewStatus;
  rating: number;
  title: string | null;
  body: string;
  rejectionReason: string | null;
  adminResponse: { body: string; at: string } | null;
  submittedAt: string;
  publishedAt: string | null;
  product: { id: string; slug: string; name: string; imageUrl: string | null };
  purchased: { color: string | null; size: string | null };
  /** the owner also sees photos an admin removed (marked hidden) */
  photos: (ReviewPhotoView & { hidden: boolean })[];
}

export interface AccountReviews {
  eligible: ReviewableItem[];
  reviews: OwnReview[];
}

export interface UploadedReviewPhoto extends ReviewPhotoView {
  bytes: number;
}

export interface AdminReviewRow {
  id: string;
  status: ReviewStatus;
  rating: number;
  title: string | null;
  bodyPreview: string;
  author: string;
  verifiedPurchase: boolean;
  submittedAt: string;
  product: { id: string; name: string; slug: string; imageUrl: string | null };
  photoCount: number;
  thumbs: string[];
  openReports: number;
}

export interface AdminReviewDetail extends Omit<AdminReviewRow, 'bodyPreview' | 'thumbs'> {
  body: string;
  rejectionReason: string | null;
  adminResponse: { body: string; at: string } | null;
  publishedAt: string | null;
  purchased: { color: string | null; size: string | null; orderNumber: string | null };
  helpfulCount: number;
  photos: (ReviewPhotoView & { hidden: boolean })[];
  reports: {
    id: string;
    reason: ReviewReportReason;
    details: string | null;
    status: 'OPEN' | 'RESOLVED' | 'DISMISSED';
    createdAt: string;
  }[];
  history: {
    action: string;
    fromStatus: ReviewStatus | null;
    toStatus: ReviewStatus | null;
    reason: string | null;
    by: string | null;
    at: string;
  }[];
}

export interface AdminReviewStats {
  total: number;
  pending: number;
  published: number;
  rejected: number;
  hidden: number;
  reported: number;
  averagePublished: number | null;
}

export interface AdminReviewList {
  stats: AdminReviewStats;
  items: AdminReviewRow[];
  total: number;
  page: number;
  pageSize: number;
}

/** "Asha Verma" -> "Asha V."; never exposes more than a first name and an initial. */
export function reviewerDisplayName(name: string | null | undefined): string {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return 'Aureva customer';
  const first = parts[0]!.slice(0, 30);
  const last = parts.length > 1 ? parts[parts.length - 1]![0]!.toUpperCase() : '';
  return last ? `${first} ${last}.` : first;
}

/** Average rounded to one decimal place (e.g. 4.25 -> 4.3). */
export const roundRating = (sum: number, count: number): number | null =>
  count > 0 ? Math.round((sum / count) * 10) / 10 : null;
