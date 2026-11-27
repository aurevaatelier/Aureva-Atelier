import { Injectable } from '@nestjs/common';
import type { InventoryTxType } from '@prisma/client';
import type { Db } from '../cart/cart.service';
import { BusinessError } from '../common/errors';

export interface Actor {
  type: 'CUSTOMER' | 'ADMIN' | 'SYSTEM';
  id?: string | null;
}

export interface StockLine {
  variantId: string;
  quantity: number;
  title?: string;
  size?: string;
}

const unavailable = (l: StockLine) =>
  new BusinessError(
    'STOCK_CHANGED',
    `${l.title ?? 'An item'}${l.size ? ` (size ${l.size})` : ''} is no longer available in the quantity you chose.`,
  );

/**
 * Every change to stock goes through here, inside the caller's transaction, and leaves a row in
 * the inventory ledger. Stock is only ever moved with atomic conditional UPDATEs, so two buyers
 * can never both take the last unit.
 */
@Injectable()
export class InventoryService {
  /**
   * Commits stock to an order (cash on delivery: the goods are as good as sold). Lines are locked
   * in a fixed order so concurrent orders cannot deadlock. Throws STOCK_CHANGED if any line can no
   * longer be fulfilled; the surrounding transaction then rolls everything back.
   */
  async sell(tx: Db, orderId: string, lines: StockLine[], actor: Actor): Promise<void> {
    const ordered = [...lines].sort((a, b) => a.variantId.localeCompare(b.variantId));
    for (const l of ordered) {
      const rows = await tx.$queryRaw<{ quantity: number }[]>`
        UPDATE inventory SET quantity = quantity - ${l.quantity}
        WHERE "variantId" = ${l.variantId} AND quantity - "reservedQuantity" >= ${l.quantity}
        RETURNING quantity`;
      if (rows.length !== 1) throw unavailable(l);
      await tx.inventoryReservation.create({
        data: { orderId, variantId: l.variantId, quantity: l.quantity, status: 'COMMITTED' },
      });
      await this.ledger(tx, l.variantId, orderId, 'SALE', -l.quantity, rows[0]!.quantity, actor);
    }
  }

  /**
   * Holds stock for an order whose payment is in flight (online payments). The hold expires at
   * `expiresAt`; the maintenance sweep then releases it.
   */
  async reserve(
    tx: Db,
    orderId: string,
    lines: StockLine[],
    expiresAt: Date,
    actor: Actor,
  ): Promise<void> {
    const ordered = [...lines].sort((a, b) => a.variantId.localeCompare(b.variantId));
    for (const l of ordered) {
      const rows = await tx.$queryRaw<{ quantity: number }[]>`
        UPDATE inventory SET "reservedQuantity" = "reservedQuantity" + ${l.quantity}
        WHERE "variantId" = ${l.variantId} AND quantity - "reservedQuantity" >= ${l.quantity}
        RETURNING quantity`;
      if (rows.length !== 1) throw unavailable(l);
      await tx.inventoryReservation.create({
        data: { orderId, variantId: l.variantId, quantity: l.quantity, status: 'HELD', expiresAt },
      });
      await this.ledger(
        tx,
        l.variantId,
        orderId,
        'RESERVE',
        0,
        rows[0]!.quantity,
        actor,
        `held ${l.quantity}`,
      );
    }
  }

  /** Turns a hold into a sale once payment is confirmed. */
  async commitHeld(tx: Db, orderId: string, actor: Actor): Promise<void> {
    const held = await tx.inventoryReservation.findMany({ where: { orderId, status: 'HELD' } });
    for (const r of held) {
      const rows = await tx.$queryRaw<{ quantity: number }[]>`
        UPDATE inventory
        SET quantity = quantity - ${r.quantity}, "reservedQuantity" = "reservedQuantity" - ${r.quantity}
        WHERE "variantId" = ${r.variantId} AND "reservedQuantity" >= ${r.quantity}
        RETURNING quantity`;
      if (rows.length !== 1) throw new BusinessError('STOCK_CHANGED', 'Reserved stock is missing.');
      await tx.inventoryReservation.update({ where: { id: r.id }, data: { status: 'COMMITTED' } });
      await this.ledger(tx, r.variantId, orderId, 'SALE', -r.quantity, rows[0]!.quantity, actor);
    }
  }

  /**
   * Gives an order's stock back after a cancellation (or a return). Idempotent: reservations that
   * are already RELEASED are skipped, so a repeated call can never restock twice.
   * Returns the number of units put back on the shelf.
   */
  async restore(
    tx: Db,
    orderId: string,
    type: 'CANCEL_RESTOCK' | 'RETURN_RESTOCK',
    actor: Actor,
    note?: string,
  ): Promise<number> {
    const rows = await tx.inventoryReservation.findMany({
      where: { orderId, status: { in: ['HELD', 'COMMITTED'] } },
    });
    let restored = 0;
    for (const r of rows.sort((a, b) => a.variantId.localeCompare(b.variantId))) {
      // Claim the reservation first; only the caller that flips it may restock.
      const claimed = await tx.inventoryReservation.updateMany({
        where: { id: r.id, status: r.status },
        data: { status: 'RELEASED' },
      });
      if (claimed.count !== 1) continue;
      if (r.status === 'HELD') {
        const res = await tx.$queryRaw<{ quantity: number }[]>`
          UPDATE inventory SET "reservedQuantity" = GREATEST("reservedQuantity" - ${r.quantity}, 0)
          WHERE "variantId" = ${r.variantId} RETURNING quantity`;
        await this.ledger(
          tx,
          r.variantId,
          orderId,
          'RELEASE',
          0,
          res[0]?.quantity ?? null,
          actor,
          note,
        );
      } else {
        const res = await tx.$queryRaw<{ quantity: number }[]>`
          UPDATE inventory SET quantity = quantity + ${r.quantity}
          WHERE "variantId" = ${r.variantId} RETURNING quantity`;
        await this.ledger(
          tx,
          r.variantId,
          orderId,
          type,
          r.quantity,
          res[0]?.quantity ?? null,
          actor,
          note,
        );
        restored += r.quantity;
      }
    }
    return restored;
  }

  async ledger(
    tx: Db,
    variantId: string,
    orderId: string | null,
    type: InventoryTxType,
    delta: number,
    balance: number | null,
    actor: Actor,
    note?: string,
  ): Promise<void> {
    await tx.inventoryTransaction.create({
      data: {
        variantId,
        orderId,
        type,
        delta,
        balance,
        note: note ?? null,
        actorType: actor.type,
        actorId: actor.id ?? null,
      },
    });
  }
}
