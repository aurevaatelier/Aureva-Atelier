/**
 * Seed data for the NOOR launch catalogue. Idempotent.
 *
 * Business rules baked in here:
 *  - NEVER invent business data: prices and stock are intentionally NOT seeded. A product with a
 *    NULL price and a variant with no inventory row are "not set yet" and cannot be purchased
 *    until the team enters real values from the admin dashboard.
 *  - Specs, colours, sizes and size numbers below come straight from the product brief.
 *  - Images come from noor-images.json (Cloudinary URL when uploaded, otherwise local copy).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

interface ImageEntry {
  colour: string;
  view: 'front' | 'neckline' | 'hem' | 'bodice';
  local: string;
  cloudinaryUrl: string | null;
}
const manifest = JSON.parse(readFileSync(join(__dirname, 'data', 'noor-images.json'), 'utf8')) as {
  images: ImageEntry[];
};

const SIZE_NUMBER: Record<string, number> = { S: 38, M: 40, L: 42, XL: 44 };
const VIEW_ALT: Record<ImageEntry['view'], string> = {
  front: 'front view',
  neckline: 'embroidered neckline detail',
  hem: 'hem embroidery detail',
  bodice: 'embroidered bodice detail',
};

interface Colourway {
  slug: string; // matches image manifest
  color: string;
  title: string;
  hex: string;
  hexEnd: string;
  sizes: string[];
}

// Colours, names and sizes exactly as specified. Swatch colours are sampled from the photos.
const COLOURWAYS: Colourway[] = [
  {
    slug: 'ombre-dark-blue',
    color: 'Ombré Dark Blue',
    title: 'Blue Aureva Floral Embroidered Kurti',
    hex: '#7393C9',
    hexEnd: '#2C569E',
    sizes: ['S', 'M', 'L'],
  },
  {
    slug: 'ombre-yellow',
    color: 'Ombré Yellow',
    title: 'Lemon Yellow Floral Embroidered Kurti',
    hex: '#EEE294',
    hexEnd: '#E9D63E',
    sizes: ['M', 'L', 'XL'],
  },
  {
    slug: 'ombre-powder-blue',
    color: 'Ombré Powder Blue',
    title: 'Light Blue Ombré Kurti with Floral Embroidery',
    hex: '#9FC0DB',
    hexEnd: '#5D97C9',
    sizes: ['S', 'M'],
  },
  {
    slug: 'ombre-pink',
    color: 'Ombré Pink',
    title: 'Pink Ombré Embroidered Kurti',
    hex: '#F2B1B1',
    hexEnd: '#F57B81',
    sizes: ['S', 'M', 'L'],
  },
];

const CATEGORIES = [
  {
    name: 'Kurtis',
    slug: 'kurtis',
    description: 'Hand-embroidered Lucknowi kurtis.',
    imageUrl: '/products/cat-chikankari-kurtis.jpg',
    sortOrder: 1,
  },
  {
    name: 'Chikankari Kurtis',
    slug: 'chikankari-kurtis',
    description: 'Pieces finished with hand-worked Chikankari embroidery.',
    imageUrl: '/products/nysa/nysa-banner.jpg',
    isActive: true,
    sortOrder: 2,
  },
  {
    name: 'Dresses',
    slug: 'dresses',
    description: 'Soft, breathable dresses for every day.',
    imageUrl: '/products/cat-everyday-elegance.jpg',
    sortOrder: 3,
  },
  {
    name: 'Co-ord Sets',
    slug: 'co-ord-sets',
    description: 'Matching sets, styled to wear together.',
    imageUrl: '/products/cat-premium-collections.jpg',
    sortOrder: 4,
  },
];

async function main(): Promise<void> {
  const cats = new Map<string, string>();
  for (const c of CATEGORIES) {
    const row = await prisma.category.upsert({ where: { slug: c.slug }, update: c, create: c });
    cats.set(c.slug, row.id);
  }

  const noorCollection = await prisma.collection.upsert({
    where: { slug: 'noor' },
    update: {},
    create: {
      name: 'NOOR',
      slug: 'noor',
      tagline: 'Light, woven into thread',
      description:
        'NOOR — “light” — is a straight-cut georgette kurta lifted by intricate white resham chikankari in floral and botanical motifs, in four ombré colourways.',
      imageUrl: '/products/noor-banner.jpg',
      isFeatured: true,
    },
  });

  const product = await prisma.product.upsert({
    where: { slug: 'noor' },
    update: {},
    create: {
      slug: 'noor',
      name: 'NOOR',
      status: 'ACTIVE',
      isFeatured: true,
      categoryId: cats.get('kurtis')!,
      shortDescription: 'Pure georgette kurta with intricate white resham chikankari',
      description:
        'NOOR is a straight-cut kurta in pure georgette, finished with intricate white resham chikankari. Floral and botanical motifs flow across the yoke and body, with a round neckline and embroidered slit, and full sleeves ending in embroidered cuffs. Available in four ombré colourways.',
      craft: 'Chikankari',
      fabric: 'Pure Georgette',
      embroidery: 'Intricate White Resham Chikankari — floral and botanical embroidery',
      neckline: 'Round neckline with embroidered slit',
      sleeves: 'Full sleeves with embroidered cuffs',
      silhouette: 'Straight-cut kurta',
      // basePrice / salePrice deliberately left NULL: set from the admin dashboard.
      collections: { connect: [{ id: noorCollection.id }] },
    },
  });
  // Re-runs keep admin-entered prices; only descriptive fields are refreshed.
  await prisma.product.update({
    where: { id: product.id },
    data: { categoryId: cats.get('kurtis')!, status: 'ACTIVE', isFeatured: true },
  });

  for (const cw of COLOURWAYS) {
    const images = manifest.images.filter((i) => i.colour === cw.slug);
    if (images.length !== 3) throw new Error(`Expected 3 images for ${cw.slug}`);

    let firstVariantId = '';
    for (const size of cw.sizes) {
      const data = {
        productId: product.id,
        size,
        sizeNumber: SIZE_NUMBER[size]!,
        color: cw.color,
        colorHex: cw.hex,
        colorHexEnd: cw.hexEnd,
        title: cw.title,
      };
      const existing = await prisma.productVariant.findFirst({
        where: { productId: product.id, color: cw.color, size },
        select: { id: true },
      });
      const variant = existing
        ? await prisma.productVariant.update({ where: { id: existing.id }, data })
        : await prisma.productVariant.create({ data });
      if (!firstVariantId) firstVariantId = variant.id;
      // NOTE: no Inventory row is created. Stock is "not set" until entered by an admin.
    }

    // The colour's gallery hangs off its first variant (front = primary).
    await prisma.productImage.deleteMany({ where: { variantId: firstVariantId } });
    await prisma.productImage.createMany({
      data: (['front', 'neckline', 'hem'] as const).map((view, i) => {
        const img = images.find((x) => x.view === view)!;
        return {
          productId: product.id,
          variantId: firstVariantId,
          url: img.cloudinaryUrl ?? img.local,
          altText: `${cw.title} — ${VIEW_ALT[view]}`,
          sortOrder: i,
          isPrimary: i === 0,
        };
      }),
    });
  }

  // Delivery method. The free-shipping threshold comes from the announced offer (orders above
  // Rs 2,999). The fee below it is NOT seeded: it must be set from the admin dashboard, and until
  // then checkout is blocked for smaller orders rather than guessing a rate.
  await prisma.shippingMethod.upsert({
    where: { code: 'STANDARD' },
    update: {},
    create: {
      code: 'STANDARD',
      name: 'Standard delivery',
      description: 'Delivered to your door across India.',
      freeAboveAmount: 299900,
    },
  });

  // ───────────── AVA Summer Collection (DRAFT) ─────────────
  // Only facts from the product brief are seeded. Price, fabric and stock are NOT:
  // the admin enters them, and the product stays a draft (hidden from customers) until
  // publishing succeeds. Re-running the seed never overwrites admin edits or uploaded images.
  const avaImages = JSON.parse(
    readFileSync(join(__dirname, 'data', 'ava-images.json'), 'utf8'),
  ) as { images: ImageEntry[] };

  const avaCollection = await prisma.collection.upsert({
    where: { slug: 'ava-summer' },
    update: {},
    create: {
      name: 'AVA Summer Collection',
      slug: 'ava-summer',
      tagline: 'An effortless expression of summer, embroidered with timeless elegance.',
      description:
        'Summer-inspired tiered dresses with delicate shoulder straps and intricate floral Chikankari embroidery.',
      imageUrl: '/products/ava/ava-banner.jpg',
      isActive: false, // switched on from the admin together with the product
      isFeatured: false,
      sortOrder: 2,
    },
  });

  const ava = await prisma.product.upsert({
    where: { slug: 'ava' },
    update: {},
    create: {
      slug: 'ava',
      name: 'Ava',
      status: 'DRAFT',
      categoryId: cats.get('dresses')!,
      shortDescription: 'Tiered summer dress with floral Chikankari embroidery',
      description:
        'Ava is a beautiful summer-inspired tiered dress featuring intricate floral Chikankari embroidery. Designed with delicate shoulder straps, a square neckline and a relaxed silhouette, this dress combines effortless comfort with feminine elegance.',
      craft: 'Chikankari',
      embroidery: 'Intricate Chikankari embroidery',
      neckline: 'Square neckline',
      sleeves: 'Sleeveless',
      silhouette: 'Relaxed, tiered short dress',
      attributes: [
        { label: 'Straps', value: 'Delicate shoulder straps' },
        {
          label: 'Details',
          value: 'Floral embroidered bodice, waist detailing and embroidered tier borders',
        },
      ],
      // basePrice, fabric: left NULL on purpose
      collections: { connect: [{ id: avaCollection.id }] },
    },
  });

  const AVA_COLOURS = [
    { slug: 'pistachio-green', name: 'Pistachio Green', hex: '#C9D18C' },
    { slug: 'powder-blue', name: 'Powder Blue', hex: '#92B0E6' },
    { slug: 'blush-pink', name: 'Blush Pink', hex: '#ED96AC' },
  ];
  const AVA_VIEW_ALT: Record<string, string> = {
    front: 'front view',
    bodice: 'embroidered bodice detail',
    hem: 'embroidered tier border detail',
  };
  for (const c of AVA_COLOURS) {
    let firstVariantId = '';
    for (const size of ['S', 'M', 'L']) {
      const variant = await prisma.productVariant.upsert({
        where: { productId_size_color: { productId: ava.id, size, color: c.name } },
        update: {},
        create: {
          productId: ava.id,
          size,
          color: c.name,
          colorHex: c.hex,
          title: `Ava in ${c.name}`,
        },
      });
      if (!firstVariantId) firstVariantId = variant.id;
    }
    const hasImages = await prisma.productImage.count({
      where: { productId: ava.id, variant: { color: c.name } },
    });
    if (hasImages === 0) {
      const views = avaImages.images.filter((i) => i.colour === c.slug);
      for (const [i, view] of (['front', 'bodice', 'hem'] as const).entries()) {
        const img = views.find((v) => v.view === view);
        if (!img) throw new Error(`Missing ${view} image for ${c.slug}`);
        await prisma.productImage.create({
          data: {
            productId: ava.id,
            variantId: firstVariantId,
            url: img.cloudinaryUrl ?? img.local,
            altText: `Ava dress in ${c.name} — ${AVA_VIEW_ALT[view]}`,
            sortOrder: i,
            isPrimary: i === 0,
          },
        });
      }
    }
  }

  // Once the originals are on Cloudinary, move AVA's catalogue links from the local fallback copies
  // to them. Only rows still pointing at a local seed path are touched, never admin uploads.
  for (const img of avaImages.images) {
    if (!img.cloudinaryUrl) continue;
    await prisma.productImage.updateMany({
      where: { productId: ava.id, url: img.local },
      data: { url: img.cloudinaryUrl },
    });
  }

  // ───────────── EZA Collection (DRAFT) ─────────────
  // Same rules as AVA: only brief facts are seeded; price and stock come from the admin, and
  // the product stays a draft until published. Re-running never overwrites admin edits or images.
  const ezaImages = JSON.parse(
    readFileSync(join(__dirname, 'data', 'eza-images.json'), 'utf8'),
  ) as { images: ImageEntry[] };

  const ezaCollection = await prisma.collection.upsert({
    where: { slug: 'eza' },
    update: {},
    create: {
      name: 'EZA Collection',
      slug: 'eza',
      tagline: 'Relaxed, flowy and finished in Chikankari.',
      description:
        'A flowy tiered cotton midi dress with delicate shoulder straps and traditional Chikankari embroidery.',
      imageUrl: '/products/eza/eza-banner.jpg',
      isActive: false, // switched on from the admin together with the product
      isFeatured: false,
      sortOrder: 3,
    },
  });

  const eza = await prisma.product.upsert({
    where: { slug: 'eza' },
    update: {},
    create: {
      slug: 'eza',
      name: 'Eza',
      status: 'DRAFT',
      categoryId: cats.get('dresses')!,
      shortDescription: 'Flowy tiered cotton midi dress with traditional Chikankari',
      description:
        'Eza is a relaxed, flowy tiered midi dress in cotton, finished with traditional Chikankari embroidery. An embroidered bodice, gathered waist and delicate Chikankari borders along the tiers, with a square neckline and delicate shoulder straps.',
      craft: 'Chikankari',
      fabric: 'Cotton',
      embroidery: 'Traditional Chikankari embroidery',
      neckline: 'Square neckline',
      sleeves: 'Sleeveless with delicate shoulder straps',
      silhouette: 'Relaxed, flowy tiered midi dress',
      attributes: [
        {
          label: 'Details',
          value:
            'Embroidered bodice, gathered waist and delicate Chikankari borders along the tiers',
        },
      ],
      collections: { connect: [{ id: ezaCollection.id }] },
    },
  });

  const EZA_COLOURS = [
    { slug: 'lilac', name: 'Lilac', hex: '#C77DD0' },
    { slug: 'pistachio-green', name: 'Pistachio Green', hex: '#BFD08F' },
    { slug: 'powder-blue', name: 'Powder Blue', hex: '#7FA3D6' },
    { slug: 'earthy-brown', name: 'Earthy Brown', hex: '#B5642A' },
  ];
  const EZA_VIEW_ALT: Record<string, string> = {
    front: 'front view',
    bodice: 'embroidered bodice detail',
    hem: 'embroidered tier border detail',
  };
  for (const c of EZA_COLOURS) {
    let firstVariantId = '';
    for (const size of ['S', 'M', 'L']) {
      const variant = await prisma.productVariant.upsert({
        where: { productId_size_color: { productId: eza.id, size, color: c.name } },
        update: {},
        create: {
          productId: eza.id,
          size,
          color: c.name,
          colorHex: c.hex,
          title: `Eza in ${c.name}`,
        },
      });
      if (!firstVariantId) firstVariantId = variant.id;
    }
    const hasImages = await prisma.productImage.count({
      where: { productId: eza.id, variant: { color: c.name } },
    });
    if (hasImages === 0) {
      const views = ezaImages.images.filter((i) => i.colour === c.slug);
      for (const [i, view] of (['front', 'bodice', 'hem'] as const).entries()) {
        const img = views.find((v) => v.view === view);
        if (!img) throw new Error(`Missing ${view} image for ${c.slug}`);
        await prisma.productImage.create({
          data: {
            productId: eza.id,
            variantId: firstVariantId,
            url: img.cloudinaryUrl ?? img.local,
            altText: `Eza dress in ${c.name} — ${EZA_VIEW_ALT[view]}`,
            sortOrder: i,
            isPrimary: i === 0,
          },
        });
      }
    }
  }
  for (const img of ezaImages.images) {
    if (!img.cloudinaryUrl) continue;
    await prisma.productImage.updateMany({
      where: { productId: eza.id, url: img.local },
      data: { url: img.cloudinaryUrl },
    });
  }

  // ───────────── NYSA Collection ─────────────
  // Brief facts only. Price, fabric and stock are entered in the admin. Re-running never
  // overwrites admin edits or images.
  const nysaImages = JSON.parse(
    readFileSync(join(__dirname, 'data', 'nysa-images.json'), 'utf8'),
  ) as { images: ImageEntry[] };

  const nysaCollection = await prisma.collection.upsert({
    where: { slug: 'nysa' },
    update: {},
    create: {
      name: 'NYSA',
      slug: 'nysa',
      tagline: 'Tone-on-tone florals, stitched by hand.',
      description:
        'NYSA is a relaxed straight-fit kurta with full-length sleeves, an elegant V-neck and intricate tone-on-tone floral Chikankari embroidery.',
      imageUrl: '/products/nysa/nysa-banner.jpg',
      isActive: true,
      isFeatured: false,
      sortOrder: 4,
    },
  });

  const nysa = await prisma.product.upsert({
    where: { slug: 'nysa' },
    update: { categoryId: cats.get('chikankari-kurtis')! },
    create: {
      slug: 'nysa',
      name: 'Nysa',
      status: 'ACTIVE',
      categoryId: cats.get('chikankari-kurtis')!,
      shortDescription: 'Relaxed straight-fit kurta with tone-on-tone floral Chikankari',
      description:
        'Nysa by Aureva Atelier is a relaxed straight-fit kurta with an elegant V-neck and full-length sleeves, finished with intricate tone-on-tone floral Chikankari embroidery.',
      craft: 'Chikankari',
      embroidery: 'Intricate tone-on-tone floral Chikankari embroidery',
      neckline: 'Elegant V-neck',
      sleeves: 'Full-length sleeves',
      silhouette: 'Relaxed straight fit',
      collections: { connect: [{ id: nysaCollection.id }] },
    },
  });

  // Retire the temporary category now that the existing Chikankari Kurtis category is active.
  await prisma.category.updateMany({ where: { slug: 'kurtas' }, data: { isActive: false } });

  const NYSA_COLOURS = [
    { slug: 'wine-maroon', name: 'Rich Wine Maroon', hex: '#8E1B33' },
    { slug: 'pistachio-green', name: 'Pistachio Green', hex: '#A9C77A' },
    { slug: 'sea-green', name: 'Sea Green', hex: '#8CC5BE' },
    { slug: 'coral-pink', name: 'Coral Pink', hex: '#E58A8F' },
  ];
  const NYSA_VIEW_ALT: Record<string, string> = {
    front: 'front view',
    bodice: 'embroidered yoke detail',
    hem: 'embroidered body detail',
  };
  for (const c of NYSA_COLOURS) {
    let firstVariantId = '';
    for (const size of ['S', 'M', 'L']) {
      const variant = await prisma.productVariant.upsert({
        where: { productId_size_color: { productId: nysa.id, size, color: c.name } },
        update: {},
        create: {
          productId: nysa.id,
          size,
          color: c.name,
          colorHex: c.hex,
          title: `Nysa in ${c.name}`,
        },
      });
      if (!firstVariantId) firstVariantId = variant.id;
    }
    const hasImages = await prisma.productImage.count({
      where: { productId: nysa.id, variant: { color: c.name } },
    });
    if (hasImages === 0) {
      const views = nysaImages.images.filter((i) => i.colour === c.slug);
      for (const [i, view] of (['front', 'bodice', 'hem'] as const).entries()) {
        const img = views.find((v) => v.view === view);
        if (!img) throw new Error(`Missing ${view} image for ${c.slug}`);
        await prisma.productImage.create({
          data: {
            productId: nysa.id,
            variantId: firstVariantId,
            url: img.cloudinaryUrl ?? img.local,
            altText: `Nysa kurta in ${c.name} — ${NYSA_VIEW_ALT[view]}`,
            sortOrder: i,
            isPrimary: i === 0,
          },
        });
      }
    }
  }
  for (const img of nysaImages.images) {
    if (!img.cloudinaryUrl) continue;
    await prisma.productImage.updateMany({
      where: { productId: nysa.id, url: img.local },
      data: { url: img.cloudinaryUrl },
    });
  }

  // ───────────── AYRA Collection ─────────────
  // Brief facts only. Price, fabric and stock are entered in the admin.
  const ayraImages = JSON.parse(
    readFileSync(join(__dirname, 'data', 'ayra-images.json'), 'utf8'),
  ) as { images: ImageEntry[] };

  const ayraCollection = await prisma.collection.upsert({
    where: { slug: 'ayra' },
    update: {},
    create: {
      name: 'AYRA',
      slug: 'ayra',
      tagline: 'Short, soft and embroidered by hand.',
      description:
        'AYRA is a relaxed short kurti with a classic round neck, three-quarter sleeves and intricate tone-on-tone Chikankari embroidery.',
      imageUrl: '/products/ayra/ayra-banner.jpg',
      isActive: true,
      isFeatured: false,
      sortOrder: 5,
    },
  });

  const ayra = await prisma.product.upsert({
    where: { slug: 'ayra' },
    update: {},
    create: {
      slug: 'ayra',
      name: 'Ayra',
      status: 'ACTIVE',
      categoryId: cats.get('kurtis')!,
      shortDescription: 'Relaxed short kurti with tone-on-tone Chikankari',
      description:
        'Ayra by Aureva Atelier is a relaxed, comfortable short kurti with a classic round neck and three-quarter sleeves, finished with intricate tone-on-tone Chikankari embroidery.',
      craft: 'Chikankari',
      embroidery: 'Intricate tone-on-tone Chikankari embroidery',
      neckline: 'Classic round neck',
      sleeves: 'Three-quarter sleeves',
      silhouette: 'Relaxed short kurti',
      attributes: [{ label: 'Length', value: 'Short kurti' }],
      collections: { connect: [{ id: ayraCollection.id }] },
    },
  });

  const AYRA_COLOURS = [
    { slug: 'powder-blue', name: 'Powder Blue', hex: '#A9CBEA' },
    { slug: 'blush-lilac', name: 'Blush Lilac', hex: '#E6B8DC' },
  ];
  for (const c of AYRA_COLOURS) {
    let firstVariantId = '';
    for (const size of ['S', 'M', 'L']) {
      const variant = await prisma.productVariant.upsert({
        where: { productId_size_color: { productId: ayra.id, size, color: c.name } },
        update: {},
        create: {
          productId: ayra.id,
          size,
          color: c.name,
          colorHex: c.hex,
          title: `Ayra in ${c.name}`,
        },
      });
      if (!firstVariantId) firstVariantId = variant.id;
    }
    const hasImages = await prisma.productImage.count({
      where: { productId: ayra.id, variant: { color: c.name } },
    });
    if (hasImages === 0) {
      // Originals only (no crops), so the photos appear exactly as supplied.
      const views = ayraImages.images.filter((i) => i.colour === c.slug);
      if (views.length === 0) throw new Error(`Missing image for ${c.slug}`);
      for (const [i, img] of views.entries()) {
        await prisma.productImage.create({
          data: {
            productId: ayra.id,
            variantId: firstVariantId,
            url: img.cloudinaryUrl ?? img.local,
            altText: `Ayra kurti in ${c.name} — front view`,
            sortOrder: i,
            isPrimary: i === 0,
          },
        });
      }
    }
  }
  for (const img of ayraImages.images) {
    if (!img.cloudinaryUrl) continue;
    await prisma.productImage.updateMany({
      where: { productId: ayra.id, url: img.local },
      data: { url: img.cloudinaryUrl },
    });
  }

  // Optional first admin from environment (never a hard-coded password).
  const { ADMIN_EMAIL, ADMIN_PASSWORD } = process.env;
  if (process.env.NODE_ENV === 'production' || process.env.APP_ENV === 'production') {
    // Production admins are provisioned only with `npm run admin:create-super -w @aureva/api`
    // (masked password prompt, mandatory 2FA). The seed never creates one there.
    console.log('Production: seed does not create administrators (use admin:create-super)');
  } else if (ADMIN_EMAIL && ADMIN_PASSWORD) {
    await prisma.adminUser.upsert({
      where: { email: ADMIN_EMAIL.toLowerCase() },
      update: {},
      create: {
        email: ADMIN_EMAIL.toLowerCase(),
        name: 'Aureva Admin',
        role: 'SUPER_ADMIN',
        passwordHash: await bcrypt.hash(ADMIN_PASSWORD, 12),
      },
    });
    console.log(`Admin ready: ${ADMIN_EMAIL}`);
  } else {
    console.log('ADMIN_EMAIL / ADMIN_PASSWORD not set - no admin user created');
  }
  console.log('Seed complete');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
