import { randomBytes } from 'node:crypto';
import { Injectable, NotFoundException } from '@nestjs/common';
import type { Cart, Prisma } from '@prisma/client';
import { MAX_QUANTITY_PER_LINE } from '@aureva/shared';
import type { CartIssueCode, CartLineView, CartView } from '@aureva/shared';
import { productInclude, slugify, toProductSummary } from '../catalog/catalog.mapper';
import { BusinessError } from '../common/errors';
import { PrismaService } from '../prisma/prisma.service';
import { evaluateCoupon, shippingOptions } from './pricing';

/** Works with the plain client and with an interactive-transaction client. */
export type Db = Prisma.TransactionClient;

export interface Identity {
  userId: string | null;
  cartToken: string | null;
}

export const cartInclude = {
  coupon: true,
  items: {
    orderBy: { createdAt: 'asc' },
    include: {
      variant: { include: { inventory: true, product: { include: productInclude } } },
    },
  },
} satisfies Prisma.CartInclude;
export type CartWithItems = Prisma.CartGetPayload<{ include: typeof cartInclude }>;
type VariantRow = CartWithItems['items'][number]['variant'];

const ISSUE_MESSAGE: Record<CartIssueCode, string> = {
  PRICE_UNSET: 'This piece cannot be ordered yet — pricing has not been announced.',
  STOCK_UNCONFIRMED: 'Availability for this size is being confirmed.',
  OUT_OF_STOCK: 'This size is out of stock.',
  INSUFFICIENT_STOCK: 'Not enough stock for this quantity.',
  UNAVAILABLE: 'This piece is no longer available.',
};

/** Price and stock for one variant, straight from the database. The only source of truth. */
export function variantFacts(v: VariantRow) {
  const product = v.product;
  const active = v.isActive && product.status === 'ACTIVE';
  const regular = v.priceOverride ?? product.basePrice;
  const unitPrice =
    regular === null
      ? null
      : v.priceOverride === null && product.salePrice !== null && product.salePrice < regular
        ? product.salePrice
        : regular;
  const available = v.inventory
    ? Math.max(v.inventory.quantity - v.inventory.reservedQuantity, 0)
    : null;
  return { active, unitPrice, available };
}

/** Why `qty` units of this variant cannot be bought right now (or null if they can). */
export function purchaseIssue(
  v: VariantRow,
  qty: number,
): { code: CartIssueCode; message: string } | null {
  const { active, unitPrice, available } = variantFacts(v);
  const issue = (code: CartIssueCode, message = ISSUE_MESSAGE[code]) => ({ code, message });
  // A variant with no SKU has not been finished in the admin yet.
  if (!active || !v.sku) return issue('UNAVAILABLE');
  if (unitPrice === null) return issue('PRICE_UNSET');
  if (available === null) return issue('STOCK_UNCONFIRMED');
  if (available === 0) return issue('OUT_OF_STOCK');
  if (qty > available) return issue('INSUFFICIENT_STOCK', `Only ${available} available.`);
  return null;
}

@Injectable()
export class CartService {
  constructor(private readonly prisma: PrismaService) {}

  // ───────────── identity ─────────────

  /**
   * Finds (or creates) the caller's active cart. Signed-in customers get one persistent cart; a
   * guest cart presented alongside a login is merged into it, so nothing is lost at sign-in.
   */
  async resolve(id: Identity, create = true): Promise<Cart | null> {
    const guest = id.cartToken
      ? await this.prisma.cart.findFirst({
          where: { sessionId: id.cartToken, status: 'ACTIVE', userId: null },
        })
      : null;

    if (id.userId) {
      const own = await this.prisma.cart.findFirst({
        where: { userId: id.userId, status: 'ACTIVE' },
        orderBy: { updatedAt: 'desc' },
      });
      if (!own) {
        if (guest) {
          // Adopt the guest cart as this customer's cart.
          return this.prisma.cart.update({
            where: { id: guest.id },
            data: { userId: id.userId, sessionId: null },
          });
        }
        return create ? this.prisma.cart.create({ data: { userId: id.userId } }) : null;
      }
      if (guest) await this.mergeInto(own.id, guest.id);
      return own;
    }

    if (guest) return guest;
    if (!create) return null;
    return this.prisma.cart.create({ data: { sessionId: randomBytes(24).toString('hex') } });
  }

  private async mergeInto(targetId: string, sourceId: string) {
    await this.prisma.$transaction(async (tx) => {
      const items = await tx.cartItem.findMany({ where: { cartId: sourceId } });
      for (const it of items) {
        const existing = await tx.cartItem.findUnique({
          where: { cartId_variantId: { cartId: targetId, variantId: it.variantId } },
        });
        if (existing) {
          await tx.cartItem.update({
            where: { id: existing.id },
            data: { quantity: Math.min(existing.quantity + it.quantity, MAX_QUANTITY_PER_LINE) },
          });
        } else {
          await tx.cartItem.create({
            data: { cartId: targetId, variantId: it.variantId, quantity: it.quantity },
          });
        }
      }
      await tx.cart.update({
        where: { id: sourceId },
        data: { status: 'CONVERTED', sessionId: null },
      });
      await tx.cart.update({ where: { id: targetId }, data: { updatedAt: new Date() } });
    });
  }

