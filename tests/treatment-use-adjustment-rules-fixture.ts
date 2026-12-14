import assert from 'node:assert/strict';
import { appointmentRestorationEvidence, effectiveTreatmentUseCount, normalizeAdjustmentSnapshot, treatmentUseAdjustmentProjectionFilter, treatmentUseNonPerformanceBlock, validateTreatmentUseAdjustments, verifiedTreatmentUseCount } from '../src/lib/treatment-use-adjustment-rules';

const treatmentId='a'.repeat(24),invoiceId='b'.repeat(24),useId='c'.repeat(24);
const plan={_id:treatmentId,invoiceId,packageType:'SESSIONS',totalSessions:4,remaining:3,status:'ACTIVE'};
const use={_id:useId,treatmentId,sessionNumber:1};
const spaId='d'.repeat(24),actorId='e'.repeat(24);
const returned={spaId,treatmentUseId:useId,treatmentId,invoiceId,actorId,reason:'Verified not performed',kind:'SESSION_RESTORATION',before:{effectiveUses:1,remaining:3,status:'ACTIVE'},after:{effectiveUses:0,remaining:4,status:'ACTIVE'},effectiveUseDelta:-1};
assert.equal(verifiedTreatmentUseCount(plan,[use],[]),1);
assert.equal(verifiedTreatmentUseCount({...plan,remaining:4},[use],[returned]),0);
assert.throws(()=>verifiedTreatmentUseCount({...plan,remaining:2},[use],[]),/Counter liệu trình không khớp/);
assert.throws(()=>verifiedTreatmentUseCount({...plan,remaining:4},[use],[]),/Counter liệu trình không khớp/);
assert.throws(()=>verifiedTreatmentUseCount({...plan,totalSessions:undefined},[use],[]),/Thiếu số buổi ban đầu/);
assert.throws(()=>verifiedTreatmentUseCount({...plan,remaining:3},[{...use,sessionNumber:undefined}],[]),/thiếu số thứ tự/);
assert.throws(()=>verifiedTreatmentUseCount({...plan,remaining:2},[{...use,sessionNumber:2}],[]),/không liên tục/);
const opening={_id:treatmentId,invoiceId,packageType:'SESSIONS',openingBalance:true,openingRemaining:4,remaining:3,usedSessions:1};
assert.equal(verifiedTreatmentUseCount(opening,[use],[]),1);
assert.throws(()=>verifiedTreatmentUseCount({...opening,openingRemaining:undefined},[use],[]),/Gói chuyển sổ thiếu số buổi nền/);
assert.throws(()=>verifiedTreatmentUseCount({...plan,remaining:4},[use],[{...returned,invoiceId:'d'.repeat(24)}]),/không khớp lượt gốc/);
assert.throws(()=>verifiedTreatmentUseCount({...plan,remaining:4},[use],[returned,returned]),/bị trùng/);
const time={_id:treatmentId,invoiceId,packageType:'TIME',durationMonths:6,startsOn:'2026-01-01',expiresOn:'2026-06-30',usedSessions:1,status:'ACTIVE'};
assert.equal(verifiedTreatmentUseCount(time,[use],[]),1);
assert.throws(()=>verifiedTreatmentUseCount({...time,usedSessions:0},[use],[]),/Counter TIME/);
assert.equal(verifiedTreatmentUseCount({...time,openingBalance:true},[use],[]),1);
assert.throws(()=>verifiedTreatmentUseCount({...time,openingBalance:true,startsOn:undefined},[use],[]),/thời hạn hoặc counter/);

