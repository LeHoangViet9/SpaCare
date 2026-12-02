import assert from 'node:assert/strict';
import { mock } from 'node:test';
import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { Appointment, Audit, Control, Customer, Idempotency, Notification, Service, Session, Spa, User } from '../src/lib/models';
import { hash } from '../src/lib/password';
import { spaDay } from '../src/lib/rules';

const spaA = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const spaB = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const serviceA1 = '123456789012345678901234';
const serviceB1 = 'fedcbafedcbafedcbafedcba';

let currentCookieToken: string | undefined;
let connectCalls = 0;
let queueReminderShouldThrow = false;
let dispatchShouldThrow = false;
let reminderCalls: string[] = [];
let dispatchCalls: string[] = [];
const pendingAfter: Promise<unknown>[] = [];

mock.module('next/headers', {
  namedExports: {
    cookies: async () => ({
      get: (name: string) => (name === 'spacare_session' && currentCookieToken ? { value: currentCookieToken } : undefined),
    }),
  },
});

mock.module('next/server', {
  namedExports: {
    after: (fn: () => unknown) => {
      pendingAfter.push(Promise.resolve().then(() => fn()));
    },
  },
});

mock.module('../src/lib/db.ts', {
  namedExports: {
    connect: async () => {
      connectCalls += 1;
    },
    DatabaseUnavailableError: class DatabaseUnavailableError extends Error {
      readonly status = 503;
      readonly code = 'DB_CONFIG_MISSING';
    },
  },
});

mock.module('../src/lib/notification-events.ts', {
  namedExports: {
    queueAppointmentReminders: async (_now: Date, spaId: string) => {
      reminderCalls.push(spaId);
      if (queueReminderShouldThrow) throw new Error('Simulated reminder outage');
    },
  },
});

mock.module('../src/lib/notifications.ts', {
  namedExports: {
    dispatchNotifications: async (options: { spaId: string }) => {
      dispatchCalls.push(options.spaId);
      if (dispatchShouldThrow) throw new Error('Simulated push outage');
    },
  },
});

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

const services = [
  { _id: serviceA1, spaId: spaA, name: 'Service A1', duration: 60, active: true },
  { _id: serviceB1, spaId: spaB, name: 'Service B1', duration: 60, active: true },
];

const users = [
  { _id: '111111111111111111111111', spaId: spaA, name: 'Owner A', role: 'OWNER', cashier: false, active: true },
  { _id: '222222222222222222222222', spaId: spaA, name: 'Customer A', role: 'CUSTOMER', cashier: false, active: true, customerId: '333333333333333333333333' },
  { _id: '444444444444444444444444', spaId: spaB, name: 'Owner B', role: 'OWNER', cashier: false, active: true },
];

const sessions: Array<{ tokenHash: string; userId: string; spaId: string; expiresAt: Date }> = [
  { tokenHash: hash('token-spa-b-owner'), userId: '444444444444444444444444', spaId: spaB, expiresAt: new Date(Date.now() + 60_000) },
  { tokenHash: hash('token-spa-b-expired'), userId: '444444444444444444444444', spaId: spaB, expiresAt: new Date(Date.now() - 60_000) },
  { tokenHash: hash('token-spa-a-customer'), userId: '222222222222222222222222', spaId: spaA, expiresAt: new Date(Date.now() + 60_000) },
  { tokenHash: hash('token-spa-a-owner'), userId: '111111111111111111111111', spaId: spaA, expiresAt: new Date(Date.now() + 60_000) },
];

