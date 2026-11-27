import { z } from 'zod';

/*
 * Homepage content management.
 *
 * The homepage is one versioned JSON document (validated here, on both API and web). The admin
 * edits a DRAFT copy; publishing snapshots it into an immutable revision. Media is referenced by
 * HomepageMedia id and resolved to delivery URLs by the API, so the document never stores
 * Cloudinary credentials or raw upload URLs.
 */

// ───────────── primitives ─────────────

/** Strip control characters and trim. Text is always rendered as text (never as HTML). */
export const stripControlChars = (s: string) =>
  Array.from(s)
    .filter((ch) => {
      const c = ch.charCodeAt(0);
      return c > 0x1f && c !== 0x7f;
    })
    .join('');
const clean = (s: string) => stripControlChars(s).trim();
export const plainText = (max: number) =>
  z
    .string()
    .max(max * 2)
    .transform(clean)
    .pipe(z.string().max(max));

/** Token replaced by the API with the real free-shipping threshold from the checkout config. */
export const FREE_SHIPPING_TOKEN = '{{free_shipping_threshold}}';

/**
 * A link a customer may follow: a site-relative path ("/collections/noor", "/about-us#craft") or an
 * absolute https:// URL. Rejects javascript:, data:, protocol-relative ("//evil.com"), backslash
 * tricks and anything with whitespace or control characters.
 */