const validState={spaId,uses:[{...use,spaId}],adjustments:[returned],plans:[{_id:treatmentId,spaId,invoiceId,packageType:'SESSIONS',totalSessions:4}],invoices:[{_id:invoiceId,spaId}],actors:[{_id:actorId,spaId}]};
const validated=validateTreatmentUseAdjustments(validState);
assert.equal(effectiveTreatmentUseCount(validState.uses,validated.validUseIds,treatmentId),0,'all projections use the same validated effective count');
for(const invalid of [
  {...returned,invoiceId:'f'.repeat(24)},
  {...returned,treatmentUseId:'f'.repeat(24)},
  {...returned,kind:'OTHER'},
  {...returned,effectiveUseDelta:1},
  {...returned,reason:''},
  {...returned,actorId:'f'.repeat(24)},
  {...returned,spaId:undefined},
  {...returned,before:undefined},
  {...returned,before:null},
  {...returned,before:{}},
  {...returned,before:[]},
  {...returned,after:undefined},
  {...returned,after:null},
  {...returned,after:{}},
  {...returned,after:[]},
  {...returned,before:{...returned.before,effectiveUses:'1'}},
  {...returned,before:{...returned.before,remaining:-1}},
  {...returned,before:{...returned.before,remaining:1.5}},
  {...returned,before:{...returned.before,status:'UNKNOWN'}},
  {...returned,before:{...returned.before,status:{toString:()=> 'ACTIVE'}}},
  {...returned,after:{...returned.after,effectiveUses:1}},
  {...returned,after:{...returned.after,remaining:3}},
  {...returned,after:{...returned.after,unexpected:true}},
]){
  const state=validateTreatmentUseAdjustments({...validState,adjustments:[invalid]});
  assert.equal(state.validUseIds.size,0);
  assert.equal(state.invalidUseIds.has(String(invalid.treatmentUseId)),true);
  assert.equal(state.invalidTreatmentIds.has(treatmentId),true);
  assert.equal(effectiveTreatmentUseCount(validState.uses,state.validUseIds,treatmentId),1,'invalid history remains counted as used');
}
const secondUse={...use,_id:'f'.repeat(24),sessionNumber:2};
const secondAdjustment={...returned,treatmentUseId:secondUse._id,before:{effectiveUses:2,remaining:2,status:'ACTIVE'},after:{effectiveUses:1,remaining:3,status:'ACTIVE'}};
const ungrouped=validateTreatmentUseAdjustments({...validState,uses:[...validState.uses,{...secondUse,spaId}],adjustments:[returned,secondAdjustment]});
assert.equal(ungrouped.validUseIds.size,0,'multiple restorations on one package without trusted group identity are invalid');
assert.equal(effectiveTreatmentUseCount([...validState.uses,{...secondUse,spaId}],ungrouped.validUseIds,treatmentId),2,'invalid grouped adjustments never reduce effective use');
const duplicate=validateTreatmentUseAdjustments({...validState,adjustments:[returned,{...returned}]});
assert.equal(duplicate.validUseIds.size,0);
assert.equal(duplicate.validUseIds.has(useId),false,'duplicate adjustment never marks the source use valid');
assert.equal(duplicate.invalidUseIds.has(useId),true,'duplicate adjustment is attributed to the affected use');
assert.equal(effectiveTreatmentUseCount(validState.uses,duplicate.validUseIds,treatmentId),1,'duplicate adjustment leaves the use counted as used');
assert.equal(duplicate.invalidTreatmentIds.has(treatmentId),true);
const wrongSourceTreatment=validateTreatmentUseAdjustments({...validState,adjustments:[{...returned,treatmentId:'f'.repeat(24)}]});
assert.equal(wrongSourceTreatment.invalidTreatmentIds.has(treatmentId),true,'wrong treatment link also flags the actual source use package');
const missingSource=validateTreatmentUseAdjustments({...validState,uses:[],adjustments:[returned]});
assert.equal(missingSource.validUseIds.size,0,'missing source use must not be inferred from adjustment.treatmentId');
assert.equal(missingSource.invalidTreatmentIds.has(treatmentId),true);