  // ───────────── operations ─────────────

  async view(id: Identity, method?: string): Promise<CartView> {
    const cart = await this.resolve(id);
    return this.viewFor(this.prisma, cart!, id, method);
  }

  async add(id: Identity, variantId: string, quantity: number, method?: string): Promise<CartView> {
    const cart = (await this.resolve(id))!;
    const variant = await this.loadVariant(this.prisma, variantId);
    const existing = await this.prisma.cartItem.findUnique({
      where: { cartId_variantId: { cartId: cart.id, variantId } },
    });
    const wanted = (existing?.quantity ?? 0) + quantity;
    if (wanted > MAX_QUANTITY_PER_LINE) {
      throw new BusinessError(
        'QUANTITY_LIMIT',
        `You can order at most ${MAX_QUANTITY_PER_LINE} of one item.`,
      );
    }
    this.assertPurchasable(variant, wanted);

    await this.prisma.cartItem.upsert({
      where: { cartId_variantId: { cartId: cart.id, variantId } },
      update: { quantity: wanted },
      create: { cartId: cart.id, variantId, quantity },
    });
    return this.afterChange(cart, id, method);
  }

  async update(
    id: Identity,
    itemId: string,
    patch: { quantity?: number; variantId?: string },
    method?: string,
  ): Promise<CartView> {
    const cart = (await this.resolve(id))!;
    const item = await this.prisma.cartItem.findFirst({
      where: { id: itemId, cartId: cart.id },
      include: { variant: { select: { productId: true } } },
    });
    if (!item) throw new NotFoundException('Item not found in your bag');

    let variantId = item.variantId;
    let quantity = patch.quantity ?? item.quantity;

    if (patch.variantId && patch.variantId !== item.variantId) {
      // Change colour / size: only to another variant of the same product.
      const target = await this.loadVariant(this.prisma, patch.variantId);
      if (target.productId !== item.variant.productId) {
        throw new BusinessError('INVALID_VARIANT', 'That option belongs to a different product.');
      }
      variantId = target.id;
    }
    const variant = await this.loadVariant(this.prisma, variantId);
    this.assertPurchasable(variant, quantity);

    await this.prisma.$transaction(async (tx) => {
      const clash =
        variantId !== item.variantId
          ? await tx.cartItem.findUnique({
              where: { cartId_variantId: { cartId: cart.id, variantId } },
            })
          : null;
      if (clash) {
        // Switching onto a variant that is already in the bag: merge the two lines.
        quantity = Math.min(clash.quantity + quantity, MAX_QUANTITY_PER_LINE);
        this.assertPurchasable(variant, quantity);
        await tx.cartItem.update({ where: { id: clash.id }, data: { quantity } });
        await tx.cartItem.delete({ where: { id: item.id } });
      } else {
        await tx.cartItem.update({ where: { id: item.id }, data: { variantId, quantity } });
      }
    });
    return this.afterChange(cart, id, method);
  }

  async remove(id: Identity, itemId: string, method?: string): Promise<CartView> {
    const cart = (await this.resolve(id))!;
    await this.prisma.cartItem.deleteMany({ where: { id: itemId, cartId: cart.id } });
    return this.afterChange(cart, id, method);
  }

  async applyCoupon(id: Identity, rawCode: string, method?: string): Promise<CartView> {
    const cart = (await this.resolve(id))!;
    const coupon = await this.prisma.coupon.findUnique({
      where: { code: rawCode.trim().toUpperCase() },
    });
    if (!coupon)
      throw new BusinessError('COUPON_INVALID', 'That coupon code is not valid.', undefined, 422);

    const view = await this.viewFor(this.prisma, cart, id, method);
    const uses = await this.customerUses(this.prisma, coupon.id, id.userId, null);
    const check = evaluateCoupon(coupon, view.subtotal, uses);
    if (check.error) throw new BusinessError('COUPON_INVALID', check.error, undefined, 422);

    await this.prisma.cart.update({ where: { id: cart.id }, data: { couponId: coupon.id } });
    return this.afterChange(cart, id, method);
  }

  async removeCoupon(id: Identity, method?: string): Promise<CartView> {
    const cart = (await this.resolve(id))!;
    await this.prisma.cart.update({ where: { id: cart.id }, data: { couponId: null } });
    return this.afterChange(cart, id, method);
  }

  // ───────────── helpers ─────────────

