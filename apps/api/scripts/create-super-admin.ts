/**
 * One-time bootstrap of the first Super Admin (local: `npm run admin:setup`, production: the same
 * command with DATABASE_URL pointing at the production database).
 *
 *   npm run admin:setup -w @aureva/api
 *
 * - Asks for name, e-mail and a password (masked, entered twice). Nothing is read from arguments or
 *   environment variables, so no secret reaches shell history, logs or Git.
 * - Refuses to run once a Super Admin has finished two-factor enrolment. In production it refuses when
 *   any Super Admin exists. Outside production it also runs next to an un-enrolled one (for example the
 *   old seeded demo account), which it never modifies.
 *   There is no default account and no default password.
 * - The account must enrol an authenticator (QR code + recovery codes) at its first sign-in; it has
 *   no dashboard access before that.
 */
import { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { adminPasswordSchema } from '../src/admin-auth/admin-auth.dto';
import { ask, askHidden, dbHost, requireTty } from './admin-cli';

async function main() {
  requireTty();
  const prisma = new PrismaClient();
  try {
    console.log(`\nAureva Atelier - create the first Super Admin\nDatabase: ${dbHost(process.env.DATABASE_URL)}\n`);
    const production = process.env.NODE_ENV === 'production';
    const blocked = () => prisma.adminUser.count({ where: { role: 'SUPER_ADMIN', ...(production ? {} : { totpEnabledAt: { not: null } }) } });
    if ((await blocked()) > 0) {
      console.error('A Super Admin already exists. This command only runs once. Use /admin/administrators to invite more admins, or the recovery command (npm run admin:recover) if access was lost.');
      process.exit(1);
    }
    if ((await ask('Type the database host above to confirm this is the right database: ')) !== dbHost(process.env.DATABASE_URL)) {
      console.error('Host did not match. Nothing was changed.');
      process.exit(1);
    }
    const name = await ask('Full name: ');
    const email = (await ask('E-mail address: ')).toLowerCase();
    if (name.length < 2 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      console.error('Enter a valid name and e-mail.');
      process.exit(1);
    }
    const password = await askHidden('Password (12+ characters, mixed case, number, symbol): ');
    const parsed = adminPasswordSchema.safeParse(password);
    if (!parsed.success) {
      console.error(parsed.error.issues.map((i) => i.message).join('; '));
      process.exit(1);
    }
    if (password !== (await askHidden('Repeat password: '))) {
      console.error('Passwords do not match. Nothing was changed.');
      process.exit(1);
    }
    const passwordHash = await bcrypt.hash(password, 12);

    // Serializable + re-check: two operators running this at once cannot both succeed.
    const created = await prisma.$transaction(
      async (tx) => {
        if ((await tx.adminUser.count({ where: { role: 'SUPER_ADMIN', ...(production ? {} : { totpEnabledAt: { not: null } }) } })) > 0) throw new Error('RACE');
        if (await tx.adminUser.findUnique({ where: { email } })) throw new Error('EXISTS');
        const admin = await tx.adminUser.create({ data: { email, name, role: 'SUPER_ADMIN', passwordHash, passwordChangedAt: new Date() } });
        await tx.auditLog.create({
          data: { adminUserId: admin.id, action: 'admin.bootstrap', entityType: 'AdminSecurity', entityId: admin.id, targetId: admin.id, result: 'SUCCESS', metadata: { via: 'cli' } },
        });
        return admin;
      },
      { isolationLevel: 'Serializable' },
    ).catch((e: Error) => {
      console.error(e.message === 'RACE' ? 'A Super Admin was created in the meantime.' : e.message === 'EXISTS' ? 'That e-mail is already an administrator.' : e.message);
      process.exit(1);
    });

    const loginUrl = `${(process.env.APP_URL ?? 'http://localhost:3000').replace(/\/+$/, '')}/admin/login`;
    console.log(`\nSuper Admin created: ${created.email}\nSign in at: ${loginUrl}\nYou will be asked to scan a QR code with Google Authenticator and to save 10 recovery codes.\n`);
  } finally {
    await prisma.$disconnect();
  }
}

void main();
