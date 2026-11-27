-- AlterTable
ALTER TABLE "product_variants" ALTER COLUMN "sku" DROP NOT NULL;

-- AlterTable
ALTER TABLE "products" ADD COLUMN     "attributes" JSONB;


-- A set SKU must not be blank.
ALTER TABLE "product_variants" ADD CONSTRAINT "product_variants_sku_not_blank" CHECK ("sku" IS NULL OR length(btrim("sku")) > 0);
