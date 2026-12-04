import mongoose from 'mongoose';
import { connect, DatabaseUnavailableError } from '../src/lib/db.ts';
import { operate } from '../src/lib/operations.ts';
import { platformSpaOperation } from '../src/lib/platform-spas.ts';
import { resolvePlatformSession } from '../src/lib/platform-auth.ts';
import { DomainError } from '../src/lib/rules.ts';
import { Appointment, Control, PlatformRequest, Spa, User } from '../src/lib/models.ts';
import type { Actor } from '../src/lib/auth.ts';
import {
  assertConnectedPreviewDatabase,
  assertDemoSpa,
  assertPreviewDemoEnvironment,
  idempotencyKey,
  parseDemoArgs,
  PREVIEW_DEMO_DATABASE,
  PreviewDemoSafetyError,
} from './lib/platform-preview-demo.ts';

async function inspectTargets(spaIds: string[], platformActorId: string) {
  const spas = await Spa.find({ _id: { $in: spaIds } }).select('_id name slug active publicEnabled').lean();
  if (spas.length !== spaIds.length) throw new PreviewDemoSafetyError('One or more requested demo spas were not found.');

  const targets = [];
  for (const spa of spas) {
    assertDemoSpa(spa, true);
    const [control, owners, staff] = await Promise.all([
      Control.exists({ spaId: spa._id }),
      User.find({ spaId: spa._id, role: 'OWNER' }).select('_id name active updatedAt').lean(),
      User.find({ spaId: spa._id, role: 'STAFF' }).select('_id name active cashier').sort({ _id: 1 }).lean(),
    ]);
    if (!control || owners.length !== 1) throw new PreviewDemoSafetyError('Each demo spa must have Control and exactly one OWNER.');
    if (spa.active === false && (owners[0].active || staff.some(user => user.active))) {
      throw new PreviewDemoSafetyError('A suspended demo spa still has active accounts; refusing an ambiguous partial retirement.');
    }
    if (spa.active !== false && !owners[0].active) {
      const ownerStatusWasRetiredByThisTool = await PlatformRequest.exists({
        actorId: platformActorId,
        key: idempotencyKey(String(spa._id), 'retire-owner-status'),
      });
      if (!ownerStatusWasRetiredByThisTool || staff.some(user => user.active)) {
        throw new PreviewDemoSafetyError('An active demo spa has an inactive OWNER without a complete retirement checkpoint.');
      }
    }
    if (spa.active !== false && owners[0].active && !owners[0].updatedAt) {
      throw new PreviewDemoSafetyError('An active demo OWNER has no update timestamp.');
    }
    if (spa.active !== false && staff.some(user => user.active)) {
      const staffIds = staff.filter(user => user.active).map(user => user._id);
      const confirmedAppointments = await Appointment.exists({
        spaId: spa._id,
        staffId: { $in: staffIds },
        status: 'CONFIRMED',
      });
      if (confirmedAppointments) {
        throw new PreviewDemoSafetyError('Resolve confirmed appointments before retiring demo staff accounts.');
      }
    }
    targets.push({ spa, owner: owners[0], staff });
  }
  return targets;
}

async function retireTarget(
  target: Awaited<ReturnType<typeof inspectTargets>>[number],
  platformActor: Awaited<ReturnType<typeof resolvePlatformSession>>,
) {
  const spaId = String(target.spa._id);
  const ownerId = String(target.owner._id);
  const tenantActor: Actor = {
    id: ownerId,
    spaId,
    name: target.owner.name || 'Preview demo OWNER',
    role: 'OWNER',
    cashier: false,
  };

  if (target.spa.active !== false) {
    for (const staff of target.staff) {
      if (!staff.active) continue;
      await operate(
        tenantActor,
        'userStatus',
        { id: String(staff._id), active: false },
        idempotencyKey(spaId, `retire-staff-${String(staff._id)}`),
      );
    }
  }

  if (target.owner.active) {
    if (!target.owner.updatedAt) {
      throw new PreviewDemoSafetyError('The active demo OWNER has no update timestamp; refusing retirement.');
    }
    await platformSpaOperation(
      platformActor,
      'setOwnerStatus',
      {
        spaId,
        ownerId,
        active: false,
        expectedUpdatedAt: target.owner.updatedAt.toISOString(),
      },
      idempotencyKey(spaId, 'retire-owner-status'),
    );
  }

  if (target.spa.active !== false) {
    await platformSpaOperation(
      platformActor,
      'setSpaStatus',
      { spaId, active: false },
      idempotencyKey(spaId, 'retire-spa-status'),
    );
  }
  return { spaId, retired: true, financialHistoryDeleted: false };
}

async function main() {
  const options = parseDemoArgs(process.argv.slice(2));
  if (!options.apply) {
    console.info(JSON.stringify({
      mode: 'dry-run',
      targetDatabase: PREVIEW_DEMO_DATABASE,
      spaIds: options.spaIds,
      action: 'deactivate demo staff, OWNER and spa; preserve financial and audit history',
      databaseConnected: false,
    }));
    return;
  }

  assertPreviewDemoEnvironment(process.env);
  await connect();
  try {
    assertConnectedPreviewDatabase(mongoose.connection);
    const platformToken = process.env.SPACARE_PLATFORM_SESSION;
    if (!platformToken) throw new PreviewDemoSafetyError('A valid platform session is required for retirement.');
    const platformActor = await resolvePlatformSession(platformToken);
    const targets = await inspectTargets(options.spaIds, platformActor.id);
    const results = [];
    for (const target of targets) results.push(await retireTarget(target, platformActor));
    console.info(JSON.stringify({ mode: 'retired', targetDatabase: PREVIEW_DEMO_DATABASE, results }));
  } finally {
    await mongoose.disconnect();
  }
}

main().catch(error => {
  if (error instanceof DomainError || error instanceof DatabaseUnavailableError || error instanceof PreviewDemoSafetyError) {
    console.error(error.message);
  } else {
    console.error('Preview demo retirement stopped. Sensitive connection details and raw driver errors were not printed.');
  }
  process.exitCode = 1;
});
