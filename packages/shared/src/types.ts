export interface HealthResponse {
  status: 'ok' | 'error';
  version: string;
  uptime: number;
  timestamp: string;
  database: 'up' | 'down';
  /** Deployed git commit (short), when the platform provides it. */
  commit?: string;
}

export interface ApiError {
  statusCode: number;
  error: string;
  message: string | string[];
  path: string;
  timestamp: string;
  requestId?: string;
  /** Machine-readable reason for business-rule failures, e.g. STOCK_CHANGED */
  code?: string;
  details?: unknown;
}

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
}

// ───────── Catalogue (public storefront API) ─────────
// All prices are integer paise. A null price means "not set yet" - never assume a value.

export type StockStatus = 'IN_STOCK' | 'LOW_STOCK' | 'OUT_OF_STOCK' | 'UNSET';

/** One size within one colour. Stock is tracked per colour x size (the variant). */
export interface SizeOption {
  size: string;
  /** Numeric size, e.g. 38 */
  sizeNumber: number | null;
  /** false = this colour is not made in this size (disabled in the UI) */
  offered: boolean;
  variantId: string | null;
  stock: StockStatus;
  /** Units available. null when stock has not been set. */
  available: number | null;
}

export interface GalleryImage {
  url: string;
  alt: string;
}

export interface ProductColorOption {
  slug: string;
  name: string;
  /** Colourway display name, e.g. "Pink Ombré Embroidered Kurti" */
  title: string;
  hex: string;
  hexEnd: string | null;
  imageUrl: string;
  hoverImageUrl: string | null;
  images: GalleryImage[];
  sizes: SizeOption[];
  /** e.g. "38–42" */
  sizeRange: string | null;
}

export interface ProductSummary {
  id: string;
  slug: string;
  name: string;
  craft: string | null;
  shortDescription: string | null;
  regularPrice: number | null;
  salePrice: number | null;
  isNew: boolean;
  category: { name: string; slug: string };
  colors: ProductColorOption[];
  /** From published reviews only; null when there are none (never a placeholder rating). */
  rating: { average: number; count: number } | null;
}

export interface ProductDetail extends ProductSummary {
  description: string | null;
  fabric: string | null;
  embroidery: string | null;
  neckline: string | null;
  sleeves: string | null;
  silhouette: string | null;
  careInstructions: string | null;
  sizeChart: { size: string; sizeNumber: number | null }[];
  /** Active collections this product belongs to */
  collections: { name: string; slug: string }[];
  /** Extra labelled details (e.g. Straps, Details) */
  attributes: { label: string; value: string }[];
  seoTitle: string | null;
  seoDescription: string | null;
}

export interface CategorySummary {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  imageUrl: string | null;
  productCount: number;
}

export interface CollectionSummary {
  id: string;
  name: string;
  slug: string;
  tagline: string | null;
  description: string | null;
  imageUrl: string | null;
  products: ProductSummary[];
}

export interface TestimonialSummary {
  id: string;
  name: string;
  rating: number;
  title: string | null;
  body: string;
}

export interface ListResponse<T> {
  items: T[];
  total: number;
}

// ───────── Discovery ─────────

/** One colourway of a product: the unit shown in listings. */
export interface ListingItem {
  /** Full product (all colours) so cards and quick view can show every colour option. */
  product: ProductSummary;
  colorSlug: string;
}

export interface FacetOption {
  value: string;
  label: string;
  count: number;
  hex?: string;
  hexEnd?: string | null;
}

export interface CatalogFacets {
  categories: FacetOption[];
  colors: FacetOption[];
  sizes: FacetOption[];
  fabrics: FacetOption[];
  /** colourways with at least one purchasable size */
  inStockCount: number;
  /** paise; null when no colourway has a price yet */
  price: { min: number | null; max: number | null };
}

export interface CatalogResponse {
  items: ListingItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  sort: string;
  facets: CatalogFacets;
}

export interface Suggestion {
  type: 'product' | 'category' | 'collection';
  label: string;
  sublabel?: string;
  href: string;
  imageUrl?: string;
}

export interface CollectionListItem {
  id: string;
  name: string;
  slug: string;
  tagline: string | null;
  description: string | null;
  imageUrl: string | null;
  productCount: number;
}

// ───────── Cart & checkout ─────────

export type CartIssueCode =
  'PRICE_UNSET' | 'STOCK_UNCONFIRMED' | 'OUT_OF_STOCK' | 'INSUFFICIENT_STOCK' | 'UNAVAILABLE';

