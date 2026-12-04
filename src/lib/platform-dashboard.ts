import {connect} from './db';
import {Spa,User,Customer,Service,Product,PlatformAudit,PlatformAdmin,PlatformImportBatch} from './models';
import {requireAdmin,spaView} from './platform-spas';
import type {PlatformActor} from './platform-auth';
import {ensure} from './rules';

export async function resolvePlatformSpa(actor:PlatformActor,id:string){
  ensure(/^[a-f\d]{24}$/i.test(id),'Spa không hợp lệ.',404);
  await connect();await requireAdmin(actor);
  const spa=await Spa.findOne({_id:id}).select('name slug active publicEnabled createdAt').lean();
  ensure(spa,'Không tìm thấy spa.',404);return spa;
}
async function activity(targetSpaId?:unknown){
  const rows=await PlatformAudit.find(targetSpaId?{targetSpaId}:{}).select('actorId targetSpaId action createdAt details.batchId details.kind details.counts').sort({createdAt:-1,_id:-1}).limit(12).lean();
  const spas=await Spa.find({_id:{$in:rows.map(r=>r.targetSpaId)}}).select('name').lean();
  const admins=await PlatformAdmin.find({_id:{$in:rows.map(r=>r.actorId)}}).select('name').lean();
  return rows.map(row=>({id:String(row._id),action:row.action,createdAt:row.createdAt?.toISOString()||null,
    spaName:spas.find(spa=>String(spa._id)===String(row.targetSpaId))?.name||'Spa không còn khả dụng',
    actorName:admins.find(admin=>String(admin._id)===String(row.actorId))?.name||'Quản trị viên',
    ...(row.action==='importData'?{batchId:row.details?.batchId,kind:row.details?.kind,counts:row.details?.counts}:{})}));
}
export async function platformOverview(actor:PlatformActor){
  await connect();await requireAdmin(actor);
  const [total,active,suspended,publicEnabled]=await Promise.all([Spa.countDocuments({}),Spa.countDocuments({active:{$ne:false}}),Spa.countDocuments({active:false}),Spa.countDocuments({active:{$ne:false},publicEnabled:true})]);
  return {stats:{total,active,suspended,publicEnabled},activity:await activity()};
}
export async function platformSpaDetail(actor:PlatformActor,id:string){
  const spa=await resolvePlatformSpa(actor,id),scope={spaId:spa!._id};
  const owners=await User.find({...scope,role:'OWNER'}).select('name email phone active updatedAt').lean();
  const [staff,customers,services,products]=await Promise.all([User.countDocuments({...scope,role:'STAFF'}),Customer.countDocuments(scope),Service.countDocuments(scope),Product.countDocuments(scope)]);
  const batches=await PlatformImportBatch.find({targetSpaId:spa!._id,state:'COMMITTED'}).select('kind counts committedAt').sort({committedAt:-1,_id:-1}).limit(12).lean();
  return {spa:{...spaView(spa),owners:owners.map(owner=>({id:String(owner._id),name:owner.name,email:owner.email||'',phone:owner.phone||'',active:owner.active===true,updatedAt:owner.updatedAt?.toISOString()||null}))},
    counts:{staff,customers,services,products},activity:await activity(spa!._id),batches:batches.map(row=>({id:String(row._id),kind:row.kind,counts:row.counts,committedAt:row.committedAt?.toISOString()||null}))};
}
