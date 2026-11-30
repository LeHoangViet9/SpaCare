import { Spa } from '../src/lib/models';
(Spa as any).findOne=(filter:any)=>({select:()=>({session:async()=>({_id:filter._id,active:true}),then:(resolve:any)=>Promise.resolve({_id:filter._id,active:true}).then(resolve)})});
import assert from 'node:assert/strict';
import { createECDH, createDecipheriv, createHmac, createPublicKey, randomBytes, verify } from 'node:crypto';
import { encryptPush, vapidAuthorization, sendPush } from '../src/lib/web-push';
import { allowedPushEndpoint, pushInput, urlBase64ToUint8Array } from '../src/lib/push-validation';
import { ActivityNotification, Day, Notification, PushDevice, User } from '../src/lib/models';
import { dispatchNotifications } from '../src/lib/notifications';

// Test urlBase64ToUint8Array with URL-safe chars (- and _) across all valid Base64 padding lengths
// 1. Length % 4 == 3 (e.g. 87-character unpadded P-256 public key needing 1 '=')
const sample87 = 'BH-rwHhEbGhDRBDqIh9G9K6F4GF0F8P0EaEiNMy5FeJpxG4eC_DQiS8hPK5Xf3WY7oP1nHAXJYTQz4CYvO5X-A_'; // contains - and _
assert.ok(sample87.includes('-') && sample87.includes('_'));
assert.equal(sample87.length % 4, 3);
const decoded87 = urlBase64ToUint8Array(sample87);
assert.deepEqual(Buffer.from(decoded87), Buffer.from(sample87, 'base64url'));

// 2. Length % 4 == 2 (e.g. 22-character auth token needing 2 '=')
const sample22 = 'a-b_c-d_e-f_g-h_i-j_12';
assert.ok(sample22.includes('-') && sample22.includes('_'));
assert.equal(sample22.length % 4, 2);
const decoded22 = urlBase64ToUint8Array(sample22);
assert.deepEqual(Buffer.from(decoded22), Buffer.from(sample22, 'base64url'));

// 3. Length % 4 == 0 (e.g. 16-character string needing 0 '=')
const sample16 = 'ab-_cd-_ef-_gh-_';
assert.ok(sample16.includes('-') && sample16.includes('_'));
assert.equal(sample16.length % 4, 0);
const decoded16 = urlBase64ToUint8Array(sample16);
assert.deepEqual(Buffer.from(decoded16), Buffer.from(sample16, 'base64url'));

const ua = createECDH('prime256v1'); ua.generateKeys();
const vapid = createECDH('prime256v1'); vapid.generateKeys();
const subscription = { endpoint: 'https://fcm.googleapis.com/fcm/send/example',
  keys: { p256dh: ua.getPublicKey().toString('base64url'), auth: randomBytes(16).toString('base64url') } };
const config = { subject: 'https://example.test', publicKey: vapid.getPublicKey().toString('base64url'), privateKey: vapid.getPrivateKey().toString('base64url') };
assert.ok(pushInput.safeParse(subscription).success);
for (const endpoint of ['http://fcm.googleapis.com/x', 'https://localhost/x', 'https://127.0.0.1/x',
  'https://fcm.googleapis.com.evil.test/x', 'https://user:pass@fcm.googleapis.com/x', 'https://fcm.googleapis.com:444/x']) {
  assert.equal(allowedPushEndpoint(endpoint), false);
}
assert.ok(allowedPushEndpoint('https://web.push.apple.com/test'));
assert.ok(allowedPushEndpoint('https://api.push.apple.com/3/device/test'));
assert.ok(allowedPushEndpoint('https://android.googleapis.com/gcm/send/test'));
assert.ok(allowedPushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/test'));
const payload = JSON.stringify({ title: 'Lịch hẹn mới', body: 'Mở SpaCare', tag: 'booking-test' });
const encrypted = encryptPush(subscription, payload);
assert.notDeepEqual(encryptPush(subscription, payload), encrypted, 'Each delivery uses fresh salt and ephemeral keys');
assert.equal(encrypted.readUInt32BE(16), 4096);
const serverKey = encrypted.subarray(21, 21 + encrypted[20]);
// Independent receiver-side derivation decrypts the exact RFC aes128gcm record.
const hkdf = (salt: Buffer, input: Buffer, info: Buffer, length: number) => {
  const prk = createHmac('sha256', salt).update(input).digest();
  return createHmac('sha256', prk).update(info).update(Buffer.from([1])).digest().subarray(0, length);
};
const ikm = hkdf(Buffer.from(subscription.keys.auth, 'base64url'), ua.computeSecret(serverKey),
  Buffer.concat([Buffer.from('WebPush: info\0'), ua.getPublicKey(), serverKey]), 32);
const salt = encrypted.subarray(0, 16);
const key = hkdf(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16);
const nonce = hkdf(salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12);
const decipher = createDecipheriv('aes-128-gcm', key, nonce);
decipher.setAuthTag(encrypted.subarray(-16));
const decrypted = Buffer.concat([decipher.update(encrypted.subarray(21 + encrypted[20], -16)), decipher.final()]);
assert.equal(decrypted.at(-1), 2);
assert.equal(decrypted.subarray(0, -1).toString(), payload);
const authorization = vapidAuthorization(subscription.endpoint, config);
const token = authorization.match(/^vapid t=(.*), k=/)![1];
const [header, claims, signature] = token.split('.');
const pub = vapid.getPublicKey();
const publicKey = createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256',
  x: pub.subarray(1, 33).toString('base64url'), y: pub.subarray(33).toString('base64url') } });
