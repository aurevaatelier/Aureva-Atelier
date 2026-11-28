ALTER TABLE "products" ADD COLUMN "product_code" TEXT;
ALTER TABLE "product_variants" ADD COLUMN "color_code" TEXT;

ALTER TABLE "product_variants"
  ADD CONSTRAINT "product_variants_sku_format_check"
  CHECK (
    "sku" IS NULL OR (
      length("sku") <= 64
      AND "sku" = upper(btrim("sku"))
      AND "sku" ~ '^[A-Z0-9-]+$'
    )
  );
