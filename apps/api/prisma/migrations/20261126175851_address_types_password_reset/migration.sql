-- CreateEnum
CREATE TYPE "AddressType" AS ENUM ('HOME', 'WORK', 'OTHER');

-- AlterTable
ALTER TABLE "addresses" ADD COLUMN     "addressType" "AddressType" NOT NULL DEFAULT 'HOME';

-- CreateTable
CREATE TABLE "password_reset_tokens" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "password_reset_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "password_reset_tokens_tokenHash_key" ON "password_reset_tokens"("tokenHash");

-- CreateIndex
CREATE INDEX "password_reset_tokens_userId_createdAt_idx" ON "password_reset_tokens"("userId", "createdAt");

-- AddForeignKey
ALTER TABLE "password_reset_tokens" ADD CONSTRAINT "password_reset_tokens_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Data safety first: if any customer somehow has several default addresses, keep only the newest
-- one as default (nothing is deleted), so the unique index below can be created.
UPDATE "addresses" a
SET "isDefault" = false
WHERE a."isDefault" = true
  AND a."userId" IS NOT NULL
  AND EXISTS (
    SELECT 1 FROM "addresses" b
    WHERE b."userId" = a."userId" AND b."isDefault" = true
      AND (b."createdAt" > a."createdAt" OR (b."createdAt" = a."createdAt" AND b."id" > a."id"))
  );

-- A customer can have at most one default address (enforced by the database, not just the app).
CREATE UNIQUE INDEX "addresses_one_default_per_user" ON "addresses" ("userId") WHERE "isDefault" = true AND "userId" IS NOT NULL;
