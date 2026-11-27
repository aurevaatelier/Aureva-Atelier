-- Prisma cannot express CHECK constraints in schema.prisma, so enforce rating bounds here.
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_rating_range" CHECK ("rating" BETWEEN 1 AND 5);
ALTER TABLE "inventory" ADD CONSTRAINT "inventory_non_negative" CHECK ("quantity" >= 0 AND "reservedQuantity" >= 0);
