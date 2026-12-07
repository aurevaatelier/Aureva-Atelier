/**
 * Emergency recovery for an administrator (normally the Super Admin) who lost BOTH the authenticator
 * app and the recovery codes. Requires shell access to the production environment, i.e. access to
 * DATABASE_URL and TOTP_ENCRYPTION_KEY's host. Run it only after verifying the person's identity.
 *
 *   DATABASE_URL=<production url> npm run admin:recover -w @aureva/api
 *
 * It signs the admin out everywhere, removes the authenticator and recovery codes, and sets a new
 * password you type here (masked). The admin must enrol a new authenticator at the next sign-in.
 * The event is written to the audit log.
 */
import { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { adminPasswordSchema } from '../src/admin-auth/admin-auth.dto';
import { ask, askHidden, dbHost, requireTty } from './admin-cli';

async function main() {
  requireTty();
  const prisma = new PrismaClient();
  try {
    console.log(`\nAureva Atelier - emergency administrator recovery\nDatabase: ${dbHost(process.env.DATABASE_URL)}\n`);
    const email = (await ask('E-mail of the administrator to recover: ')).toLowerCase();
    const admin = await prisma.adminUser.findUnique({ where: { email } });
    if (!admin) {
      console.error('No administrator with that e-mail.');
      process.exit(1);
    }
    console.log(`Found: ${admin.name} (${admin.role}). Their authenticator, recovery codes and sessions will be removed.`);
    if ((await ask('Type RECOVER to continue: ')) !== 'RECOVER') {
      console.error('Cancelled. Nothing was changed.');
      process.exit(1);
    }
    const password = await askHidden('New password: ');
    const parsed = adminPasswordSchema.safeParse(password);
    if (!parsed.success) {
      console.error(parsed.error.issues.map((i) => i.message).join('; '));
      process.exit(1);
    }
    if (password !== (await askHidden('Repeat new password: '))) {
      console.error('Passwords do not match. Nothing was changed.');
      process.exit(1);
    }
    const passwordHash = await bcrypt.hash(password, 12);
    await prisma.$transaction([
      prisma.adminUser.update({
        where: { id: admin.id },
        data: { passwordHash, passwordChangedAt: new Date(), isActive: true, failedLoginCount: 0, lockedUntil: null, totpSecretEnc: null, totpPendingEnc: null, totpEnabledAt: null, totpLastStep: null, sessionsRevokedAt: new Date() },
      }),
      prisma.adminRecoveryCode.deleteMany({ where: { adminUserId: admin.id } }),
      prisma.refreshToken.updateMany({ where: { adminUserId: admin.id, revokedAt: null }, data: { revokedAt: new Date() } }),
      prisma.adminAuthChallenge.updateMany({ where: { adminUserId: admin.id, consumedAt: null }, data: { consumedAt: new Date() } }),
      prisma.auditLog.create({ data: { adminUserId: admin.id, action: 'admin.emergency_recovery', entityType: 'AdminSecurity', entityId: admin.id, targetId: admin.id, result: 'SUCCESS', metadata: { via: 'cli' } } }),
    ]);
    console.log('\nDone. Sign in at /admin/login with the new password and enrol a new authenticator.\n');
  } finally {
    await prisma.$disconnect();
  }
}

void main();
