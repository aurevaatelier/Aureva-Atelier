import { Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type {
  CatalogQuery,
  CatalogResponse,
  CategorySummary,
  CollectionListItem,
  CollectionSummary,
  ListResponse,
  ProductDetail,
  ProductQuery,
  ProductSummary,
  Suggestion,
  TestimonialSummary,
} from '@aureva/shared';
import { reviewerDisplayName } from '@aureva/shared';
import { PrismaService } from '../prisma/prisma.service';
import { catalogInclude, runCatalog, runSuggest } from './catalog-search';
import { productInclude, slugify, toProductDetail, toProductSummary } from './catalog.mapper';

const ORDER_BY: Record<ProductQuery['sort'], Prisma.ProductOrderByWithRelationInput> = {
  newest: { createdAt: 'desc' },
  price_asc: { basePrice: 'asc' },
  price_desc: { basePrice: 'desc' },
};

@Injectable()
export class CatalogService {
  constructor(private readonly prisma: PrismaService) {}

  async listProducts(q: ProductQuery): Promise<ListResponse<ProductSummary>> {
    const where: Prisma.ProductWhereInput = {
      status: 'ACTIVE',
      ...(q.category && { category: { slug: q.category } }),
      ...(q.collection && { collections: { some: { slug: q.collection, isActive: true } } }),
    };
    const [rows, total] = await Promise.all([
      this.prisma.product.findMany({
        where,
        orderBy: ORDER_BY[q.sort],
        take: q.limit,
        include: productInclude,
      }),
      this.prisma.product.count({ where }),
    ]);
    return { items: rows.map(toProductSummary), total };
  }

  /** Units sold per colourway, counting only orders that are really in progress or complete. */
  private async salesByColorway(): Promise<Map<string, number>> {
    const rows = await this.prisma.orderItem.findMany({
      where: {
        variantId: { not: null },
        order: { status: { in: ['CONFIRMED', 'PROCESSING', 'SHIPPED', 'DELIVERED'] } },
      },
      select: { quantity: true, variant: { select: { productId: true, color: true } } },
    });
    const sales = new Map<string, number>();
    for (const r of rows) {
      if (!r.variant?.color) continue;
      const key = `${r.variant.productId}:${slugify(r.variant.color)}`;
      sales.set(key, (sales.get(key) ?? 0) + r.quantity);
    }
    return sales;
  }

  /**
   * Filter / sort / search / paginate colourways. The catalogue is small (hundreds of products),
   * so it is evaluated in memory per request; move to SQL if it grows past a few thousand.
   */
  async catalog(q: CatalogQuery): Promise<CatalogResponse> {
    const [products, sales] = await Promise.all([
      this.prisma.product.findMany({ where: { status: 'ACTIVE' }, include: catalogInclude }),
      this.salesByColorway(),
    ]);
    return runCatalog(products, sales, q);
  }

  async suggest(q: string): Promise<{ items: Suggestion[] }> {
    const [products, collections, categories] = await Promise.all([
      this.prisma.product.findMany({ where: { status: 'ACTIVE' }, include: catalogInclude }),
      this.prisma.collection.findMany({
        where: { isActive: true },
        select: { name: true, slug: true },
      }),
      this.prisma.category.findMany({
        where: { isActive: true },
        select: { name: true, slug: true },
      }),
    ]);
    return { items: runSuggest(products, collections, categories, q) };
  }

  async listCollections(): Promise<ListResponse<CollectionListItem>> {
    const rows = await this.prisma.collection.findMany({
      where: { isActive: true },
      orderBy: { sortOrder: 'asc' },
      include: { _count: { select: { products: { where: { status: 'ACTIVE' } } } } },
    });
    const items = rows
      .filter((c) => c._count.products > 0)
      .map((c) => ({
        id: c.id,
        name: c.name,
        slug: c.slug,
        tagline: c.tagline,
        description: c.description,
        imageUrl: c.imageUrl,
        productCount: c._count.products,
      }));
    return { items, total: items.length };
  }

  async getProduct(slug: string): Promise<ProductDetail> {
    const row = await this.prisma.product.findFirst({
      where: { slug, status: 'ACTIVE' },
      include: catalogInclude,
    });
    if (!row) throw new NotFoundException('Product not found');
    return toProductDetail(
      row,
      row.collections.filter((c) => c.isActive).map(({ name, slug }) => ({ name, slug })),
    );
  }

  /** Other active products in the same category. Empty while the catalogue is a single product. */
  async relatedProducts(slug: string, limit = 4): Promise<ListResponse<ProductSummary>> {
    const current = await this.prisma.product.findFirst({
      where: { slug, status: 'ACTIVE' },
      select: { id: true, categoryId: true },
    });
    if (!current) throw new NotFoundException('Product not found');
    const rows = await this.prisma.product.findMany({
      where: { status: 'ACTIVE', categoryId: current.categoryId, id: { not: current.id } },
      orderBy: { createdAt: 'desc' },
      take: limit,
      include: productInclude,
    });
    return { items: rows.map(toProductSummary), total: rows.length };
  }

  async listCategories(): Promise<ListResponse<CategorySummary>> {
    const rows = await this.prisma.category.findMany({
      where: { isActive: true, parentId: null },
      orderBy: { sortOrder: 'asc' },
      include: { _count: { select: { products: { where: { status: 'ACTIVE' } } } } },
    });
    const items = rows.map((c) => ({
      id: c.id,
      name: c.name,
      slug: c.slug,
      description: c.description,
      imageUrl: c.imageUrl,
      productCount: c._count.products,
    }));
    return { items, total: items.length };
  }

  async getCollection(slug: string): Promise<CollectionSummary> {
    const c = await this.prisma.collection.findFirst({
      where: { slug, isActive: true },
      include: {
        products: {
          where: { status: 'ACTIVE' },
          orderBy: { createdAt: 'desc' },
          take: 8,
          include: productInclude,
        },
      },
    });
    // A collection with nothing published is not public: its banner could expose draft products.
    if (!c || c.products.length === 0) throw new NotFoundException('Collection not found');
    return {
      id: c.id,
      name: c.name,
      slug: c.slug,
      tagline: c.tagline,
      description: c.description,
      imageUrl: c.imageUrl,
      products: c.products.map(toProductSummary),
    };
  }

  async getFeaturedCollection(): Promise<CollectionSummary> {
    const c = await this.prisma.collection.findFirst({
      where: { isFeatured: true, isActive: true },
      orderBy: { sortOrder: 'asc' },
      select: { slug: true },
    });
    if (!c) throw new NotFoundException('No featured collection');
    return this.getCollection(c.slug);
  }

  async listTestimonials(limit: number): Promise<ListResponse<TestimonialSummary>> {
    const rows = await this.prisma.review.findMany({
      where: { status: 'PUBLISHED', rating: { gte: 4 }, body: { not: null } },
      orderBy: { createdAt: 'desc' },
      take: limit,
      include: { user: { select: { name: true } } },
    });
    const items = rows.map((r) => ({
      id: r.id,
      // First name and initial only: testimonials never show a customer's full name.
      name: reviewerDisplayName(r.user.name),
      rating: r.rating,
      title: r.title,
      body: r.body ?? '',
    }));
    return { items, total: items.length };
  }
}