let store: Store = {
  controls: { [spaA]: 0, [spaB]: 0 },
  customers: [],
  appointments: [],
  audits: [],
  notifications: [],
  idempotencies: [],
};

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value));
let throwControlSyntaxError = false;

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
  if (throwControlSyntaxError) throw new SyntaxError('Unexpected internal token');
  const id = String(filter.spaId);
  if (!(id in store.controls)) return null;
  store.controls[id] += 1;
  return { spaId: id, revision: store.controls[id] };
});
(Session as any).findOne = (filter: any) => makeQuery(() =>
  sessions.find(row =>
    row.tokenHash === filter.tokenHash &&
    (!filter.expiresAt?.$gt || row.expiresAt > filter.expiresAt.$gt)
  ) || null
);
(User as any).find = (filter: any) => makeQuery(() =>
  users.filter(row => row.spaId === String(filter.spaId) && row.active && (!filter.role?.$in || filter.role.$in.includes(row.role)))
);
(User as any).findOne = (filter: any) => makeQuery(() =>
  users.find(row => row._id === String(filter._id) && (!filter.spaId || row.spaId === String(filter.spaId)) && row.active) || null
);
(Idempotency as any).findOne = (filter: any) => makeQuery(() =>
  store.idempotencies.find(row => String(row.spaId) === String(filter.spaId) && row.key === filter.key) || null
);
(Customer as any).findOne = (filter: any) => makeQuery(() =>
  store.customers.find(row => String(row.spaId) === String(filter.spaId) && row.phone === filter.phone) || null
);
(Customer as any).create = async (rows: any[], options: any) => {
  assert.ok(options.session);
  const created = { ...rows[0], _id: `customer-${store.customers.length + 1}` };
  store.customers.push(created);
  return [created];
};
(Appointment as any).findById = (id: any) => makeQuery(() =>
  store.appointments.find(row => String(row._id) === String(id)) || null
);
(Appointment as any).create = async (rows: any[], options: any) => {
  assert.ok(options.session);
  const created = { ...rows[0], _id: `appointment-${store.appointments.length + 1}` };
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
  store.notifications.push(rows[0]);
  return rows;
};
(Idempotency as any).create = async (rows: any[], options: any) => {
  assert.ok(options.session);
  store.idempotencies.push(rows[0]);
  return rows;
};

const { POST } = await import('../src/app/api/booking/route');

const tomorrow = spaDay(new Date(Date.now() + 86400000));
const validPayload = {
  serviceId: serviceA1,
  name: 'Guest HTTP',
  phone: '+84 912 345 678',
  startAt: `${tomorrow}T10:00:00+07:00`,
};

const makeRequest = (
  body: string,
  options: { origin?: string | null; key?: string | null } = {},
) => {
  const headers = new Headers({ 'content-type': 'application/json' });
  if (options.origin !== null) headers.set('origin', options.origin ?? 'http://localhost:3100');
  if (options.key !== null) headers.set('Idempotency-Key', options.key ?? randomUUID());
  return new Request('http://localhost:3100/api/booking', { method: 'POST', headers, body });
};

const flushAfter = async () => {
  while (pendingAfter.length > 0) {
    const batch = pendingAfter.splice(0, pendingAfter.length);
    await Promise.all(batch);
  }
};