export function isSafeHref(href: string): boolean {
  if (!href || href.length > 300) return false;
  if (href !== stripControlChars(href) || /[\s\\<>"'`]/.test(href)) return false;
  if (href.startsWith('/')) return !href.startsWith('//');
  if (!/^https:\/\//i.test(href)) return false;
  try {
    const u = new URL(href);
    return u.protocol === 'https:' && !!u.hostname && !u.username && !u.password;
  } catch {
    return false;
  }
}
export const safeHrefSchema = z
  .string()
  .trim()
  .refine(isSafeHref, 'Use a site path starting with "/" or a full https:// address');

const localId = z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/, 'Invalid id');
const mediaId = z.string().min(1).max(40);
const slug = z.string().regex(/^[a-z0-9][a-z0-9-]{0,99}$/, 'Invalid slug');
const percent = z.number().int().min(0).max(100);

export const ctaSchema = z.object({
  label: plainText(40).pipe(z.string().min(1)),
  href: safeHrefSchema,
});
export type HomepageCta = z.infer<typeof ctaSchema>;

// ───────────── media slots ─────────────

export const MEDIA_FITS = ['cover', 'contain'] as const;

/**
 * One place on the page that shows a photograph or a video. `catalog` reuses an existing product
 * photograph (never copied, never deleted); `library` uses an uploaded HomepageMedia item.
 */
export const mediaSlotSchema = z.object({
  source: z.enum(['catalog', 'library']),
  /** catalog: product whose first colourway photo is shown (null = newest product) */
  productSlug: slug.nullable().default(null),
  /** library: desktop media (image or video) */
  mediaId: mediaId.nullable().default(null),
  /** optional separate media for phones; desktop media is the fallback */
  mobileMediaId: mediaId.nullable().default(null),
  /** optional still image shown before / instead of a video (else a frame is generated) */
  posterMediaId: mediaId.nullable().default(null),
  /** overrides the media library alt text when set */
  alt: plainText(200).default(''),
  focalX: percent.default(50),
  focalY: percent.default(50),
  fit: z.enum(MEDIA_FITS).default('cover'),
  /** where the media links to (catalog photos link to their product when empty) */
  href: safeHrefSchema.nullable().default(null),
  autoplay: z.boolean().default(true),
  loop: z.boolean().default(true),
});
export type MediaSlot = z.infer<typeof mediaSlotSchema>;

export const emptySlot = (over: Partial<MediaSlot> = {}): MediaSlot => ({
  source: 'library',
  productSlug: null,
  mediaId: null,
  mobileMediaId: null,
  posterMediaId: null,
  alt: '',
  focalX: 50,
  focalY: 50,
  fit: 'cover',
  href: null,
  autoplay: true,
  loop: true,
  ...over,
});

// ───────────── hero ─────────────

export const HERO_LAYOUTS = [
  'split-two-images',
  'split-image-video',
  'split-two-videos',
  'split-one-image',
  'split-one-video',
  'full-image',
  'full-video',
] as const;
export type HeroLayout = (typeof HERO_LAYOUTS)[number];

/** What each layout needs in each slot (catalog photos count as images). */
export const HERO_LAYOUT_SLOTS: Record<HeroLayout, ('image' | 'video')[]> = {
  'split-two-images': ['image', 'image'],
  'split-image-video': ['image', 'video'],
  'split-two-videos': ['video', 'video'],
  'split-one-image': ['image'],
  'split-one-video': ['video'],
  'full-image': ['image'],
  'full-video': ['video'],
};

export const HERO_LAYOUT_LABELS: Record<HeroLayout, string> = {
  'split-two-images': 'Text with two images (current)',
  'split-image-video': 'Text with one image and one video',
  'split-two-videos': 'Text with two videos',
  'split-one-image': 'Text with one large image',
  'split-one-video': 'Text with one large video',
  'full-image': 'Full-width image banner',
  'full-video': 'Full-width video banner',
};

export const heroSchema = z.object({
  layout: z.enum(HERO_LAYOUTS),
  showText: z.boolean(),
  textAlign: z.enum(['left', 'center']),
  eyebrow: plainText(60),
  heading: plainText(120).pipe(z.string().min(1, 'Heading is required')),
  headingHighlight: plainText(80),
  description: plainText(400),
  primaryCta: ctaSchema.nullable(),
  secondaryCta: ctaSchema.nullable(),
  /** Two slots always exist so switching layouts never loses media; unused slots are ignored. */
  slots: z.tuple([mediaSlotSchema, mediaSlotSchema]),
  /** Short trust line under the hero, e.g. delivery and payment facts. */
  highlights: z
    .array(z.object({ id: localId, text: plainText(80).pipe(z.string().min(1)) }))
    .max(4),
});
export type HomepageHero = z.infer<typeof heroSchema>;

// ───────────── banners & sections ─────────────

export const bannerSchema = z.object({
  /** internal name shown in the admin only */
  title: plainText(80).pipe(z.string().min(1, 'Banner title is required')),
  layout: z.enum(['full', 'split']),
  /** split layout: media on the left or right of the text */
  mediaPosition: z.enum(['left', 'right']).default('left'),
  media: mediaSlotSchema,
  heading: plainText(120),
  description: plainText(400),
  cta: ctaSchema.nullable(),
  textAlign: z.enum(['left', 'center']).default('left'),
});
export type HomepageBanner = z.infer<typeof bannerSchema>;

/** Sections that already exist on the storefront; each appears exactly once. */
export const FIXED_SECTION_TYPES = [
  'hero',
  'shop-by-category',
  'new-arrivals',
  'featured-collection',
  'collection-spotlight',
  'brand-story',
  'craftsmanship',
  'testimonials',
  'newsletter',
] as const;
export type FixedSectionType = (typeof FIXED_SECTION_TYPES)[number];

export const SECTION_LABELS: Record<FixedSectionType | 'banner', string> = {
  hero: 'Hero',
  'shop-by-category': 'Shop by category',
  'new-arrivals': 'New arrivals',
  'featured-collection': 'Featured collection (featured products)',
  'collection-spotlight': 'Collection spotlight',
  'brand-story': 'Brand story',
  craftsmanship: 'Craftsmanship',
  testimonials: 'Testimonials',
  newsletter: 'Newsletter',
  banner: 'Banner',
};

export const fixedSectionSchema = z.object({
  id: localId,
  type: z.enum(FIXED_SECTION_TYPES),
  enabled: z.boolean(),
});
export const bannerSectionSchema = z.object({
  id: localId,
  type: z.literal('banner'),
  enabled: z.boolean(),
  banner: bannerSchema,
});
export const sectionSchema = z.discriminatedUnion('type', [
  bannerSectionSchema,
  fixedSectionSchema,
]);
export type HomepageSection = z.infer<typeof sectionSchema>;
export type BannerSection = z.infer<typeof bannerSectionSchema>;

export const announcementSchema = z.object({
  id: localId,
  text: plainText(120).pipe(z.string().min(1, 'Announcement text is required')),
  href: safeHrefSchema.nullable(),
  isActive: z.boolean(),
});
export type HomepageAnnouncement = z.infer<typeof announcementSchema>;

export const MAX_BANNERS = 12;

export const homepageContentSchema = z
  .object({
    schemaVersion: z.literal(1),
    hero: heroSchema,
    announcements: z.array(announcementSchema).max(10),
    sections: z.array(sectionSchema).max(FIXED_SECTION_TYPES.length + MAX_BANNERS),
    collections: z.object({
      /** null = the collection flagged "featured" in the catalogue */
      featuredSlug: slug.nullable(),
      spotlightSlug: slug.nullable(),
    }),
  })
  .superRefine((c, ctx) => {
    const ids = new Set<string>();
    for (const s of c.sections) {
      if (ids.has(s.id))
        ctx.addIssue({
          code: 'custom',
          path: ['sections'],
          message: `Duplicate section id ${s.id}`,
        });
      ids.add(s.id);
    }
    for (const t of FIXED_SECTION_TYPES) {
      const n = c.sections.filter((s) => s.type === t).length;
      if (n !== 1)
        ctx.addIssue({
          code: 'custom',
          path: ['sections'],
          message: `Section "${t}" must appear exactly once`,
        });
    }
    const aIds = new Set(c.announcements.map((a) => a.id));
    if (aIds.size !== c.announcements.length)
      ctx.addIssue({
        code: 'custom',
        path: ['announcements'],
        message: 'Duplicate announcement id',
      });
  });
export type HomepageContent = z.infer<typeof homepageContentSchema>;

// ───────────── defaults (the homepage as it was before the CMS) ─────────────

export function defaultHomepageContent(
  featuredCollectionSlug: string | null = null,
): HomepageContent {
  return {
    schemaVersion: 1,
    hero: {
      layout: 'split-two-images',
      showText: true,
      textAlign: 'left',
      eyebrow: 'Aureva Atelier',
      heading: 'Elegance woven in',
      headingHighlight: 'every detail',
      description:
        'Chikankari and contemporary Indian ethnic wear, designed to be worn often and kept for years.',
      primaryCta: {
        label: 'Shop the collection',
        href: featuredCollectionSlug ? `/collections/${featuredCollectionSlug}` : '/collections',
      },
      secondaryCta: { label: 'Discover our story', href: '/about-us' },
      slots: [
        emptySlot({ source: 'catalog', productSlug: 'nysa' }),
        emptySlot({ source: 'catalog', productSlug: 'eza' }),
      ],
      highlights: [
        { id: 'shipping', text: `Complimentary shipping above ${FREE_SHIPPING_TOKEN}` },
        { id: 'cod', text: 'Cash on delivery' },
      ],
    },
    announcements: [
      {
        id: 'shipping',
        text: `Complimentary shipping across India on orders above ${FREE_SHIPPING_TOKEN}`,
        href: '/shipping',
        isActive: true,
      },
      {
        id: 'noor',
        text: 'The NOOR collection has arrived — discover it first',
        href: '/collections/noor',
        isActive: true,
      },
    ],
    sections: FIXED_SECTION_TYPES.map((type) => ({ id: type, type, enabled: true })),
    collections: { featuredSlug: null, spotlightSlug: 'ava-summer' },
  };
}

// ───────────── admin inputs ─────────────

export const homepageDraftPatchSchema = z.object({
  /** draft version the edit was based on; a mismatch means someone else saved first (409) */
  baseVersion: z.number().int().min(1),
  hero: heroSchema.optional(),
  announcements: z.array(announcementSchema).max(10).optional(),
  collections: homepageContentSchema.innerType().shape.collections.optional(),
  sections: z.array(sectionSchema).optional(),
});
export type HomepageDraftPatch = z.infer<typeof homepageDraftPatchSchema>;

export const homepageSectionCreateSchema = z.union([
  z.object({ duplicateOf: localId }),
  z.object({ banner: bannerSchema, enabled: z.boolean().default(false) }),
]);
export const homepageSectionUpdateSchema = z
  .object({ enabled: z.boolean(), banner: bannerSchema })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');
export const homepageReorderSchema = z.object({ ids: z.array(localId).min(1).max(40) });
export const homepagePublishSchema = z.object({
  baseVersion: z.number().int().min(1),
  note: plainText(200).optional(),
});
export const homepageRollbackSchema = z.object({ revisionId: z.string().min(1).max(40) });
export const homepageMediaUpdateSchema = z.object({ altText: plainText(200) });
export const homepageVideoFinalizeSchema = z.object({
  /** must be an id the API issued a ticket for (checked against its folder on the server) */
  publicId: z.string().regex(/^[a-z0-9][a-z0-9/_-]{0,150}$/, 'Unexpected upload id'),
  fileName: plainText(200).optional(),
  altText: plainText(200).optional(),
});
export const homepageMediaQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  kind: z.enum(['IMAGE', 'VIDEO']).optional(),
  usage: z.enum(['used', 'unused']).optional(),
});

