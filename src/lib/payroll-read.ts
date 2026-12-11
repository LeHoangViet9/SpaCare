import { salaryOverviewRows } from './salary-overview';
import { summarizeLeave } from './leave-rules';
import { z } from 'zod';
import { Commission, InvoiceLineCommission, Payroll, User, Service, StaffLeave, SaleCommission, Workday, Customer, SharedSaleCommission } from './models';
import { monthBounds, payrollCommissionPeriod, payrollMonth } from './payroll-rules';
import { ensure } from './rules';
import type { Actor } from './auth';
import { settledCommissionLedgerIdSet, settledPayrollIdsIn } from './commission-settlement';
export function payrollQuery(params: URLSearchParams) {
  return z.object({ month: payrollMonth, employee: z.union([z.literal(''), z.string().regex(/^[a-f\d]{24}$/i)]).default(''),
    leavePage: z.coerce.number().int().min(1).max(1000000).default(1), workPage: z.coerce.number().int().min(1).max(1000000).default(1), view: z.enum(['salary', 'commission']).default('salary'), page: z.coerce.number().int().min(1).max(1000000).default(1) }).parse(Object.fromEntries(params));
}
export function payrollStaffScope(user: Actor, employee = '') {
  ensure(user.role === 'OWNER' || user.role === 'STAFF', 'Vai trò không được xem bảng lương.', 403);
  ensure(user.role === 'OWNER' || !employee || employee === user.id, 'Chỉ được xem lương và hoa hồng của mình.', 403);
  return { spaId: user.spaId, ...(user.role === 'OWNER' ? employee ? { staffId: employee } : {} : { staffId: user.id }) };
}
// Intersect authorized scope with STAFF identities before counting, aggregating or paging.
export function salaryStaffScope(scope: Record<string, any>, staffIds: string[]) {
  return { ...scope, staffId: { $in: staffIds.filter(id => !scope.staffId || String(scope.staffId) === id) } };
}
export function commissionPipeline(filter: Record<string, unknown>, excludedInvoiceLineIds: unknown[] = []): any[] {
  const match = (Commission.find({...filter,cancelledAt:{$exists:false}}) as any).cast(Commission);
  const lineMatch = excludedInvoiceLineIds.length ? { ...match, _id: { $nin: excludedInvoiceLineIds } } : match;
  return [{$match:match}, {$addFields:{category:{$ifNull:['$category','SERVICE']}}},
    {$unionWith:{coll:InvoiceLineCommission.collection.name,pipeline:[{$match:lineMatch}]}},
    {$unionWith:{coll:SaleCommission.collection.name,pipeline:[{$match:match}]}},
    {$unionWith:{coll:SharedSaleCommission.collection.name,pipeline:[{$match:match}]}}];
}
// Fetch only customers referenced by already-authorized commission rows.
export async function commissionCustomers<T extends Record<string, any>>(spaId: string, rows: T[]): Promise<(T & { customerName: string | null; customerPhone: string | null })[]> {
  const ids = [...new Set(rows.map(r => r.customerId ? String(r.customerId) : '').filter(Boolean))];
  const customers = ids.length ? await Customer.find({ spaId, _id: { $in: ids } }).select('name phone').lean() : [];
  const byId = new Map(customers.map(c => [String(c._id), c]));
  return rows.map(r => { const customer = byId.get(String(r.customerId)); return { ...r, customerName: customer?.name || null, customerPhone: customer?.phone || null }; });
}
export async function readPayroll(user: Actor, q: ReturnType<typeof payrollQuery>) {
  let scope: Record<string, any> = payrollStaffScope(user, q.employee);
  const { end } = monthBounds(q.month);
  const people = await User.find({ spaId: user.spaId, role: { $in: q.view === 'salary' ? ['STAFF'] : ['OWNER', 'STAFF'] }, ...(user.role === 'OWNER' ? {} : { _id: user.id }) }).select('name active role +baseSalary +salaryPolicy').sort({ name: 1 }).lean();
  if (q.view === 'salary') scope = salaryStaffScope(scope, people.map(p => String(p._id)));
  const payrollFilter = { ...scope, month: q.month };
  const commissionFilter = payrollCommissionPeriod(scope, q.month);
  const combined = commissionPipeline;
  const combinedFilter = combined(commissionFilter);
  const selectedPeople = people.filter(p=>!q.employee || String(p._id)===q.employee);
  const total = q.view === 'salary' ? selectedPeople.length : (await Commission.aggregate([...combinedFilter,{$count:'total'}]))[0]?.total || 0;
  const page = Math.min(q.page, Math.max(1, Math.ceil(total / 10)));
  const pagePeople = selectedPeople.slice((page-1)*10,page*10);
  const rows = q.view === 'salary' ? await Payroll.find(payrollFilter).lean()
    : await Commission.aggregate([...combinedFilter,{$sort:{earnedAt:-1,_id:-1}},{$skip:(page-1)*10},{$limit:10}]);
  let displayRows = q.view === 'commission' ? await commissionCustomers(user.spaId, rows) : rows;
  const summary = await Commission.aggregate([...combinedFilter,{$group:{_id:'$category',amount:{$sum:'$amount'},count:{$sum:1}}}]);
  const validationFilter = {...payrollCommissionPeriod(scope,q.month),cancelledAt:{$exists:false}};
  const validationRows = {
    commission: await Commission.find(validationFilter).select('_id payrollId staffId earnedAt').lean(),
    invoiceLineCommission: await InvoiceLineCommission.find(validationFilter).select('_id payrollId staffId earnedAt').lean(),
    saleCommission: await SaleCommission.find(validationFilter).select('_id payrollId staffId earnedAt').lean(),
    sharedSaleCommission: await SharedSaleCommission.find(validationFilter).select('_id payrollId staffId earnedAt').lean(),
  };
  // A read must not present a partial projection when snapshot/link data is
  // inconsistent. The same strict resolver used by writes rejects the response.
  const settledLedgerIds = await settledCommissionLedgerIdSet({ ...scope, spaId: user.spaId }, validationRows);
  const settledLineIds = validationRows.invoiceLineCommission
    .filter(row => settledLedgerIds.has(String(row._id))).map(row => row._id);
  const unsettled = await Commission.aggregate([...combined(payrollCommissionPeriod({...scope,$or:[{payrollId:{$exists:false}},{payrollId:null}]},q.month),settledLineIds),{$group:{_id:null,amount:{$sum:'$amount'},count:{$sum:1}}}]);
  let salarySummary: Array<{_id:string;count:number;total:number}> = [];
  const payrolls = q.view === 'commission' ? await Payroll.find({ ...scope, $or:[{_id:{$in:rows.map(r=>r.payrollId).filter(Boolean)}},{month:q.month}] }).select('staffId month status commissionIds invoiceLineCommissionIds saleCommissionIds sharedSaleCommissionIds').lean() : [];
  const services = user.role === 'OWNER' && q.view === 'commission' ? await Service.find({ spaId: user.spaId }).select('name commission active').sort({ name: 1, _id: 1 }).lean() : [];
  const last = end.toLocaleDateString('sv-SE',{timeZone:'Asia/Ho_Chi_Minh'});
  const leaveFilter = {...scope,$or:[{startDay:{$lt:last},endDay:{$gte:q.month+'-01'}},{startDay:{$exists:false},day:{$gte:q.month+'-01',$lt:last}}]};
  const allLeaves = q.view === 'salary' ? await StaffLeave.find(leaveFilter).sort({day:-1,_id:-1}).lean() : [];
  const leaveTotal = allLeaves.length, leavePage = Math.min(q.leavePage,Math.max(1,Math.ceil(leaveTotal/10)));
  const leaves = allLeaves.slice((leavePage-1)*10,leavePage*10);
  const workFilter = {...scope,day:{$gte:q.month+'-01',$lt:last}};
  const workSummary = q.view === 'salary' ? await Workday.aggregate([{$match:(Workday.find(workFilter) as any).cast(Workday)},{$group:{_id:'$staffId',days:{$sum:{$cond:[{$eq:['$period','FULL']},1,0.5]}}}}]) : [];
  const workTotal = q.view === 'salary' ? await Workday.countDocuments(workFilter) : 0;
  const workPage = Math.min(q.workPage,Math.max(1,Math.ceil(workTotal/10)));
  const workdays = q.view === 'salary' ? await Workday.find(workFilter).sort({day:-1,_id:-1}).skip((workPage-1)*10).limit(10).lean() : [];
  const leaveSummary = people.filter(p=>!q.employee || String(p._id)===q.employee).map(p=>({staffId:p._id,...summarizeLeave(allLeaves.filter(r=>String(r.staffId)===String(p._id)),q.month)}));
  if(q.view === 'salary') {
    const settledPayrollIds = await settledPayrollIdsIn({ spaId: user.spaId }, rows);
    const pending = await Commission.aggregate([...combined(payrollCommissionPeriod({...scope,staffId:{$in:selectedPeople.map(p=>p._id)},$or:[{payrollId:{$exists:false}},{payrollId:null},{payrollId:{$in:rows.filter(r=>r.status==='DRAFT').map(r=>r._id)}}]},q.month),settledLineIds),{$group:{_id:{staffId:'$staffId',category:'$category'},amount:{$sum:'$amount'},ids:{$push:'$_id'}}}]);
    displayRows=salaryOverviewRows(pagePeople,rows,pending,workSummary,leaveSummary,q.month,settledPayrollIds);
    const summaries=new Map<string,{_id:string;count:number;total:number}>();
    for(const row of salaryOverviewRows(selectedPeople,rows,pending,workSummary,leaveSummary,q.month,settledPayrollIds)) {
      const status=String(row.status);
      const summary=summaries.get(status)||{_id:status,count:0,total:0};
      summary.count++; summary.total+=row.total??0; summaries.set(status,summary);
    }
    salarySummary=[...summaries.values()];
  }
  return { workdays,workSummary,workTotal,workPage, leaves, leaveSummary, leaveTotal, leavePage, salarySummary, services, people: people.map(p => ({ _id: p._id, name: p.name, active: p.active, role: p.role, baseSalary: p.baseSalary ?? null, salaryPolicy:p.salaryPolicy })),
    rows: displayRows.map(r => {
      const settled=payrolls.find(p=>String(p._id)===String(r.payrollId));
      const inDraft=payrolls.some(p=>p.status==='DRAFT' && String(p.staffId)===String(r.staffId) &&
        ['commissionIds','invoiceLineCommissionIds','saleCommissionIds','sharedSaleCommissionIds'].some(k=>(p as any)[k]?.some((id:unknown)=>String(id)===String(r._id))));
      const {commissionIds,invoiceLineCommissionIds,saleCommissionIds,sharedSaleCommissionIds,...visible}=r;
      return {...visible,...(q.view==='commission' ? {inDraft,payrollMonth:settled?.month,payrollStatus:settled?.status} : {})};
    }),
    page, total, summary: { commission:summary.reduce((n,r)=>n+r.amount,0), serviceCommission:summary.find(r=>r._id==='SERVICE')?.amount || 0, saleCommission:summary.filter(r=>['PACKAGE_SALE','PRODUCT_SALE'].includes(r._id)).reduce((n,r)=>n+r.amount,0), productCommission:summary.find(r=>r._id==='PRODUCT_SALE')?.amount || 0, packageCommission:summary.find(r=>r._id==='PACKAGE_SALE')?.amount || 0, sessions:summary.find(r=>r._id==='SERVICE')?.count || 0, unsettled: unsettled[0]?.amount || 0, unsettledCount: unsettled[0]?.count || 0 } };
}
