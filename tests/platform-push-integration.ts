import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { createECDH, randomBytes, randomUUID } from 'node:crypto';
import { ActivityNotification, Notification, PushDevice, Session, Control, Customer } from '../src/lib/models';
import { queueInvoiceNotifications, queueClosingReminders, queueAppointmentReminders } from '../src/lib/notification-events';
import { dispatchNotifications } from '../src/lib/notifications';
import { platformSpaOperation } from '../src/lib/platform-spas';
import type { PlatformActor } from '../src/lib/platform-auth';

export async function platformPushIntegration(actor: PlatformActor, a: any, b: any) {
  const customerA=await Customer.create({spaId:a.spaId,name:'Synthetic push A'}),customerB=await Customer.create({spaId:b.spaId,name:'Synthetic push B'});
  const queue=(spaId:string,customerId:unknown)=>mongoose.connection.transaction(async session=>{
    await Control.findOneAndUpdate({spaId},{$inc:{revision:1}},{session});
    await queueInvoiceNotifications({_id:new mongoose.Types.ObjectId(),spaId,customerId,total:50000,description:'Synthetic event'},session);
  });
  await queue(a.spaId,customerA._id);
  assert.equal(await ActivityNotification.countDocuments({spaId:a.spaId,pushState:'PENDING'}),1);
  const otherSessions=await Session.countDocuments({spaId:b.spaId});
  await platformSpaOperation(actor,'setSpaStatus',{spaId:a.spaId,active:false},randomUUID());
  assert.equal(await Session.countDocuments({spaId:a.spaId}),0);
  assert.equal(await Session.countDocuments({spaId:b.spaId}),otherSessions);
  assert.equal(await ActivityNotification.countDocuments({spaId:a.spaId,pushState:'SKIPPED'}),1);
  await queue(a.spaId,customerA._id);
  assert.equal(await ActivityNotification.countDocuments({spaId:a.spaId}),1);
  assert.equal(await queueClosingReminders(new Date('2026-10-25T22:00:00+07:00'),a.spaId),0);
  assert.equal(await queueAppointmentReminders(new Date(),a.spaId),0);
  await queue(b.spaId,customerB._id);
  const vapid=createECDH('prime256v1');vapid.generateKeys();
  const client=createECDH('prime256v1');client.generateKeys();
  for(const [spaId,userId]of [[a.spaId,a.ownerId],[b.spaId,b.ownerId]])await PushDevice.create({spaId,userId,endpoint:'https://fcm.googleapis.com/fcm/send/'+randomUUID(),keys:{p256dh:client.getPublicKey().toString('base64url'),auth:randomBytes(16).toString('base64url')}});
  const previousFetch=globalThis.fetch,envKeys=['VAPID_PUBLIC_KEY','VAPID_PRIVATE_KEY','VAPID_SUBJECT'] as const;
  const previousEnv=Object.fromEntries(envKeys.map(key=>[key,process.env[key]]));
  let sends=0;
  try{
    process.env.VAPID_PUBLIC_KEY=vapid.getPublicKey().toString('base64url');process.env.VAPID_PRIVATE_KEY=vapid.getPrivateKey().toString('base64url');process.env.VAPID_SUBJECT='https://example.test';
    globalThis.fetch=async()=>{sends++;return new Response(null,{status:201});};
    await dispatchNotifications({spaId:a.spaId});assert.equal(sends,0);
    await dispatchNotifications({spaId:b.spaId});assert.equal(sends,1);
    await platformSpaOperation(actor,'setSpaStatus',{spaId:a.spaId,active:true},randomUUID());
    await dispatchNotifications({spaId:a.spaId});assert.equal(sends,1,'Skipped events must not return after reactivation');
    assert.equal(await Notification.countDocuments({spaId:a.spaId}),0);
  }finally{
    globalThis.fetch=previousFetch;
    for(const key of envKeys){if(previousEnv[key]===undefined)delete process.env[key];else process.env[key]=previousEnv[key];}
  }
}
