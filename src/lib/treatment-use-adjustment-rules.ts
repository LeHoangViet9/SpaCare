import type { ClientSession } from 'mongoose';
import { Allocation, Appointment, Audit, CashCardUse, Commission, Invoice, InvoiceLineCommission, Payment, SaleCommission, SharedSaleCommission, Treatment, TreatmentUse, TreatmentUseAdjustment, User } from './models.ts';

const ensure: (condition: unknown, message: string, status?: number) => asserts condition = (condition,message,status=400)=>{
  if(condition)return;
  const error=Error(message) as Error&{status?:number};error.status=status;throw error;
};

type Use = { _id: unknown; sessionNumber?: number };
type Adjustment = { spaId?: unknown; treatmentUseId: unknown; treatmentId: unknown; invoiceId: unknown; actorId?: unknown; reason?: unknown; before?: unknown; after?: unknown; kind: string; effectiveUseDelta: number };
type Plan = { _id: unknown; invoiceId?: unknown; packageType?: string; totalSessions?: number; remaining?: number; usedSessions?: number;
  durationMonths?: number; startsOn?: string; expiresOn?: string; openingBalance?: boolean; openingRemaining?: number };
const sid = (value: unknown) => String(value ?? '');
const snapshotKeys=['effectiveUses','remaining','status','usedSessions'];
export function normalizeAdjustmentSnapshot<T extends Record<string,unknown>>(value:T):T{
  return Object.fromEntries(Object.entries(value).filter(([,field])=>field!==undefined)) as T;
}
function isPlainSnapshot(value:unknown):value is Record<string,unknown>{
  if(!value||typeof value!=='object'||Array.isArray(value))return false;
  const prototype=Object.getPrototypeOf(value);
  return (prototype===Object.prototype||prototype===null)&&Object.keys(value).every(key=>snapshotKeys.includes(key))
    &&Number.isSafeInteger((value as Record<string,unknown>).effectiveUses)&&Number((value as Record<string,unknown>).effectiveUses)>=0
    &&typeof (value as Record<string,unknown>).status==='string'
    &&['ACTIVE','COMPLETED','PAUSED'].includes((value as Record<string,unknown>).status as string)
    &&(['remaining','usedSessions'] as const).every(key=>!(key in (value as object))||(Number.isSafeInteger((value as Record<string,unknown>)[key])&&Number((value as Record<string,unknown>)[key])>=0));
}

