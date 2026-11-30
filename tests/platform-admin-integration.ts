import { platformFingerprint } from '../src/lib/platform-idempotency';
import { platformPushIntegration } from './platform-push-integration';
import assert from 'node:assert/strict';
import { randomUUID, randomInt } from 'node:crypto';
import { Spa, User, Session, Control, Customer, PlatformAdmin, PlatformSession, PlatformAudit, PlatformRequest } from '../src/lib/models';
import { platformSpaOperation, listPlatformSpas } from '../src/lib/platform-spas';
import { platformLogin, resolvePlatformSession, type PlatformActor } from '../src/lib/platform-auth';
import { hash, hashPassword, verifyPassword } from '../src/lib/password';
import { assertSpaActive, publicSpaScope } from '../src/lib/tenant-state';
import { issueTenantSession } from '../src/lib/tenant-login';
import { readCustomerHistory } from '../src/lib/customer-history';
import { operate } from '../src/lib/operations';
import type { Actor } from '../src/lib/auth';

export async function platformAdminIntegration(spaIds: any[]) {
  const suffix = randomUUID(), password = randomUUID();
  const admin = await PlatformAdmin.create({ name: 'Synthetic platform operator', email: `${suffix}@example.test`, role: 'PLATFORM_ADMIN', active: true, passwordHash: hashPassword(password) });
  const actor: PlatformActor = { id: String(admin._id), name: admin.name, role: 'PLATFORM_ADMIN' };
  const call = async (action: string, data: any, key = randomUUID()) => {
    if (['updateOwner','setOwnerStatus'].includes(action) && !data.expectedUpdatedAt) {
      const owner = await User.findOne({_id:data.ownerId,spaId:data.spaId}).select('updatedAt').lean();
      data = {...data,expectedUpdatedAt:owner?.updatedAt?.toISOString() || '1970-01-01T00:00:00.000Z'};
    }
    return platformSpaOperation(actor, action, data, key);
  };
  const input = (label: string) => ({ name: `Synthetic spa ${label}`, slug: `${label}-${suffix}`, publicEnabled: false,
    owner: { name: `Synthetic owner ${label}`, email: `${label}-${suffix}@example.test`, password } });
  const rejected = (status: number) => (error: any) => error.status === status || status === 409 && error.code === 11000;
  try {
    const login = await platformLogin({ email: admin.email.toUpperCase(), password });
    assert.equal((await resolvePlatformSession(login.token)).id, actor.id);
    await assert.rejects(platformLogin({ email: admin.email, password: randomUUID() }), rejected(401));
    const data = input('alpha'), key = randomUUID();
    const a = await call('createSpa', data, key); spaIds.push(a.spaId);
    assert.deepEqual(await call('createSpa', data, key), a);
    const request = await PlatformRequest.findOne({actorId:actor.id,key}).select('+credentialHash').lean();
    assert.equal(request!.fingerprintVersion,2);
    assert.equal(request!.fingerprint,platformFingerprint('createSpa',{...data,owner:{...data.owner,password:randomUUID()}}));
    assert.notEqual(request!.fingerprint,hash(JSON.stringify({action:'createSpa',data})));
    assert.ok(verifyPassword(password,request!.credentialHash));
    await assert.rejects(call('createSpa',{...data,owner:{...data.owner,password:randomUUID()}},key),rejected(409));
    assert.equal(await PlatformAudit.countDocuments({ actorId: actor.id, action: 'createSpa', targetSpaId: a.spaId }), 1);
    assert.equal(await User.countDocuments({ spaId: a.spaId, role: 'OWNER', active: true }), 1);
    assert.equal(await Control.countDocuments({ spaId: a.spaId }), 1);
    assert.equal((await Spa.findById(a.spaId))!.publicEnabled, false);
    await assert.rejects(call('createSpa', { ...data, name: 'Different retry' }, key), rejected(409));
    await assert.rejects(call('createSpa', { ...input('duplicate-slug'), slug: data.slug }), rejected(409));
    await assert.rejects(call('createSpa', { ...input('duplicate-email'), owner: data.owner }), rejected(409));
    const b = await call('createSpa', input('beta')); spaIds.push(b.spaId);
    const phone = `0${randomInt(100000000, 999999999)}`;
    await call('updateOwner', { spaId: a.spaId, ownerId: a.ownerId, name: 'Synthetic owner alpha', email: data.owner.email, phone });
    await assert.rejects(call('updateOwner', { spaId: b.spaId, ownerId: b.ownerId, name: 'Synthetic owner beta', phone }), rejected(409));
    await assert.rejects(call('updateSpa', { spaId: b.spaId, name: 'Collision', slug: data.slug, publicEnabled: false }), rejected(409));
    assert.equal((await Spa.findById(b.spaId))!.slug, input('beta').slug);

    // Simulate an audit write failing after Spa, User and Control were inserted.
    const originalCreate = PlatformAudit.create;
    const controlsBefore = await Control.countDocuments({});
    const requestsBefore = await PlatformRequest.countDocuments({ actorId: actor.id });
    (PlatformAudit as any).create = async () => { throw new Error('Synthetic audit failure'); };
    try { await assert.rejects(call('createSpa', input('rollback')), /Synthetic audit failure/); }
    finally { PlatformAudit.create = originalCreate; }
    assert.equal(await Spa.countDocuments({ slug: input('rollback').slug }), 0);
    assert.equal(await User.countDocuments({ email: input('rollback').owner.email }), 0);
    assert.equal(await Control.countDocuments({}), controlsBefore);
    assert.equal(await PlatformRequest.countDocuments({ actorId: actor.id }), requestsBefore);

    const owner = (await User.findById(a.ownerId).select('+passwordHash'))!;
    const ownerActor: Actor = { id: a.ownerId, spaId: a.spaId, role: 'OWNER', name: owner.name, cashier: false };
    for (const role of ['OWNER', 'STAFF']) {
      const denied = { ...actor, id: a.ownerId, role } as PlatformActor;
      await assert.rejects(listPlatformSpas(denied, {}), rejected(403));
      await assert.rejects(platformSpaOperation(denied, 'setSpaStatus', { spaId: b.spaId, active: false }, randomUUID()), rejected(403));
    }
    const customer = await Customer.create({ spaId: b.spaId, name: 'Synthetic private customer' });
    await assert.rejects(readCustomerHistory(ownerActor, String(customer._id), 'invoices', 1), rejected(404));
    await assert.rejects(operate(ownerActor, 'updateCustomer', { id: String(customer._id), name: 'Tampered', phone: '0900000091', notes: '' }, randomUUID()), rejected(404));
    await assert.rejects(call('updateOwner', { spaId: a.spaId, ownerId: b.ownerId, name: 'Cross tenant', email: `${suffix}-changed@example.test` }), rejected(404));
    assert.equal((await User.findById(b.ownerId))!.active, true);
    const token = randomUUID();
    await issueTenantSession(owner, hash(token), new Date(Date.now() + 60000));
    await assert.rejects(resolvePlatformSession(hash(token)), rejected(401));
    const bSession = await Session.create({ spaId: b.spaId, userId: b.ownerId, tokenHash: hash(randomUUID()), expiresAt: new Date(Date.now() + 60000) });
    await call('revokeOwnerSessions', { spaId: a.spaId, ownerId: a.ownerId });
    assert.equal(await Session.countDocuments({ spaId: a.spaId, userId: a.ownerId }), 0);
    assert.ok(await Session.exists({ _id: bSession._id }));
    await issueTenantSession(owner, hash(randomUUID()), new Date(Date.now() + 60000));
    await platformPushIntegration(actor,a,b);
    await call('setSpaStatus', { spaId: a.spaId, active: false });
    await assert.rejects(assertSpaActive(a.spaId), rejected(403));
    await assert.rejects(issueTenantSession(owner, hash(randomUUID()), new Date(Date.now() + 60000)), rejected(403));
    await assert.rejects(operate(ownerActor, 'customer', { name: 'Blocked while suspended', phone: '0900000092' }, randomUUID()), rejected(403));
    assert.equal(await Session.countDocuments({ spaId: a.spaId }), 0);
    assert.equal(await User.countDocuments({ spaId: a.spaId }), 1);
    assert.ok(await Customer.exists({ _id: customer._id }));
    await call('setSpaStatus', { spaId: a.spaId, active: true });
    await assertSpaActive(a.spaId);
    assert.equal(await Session.countDocuments({ spaId: a.spaId }), 0, 'Reactivation must not restore revoked sessions');
    const staleOwner = await User.findById(a.ownerId).lean();
    await call('setOwnerStatus', { spaId: a.spaId, ownerId: a.ownerId, active: false });
    await assert.rejects(call('updateOwner', { spaId:a.spaId,ownerId:a.ownerId,name:'Stale owner',email:data.owner.email,expectedUpdatedAt:staleOwner!.updatedAt.toISOString() }), rejected(409));
    await call('updateOwner', { spaId:a.spaId,ownerId:a.ownerId,name:'Updated owner',email:data.owner.email });
    assert.equal((await User.findById(a.ownerId))!.active,false);
    await assert.rejects(issueTenantSession(owner, hash(randomUUID()), new Date(Date.now() + 60000)), rejected(401));
    assert.ok(await Control.exists({ spaId: a.spaId }));
    await call('updateSpa', { spaId: b.spaId, name: 'Updated spa', slug: `renamed-${suffix}`, publicEnabled: true });
    const previousPublic = process.env.PUBLIC_SPA_ID;
    try {
      process.env.PUBLIC_SPA_ID = b.spaId;
      assert.equal(String((await publicSpaScope()).spaId), b.spaId);
      await call('setSpaStatus', { spaId: b.spaId, active: false });
      assert.equal((await publicSpaScope()).spaId, null);
    } finally { if (previousPublic === undefined) delete process.env.PUBLIC_SPA_ID; else process.env.PUBLIC_SPA_ID = previousPublic; }
    const listed = await listPlatformSpas(actor, { search: suffix, status: 'suspended' });
    assert.equal(listed.total, 1); assert.equal(listed.rows[0].id, b.spaId);
    assert.ok(!JSON.stringify(listed).includes('passwordHash'));
    const audit = await PlatformAudit.find({ actorId: actor.id }).lean();
    assert.ok(audit.every(row => row.actorId && row.targetSpaId && row.createdAt && row.action));
    assert.ok(!JSON.stringify(audit).includes(password)); assert.ok(!JSON.stringify(audit).includes('passwordHash'));
    await PlatformAdmin.updateOne({ _id: actor.id }, { $set: { active: false } });
    await assert.rejects(resolvePlatformSession(login.token), rejected(403));
  } finally {
    await PlatformSession.deleteMany({ adminId: actor.id });
    await PlatformAudit.deleteMany({ actorId: actor.id });
    await PlatformRequest.deleteMany({ actorId: actor.id });
    await PlatformAdmin.deleteOne({ _id: actor.id });
  }
}
