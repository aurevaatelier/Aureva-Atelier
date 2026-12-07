import { Injectable } from '@nestjs/common';
import type { AdminDeliveryInput } from '@aureva/shared';
import { PrismaService } from '../prisma/prisma.service';

export const NOT_SERVICEABLE_MESSAGE =
  'Sorry, we cannot deliver to this PIN code at present. Please try another address or contact us.';

/** Blocked prefixes win; a non-empty allow list then limits delivery to its prefixes. */
export function servesPincode(rules: AdminDeliveryInput, pincode: string): boolean {
  const starts = (list: string[]) => list.some((prefix) => pincode.startsWith(prefix));
  if (starts(rules.blockedPinPrefixes)) return false;
  return rules.allowedPinPrefixes.length === 0 || starts(rules.allowedPinPrefixes);
}

@Injectable()
export class DeliveryRulesService {
  constructor(private readonly prisma: PrismaService) {}

  async get(): Promise<AdminDeliveryInput> {
    const row = await this.prisma.deliverySettings.findUnique({ where: { id: 'default' } });
    return {
      codEnabled: row?.codEnabled ?? true,
      allowedPinPrefixes: row?.allowedPinPrefixes ?? [],
      blockedPinPrefixes: row?.blockedPinPrefixes ?? [],
    };
  }

  async serves(pincode: string): Promise<boolean> {
    return servesPincode(await this.get(), pincode);
  }
}
