import { z } from 'zod';
import { staffPhone } from './login-identity.ts';
import { ensure } from './rules.ts';

const objectId = z.string().regex(/^[a-f\d]{24}$/i);
const name = z.string().trim().min(2).max(100);
export const platformEmail = z.string().trim().toLowerCase().pipe(z.email().max(254));
export const spaSlug = z.string().trim().toLowerCase().min(2).max(63)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  .refine(value => !['api', 'platform', 'workspace', 'login', 'admin', 's', 'customer', 'register'].includes(value), 'Slug đã được dành riêng.');
const identity = { name, email: platformEmail.optional(), phone: staffPhone.optional() };
const hasIdentity = (value: { email?: string; phone?: string }) => !!(value.email || value.phone);
const spa = { name, slug: spaSlug, publicEnabled: z.boolean() };
export const platformActions = {
  createSpa: z.object({ ...spa, owner: z.object({ ...identity, password: z.string().min(12).max(128) }).strict().refine(hasIdentity, 'Cần email hoặc số điện thoại.') }).strict(),
  updateSpa: z.object({ spaId: objectId, ...spa }).strict(),
  setSpaStatus: z.object({ spaId: objectId, active: z.boolean() }).strict(),
  updateOwner: z.object({ spaId: objectId, ownerId: objectId, ...identity, expectedUpdatedAt: z.string().datetime() }).strict().refine(hasIdentity, 'Cần email hoặc số điện thoại.'),
  setOwnerStatus: z.object({ spaId: objectId, ownerId: objectId, active: z.boolean(), expectedUpdatedAt: z.string().datetime() }).strict(),
  revokeOwnerSessions: z.object({ spaId: objectId, ownerId: objectId }).strict(),
};
export type PlatformAction = keyof typeof platformActions;
export function assertPlatformRole(value: { role?: string; active?: boolean } | null | undefined) {
  ensure(value?.active === true && value.role === 'PLATFORM_ADMIN', 'Chỉ quản trị viên nền tảng được truy cập.', 403);
}
export function parsePlatformAction(action: string, raw: unknown) {
  ensure(Object.hasOwn(platformActions, action), 'Thao tác quản trị không hợp lệ.');
  return platformActions[action as PlatformAction].parse(raw);
}
export const platformListQuery = z.object({
  search: z.string().trim().max(100).default(''), status: z.enum(['all', 'active', 'suspended']).default('all'),
  page: z.coerce.number().int().min(1).max(100000).default(1),
}).strict();
