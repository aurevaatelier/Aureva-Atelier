import { z } from 'zod';
import { OrderStatus } from './enums';

export const emailSchema = z.string().trim().toLowerCase().email();
export const passwordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(72)
  .regex(/[A-Za-z]/, 'Password must contain a letter')
  .regex(/\d/, 'Password must contain a number');
export const indianPhoneSchema = z.string().regex(/^[6-9]\d{9}$/, 'Invalid Indian mobile number');
export const pincodeSchema = z.string().regex(/^[1-9]\d{5}$/, 'Invalid pincode');

export const registerSchema = z.object({
  name: z.string().trim().min(2).max(100),
  email: emailSchema,
  password: passwordSchema,
  phone: indianPhoneSchema.optional(),
});

export const loginSchema = z.object({ email: emailSchema, password: z.string().min(1) });
export const refreshSchema = z.object({ refreshToken: z.string().min(1) });

export const INDIAN_STATES = [
  'Andhra Pradesh',
  'Arunachal Pradesh',
  'Assam',
  'Bihar',
  'Chhattisgarh',
  'Goa',
  'Gujarat',
  'Haryana',
  'Himachal Pradesh',
  'Jharkhand',
  'Karnataka',
  'Kerala',
  'Madhya Pradesh',
  'Maharashtra',
  'Manipur',
  'Meghalaya',
  'Mizoram',
  'Nagaland',
  'Odisha',
  'Punjab',
  'Rajasthan',
  'Sikkim',
  'Tamil Nadu',
  'Telangana',
  'Tripura',
  'Uttar Pradesh',
  'Uttarakhand',
  'West Bengal',
  'Andaman and Nicobar Islands',
  'Chandigarh',
  'Dadra and Nagar Haveli and Daman and Diu',
  'Delhi',
  'Jammu and Kashmir',
  'Ladakh',
  'Lakshadweep',
  'Puducherry',
] as const;

/** Money in integer paise. */
const paise = z.number().int().min(0).max(100_000_000);

export const ADDRESS_TYPES = ['HOME', 'WORK', 'OTHER'] as const;
export type AddressType = (typeof ADDRESS_TYPES)[number];

/** A delivery address. An e-mail is NOT part of it: the order's contact e-mail is separate. */
export const addressSchema = z.object({
  fullName: z.string().trim().min(2, 'Enter the full name').max(100),
  phone: indianPhoneSchema,
  /** Optional and legacy: accepted if sent, never required, empty string treated as absent. */
  email: z
    .union([emailSchema, z.literal('')])
    .optional()
    .transform((v) => (v ? v : undefined)),
  addressType: z.enum(ADDRESS_TYPES).default('HOME'),
  houseNumber: z.string().trim().min(1, 'Enter the house / flat number').max(100),
  street: z.string().trim().min(3, 'Enter the street / area').max(200),
  landmark: z
    .string()
    .trim()
    .max(150)
    .optional()
    .transform((v) => (v ? v : undefined)),
  city: z.string().trim().min(2, 'Enter the city').max(100),
  state: z.enum(INDIAN_STATES, { errorMap: () => ({ message: 'Select a state' }) }),
  pincode: pincodeSchema,
  country: z.literal('IN').default('IN'),
});

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type AddressInput = z.infer<typeof addressSchema>;

/** Saved addresses can additionally be marked as the default. */
export const savedAddressSchema = addressSchema.extend({ isDefault: z.boolean().optional() });
export type SavedAddressInput = z.infer<typeof savedAddressSchema>;

// ───────── Account & password recovery ─────────

export const forgotPasswordSchema = z.object({ email: emailSchema });
export const resetPasswordSchema = z.object({
  token: z.string().min(20).max(200),
  password: passwordSchema,
});
export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Enter your current password'),
  newPassword: passwordSchema,
});
export const updateProfileSchema = z.object({
  name: z.string().trim().min(2, 'Enter your name').max(100),
  phone: z
    .union([indianPhoneSchema, z.literal('')])
    .optional()
    .transform((v) => (v ? v : null)),
});
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;

/** Password strength for the meter: purely advisory - the server rules are in passwordSchema. */
export function passwordStrength(pw: string): { score: 0 | 1 | 2 | 3 | 4; label: string } {
  let score = 0;
  if (pw.length >= 8) score++;
  if (pw.length >= 12) score++;
  if (/[A-Za-z]/.test(pw) && /\d/.test(pw)) score++;
  if (/[^A-Za-z0-9]/.test(pw) || (/[a-z]/.test(pw) && /[A-Z]/.test(pw))) score++;
  const labels = ['Too short', 'Weak', 'Fair', 'Good', 'Strong'] as const;
  const s = (pw.length === 0 ? 0 : Math.max(1, Math.min(score, 4))) as 0 | 1 | 2 | 3 | 4;
  return { score: pw.length === 0 ? 0 : s, label: pw.length === 0 ? '' : labels[s]! };
}