export interface CartLineView {
  id: string;
  variantId: string;
  productSlug: string;
  productName: string;
  /** Colourway display name */
  title: string;
  colorSlug: string;
  colorName: string;
  size: string;
  sizeNumber: number | null;
  imageUrl: string;
  quantity: number;
  /** Server-computed. null when the product has no price. */
  unitPrice: number | null;
  lineTotal: number | null;
  /** Most the customer can buy right now (stock and per-line limit). */
  maxQuantity: number;
  issue: { code: CartIssueCode; message: string } | null;
  /** Every colour/size of this product, for "change colour or size". */
  options: ProductColorOption[];
}

export interface ShippingOption {
  code: string;
  name: string;
  description: string | null;
  estimatedDays: string | null;
  /** paise; 0 = free; null = cannot be offered for this order (no rate configured) */
  fee: number | null;
  free: boolean;
  available: boolean;
  message: string | null;
}

export interface CartView {
  /** Guest carts: store this and send it back as X-Cart-Token */
  cartToken: string | null;
  lines: CartLineView[];
  itemCount: number;
  /** All amounts are integer paise and calculated on the server. */
  subtotal: number;
  discount: number;
  coupon: { code: string; description: string | null } | null;
  couponMessage: string | null;
  shippingMethods: ShippingOption[];
  /** The method the shipping/total below were calculated with (null if none can be offered) */
  shippingMethod: string | null;
  shipping: number | null;
  total: number;
  /** false while any line has an issue, the bag is empty, or shipping cannot be calculated */
  canCheckout: boolean;
  blockers: string[];
  freeShippingThreshold: number | null;
}

export interface CheckoutConfig {
  /** false while ordering is switched off (pre-launch / maintenance): no order can be placed. */
  checkoutEnabled: boolean;
  guestCheckout: boolean;
  paymentMethods: { code: string; label: string; enabled: boolean; note: string | null }[];
}

export interface AddressView {
  id: string;
  fullName: string;
  phone: string;
  email: string | null;
  houseNumber: string;
  street: string;
  landmark?: string | null;
  city: string;
  state: string;
  pincode: string;
  country: string;
  addressType?: 'HOME' | 'WORK' | 'OTHER';
  isDefault: boolean;
  createdAt?: string;
}

export interface OrderView {
  /** Internal id, used by the /orders/:id routes. */
  id?: string;
  orderNumber: string;
  status: string;
  placedAt: string;
  email: string;
  phone: string;
  address: Omit<AddressView, 'id' | 'isDefault'>;
  shippingMethod: string | null;
  items: {
    title: string;
    colorName: string | null;
    size: string | null;
    /** the product this line was (null if it has since been removed from the catalogue) */
    productId?: string | null;
    imageUrl: string | null;
    quantity: number;
    unitPrice: number;
    lineTotal: number;
  }[];
  subtotal: number;
  discountTotal: number;
  couponCode: string | null;
  shippingTotal: number;
  taxTotal: number;
  grandTotal: number;
  payment: { method: string | null; status: string } | null;
  note: string | null;
}

// ───────── Admin ─────────

export interface AdminVariantRow {
  id: string;
  color: string | null;
  title: string | null;
  size: string | null;
  sizeNumber: number | null;
  /** null = stock not set */
  quantity: number | null;
  reservedQuantity: number;
}

export interface AdminProduct {
  id: string;
  slug: string;
  name: string;
  status: string;
  regularPrice: number | null;
  salePrice: number | null;
  variants: AdminVariantRow[];
}

/** A row of the admin product list (the original fields plus what the list displays). */
export interface AdminProductListItem extends AdminProduct {
  imageUrl: string | null;
  category: { id: string; name: string } | null;
  collections: { id: string; name: string }[];
  /** active variants only: "out" when none has stock available (on hand minus reserved) */
  stock: { status: 'in' | 'low' | 'out'; available: number };
}

export interface AdminProductList {
  items: AdminProductListItem[];
  total: number;
  page: number;
  pageSize: number;
  /** for the filter tabs: matches for the current search and advanced filters, per tab */
  counts: { all: number; published: number; drafts: number; outOfStock: number };
}

// ───────── Admin product management ─────────

export interface AdminImage {
  id: string;
  url: string;
  altText: string | null;
  sortOrder: number;
  isPrimary: boolean;
}

export interface AdminVariantFull {
  id: string;
  priceOverride: number | null;
  size: string | null;
  sizeNumber: number | null;
  isActive: boolean;
  /** null = stock not set */
  quantity: number | null;
  reservedQuantity: number;
}

export interface AdminColour {
  name: string;
  slug: string;
  title: string | null;
  hex: string | null;
  hexEnd: string | null;
  variants: AdminVariantFull[];
  images: AdminImage[];
}

