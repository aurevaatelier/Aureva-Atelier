import type { ProductColorOption, ProductSummary, SizeOption, StockStatus } from '@aureva/shared';

/** The price a customer pays, or null when no price has been set yet. */
export function effectivePrice(
  p: Pick<ProductSummary, 'regularPrice' | 'salePrice'>,
): number | null {
  if (p.regularPrice === null) return null;
  return p.salePrice !== null && p.salePrice < p.regularPrice ? p.salePrice : p.regularPrice;
}

export function isPurchasableStock(stock: StockStatus): boolean {
  return stock === 'IN_STOCK' || stock === 'LOW_STOCK';
}

export function stockLabel(size: SizeOption | undefined): string {
  if (!size) return 'Select a size';
  switch (size.stock) {
    case 'IN_STOCK':
      return 'In stock';
    case 'LOW_STOCK':
      return `Only ${size.available} left`;
    case 'OUT_OF_STOCK':
      return 'Out of stock';
    default:
      return 'Stock to be confirmed';
  }
}

/** Sizes the customer can pick for a colour (offered by the atelier in that colour). */
export const pickableSize = (s: SizeOption) => s.offered && s.stock !== 'OUT_OF_STOCK';

/** CSS swatch for a colourway: a gradient for ombré, flat otherwise. */
export function swatchBackground(c: Pick<ProductColorOption, 'hex' | 'hexEnd'>): string {
  return c.hexEnd ? `linear-gradient(160deg, ${c.hex}, ${c.hexEnd})` : c.hex;
}

/** One entry per colourway across products - the unit shown on listing cards. */
export function colorways(products: ProductSummary[]) {
  return products.flatMap((product) => product.colors.map((color) => ({ product, color })));
}

export const productHref = (slug: string, colorSlug?: string) =>
  `/products/${slug}${colorSlug ? `?color=${colorSlug}` : ''}`;

/** "1499" or "1,499.50" (rupees) -> integer paise, without float arithmetic. null if invalid/empty. */
export function rupeesToPaise(input: string): number | null | 'invalid' {
  const v = input.replace(/[,\s₹]/g, '');
  if (v === '') return null;
  const m = /^(\d{1,7})(?:\.(\d{1,2}))?$/.exec(v);
  if (!m) return 'invalid';
  return Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0') || '0');
}

export const paiseToRupees = (paise: number | null): string =>
  paise === null ? '' : (paise / 100).toFixed(paise % 100 === 0 ? 0 : 2);

export type Availability = 'IN_STOCK' | 'LOW_STOCK' | 'SOLD_OUT' | 'UNCONFIRMED';

/** Availability of one colourway, derived from the stock of the sizes it is made in. */
export function availabilityOf(color: Pick<ProductColorOption, 'sizes'>): Availability {
  const offered = color.sizes.filter((s) => s.offered);
  if (offered.some((s) => s.stock === 'IN_STOCK')) return 'IN_STOCK';
  if (offered.some((s) => s.stock === 'LOW_STOCK')) return 'LOW_STOCK';
  if (offered.length > 0 && offered.every((s) => s.stock === 'OUT_OF_STOCK')) return 'SOLD_OUT';
  return 'UNCONFIRMED';
}

export const AVAILABILITY_LABEL: Record<Availability, string> = {
  IN_STOCK: 'In stock',
  LOW_STOCK: 'Low stock',
  SOLD_OUT: 'Sold out',
  UNCONFIRMED: 'Availability to be confirmed',
};