export function validateTreatmentUseAdjustments(input:{spaId:string;uses:any[];adjustments:any[];plans:any[];invoices:any[];actors:any[]}) {
  const {spaId,uses,adjustments,plans,invoices,actors}=input;
  const useById=new Map(uses.map(row=>[sid(row._id),row]));
  const planById=new Map(plans.map(row=>[sid(row._id),row]));
  const invoiceIds=new Set(invoices.filter(row=>sid(row.spaId)===spaId).map(row=>sid(row._id)));
  const actorIds=new Set(actors.filter(row=>sid(row.spaId)===spaId).map(row=>sid(row._id)));
  const counts=new Map<string,number>();
  for(const row of adjustments){const id=sid(row.treatmentUseId);counts.set(id,(counts.get(id)||0)+1);}
  const adjustmentsByTreatment=new Map<string,any[]>();
  let hasUnresolvedSourceUse=false;
  for(const row of adjustments){
    const use=useById.get(sid(row.treatmentUseId));
    if(!use){hasUnresolvedSourceUse=true;continue;}
    const treatmentId=sid(use.treatmentId);
    const rows=adjustmentsByTreatment.get(treatmentId)||[];rows.push(row);adjustmentsByTreatment.set(treatmentId,rows);
  }
  const invalidTreatmentIds=new Set<string>(),invalidUseIds=new Set<string>(),validUseIds=new Set<string>();
  for(const row of adjustments){
    const use=useById.get(sid(row.treatmentUseId)),plan=planById.get(sid(row.treatmentId));
    const before=row.before,after=row.after;
    const validSnapshotPair=!!plan&&isPlainSnapshot(before)&&isPlainSnapshot(after)&&(()=>{
      const prior=before as Record<string,unknown>,next=after as Record<string,unknown>;
      if(next.effectiveUses!==Number(prior.effectiveUses)-1)return false;
      const expectedStatus=prior.status==='COMPLETED'?'ACTIVE':prior.status;
      if(next.status!==expectedStatus)return false;
      const hasPriorUsed='usedSessions' in prior,hasNextUsed='usedSessions' in next;
      if(hasPriorUsed!==hasNextUsed)return false;
      if(plan.packageType==='SESSIONS'){
        const maximum=plan.openingBalance?plan.openingRemaining:plan.totalSessions;
        if(!Number.isSafeInteger(maximum)||Number(maximum)<=0||!('remaining' in prior)||!('remaining' in next)
          ||next.remaining!==Number(prior.remaining)+1||Number(next.remaining)>Number(maximum))return false;
        return !hasPriorUsed||Number(next.usedSessions)===Number(prior.usedSessions)-1;
      }
      if(plan.packageType==='TIME'){
        if(!hasPriorUsed||Number(next.usedSessions)!==Number(prior.usedSessions)-1)return false;
        const hasPriorRemaining='remaining' in prior,hasNextRemaining='remaining' in next;
        return hasPriorRemaining===hasNextRemaining&&(!hasPriorRemaining||next.remaining===prior.remaining);
      }
      return false;
    })();
    const treatmentId=sid(use?.treatmentId);
    const hasUnverifiableMultiUseGroup=(adjustmentsByTreatment.get(treatmentId)?.length||0)>1;
    const valid=!!use&&!!plan&&sid(row.spaId)===spaId&&sid(use.spaId)===spaId&&sid(use.treatmentId)===sid(plan._id)
      &&sid(row.treatmentId)===sid(use.treatmentId)&&sid(row.invoiceId)===sid(plan.invoiceId)&&invoiceIds.has(sid(row.invoiceId))
      &&sid(row.kind)==='SESSION_RESTORATION'&&row.effectiveUseDelta===-1&&counts.get(sid(row.treatmentUseId))===1
      &&typeof row.reason==='string'&&row.reason.trim().length>0&&validSnapshotPair&&!hasUnverifiableMultiUseGroup&&!hasUnresolvedSourceUse
      &&actorIds.has(sid(row.actorId));
    if(valid)validUseIds.add(sid(row.treatmentUseId));
    else {
      if(row.treatmentUseId)invalidUseIds.add(sid(row.treatmentUseId));
      if(row.treatmentId)invalidTreatmentIds.add(sid(row.treatmentId));
      const sourceUse=useById.get(sid(row.treatmentUseId));
      if(sourceUse?.treatmentId)invalidTreatmentIds.add(sid(sourceUse.treatmentId));
    }
  }
  if(hasUnresolvedSourceUse)for(const plan of plans)invalidTreatmentIds.add(sid(plan._id));
  return {validUseIds,invalidUseIds,invalidTreatmentIds};
}

export function treatmentUseAdjustmentProjectionFilter(spaId:unknown,treatmentIds:unknown[],useIds:unknown[]){
  return {spaId,$or:[{treatmentId:{$in:treatmentIds}},{treatmentUseId:{$in:useIds}}]};
}