export const newsletterSchema = z.object({
  email: emailSchema,
  source: z.string().trim().max(50).optional(),
});
export type NewsletterInput = z.infer<typeof newsletterSchema>;

export const productQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(48).default(12),
  sort: z.enum(['newest', 'price_asc', 'price_desc']).default('newest'),
  category: z.string().trim().max(100).optional(),
  collection: z.string().trim().max(100).optional(),
});
export type ProductQuery = z.infer<typeof productQuerySchema>;

// Admin inputs. Money is accepted as integer paise.

export const updatePricingSchema = z
  .object({
    regularPrice: paise.nullable(),
    salePrice: paise.nullable(),
  })
  .refine(
    (v) => v.salePrice === null || (v.regularPrice !== null && v.salePrice < v.regularPrice),
    {
      message: 'Sale price must be lower than the regular price',
      path: ['salePrice'],
    },
  );
export type UpdatePricingInput = z.infer<typeof updatePricingSchema>;

export const updateInventorySchema = z.object({
  quantity: z.number().int().min(0).max(100_000),
});
export type UpdateInventoryInput = z.infer<typeof updateInventorySchema>;

export const adminLoginSchema = loginSchema;

// ───────── Discovery (collection pages, filters, search) ─────────

const csv = z
  .preprocess(
    (v) =>
      typeof v === 'string'
        ? v
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        : Array.isArray(v)
          ? v
          : [],
    z.array(z.string().max(80)).max(20),
  )
  .default([]);

export const CATALOG_SORTS = [
  'featured',
  'newest',
  'price_asc',
  'price_desc',
  'best',
  'relevance',
] as const;
export type CatalogSort = (typeof CATALOG_SORTS)[number];

/** Filters are plain strings so they round-trip through the URL (arrays are comma separated). */
export const catalogQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  category: csv,
  collection: z.string().trim().max(100).optional(),
  /** exact craft (e.g. Chikankari), case-insensitive - used by the Chikankari page */
  craft: z.string().trim().max(60).optional(),
  color: csv,
  size: csv,
  fabric: csv,
  availability: z.enum(['in_stock']).optional(),
  /** paise */
  minPrice: z.coerce.number().int().min(0).max(100_000_000).optional(),
  maxPrice: z.coerce.number().int().min(0).max(100_000_000).optional(),
  /** only colourways that have sold at least once (Best Sellers page) */
  bestSellersOnly: z
    .preprocess((v) => v === '1' || v === 'true' || v === true, z.boolean())
    .default(false),
  /** Only products still within the catalogue's 30-day new-arrival window. */
  newOnly: z.preprocess((v) => v === '1' || v === 'true' || v === true, z.boolean()).default(false),
  sort: z.enum(CATALOG_SORTS).optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  pageSize: z.coerce.number().int().min(1).max(48).default(12),
});
export type CatalogQuery = z.infer<typeof catalogQuerySchema>;

export const suggestQuerySchema = z.object({ q: z.string().trim().min(1).max(100) });

// ───────── Cart & checkout ─────────

export const MAX_QUANTITY_PER_LINE = 10;
const quantity = z.number().int().min(1).max(MAX_QUANTITY_PER_LINE);

export const cartAddSchema = z.object({ variantId: z.string().min(1), quantity });
export const cartUpdateSchema = z
  .object({ quantity: quantity.optional(), variantId: z.string().min(1).optional() })
  .refine((v) => v.quantity !== undefined || v.variantId !== undefined, {
    message: 'Provide a quantity or a variantId',
  });
export const couponCodeSchema = z.object({ code: z.string().trim().min(1).max(40) });

export const PAYMENT_METHODS = ['COD'] as const;
export const placeOrderSchema = z
  .object({
    contact: z.object({ email: emailSchema, phone: indianPhoneSchema }),
    /** Saved address (signed-in customers) ... */
    addressId: z.string().min(1).optional(),
    /** ... or a new one (guests, or a one-off address). */
    address: addressSchema.optional(),
    saveAddress: z.boolean().default(false),
    shippingMethod: z.string().min(1).max(50),
    paymentMethod: z.enum(PAYMENT_METHODS),
    note: z.string().trim().max(500).optional(),
    /** Client-generated; makes double-clicks and retries safe. */
    idempotencyKey: z.string().min(16).max(80),
  })
  .refine((v) => !!v.addressId || !!v.address, {
    message: 'Provide a shipping address',
    path: ['address'],
  });
