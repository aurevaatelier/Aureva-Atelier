-- Homepage content management (additive only: new enums and tables, no existing data touched).

-- CreateEnum
CREATE TYPE "HomepageMediaKind" AS ENUM ('IMAGE', 'VIDEO');

-- CreateEnum
CREATE TYPE "HomepageMediaStatus" AS ENUM ('PROCESSING', 'READY', 'FAILED');

-- CreateTable
CREATE TABLE "homepage_media" (
    "id" TEXT NOT NULL,
    "kind" "HomepageMediaKind" NOT NULL,
    "status" "HomepageMediaStatus" NOT NULL DEFAULT 'READY',
    "publicId" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "format" TEXT NOT NULL,
    "bytes" INTEGER NOT NULL,
    "width" INTEGER,
    "height" INTEGER,
    "durationSec" DOUBLE PRECISION,
    "fileName" TEXT NOT NULL,
    "altText" TEXT NOT NULL DEFAULT '',
    "uploadedById" TEXT,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "homepage_media_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "homepage_revisions" (
    "id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "content" JSONB NOT NULL,
    "note" TEXT,
    "publishedById" TEXT,
    "publishedByName" TEXT,
    "restoredFromVersion" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "homepage_revisions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "homepage_configuration" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "draft" JSONB NOT NULL,
    "draftVersion" INTEGER NOT NULL DEFAULT 1,
    "draftUpdatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "draftUpdatedById" TEXT,
    "publishedRevisionId" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "homepage_configuration_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "homepage_media_publicId_key" ON "homepage_media"("publicId");

-- CreateIndex
CREATE INDEX "homepage_media_deletedAt_createdAt_idx" ON "homepage_media"("deletedAt", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "homepage_revisions_version_key" ON "homepage_revisions"("version");

-- CreateIndex
CREATE UNIQUE INDEX "homepage_configuration_publishedRevisionId_key" ON "homepage_configuration"("publishedRevisionId");

-- AddForeignKey
ALTER TABLE "homepage_configuration" ADD CONSTRAINT "homepage_configuration_publishedRevisionId_fkey" FOREIGN KEY ("publishedRevisionId") REFERENCES "homepage_revisions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Seed: the homepage exactly as it was hardcoded before this release becomes published revision 1
-- and the initial draft. The hero button keeps pointing at the catalogue's featured collection.
-- Generated from defaultHomepageContent() in @aureva/shared.
WITH initial AS (
  SELECT jsonb_set(
    '{"schemaVersion":1,"hero":{"layout":"split-two-images","showText":true,"textAlign":"left","eyebrow":"Aureva Atelier","heading":"Elegance woven in","headingHighlight":"every detail","description":"Chikankari and contemporary Indian ethnic wear, designed to be worn often and kept for years.","primaryCta":{"label":"Shop the collection","href":"/collections"},"secondaryCta":{"label":"Discover our story","href":"/about-us"},"slots":[{"source":"catalog","productSlug":"nysa","mediaId":null,"mobileMediaId":null,"posterMediaId":null,"alt":"","focalX":50,"focalY":50,"fit":"cover","href":null,"autoplay":true,"loop":true},{"source":"catalog","productSlug":"eza","mediaId":null,"mobileMediaId":null,"posterMediaId":null,"alt":"","focalX":50,"focalY":50,"fit":"cover","href":null,"autoplay":true,"loop":true}],"highlights":[{"id":"shipping","text":"Complimentary shipping above {{free_shipping_threshold}}"},{"id":"cod","text":"Cash on delivery"}]},"announcements":[{"id":"shipping","text":"Complimentary shipping across India on orders above {{free_shipping_threshold}}","href":"/shipping","isActive":true},{"id":"noor","text":"The NOOR collection has arrived — discover it first","href":"/collections/noor","isActive":true}],"sections":[{"id":"hero","type":"hero","enabled":true},{"id":"shop-by-category","type":"shop-by-category","enabled":true},{"id":"new-arrivals","type":"new-arrivals","enabled":true},{"id":"featured-collection","type":"featured-collection","enabled":true},{"id":"collection-spotlight","type":"collection-spotlight","enabled":true},{"id":"brand-story","type":"brand-story","enabled":true},{"id":"craftsmanship","type":"craftsmanship","enabled":true},{"id":"testimonials","type":"testimonials","enabled":true},{"id":"newsletter","type":"newsletter","enabled":true}],"collections":{"featuredSlug":null,"spotlightSlug":"ava-summer"}}'::jsonb,
    '{hero,primaryCta,href}',
    to_jsonb(COALESCE(
      (SELECT '/collections/' || "slug" FROM "collections"
        WHERE "isFeatured" AND "isActive" ORDER BY "sortOrder", "createdAt" LIMIT 1),
      '/collections'
    ))
  ) AS content
), rev AS (
  INSERT INTO "homepage_revisions" ("id", "version", "content", "note", "publishedByName")
  SELECT 'homepage-initial', 1, content, 'Initial homepage (migrated from the hardcoded design)', 'System'
  FROM initial
  RETURNING "id", "content"
)
INSERT INTO "homepage_configuration" ("id", "draft", "draftVersion", "publishedRevisionId", "updatedAt")
SELECT 'default', content, 1, "id", CURRENT_TIMESTAMP FROM rev;
