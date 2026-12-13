import React from 'react';
import {createRoot} from 'react-dom/client';
import Workspace, { FormModal } from '../src/components/workspace';
import InvoiceContentFields from '../src/components/invoice-content-fields';
import MoneyInput from '../src/components/money-input';
import ValidatedForm from '../src/components/validated-form';
import {parseMoney} from '../src/lib/currency';
import InvoiceDetail from '../src/components/invoice-detail';
import InvoiceAdjustmentDialog from '../src/components/invoice-adjustment';
import Cashier from '../src/components/cashier';
import PlatformSpas from '../src/components/platform-spas';
const id='a'.repeat(24), customer='b'.repeat(24),service='c'.repeat(24);
const fixture:any={user:{id,name:'Chủ spa kiểm thử',role:'OWNER',cashier:true},today:'2026-10-23',totals:{treatments:1,remaining:8,bookings:0,debt:0,credit:0,inflow:0},pages:{},staff:[{_id:id,name:'Nhân viên A',role:'OWNER',active:true}],customers:[{_id:customer,name:'Nguyễn Ánh',phone:'0900000000'}],services:[{_id:service,name:'Chăm sóc da',active:true,price:100000,duration:60}],products:[],productGroups:[],packageTemplates:[],appointments:[],invoices:[],deposits:[],allocations:[],cash:[],days:[],uses:[],audit:[],treatments:[{_id:'d'.repeat(24),customerId:customer,serviceId:service,name:'Gói chăm sóc da',status:'ACTIVE',remaining:8,totalSessions:10}]};
const replace=history.replaceState.bind(history);history.replaceState=(...args)=>{replace(...args);window.dispatchEvent(new Event('urlchange'));};
if(new URLSearchParams(location.search).get('productCards')==='readonly')fixture.user={...fixture.user,role:'STAFF',cashier:false};
if (new URLSearchParams(location.search).has('ledgerLayout')) {
 fixture.cash = ['REVERSAL','PAYMENT','DEPOSIT','INCOME','EXPENSE','PAYROLL','REFUND','CARD_SALE'].map((kind, index) => ({
  _id: String(index).repeat(24), originalId: id, kind, actorId: id, method: index % 2 ? 'CASH' : 'BANK_TRANSFER',
  direction: ['REVERSAL','EXPENSE','PAYROLL','REFUND'].includes(kind) ? 'OUT' : 'IN', amount: 1500000,
  createdAt: '2026-11-27T03:00:00Z', note: index === 0 ? 'Hủy/đối soát hóa đơn · Điều chỉnh #d8047b9b-3822-4838-bc30-a2fa67921113: Ghi nhầm phương thức thanh toán' : 'Nội dung đối chiếu dễ đọc cho nhân viên',
  ...(kind === 'REVERSAL' ? { reversalInvoiceCode: 'HD000190' } : kind === 'PAYMENT' ? { paymentInvoiceCode: 'HD000191' } : {}),
 }));
 fixture.pages.cash = { rows: fixture.cash, page: 1, pageSize: 10, total: 8, summary: { incoming: 7500000, outgoing: 4500000 } };
}
const detailFixture = {
 invoice: {_id:id,code:'HD000123',customerId:customer,kind:'SERVICE',description:'Massage CVG + Dầu gội khách',total:1500000,paid:1500000,createdAt:'2026-11-05T05:00:00Z',performedAt:'2026-11-05T05:00:00Z',creatorName:'Chủ spa kiểm thử',serviceItems:[
  {lineId:'a',name:'Massage CVG',total:500000,performerName:'Thư'},
  {lineId:'b',name:'Dầu gội khách',total:1000000,performerName:'Quỳnh'},
  {lineId:'c',name:'Dịch vụ chưa phân công với tên dài để kiểm tra bố cục trên điện thoại',total:0,performerName:null},
 ]},customer:fixture.customers[0],events:[],signatures:[],payments:[{_id:'p1',method:'BANK_TRANSFER',amount:500000},{_id:'p2',method:'CASH',amount:600000},{_id:'p3',method:'CASH',amount:400000}],
};
const paymentInvoice = {_id:id,code:'HD000124',customerId:customer,kind:'SERVICE',description:'Hóa đơn thanh toán thử',total:1500000,paid:0,createdAt:'2026-11-05T05:00:00Z'};
fixture.invoices = [paymentInvoice]; fixture.pages.invoices = {rows:[paymentInvoice],total:1,page:1,pageSize:10};
const correctionClient={customerId:customer,description:'Hóa đơn đã thực hiện',dueDate:null,promotion:'',consultantId:null,participantIds:[],
 serviceItems:[{key:'service-line',sourceIndex:0,serviceId:service,total:1500000,performerId:id}],productItems:[],packageItems:[]};
