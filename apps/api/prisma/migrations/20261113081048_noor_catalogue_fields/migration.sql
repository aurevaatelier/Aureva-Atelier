/*
  Warnings:

  - You are about to drop the column `compareAtPrice` on the `products` table. All the data in the column will be lost.

*/
-- AlterTable
ALTER TABLE "product_variants" ADD COLUMN     "colorHexEnd" TEXT,
ADD COLUMN     "sizeNumber" INTEGER,
ADD COLUMN     "title" TEXT;

-- AlterTable
ALTER TABLE "products" DROP COLUMN "compareAtPrice",
ADD COLUMN     "embroidery" TEXT,
ADD COLUMN     "neckline" TEXT,
ADD COLUMN     "salePrice" INTEGER,
ADD COLUMN     "silhouette" TEXT,
ADD COLUMN     "sleeves" TEXT,
ALTER COLUMN "basePrice" DROP NOT NULL;