export type PlaceOrderInput = z.infer<typeof placeOrderSchema>;

export const adminShippingSchema = z.object({
  fee: paise.nullable(),
  freeAboveAmount: paise.nullable(),
});
export const adminCouponSchema = z
  .object({
    code: z
      .string()
      .trim()
      .min(3)
      .max(40)
      .regex(/^[A-Za-z0-9_-]+$/, 'Letters, numbers, - and _ only'),
    description: z.string().trim().max(200).optional(),
    discountType: z.enum(['PERCENTAGE', 'FIXED']),
    /** percent (1-100) or paise */
    discountValue: z.number().int().min(1).max(100_000_000),
    maxDiscount: paise.nullable().optional(),
    minOrderAmount: paise.nullable().optional(),
    usageLimit: z.number().int().min(1).nullable().optional(),
    perUserLimit: z.number().int().min(1).nullable().optional(),
    startsAt: z.string().datetime().nullable().optional(),
    expiresAt: z.string().datetime().nullable().optional(),
    isActive: z.boolean().default(true),
  })
  .refine((v) => v.discountType !== 'PERCENTAGE' || v.discountValue <= 100, {
    message: 'Percentage must be between 1 and 100',
    path: ['discountValue'],
  });
export type AdminCouponInput = z.infer<typeof adminCouponSchema>;

// ───────── Admin product management ─────────

const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === '' ? null : v))
    .nullable();

export const SIZE_CODES = ['XS', 'S', 'M', 'L', 'XL', 'XXL'] as const;
const skuSchema = z
  .string()
  .trim()
  .min(2, 'SKU is too short')
  .max(64)
  .regex(/^[A-Za-z0-9-]+$/, 'SKU may contain letters, numbers and hyphens only')
  .transform((value) => value.toUpperCase());
const codeSchema = z
  .string()
  .trim()
  .min(1)
  .max(24)
  .regex(/^[A-Za-z0-9]+$/, 'Use letters and numbers only')
  .transform((value) => value.toUpperCase());
