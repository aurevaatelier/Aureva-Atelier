import type { Coupon, ShippingMethod } from '@prisma/client';
import type { ShippingOption } from '@aureva/shared';

/** All money below is integer paise. */

export interface CouponCheck {
  discount: number;
  error: string | null;
}

const inr = (paise: number) =>
  `₹${(paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

/**
 * Decides whether a coupon applies to a given merchandise subtotal and how much it takes off.
 * Pure function: callers pass in how many times this customer already used it.
 */
export function evaluateCoupon(
  coupon: Coupon,
  subtotal: number,
  customerUses: number | null,
  now = new Date(),
): CouponCheck {
  const fail = (error: string): CouponCheck => ({ discount: 0, error });
  if (!coupon.isActive) return fail('This coupon is no longer active.');
  if (coupon.startsAt && coupon.startsAt > now) return fail('This coupon is not active yet.');
  if (coupon.expiresAt && coupon.expiresAt <= now) return fail('This coupon has expired.');
  if (coupon.usageLimit !== null && coupon.usedCount >= coupon.usageLimit) {
    return fail('This coupon has reached its usage limit.');
  }
  if (coupon.minOrderAmount !== null && subtotal < coupon.minOrderAmount) {
    return fail(`Add ${inr(coupon.minOrderAmount - subtotal)} more to use this coupon.`);
  }
  if (
    coupon.perUserLimit !== null &&
    customerUses !== null &&
    customerUses >= coupon.perUserLimit
  ) {
    return fail('You have already used this coupon the maximum number of times.');
  }

  let discount =
    coupon.discountType === 'PERCENTAGE'
      ? Math.floor((subtotal * coupon.discountValue) / 100)
      : coupon.discountValue;
  if (coupon.discountType === 'PERCENTAGE' && coupon.maxDiscount !== null) {
    discount = Math.min(discount, coupon.maxDiscount);
  }
  // A coupon can never push the merchandise total below zero.
  discount = Math.max(0, Math.min(discount, subtotal));
  return { discount, error: null };
}

export function describeDays(m: Pick<ShippingMethod, 'estimatedDaysMin' | 'estimatedDaysMax'>) {
  const { estimatedDaysMin: a, estimatedDaysMax: b } = m;
  if (a === null && b === null) return null;
  if (a !== null && b !== null) return a === b ? `${a} days` : `${a}–${b} days`;
  return `${a ?? b} days`;
}

/**
 * Shipping options for an order worth `payable` (merchandise after discount). A method whose
 * free-shipping threshold is met is free; otherwise it needs a configured fee. A method with no
 * fee set cannot be offered below its threshold - a rate is never guessed.
 */
export function shippingOptions(methods: ShippingMethod[], payable: number): ShippingOption[] {
  return methods.map((m) => {
    const free = m.freeAboveAmount !== null && payable > 0 && payable >= m.freeAboveAmount;
    const fee = free ? 0 : m.fee;
    return {
      code: m.code,
      name: m.name,
      description: m.description,
      estimatedDays: describeDays(m),
      fee,
      free,
      available: fee !== null,
      message:
        fee === null
          ? 'Not available for this order yet — the shipping rate has not been set.'
          : free
            ? 'Free shipping'
            : null,
    };
  });
}