export interface AdminProductDetail {
  id: string;
  slug: string;
  name: string;
  status: 'DRAFT' | 'ACTIVE' | 'ARCHIVED';
  isFeatured: boolean;
  categoryId: string;
  collectionIds: string[];
  shortDescription: string | null;
  description: string | null;
  fabric: string | null;
  craft: string | null;
  embroidery: string | null;
  neckline: string | null;
  sleeves: string | null;
  silhouette: string | null;
  careInstructions: string | null;
  attributes: { label: string; value: string }[];
  seoTitle: string | null;
  seoDescription: string | null;
  regularPrice: number | null;
  salePrice: number | null;
  colours: AdminColour[];
  /** What is still missing before this product may be published (empty = ready) */
  missing: string[];
  /** Not required to publish, but needed before it can be bought (price, fabric, stock) */
  recommended: string[];
}

export interface AdminLookups {
  categories: { id: string; name: string }[];
  collections: { id: string; name: string; slug: string; isActive: boolean; isFeatured: boolean }[];
  cloudinaryConfigured: boolean;
  /** distinct colours and sizes in use, for the product list filters */
  variantOptions?: { colors: string[]; sizes: string[] };
}

export interface DeliveryCheck {
  pincode: string;
  deliverable: boolean;
  message: string;
  methods: {
    name: string;
    /** paise; null when no rate has been set */
    fee: number | null;
    freeAbove: number | null;
    estimatedDays: string | null;
  }[];
}

// ───────── Order management ─────────

export interface OrderTimelineEntry {
  status: string;
  at: string;
  reason: string | null;
  by: 'CUSTOMER' | 'ADMIN' | 'SYSTEM';
}

export interface ReturnView {
  id: string;
  status: string;
  reason: string;
  details: string | null;
  adminNote: string | null;
  requestedAt: string;
  decidedAt: string | null;
}

export interface RefundView {
  id: string;
  amount: number;
  status: string;
  reason: string | null;
  completedAt: string | null;
  createdAt: string;
}

export interface ShipmentView {
  carrier: string | null;
  trackingNumber: string | null;
  trackingUrl: string | null;
  status: string;
  shippedAt: string | null;
  deliveredAt: string | null;
}

/** What a customer sees for one of their orders. */
export interface OrderDetailView extends OrderView {
  id: string;
  paymentStatus: string;
  cancelReason: string | null;
  deliveredAt: string | null;
  canCancel: boolean;
  canReturn: boolean;
  returnWindowEndsAt: string | null;
  timeline: OrderTimelineEntry[];
  shipment: ShipmentView | null;
  returnRequest: ReturnView | null;
  refunds: RefundView[];
}

export interface OrderSummaryView {
  id: string;
  orderNumber: string;
  status: string;
  paymentStatus: string;
  placedAt: string;
  grandTotal: number;
  itemCount: number;
  firstItem: { title: string; imageUrl: string | null } | null;
}

export interface AdminOrderRow {
  id: string;
  orderNumber: string;
  status: string;
  paymentStatus: string | null;
  paymentMethod: string | null;
  customerName: string;
  email: string;
  phone: string;
  grandTotal: number;
  itemCount: number;
  placedAt: string;
  hasOpenReturn: boolean;
}

export interface AdminOrderNote {
  id: string;
  body: string;
  by: string | null;
  createdAt: string;
}

export interface AdminOrderDetail extends OrderDetailView {
  userId: string | null;
  notes: AdminOrderNote[];
  /** Statuses this order may legally move to next. */
  allowedTransitions: string[];
  inventory: {
    variantId: string | null;
    quantity: number;
    reservation: string | null;
  }[];
}

export interface Paginated<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface QuoteView {
  cart: CartView;
  /** Pieces of the supplied address the server could not accept. */
  addressIssues: string[];
  serviceable: boolean | null;
  serviceMessage: string | null;
}

export interface AccountProfile {
  id: string;
  email: string;
  name: string;
  phone: string | null;
  createdAt: string;
  /** true once the customer has proved they control `email` (via an e-mailed link) */
  emailVerified: boolean;
}

export interface AuthConfig {
  /** false when no e-mail provider is configured: reset links cannot be delivered. */
  passwordResetEmail: boolean;
  /** false when no e-mail provider is configured: verification links cannot be delivered. */
  emailVerification: boolean;
}

/** Result of verifying an e-mail address or of an explicit guest-order sync. */
export interface GuestOrderLinkResult {
  /** guest orders placed with this (verified) address that were just added to the account */
  linkedOrders: number;
}