const previousPublicSpaId = process.env.PUBLIC_SPA_ID;
try {
  process.env.PUBLIC_SPA_ID = spaA;

  // 1. Missing or forged Origin must be rejected (403) BEFORE connect().
  for (const badOrigin of [null, 'https://evil.example.test', 'null']) {
    const connectsBefore = connectCalls;
    const response = await POST(makeRequest(JSON.stringify(validPayload), { origin: badOrigin }));
    assert.equal(response.status, 403);
    assert.equal(connectCalls, connectsBefore, 'Origin rejection must happen before DB connect()');
  }

  // 2. Malformed JSON body must return HTTP 400 (unified { error } format) before connect().
  for (const badJson of ['{invalid', '']) {
    const connectsBefore = connectCalls;
    const response = await POST(makeRequest(badJson));
    assert.equal(response.status, 400);
    const body = await response.json();
    assert.equal(typeof body.error, 'string');
    assert.equal(body.code, undefined);
    assert.equal(connectCalls, connectsBefore, 'Malformed JSON must fail before DB connect()');
  }

  // Non-request SyntaxError inside domain/DB work must NOT be converted into 400.
  throwControlSyntaxError = true;
  try {
    const res = await POST(makeRequest(JSON.stringify(validPayload)));
    assert.equal(res.status, 500);
    assert.equal((await res.json()).error, 'Không thể xử lý yêu cầu. Kiểm tra kết nối MongoDB và nhật ký máy chủ.');
  } finally {
    throwControlSyntaxError = false;
  }

  // 3. Missing or invalid Idempotency-Key must return 400.
  for (const badKey of [null, '', 'not-a-uuid']) {
    const response = await POST(makeRequest(JSON.stringify(validPayload), { key: badKey }));
    assert.equal(response.status, 400);
  }

  // 4. First valid request returns 200 (Cache-Control: no-store); retry with same key & payload returns cached result without extra writes.
  const bookingKey = randomUUID();
  const first = await POST(makeRequest(JSON.stringify(validPayload), { key: bookingKey }));
  assert.equal(first.status, 200);
  assert.equal(first.headers.get('Cache-Control'), 'no-store');
  const firstJson = await first.json();
  assert.equal(firstJson.ok, true);
  assert.equal(firstJson.appointmentId, 'appointment-1');
  await flushAfter();
  assert.deepEqual(reminderCalls, [spaA]);
  assert.deepEqual(dispatchCalls, [spaA]);
  const appointmentsAfterFirst = store.appointments.length;
  const customersAfterFirst = store.customers.length;
  const notificationsAfterFirst = store.notifications.length;
  const auditsAfterFirst = store.audits.length;
  const idempotenciesAfterFirst = store.idempotencies.length;

  const retry = await POST(makeRequest(JSON.stringify(validPayload), { key: bookingKey }));
  assert.equal(retry.status, 200);
  assert.deepEqual(await retry.json(), firstJson);
  assert.equal(store.appointments.length, appointmentsAfterFirst);
  assert.equal(store.customers.length, customersAfterFirst);
  assert.equal(store.notifications.length, notificationsAfterFirst);
  assert.equal(store.audits.length, auditsAfterFirst);
  assert.equal(store.idempotencies.length, idempotenciesAfterFirst);
  await flushAfter();

  // 5. Same Idempotency-Key with different payload returns 409 without creating any new data.
  const conflict = await POST(makeRequest(JSON.stringify({ ...validPayload, name: 'Different guest' }), { key: bookingKey }));
  assert.equal(conflict.status, 409);
  assert.equal(store.appointments.length, appointmentsAfterFirst);
  assert.equal(store.customers.length, customersAfterFirst);
  assert.equal(store.notifications.length, notificationsAfterFirst);
  assert.equal(store.audits.length, auditsAfterFirst);
  assert.equal(store.idempotencies.length, idempotenciesAfterFirst);

  // 6. PUBLIC_SPA_ID = SPA_A rejects serviceId belonging to SPA_B (404) without touching SPA_B or SPA_A.
  const appointmentsBefore = store.appointments.length;
  const controlABefore = store.controls[spaA];
  const foreignRes = await POST(makeRequest(JSON.stringify({ ...validPayload, serviceId: serviceB1 })));
  assert.equal(foreignRes.status, 404);
  const mixedRes = await POST(makeRequest(JSON.stringify({ ...validPayload, serviceId: undefined, serviceIds: [serviceA1, serviceB1] })));
  assert.equal(mixedRes.status, 404);
  assert.equal(store.controls[spaB], 0);
  assert.equal(store.controls[spaA], controlABefore);
  assert.equal(store.appointments.length, appointmentsBefore);

  // 7. Logged-in user from SPA_B (403) and CUSTOMER role (403) cannot book into SPA_A; expired session falls back to guest; SPA_A owner is recorded as USER.
  currentCookieToken = 'token-spa-b-owner';
  const spaBActorRes = await POST(makeRequest(JSON.stringify(validPayload)));
  assert.equal(spaBActorRes.status, 403);

  currentCookieToken = 'token-spa-a-customer';
  const customerActorRes = await POST(makeRequest(JSON.stringify(validPayload)));
  assert.equal(customerActorRes.status, 403);
  assert.equal(store.appointments.length, appointmentsBefore);

  currentCookieToken = 'token-spa-b-expired';
  const expiredSessionRes = await POST(makeRequest(JSON.stringify({ ...validPayload, phone: '0976543210' })));
  assert.equal(expiredSessionRes.status, 200);
  await flushAfter();
  assert.equal(store.audits[store.audits.length - 1]?.details?.actorKind, 'GUEST_CUSTOMER');
  assert.equal(store.appointments.length, appointmentsBefore + 1);

  currentCookieToken = 'token-spa-a-owner';
  const spaAOwnerRes = await POST(makeRequest(JSON.stringify({ ...validPayload, phone: '0987654321' })));
  assert.equal(spaAOwnerRes.status, 200);
  await flushAfter();
  assert.equal(store.appointments.length, appointmentsBefore + 2);
  assert.equal(store.audits[store.audits.length - 1]?.details?.actorKind, 'USER');
  assert.equal(String(store.audits[store.audits.length - 1]?.actorId), '111111111111111111111111');
  currentCookieToken = undefined;

  // 8. Independent after() errors in queueAppointmentReminders or dispatchNotifications must NOT fail/rollback committed booking (200).
  const originalConsoleError = console.error;
  let deferredLogs: unknown[][] = [];
  console.error = (...args: unknown[]) => {
    deferredLogs.push(args);
  };
  try {
    // 8a. queueAppointmentReminders throws.
    deferredLogs = [];
    queueReminderShouldThrow = true;
    dispatchShouldThrow = false;
    const countBeforeReminderFail = store.appointments.length;
    const reminderCallsBefore = reminderCalls.length;
    const dispatchCallsBefore = dispatchCalls.length;
    const reminderFailKey = randomUUID();
    const reminderFailRes = await POST(makeRequest(JSON.stringify({ ...validPayload, phone: '0911223344' }), { key: reminderFailKey }));
    assert.equal(reminderFailRes.status, 200);
    assert.equal((await reminderFailRes.json()).ok, true);
    await flushAfter();
    assert.equal(store.appointments.length, countBeforeReminderFail + 1, 'Committed booking must remain persisted when queueAppointmentReminders throws');
    assert.equal(store.idempotencies.some(row => row.key === reminderFailKey), true);
    assert.equal(reminderCalls.length, reminderCallsBefore + 1);
    assert.equal(dispatchCalls.length, dispatchCallsBefore);
    assert.ok(deferredLogs.some(args => args[0] === 'Notification dispatch deferred'));

    // 8b. dispatchNotifications throws.
    deferredLogs = [];
    queueReminderShouldThrow = false;
    dispatchShouldThrow = true;
    const countBeforeDispatchFail = store.appointments.length;
    const reminderCallsBeforeB = reminderCalls.length;
    const dispatchCallsBeforeB = dispatchCalls.length;
    const dispatchFailKey = randomUUID();
    const dispatchFailRes = await POST(makeRequest(JSON.stringify({ ...validPayload, phone: '0911223355' }), { key: dispatchFailKey }));
    assert.equal(dispatchFailRes.status, 200);
    assert.equal((await dispatchFailRes.json()).ok, true);
    await flushAfter();
    assert.equal(store.appointments.length, countBeforeDispatchFail + 1, 'Committed booking must remain persisted when dispatchNotifications throws');
    assert.equal(store.idempotencies.some(row => row.key === dispatchFailKey), true);
    assert.equal(reminderCalls.length, reminderCallsBeforeB + 1);
    assert.equal(dispatchCalls.length, dispatchCallsBeforeB + 1);
    assert.ok(deferredLogs.some(args => args[0] === 'Notification dispatch deferred'));
  } finally {
    queueReminderShouldThrow = false;
    dispatchShouldThrow = false;
    console.error = originalConsoleError;
  }

  // 9. SPACARE_WRITE_FREEZE=ON must reject POST /api/booking with 503 BEFORE connect().
  const previousFreeze = process.env.SPACARE_WRITE_FREEZE;
  process.env.SPACARE_WRITE_FREEZE = 'ON';
  try {
    const connectsBeforeFreeze = connectCalls;
    const appointmentsBeforeFreeze = store.appointments.length;
    const freezeRes = await POST(makeRequest(JSON.stringify({ ...validPayload, phone: '0911223366' })));
    assert.equal(freezeRes.status, 503);
    assert.equal(connectCalls, connectsBeforeFreeze, 'Write freeze must block before DB connect()');
    assert.equal(store.appointments.length, appointmentsBeforeFreeze);
  } finally {
    if (previousFreeze === undefined) delete process.env.SPACARE_WRITE_FREEZE;
    else process.env.SPACARE_WRITE_FREEZE = previousFreeze;
  }
} finally {
  if (previousPublicSpaId === undefined) delete process.env.PUBLIC_SPA_ID;
  else process.env.PUBLIC_SPA_ID = previousPublicSpaId;
}