  private async afterChange(cart: Cart, id: Identity, method?: string): Promise<CartView> {
    await this.prisma.cart.update({ where: { id: cart.id }, data: { updatedAt: new Date() } });
    return this.viewFor(this.prisma, cart, id, method);
  }

  private async loadVariant(db: Db, variantId: string): Promise<VariantRow> {
    const v = await db.productVariant.findUnique({
      where: { id: variantId },
      include: { inventory: true, product: { include: productInclude } },
    });
    if (!v) throw new NotFoundException('That product option does not exist');
    return v;
  }

  private assertPurchasable(v: VariantRow, qty: number) {
    const issue = purchaseIssue(v, qty);
    if (issue) throw new BusinessError(issue.code, issue.message);
  }

  /** Redemptions of this coupon not yet given back (cancelled orders release theirs). */
  async customerUses(
    db: Db,
    couponId: string,
    userId: string | null,
    email: string | null,
  ): Promise<number | null> {
    if (!userId && !email) return null;
    return db.couponUsage.count({
      where: {
        couponId,
        releasedAt: null,
        ...(userId ? { userId } : { email: email!.toLowerCase() }),
      },
    });
  }

  async loadCart(db: Db, cartId: string): Promise<CartWithItems> {
    return db.cart.findUniqueOrThrow({ where: { id: cartId }, include: cartInclude });
  }

  /**
   * Builds the full, server-priced view of a cart. Every amount a customer sees (and every amount
   * an order is created from) comes from here - the client never supplies prices or totals.
   */
  async viewFor(
    db: Db,
    cart: Cart,
    id: Identity,
    method?: string,
    guestEmail: string | null = null,
  ): Promise<CartView> {
    const full = await this.loadCart(db, cart.id);
    const methods = await db.shippingMethod.findMany({
      where: { isActive: true },
      orderBy: { sortOrder: 'asc' },
    });

    const lines: CartLineView[] = full.items.map((item) => {
      const v = item.variant;
      const facts = variantFacts(v);
      const summary = toProductSummary(v.product);
      const colorSlug = slugify(v.color ?? '');
      const option = summary.colors.find((c) => c.slug === colorSlug);
      const issue = purchaseIssue(v, item.quantity);
      return {
        id: item.id,
        variantId: v.id,
        sku: v.sku ?? '',
        productSlug: v.product.slug,
        productName: v.product.name,
        title: v.title ?? v.product.name,
        colorSlug,
        colorName: v.color ?? '',
        size: v.size ?? '',
        sizeNumber: v.sizeNumber,
        imageUrl: option?.imageUrl ?? '',
        quantity: item.quantity,
        unitPrice: facts.unitPrice,
        lineTotal: facts.unitPrice === null ? null : facts.unitPrice * item.quantity,
        maxQuantity: Math.min(MAX_QUANTITY_PER_LINE, facts.available ?? 0),
        issue,
        options: summary.colors,
      };
    });

    const subtotal = lines.reduce((n, l) => n + (l.lineTotal ?? 0), 0);

    let discount = 0;
    let couponMessage: string | null = null;
    let couponInvalid = false;
    if (full.coupon) {
      const uses = await this.customerUses(db, full.coupon.id, id.userId, guestEmail);
      const check = evaluateCoupon(full.coupon, subtotal, uses);
      discount = check.discount;
      couponMessage = check.error;
      couponInvalid = check.error !== null;
    }

    const payable = subtotal - discount;
    const options = shippingOptions(methods, payable);
    const chosen =
      options.find((o) => o.code === method && o.available) ??
      options.find((o) => o.available) ??
      null;
    const shipping = chosen ? chosen.fee : null;
    const thresholds = methods.map((m) => m.freeAboveAmount).filter((n): n is number => n !== null);

    const blockers: string[] = [];
    if (lines.length === 0) blockers.push('Your bag is empty.');
    for (const l of lines) {
      if (l.issue) blockers.push(`${l.title} (${l.size}): ${l.issue.message}`);
    }
    if (couponInvalid && couponMessage)
      blockers.push(`Coupon ${full.coupon!.code}: ${couponMessage}`);
    if (lines.length > 0 && !chosen) {
      blockers.push('Shipping cannot be calculated yet because a shipping rate has not been set.');
    }

    return {
      cartToken: cart.sessionId,
      lines,
      itemCount: lines.reduce((n, l) => n + l.quantity, 0),
      subtotal,
      discount,
      coupon: full.coupon ? { code: full.coupon.code, description: full.coupon.description } : null,
      couponMessage,
      shippingMethods: options,
      shippingMethod: chosen?.code ?? null,
      shipping,
      total: payable + (shipping ?? 0),
      canCheckout: blockers.length === 0,
      blockers,
      freeShippingThreshold: thresholds.length ? Math.min(...thresholds) : null,
    };
  }
}
