-- Prices are paise integers. A sale price only makes sense below a set regular price.
ALTER TABLE "products" ADD CONSTRAINT "products_price_non_negative" CHECK (("basePrice" IS NULL OR "basePrice" >= 0) AND ("salePrice" IS NULL OR "salePrice" >= 0));
ALTER TABLE "products" ADD CONSTRAINT "products_sale_below_regular" CHECK ("salePrice" IS NULL OR ("basePrice" IS NOT NULL AND "salePrice" < "basePrice"));
