import {
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Req,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Prisma } from '@prisma/client';
import {
  adminCollectionUpdateSchema,
  adminColourCreateSchema,
  adminColourUpdateSchema,
  adminBulkVariantsSchema,
  adminImageUpdateSchema,
  adminProductCreateSchema,
  adminProductUpdateSchema,
  adminSizeAddSchema,
  adminVariantUpdateSchema,
  type AdminLookups,
  type AdminProductDetail,
  type AdminProductUpdateInput,
  type ProductDetail,
} from '@aureva/shared';
import { z } from 'zod';
import { slugify, toProductDetail } from '../catalog/catalog.mapper';
import { productInclude } from '../catalog/catalog.mapper';
import { BusinessError } from '../common/errors';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { PrismaService } from '../prisma/prisma.service';
import { AdminGuard, AdminRoles } from './admin.guard';
import type { AdminRequest } from './admin.guard';
import { adminProductInclude, missingForPublish, toAdminDetail } from './admin-product.mapper';
import { assertImageUpload, ImageStorageService } from './image-storage.service';
import {
  autoSku,
  generateUniqueSku,
  normalizeSku,
  suggestColourCode,
  suggestProductCode,
} from './sku';

/** The file as delivered by multer (typed locally to avoid an extra types package). */
interface UploadedImage {
  buffer: Buffer;
  size: number;
  mimetype: string;
  originalname: string;
}

const WRITE = ['SUPER_ADMIN', 'MANAGER'] as const;

/**
 * Product management: create / edit products, colours, sizes, SKUs, images, collection membership,
 * publishing. Reads are open to any admin; writes need SUPER_ADMIN or MANAGER and are audited.
 */
