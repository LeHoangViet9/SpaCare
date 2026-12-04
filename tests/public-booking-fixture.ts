import { Spa } from '../src/lib/models';
import assert from 'node:assert/strict';
import { publicBookingInput, reservePublicBooking } from '../src/lib/public-booking';
import mongoose from 'mongoose';
import { Appointment, Audit, Control, Customer, Idempotency, Service, User, Notification } from '../src/lib/models';
import { randomUUID } from 'node:crypto';
import { spaDay } from '../src/lib/rules';

const spaA = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const spaB = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const serviceA1 = '123456789012345678901234';
const serviceA2 = 'abcdefabcdefabcdefabcdef';
const serviceB1 = 'fedcbafedcbafedcbafedcba';

const tomorrow = spaDay(new Date(Date.now() + 86400000));
const data = { serviceId: serviceA1, name: 'Guest', phone: '+84 912 345 678', startAt: `${tomorrow}T10:00:00+07:00` };
const parsed = publicBookingInput.parse({ ...data, spaId: 'forged', staffId: 'forged' });
assert.equal(parsed.phone, '0912345678');
assert.equal('spaId' in parsed, false);
assert.equal('staffId' in parsed, false);
for (const phone of ['', 'abc', '0123']) assert.equal(publicBookingInput.safeParse({ ...data, phone }).success, false);
assert.equal(publicBookingInput.safeParse({ ...data, startAt: '2027-01-01T10:00:00' }).success, false);
await assert.rejects(reservePublicBooking(data, null, ''), (error: any) => error.status === 400);

await assert.rejects(reservePublicBooking(data, { id: 'legacy', spaId: spaA, name: 'Legacy customer', role: 'CUSTOMER', cashier: false, customerId: 'victim' }, randomUUID()), (error: any) => error.status === 403);

// Model doubles exercise booking decisions and transaction rollback; real race/rollback tests live in integration.test.ts.
const makeQuery = <T>(resolver: () => T): any => {
  const q: any = {
    session: () => q,
    sort: () => q,
    select: () => q,
    lean: async () => resolver(),
    then: (onFulfilled: any, onRejected: any) => Promise.resolve().then(resolver).then(onFulfilled, onRejected),
  };
  return q;
};

type Store = {
  controls: Record<string, number>;
  customers: any[];
  appointments: any[];
  audits: any[];
  notifications: any[];
  idempotencies: any[];
};

const spas: Record<string, { _id: string; active: boolean; publicEnabled: boolean }> = {
  [spaA]: { _id: spaA, active: true, publicEnabled: true },
  [spaB]: { _id: spaB, active: true, publicEnabled: true },
};
let services: Array<{ _id: string; spaId: string; name: string; duration: number; active: boolean }> = [
  { _id: serviceA1, spaId: spaA, name: 'Service', duration: 60, active: true },
  { _id: serviceB1, spaId: spaB, name: 'Foreign Spa B Service', duration: 60, active: true },
];
const staffBySpa: Record<string, any[]> = {
  [spaA]: [{ _id: 'busy-staff', role: 'STAFF', active: true }, { _id: 'free-staff', role: 'OWNER', active: true }],
  [spaB]: [{ _id: 'spa-b-owner', role: 'OWNER', active: true }],
};
let store: Store = {
  controls: { [spaA]: 0, [spaB]: 0 },
  customers: [],
  appointments: [],
  audits: [],
  notifications: [],
  idempotencies: [],
};

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value));

(mongoose as any).startSession = async () => ({
  withTransaction: async (fn: any) => {
    const snapshot = clone(store);
    try {
      return await fn();
    } catch (error) {
      store = snapshot;
      throw error;
    }
  },
  endSession: async () => {},
});