const timeSnapshot={...returned,before:{effectiveUses:1,usedSessions:1,status:'COMPLETED'},after:{effectiveUses:0,usedSessions:0,status:'ACTIVE'}};
const timeState={...validState,adjustments:[timeSnapshot],plans:[{_id:treatmentId,spaId,invoiceId,packageType:'TIME',durationMonths:6,usedSessions:0}]};
assert.equal(validateTreatmentUseAdjustments(timeState).validUseIds.has(useId),true,'TIME writer snapshot permits omitted remaining and COMPLETED to ACTIVE');
const sessionOptionalCounters={...returned,before:{effectiveUses:1,status:'ACTIVE'},after:{effectiveUses:0,status:'ACTIVE'}};
assert.equal(validateTreatmentUseAdjustments({...validState,adjustments:[sessionOptionalCounters]}).validUseIds.has(useId),false,'SESSIONS requires remaining while usedSessions may be omitted');
const beforeUndefinedNormalize={...returned.before,usedSessions:undefined};
const afterUndefinedNormalize={...returned.after,usedSessions:undefined};
assert.equal(Object.hasOwn(beforeUndefinedNormalize,'usedSessions'),true,'pre-normalized writer-shaped snapshot owns the undefined field');
assert.equal(validateTreatmentUseAdjustments({...validState,adjustments:[{...returned,before:beforeUndefinedNormalize,after:afterUndefinedNormalize}]}).validUseIds.size,0,'explicit undefined is invalid before normalization');
const normalizedBefore=normalizeAdjustmentSnapshot(beforeUndefinedNormalize),normalizedAfter=normalizeAdjustmentSnapshot(afterUndefinedNormalize);
assert.equal(Object.hasOwn(normalizedBefore,'usedSessions'),false,'normalization removes the undefined own-property');
assert.equal(Object.hasOwn(normalizedAfter,'usedSessions'),false);
assert.equal(validateTreatmentUseAdjustments({...validState,adjustments:[{...returned,before:normalizedBefore,after:normalizedAfter}]}).validUseIds.has(useId),true,'normalized optional counter remains valid by omission');
const integerCounter={...returned,before:{...returned.before,usedSessions:1},after:{...returned.after,usedSessions:0}};
assert.equal(normalizeAdjustmentSnapshot(integerCounter.before).usedSessions,1,'normalization preserves defined integer counters');
assert.equal(validateTreatmentUseAdjustments({...validState,adjustments:[integerCounter]}).validUseIds.has(useId),true);
const timeBadCounters=[
  {...timeSnapshot,before:{...timeSnapshot.before,usedSessions:'1'}},
  {...timeSnapshot,before:{...timeSnapshot.before,usedSessions:null}},
  {...timeSnapshot,before:{...timeSnapshot.before,usedSessions:-1}},
  {...timeSnapshot,before:{...timeSnapshot.before,usedSessions:1.5}},
];
for(const invalid of timeBadCounters)assert.equal(validateTreatmentUseAdjustments({...timeState,adjustments:[invalid]}).validUseIds.size,0);
const projectionFilter=treatmentUseAdjustmentProjectionFilter(spaId,[treatmentId],[useId]);
assert.equal(projectionFilter.spaId,spaId,'projection adjustment query is tenant scoped');
assert.deepEqual(projectionFilter.$or,[{treatmentId:{$in:[treatmentId]}},{treatmentUseId:{$in:[useId]}}]);

const appointmentContext=(overrides:any={})=>({spaId,treatmentId,customerId:'f'.repeat(24),serviceId:'a'.repeat(24),
  directAppointments:[],relatedAppointments:[],cancelledAuditReasons:new Map([['appt-local','Khách xác nhận hủy']]),...overrides});