const hexSchema = z.string().regex(/^#[0-9A-Fa-f]{6}$/, 'Use a #RRGGBB colour');

export const adminProductCreateSchema = z.object({
  name: z.string().trim().min(2).max(120),
  categoryId: z.string().min(1),
  productCode: codeSchema.optional(),
});

export const adminProductUpdateSchema = z
  .object({
    name: z.string().trim().min(2).max(120),
    categoryId: z.string().min(1),
    isFeatured: z.boolean(),
    collectionIds: z.array(z.string().min(1)).max(10),
    shortDescription: optText(200),
    description: optText(4000),
    fabric: optText(120),
    craft: optText(120),
    embroidery: optText(200),
    neckline: optText(120),
    sleeves: optText(120),
    silhouette: optText(160),
    careInstructions: optText(600),
    attributes: z
      .array(
        z.object({
          label: z.string().trim().min(1).max(40),
          value: z.string().trim().min(1).max(240),
        }),
      )
      .max(12),
    seoTitle: optText(70),
    seoDescription: optText(180),
  })
  .partial();
export type AdminProductUpdateInput = z.infer<typeof adminProductUpdateSchema>;

const sizeRow = z.object({
  size: z.enum(SIZE_CODES),
  sizeNumber: z.number().int().min(1).max(200).nullable().optional(),
  sku: skuSchema.nullable().optional(),
});
export const adminBulkVariantsSchema = z.object({
  productCode: codeSchema,
  colours: z
    .array(
      z.object({
        name: z.string().trim().min(2).max(60),
        code: codeSchema,
        hex: hexSchema,
      }),
    )
    .min(1)
    .max(30),
  sizes: z.array(z.enum(SIZE_CODES)).min(1).max(SIZE_CODES.length),
  variants: z
    .array(
      z.object({
        color: z.string().trim().min(2).max(60),
        colorCode: codeSchema,
        hex: hexSchema,
        size: z.enum(SIZE_CODES),
        skuMode: z.enum(['AUTO', 'CUSTOM']).default('AUTO'),
        sku: skuSchema.optional(),
        pricePaise: z.number().int().min(0).max(100_000_000).nullable().optional(),
        quantity: z.number().int().min(0).max(1_000_000).default(0),
        isActive: z.boolean().default(true),
      }),
    )
    .min(1)
    .max(300),
});
export const adminColourCreateSchema = z.object({
  name: z.string().trim().min(2).max(60),
  code: codeSchema.optional(),
  hex: hexSchema,
  hexEnd: hexSchema.nullable().optional(),
  title: z.string().trim().min(2).max(160).nullable().optional(),
  sizes: z.array(sizeRow).min(1).max(SIZE_CODES.length),
});
export const adminColourUpdateSchema = z
  .object({
    name: z.string().trim().min(2).max(60),
    hex: hexSchema,
    hexEnd: hexSchema.nullable(),
    title: z.string().trim().min(2).max(160).nullable(),
  })
  .partial();
export const adminSizeAddSchema = sizeRow;
export const adminVariantUpdateSchema = z
  .object({
    sku: skuSchema.nullable(),
    priceOverride: z.number().int().min(0).max(100_000_000).nullable(),
    sizeNumber: z.number().int().min(1).max(200).nullable(),
    isActive: z.boolean(),
  })
  .partial();
export const adminImageUpdateSchema = z
  .object({
    altText: optText(200),
    sortOrder: z.number().int().min(0).max(99),
    isPrimary: z.boolean(),
  })
  .partial();
export const adminCollectionUpdateSchema = z
  .object({ isActive: z.boolean(), isFeatured: z.boolean() })
  .partial();
/**
 * Admin product list: search plus filters, paginated on the server. Search is split into words;
 * every word must match (partially, case-insensitively) the name, product code, SKU, category,
 * collection, colour or size.
 */
export const adminProductListQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  status: z.enum(['DRAFT', 'ACTIVE', 'ARCHIVED']).optional(),
  stock: z.enum(['in', 'out']).optional(),
  categoryId: z.string().trim().min(1).max(40).optional(),
  collectionId: z.string().trim().min(1).max(40).optional(),
  color: z.string().trim().min(1).max(60).optional(),
  size: z.string().trim().min(1).max(20).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
export type AdminProductListQuery = z.infer<typeof adminProductListQuerySchema>;

export const deliveryCheckQuerySchema = z.object({ pincode: pincodeSchema });

// ───────── Orders, cancellations, returns ─────────

const reason = z.string().trim().min(3, 'Please tell us why').max(500);

export const cancelOrderSchema = z.object({ reason });
export type CancelOrderInput = z.infer<typeof cancelOrderSchema>;

export const returnRequestSchema = z.object({
  reason,
  details: z.string().trim().max(1000).optional(),
});
export type ReturnRequestInput = z.infer<typeof returnRequestSchema>;

export const adminStatusSchema = z.object({
  status: z.nativeEnum(OrderStatus),
  reason: z.string().trim().max(500).optional(),
  /** Optional shipment details, recorded when moving to SHIPPED. */
  carrier: z.string().trim().max(80).optional(),
  trackingNumber: z.string().trim().max(80).optional(),
  trackingUrl: z.string().trim().url().max(300).optional(),
});
export type AdminStatusInput = z.infer<typeof adminStatusSchema>;

export const adminNoteSchema = z.object({ body: z.string().trim().min(1).max(2000) });
export const adminCancelSchema = cancelOrderSchema;

export const adminReturnDecisionSchema = z.object({
  decision: z.enum(['APPROVE', 'REJECT']),
  adminNote: z.string().trim().max(500).optional(),
});

export const adminRefundConfirmSchema = z.object({
  providerRefundId: z.string().trim().min(3).max(100),
});

export const adminOrderQuerySchema = z.object({
  q: z.string().trim().max(60).optional(),
  status: z.nativeEnum(OrderStatus).optional(),
  paymentStatus: z.enum(['PENDING', 'AUTHORIZED', 'PAID', 'FAILED', 'REFUNDED']).optional(),
  from: z.string().date().optional(),
  to: z.string().date().optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
export type AdminOrderQuery = z.infer<typeof adminOrderQuerySchema>;

/** Body of POST /checkout/quote and /checkout/validate: everything except the order itself. */
export const quoteSchema = z.object({
  shippingMethod: z.string().min(1).max(50).optional(),
  email: emailSchema.optional(),
  addressId: z.string().min(1).optional(),
  address: addressSchema.optional(),
});
export type QuoteInput = z.infer<typeof quoteSchema>;