(Spa as any).findOne = (filter: any) => makeQuery(() => {
  const row = spas[String(filter._id)];
  if (!row) return null;
  if (filter.active?.$ne === false && row.active === false) return null;
  if (filter.publicEnabled !== undefined && row.publicEnabled !== filter.publicEnabled) return null;
  return { _id: row._id };
});
(Spa as any).exists = (filter: any) => makeQuery(() => {
  const row = spas[String(filter._id)];
  if (!row) return null;
  if (filter.publicEnabled !== undefined && row.publicEnabled !== filter.publicEnabled) return null;
  return { _id: row._id };
});
(Service as any).findOne = (filter: any) => makeQuery(() =>
  services.find(row =>
    row._id === String(filter._id) &&
    (!filter.spaId || row.spaId === String(filter.spaId)) &&
    (filter.active === undefined || row.active === filter.active)
  ) || null
);
(Control as any).findOneAndUpdate = (filter: any) => makeQuery(() => {
  const id = String(filter.spaId);
  if (!(id in store.controls)) return null;
  store.controls[id] += 1;
  return { spaId: id, revision: store.controls[id] };
});
(Idempotency as any).findOne = (filter: any) => makeQuery(() =>
  store.idempotencies.find(row => String(row.spaId) === String(filter.spaId) && row.key === filter.key) || null
);
(User as any).find = (filter: any) => makeQuery(() => staffBySpa[String(filter.spaId)] || []);
(User as any).findOne = (filter: any) => makeQuery(() =>
  (staffBySpa[String(filter.spaId)] || []).find(row => row._id === String(filter._id) && row.active) || null
);
(Appointment as any).exists = () => assert.fail('Arrival-only booking must not infer capacity from intervals');
(Customer as any).findOne = (filter: any) => makeQuery(() =>
  store.customers.find(row => String(row.spaId) === String(filter.spaId) && row.phone === filter.phone) || null
);
(Customer as any).create = async (rows: any[], options: any) => {
  assert.ok(options.session);
  const created = { ...rows[0], _id: `customer-${store.customers.length + 1}` };
  store.customers.push(created);
  return [created];
};
(Appointment as any).create = async (rows: any[], options: any) => {
  assert.ok(options.session);
  const row = rows[0];
  if (String(row.spaId) === spaA) {
    assert.equal(row.staffId, 'free-staff');
    assert.equal(row.endAt, undefined);
  }
  const created = { ...row, _id: `appointment-${store.appointments.length + 1}` };
  store.appointments.push(created);
  return [created];
};
(Audit as any).create = async (rows: any[], options: any) => {
  assert.ok(options.session);
  store.audits.push(rows[0]);
  return rows;
};
(Notification as any).create = async (rows: any[], options: any) => {
  assert.ok(options.session);
  assert.equal(rows[0].spaId, spaA);
  assert.ok(['free-staff', 'busy-staff'].includes(rows[0].userId));
  assert.match(rows[0].url, /^\/workspace\/appointments\?search=appointment-\d+$/);
  store.notifications.push(rows[0]);
  return rows;
};
(Idempotency as any).create = async (rows: any[], options: any) => {
  assert.ok(options.session);
  store.idempotencies.push(rows[0]);
  return rows;
};

