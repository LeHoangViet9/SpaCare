import { hash, verifyPassword } from './password.ts';
import { ensure } from './rules.ts';

// Only non-secret metadata is hashed quickly. Credential comparison always uses scrypt.
export function platformFingerprint(action: string, data: any) {
  const metadata = action === 'createSpa'
    ? { ...data, owner: Object.fromEntries(Object.entries(data.owner).filter(([key]) => key !== 'password')) }
    : data;
  return hash(JSON.stringify({ action, data: metadata }));
}
export function assertPlatformRetry(previous: any, action: string, data: any, fingerprint: string) {
  ensure(previous.fingerprintVersion === 2 && previous.fingerprint === fingerprint,
    'Mã yêu cầu đã dùng cho nội dung khác hoặc thuộc phiên bản cũ.', 409);
  if (action === 'createSpa') ensure(typeof previous.credentialHash === 'string'
    && verifyPassword(data.owner.password, previous.credentialHash), 'Mã yêu cầu đã dùng cho nội dung khác.', 409);
}
