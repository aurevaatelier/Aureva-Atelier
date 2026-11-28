/**
 * Review limits and options with no dependencies, so browser code can import them without
 * pulling the validation library into the page bundle. Re-exported by ./reviews.
 */
export const REVIEW_STATUSES = ['PENDING', 'PUBLISHED', 'REJECTED', 'HIDDEN'] as const;

export const REVIEW_PHOTO_MAX_BYTES = 5 * 1024 * 1024;

export const REVIEW_PHOTO_MAX_COUNT = 5;

export const REVIEW_PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

export const REVIEW_TITLE_MAX = 100;

export const REVIEW_BODY_MIN = 10;

export const REVIEW_BODY_MAX = 2000;

export const REVIEW_PAGE_SIZE = 6;

/** Homepage review reminder: cooldown after it is shown or dismissed ("Maybe later" / close). */
export const REVIEW_REMINDER_COOLDOWN_HOURS = 72;
/** Automatic reminders per product, at most. */
export const REVIEW_REMINDER_MAX_SHOWS = 3;
/** No automatic reminders once this many days have passed since delivery. */
export const REVIEW_REMINDER_WINDOW_DAYS = 30;
/** Products offered in one popup session (one at a time, "1 of 3"). */
export const REVIEW_REMINDER_BATCH = 5;

export const REVIEW_SORTS = ['recent', 'highest', 'lowest', 'helpful'] as const;

export const REVIEW_REPORT_REASONS = [
  'SPAM',
  'OFFENSIVE',
  'UNRELATED_PHOTO',
  'PERSONAL_INFORMATION',
  'OTHER',
] as const;

export const REVIEW_REPORT_LABELS: Record<ReviewReportReason, string> = {
  SPAM: 'Spam or advertising',
  OFFENSIVE: 'Offensive content',
  UNRELATED_PHOTO: 'Unrelated photograph',
  PERSONAL_INFORMATION: 'Shares personal information',
  OTHER: 'Something else',
};

export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

export type ReviewSort = (typeof REVIEW_SORTS)[number];

export type ReviewReportReason = (typeof REVIEW_REPORT_REASONS)[number];
