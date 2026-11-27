import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { savedAddressSchema, type SavedAddressInput } from '@aureva/shared';
import type { Request } from 'express';
import type { JwtPayload } from '../auth/jwt.strategy';
import type { Db } from '../cart/cart.service';
import { toAddressView } from '../checkout/checkout.service';
import { rl } from '../common/rate-limit';
import { BusinessError } from '../common/errors';
import { CustomerGuard } from '../common/guards/customer.guard';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { ZodBody } from '../common/swagger';
import { PrismaService } from '../prisma/prisma.service';

type UserRequest = Request & { user: JwtPayload };

/** A customer keeps a bounded number of saved addresses. */
const MAX_ADDRESSES = 15;

/**
 * Saved delivery addresses. Served at /addresses and, for older clients, /account/addresses.
 *
 * Every operation is scoped to the authenticated customer (`userId` comes from the verified token,
 * never from the request), so one customer can never read, edit or delete another's address - a
 * foreign id behaves exactly like a missing one (404). Writes that touch the default flag run in a
 * transaction that first locks the customer's row, so concurrent requests cannot leave two
 * defaults (the database also enforces this with a partial unique index).
 *
 * Orders never reference these rows: each order stores its own immutable address snapshot, so
 * editing or deleting a saved address cannot change an existing order.
 */
@ApiTags('Addresses')
@ApiBearerAuth()
@UseGuards(CustomerGuard)
@Controller(['addresses', 'account/addresses'])
export class AddressesController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @ApiOperation({ summary: 'My saved delivery addresses (default first)' })
  async list(@Req() req: UserRequest) {
    const rows = await this.prisma.address.findMany({
      where: { userId: req.user.sub },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
    });
    return { items: rows.map(toAddressView) };
  }

  @Post()
  @Throttle({ default: { limit: rl(30), ttl: 60_000 } })
  @ApiOperation({ summary: 'Add a delivery address (the first one becomes the default)' })
  @ZodBody(savedAddressSchema)
  async create(
    @Req() req: UserRequest,
    @Body(new ZodValidationPipe(savedAddressSchema)) body: SavedAddressInput,
  ) {
    const userId = req.user.sub;
    const { isDefault, ...fields } = body;
    const row = await this.prisma.$transaction(async (tx) => {
      await this.lockCustomer(tx, userId);
      const count = await tx.address.count({ where: { userId } });
      if (count >= MAX_ADDRESSES) {
        throw new BusinessError(
          'ADDRESS_LIMIT',
          `You can save up to ${MAX_ADDRESSES} addresses. Delete one to add another.`,
        );
      }
      const makeDefault = count === 0 || isDefault === true;
      if (makeDefault) await this.clearDefault(tx, userId);
      return tx.address.create({
        data: { ...this.data(fields), userId, isDefault: makeDefault },
      });
    });
    return toAddressView(row);
  }

  @Patch(':id')
  @Throttle({ default: { limit: rl(60), ttl: 60_000 } })
  @ApiOperation({ summary: 'Edit one of my addresses' })
  @ZodBody(savedAddressSchema)
  async update(
    @Req() req: UserRequest,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(savedAddressSchema)) body: SavedAddressInput,
  ) {
    const userId = req.user.sub;
    const { isDefault, ...fields } = body;
    const row = await this.prisma.$transaction(async (tx) => {
      await this.lockCustomer(tx, userId);
      const current = await this.own(tx, userId, id);
      let makeDefault = current.isDefault;
      if (isDefault === true && !current.isDefault) {
        await this.clearDefault(tx, userId);
        makeDefault = true;
      }
      // Unticking "default" on the default address is ignored: a customer with addresses always
      // has exactly one default. Choose another address as default instead.
      return tx.address.update({
        where: { id },
        data: { ...this.data(fields), isDefault: makeDefault },
      });
    });
    return toAddressView(row);
  }

  @Post(':id/default')
  @HttpCode(200)
  @ApiOperation({ summary: 'Make an address my default' })
  async makeDefault(@Req() req: UserRequest, @Param('id') id: string) {
    const userId = req.user.sub;
    await this.prisma.$transaction(async (tx) => {
      await this.lockCustomer(tx, userId);
      await this.own(tx, userId, id);
      await this.clearDefault(tx, userId);
      await tx.address.update({ where: { id }, data: { isDefault: true } });
    });
    return { ok: true };
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete an address (the newest remaining one becomes default)' })
  async remove(@Req() req: UserRequest, @Param('id') id: string) {
    const userId = req.user.sub;
    await this.prisma.$transaction(async (tx) => {
      await this.lockCustomer(tx, userId);
      const addr = await this.own(tx, userId, id);
      await tx.address.delete({ where: { id } });
      if (addr.isDefault) {
        // Promote the newest remaining address so the customer always has a default.
        const next = await tx.address.findFirst({
          where: { userId },
          orderBy: { createdAt: 'desc' },
        });
        if (next) await tx.address.update({ where: { id: next.id }, data: { isDefault: true } });
      }
    });
    return { ok: true };
  }

  private data(f: Omit<SavedAddressInput, 'isDefault'>) {
    return { ...f, landmark: f.landmark ?? null, email: f.email ? f.email.toLowerCase() : null };
  }

  /** Serialises address writes per customer (see class comment). */
  private async lockCustomer(tx: Db, userId: string) {
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
  }

  private clearDefault(tx: Db, userId: string) {
    return tx.address.updateMany({
      where: { userId, isDefault: true },
      data: { isDefault: false },
    });
  }

  /** The address, only if it belongs to this customer. Anything else is a 404. */
  private async own(tx: Db, userId: string, id: string) {
    const a = await tx.address.findFirst({ where: { id, userId } });
    if (!a) throw new NotFoundException('Address not found');
    return a;
  }
}
