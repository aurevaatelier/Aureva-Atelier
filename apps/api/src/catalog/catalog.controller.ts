import { Controller, Get, Param, Query } from '@nestjs/common';
import {
  catalogQuerySchema,
  productQuerySchema,
  suggestQuerySchema,
  type CatalogQuery,
  type ProductQuery,
} from '@aureva/shared';
import { Public } from '../common/decorators/public.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { CatalogService } from './catalog.service';

/** Read-only public storefront endpoints. */
@Public()
@Controller()
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  @Get('products')
  products(@Query(new ZodValidationPipe(productQuerySchema)) query: ProductQuery) {
    return this.catalog.listProducts(query);
  }

  /** Discovery: filtered, sorted, searched, paginated colourways + facet counts. */
  @Get('catalog')
  catalogList(@Query(new ZodValidationPipe(catalogQuerySchema)) query: CatalogQuery) {
    return this.catalog.catalog(query);
  }

  @Get('catalog/suggest')
  suggest(@Query(new ZodValidationPipe(suggestQuerySchema)) query: { q: string }) {
    return this.catalog.suggest(query.q);
  }

  @Get('collections')
  collections() {
    return this.catalog.listCollections();
  }

  @Get('products/:slug')
  product(@Param('slug') slug: string) {
    return this.catalog.getProduct(slug);
  }

  @Get('products/:slug/related')
  related(@Param('slug') slug: string) {
    return this.catalog.relatedProducts(slug);
  }

  @Get('categories')
  categories() {
    return this.catalog.listCategories();
  }

  // Declared before :slug so "featured" is not treated as a slug.
  @Get('collections/featured')
  featuredCollection() {
    return this.catalog.getFeaturedCollection();
  }

  @Get('collections/:slug')
  collection(@Param('slug') slug: string) {
    return this.catalog.getCollection(slug);
  }

  @Get('testimonials')
  testimonials() {
    return this.catalog.listTestimonials(6);
  }
}
