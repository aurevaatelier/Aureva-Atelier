import type {
  CategorySummary,
  CollectionSummary,
  ProductSummary,
  PublicHomepage,
  TestimonialSummary,
} from '@aureva/shared';
import { pickCatalogPhotos } from '@/lib/homepage';
import { AvaCollection } from './ava-collection';
import { BrandStory } from './brand-story';
import { Craftsmanship } from './craftsmanship';
import { FeaturedCollection } from './featured-collection';
import { Hero } from './hero';
import { HomeBanner } from './home-banner';
import { NewArrivals } from './new-arrivals';
import { Newsletter } from './newsletter';
import { ShopByCategory } from './shop-by-category';
import { Testimonials } from './testimonials';

export interface HomepageData {
  products: ProductSummary[];
  categories: CategorySummary[];
  featured: CollectionSummary | null;
  spotlight: CollectionSummary | null;
  testimonials: TestimonialSummary[];
}

/**
 * The homepage, section by section, in the order (and with the visibility) set in the admin. Used
 * by the live page and by the admin preview, so a preview is exactly what customers will get.
 * Existing storefront sections are reused as they are; each still hides itself without data.
 */
export function HomepageView({ home, data }: { home: PublicHomepage; data: HomepageData }) {
  const catalog = pickCatalogPhotos(home.hero.slots, data.products);
  return (
    <>
      {home.sections.map((s) => {
        switch (s.type) {
          case 'hero':
            return <Hero key={s.id} hero={home.hero} catalog={catalog} />;
          case 'shop-by-category':
            return <ShopByCategory key={s.id} categories={data.categories} />;
          case 'new-arrivals':
            return <NewArrivals key={s.id} products={data.products} />;
          case 'featured-collection':
            return data.featured ? (
              <FeaturedCollection key={s.id} collection={data.featured} />
            ) : null;
          case 'collection-spotlight':
            return data.spotlight ? <AvaCollection key={s.id} collection={data.spotlight} /> : null;
          case 'brand-story':
            return <BrandStory key={s.id} />;
          case 'craftsmanship':
            return <Craftsmanship key={s.id} />;
          case 'testimonials':
            return <Testimonials key={s.id} items={data.testimonials} />;
          case 'newsletter':
            return <Newsletter key={s.id} />;
          case 'banner':
            return <HomeBanner key={s.id} banner={s.banner} />;
          default:
            return null;
        }
      })}
    </>
  );
}
