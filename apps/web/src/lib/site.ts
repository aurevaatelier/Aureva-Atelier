/**
 * Single source of truth for storefront copy that is not catalogue data.
 * NOTE: contact details and social handles below are PLACEHOLDERS - replace with real ones.
 */
export const SITE = {
  name: 'Aureva Atelier',
  tagline: 'Chikankari · Couture · Timeless',
  /** Canonical origin (metadata, sitemap, Open Graph). Set per deployment; never hardcoded. */
  url: process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3000',
  /** Search engines may index the site only when SITE_INDEXING=allow (production, at launch). */
  indexingAllowed: process.env.SITE_INDEXING === 'allow',
  description:
    'Hand-embroidered chikankari kurtis and couture Indian ethnic wear. Crafted slowly by master artisans, made to be treasured for generations.',
  contact: {
    email: 'aurevaatelier2401@gmail.com',
    phone: '+91 00000 00000',
    address: 'Aureva Atelier, Lucknow, Uttar Pradesh, India',
  },
  // Only verified profiles belong here. Add others (Facebook, Pinterest, YouTube...) once they exist.
  social: [{ name: 'Instagram', href: 'https://www.instagram.com/aureva__atelier/' }],
} as const;

// Hero, banners, announcements and homepage section order are managed in the admin
// (Homepage Management) and served by the API - see components/home/homepage-view.tsx.

export const NAV_LINKS = [
  { href: '/new-arrivals', label: 'New Arrivals' },
  { href: '/kurtis', label: 'Kurtis' },
  { href: '/chikankari-kurtis', label: 'Chikankari Kurtis' },
  { href: '/dresses', label: 'Dresses' },
  { href: '/collections', label: 'Collections' },
  { href: '/about-us', label: 'About Us' },
] as const;

export const FOOTER_COLUMNS = [
  {
    title: 'Customer Support',
    links: [
      { href: '/contact', label: 'Contact Us' },
      { href: '/shipping', label: 'Shipping & Delivery' },
      { href: '/returns', label: 'Returns & Exchange' },
      { href: '/size-guide', label: 'Size Guide' },
      { href: '/faq', label: 'FAQs' },
    ],
  },
  {
    title: 'Policies',
    links: [
      { href: '/privacy-policy', label: 'Privacy Policy' },
      { href: '/terms', label: 'Terms of Service' },
      { href: '/refund-policy', label: 'Refund Policy' },
      { href: '/care-guide', label: 'Garment Care' },
    ],
  },
] as const;

/** First path segments handled by the generic "coming soon" page until each is built. */
export const PLACEHOLDER_SECTIONS: Record<string, string> = {
  'new-arrivals': 'New Arrivals',
  kurtis: 'Kurtis',
  chikankari: 'Chikankari',
  collections: 'Collections',
  'about-us': 'About Us',
  'chikankari-kurtis': 'Chikankari Kurtis',
  'everyday-elegance': 'Everyday Elegance',
  'premium-collections': 'Premium Collections',
  wishlist: 'Wishlist',
  search: 'Search',
  contact: 'Contact Us',
  shipping: 'Shipping & Delivery',
  'size-guide': 'Size Guide',
  faq: 'FAQs',
  'privacy-policy': 'Privacy Policy',
  terms: 'Terms of Service',
  'refund-policy': 'Refund Policy',
  'care-guide': 'Garment Care',
};