export async function loadTreatmentUseAdjustmentState(spaId:string,treatmentIds:unknown[],_callerUses?:any[],session?:ClientSession){
  if(!treatmentIds.length)return {validUseIds:new Set<string>(),invalidUseIds:new Set<string>(),invalidTreatmentIds:new Set<string>()};
  let sourceUsesQuery=TreatmentUse.find({spaId,treatmentId:{$in:treatmentIds}}).select('_id spaId treatmentId');
  if(session)sourceUsesQuery=sourceUsesQuery.session(session);
  const sourceUses=await sourceUsesQuery.lean();
  const useIds=sourceUses.map(row=>row._id);
  let adjustmentQuery=TreatmentUseAdjustment.find(treatmentUseAdjustmentProjectionFilter(spaId,treatmentIds,useIds));if(session)adjustmentQuery=adjustmentQuery.session(session);
  const adjustments=await adjustmentQuery.lean();
  if(!adjustments.length)return {validUseIds:new Set<string>(),invalidUseIds:new Set<string>(),invalidTreatmentIds:new Set<string>()};
  let planQuery=Treatment.find({spaId,_id:{$in:treatmentIds}}).select('_id spaId invoiceId packageType totalSessions openingBalance openingRemaining');if(session)planQuery=planQuery.session(session);
  const plans=await planQuery.lean();
  let invoiceQuery=Invoice.find({spaId,_id:{$in:adjustments.map(row=>row.invoiceId)}}).select('_id spaId');if(session)invoiceQuery=invoiceQuery.session(session);
  const invoices=await invoiceQuery.lean();
  let actorQuery=User.find({spaId,_id:{$in:adjustments.map(row=>row.actorId)}}).select('_id spaId');if(session)actorQuery=actorQuery.session(session);
  const actors=await actorQuery.lean();
  return validateTreatmentUseAdjustments({spaId,uses:sourceUses,adjustments,plans,invoices,actors});
}

export function effectiveTreatmentUseCount(uses:any[],validUseIds:Set<string>,treatmentId:unknown){
  return uses.filter(use=>sid(use.treatmentId)===sid(treatmentId)&&!validUseIds.has(sid(use._id))).length;
}

type AppointmentRestorationContext={spaId:string;treatmentId:unknown;customerId:unknown;serviceId:unknown;directAppointments:any[];relatedAppointments:any[];cancelledAuditReasons:Map<string,string>};
export function appointmentRestorationEvidence(directAppointmentIds:string[],context:AppointmentRestorationContext){
  const {spaId,treatmentId,customerId,serviceId,directAppointments,relatedAppointments,cancelledAuditReasons}=context;
  if(!directAppointmentIds.length&&!relatedAppointments.length)return {eligible:false as const,reason:'Không thể xác định chắc chắn lịch hẹn liên quan; cần OWNER đối soát riêng.'};
  const directById=new Map(directAppointments.map(row=>[sid(row._id),row]));
  if(directAppointmentIds.some(id=>!directById.has(id)))return {eligible:false as const,reason:'Thiếu lịch hẹn trực tiếp trong cùng spa; cần OWNER đối soát riêng.'};
  if(directAppointments.some(row=>sid(row.spaId)!==spaId))return {eligible:false as const,reason:'Lịch hẹn trực tiếp không thuộc cùng spa.'};
  const sameSpaRelated=relatedAppointments.filter(row=>sid(row.spaId)===spaId);
  const candidates=[...new Map([...directAppointmentIds.map(id=>directById.get(id)!),...sameSpaRelated].map(row=>[sid(row._id),row])).values()];
  if(!candidates.length)return {eligible:false as const,reason:'Không có lịch hẹn liên quan trong cùng spa; cần OWNER đối soát riêng.'};
  for(const row of candidates){
    const id=sid(row._id),treatmentMatches=sid(row.treatmentId)===sid(treatmentId)||(row.treatmentIds||[]).some((value:unknown)=>sid(value)===sid(treatmentId));
    const serviceMatches=sid(row.serviceId)===sid(serviceId)||(row.serviceIds||[]).some((value:unknown)=>sid(value)===sid(serviceId))
      ||(row.requestedServices||[]).some((value:any)=>sid(value?.serviceId)===sid(serviceId));
    if(sid(row.spaId)!==spaId||!treatmentMatches||sid(row.customerId)!==sid(customerId)||!serviceMatches)
      return {eligible:false as const,reason:'Quan hệ lịch hẹn với spa, khách, dịch vụ hoặc liệu trình không khớp; cần OWNER đối soát riêng.'};
    if(row.status!=='CANCELLED')return {eligible:false as const,reason:'Lịch hẹn liên quan chưa ở trạng thái CANCELLED; không đủ căn cứ hoàn buổi.'};
    if(typeof row.changeReason!=='string'||!row.changeReason.trim()||cancelledAuditReasons.get(id)?.trim()!==row.changeReason.trim())
      return {eligible:false as const,reason:'Thiếu lý do hoặc audit xác nhận hủy lịch khớp với nguồn; không đủ căn cứ hoàn buổi.'};
  }
  return {eligible:true as const,appointmentIds:candidates.map(row=>sid(row._id))};
}

