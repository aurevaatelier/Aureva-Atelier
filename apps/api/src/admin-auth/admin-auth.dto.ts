import { z } from 'zod';

const email = z.string().trim().toLowerCase().email().max(254);
/** 12+ characters with a mix of cases, a digit and a symbol; not just the e-mail. */
export const adminPasswordSchema = z
  .string()
  .min(12, 'Use at least 12 characters')
  .max(128)
  .regex(/[a-z]/, 'Add a lowercase letter')
  .regex(/[A-Z]/, 'Add an uppercase letter')
  .regex(/[0-9]/, 'Add a number')
  .regex(/[^A-Za-z0-9]/, 'Add a symbol');
const code = z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code');
const recoveryCode = z.string().trim().min(8).max(24);
const challengeToken = z.string().min(20).max(200);

export const adminLoginSchema = z.object({ email, password: z.string().min(1).max(200) });
export const challengeSchema = z.object({ challengeToken });
export const enrollConfirmSchema = z.object({ challengeToken, code });
export const verifySchema = z
  .object({ challengeToken, code: code.optional(), recoveryCode: recoveryCode.optional() })
  .refine((v) => !!v.code !== !!v.recoveryCode, 'Enter either an authenticator code or a recovery code');
export const reauthSchema = z
  .object({ password: z.string().min(1).max(200), code: code.optional(), recoveryCode: recoveryCode.optional() })
  .refine((v) => !!v.code !== !!v.recoveryCode, 'Enter either an authenticator code or a recovery code');
export const changePasswordSchema = z.object({ currentPassword: z.string().min(1).max(200), newPassword: adminPasswordSchema });
export const replaceConfirmSchema = z.object({ code });
export const forgotSchema = z.object({ email });
export const resetSchema = z.object({ token: z.string().min(20).max(200), password: adminPasswordSchema });
export const acceptInvitationSchema = z.object({ token: z.string().min(20).max(200), password: adminPasswordSchema });
export const tokenQuerySchema = z.object({ token: z.string().min(20).max(200) });

const role = z.enum(['SUPER_ADMIN', 'FULL_ADMIN', 'PRODUCT_ADMIN', 'ORDER_ADMIN', 'CONTENT_ADMIN']);
export const inviteSchema = z.object({ name: z.string().trim().min(2).max(100), email, role });
export const updateAdminSchema = z.object({ role: role.optional(), isActive: z.boolean().optional() }).refine((v) => v.role !== undefined || v.isActive !== undefined, 'Nothing to change');
export const auditQuerySchema = z.object({
  action: z.string().trim().max(60).optional(),
  result: z.enum(['SUCCESS', 'FAILURE', 'DENIED']).optional(),
  page: z.coerce.number().int().min(1).max(10000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
});