const matchingAppointment={_id:'appt-local',spaId,customerId:'f'.repeat(24),serviceId:'a'.repeat(24),treatmentId,status:'CANCELLED',changeReason:'Khách xác nhận hủy'};
assert.equal(appointmentRestorationEvidence([],appointmentContext()).eligible,false,'missing appointment evidence is ambiguous');
assert.equal(appointmentRestorationEvidence([],appointmentContext({relatedAppointments:[{...matchingAppointment,status:'COMPLETED'}]})).eligible,false,'completed treatmentId-linked appointment blocks');
for(const status of ['CONFIRMED','POSTPONED','UNKNOWN'])assert.equal(appointmentRestorationEvidence([],appointmentContext({relatedAppointments:[{...matchingAppointment,status}]})).eligible,false,`${status} blocks`);
assert.equal(appointmentRestorationEvidence([],appointmentContext({relatedAppointments:[matchingAppointment]})).eligible,true,'fully matched cancelled appointment with cancellation audit is accepted as appointment evidence');
assert.equal(appointmentRestorationEvidence(['appt-local'],appointmentContext({directAppointments:[matchingAppointment]})).eligible,true,'direct appointment must be resolved and match all source links');
for(const field of ['treatmentId','customerId','serviceId']){
  const value=field==='treatmentId'?'0'.repeat(24):'1'.repeat(24);
  assert.equal(appointmentRestorationEvidence([],appointmentContext({relatedAppointments:[{...matchingAppointment,[field]:value}]})).eligible,false,`wrong ${field} blocks`);
}
assert.equal(appointmentRestorationEvidence(['appt-local'],appointmentContext()).eligible,false,'unresolved direct appointment blocks');
assert.equal(appointmentRestorationEvidence(['appt-local'],appointmentContext({directAppointments:[{...matchingAppointment,treatmentId:'0'.repeat(24)}]})).eligible,false,'direct appointment with wrong treatment blocks');
assert.equal(appointmentRestorationEvidence([],appointmentContext({relatedAppointments:[{...matchingAppointment,changeReason:''}]})).eligible,false,'cancelled status without reason blocks');
assert.equal(appointmentRestorationEvidence([],appointmentContext({relatedAppointments:[matchingAppointment],cancelledAuditReasons:new Map()})).eligible,false,'cancelled status without immutable audit blocks');
assert.equal(appointmentRestorationEvidence([],appointmentContext({relatedAppointments:[matchingAppointment],cancelledAuditReasons:new Map([['appt-local','Different cancellation reason']])})).eligible,false,'audit cancellation reason must match the appointment record');
assert.equal(appointmentRestorationEvidence([],appointmentContext({relatedAppointments:[{...matchingAppointment,spaId:'0'.repeat(24)}]})).eligible,false,'cross-spa appointment alone cannot establish evidence');
assert.equal(appointmentRestorationEvidence([],appointmentContext({relatedAppointments:[matchingAppointment,{...matchingAppointment,_id:'foreign-appt',spaId:'0'.repeat(24)}],cancelledAuditReasons:new Map([['appt-local','Khách xác nhận hủy'],['foreign-appt','Khách xác nhận hủy']])})).eligible,true,'foreign-spa appointment does not affect a valid same-spa appointment');

const useEvidence={_id:useId,treatmentId,method:'STAFF_RECORDED',performedAt:new Date(),snapshot:JSON.stringify({performedAt:new Date().toISOString(),confirmationText:'Nhân viên ghi nhận đã thực hiện'})};
assert.match(treatmentUseNonPerformanceBlock(useEvidence),/performedAt/);
assert.match(treatmentUseNonPerformanceBlock({...useEvidence,performedAt:undefined,performedBy:actorId}),/performedBy/);
assert.match(treatmentUseNonPerformanceBlock({...useEvidence,performedAt:undefined,performedBy:undefined,method:'STAFF_RECORDED'}),/STAFF_RECORDED/);
assert.match(treatmentUseNonPerformanceBlock({...useEvidence,performedAt:undefined,method:'DRAWN_SIGNATURE',snapshot:'not-json'}),/sai cấu trúc/);
assert.match(treatmentUseNonPerformanceBlock({...useEvidence,performedAt:undefined,method:'DRAWN_SIGNATURE',snapshot:''}),/thiếu snapshot/);
assert.match(treatmentUseNonPerformanceBlock({...useEvidence,performedAt:undefined,method:'DRAWN_SIGNATURE',snapshot:JSON.stringify({performedAt:'2026-12-08'})}),/xác nhận thực hiện/);
assert.match(treatmentUseNonPerformanceBlock({...useEvidence,performedAt:undefined,method:'DRAWN_SIGNATURE',snapshot:JSON.stringify({state:'unknown'})}),/không có loại bằng chứng/i);
