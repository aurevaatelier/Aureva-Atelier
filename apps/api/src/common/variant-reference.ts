/**
 * Backend-managed, stable internal reference for a variant (order-item snapshot, courier or
 * other external integrations that insist on a stock-keeping reference). It is derived from the
 * immutable variant id, so nobody ever enters, edits or sees it as a "SKU".
 */
export const variantReference = (variantId: string): string => `AA-${variantId}`;
