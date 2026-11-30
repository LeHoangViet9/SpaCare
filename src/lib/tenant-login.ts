import mongoose from 'mongoose';
import { Control, User, Session } from './models';
import { assertSpaActive } from './tenant-state';
import { ensure } from './rules';

export async function issueTenantSession(user: { _id: unknown; spaId: unknown; passwordHash: string }, tokenHash: string, expiresAt: Date) {
  return mongoose.connection.transaction(async session => {
    const control = await Control.findOneAndUpdate({ spaId: user.spaId }, { $inc: { revision: 1 } }, { session });
    ensure(control, 'Spa chưa sẵn sàng đăng nhập.', 503);
    await assertSpaActive(user.spaId, session);
    const current = await User.findOne({ _id: user._id, spaId: user.spaId, active: true, role: { $in: ['OWNER', 'STAFF', 'CUSTOMER'] } }).select('+passwordHash').session(session);
    ensure(current && current.passwordHash === user.passwordHash, 'Thông tin đăng nhập đã thay đổi. Vui lòng thử lại.', 401);
    await Session.create([{ spaId: user.spaId, userId: user._id, tokenHash, expiresAt }], { session });
  });
}
