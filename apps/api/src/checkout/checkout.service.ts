import { randomBytes } from 'node:crypto';
import { HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import { variantReference } from '../common/variant-reference';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import type { Address, Order, OrderItem, Payment } from '@prisma/client';
import type {
  AddressView,
  CheckoutConfig,
  OrderView,
  PlaceOrderInput,
  QuoteInput,
  QuoteView,
} from '@aureva/shared';
import { evaluateCoupon } from '../cart/pricing';
import { CartService } from '../cart/cart.service';
import type { Identity } from '../cart/cart.service';
import { BusinessError } from '../common/errors';
import type { Env } from '../config/env';
import { PrismaService } from '../prisma/prisma.service';
import {
  DeliveryRulesService,
  NOT_SERVICEABLE_MESSAGE,
  servesPincode,
} from '../delivery/delivery-rules.service';
import { InventoryService } from '../orders/inventory.service';
import { OrdersService } from '../orders/orders.service';

export const toAddressView = (a: Address): AddressView => ({
  id: a.id,
  fullName: a.fullName,
  phone: a.phone,
  email: a.email,
  houseNumber: a.houseNumber,
  street: a.street,
  landmark: a.landmark,
  city: a.city,
  state: a.state,
  pincode: a.pincode,
  country: a.country,
  addressType: a.addressType,
  isDefault: a.isDefault,
  createdAt: a.createdAt.toISOString(),
});

type OrderFull = Order & { items: OrderItem[]; payments: Payment[]; shippingAddress: Address };

export function toOrderView(o: OrderFull): OrderView {
  const a = o.shippingAddress;
  const address = {
    fullName: a.fullName,
    phone: a.phone,
    email: a.email,
    houseNumber: a.houseNumber,
    street: a.street,
    landmark: a.landmark,
    city: a.city,
    state: a.state,
    pincode: a.pincode,
    country: a.country,
  };
  const pay = o.payments[0];
  return {
    id: o.id,
    orderNumber: o.orderNumber,
    status: o.status,
    placedAt: o.placedAt.toISOString(),
    email: o.email,
    phone: o.phone,
    address,
    shippingMethod: o.shippingMethodName,
    items: o.items.map((i) => ({
      title: i.productName,
      colorName: i.color,
      size: i.size,
      imageUrl: i.imageUrl,
      quantity: i.quantity,
      unitPrice: i.unitPrice,
      lineTotal: i.lineTotal,
    })),
    subtotal: o.subtotal,
    discountTotal: o.discountTotal,
    couponCode: o.couponCode,
    shippingTotal: o.shippingTotal,
    taxTotal: o.taxTotal,
    grandTotal: o.grandTotal,
    payment: pay ? { method: pay.method, status: pay.status } : null,
    note: o.customerNote,
  };
}

export const orderInclude = {
  items: { orderBy: { createdAt: 'asc' } },
  payments: true,
  shippingAddress: true,
} satisfies Prisma.OrderInclude;

@Injectable()
export class CheckoutService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cart: CartService,
    private readonly config: ConfigService<Env, true>,
    private readonly inventory: InventoryService,
    private readonly orders: OrdersService,
    private readonly delivery: DeliveryRulesService,
  ) {}

  get guestCheckout(): boolean {
    return this.config.get('GUEST_CHECKOUT_ENABLED', { infer: true }) === 'true';
  }

  /** CHECKOUT_ENABLED=false keeps the shop browsable but refuses every new order. */
  get checkoutEnabled(): boolean {
    return this.config.get('CHECKOUT_ENABLED', { infer: true }) === 'true';
  }

  async getConfig(): Promise<CheckoutConfig> {
    const { codEnabled } = await this.delivery.get();
    return {
      checkoutEnabled: this.checkoutEnabled,
      guestCheckout: this.guestCheckout,
      paymentMethods: [
        {
          code: 'COD',
          label: 'Cash on delivery',
          enabled: codEnabled,
          note: codEnabled
            ? 'Pay when your order arrives.'
            : 'Cash on delivery is paused for the moment.',
        },
        {
          code: 'ONLINE',
          label: 'UPI, cards and net banking',
          enabled: false,
          note: 'Online payments are not available yet.',
        },
      ],
    };
  }

  /**
   * Turns the caller's bag into an order. Everything that matters is decided here on the server:
   * prices, discount, shipping and stock are recomputed inside the transaction, and the request
   * body carries no amounts at all.
   */
  async placeOrder(
    id: Identity,
    input: PlaceOrderInput,
  ): Promise<{ orderNumber: string; accessToken: string }> {
    if (!this.checkoutEnabled) {
      throw new BusinessError(
        'CHECKOUT_DISABLED',
        'Online ordering is not open yet. Your bag has been saved.',
        undefined,
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    if (!this.guestCheckout && !id.userId) {
      throw new BusinessError(
        'LOGIN_REQUIRED',
        'Please sign in to check out.',
        undefined,
        HttpStatus.UNAUTHORIZED,
      );
    }

    // Retry / double-click safety: the same key always yields the same order.
    const prior = await this.findByKey(input.idempotencyKey, id);
    if (prior) return prior;

    const rules = await this.delivery.get();
    // Cash on delivery is the only payment method, so switching it off pauses new orders.
    if (!rules.codEnabled) {
      throw new BusinessError('COD_UNAVAILABLE', 'Cash on delivery is paused for the moment.');
    }

    const cart = await this.cart.resolve(id, false);
    if (!cart) throw new BusinessError('CART_EMPTY', 'Your bag is empty.');

    const email = input.contact.email.toLowerCase();
    const address = await this.resolveAddress(id, input, email);
    if (!servesPincode(rules, address.pincode)) {
      throw new BusinessError('PIN_NOT_SERVICEABLE', NOT_SERVICEABLE_MESSAGE);
    }

    try {
      return await this.prisma.$transaction(
        async (tx) => {
          const view = await this.cart.viewFor(tx, cart, id, input.shippingMethod, email);
          if (!view.canCheckout) {
            // Report a coupon problem as such when it is the only thing wrong with the bag.
            const onlyCoupon =
              !!view.couponMessage && view.lines.length > 0 && view.lines.every((l) => !l.issue);
            throw new BusinessError(
              onlyCoupon ? 'COUPON_INVALID' : 'CART_INVALID',
              onlyCoupon ? view.couponMessage! : (view.blockers[0] ?? 'Your bag has changed.'),
            );
          }
          if (view.shippingMethod !== input.shippingMethod) {
            throw new BusinessError(
              'SHIPPING_UNAVAILABLE',
              'That delivery method is not available for this order.',
            );
          }
          const method = view.shippingMethods.find((m) => m.code === view.shippingMethod)!;

          // 1. Coupon: re-validate against fresh data, then claim one use atomically.
          let couponId: string | null = null;
          if (view.coupon) {
            const coupon = await tx.coupon.findUniqueOrThrow({ where: { code: view.coupon.code } });
            if (coupon.perUserLimit !== null) {
              // Serialise redemptions of this coupon by this customer (account, or e-mail for
              // guests) so simultaneous orders cannot all pass the per-customer limit check.
              const who = id.userId ? `u:${id.userId}` : `e:${email}`;
              await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${`coupon:${coupon.id}:${who}`}))`;
            }
            const uses = await this.cart.customerUses(tx, coupon.id, id.userId, email);
            const check = evaluateCoupon(coupon, view.subtotal, uses);
            if (check.error) throw new BusinessError('COUPON_INVALID', check.error);
            const claimed = await tx.$executeRaw`
              UPDATE coupons SET "usedCount" = "usedCount" + 1
              WHERE id = ${coupon.id} AND "isActive" = true
                AND ("usageLimit" IS NULL OR "usedCount" < "usageLimit")`;
            if (claimed !== 1)
              throw new BusinessError('COUPON_INVALID', 'This coupon has reached its usage limit.');
            couponId = coupon.id;
          }

          // 2. Stock is committed after the order row exists (below): one conditional UPDATE per
          //    line, each leaving a ledger row and a reservation. If another order took the stock
          //    first, zero rows match and the whole transaction rolls back.
          const lines = [...view.lines].sort((a, b) => a.variantId.localeCompare(b.variantId));

          // 3. Order number from a database sequence: unique, race-free.
          const seq = await tx.$queryRaw<{ n: bigint }[]>`SELECT nextval('order_number_seq') AS n`;
          const orderNumber = `AA-${new Date().getFullYear()}-${String(seq[0]!.n).padStart(6, '0')}`;

          // 4. The order keeps its own immutable copy of the address.
          const shippingAddress = await tx.address.create({ data: { ...address, userId: null } });
          const order = await tx.order.create({
            data: {
              orderNumber,
              userId: id.userId,
              email,
              phone: input.contact.phone,
              status: 'CONFIRMED', // cash on delivery: stock is committed, payment is collected on delivery
              subtotal: view.subtotal,
              discountTotal: view.discount,
              shippingTotal: view.shipping ?? 0,
              taxTotal: 0,
              grandTotal: view.total,
              couponId,
              couponCode: view.coupon?.code ?? null,
              shippingMethodCode: method.code,
              shippingMethodName: method.name,
              shippingAddressId: shippingAddress.id,
              customerNote: input.note ?? null,
              idempotencyKey: input.idempotencyKey,
              // Bearer secret for the guest's order link: 256 bits from the OS CSPRNG (the column's
              // cuid() default is time-based and far too guessable for this purpose).
              accessToken: randomBytes(32).toString('base64url'),
              items: {
                create: lines.map((l) => ({
                  variantId: l.variantId,
                  productName: l.title,
                  sku: variantReference(l.variantId),
                  size: l.size,
                  color: l.colorName,
                  imageUrl: l.imageUrl,
                  unitPrice: l.unitPrice!,
                  quantity: l.quantity,
                  lineTotal: l.lineTotal!,
                })),
              },
              payments: {
                create: { provider: 'cod', method: 'COD', status: 'PENDING', amount: view.total },
              },
            },
            select: {
              id: true,
              orderNumber: true,
              accessToken: true,
              userId: true,
              email: true,
              grandTotal: true,
            },
          });

          await this.inventory.sell(
            tx,
            order.id,
            lines.map((l) => ({
              variantId: l.variantId,
              quantity: l.quantity,
              title: l.title,
              size: l.size,
            })),
            { type: id.userId ? 'CUSTOMER' : 'SYSTEM', id: id.userId },
          );
          await this.orders.recordPlaced(
            tx,
            order,
            'CONFIRMED',
            couponId ? { id: couponId, discount: view.discount } : null,
            {
              customerName: address.fullName,
              grandTotal: view.total,
              paymentMethod: 'Cash on delivery',
              items: lines.map((l) => ({
                name: l.title,
                detail: [l.colorName, l.size].filter(Boolean).join(' · '),
                quantity: l.quantity,
                lineTotal: l.lineTotal!,
              })),
            },
          );

          if (input.saveAddress && id.userId) {
            // Serialise with the account page's address writes, and never let a full address
            // book (or a race on the default flag) fail the order itself.
            await tx.$queryRaw`SELECT id FROM users WHERE id = ${id.userId} FOR UPDATE`;
            const hasAny = await tx.address.count({ where: { userId: id.userId } });
            if (hasAny < 15) {
              await tx.address.create({
                data: { ...address, userId: id.userId, isDefault: hasAny === 0 },
              });
            }
          }
          await tx.cart.update({
            where: { id: cart.id },
            data: { status: 'CONVERTED', sessionId: null },
          });
          return { orderNumber: order.orderNumber, accessToken: order.accessToken };
        },
        { timeout: 15_000 },
      );
    } catch (err) {
      // Double submit raced past the pre-check: the unique key rejected the second order.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const again = await this.findByKey(input.idempotencyKey, id);
        if (again) return again;
      }
      if (
        err instanceof BusinessError &&
        ['STOCK_CHANGED', 'CART_INVALID', 'COUPON_INVALID', 'SHIPPING_UNAVAILABLE'].includes(
          err.code,
        )
      ) {
        // Show the customer the bag as it is now, so they can fix it and retry.
        const fresh = await this.cart.view(id, input.shippingMethod);
        throw new BusinessError(
          err.code,
          (err.getResponse() as { message: string }).message,
          fresh,
        );
      }
      throw err;
    }
  }

  private async findByKey(key: string, id: Identity) {
    const o = await this.prisma.order.findUnique({
      where: { idempotencyKey: key },
      select: { orderNumber: true, accessToken: true, userId: true },
    });
    if (!o) return null;
    if (o.userId && o.userId !== id.userId) return null;
    return { orderNumber: o.orderNumber, accessToken: o.accessToken };
  }

  private async resolveAddress(id: Identity, input: PlaceOrderInput, email: string) {
    if (input.addressId) {
      if (!id.userId)
        throw new BusinessError(
          'LOGIN_REQUIRED',
          'Sign in to use a saved address.',
          undefined,
          401,
        );
      const saved = await this.prisma.address.findFirst({
        where: { id: input.addressId, userId: id.userId },
      });
      if (!saved) throw new NotFoundException('Saved address not found');
      return {
        fullName: saved.fullName,
        phone: saved.phone,
        email: saved.email ?? email,
        houseNumber: saved.houseNumber,
        street: saved.street,
        landmark: saved.landmark ?? undefined,
        addressType: saved.addressType,
        city: saved.city,
        state: saved.state,
        pincode: saved.pincode,
        country: saved.country,
      };
    }
    const a = input.address!;
    // A delivery address needs no e-mail of its own: fall back to the order's contact e-mail.
    return { ...a, email: (a.email ?? email).toLowerCase() };
  }

  /** Server-priced totals for the bag, plus a check of the address the customer picked. */
  async quote(id: Identity, input: QuoteInput): Promise<QuoteView> {
    const cart = await this.cart.view(id, input.shippingMethod);
    const addressIssues: string[] = [];
    let pincode: string | null = input.address?.pincode ?? null;
    if (input.addressId) {
      if (!id.userId) {
        addressIssues.push('Sign in to use a saved address.');
      } else {
        const saved = await this.prisma.address.findFirst({
          where: { id: input.addressId, userId: id.userId },
          select: { pincode: true },
        });
        if (saved) pincode = saved.pincode;
        else addressIssues.push('That saved address could not be found.');
      }
    }
    // Courier-level serviceability is not integrated, so the admin's PIN rules decide and the
    // customer is told coverage is confirmed before dispatch rather than being promised a date.
    const serviceable =
      pincode && addressIssues.length === 0 ? await this.delivery.serves(pincode) : null;
    if (serviceable === false) addressIssues.push(NOT_SERVICEABLE_MESSAGE);
    return {
      cart,
      addressIssues,
      serviceable,
      serviceMessage: serviceable
        ? 'We deliver to this area. Courier coverage is confirmed before your order is dispatched.'
        : null,
    };
  }

  /** Dry run of placing the order: lists every reason it would currently be refused. */
  async validate(id: Identity, input: QuoteInput) {
    const quote = await this.quote(id, input);
    const issues = [...quote.cart.blockers, ...quote.addressIssues];
    if (!this.guestCheckout && !id.userId) issues.push('Please sign in to check out.');
    if (!input.address && !input.addressId) issues.push('Provide a delivery address.');
    return { valid: issues.length === 0, issues, quote };
  }

  async listOrders(userId: string): Promise<OrderView[]> {
    const rows = await this.prisma.order.findMany({
      where: { userId },
      orderBy: { placedAt: 'desc' },
      take: 50,
      include: orderInclude,
    });
    return rows.map(toOrderView);
  }
}
