import mongoose from 'mongoose';
import { connect } from './db';
import { Spa, User, Session, Control, PlatformAdmin, PlatformAudit, PlatformRequest, Notification, ActivityNotification } from './models';
import { hashPassword } from './password';
import { platformFingerprint, assertPlatformRetry } from './platform-idempotency';
import { assertPlatformRole, parsePlatformAction, platformListQuery, type PlatformAction } from './platform-rules';
import type { PlatformActor } from './platform-auth';
import { ensure } from './rules';
import { assertWritesAllowed } from './write-freeze';

export async function requireAdmin(actor: PlatformActor, session?: mongoose.ClientSession, write = false) {
  const query = write
    ? PlatformAdmin.findOneAndUpdate({ _id: actor.id, role: 'PLATFORM_ADMIN', active: true }, { $inc: { revision: 1 } }, { session })
    : PlatformAdmin.findOne({ _id: actor.id });
  if (session) query.session(session);
  assertPlatformRole(await query);
}
// autoIndex is disabled. Refuse writes until the release indexes actually exist.
export async function assertPlatformIndexes() {
  for (const [model, keys] of [[Spa, { slug: 1 }], [User, { email: 1 }], [User, { phone: 1 }], [Control, { spaId: 1 }], [PlatformRequest, { actorId: 1, key: 1 }]] as const) {
    let indexes;
    try { indexes = await model.collection.listIndexes().toArray(); }
    catch (error) {
      if ((error as { code?: number }).code === 26) ensure(false, 'Chưa có collection/index quản trị. Xem runbook trước khi ghi.', 503);
      throw error;
    }
    ensure(indexes.some(index => index.unique && JSON.stringify(index.key) === JSON.stringify(keys)
      && (model === Spa || model === User
        ? index.partialFilterExpression?.[Object.keys(keys)[0]]?.$type === 'string'
        : !index.partialFilterExpression && !index.sparse)), 'Chưa hoàn tất index quản trị. Xem runbook trước khi ghi.', 503);
  }
}
export const spaView = (spa: any) => ({ id: String(spa._id), name: spa.name, slug: spa.slug || '', active: spa.active !== false, publicEnabled: spa.publicEnabled === true,
  createdAt:spa.createdAt?.toISOString?.()||null });