// ───────────── upload limits ─────────────

export const HOMEPAGE_IMAGE_MAX_BYTES = 10 * 1024 * 1024;
export const HOMEPAGE_VIDEO_MAX_BYTES = 50 * 1024 * 1024;
export const HOMEPAGE_VIDEO_MAX_SECONDS = 60;
export const HOMEPAGE_VIDEO_SUGGESTED_SECONDS = [5, 30] as const;
export const HOMEPAGE_IMAGE_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/avif',
] as const;
/**
 * The only video files customers receive: silent H.264 MP4s bounded in BOTH dimensions (so portrait
 * clips shrink too) with a bitrate ceiling. Parameters are in Cloudinary's canonical (alphabetical)
 * order so delivery URLs match the renditions generated at upload time.
 */
export const HOMEPAGE_VIDEO_RENDITIONS = {
  desktop: 'ac_none,br_2m,c_limit,h_1280,q_auto,vc_h264,w_1280',
  mobile: 'ac_none,br_1m,c_limit,h_960,q_auto,vc_h264,w_960',
} as const;
export const HOMEPAGE_VIDEO_TYPES = ['video/mp4', 'video/webm', 'video/quicktime'] as const;

// ───────────── responses ─────────────

export type HomepageMediaKind = 'IMAGE' | 'VIDEO';
export type HomepageMediaStatus = 'PROCESSING' | 'READY' | 'FAILED';

