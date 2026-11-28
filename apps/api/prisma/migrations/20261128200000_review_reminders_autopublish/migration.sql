-- Automatic review publishing + post-delivery homepage review reminders.
-- Additive only: one new table, a new column default, CHECK constraints and a backfill of
-- reminders for orders delivered in the last 30 days. No existing row is changed or removed.
-- Existing PENDING reviews are NOT touched here: they are published (after validation) by
-- `npx ts-node scripts/publish-pending-reviews.ts`, which runs as a dry run unless --apply.

-- AlterTable
ALTER TABLE "reviews" ALTER COLUMN "status" SET DEFAULT 'PUBLISHED';

-- CreateTable
CREATE TABLE "review_reminders" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "orderItemId" TEXT,
    "deliveredAt" TIMESTAMP(3) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "shownCount" INTEGER NOT NULL DEFAULT 0,
    "lastShownAt" TIMESTAMP(3),
    "dismissedAt" TIMESTAMP(3),
    "nextReminderAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "review_reminders_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "review_reminders_userId_completedAt_nextReminderAt_idx" ON "review_reminders"("userId", "completedAt", "nextReminderAt");

-- CreateIndex
CREATE UNIQUE INDEX "review_reminders_userId_productId_key" ON "review_reminders"("userId", "productId");

-- AddForeignKey
ALTER TABLE "review_reminders" ADD CONSTRAINT "review_reminders_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "review_reminders" ADD CONSTRAINT "review_reminders_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "review_reminders" ADD CONSTRAINT "review_reminders_orderItemId_fkey" FOREIGN KEY ("orderItemId") REFERENCES "order_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Guard rails
ALTER TABLE "review_reminders" ADD CONSTRAINT "review_reminders_shownCount_check" CHECK ("shownCount" >= 0);
ALTER TABLE "review_reminders" ADD CONSTRAINT "review_reminders_window_check" CHECK ("expiresAt" >= "deliveredAt");

-- Backfill: customers whose order was delivered in the last 30 days and who have not reviewed the
-- product yet get one reminder per product (the most recent delivery). Guests have no account and
-- are skipped. Idempotent thanks to the unique (userId, productId) key.
INSERT INTO "review_reminders" ("id", "userId", "productId", "orderItemId", "deliveredAt", "expiresAt", "updatedAt")
SELECT 'rr' || substr(md5(random()::text || clock_timestamp()::text || x."orderItemId"), 1, 23),
       x."userId", x."productId", x."orderItemId", x."deliveredAt", x."deliveredAt" + INTERVAL '30 days', CURRENT_TIMESTAMP
FROM (
  SELECT DISTINCT ON (o."userId", v."productId")
         o."userId", v."productId", oi."id" AS "orderItemId", o."deliveredAt"
  FROM "order_items" oi
  JOIN "orders" o ON o."id" = oi."orderId"
  JOIN "product_variants" v ON v."id" = oi."variantId"
  WHERE o."userId" IS NOT NULL
    AND o."deliveredAt" IS NOT NULL
    AND o."deliveredAt" > CURRENT_TIMESTAMP - INTERVAL '30 days'
    AND o."status" <> 'CANCELLED'
  ORDER BY o."userId", v."productId", o."deliveredAt" DESC
) x
WHERE NOT EXISTS (
  SELECT 1 FROM "reviews" r WHERE r."userId" = x."userId" AND r."productId" = x."productId"
)
ON CONFLICT ("userId", "productId") DO NOTHING;