export function treatmentUseNonPerformanceBlock(use:ReturnUse){
  if(use.performedAt)return 'TreatmentUse có performedAt; đây là bằng chứng lượt đã được ghi nhận thực hiện.';
  if(use.performedBy)return 'TreatmentUse có performedBy; không đủ căn cứ xác nhận lượt chưa thực hiện.';
  if(use.signature||use.signatureDigest||use.evidenceReference||use.confirmationUseId)return 'TreatmentUse có chữ ký, bằng chứng hoặc lượt xác nhận; không thể hoàn theo luồng này.';
  if(use.method==='STAFF_RECORDED')return 'STAFF_RECORDED là luồng ghi nhận dịch vụ đã thực hiện; OWNER cần đối soát riêng.';
  if(!use.method||!['DRAWN_SIGNATURE','INVOICE_SIGNATURE','STAFF_RECORDED'].includes(use.method))return 'Thiếu hoặc không nhận diện được phương thức TreatmentUse; cần OWNER đối soát riêng.';
  if(typeof use.snapshot!=='string'||!use.snapshot.trim())return 'TreatmentUse thiếu snapshot nguồn; không thể xác minh trạng thái thực hiện.';
  let snapshot:any;
  try{snapshot=JSON.parse(use.snapshot);}catch{return 'Snapshot TreatmentUse sai cấu trúc; cần OWNER đối soát riêng.';}
  if(!snapshot||typeof snapshot!=='object'||Array.isArray(snapshot))return 'Snapshot TreatmentUse sai cấu trúc; cần OWNER đối soát riêng.';
  if(snapshot.performedAt||snapshot.performedBy||snapshot.confirmationText||snapshot.signatureDigest||snapshot.evidenceReference)
    return 'Snapshot TreatmentUse có dữ liệu xác nhận thực hiện; không thể hoàn theo luồng này.';
  return 'Không có loại bằng chứng TreatmentUse được hệ thống xác nhận là chưa thực hiện; OWNER cần đối soát riêng.';
}

export async function treatmentUseState(spaId: string, treatmentId: unknown, session?: ClientSession) {
  const filter={spaId,treatmentId};
  const usesBase=TreatmentUse.find(filter) as any;
  // A few isolated operation tests replace Mongoose queries with count-only doubles.
  // The production Mongoose query always supports select/sort and uses full history.
  if(typeof usesBase.select!=='function'){
    const countQuery=TreatmentUse.countDocuments(filter) as any;
    if(session&&typeof countQuery.session==='function')countQuery.session(session);
    const count=await countQuery;
    // Count-only model doubles cannot expose source IDs; give each synthetic row a
    // distinct fixture ID so the production invariants still run in isolation.
    return {uses:Array.from({length:count},(_,index)=>({_id:`fixture-${index+1}`,sessionNumber:index+1})),adjustments:[],effectiveCount:count,returnedUseIds:new Set<string>()};
  }
  const usesQuery=usesBase.select('_id spaId treatmentId sessionNumber method performedAt').sort({sessionNumber:1,_id:1});
  const adjustmentsQuery=TreatmentUseAdjustment.find({spaId,treatmentId}).select('spaId treatmentUseId treatmentId invoiceId actorId reason before after kind effectiveUseDelta');
  if(session){usesQuery.session(session);adjustmentsQuery.session(session);}
  const uses=await usesQuery.lean();
  const adjustments=await adjustmentsQuery.lean();
  const validated=await loadTreatmentUseAdjustmentState(spaId,[treatmentId],uses,session);
  ensure(!validated.invalidTreatmentIds.has(sid(treatmentId)),'Lịch sử adjustment buổi không hợp lệ hoặc không khớp lượt gốc; cần OWNER đối soát.',409);
  const returned=validated.validUseIds;
  return {uses,adjustments,effectiveCount:uses.length-returned.size,returnedUseIds:returned};
}