assert.ok(verify('sha256', Buffer.from(`${header}.${claims}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64url')));
assert.equal(JSON.parse(Buffer.from(claims, 'base64url').toString()).aud, 'https://fcm.googleapis.com');
let calls = 0;
globalThis.fetch = async (_url, options) => {
  calls++;
  assert.equal(options?.redirect, 'error');
  assert.equal((options?.headers as any)['Content-Encoding'], 'aes128gcm');
  return new Response(null, { status: 410 });
};
await assert.rejects(sendPush(subscription, payload, config), (error: any) => error.statusCode === 410);
await assert.rejects(sendPush({ ...subscription, endpoint: 'https://localhost/x' }, payload, config));
assert.equal(calls, 1, 'Never contact a supplied private/arbitrary endpoint');

process.env.VAPID_PUBLIC_KEY = config.publicKey; process.env.VAPID_PRIVATE_KEY = config.privateKey; process.env.VAPID_SUBJECT = config.subject;
let row: any = { _id: 'notice', spaId: 'spa', userId: 'owner', appointmentId: 'booking', url: '/workspace/appointments?search=booking' };
let claimed = 0, sent = 0, deleted = 0;
(ActivityNotification as any).findOneAndUpdate = async () => null;
(Notification as any).findOneAndUpdate = async (filter: any, update: any) => {
  assert.equal(filter.spaId, 'spa'); assert.equal(filter.userId, 'owner');
  assert.equal(filter.pushState, 'PENDING'); assert.equal(update.$inc.attempts, 1);
  if (claimed++) return null;
  return row;
};
(Notification as any).updateOne = async () => { sent++; };
(User as any).exists = async (filter: any) => { assert.equal(filter.active, true); assert.deepEqual(filter.role, { $in: ['OWNER', 'STAFF'] }); return true; };
for(const model of [Notification,ActivityNotification])(model as any).exists=async(filter:any)=>{assert.equal(filter.pushState,'PENDING');return true;};
(PushDevice as any).find = (filter: any) => { assert.equal(filter.userId, 'owner'); return { limit: async () => [{ _id: 'device', ...subscription }] }; };
(PushDevice as any).deleteOne = async () => { deleted++; };
await dispatchNotifications({ spaId: 'spa', userId: 'owner' });
assert.equal(deleted, 1, 'Expired subscriptions on 410 Gone are removed'); assert.equal(sent, 1);

// HTTP 400 with permanent invalid token reason (e.g. BadDeviceToken) -> MUST delete
claimed = 0; sent = 0; deleted = 0;
globalThis.fetch = async () => new Response(JSON.stringify({ reason: 'BadDeviceToken' }), { status: 400 });
await dispatchNotifications({ spaId: 'spa', userId: 'owner' });
assert.equal(deleted, 1, 'Permanent invalid token on 400 Bad Request is removed');

// HTTP 400 with InvalidRegistration -> MUST delete
claimed = 0; sent = 0; deleted = 0;
globalThis.fetch = async () => new Response('InvalidRegistration', { status: 400 });
await dispatchNotifications({ spaId: 'spa', userId: 'owner' });
assert.equal(deleted, 1, 'InvalidRegistration on 400 Bad Request is removed');

// HTTP 400 with payload/config or unclassified reason (e.g. PayloadTooLarge) -> MUST NOT delete
claimed = 0; sent = 0; deleted = 0;
globalThis.fetch = async () => new Response('PayloadTooLarge', { status: 400 });
await dispatchNotifications({ spaId: 'spa', userId: 'owner' });
assert.equal(deleted, 0, 'Payload or configuration error on 400 must NOT delete device subscription');
assert.equal(sent, 0, 'Must remain queued for retry');

// HTTP 400 with empty body (unknown reason) -> MUST NOT delete
claimed = 0; sent = 0; deleted = 0;
globalThis.fetch = async () => new Response(null, { status: 400 });
await dispatchNotifications({ spaId: 'spa', userId: 'owner' });
assert.equal(deleted, 0, 'Unclassified 400 error must NOT delete device subscription');

// Transient 503 error -> MUST NOT delete
claimed = 0; sent = 0; deleted = 0;
globalThis.fetch = async () => new Response(null, { status: 503 });
await dispatchNotifications({ spaId: 'spa', userId: 'owner' });
assert.equal(deleted, 0, 'Transient 503 error must NOT delete device subscription');
assert.equal(sent, 0, 'Transient failures remain queued');


// Deliver actual booking/invoice content, permit staff bookings, and suppress closed-day reminders.
const decoded:any[]=[];const saved:any[]=[];
const bookings:any[]=[{_id:'book-staff',spaId:'spa',userId:'staff',title:'Booking',body:'Guest - 0912345678 - Service - 14:17',url:'/workspace/appointments?search=book'}];
const activities:any[]=[{_id:'invoice-owner',spaId:'spa',userId:'owner',kind:'INVOICE_CREATED',title:'Invoice',body:'Guest - Total 350.000',url:'/workspace/invoices?search=invoice'},
 {_id:'invoice-staff',spaId:'spa',userId:'staff',kind:'INVOICE_CREATED',title:'Private invoice',body:'Do not deliver'},
 {_id:'closed-day',spaId:'spa',userId:'owner',kind:'DAY_CLOSE',day:new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Ho_Chi_Minh'}),title:'Close day',body:'Already closed'}];
(Notification as any).findOneAndUpdate=async()=>bookings.shift()||null;
(ActivityNotification as any).findOneAndUpdate=async()=>activities.shift()||null;
(Notification as any).updateOne=(filter:any,update:any)=>{saved.push({filter,update});return Promise.resolve({});};
(ActivityNotification as any).updateOne=(filter:any,update:any)=>{saved.push({filter,update});return Promise.resolve({});};
(User as any).exists=async(filter:any)=>{assert.equal(filter.active,true);return filter._id==='owner'||(filter._id==='staff'&&Array.isArray(filter.role?.$in)&&filter.role.$in.includes('STAFF'));};
(Day as any).findOne=(filter:any)=>({
 select:()=>({lean:async()=>filter.day===new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Ho_Chi_Minh'})?{status:'CLOSED'}:null})
});
(PushDevice as any).find=()=>({limit:async()=>[{_id:'device',...subscription}]});
globalThis.fetch=async(_url,options)=>{
 const bytes=Buffer.from(options!.body as Uint8Array);const peer=bytes.subarray(21,21+bytes[20]);
 const material=hkdf(Buffer.from(subscription.keys.auth,'base64url'),ua.computeSecret(peer),Buffer.concat([Buffer.from('WebPush: info\0'),ua.getPublicKey(),peer]),32);
 const aesKey=hkdf(bytes.subarray(0,16),material,Buffer.from('Content-Encoding: aes128gcm\0'),16);
 const aesNonce=hkdf(bytes.subarray(0,16),material,Buffer.from('Content-Encoding: nonce\0'),12);
 const cipher=createDecipheriv('aes-128-gcm',aesKey,aesNonce);cipher.setAuthTag(bytes.subarray(-16));
 const text=Buffer.concat([cipher.update(bytes.subarray(21+bytes[20],-16)),cipher.final()]);decoded.push(JSON.parse(text.subarray(0,-1).toString()));
 return new Response(null,{status:201});
};
await dispatchNotifications({spaId:'spa'});
assert.equal(decoded.length,2);assert.equal(decoded[0].body,'Guest - 0912345678 - Service - 14:17');assert.equal(decoded[1].body,'Guest - Total 350.000');
assert.notEqual(decoded[0].tag,decoded[1].tag);assert.ok(saved.find(item=>item.filter._id==='closed-day')?.update.readAt);

// A stale open day is still pushed; closed books are suppressed and retry does not create duplicates.
const closingDayRows:any[]=[
 {_id:'old-open-day',spaId:'spa',userId:'owner',kind:'DAY_CLOSE',day:'2026-10-28',title:'Close Oct 28',body:'Book is still open',pushState:'PENDING'},
 {_id:'old-closed-day',spaId:'spa',userId:'owner',kind:'DAY_CLOSE',day:'2026-10-27',title:'Close Oct 27',body:'Book already closed',pushState:'PENDING'}
];
const claimedClosingRows=new Set<string>();
(ActivityNotification as any).findOneAndUpdate=async()=>{
 const pending=closingDayRows.find(item=>item.pushState==='PENDING'&&!claimedClosingRows.has(item._id));
 if(pending)claimedClosingRows.add(pending._id);
 return pending||null;
};
(Day as any).findOne=(filter:any)=>({
 select:()=>({lean:async()=>filter.day==='2026-10-27'?{status:'CLOSED'}:filter.day==='2026-10-28'?{status:'OPEN'}:null})
});
(ActivityNotification as any).updateOne=(filter:any,update:any)=>{
 saved.push({filter,update});
 const item=closingDayRows.find(row=>row._id===filter._id);
 if(item)Object.assign(item,update);
 return Promise.resolve({});
};
decoded.length=0;
const recordCountBeforeRetry=closingDayRows.length;
await dispatchNotifications({spaId:'spa',userId:'owner'});
assert.deepEqual(decoded.map(item=>item.title),['Close Oct 28'],'An old OPEN day must still trigger push');
assert.equal(closingDayRows.find(item=>item._id==='old-closed-day')?.readAt instanceof Date,true,'A CLOSED day is suppressed');
assert.equal(closingDayRows.find(item=>item._id==='old-open-day')?.pushState,'SENT');
await dispatchNotifications({spaId:'spa',userId:'owner'});
assert.equal(decoded.length,1,'Retry must not push the same event again');
assert.equal(closingDayRows.length,recordCountBeforeRetry,'Dispatch retries must not create duplicate notification records');


// Reminders expire at arrival and cannot survive cancellation, rescheduling or reassignment.
const {Appointment}=await import('../src/lib/models');
const arrival=new Date(Date.now()+600000),changed=new Date(Date.now()+500000),pastArrival=new Date(Date.now()-60000);
const reminder=(id:string,userId='staff',start=arrival)=>({_id:id,spaId:'spa',userId,kind:'APPOINTMENT_REMINDER',appointmentId:id,appointmentStartAt:start,title:'Upcoming',body:'Guest at 14:17',url:'/workspace/appointments'});
activities.push(reminder('valid'),reminder('cancelled'),reminder('rescheduled'),reminder('expired','staff',pastArrival),reminder('reassigned'),reminder('owner-private','owner'));
(ActivityNotification as any).findOneAndUpdate=async()=>activities.shift()||null;
(Appointment as any).findOne=(filter:any)=>({select:()=>({lean:async()=>filter._id==='cancelled'?null:{startAt:filter._id==='rescheduled'?changed:filter._id==='expired'?pastArrival:arrival,bookingSource:['reassigned','owner-private'].includes(filter._id)?undefined:'PUBLIC_WEB',staffId:'different-staff'}})});
decoded.length=0;saved.length=0;const ttls:number[]=[];const decryptingFetch=globalThis.fetch;
globalThis.fetch=async(url,options)=>{ttls.push(Number((options!.headers as any).TTL));return decryptingFetch(url,options);};
await dispatchNotifications({spaId:'spa'});
assert.equal(decoded.length,2);assert.ok(ttls.every(ttl=>ttl>0&&ttl<=600));
for(const id of ['cancelled','rescheduled','expired','reassigned'])assert.ok(saved.find(item=>item.filter._id===id)?.update.readAt);
