import type { AdminRole } from '@prisma/client';

/**
 * Every admin capability. Routes name the permission they need (see `Can`); a role is allowed
 * only what is listed for it below. Anything not listed is denied (deny by default).
 */
export const PERMISSIONS = [
  'administrators.manage', // invite, change roles, disable, revoke sessions, read admin activity
  'audit.read',
  'settings.read',
  'settings.write', // coupons, site settings
  'settings.admin', // maintenance and other restricted operations
  'products.read',
  'products.write', // create/edit/publish, variants, pricing, collections, product media
  'inventory.write',
  'orders.read',
  'orders.note',
  'orders.write', // confirm, status, cancel, tracking, notes
  'orders.export',
  'returns.write', // return decisions and refunds
  'customers.read',
  'shipping.read',
  'shipping.write',
  'reviews.read',
  'reviews.moderate',
  'homepage.read',
  'homepage.write', // CMS, banners, announcements, hero and media
  'reports.read',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const OPERATIONAL: Permission[] = PERMISSIONS.filter(
  (p) => !['administrators.manage', 'audit.read', 'settings.admin'].includes(p),
);

const MATRIX: Record<AdminRole, readonly Permission[]> = {
  SUPER_ADMIN: PERMISSIONS,
  FULL_ADMIN: OPERATIONAL,
  /** LEGACY role, kept working: identical to FULL_ADMIN. */
  MANAGER: OPERATIONAL,
  PRODUCT_ADMIN: ['products.read', 'products.write', 'inventory.write', 'reviews.read'],
  ORDER_ADMIN: [
    'orders.read',
    'orders.write',
    'orders.note',
    'orders.export',
    'returns.write',
    'customers.read',
    'shipping.read',
    'shipping.write',
  ],
  CONTENT_ADMIN: ['homepage.read', 'homepage.write', 'products.read'],
  /** LEGACY role: read orders and add notes. */
  SUPPORT: ['orders.read', 'orders.note', 'customers.read', 'reviews.read'],
};

export const permissionsFor = (role: AdminRole): readonly Permission[] => MATRIX[role] ?? [];
export const hasPermission = (role: AdminRole, p: Permission): boolean =>
  permissionsFor(role).includes(p);

/** Roles a Super Admin can assign through the UI (the legacy ones are not offered). */
export const ASSIGNABLE_ROLES: AdminRole[] = [
  'SUPER_ADMIN',
  'FULL_ADMIN',
  'PRODUCT_ADMIN',
  'ORDER_ADMIN',
  'CONTENT_ADMIN',
];
