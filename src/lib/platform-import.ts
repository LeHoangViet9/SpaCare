import mongoose from 'mongoose';
import {createHash} from 'node:crypto';
import {z} from 'zod';
import {PlatformImportBatch,PlatformAudit,Spa,Control,Customer,Service,Product} from './models';
import {requireAdmin} from './platform-spas';
import {resolvePlatformSpa} from './platform-dashboard';
import type {PlatformActor} from './platform-auth';
import {assertWritesAllowed} from './write-freeze';
import {ensure} from './rules';
import {readXlsx,xlsxTemplate} from './platform-xlsx';
import {importKind,importFields,importOptions,mapImportRows,classifyImportRows,importCounts,type ImportKind,type ImportRow} from './platform-import-rules';

const models={CUSTOMERS:Customer,SERVICES:Service,PRODUCTS:Product};
const view=(batch:any,rows:ImportRow[])=>({id:String(batch._id),kind:batch.kind,previewToken:batch.digest,counts:batch.counts,rows,expiresAt:batch.expiresAt});
const digest=(spaId:string,kind:string,rows:ImportRow[])=>createHash('sha256').update(JSON.stringify({spaId,kind,rows})).digest('hex');
async function requireImportStorage(){
  let indexes;
  try{indexes=await PlatformImportBatch.collection.listIndexes().toArray();}
  catch{ensure(false,'Chưa chuẩn bị bộ lưu lô nhập. Xem hướng dẫn tạo index nền tảng trước khi nhập.',503);return;}
  ensure(indexes.some(index=>JSON.stringify(index.key)===JSON.stringify({targetSpaId:1,createdAt:-1}))
    &&indexes.some(index=>JSON.stringify(index.key)===JSON.stringify({expiresAt:1})&&index.expireAfterSeconds===0&&index.partialFilterExpression?.state==='PREVIEWED'),
    'Chưa hoàn tất index lô nhập. Xem hướng dẫn quản trị nền tảng.',503);
}
async function plan(spaId:unknown,kind:ImportKind,rows:ImportRow[],policy:'SKIP'|'ERROR',session:mongoose.ClientSession){
  // A bounded file is compared only against identities in the verified spa.
  const existing=await models[kind].find({spaId}).select('name phone category sku').limit(50001).session(session).lean();
  ensure(existing.length<=50000,'Danh mục spa vượt giới hạn đối chiếu 50.000 bản ghi. Cần dùng quy trình nhập riêng.');
  return classifyImportRows(kind,rows,existing,policy);
}
export async function inspectPlatformWorkbook(actor:PlatformActor,spaId:string,file:Uint8Array){
  const spa=await resolvePlatformSpa(actor,spaId);ensure(spa!.active!==false,'Spa đang tạm ngưng; kích hoạt trước khi nhập.',409);
  return {spa:{id:String(spa!._id),name:spa!.name},sheets:readXlsx(file).map(sheet=>({name:sheet.name,columns:sheet.columns,rowCount:sheet.rows.length}))};
}
export async function previewPlatformImport(actor:PlatformActor,spaId:string,file:Uint8Array,raw:unknown){
  assertWritesAllowed();const spa=await resolvePlatformSpa(actor,spaId);ensure(spa!.active!==false,'Spa đang tạm ngưng; kích hoạt trước khi nhập.',409);
  const options=importOptions.parse(raw),sheet=readXlsx(file).find(s=>s.name===options.sheet);ensure(sheet,'Không tìm thấy sheet đã chọn.');
  ensure(sheet!.rows.length>0,'Sheet chưa có dữ liệu.');
  ensure(Object.values(options.mapping).every(column=>sheet!.columns.some(c=>c.key===column)),'Cột ghép không có trong sheet đã chọn.');
  const mapped=mapImportRows(sheet!.rows,options);
  await requireImportStorage();
  return mongoose.connection.transaction(async session=>{
    await requireAdmin(actor,session);
    const rows=await plan(spa!._id,options.kind,mapped,options.policy,session),counts=importCounts(rows);
    const [batch]=await PlatformImportBatch.create([{actorId:actor.id,targetSpaId:spa!._id,kind:options.kind,policy:options.policy,
      rows:mapped,state:'PREVIEWED',digest:digest(String(spa!._id),options.kind,rows),counts,expiresAt:new Date(Date.now()+30*60*1000)}],{session});
    return {...view(batch,rows),spa:{id:String(spa!._id),name:spa!.name}};
  },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});
}
export const commitImportInput=z.object({previewToken:z.string().regex(/^[a-f\d]{64}$/),confirmedSpaName:z.string().min(1).max(100)}).strict();
export async function commitPlatformImport(actor:PlatformActor,batchId:string,raw:unknown){
  assertWritesAllowed();ensure(/^[a-f\d]{24}$/i.test(batchId),'Mã lô nhập không hợp lệ.');const input=commitImportInput.parse(raw);
  // Target comes exclusively from the server-side, actor-owned preview batch.
  await resolveBatchActor(actor);
  await requireImportStorage();
  return mongoose.connection.transaction(async session=>{
    await requireAdmin(actor,session,true);
    const batch=await PlatformImportBatch.findOne({_id:batchId,actorId:actor.id}).select('+rows').session(session);
    ensure(batch,'Không tìm thấy bản xem trước của bạn.',404);
    ensure(input.previewToken===batch.digest,'Bản xem trước đã thay đổi. Hãy kiểm tra lại.',409);
    const spa=await Spa.findOne({_id:batch.targetSpaId}).session(session);ensure(spa,'Không tìm thấy spa đích.',404);
    ensure(input.confirmedSpaName===spa.name,'Tên spa xác nhận không khớp. Hãy xem trước lại.',409);
    if(batch.state==='COMMITTED')return {id:String(batch._id),counts:batch.counts,spaName:spa.name,replayed:true};
    ensure(batch.expiresAt>new Date(),'Bản xem trước hết hạn. Hãy tải file và kiểm tra lại.',409);
    ensure(spa.active!==false,'Spa đang tạm ngưng; không thể nhập dữ liệu.',409);
    const control=await Control.findOneAndUpdate({spaId:spa._id},{$inc:{revision:1}},{session});ensure(control,'Spa chưa sẵn sàng nhập dữ liệu.',409);
    const kind=batch.kind as ImportKind;
    const rows=await plan(spa._id,kind,batch.rows,batch.policy,session),counts=importCounts(rows);
    ensure(digest(String(spa._id),kind,rows)===batch.digest,'Dữ liệu spa đã thay đổi sau xem trước. Hãy kiểm tra lại trước khi nhập.',409);
    ensure(!counts.errors,'Lô có dòng lỗi. Sửa file và xem trước lại, chưa có dữ liệu nào được nhập.');
    ensure(counts.created>0,'Không có bản ghi mới để nhập.');
    const createdIds=[];
    for(const row of rows)if(row.state==='CREATE'){const [created]=await models[kind].create([{...row.record,spaId:spa._id}],{session});createdIds.push(created._id);}
    batch.state='COMMITTED';batch.committedAt=new Date();batch.counts=counts;batch.createdIds=createdIds;batch.rows=[];await batch.save({session});
    await PlatformAudit.create([{actorId:actor.id,targetSpaId:spa._id,action:'importData',details:{batchId:String(batch._id),kind,counts}}],{session});
    return {id:String(batch._id),counts,spaName:spa.name,replayed:false};
  },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});
}
async function resolveBatchActor(actor:PlatformActor){const {connect}=await import('./db');await connect();await requireAdmin(actor);}
export function platformImportTemplate(kind:unknown){const parsed=importKind.parse(kind);return xlsxTemplate(importFields[parsed].map(field=>field[1]));}