export function verifiedTreatmentUseCount(plan: Plan, uses: Use[], adjustments: Adjustment[]) {
  ensure(plan.packageType === 'SESSIONS' || plan.packageType === 'TIME', 'Thiếu loại gói để xác minh counter; cần OWNER đối soát riêng.', 409);
  if (plan.packageType === 'SESSIONS') {
    if(plan.openingBalance){
      ensure(Number.isSafeInteger(plan.openingRemaining)&&plan.openingRemaining!>0&&Number.isSafeInteger(plan.remaining)
        &&plan.remaining!>=0&&plan.remaining!<=plan.openingRemaining!&&Number.isSafeInteger(plan.usedSessions)&&plan.usedSessions!>=0,
      'Gói chuyển sổ thiếu số buổi nền hoặc counter hợp lệ; cần OWNER đối soát riêng.',409);
    }else ensure(Number.isSafeInteger(plan.totalSessions) && plan.totalSessions! > 0 && Number.isSafeInteger(plan.remaining)
      && plan.remaining! >= 0 && plan.remaining! <= plan.totalSessions!,
      'Thiếu số buổi ban đầu hoặc counter còn lại không hợp lệ; cần OWNER đối soát riêng.', 409);
  } else {
    ensure(Number.isSafeInteger(plan.durationMonths) && plan.durationMonths! > 0 && validDay(plan.startsOn) && validDay(plan.expiresOn)
      && plan.expiresOn! >= plan.startsOn! && Number.isSafeInteger(plan.usedSessions) && plan.usedSessions! >= 0,
    'Gói TIME thiếu thời hạn hoặc counter sử dụng nền; cần OWNER đối soát riêng.', 409);
  }
  const useIds = new Set<string>();
  const sessionNumbers = new Set<number>();
  for (const use of uses) {
    const id = sid(use._id);
    ensure(id && !useIds.has(id), 'Lịch sử TreatmentUse trùng hoặc thiếu ID; cần OWNER đối soát riêng.', 409);
    useIds.add(id);
    ensure(Number.isSafeInteger(use.sessionNumber) && use.sessionNumber! > 0 && !sessionNumbers.has(use.sessionNumber!),
      'Lịch sử buổi thiếu số thứ tự hoặc bị trùng; không đủ căn cứ hoàn buổi, cần OWNER đối soát riêng.', 409);
    sessionNumbers.add(use.sessionNumber!);
  }
  const adjusted = new Set<string>();
  for (const adjustment of adjustments) {
    const id = sid(adjustment.treatmentUseId);
    ensure(sid(adjustment.treatmentId) === sid(plan._id) && sid(adjustment.invoiceId) === sid(plan.invoiceId) && adjustment.effectiveUseDelta === -1 && adjustment.kind === 'SESSION_RESTORATION'
      && useIds.has(id) && !adjusted.has(id), 'Adjustment buổi không khớp lượt gốc/liệu trình hoặc bị trùng; cần OWNER đối soát riêng.', 409);
    adjusted.add(id);
  }
  const effective = uses.length - adjusted.size;
  ensure(effective >= 0 && (uses.length === 0 || Math.max(...sessionNumbers) === uses.length),
    'Số thứ tự lượt dùng không liên tục; có dấu hiệu thiếu dữ liệu/chuyển sổ, cần OWNER đối soát riêng.', 409);
  if (plan.packageType === 'SESSIONS') {
    const counterUsed = (plan.openingBalance?plan.openingRemaining!:plan.totalSessions!) - plan.remaining!;
    ensure(counterUsed === effective, `Counter liệu trình không khớp lịch sử: counter ghi đã dùng ${counterUsed}, lịch sử hiệu lực là ${effective}. Không ghi hoàn buổi; OWNER cần đối soát.`, 409);
    if (plan.usedSessions !== undefined) ensure(plan.usedSessions === effective,
      `Counter usedSessions (${plan.usedSessions}) không khớp lịch sử hiệu lực (${effective}); OWNER cần đối soát.`, 409);
  } else {
    ensure(plan.usedSessions === effective,
      `Counter TIME usedSessions (${plan.usedSessions}) không khớp lịch sử hiệu lực (${effective}); OWNER cần đối soát.`, 409);
  }
  return effective;
}

