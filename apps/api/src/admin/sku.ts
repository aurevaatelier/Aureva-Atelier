import { BusinessError } from '../common/errors';

export const COLOUR_CODES: Record<string, string> = {
  'powder blue': 'PB',
  'dark blue': 'DB',
  'light blue': 'LB',
  pink: 'PK',
  yellow: 'YL',
  'lemon yellow': 'LY',
  white: 'WH',
  black: 'BK',
  red: 'RD',
  green: 'GR',
  beige: 'BG',
  maroon: 'MR',
  lavender: 'LV',
};

export function suggestProductCode(name: string): string {
  const words = name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').match(/[A-Za-z0-9]+/g) ?? [];
  return (words[0] ?? 'PRODUCT').toUpperCase().slice(0, 24);
}

export function suggestColourCode(name: string): string {
  return COLOUR_CODES[name.trim().toLowerCase()] ?? name.normalize('NFKD').replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 8);
}

export function normalizeSku(value: string): string {
  const sku = value.trim().toUpperCase();
  if (sku.length < 2 || sku.length > 64 || !/^[A-Z0-9-]+$/.test(sku)) {
    throw new BusinessError('SKU_INVALID', 'SKU must contain 2 to 64 uppercase letters, numbers or hyphens.', undefined, 422);
  }
  return sku;
}

export function generateUniqueSku(base: string, used: Set<string>): string {
  let candidate = normalizeSku(base);
  if (!used.has(candidate)) {
    used.add(candidate);
    return candidate;
  }
  for (let suffix = 2; ; suffix++) {
    const tail = `-${suffix}`;
    candidate = `${base.slice(0, 64 - tail.length)}${tail}`;
    if (!used.has(candidate)) {
      used.add(candidate);
      return candidate;
    }
  }
}

export function autoSku(productCode: string, colourCode: string, size: string): string {
  return normalizeSku(`AUR-${productCode}-${colourCode}-${size}`);
}
