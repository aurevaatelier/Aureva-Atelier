-- Store-wide delivery rules managed from the admin. No row means the defaults:
-- Cash on Delivery on, every valid Indian PIN code accepted.
CREATE TABLE "delivery_settings" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "codEnabled" BOOLEAN NOT NULL DEFAULT true,
    "allowedPinPrefixes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "blockedPinPrefixes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "delivery_settings_pkey" PRIMARY KEY ("id")
);
