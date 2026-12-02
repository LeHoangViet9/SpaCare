import { cookies } from 'next/headers';
import { randomBytes } from 'node:crypto';
import mongoose from 'mongoose';
import { connect } from './db';
import { PlatformAdmin, PlatformSession, LoginAttempt } from './models';
import { hash, hashPassword, verifyPassword } from './password';
import { platformEmail, assertPlatformRole } from './platform-rules';
import { ensure } from './rules';
import { z } from 'zod';
import { assertWritesAllowed } from './write-freeze';
import { logPlatformLoginFailure, type PlatformLoginStage } from './platform-login-diagnostics';
import { assertLoginAttemptIndexes } from './login-attempt-indexes';

export const PLATFORM_COOKIE = 'spacare_platform_session';
export type PlatformActor = { id: string; name: string; role: 'PLATFORM_ADMIN' };
const login = z.object({ email: platformEmail, password: z.string().min(1).max(128) }).strict();
const dummyHash = hashPassword(randomBytes(32).toString('hex'));

export async function resolvePlatformSession(token?: string): Promise<PlatformActor> {
  ensure(token && /^[a-f\d]{64}$/.test(token), 'Vui lòng đăng nhập quản trị nền tảng.', 401);
  await connect();
  const session = await PlatformSession.findOne({ tokenHash: hash(token), expiresAt: { $gt: new Date() } }).lean();
  ensure(session, 'Phiên quản trị đã hết hạn.', 401);
  const admin = await PlatformAdmin.findOne({ _id: session.adminId }).select('name role active').lean();
  assertPlatformRole(admin);
  return { id: String(admin!._id), name: admin!.name, role: 'PLATFORM_ADMIN' };
}
export async function platformActor() {
  return resolvePlatformSession((await cookies()).get(PLATFORM_COOKIE)?.value);
}
export async function platformLogin(raw: unknown) {
  assertWritesAllowed();
  const input = login.parse(raw);
  let stage: PlatformLoginStage = 'connect_db';
  try {
    await connect();
    const key = hash(`platform:${input.email}:${Math.floor(Date.now() / 900000)}`);
    stage = 'verify_login_attempt_indexes';
    await assertLoginAttemptIndexes();
    stage = 'write_login_attempt';
    const attempt = await LoginAttempt.findOneAndUpdate({ key }, { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date(Date.now() + 1800000) } }, { upsert: true, returnDocument: 'after' });
    ensure(attempt.count <= 10, 'Thử đăng nhập quá nhiều. Vui lòng chờ 15 phút.', 429);
    stage = 'find_platform_admin';
    const user = await PlatformAdmin.findOne({ email: input.email }).select('+passwordHash');
    stage = 'verify_password';
    const valid = verifyPassword(input.password, user?.passwordHash || dummyHash);
    ensure(valid && user?.active && user.role === 'PLATFORM_ADMIN', 'Email hoặc mật khẩu không đúng.', 401);
    stage = 'create_platform_session';
    const token = randomBytes(32).toString('hex'), expiresAt = new Date(Date.now() + 3600000);
    await mongoose.connection.transaction(async session => {
      const current = await PlatformAdmin.findOneAndUpdate({ _id: user._id, active: true, role: 'PLATFORM_ADMIN' }, { $inc: { revision: 1 } }, { session });
      assertPlatformRole(current);
      await PlatformSession.create([{ adminId: user._id, tokenHash: hash(token), expiresAt }], { session });
    });
    return { token, expiresAt };
  } catch (error) {
    logPlatformLoginFailure(stage, error);
    throw error;
  }
}
