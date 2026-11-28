-- Product reviews: verified-purchase reviews with moderation, customer photos, helpful votes,
-- reports and a moderation log. Additive except for the in-place enum rename below; no data is
-- removed.

-- CreateEnum
CREATE TYPE "ReviewPhotoStatus" AS ENUM ('VISIBLE', 'HIDDEN');

-- CreateEnum
CREATE TYPE "ReviewReportReason" AS ENUM ('SPAM', 'OFFENSIVE', 'UNRELATED_PHOTO', 'PERSONAL_INFORMATION', 'OTHER');

-- CreateEnum
CREATE TYPE "ReviewReportStatus" AS ENUM ('OPEN', 'RESOLVED', 'DISMISSED');

-- AlterEnum (in place: existing rows keep their meaning; APPROVED reviews become PUBLISHED)
ALTER TYPE "ReviewStatus" RENAME VALUE 'APPROVED' TO 'PUBLISHED';
ALTER TYPE "ReviewStatus" ADD VALUE IF NOT EXISTS 'HIDDEN';

-- DropIndex
DROP INDEX "reviews_productId_status_idx";

-- AlterTable
ALTER TABLE "products" ADD COLUMN     "ratingCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "ratingSum" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "reviews" ADD COLUMN     "adminRespondedAt" TIMESTAMP(3),
ADD COLUMN     "adminResponse" TEXT,
ADD COLUMN     "helpfulCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "orderItemId" TEXT,
ADD COLUMN     "publishedAt" TIMESTAMP(3),
ADD COLUMN     "purchasedColor" TEXT,
ADD COLUMN     "purchasedSize" TEXT,
ADD COLUMN     "rejectionReason" TEXT,
ADD COLUMN     "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ALTER COLUMN "title" SET DATA TYPE VARCHAR(100);

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "reviewEmails" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "review_photos" (
    "id" TEXT NOT NULL,
    "reviewId" TEXT,
    "ownerId" TEXT,
    "publicId" TEXT NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "bytes" INTEGER NOT NULL,
    "format" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "status" "ReviewPhotoStatus" NOT NULL DEFAULT 'VISIBLE',
    "orphanedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "review_photos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "review_helpful_votes" (
    "id" TEXT NOT NULL,
    "reviewId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "review_helpful_votes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "review_reports" (
    "id" TEXT NOT NULL,
    "reviewId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "reason" "ReviewReportReason" NOT NULL,
    "details" TEXT,
    "status" "ReviewReportStatus" NOT NULL DEFAULT 'OPEN',
    "resolvedAt" TIMESTAMP(3),
    "resolvedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "review_reports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "review_moderation_logs" (
    "id" TEXT NOT NULL,
    "reviewId" TEXT,
    "adminUserId" TEXT,
    "actorType" TEXT NOT NULL DEFAULT 'ADMIN',
    "action" TEXT NOT NULL,
    "fromStatus" "ReviewStatus",
    "toStatus" "ReviewStatus",
    "reason" TEXT,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "review_moderation_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "review_photos_publicId_key" ON "review_photos"("publicId");

-- CreateIndex
CREATE INDEX "review_photos_reviewId_sortOrder_idx" ON "review_photos"("reviewId", "sortOrder");

-- CreateIndex
CREATE INDEX "review_photos_ownerId_reviewId_idx" ON "review_photos"("ownerId", "reviewId");

-- CreateIndex
CREATE INDEX "review_photos_orphanedAt_idx" ON "review_photos"("orphanedAt");

-- CreateIndex
CREATE INDEX "review_photos_reviewId_createdAt_idx" ON "review_photos"("reviewId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "review_helpful_votes_reviewId_userId_key" ON "review_helpful_votes"("reviewId", "userId");

-- CreateIndex
CREATE INDEX "review_reports_status_createdAt_idx" ON "review_reports"("status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "review_reports_reviewId_userId_key" ON "review_reports"("reviewId", "userId");

-- CreateIndex
CREATE INDEX "review_moderation_logs_reviewId_createdAt_idx" ON "review_moderation_logs"("reviewId", "createdAt");

-- CreateIndex
CREATE INDEX "reviews_productId_status_publishedAt_idx" ON "reviews"("productId", "status", "publishedAt");

-- CreateIndex
CREATE INDEX "reviews_productId_status_rating_idx" ON "reviews"("productId", "status", "rating");

-- CreateIndex
CREATE INDEX "reviews_status_submittedAt_idx" ON "reviews"("status", "submittedAt");

-- CreateIndex
CREATE INDEX "reviews_userId_idx" ON "reviews"("userId");

-- AddForeignKey
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_orderItemId_fkey" FOREIGN KEY ("orderItemId") REFERENCES "order_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "review_photos" ADD CONSTRAINT "review_photos_reviewId_fkey" FOREIGN KEY ("reviewId") REFERENCES "reviews"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "review_photos" ADD CONSTRAINT "review_photos_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "review_helpful_votes" ADD CONSTRAINT "review_helpful_votes_reviewId_fkey" FOREIGN KEY ("reviewId") REFERENCES "reviews"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "review_helpful_votes" ADD CONSTRAINT "review_helpful_votes_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "review_reports" ADD CONSTRAINT "review_reports_reviewId_fkey" FOREIGN KEY ("reviewId") REFERENCES "reviews"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "review_reports" ADD CONSTRAINT "review_reports_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "review_moderation_logs" ADD CONSTRAINT "review_moderation_logs_reviewId_fkey" FOREIGN KEY ("reviewId") REFERENCES "reviews"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Integrity
ALTER TABLE "products" ADD CONSTRAINT "products_rating_counts_check"
  CHECK ("ratingCount" >= 0 AND "ratingSum" >= "ratingCount" AND "ratingSum" <= 5 * "ratingCount");
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_helpful_count_check" CHECK ("helpfulCount" >= 0);
ALTER TABLE "review_photos" ADD CONSTRAINT "review_photos_sort_order_check" CHECK ("sortOrder" BETWEEN 0 AND 4);

-- Backfill: reviews published before this release get a publication date, and product rating
-- counters start from the published reviews that already exist.
UPDATE "reviews" SET "publishedAt" = "updatedAt", "submittedAt" = "createdAt" WHERE "status" = 'PUBLISHED';
UPDATE "products" p SET "ratingCount" = r.n, "ratingSum" = r.s
FROM (SELECT "productId", COUNT(*)::int AS n, SUM("rating")::int AS s FROM "reviews"
      WHERE "status" = 'PUBLISHED' GROUP BY "productId") r
WHERE r."productId" = p."id";
