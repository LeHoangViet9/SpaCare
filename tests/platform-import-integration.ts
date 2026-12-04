import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {PlatformAdmin,PlatformAudit,PlatformImportBatch,Spa,Customer,Service,Product,Control} from '../src/lib/models';
import {platformSpaOperation} from '../src/lib/platform-spas';
import {platformOverview,platformSpaDetail} from '../src/lib/platform-dashboard';
import {previewPlatformImport,commitPlatformImport,inspectPlatformWorkbook} from '../src/lib/platform-import';
import {xlsxTemplate} from '../src/lib/platform-xlsx';

// Called only after integration-safety verifies spacare_test, loopback and rs0 PRIMARY.
export async function platformImportIntegration(spaIds:any[]){
 const suffix=randomUUID();
 const admin=await PlatformAdmin.create({name:'Import integration admin',email:`import-${suffix}@example.test`,role:'PLATFORM_ADMIN',active:true,passwordHash:'synthetic unused'});
 const actor={id:String(admin._id),name:admin.name,role:'PLATFORM_ADMIN' as const};
 try{
  const make=(name:string)=>platformSpaOperation(actor,'createSpa',{name,slug:`${name.toLowerCase()}-${suffix}`,publicEnabled:false,owner:{name:'Synthetic owner',email:`${name}-${suffix}@example.test`,password:randomUUID()}},randomUUID());
  const a=await make('ImportA');spaIds.push(a.spaId);const b=await make('ImportB');spaIds.push(b.spaId);
  await Customer.create({spaId:b.spaId,name:'Other tenant same phone',phone:'0900000011'});
  const bytes=xlsxTemplate(['Họ và tên','Số điện thoại','Thông tin ngoài phạm vi'],[['Khách thật từ Excel','0900000011','secret-do-not-store']]);
  const options={kind:'CUSTOMERS',sheet:'Nhập dữ liệu',mapping:{name:'A',phone:'B'},policy:'SKIP'};
  const inspection=await inspectPlatformWorkbook(actor,a.spaId,bytes);assert.equal(inspection.spa.name,'ImportA');assert.equal(inspection.sheets[0].rowCount,1);
  assert.equal(await Customer.countDocuments({spaId:a.spaId}),0);
  const preview=await previewPlatformImport(actor,a.spaId,bytes,options);assert.equal(preview.counts.created,1);assert.equal(await Customer.countDocuments({spaId:a.spaId}),0);
  const batchBefore=(await PlatformImportBatch.findById(preview.id).select('+rows').lean())!;
  assert.ok(!JSON.stringify(batchBefore).includes('secret-do-not-store'));
  const confirm={previewToken:preview.previewToken,confirmedSpaName:'ImportA'};
  const auditCreate=PlatformAudit.create;
  (PlatformAudit as any).create=async function(...args:any[]){if(args[0]?.[0]?.action==='importData')throw new Error('INJECTED_IMPORT_AUDIT');return (auditCreate as any).apply(this,args);};
  try{await assert.rejects(commitPlatformImport(actor,preview.id,confirm),/INJECTED_IMPORT_AUDIT/);}finally{PlatformAudit.create=auditCreate;}
  assert.equal(await Customer.countDocuments({spaId:a.spaId}),0);
  assert.deepEqual(await PlatformImportBatch.findById(preview.id).select('+rows').lean(),batchBefore);
  const results=await Promise.all([commitPlatformImport(actor,preview.id,confirm),commitPlatformImport(actor,preview.id,confirm)]);
  assert.ok(results.some(result=>result.replayed));assert.equal(await Customer.countDocuments({spaId:a.spaId}),1);
  assert.equal(await Customer.countDocuments({spaId:b.spaId}),1);
  const committed=(await PlatformImportBatch.findById(preview.id).select('+rows +createdIds').lean())!;
  assert.deepEqual(committed.rows,[]);assert.equal(committed.createdIds?.length,1);assert.equal(committed.state,'COMMITTED');
  const audits=await PlatformAudit.find({actorId:actor.id,action:'importData'}).lean();assert.equal(audits.length,1);
  assert.deepEqual(Object.keys(audits[0].details).sort(),['batchId','counts','kind']);
  const duplicate=await previewPlatformImport(actor,a.spaId,bytes,options);assert.equal(duplicate.counts.skipped,1);assert.equal(duplicate.counts.created,0);
  const duplicateError=await previewPlatformImport(actor,a.spaId,bytes,{...options,policy:'ERROR'});assert.equal(duplicateError.counts.errors,1);
  await assert.rejects(commitPlatformImport(actor,duplicateError.id,{previewToken:duplicateError.previewToken,confirmedSpaName:'ImportA'}));
  const service=xlsxTemplate(['Tên','Giá','Hoa hồng'],[['Dịch vụ nhập', '100000','12000']]);
  const services=await previewPlatformImport(actor,a.spaId,service,{kind:'SERVICES',sheet:'Nhập dữ liệu',mapping:{name:'A',price:'B',commission:'C'},policy:'SKIP'});
  await commitPlatformImport(actor,services.id,{previewToken:services.previewToken,confirmedSpaName:'ImportA'});
  assert.equal((await Service.findOne({spaId:a.spaId}))!.commission,12000);assert.equal(await Service.countDocuments({spaId:b.spaId}),0);
  const product=xlsxTemplate(['Tên','Mã','Dung tích','Giá'],[['Sản phẩm nhập','IMPORT-01','100','50000']]);
  const products=await previewPlatformImport(actor,a.spaId,product,{kind:'PRODUCTS',sheet:'Nhập dữ liệu',mapping:{name:'A',sku:'B',sizeMl:'C',price:'D'},policy:'SKIP'});
  await commitPlatformImport(actor,products.id,{previewToken:products.previewToken,confirmedSpaName:'ImportA'});
  assert.equal((await Product.findOne({spaId:a.spaId}))!.stock,0);assert.equal(await Product.countDocuments({spaId:b.spaId}),0);
  const invalid=xlsxTemplate(['Tên','Số'],[['Khách hợp lệ','0900000033'],['Khách lỗi','123']]);
  const errors=await previewPlatformImport(actor,a.spaId,invalid,options);assert.equal(errors.counts.errors,1);
  await assert.rejects(commitPlatformImport(actor,errors.id,{previewToken:errors.previewToken,confirmedSpaName:'ImportA'}));
  assert.equal(await Customer.countDocuments({spaId:a.spaId}),1);
  const staleBytes=xlsxTemplate(['Tên','Số'],[['Khách đến sau','0900000044']]);
  const stale=await previewPlatformImport(actor,a.spaId,staleBytes,options);
  await Customer.create({spaId:a.spaId,name:'Concurrent create',phone:'0900000044'});
  await assert.rejects(commitPlatformImport(actor,stale.id,{previewToken:stale.previewToken,confirmedSpaName:'ImportA'}),(e:any)=>e.status===409);
  await Spa.updateOne({_id:a.spaId},{$set:{active:false}});
  await assert.rejects(commitPlatformImport(actor,stale.id,{previewToken:stale.previewToken,confirmedSpaName:'ImportA'}),(e:any)=>e.status===409);
  assert.equal(await Customer.countDocuments({spaId:b.spaId}),1);
  const detail=await platformSpaDetail(actor,a.spaId);assert.equal(detail.counts.customers,2);assert.equal(detail.batches.length,3);
  assert.ok(detail.activity.some(row=>row.action==='importData'));assert.ok(!JSON.stringify(detail).includes('passwordHash'));
  const overview=await platformOverview(actor);assert.ok(overview.stats.total>=2);assert.ok(overview.stats.suspended>=1);
  assert.ok((await Control.findOne({spaId:a.spaId}))!.revision>0);
 }finally{
  await PlatformImportBatch.deleteMany({actorId:actor.id});await PlatformAudit.deleteMany({actorId:actor.id});
  const {PlatformRequest}=await import('../src/lib/models');await PlatformRequest.deleteMany({actorId:actor.id});await PlatformAdmin.deleteOne({_id:actor.id});
 }
}