const correctionEditContext={client:correctionClient,source:{serviceItems:[{lineId:'service-line',serviceId:service,name:'Chăm sóc da',total:1500000,performerId:id}],productItems:[],packageItems:[],treatmentSessions:[]},
 catalogs:{staff:fixture.staff,services:fixture.services,products:[],packageTemplates:[],customers:fixture.customers},
 locks:{correctionOnly:true,metadata:'Chỉ đính chính dịch vụ hoặc kỹ thuật viên đã thực hiện.',services:[{correctionOnly:true,identity:'',price:'Đính chính không thay đổi giá dịch vụ.'}],packages:[],products:'',customer:'Giữ nguyên khách hàng.',consultant:'',participants:'',promotion:'',addService:'',addPackage:'',treatmentSessions:''},
 references:{gifts:[],giftCards:[]}};
const correctionInvoice={_id:id,description:correctionClient.description,total:1500000,paid:1500000,status:'PAID',updatedAt:'2026-11-06T00:00:00.000Z',createdAt:'2026-11-05T05:00:00.000Z',customerName:'Nguyễn Ánh',editContext:correctionEditContext};
function InvoiceCorrectionDateHarness(){return <InvoiceAdjustmentDialog invoice={correctionInvoice} mode="CORRECT" onChanged={()=>{}} onClose={()=>{}}/>;}
function PaymentHarness() {
 const [saved,setSaved] = React.useState('');
 const options = new URLSearchParams(location.search);
 const paid=Number(options.get('paid') || (options.get('lines')==='one-owing' ? 1000000 : 0));
 const invoice = {...paymentInvoice,total:Number(options.get('total') || 1500000),paid,...(options.has('lines') ? {serviceItems:options.get('lines')==='single' ? [
  {lineId:'1'.repeat(24),name:'Massage CVG',total:1500000,paid},
 ] : [
  {lineId:'1'.repeat(24),name:'Massage CVG',total:1000000,paid},
  {lineId:'2'.repeat(24),name:'Dầu gội khách',total:Number(options.get('total') || 1500000)-1000000,paid:0},
 ]} : {})};
 return <><FormModal catalogs={{paymentInfo:{bankName:'Ngân hàng thử',accountNumber:'000000',accountName:'SPA TEST'}}} busy={false} error="" onClose={()=>{}} onSubmit={values=>setSaved(JSON.stringify(values))} spec={{title:'Thanh toán',action:'splitPayment',defaults:{invoice},fields:[]}}/><output hidden id="saved-payment">{saved}</output></>;
}
function RepeatedServiceHarness() {
 const [saved,setSaved]=React.useState('');
 const data={...fixture,...(new URLSearchParams(location.search).has('staffSeller')?{user:{id:'1'.repeat(24),name:'Kỹ thuật viên An',role:'STAFF',cashier:new URLSearchParams(location.search).get('staffSeller')!=='plain'}}:{}),products:[{_id:'3'.repeat(24),name:'Dầu gội QA',unit:'chai',price:50000,stock:10,active:true}],packageTemplates:[{_id:'4'.repeat(24),serviceId:service,name:'Gói dùng sau QA',price:600000,totalSessions:3,active:true}],services:[{_id:service,name:'Massage nhóm',category:'Nhóm QA',price:350000,commission:20000,active:true}],staff:[
  {_id:'1'.repeat(24),name:'Kỹ thuật viên An',role:'STAFF',active:true},
  {_id:'2'.repeat(24),name:'Kỹ thuật viên Bình',role:'STAFF',active:true},
  {_id:'5'.repeat(24),name:'Nhân viên ngừng hoạt động',role:'STAFF',active:false},
  {_id:'6'.repeat(24),name:'Khách hàng',role:'CUSTOMER',active:true},
 ]};
 if(new URLSearchParams(location.search).has('multiPeople'))data.products.push({_id:'7'.repeat(24),name:'Kem dưỡng QA',unit:'hộp',price:100000,stock:10,active:true});
 return <><Cashier data={data} busy={false} initialMode="service" initialCustomer={data.customers[0]} onSubmit={(action,values)=>setSaved(JSON.stringify({action,values}))} onInvoices={()=>{}} onNewCustomer={()=>{}}/><output hidden id="saved-cashier">{saved}</output></>;
}
function AdvanceInvoiceHarness() {
 const [saved,setSaved]=React.useState('');
 return <><FormModal catalogs={fixture} busy={false} error="" onClose={()=>{}} onSubmit={values=>setSaved(JSON.stringify(values))} spec={{title:'Lập hóa đơn trước khi thực hiện',action:'invoice',defaults:{customerId:customer},fields:[{key:'customerId',label:'Khách hàng',remoteCustomers:true},{key:'staffId',label:'Kỹ thuật viên khi thực hiện ngay',optional:true,options:[[id,'Chủ spa kiểm thử']]}]}}/><output hidden id="saved-advance">{saved}</output></>;
}
function LineEditHarness(){
 const a='1'.repeat(24),b='2'.repeat(24),p='3'.repeat(24),q='7'.repeat(24);
 const client={description:'Hóa đơn sửa người tham gia',dueDate:null,participantIds:[],
   serviceItems:[{key:'s',sourceIndex:0,serviceId:service,total:350000,performerId:a,performerIds:[a,b]}],
   productItems:[{key:'p',sourceIndex:0,productId:p,quantity:1,unitPrice:50000,productSellerId:a},{key:'q',sourceIndex:1,productId:q,quantity:1,unitPrice:100000,productSellerId:b}],packageItems:[]};
 const source={serviceItems:[{name:'Massage hai người'}],productItems:[{name:'Dầu gội QA'},{name:'Kem dưỡng QA'}],packageItems:[],treatmentSessions:[]};
 const catalogs={services:[{_id:service,name:'Massage hai người',active:true}],products:[{_id:p,name:'Dầu gội QA',active:true},{_id:q,name:'Kem dưỡng QA',active:true}],packageTemplates:[],staff:[{_id:a,name:'KTV An',role:'STAFF',active:true},{_id:b,name:'KTV Bình',role:'STAFF',active:true}]};
 const context={client,source,catalogs,references:{gifts:[],giftCards:[]},locks:{services:[{}],packages:[],products:'',metadata:'',participants:''}};
 const [value,setValue]=React.useState<any>(client);
 return <><InvoiceContentFields context={context} value={value} onChange={setValue} disabled={false} invoice={{productCommissionVersion:1}}/><output hidden id="saved-line-edit">{JSON.stringify(value)}</output></>;
}
function invoiceDeadlineDetail(){
 if(new URLSearchParams(location.search).has('multiPeople'))return {...detailFixture,invoice:{...detailFixture.invoice,
   serviceItems:[{lineId:'a',name:'Massage hai người',total:500000,performerName:'Thư, Quỳnh'}],
   productItems:[{lineId:'b',productId:'3'.repeat(24),name:'Dầu gội QA',quantity:1,unit:'chai',unitPrice:50000,total:50000,productSellerName:'Kỹ thuật viên An'},
     {lineId:'c',productId:'7'.repeat(24),name:'Kem dưỡng QA',quantity:1,unit:'hộp',unitPrice:100000,total:100000,productSellerName:'Kỹ thuật viên Bình'}]}};
 const productCase=new URLSearchParams(location.search).get('productDetail');
 if(productCase){
  const line={productId:'3'.repeat(24),name:'SYNTHETIC Product 1',quantity:1,unit:'Sản phẩm',unitPrice:50000,total:50000};
  const productItems=productCase==='multiple'?[line,{...line,productId:'4'.repeat(24),name:'SYNTHETIC Product 2',quantity:2,unitPrice:25000}]:[line];
  const total=productCase==='multiple'?100000:productCase==='free'?0:50000;
  return {...detailFixture,invoice:{_id:id,code:'HD000031',customerId:customer,kind:productCase==='mixed'?'SERVICE':'PRODUCT',
   description:productCase==='note'?'Ghi chú riêng cần giữ':productCase==='mixed'?'Dịch vụ kèm hàng':productItems.map(item=>item.name).join(' + '),
   total,paid:Math.min(total,50000),createdAt:'2026-11-05T05:00:00Z',creatorName:'Preview Owner',
   ...(productCase==='missing-seller'?{}:{productSellerId:'2'.repeat(24),productSellerName:'Nhân viên bán Bình'}),
   ...(productCase==='legacy'?{productId:line.productId,productName:line.name,productSku:'SKU-1',quantity:2,productUnit:'chai',unitPrice:25000}
    :{productItems:productCase==='free'?[{...line,unitPrice:0,total:0}]:productItems})},
   payments:total?[{_id:'product-payment',method:'CASH',amount:50000}]:[],
   events:[{_id:'product-created',action:'productInvoice',createdAt:'2026-11-05T05:00:00Z'}],
  };
 }
 if(new URLSearchParams(location.search).has('productHistory'))return {...detailFixture,invoice:{...detailFixture.invoice,kind:'PRODUCT'},events:[
  {_id:'e1',action:'productInvoice',createdAt:'2026-11-05T05:00:00Z'},
  {_id:'e2',action:'payment',createdAt:'2026-11-05T05:01:00Z',details:{amount:500000}},
  {_id:'e3',action:'splitPayment',createdAt:'2026-11-05T05:02:00Z',details:{amount:1000000}},
  {_id:'e4',action:'untranslatedInternalEvent',createdAt:'2026-11-05T05:03:00Z'},
 ]};
 if(new URLSearchParams(location.search).has('programSnapshot'))return {...detailFixture,invoice:{...detailFixture.invoice,subtotal:2000000,discount:{type:'PERCENT',value:25,amount:500000,programId:'8'.repeat(24),programCode:'GG_OLD',programName:'Chương trình cũ'}}};
 const variant=new URLSearchParams(location.search).get('deadlineCase');
 if(!variant)return detailFixture;
 return {...detailFixture,invoice:{...detailFixture.invoice,subtotal:1000000,discount:{type:'PERCENT',value:20,amount:200000},total:800000,paid:variant==='paid'?800000:300000,status:variant==='stale-paid'?'PAID':'OPEN',dueDate:variant==='missing'?undefined:'2026-12-01'}};
}
(window as any).__programRequests=0;
(window as any).__invoiceRequests=[];
(window as any).__invoiceAdjustmentRequests=[];
(window as any).__cashCardRequests=[];
const cleanupPreview = new URLSearchParams(location.search).has('cleanupPreview');
const platformRows:any[]=new URLSearchParams(location.search).has('platformEmpty')?[]:[{id:'1'.repeat(24),name:'Synthetic Spa Alpha',slug:'synthetic-alpha',active:true,publicEnabled:false,createdAt:'2026-10-23T00:00:00.000Z',owners:[{id:'2'.repeat(24),name:'Synthetic Owner Alpha',email:'alpha@example.test',phone:'',active:true,updatedAt:'2026-10-23T00:00:00.000Z'}]}];
(window as any).__disableOwnerExternally=()=>{const owner=platformRows[0].owners[0];owner.active=false;owner.updatedAt='2026-10-23T00:00:01.000Z';};
(window as any).__platformRequests=[];
(window as any).__platformImportRequests=[];
let platformImportCount=0,platformImportPreview:any=null;
let platformFailures=new URLSearchParams(location.search).has('platformFailure')?1:0;
window.fetch=async(input:any,options:any)=>{
 await new Promise(resolve=>setTimeout(resolve,35));
 if(String(input)==='/api/operations'&&options?.method==='POST'){
  const command=JSON.parse(options.body);(window as any).__invoiceAdjustmentRequests.push(command);
  const before={createdAt:correctionInvoice.createdAt,total:correctionInvoice.total,paid:correctionInvoice.paid,adjustmentCredit:0,description:correctionInvoice.description};
  const after={...before,createdAt:new Date(command.data.issuedOn+'T12:00:00+07:00').toISOString()};
  return Response.json({before,after,reconciliation:{commissionChanges:[],commissionMonths:{},balance:{depositReturn:0,cardReturn:0}},previewToken:'preview-date-token',delta:0,changedFields:['createdAt'],noChanges:false});
 }
 if(String(input).startsWith('/api/platform/overview'))return Response.json({stats:{total:platformRows.length,active:platformRows.filter(s=>s.active).length,suspended:platformRows.filter(s=>!s.active).length,publicEnabled:platformRows.filter(s=>s.active&&s.publicEnabled).length},activity:[]});
 if(/\/api\/platform\/spas\/[a-f\d]{24}\/imports/.test(String(input))){
  const mode=options.body.get('mode');(window as any).__platformImportRequests.push({url:String(input),mode});
  if(mode==='inspect')return Response.json({spa:{id:platformRows[0].id,name:platformRows[0].name},sheets:[{name:'Khách hàng',rowCount:2,columns:[{key:'A',title:'Họ và tên'},{key:'B',title:'Số điện thoại'}]},{name:'Sheet khác',rowCount:1,columns:[{key:'A',title:'Họ và tên'}]}]});
  platformImportPreview={id:'8'.repeat(24),kind:'CUSTOMERS',previewToken:'a'.repeat(64),spa:{id:platformRows[0].id,name:platformRows[0].name},counts:{created:1,skipped:1,errors:0,updated:0,total:2},rows:[{row:2,state:'CREATE',record:{name:'Khách từ dữ liệu spa',phone:'0900000011'}},{row:3,state:'SKIP',reason:'Trùng số điện thoại; không ghi đè.'}]};
  return Response.json(platformImportPreview);
 }
 if(String(input).startsWith('/api/platform/imports/')){
  const body=JSON.parse(options.body);(window as any).__platformImportRequests.push({url:String(input),mode:'commit',body});platformImportCount++;
  return Response.json({id:'8'.repeat(24),counts:platformImportPreview.counts,spaName:platformRows[0].name});
 }
 if(/^\/api\/platform\/spas\/[a-f\d]{24}$/.test(String(input))&&options?.method!=='POST'){
  const spa=platformRows.find(s=>s.id===String(input).split('/').at(-1));return Response.json({spa,counts:{staff:0,customers:platformImportCount,services:0,products:0},activity:[],batches:platformImportCount?[{id:'8'.repeat(24),kind:'CUSTOMERS',counts:{created:1,skipped:1},committedAt:'2026-12-01T00:00:00Z'}]:[]});
 }
 if(String(input).startsWith('/api/platform/spas')){
  if(options?.method==='POST'){
   const command=JSON.parse(options.body),data=command.data;
   (window as any).__platformRequests.push({...command,key:options.headers['Idempotency-Key']});
   if(platformFailures-->0)return Response.json({error:'Lỗi tổng hợp; có thể thử lại.'},{status:503});
   if(command.action==='createSpa')platformRows.push({id:'3'.repeat(24),name:data.name,slug:data.slug,active:true,publicEnabled:data.publicEnabled,owners:[{id:'4'.repeat(24),name:data.owner.name,email:data.owner.email||'',phone:data.owner.phone||'',active:true,updatedAt:'2026-10-23T00:00:00.000Z'}]});
   const spa=platformRows.find(row=>row.id===data.spaId);
   if(command.action==='setSpaStatus')spa.active=data.active;
   if(command.action==='updateSpa')Object.assign(spa,{name:data.name,slug:data.slug,publicEnabled:data.publicEnabled});
   if(['updateOwner','setOwnerStatus'].includes(command.action)){
    const owner=spa.owners.find((row:any)=>row.id===data.ownerId);
    if(owner.updatedAt!==data.expectedUpdatedAt)return Response.json({error:'Thông tin OWNER đã thay đổi. Tải lại trước khi lưu.'},{status:409});
    if(command.action==='updateOwner')Object.assign(owner,{name:data.name,email:data.email||'',phone:data.phone||''});
    else owner.active=data.active;
    owner.updatedAt=new Date(+new Date(owner.updatedAt)+1).toISOString();
   }
   return Response.json({ok:true});
  }
  const params=new URL(String(input),location.origin).searchParams,search=(params.get('search')||'').toLowerCase(),status=params.get('status');
  const rows=platformRows.filter(row=>(row.name.toLowerCase().includes(search)||row.slug.includes(search))&&(status==='all'||(status==='active'?row.active:!row.active)));
  return Response.json({rows,total:rows.length,page:1});
 }
 if(new URLSearchParams(location.search).has('productCards')&&String(input).startsWith('/api/products?')){
  const rows=[
   {_id:'7'.repeat(24),name:'Dầu gội chăm sóc tóc với tên sản phẩm rất dài để kiểm tra xuống dòng tự nhiên trên điện thoại',imageUrl:'/api/product-images/'+'a'.repeat(24)},
   {_id:'8'.repeat(24),name:'Sản phẩm lỗi ảnh',imageUrl:'/api/product-images/'+'b'.repeat(24)},
   {_id:'9'.repeat(24),name:'Sản phẩm chưa có ảnh',imageUrl:''},
  ].map(row=>({...row,sku:'SYNTHETIC-PRODUCT-CARD-LONG-SKU-000001',groupId:'',price:50000,stock:12,unit:'chai',sizeMl:250,active:true,minStock:2,
   origin:'Việt Nam',manufacturedOn:'2026-01-01',expiresOn:'2028-01-01',description:'Thông tin sản phẩm tổng hợp để kiểm tra bố cục.'}));
  return Response.json({rows,products:rows,groups:[],page:1,total:rows.length,canManage:fixture.user.role==='OWNER'});
 }
 if(String(input).startsWith('/api/invoices/')) (window as any).__invoiceRequests.push(String(input));
 if(String(input).startsWith('/api/cash-cards?')) (window as any).__cashCardRequests.push(String(input));
 if(String(input).startsWith('/api/discount-programs')){
  (window as any).__programRequests++;throw new Error('Retired program API must not be called');
 }
 if (cleanupPreview && String(input).startsWith('/api/payroll?')) {
  const commissionLayout=new URLSearchParams(location.search).has('commissionLayout');
  const rows = (commissionLayout ? [
   {_id:'product-commission',invoiceId:id,sourceId:'d'.repeat(18)+'02f675',category:'PRODUCT_SALE',sourceType:'PRODUCT_PAYMENT',productItems:[{name:'SYNTHETIC Product 1'}],amount:2500,customerName:'Khách kiểm thử',customerPhone:'0900000000'},
   {_id:'shared-commission',invoiceId:customer,sourceId:service,category:'PACKAGE_SALE',shareCount:2,serviceName:'Gói chăm sóc da',inDraft:true,amount:25000,customerName:'Khách kiểm thử'},
   {_id:'settled-commission',sourceId:service,serviceName:'Chăm sóc da đã chốt',payrollId:'payroll-1',payrollStatus:'PAID',payrollMonth:'2026-10',amount:10000},
   {_id:'product-adjustment',invoiceId:id,sourceId:'e'.repeat(24),category:'PRODUCT_SALE',sourceType:'PRODUCT_INVOICE_ADJUSTMENT',productItems:[{name:'Dầu gội chăm sóc tóc với tên sản phẩm dài để kiểm tra xuống dòng trên điện thoại'},{name:'Sản phẩm thứ hai'}],payrollId:'payroll-2',payrollStatus:'APPROVED',payrollMonth:'2026-10',amount:-1250},
  ] : [
   {_id:'commission-1', invoiceId:id, sourceId:service, serviceName:'Dịch vụ chưa vào lương', amount:10000},
   {_id:'commission-2', invoiceId:customer, sourceId:service, category:'PACKAGE_SALE', serviceName:'Bán gói trong bản nháp', inDraft:true, amount:50000},
   {_id:'commission-3', sourceId:service, serviceName:'Dịch vụ đã chốt', payrollId:'payroll-1', payrollStatus:'PAID', payrollMonth:'2026-10', amount:10000},
  ]).map(row=>({...row,staffName:'Nhân viên A',earnedAt:'2026-10-23T05:00:00Z'}));
  const services=new URLSearchParams(location.search).get('productCards')==='payroll'?[{_id:service,name:'Dịch vụ đối chứng payroll',commission:10000,active:true}]:[];
  return Response.json({rows,services,people:[],page:1,total:rows.length,summary:commissionLayout?{serviceCommission:10000,saleCommission:26250,commission:36250,sessions:1,unsettled:27500}:{serviceCommission:20000,saleCommission:50000,commission:70000,sessions:2,unsettled:60000}});
 }
 if (cleanupPreview && String(input).startsWith('/api/cash-cards?')) {
  const cards = ['PURCHASE','GIFT'].map((origin,index)=>({_id:String(index+1).repeat(24),customerId:customer,customerName:'Khách minh họa',customerPhone:'0900000000',amount:800000,balance:400000,origin,createdAt:'2026-10-23T05:00:00Z',...(origin==='GIFT'?{sourceInvoiceId:id}:{})}));
  return Response.json({cards,total:2,page:1,uses:[],useTotal:0});
 }
 return new Response(JSON.stringify(String(input).startsWith('/api/cash-cards')?{cards:[],uses:[],total:0,useTotal:0}:String(input).startsWith('/api/invoices/')?invoiceDeadlineDetail():String(input).includes('/api/workspace')?fixture:{customers:fixture.customers,total:1,page:1}),{status:200,headers:{'Content-Type':'application/json'}});
};
function Harness(){const [saved,setSaved]=React.useState('');return <><Workspace/><aside id="money-test" style={{margin:20,padding:20,background:'white'}}><h2>Kiểm thử tiền</h2><ValidatedForm onSubmit={e=>{e.preventDefault();setSaved(String(parseMoney(String(new FormData(e.currentTarget).get('amount')))));}}><label>Số tiền<MoneyInput name="amount" required/></label><label>Ghi chú<textarea name="note"/></label><button>Lưu tiền kiểm thử</button></ValidatedForm><output id="saved-money">{saved}</output><p>Dữ liệu minh họa trong bộ nhớ, không kết nối database.</p></aside></>;}
createRoot(document.getElementById('root')!).render(location.pathname === '/line-edit' ? <LineEditHarness/> : location.pathname.startsWith('/platform') ? <PlatformSpas selectedSpaId={location.pathname.split('/')[3]}/> : location.pathname === '/pre-service' ? <AdvanceInvoiceHarness/> : location.pathname === '/repeated-services' ? <RepeatedServiceHarness/> : location.pathname === '/split-payment' ? <PaymentHarness/> : location.pathname === '/invoice-adjustment-date' ? <InvoiceCorrectionDateHarness/> : location.pathname === '/invoice-detail' ? <InvoiceDetail record={{kind:'invoice',id}} onClose={()=>{}} onInvoice={()=>{}} onEdit={()=>{}}/> : <Harness/>);
