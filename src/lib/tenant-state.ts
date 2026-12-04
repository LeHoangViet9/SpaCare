import type { ClientSession } from 'mongoose';
import { Spa } from './models';
import { ensure } from './rules';

export async function assertSpaActive(spaId: unknown, session?: ClientSession) {
  ensure(await spaIsActive(spaId, session), 'Spa đang tạm ngưng hoạt động.', 403);
}
export async function spaIsActive(spaId: unknown, session?: ClientSession) {
  const query = Spa.findOne({ _id: spaId, active: { $ne: false } }).select('_id');
  if (session) query.session(session);
  return !!(await query);
}

// Legacy public URLs must never select an arbitrary tenant or aggregate all spas.
export async function publicSpaScope(session?: ClientSession) {
  const id = process.env.PUBLIC_SPA_ID;
  if (!id || !/^[a-f\d]{24}$/i.test(id)) return { spaId: null };
  const query = Spa.findOne({ _id: id, active: { $ne: false }, publicEnabled: true }).select('_id');
  if (session) query.session(session);
  const spa = await query.lean();
  return { spaId: spa?._id || null };
}
