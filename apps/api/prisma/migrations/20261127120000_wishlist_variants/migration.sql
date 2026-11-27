-- Store an optional selected variant for a saved product. Existing wishlist rows remain valid.
ALTER TABLE "wishlists" ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "wishlists" ADD COLUMN "variantId" TEXT;

CREATE INDEX "wishlists_userId_createdAt_idx" ON "wishlists"("userId", "createdAt");
CREATE INDEX "wishlists_variantId_idx" ON "wishlists"("variantId");

ALTER TABLE "wishlists" ADD CONSTRAINT "wishlists_variantId_fkey"
  FOREIGN KEY ("variantId") REFERENCES "product_variants"("id") ON DELETE SET NULL ON UPDATE CASCADE;