@UseGuards(AdminGuard)
@Controller('admin')
export class AdminProductsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: ImageStorageService,
  ) {}

  // ───────────── reads ─────────────

  @Get('lookups')
  async lookups(): Promise<AdminLookups> {
    const [categories, collections, colors, sizes] = await Promise.all([
      this.prisma.category.findMany({
        where: { isActive: true },
        orderBy: { sortOrder: 'asc' },
        select: { id: true, name: true },
      }),
      this.prisma.collection.findMany({
        orderBy: { sortOrder: 'asc' },
        select: { id: true, name: true, slug: true, isActive: true, isFeatured: true },
      }),
      // Distinct colours and sizes in use (for the product list filters).
      this.prisma.productVariant.findMany({
        where: { color: { not: null } },
        distinct: ['color'],
        select: { color: true },
        orderBy: { color: 'asc' },
      }),
      this.prisma.productVariant.findMany({
        where: { size: { not: null } },
        distinct: ['size'],
        select: { size: true },
      }),
    ]);
    const order = ['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', '3XL'];
    const rank = (s: string) => (order.includes(s) ? order.indexOf(s) : 100);
    return {
      categories,
      collections,
      cloudinaryConfigured: this.storage.isConfigured(),
      variantOptions: {
        colors: colors.map((c) => c.color!),
        sizes: sizes
          .map((s) => s.size!)
          .sort((a, b) => rank(a) - rank(b) || a.localeCompare(b, 'en', { numeric: true })),
      },
    };
  }

  @Get('products/:id')
  detail(@Param('id') id: string): Promise<AdminProductDetail> {
    return this.load(id);
  }

  /** The storefront's exact view of a product, even while it is a draft (for admin preview). */
  @Get('products/:id/preview')
  async preview(@Param('id') id: string): Promise<ProductDetail> {
    const row = await this.prisma.product.findUnique({
      where: { id },
      include: { ...productInclude, collections: { select: { name: true, slug: true } } },
    });
    if (!row) throw new NotFoundException('Product not found');
    return toProductDetail(row, row.collections);
  }

  // ───────────── product ─────────────

  @Post('products')
  @AdminRoles(...WRITE)
  async create(
    @Body(new ZodValidationPipe(adminProductCreateSchema))
    body: { name: string; categoryId: string; productCode?: string },
    @Req() req: AdminRequest,
  ): Promise<AdminProductDetail> {
    await this.requireCategory(body.categoryId);
    const base = slugify(body.name) || 'product';
    let slug = base;
    for (
      let i = 2;
      await this.prisma.product.findUnique({ where: { slug }, select: { id: true } });
      i++
    ) {
      slug = `${base}-${i}`;
    }
    const created = await this.prisma.product.create({
      data: {
        name: body.name,
        slug,
        categoryId: body.categoryId,
        status: 'DRAFT',
        productCode: body.productCode ?? suggestProductCode(body.name),
      },
    });
    await this.audit(req, 'product.create', created.id, { name: body.name, slug });
    return this.load(created.id);
  }

  @Patch('products/:id')
  @AdminRoles(...WRITE)
  async update(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(adminProductUpdateSchema)) body: AdminProductUpdateInput,
    @Req() req: AdminRequest,
  ): Promise<AdminProductDetail> {
    const current = await this.load(id);
    if (body.categoryId) await this.requireCategory(body.categoryId);
    if (current.status === 'ACTIVE') {
      // Only the description is still required while published; price, fabric, SKUs and stock
      // can be changed or cleared at any time.
      for (const f of ['description'] as const) {
        if (f in body && body[f] === null) {
          throw new BusinessError(
            'PUBLISHED_REQUIRED_FIELD',
            `${f} is required while the product is published. Unpublish first.`,
            undefined,
            422,
          );
        }
      }
    }
    if (body.collectionIds) {
      const found = await this.prisma.collection.count({
        where: { id: { in: body.collectionIds } },
      });
      if (found !== new Set(body.collectionIds).size)
        throw new BusinessError('COLLECTION_NOT_FOUND', 'Unknown collection.', undefined, 422);
    }

    const { collectionIds, attributes, ...scalars } = body;
    await this.prisma.product.update({
      where: { id },
      data: {
        ...scalars,
        ...(attributes !== undefined && { attributes: attributes as Prisma.InputJsonValue }),
        ...(collectionIds && { collections: { set: collectionIds.map((c) => ({ id: c })) } }),
      },
    });
    await this.audit(req, 'product.update', id, body);
    return this.load(id);
  }

  /** Refuses (422) and lists exactly what is missing until the product is commercially complete. */
  @Post('products/:id/publish')
  @AdminRoles(...WRITE)
  async publish(@Param('id') id: string, @Req() req: AdminRequest): Promise<AdminProductDetail> {
    const row = await this.row(id);
    const missing = missingForPublish(row);
    if (missing.length) {
      throw new BusinessError(
        'PUBLISH_BLOCKED',
        `Cannot publish yet. Still needed: ${missing.join('; ')}.`,
        { missing },
        422,
      );
    }
    await this.prisma.product.update({ where: { id }, data: { status: 'ACTIVE' } });
    await this.audit(req, 'product.publish', id, {});
    return this.load(id);
  }

  @Post('products/:id/unpublish')
  @AdminRoles(...WRITE)
  async unpublish(@Param('id') id: string, @Req() req: AdminRequest): Promise<AdminProductDetail> {
    await this.row(id);
    await this.prisma.product.update({ where: { id }, data: { status: 'DRAFT' } });
    await this.audit(req, 'product.unpublish', id, {});
    return this.load(id);
  }

  // ───────────── colours & sizes ─────────────

  /** Creates a colour x size matrix in one transaction; stock and price start with each variant. */
  @Post('products/:id/variants/bulk')
  @AdminRoles(...WRITE)
  async bulkVariants(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(adminBulkVariantsSchema))
    body: z.infer<typeof adminBulkVariantsSchema>,
    @Req() req: AdminRequest,
  ): Promise<AdminProductDetail> {
    const product = await this.row(id);
    const requested = new Set<string>();
    for (const variant of body.variants) {
      const key = `${slugify(variant.color)}|${variant.size}`;
      if (requested.has(key))
        throw new BusinessError(
          'DUPLICATE_VARIANT',
          `${variant.color} ${variant.size} was listed twice.`,
          undefined,
          422,
        );
      requested.add(key);
      if (
        product.variants.some(
          (v) => slugify(v.color ?? '') === slugify(variant.color) && v.size === variant.size,
        )
      ) {
        throw new BusinessError(
          'VARIANT_EXISTS',
          `${variant.color} ${variant.size} already exists.`,
          undefined,
          409,
        );
      }
      if (variant.skuMode === 'CUSTOM' && !variant.sku) {
        throw new BusinessError(
          'SKU_REQUIRED',
          `Enter a custom SKU for ${variant.color} ${variant.size}.`,
          undefined,
          422,
        );
      }
    }
    if (new Set(body.colours.map((c) => slugify(c.name))).size !== body.colours.length) {
      throw new BusinessError('DUPLICATE_COLOUR', 'A colour was listed twice.', undefined, 422);
    }
    const colourCodes = new Map(body.colours.map((c) => [slugify(c.name), c.code]));
    for (const v of body.variants) {
      if (colourCodes.get(slugify(v.color)) !== v.colorCode) {
        throw new BusinessError(
          'COLOUR_CODE_MISMATCH',
          `The colour code for ${v.color} does not match the selected colour.`,
          undefined,
          422,
        );
      }
    }
    const customSkus = body.variants
      .filter((v) => v.skuMode === 'CUSTOM')
      .map((v) => normalizeSku(v.sku!));
    if (new Set(customSkus).size !== customSkus.length) {
      throw new BusinessError('SKU_TAKEN', 'Each custom SKU must be unique.', undefined, 409);
    }

    await this.guardSku(() =>
      this.prisma.$transaction(
        async (tx) => {
          const current = await tx.product.findUniqueOrThrow({
            where: { id },
            select: { productCode: true },
          });
          if (current.productCode && current.productCode !== body.productCode) {
            throw new BusinessError(
              'PRODUCT_CODE_LOCKED',
              'The product code is already set and cannot be changed after variants exist.',
              undefined,
              409,
            );
          }
          const existingSkus = await tx.productVariant.findMany({
            where: { sku: { not: null } },
            select: { sku: true },
          });
          const used = new Set(existingSkus.flatMap((x) => (x.sku ? [x.sku] : [])));
          for (const sku of customSkus) {
            if (used.has(sku))
              throw new BusinessError('SKU_TAKEN', `SKU ${sku} is already used.`, undefined, 409);
            used.add(sku);
          }
          await tx.product.update({ where: { id }, data: { productCode: body.productCode } });
          const rows = body.variants.map((variant) => ({
            productId: id,
            color: variant.color,
            colorCode: variant.colorCode,
            colorHex: variant.hex,
            size: variant.size,
            sku:
              variant.skuMode === 'CUSTOM'
                ? normalizeSku(variant.sku!)
                : generateUniqueSku(
                    autoSku(body.productCode, variant.colorCode, variant.size),
                    used,
                  ),
            priceOverride: variant.pricePaise ?? null,
            isActive: variant.isActive,
          }));
          await tx.productVariant.createMany({ data: rows });
          const created = await tx.productVariant.findMany({
            where: {
              productId: id,
              color: { in: [...new Set(rows.map((v) => v.color))] },
              size: { in: [...new Set(rows.map((v) => v.size))] },
            },
            select: { id: true, color: true, size: true },
          });
          const createdByKey = new Map(
            created.map((variant) => [`${slugify(variant.color ?? '')}|${variant.size}`, variant]),
          );
          const inventories = body.variants.map((variant) => {
            const createdVariant = createdByKey.get(`${slugify(variant.color)}|${variant.size}`);
            if (!createdVariant)
              throw new Error(
                `Created variant ${variant.color} ${variant.size} could not be reloaded.`,
              );
            return { variantId: createdVariant.id, quantity: variant.quantity };
          });
          await tx.inventory.createMany({ data: inventories });
          const initialStock = inventories.filter((inventory) => inventory.quantity > 0);
          if (initialStock.length)
            await tx.inventoryTransaction.createMany({
              data: initialStock.map((inventory) => ({
                variantId: inventory.variantId,
                type: 'ADJUSTMENT' as const,
                delta: inventory.quantity,
                balance: inventory.quantity,
                note: 'Initial stock',
                actorType: 'ADMIN',
                actorId: req.admin.id,
              })),
            });
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      ),
    );
    await this.audit(req, 'variants.bulk.create', id, {
      productCode: body.productCode,
      count: body.variants.length,
    });
    return this.load(id);
  }

  @Post('products/:id/colours')
  @AdminRoles(...WRITE)
  async addColour(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(adminColourCreateSchema))
    body: z.infer<typeof adminColourCreateSchema>,
    @Req() req: AdminRequest,
  ): Promise<AdminProductDetail> {
    const row = await this.row(id);
    if (row.variants.some((v) => slugify(v.color ?? '') === slugify(body.name))) {
      throw new BusinessError(
        'COLOUR_EXISTS',
        `${body.name} already exists on this product.`,
        undefined,
        409,
      );
    }
    const sizes = new Set(body.sizes.map((s) => s.size));
    if (sizes.size !== body.sizes.length)
      throw new BusinessError('DUPLICATE_SIZE', 'A size was listed twice.', undefined, 422);

    const productCode = row.productCode ?? suggestProductCode(row.name);
    await this.guardSku(() =>
      this.prisma.$transaction(
        async (tx) => {
          const existingSkus = await tx.productVariant.findMany({
            where: { sku: { not: null } },
            select: { sku: true },
          });
          const used = new Set(existingSkus.flatMap((x) => (x.sku ? [x.sku] : [])));
          await tx.product.updateMany({ where: { id, productCode: null }, data: { productCode } });
          for (const s of body.sizes) {
            const colorCode = body.code ?? suggestColourCode(body.name);
            const sku = s.sku
              ? normalizeSku(s.sku)
              : generateUniqueSku(autoSku(productCode, colorCode, s.size), used);
            if (s.sku && used.has(sku))
              throw new BusinessError('SKU_TAKEN', `SKU ${sku} is already used.`, undefined, 409);
            used.add(sku);
            await tx.productVariant.create({
              data: {
                productId: id,
                color: body.name,
                colorCode,
                colorHex: body.hex,
                colorHexEnd: body.hexEnd ?? null,
                title: body.title ?? null,
                size: s.size,
                sizeNumber: s.sizeNumber ?? null,
                sku,
              },
            });
          }
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      ),
    );
    await this.audit(req, 'colour.add', id, body);
    return this.load(id);
  }

  @Patch('products/:id/colours/:colour')
  @AdminRoles(...WRITE)
  async updateColour(
    @Param('id') id: string,
    @Param('colour') colour: string,
    @Body(new ZodValidationPipe(adminColourUpdateSchema))
    body: z.infer<typeof adminColourUpdateSchema>,
    @Req() req: AdminRequest,
  ): Promise<AdminProductDetail> {
    const row = await this.row(id);
    const variants = this.coloursVariants(row, colour);
    if (
      body.name &&
      slugify(body.name) !== colour &&
      row.variants.some((v) => slugify(v.color ?? '') === slugify(body.name!))
    ) {
      throw new BusinessError(
        'COLOUR_EXISTS',
        `${body.name} already exists on this product.`,
        undefined,
        409,
      );
    }
    await this.prisma.productVariant.updateMany({
      where: { id: { in: variants.map((v) => v.id) } },
      data: {
        ...(body.name !== undefined && { color: body.name }),
        ...(body.hex !== undefined && { colorHex: body.hex }),
        ...(body.hexEnd !== undefined && { colorHexEnd: body.hexEnd }),
        ...(body.title !== undefined && { title: body.title }),
      },
    });
    await this.audit(req, 'colour.update', id, { colour, ...body });
    return this.load(id);
  }

  @Delete('products/:id/colours/:colour')
  @AdminRoles(...WRITE)
  async removeColour(
    @Param('id') id: string,
    @Param('colour') colour: string,
    @Req() req: AdminRequest,
  ): Promise<AdminProductDetail> {
    const row = await this.row(id);
    const variants = this.coloursVariants(row, colour);
    const ids = variants.map((v) => v.id);
    await this.assertNoOrders(ids);
    if (
      row.status === 'ACTIVE' &&
      new Set(row.variants.filter((v) => v.isActive).map((v) => v.color)).size <= 1
    ) {
      throw new BusinessError(
        'LAST_COLOUR',
        'A published product needs at least one colour. Unpublish it first.',
        undefined,
        422,
      );
    }
    await this.prisma.$transaction([
      // Image rows are detached (SetNull) on variant delete, so remove them explicitly. The
      // uploaded files on Cloudinary are deliberately left in place.
      this.prisma.productImage.deleteMany({ where: { variantId: { in: ids } } }),
      this.prisma.productVariant.deleteMany({ where: { id: { in: ids } } }),
    ]);
    await this.audit(req, 'colour.remove', id, { colour });
    return this.load(id);
  }

  @Post('products/:id/colours/:colour/sizes')
  @AdminRoles(...WRITE)
  async addSize(
    @Param('id') id: string,
    @Param('colour') colour: string,
    @Body(new ZodValidationPipe(adminSizeAddSchema)) body: z.infer<typeof adminSizeAddSchema>,
    @Req() req: AdminRequest,
  ): Promise<AdminProductDetail> {
    const row = await this.row(id);
    const variants = this.coloursVariants(row, colour);
    if (variants.some((v) => v.size === body.size)) {
      throw new BusinessError(
        'SIZE_EXISTS',
        `Size ${body.size} already exists for this colour.`,
        undefined,
        409,
      );
    }
    const first = variants[0]!;
    const productCode = row.productCode ?? suggestProductCode(row.name);
    const colorCode = first.colorCode ?? suggestColourCode(first.color ?? '');
    await this.guardSku(() =>
      this.prisma.$transaction(
        async (tx) => {
          const existingSkus = await tx.productVariant.findMany({
            where: { sku: { not: null } },
            select: { sku: true },
          });
          const used = new Set(existingSkus.flatMap((x) => (x.sku ? [x.sku] : [])));
          const sku = body.sku
            ? normalizeSku(body.sku)
            : generateUniqueSku(autoSku(productCode, colorCode, body.size), used);
          if (body.sku && used.has(sku))
            throw new BusinessError('SKU_TAKEN', `SKU ${sku} is already used.`, undefined, 409);
          await tx.product.updateMany({ where: { id, productCode: null }, data: { productCode } });
          return tx.productVariant.create({
            data: {
              productId: id,
              color: first.color,
              colorCode,
              colorHex: first.colorHex,
              colorHexEnd: first.colorHexEnd,
              title: first.title,
              size: body.size,
              sizeNumber: body.sizeNumber ?? null,
              sku,
            },
          });
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      ),
    );
    await this.audit(req, 'size.add', id, { colour, ...body });
    return this.load(id);
  }

  @Patch('variants/:variantId')
  @AdminRoles(...WRITE)
  async updateVariant(
    @Param('variantId') variantId: string,
    @Body(new ZodValidationPipe(adminVariantUpdateSchema))
    body: z.infer<typeof adminVariantUpdateSchema>,
    @Req() req: AdminRequest,
  ): Promise<AdminProductDetail> {
    const v = await this.variant(variantId);
    await this.guardSku(() =>
      this.prisma.productVariant.update({ where: { id: variantId }, data: body }),
    );
    await this.audit(req, 'variant.update', v.productId, { variantId, ...body });
    return this.load(v.productId);
  }

  @Delete('variants/:variantId')
  @AdminRoles(...WRITE)
  async removeVariant(
    @Param('variantId') variantId: string,
    @Req() req: AdminRequest,
  ): Promise<AdminProductDetail> {
    const v = await this.variant(variantId);
    await this.assertNoOrders([variantId]);
    const siblings = await this.prisma.productVariant.findMany({
      where: { productId: v.productId, color: v.color, id: { not: variantId } },
      orderBy: { createdAt: 'asc' },
    });
    if (v.product.status === 'ACTIVE') {
      const remaining = await this.prisma.productVariant.count({
        where: { productId: v.productId, isActive: true, id: { not: variantId } },
      });
      if (remaining === 0)
        throw new BusinessError(
          'LAST_VARIANT',
          'A published product needs at least one size. Unpublish it first.',
          undefined,
          422,
        );
    }
    await this.prisma.$transaction(async (tx) => {
      // Photographs hang off a colour's first variant: hand them to a sibling so they are not lost.
      if (siblings[0])
        await tx.productImage.updateMany({
          where: { variantId },
          data: { variantId: siblings[0].id },
        });
      else await tx.productImage.deleteMany({ where: { variantId } });
      await tx.productVariant.delete({ where: { id: variantId } });
    });
    await this.audit(req, 'variant.remove', v.productId, { variantId, sku: v.sku });
    return this.load(v.productId);
  }

  // ───────────── images ─────────────

  /**
   * Upload a photograph for one colour. The original is stored untouched on Cloudinary; it is
   * attached to the colour's first variant, which is where the storefront reads galleries from.
   */
  @Post('products/:id/colours/:colour/images')
  @AdminRoles(...WRITE)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 13 * 1024 * 1024, files: 1 } }))
  async uploadImage(
    @Param('id') id: string,
    @Param('colour') colour: string,
    @UploadedFile() file: UploadedImage | undefined,
    @Body() body: { altText?: string },
    @Req() req: AdminRequest,
  ): Promise<AdminProductDetail> {
    const row = await this.row(id);
    const variants = this.coloursVariants(row, colour);
    if (!file)
      throw new BusinessError('NO_FILE', 'Attach an image in the "file" field.', undefined, 400);
    assertImageUpload(file);
    const alt = typeof body.altText === 'string' ? body.altText.trim().slice(0, 200) : '';

    const stored = await this.storage.upload(file.buffer, `aureva-atelier/products/${row.slug}`);
    const existing = variants.flatMap((v) => v.images);
    const nextOrder = existing.reduce((m, i) => Math.max(m, i.sortOrder), -1) + 1;
    await this.prisma.productImage.create({
      data: {
        productId: id,
        variantId: variants[0]!.id,
        url: stored.url,
        altText: alt || `${row.name} in ${variants[0]!.color} — view ${nextOrder + 1}`,
        sortOrder: nextOrder,
        isPrimary: existing.length === 0,
      },
    });
    await this.audit(req, 'image.upload', id, { colour, publicId: stored.publicId });
    return this.load(id);
  }

  @Patch('images/:imageId')
  @AdminRoles(...WRITE)
  async updateImage(
    @Param('imageId') imageId: string,
    @Body(new ZodValidationPipe(adminImageUpdateSchema))
    body: z.infer<typeof adminImageUpdateSchema>,
    @Req() req: AdminRequest,
  ): Promise<AdminProductDetail> {
    const img = await this.image(imageId);
    await this.prisma.$transaction(async (tx) => {
      if (body.isPrimary) {
        const siblings = await tx.productVariant.findMany({
          where: { productId: img.productId, color: img.variant?.color },
          select: { id: true },
        });
        await tx.productImage.updateMany({
          where: { variantId: { in: siblings.map((s) => s.id) } },
          data: { isPrimary: false },
        });
      }
      await tx.productImage.update({ where: { id: imageId }, data: body });
    });
    await this.audit(req, 'image.update', img.productId, { imageId, ...body });
    return this.load(img.productId);
  }

  @Delete('images/:imageId')
  @AdminRoles(...WRITE)
  async removeImage(
    @Param('imageId') imageId: string,
    @Req() req: AdminRequest,
  ): Promise<AdminProductDetail> {
    const img = await this.image(imageId);
    // Only the catalogue link is removed; the stored original stays on Cloudinary.
    await this.prisma.productImage.delete({ where: { id: imageId } });
    if (img.isPrimary && img.variant) {
      const siblings = await this.prisma.productVariant.findMany({
        where: { productId: img.productId, color: img.variant.color },
        select: { id: true },
      });
      const next = await this.prisma.productImage.findFirst({
        where: { variantId: { in: siblings.map((s) => s.id) } },
        orderBy: { sortOrder: 'asc' },
      });
      if (next)
        await this.prisma.productImage.update({
          where: { id: next.id },
          data: { isPrimary: true },
        });
    }
    await this.audit(req, 'image.remove', img.productId, { imageId, url: img.url });
    return this.load(img.productId);
  }

  // ───────────── collections ─────────────

  @Patch('collections/:collectionId')
  @AdminRoles(...WRITE)
  async updateCollection(
    @Param('collectionId') collectionId: string,
    @Body(new ZodValidationPipe(adminCollectionUpdateSchema))
    body: z.infer<typeof adminCollectionUpdateSchema>,
    @Req() req: AdminRequest,
  ) {
    const exists = await this.prisma.collection.findUnique({
      where: { id: collectionId },
      select: { id: true },
    });
    if (!exists) throw new NotFoundException('Collection not found');
    const c = await this.prisma.collection.update({ where: { id: collectionId }, data: body });
    await this.audit(req, 'collection.update', collectionId, body);
    return { id: c.id, name: c.name, slug: c.slug, isActive: c.isActive, isFeatured: c.isFeatured };
  }

  // ───────────── helpers ─────────────

  private async row(id: string) {
    const row = await this.prisma.product.findUnique({
      where: { id },
      include: adminProductInclude,
    });
    if (!row) throw new NotFoundException('Product not found');
    return row;
  }

  private async load(id: string): Promise<AdminProductDetail> {
    return toAdminDetail(await this.row(id));
  }

  private coloursVariants(
    row: Awaited<ReturnType<AdminProductsController['row']>>,
    colourSlug: string,
  ) {
    const variants = row.variants.filter((v) => slugify(v.color ?? '') === colourSlug);
    if (variants.length === 0) throw new NotFoundException('Colour not found on this product');
    return variants;
  }

  private async variant(id: string) {
    const v = await this.prisma.productVariant.findUnique({
      where: { id },
      include: { product: { select: { status: true } } },
    });
    if (!v) throw new NotFoundException('Variant not found');
    return v;
  }

  private async image(id: string) {
    const i = await this.prisma.productImage.findUnique({
      where: { id },
      include: { variant: { select: { color: true } } },
    });
    if (!i) throw new NotFoundException('Image not found');
    return i;
  }

  private async requireCategory(id: string) {
    const c = await this.prisma.category.findUnique({ where: { id }, select: { id: true } });
    if (!c) throw new BusinessError('CATEGORY_NOT_FOUND', 'Unknown category.', undefined, 422);
  }

  /** Ordered items point at variants; those must be kept for the order history. */
  private async assertNoOrders(variantIds: string[]) {
    const n = await this.prisma.orderItem.count({ where: { variantId: { in: variantIds } } });
    if (n > 0) {
      throw new BusinessError(
        'HAS_ORDERS',
        'This has been ordered before, so it cannot be deleted. Deactivate the size instead.',
        undefined,
        409,
      );
    }
  }

  private async guardSku<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new BusinessError(
          'SKU_TAKEN',
          'That SKU is already used by another size.',
          undefined,
          409,
        );
      }
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2034') {
        throw new BusinessError(
          'SKU_CONCURRENT_WRITE',
          'Another variant update happened at the same time. Retry this change.',
          undefined,
          409,
        );
      }
      throw err;
    }
  }

  private audit(req: AdminRequest, action: string, entityId: string, metadata: object) {
    return this.prisma.auditLog.create({
      data: {
        adminUserId: req.admin.id,
        action,
        entityType: 'Product',
        entityId,
        metadata,
        ip: req.ip,
        userAgent: req.headers['user-agent'],
      },
    });
  }
}