const ownerView = (user: any) => ({ id: String(user._id), spaId: String(user.spaId), name: user.name, email: user.email || '', phone: user.phone || '', active: user.active === true, updatedAt: user.updatedAt?.toISOString() || null });
export async function listPlatformSpas(actor: PlatformActor, raw: unknown) {
  await connect(); await requireAdmin(actor);
  const query = platformListQuery.parse(raw);
  const text = query.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const filter = { ...(text ? { $or: [{ name: { $regex: text, $options: 'i' } }, { slug: { $regex: text, $options: 'i' } }] } : {}),
    ...(query.status === 'active' ? { active: { $ne: false } } : query.status === 'suspended' ? { active: false } : {}) };
  const total = await Spa.countDocuments(filter);
  const page=Math.min(query.page,Math.max(1,Math.ceil(total/20)));
  const rows = await Spa.find(filter).select('name slug active publicEnabled createdAt').sort({ _id: -1 }).skip((page - 1) * 20).limit(20).lean();
  const owners = await User.find({ spaId: { $in: rows.map(row => row._id) }, role: 'OWNER' }).select('spaId name email phone active updatedAt').lean();
  return { rows: rows.map(row => ({ ...spaView(row), owners: owners.filter(user => String(user.spaId) === String(row._id)).map(ownerView) })), total, page };
}
export async function platformSpaOperation(actor: PlatformActor, action: string, raw: unknown, key: string) {
  assertWritesAllowed();
  ensure(/^[a-zA-Z0-9-]{16,100}$/.test(key), 'Cần Idempotency-Key hợp lệ.');
  const data: any = parsePlatformAction(action, raw);
  const fingerprint = platformFingerprint(action, data);
  // Password is hashed before opening the transaction; no raw payload is persisted.
  const passwordHash = action === 'createSpa' ? hashPassword(data.owner.password) : undefined;
  await connect(); await requireAdmin(actor); await assertPlatformIndexes();
  return mongoose.connection.transaction(async session => {
    await requireAdmin(actor, session, true);
    const previous = await PlatformRequest.findOne({ actorId: actor.id, key }).select('+credentialHash').session(session);
    if (previous) { assertPlatformRetry(previous, action, data, fingerprint); return previous.result; }
    let spa: any, targetOwnerId: unknown, before: unknown = null;
    if (action === 'createSpa') {
      ensure(!await Spa.exists({ slug: data.slug }).session(session), 'Slug đã tồn tại.', 409);
      const identity = { ...(data.owner.email ? { email: data.owner.email } : {}), ...(data.owner.phone ? { phone: data.owner.phone } : {}) };
      ensure(!await User.exists({ $or: Object.entries(identity).map(([key, value]) => ({ [key]: value })) }).session(session), 'Email hoặc số điện thoại đã tồn tại.', 409);
      [spa] = await Spa.create([{ name: data.name, slug: data.slug, active: true, publicEnabled: data.publicEnabled }], { session });
      const [owner] = await User.create([{ spaId: spa._id, name: data.owner.name, ...identity, passwordHash, role: 'OWNER', active: true, cashier: false }], { session });
      targetOwnerId = owner._id;
      await Control.create([{ spaId: spa._id, revision: 0, invoiceSequence: 0 }], { session });
    } else {
      // Shares the tenant write lock with financial operations and public bookings.
      const control = await Control.findOneAndUpdate({ spaId: data.spaId }, { $inc: { revision: 1 } }, { session });
      spa = await Spa.findOne({ _id: data.spaId }).session(session);
      ensure(spa, 'Không tìm thấy spa.', 404); ensure(control, 'Spa chưa có Control; cần kiểm tra vận hành.', 409);
      before = spaView(spa);
      if (action === 'updateSpa') {
        ensure(!await Spa.exists({ _id: { $ne: spa._id }, slug: data.slug }).session(session), 'Slug đã tồn tại.', 409);
        Object.assign(spa, { name: data.name, slug: data.slug, publicEnabled: data.publicEnabled }); await spa.save({ session });
      } else if (action === 'setSpaStatus') {
        spa.active = data.active; await spa.save({ session });
        if (!data.active) {
          await Session.deleteMany({ spaId: spa._id }).session(session);
          for (const source of [Notification, ActivityNotification])
            await source.updateMany({ spaId: spa._id, pushState: 'PENDING' }, { $set: { pushState: 'SKIPPED' } }, { session });
        }
      } else {
        const owner = await User.findOne({ _id: data.ownerId, spaId: spa._id, role: 'OWNER' }).session(session);
        ensure(owner, 'Không tìm thấy OWNER trong spa này.', 404);
        targetOwnerId = owner._id; before = ownerView(owner);
        if (action === 'updateOwner' || action === 'setOwnerStatus') {
          ensure(owner.updatedAt && owner.updatedAt.toISOString() === data.expectedUpdatedAt, 'Thông tin OWNER đã thay đổi. Tải lại trước khi lưu.', 409);
          // Monotonic version even for two writes within the same clock millisecond.
          const updatedAt = new Date(Math.max(Date.now(), +owner.updatedAt + 1));
          if (action === 'updateOwner') {
            const identities = [...(data.email ? [{ email: data.email }] : []), ...(data.phone ? [{ phone: data.phone }] : [])];
            ensure(!await User.exists({ _id: { $ne: owner._id }, $or: identities }).session(session), 'Email hoặc số điện thoại đã tồn tại.', 409);
            Object.assign(owner, { name: data.name, email: data.email, phone: data.phone });
          } else owner.active = data.active;
          owner.updatedAt = updatedAt;
          await owner.save({ session, timestamps: false });
        }
        // Changing any login identity invalidates existing sessions as well.
        await Session.deleteMany({ spaId: spa._id, userId: owner._id }).session(session);
      }
    }
    const afterOwner = targetOwnerId ? await User.findOne({ _id: targetOwnerId, spaId: spa._id, role: 'OWNER' }).select('spaId name email phone active updatedAt').session(session) : null;
    await PlatformAudit.create([{ actorId: actor.id, targetSpaId: spa._id, ...(targetOwnerId ? { targetOwnerId } : {}), action: action as PlatformAction,
      details: { before, after: ['updateOwner', 'setOwnerStatus', 'revokeOwnerSessions'].includes(action) ? ownerView(afterOwner) : spaView(spa) } }], { session });
    const result = { ok: true, spaId: String(spa._id), ...(targetOwnerId ? { ownerId: String(targetOwnerId) } : {}) };
    await PlatformRequest.create([{ actorId: actor.id, key, fingerprint, fingerprintVersion: 2,
      ...(action === 'createSpa' ? { credentialHash: passwordHash } : {}), result }], { session });
    return result;
  }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
}