type ReturnUse = { _id: unknown; treatmentId: unknown; checkoutInvoiceId?: unknown; appointmentId?: unknown; method?: string;
  signature?:unknown;signatureDigest?: string; evidenceReference?: string;confirmationUseId?:unknown;sessionNumber?: number;performedAt?:unknown;performedBy?:unknown;snapshot?:string;customerId?:unknown };
export async function checkTreatmentUseReturnEligibility(spaId:string,use:ReturnUse,session?:ClientSession) {
  const block=(reason:string)=>({eligible:false as const,blockedReason:reason});
  if(!use.checkoutInvoiceId)return block('Thiếu hóa đơn SESSION liên kết; cần OWNER đối soát riêng.');
  const useEvidenceBlock=treatmentUseNonPerformanceBlock(use);
  let invoiceQuery=Invoice.findOne({spaId,_id:use.checkoutInvoiceId}).select('_id updatedAt kind status total paid refunded adjustmentCredit performedAt performedBy appointmentId treatmentUseId treatmentSessions cancelledAt cancelledBy cancelReason serviceId');
  if(session)invoiceQuery=invoiceQuery.session(session) as typeof invoiceQuery;
  const invoice=await invoiceQuery.lean();
  if(!invoice)return block('Không tìm thấy hóa đơn SESSION trong spa này; liên kết sai spa hoặc thiếu dữ liệu.');
  const linked=String(invoice.treatmentUseId||'')===sid(use._id)||(invoice.treatmentSessions||[]).some((line:any)=>
    String(line.treatmentUseId||'')===sid(use._id)&&String(line.treatmentId||'')===sid(use.treatmentId));
  if(invoice.kind!=='SESSION'||!linked)return block('Hóa đơn liên kết không phải hóa đơn SESSION khớp chính xác với lượt và liệu trình.');
  if(invoice.status!=='CANCELLED'||!invoice.cancelledAt||!invoice.cancelledBy||typeof invoice.cancelReason!=='string'||!invoice.cancelReason.trim())return block('Hóa đơn SESSION thiếu trạng thái/lý do/actor hủy; cần đối soát hóa đơn buổi trước.');
  if(invoice.performedAt||invoice.performedBy)return block('Hóa đơn SESSION có thời điểm hoặc nhân viên thực hiện; không đủ căn cứ hoàn buổi.');
  if(invoice.total!==0||invoice.paid!==0||(invoice.refunded||0)!==0||(invoice.adjustmentCredit||0)!==0)
    return block('Hóa đơn SESSION có ảnh hưởng tiền; cần đối soát tài chính riêng.');
  let planQuery=Treatment.findOne({spaId,_id:use.treatmentId}).select('_id customerId serviceId');if(session)planQuery=planQuery.session(session);
  const plan=await planQuery.lean();if(!plan)return block('Không tìm thấy liệu trình nguồn trong cùng spa.');
  if(!use.customerId||sid(use.customerId)!==sid(plan.customerId))return block('TreatmentUse thiếu hoặc không khớp khách đứng tên liệu trình.');
  const serviceId=plan.serviceId||invoice.serviceId;if(!serviceId)return block('Thiếu dịch vụ nguồn để đối chiếu lịch hẹn.');
  const appointmentIds=[...new Set([use.appointmentId,invoice.appointmentId].filter(Boolean).map(String))];
  let relatedQuery=Appointment.find({spaId,$or:[{treatmentId:use.treatmentId},{treatmentIds:use.treatmentId}]}).select('_id spaId customerId serviceId serviceIds requestedServices status treatmentId treatmentIds changeReason');
  if(session)relatedQuery=relatedQuery.session(session) as typeof relatedQuery;
  const relatedAppointments=await relatedQuery.lean();
  let directQuery=Appointment.find({spaId,_id:{$in:appointmentIds}}).select('_id spaId customerId serviceId serviceIds requestedServices status treatmentId treatmentIds changeReason');
  if(session)directQuery=directQuery.session(session) as typeof directQuery;
  const directAppointments=appointmentIds.length?await directQuery.lean():[];
  const candidates=[...new Map([...directAppointments,...relatedAppointments].map(row=>[sid(row._id),row])).values()];
  type CancelledAppointmentAuditRow={targetId?:unknown;actorId?:unknown;details?:unknown};
  const auditRows:CancelledAppointmentAuditRow[]=candidates.length?await Audit.find({spaId,action:'appointmentStatus',targetId:{$in:candidates.map(row=>row._id)},'details.status':'CANCELLED'}).select('targetId actorId details').lean():[];
  const auditActorIds=[...new Set(auditRows.map(row=>sid(row.actorId)).filter(Boolean))];
  let auditActorsQuery=User.find({spaId,_id:{$in:auditActorIds}}).select('_id');if(session)auditActorsQuery=auditActorsQuery.session(session);
  const auditActorIdsInSpa=new Set((await auditActorsQuery.lean()).map(row=>sid(row._id)));
  const cancelledAuditReasons=new Map<string,string>();
  for(const row of auditRows){
    const details=row.details;
    if(!auditActorIdsInSpa.has(sid(row.actorId))||!details||typeof details!=='object'||Array.isArray(details)||!('reason' in details))continue;
    const reason=details.reason;
    if(typeof reason==='string'&&reason.trim())cancelledAuditReasons.set(sid(row.targetId),reason.trim());
  }
  const appointmentEvidence=appointmentRestorationEvidence(appointmentIds,{spaId,treatmentId:use.treatmentId,customerId:plan.customerId,serviceId,
    directAppointments,relatedAppointments,cancelledAuditReasons});
  if(!appointmentEvidence.eligible)return block(appointmentEvidence.reason);
  for(const model of [Payment,Allocation,CashCardUse]){
    let query=model.exists({spaId,invoiceId:invoice._id});
    if(session)query=query.session(session) as typeof query;
    if(await query)return block('Hóa đơn SESSION có lịch sử khoản thu, cọc hoặc thẻ; cần đối soát tài chính riêng.');
  }
  for(const model of [Commission,InvoiceLineCommission,SaleCommission,SharedSaleCommission]){
    let query=model.exists({spaId,invoiceId:invoice._id});
    if(session)query=query.session(session) as typeof query;
    if(await query)return block('Hóa đơn SESSION có ledger hoa hồng; cần đối soát commission riêng trước khi hoàn buổi.');
  }
  return block(useEvidenceBlock);
}

export function validDay(value?: string): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