export interface HomepageMediaItem {
  id: string;
  kind: HomepageMediaKind;
  status: HomepageMediaStatus;
  publicId: string;
  url: string;
  /** small still for lists (videos: a generated frame) */
  thumbnailUrl: string;
  fileName: string;
  format: string;
  bytes: number;
  width: number | null;
  height: number | null;
  durationSec: number | null;
  altText: string;
  createdAt: string;
  usage: { published: boolean; draft: boolean };
}

/** A single renderable asset, already resolved to delivery URLs. */
export interface ResolvedAsset {
  kind: 'image' | 'video';
  /** image: the original (delivered through responsive transformations); video: unused */
  src: string;
  width: number;
  height: number;
  /** video only */
  video?: {
    /** optimised MP4 renditions; never the original upload */
    desktopSrc: string;
    mobileSrc: string;
    poster: { src: string; width: number; height: number };
  };
}

export interface ResolvedSlot {
  kind: 'image' | 'video';
  /** set for catalog slots; the web resolves the product photograph */
  catalogProductSlug?: string | null;
  desktop: ResolvedAsset | null;
  mobile: ResolvedAsset | null;
  alt: string;
  focalX: number;
  focalY: number;
  fit: 'cover' | 'contain';
  href: string | null;
  autoplay: boolean;
  loop: boolean;
}

export interface ResolvedBanner extends Omit<HomepageBanner, 'media'> {
  id: string;
  media: ResolvedSlot | null;
}

export type ResolvedSection =
  { id: string; type: FixedSectionType } | { id: string; type: 'banner'; banner: ResolvedBanner };

export interface PublicHomepage {
  /** published revision number (null = built-in defaults, nothing published yet) */
  version: number | null;
  publishedAt: string | null;
  hero: Omit<HomepageHero, 'slots' | 'highlights'> & {
    slots: ResolvedSlot[];
    highlights: string[];
  };
  announcements: { id: string; text: string; href: string | null }[];
  /** enabled sections only, in page order */
  sections: ResolvedSection[];
  collections: HomepageContent['collections'];
}

export interface HomepageRevisionSummary {
  id: string;
  version: number;
  note: string | null;
  publishedAt: string;
  publishedBy: string | null;
  restoredFromVersion: number | null;
  isLive: boolean;
}

export interface HomepageAdminState {
  draft: HomepageContent;
  draftVersion: number;
  draftUpdatedAt: string;
  hasUnpublishedChanges: boolean;
  published: { version: number; publishedAt: string } | null;
  revisions: HomepageRevisionSummary[];
  /** problems that would block publishing the current draft */
  publishProblems: string[];
  freeShippingThreshold: string | null;
  options: {
    collections: { slug: string; name: string; isFeatured: boolean; isActive: boolean }[];
    products: { slug: string; name: string }[];
  };
  cloudinaryConfigured: boolean;
}

export interface VideoUploadTicket {
  uploadUrl: string;
  /** form fields to send with the file; signed, valid for a short time */
  fields: Record<string, string>;
  maxBytes: number;
  expiresAt: string;
}