const previousPublicSpaId = process.env.PUBLIC_SPA_ID;
try {
  // 1. PUBLIC_SPA_ID = SPA_A, service thuộc SPA_A: đặt lịch thành công và giữ idempotency/giờ hoạt động.
  process.env.PUBLIC_SPA_ID = spaA;
  const key = randomUUID();
  const result = await reservePublicBooking(data, null, key);
  assert.equal(result!.appointmentId, 'appointment-1');
  assert.equal(store.customers.length, 1);
  assert.equal(store.appointments.length, 1);
  assert.equal(store.audits.length, 1);
  assert.equal(store.idempotencies.length, 1);
  assert.equal(store.notifications.length, 2, 'Owner and staff each receive one booking notification');
  assert.deepEqual(await reservePublicBooking(data, null, key), result);
  assert.equal(store.appointments.length, 1, 'Retry must reuse the original appointment');
  assert.equal(store.notifications.length, 2, 'Retry must not send duplicate notifications');
  await assert.rejects(reservePublicBooking({ ...data, name: 'Changed guest' }, null, key), (error: any) => error.status === 409);

  await assert.rejects(reservePublicBooking({ ...data, startAt: `${tomorrow}T08:59:00+07:00` }, null, randomUUID()), (e: any) => e.status === 400);
  const closing = await reservePublicBooking({ ...data, startAt: `${tomorrow}T22:00:00+07:00` }, null, randomUUID());
  assert.ok(closing!.appointmentId);

  // Multi-service bookings in SPA_A stay one visit and preserve arbitrary minute arrival times.
  services = [
    { _id: serviceA1, spaId: spaA, name: 'First', duration: 60, active: true },
    { _id: serviceA2, spaId: spaA, name: 'Second', duration: 60, active: true },
    { _id: serviceB1, spaId: spaB, name: 'Foreign Spa B Service', duration: 60, active: true },
  ];
  const multi = { ...data, serviceId: undefined, serviceIds: [serviceA1, serviceA2], startAt: `${tomorrow}T14:17:00+07:00` };
  const multiKey = randomUUID();
  const countBeforeMulti = store.appointments.length;
  const multiResult = await reservePublicBooking(multi, null, multiKey);
  assert.equal(store.appointments.length, countBeforeMulti + 1);
  const multiVisit = store.appointments[store.appointments.length - 1];
  assert.equal(multiVisit.requestedServices.length, 2);
  assert.deepEqual(multiVisit.requestedServices.map((item: any) => item.serviceId), multi.serviceIds);
  assert.equal(multiVisit.startAt.toISOString(), new Date(multi.startAt).toISOString());
  assert.equal(multiResult!.serviceName, 'First + Second');
  assert.match(store.notifications[store.notifications.length - 1].body, /First \+ Second/);
  await reservePublicBooking(multi, null, multiKey);
  assert.equal(store.appointments.length, countBeforeMulti + 1);
  for (const serviceIds of [[], [serviceA1, serviceA1], Array(31).fill(serviceA1), [serviceA1, 'invalid']]) {
    assert.equal(publicBookingInput.safeParse({ ...multi, serviceIds }).success, false);
  }
  for (const time of ['08:59', '22:01']) {
    await assert.rejects(reservePublicBooking({ ...multi, startAt: `${tomorrow}T${time}:00+07:00` }, null, randomUUID()), (e: any) => e.status === 400);
  }

  // Inactive service in SPA_A is rejected without mutations.
  services[1].active = false;
  const beforeInactiveSvc = clone(store);
  await assert.rejects(reservePublicBooking(multi, null, randomUUID()), (e: any) => e.status === 404);
  assert.deepEqual(store, beforeInactiveSvc);
  services[1].active = true;

  // 2. PUBLIC_SPA_ID = SPA_A, service đầu tiên thuộc SPA_B (SPA_B active + publicEnabled): bị từ chối và không chạm SPA_B.
  const beforeForeignFirst = clone(store);
  await assert.rejects(
    reservePublicBooking({ ...data, serviceId: serviceB1, phone: '0988888888' }, null, randomUUID()),
    (e: any) => e.status === 404,
  );
  assert.deepEqual(store, beforeForeignFirst);
  assert.equal(store.controls[spaB], 0);
  assert.equal(store.customers.filter(c => String(c.spaId) === spaB).length, 0);
  assert.equal(store.appointments.filter(a => String(a.spaId) === spaB).length, 0);
  assert.equal(store.audits.filter(a => String(a.spaId) === spaB).length, 0);
  assert.equal(store.notifications.filter(n => String(n.spaId) === spaB).length, 0);
  assert.equal(store.idempotencies.filter(i => String(i.spaId) === spaB).length, 0);

  // 3. PUBLIC_SPA_ID = SPA_A, danh sách service trộn SPA_A và SPA_B: bị từ chối và rollback hoàn toàn (không tăng Control SPA_A/SPA_B).
  const beforeMixedAB = clone(store);
  await assert.rejects(
    reservePublicBooking({ ...multi, serviceIds: [serviceA1, serviceB1], phone: '0977777777' }, null, randomUUID()),
    (e: any) => e.status === 404,
  );
  assert.deepEqual(store, beforeMixedAB);

  const beforeMixedBA = clone(store);
  await assert.rejects(
    reservePublicBooking({ ...multi, serviceIds: [serviceB1, serviceA1], phone: '0977777778' }, null, randomUUID()),
    (e: any) => e.status === 404,
  );
  assert.deepEqual(store, beforeMixedBA);

  // 4. PUBLIC_SPA_ID không tồn tại, rỗng hoặc sai định dạng ObjectId: bị từ chối 403 và không ghi dữ liệu.
  for (const invalidPublicSpaId of [undefined, '', 'not-an-object-id', 'cccccccccccccccccccccccc']) {
    if (invalidPublicSpaId === undefined) delete process.env.PUBLIC_SPA_ID;
    else process.env.PUBLIC_SPA_ID = invalidPublicSpaId;
    const beforeInvalidEnv = clone(store);
    await assert.rejects(
      reservePublicBooking({ ...data, phone: '0966666666' }, null, randomUUID()),
      (e: any) => e.status === 403,
    );
    assert.deepEqual(store, beforeInvalidEnv);
  }

  // 5. Spa được cấu hình inactive hoặc publicEnabled=false: bị từ chối 403 và không ghi dữ liệu.
  process.env.PUBLIC_SPA_ID = spaA;
  spas[spaA].active = false;
  const beforeSuspended = clone(store);
  await assert.rejects(
    reservePublicBooking({ ...data, phone: '0955555555' }, null, randomUUID()),
    (e: any) => e.status === 403,
  );
  assert.deepEqual(store, beforeSuspended);
  spas[spaA].active = true;

  spas[spaA].publicEnabled = false;
  const beforeDisabledPublic = clone(store);
  await assert.rejects(
    reservePublicBooking({ ...data, phone: '0944444444' }, null, randomUUID()),
    (e: any) => e.status === 403,
  );
  assert.deepEqual(store, beforeDisabledPublic);
  spas[spaA].publicEnabled = true;
} finally {
  if (previousPublicSpaId === undefined) delete process.env.PUBLIC_SPA_ID;
  else process.env.PUBLIC_SPA_ID = previousPublicSpaId;
}
