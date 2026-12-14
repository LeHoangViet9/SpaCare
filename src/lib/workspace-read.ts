import { staffReadScope } from './staff-read-scope';
import { cashReversalReferences } from './cash-reversal-reference';
import { ServiceGroup } from './models';
import { availableTreatmentFilter } from './treatment-rules';
import mongoose from 'mongoose';
import { readReport } from './report-read';
import { Customer, Service, Product, ProductGroup, PackageTemplate, User, Appointment, Invoice, Deposit, Allocation, CashEntry, Treatment, TreatmentUse, TreatmentUseAdjustment, Day, Audit } from './models';
import { invoiceScope } from './invoice-read';
import { canViewPage } from './navigation';
import { ensure, spaDay, invoiceState } from './rules';
import {effectiveTreatmentUseCount,loadTreatmentUseAdjustmentState} from './treatment-use-adjustment-rules';
import { auditActions } from './audit-view';
import { sectionCollection, literalPattern, workspaceQuery } from './workspace-query';
import { listFilter } from './workspace-filters';
import type { Actor } from './auth';
import { cashFlowMatch } from './cash-flow';

type Row = Record<string, any>;
export async function readWorkspace(user: Actor, query: ReturnType<typeof workspaceQuery>) {
  ensure(canViewPage(query.section, user), 'Bạn không có quyền mở mục này.', 403);
  const scope = { spaId: user.spaId };
  const isOwner = user.role === 'OWNER';
  const isCashier = !!user.cashier;
  const finance = isOwner || isCashier;
  const today = spaDay();
  const shiftStart = new Date(`${today}T00:00:00+07:00`);
  const shiftEnd = new Date(shiftStart.getTime() + 86_400_000);
  const todayShift = { $gte: shiftStart, $lt: shiftEnd };
  if (['customers', 'salary', 'commission', 'products', 'product_groups', 'inventory', 'cash_cards'].includes(query.section)) {
    const staff = await User.find({ ...scope, role: { $in: ['OWNER', 'STAFF'] } })
      .select(isOwner ? 'name email phone role cashier active' : 'name role cashier active').lean();
    return { user, today, todayDay: null, pages: {} as Record<string, any>, staff,
      customers: [], services: [], serviceGroups: [], packageTemplates: [], products: [], productGroups: [],
      appointments: [], invoices: [], deposits: [], allocations: [], cash: [], treatments: [], uses: [], days: [], audit: [],
      report: { inflow: 0, outflow: 0, days: [] },
      totals: { debt: 0, credit: 0, inflow: 0, outflow: 0, bookings: 0, treatments: 0, remaining: 0, activeTreatments: 0, uses: 0 } };
  }
  const todayDay = finance ? await Day.findOne({ ...scope, day: today }).lean() : null;
  const assignedQuery = isOwner ? scope : await invoiceScope(user);
  const assignedBills = isOwner ? [] : await Invoice.find(isCashier ? await invoiceScope({ ...user, cashier: false }) : assignedQuery).select('_id customerId').lean();
  const access = await staffReadScope(user);
  const assignableIds = new Set(assignedBills.map(i => String(i._id)));
  const filters: Record<string, Row> = {
    packageTemplates: scope,
    customers: access.customers, services: scope, staff: { ...scope, role: { $in: ['OWNER', 'STAFF'] } }, treatments: access.treatments, uses: access.uses,
    appointments: { ...scope, ...(finance ? {} : { staffId: user.id }) },
    invoices: isOwner ? scope : assignedQuery,
    deposits: isOwner ? scope : isCashier ? { ...scope, createdAt: todayShift } : { ...scope, customerId: { $in: assignedBills.map(i => i.customerId) } },
    allocations: isOwner ? scope : isCashier ? { ...scope, createdAt: todayShift } : { ...scope, invoiceId: { $in: assignedBills.map(i => i._id) } },
    cash: isOwner ? scope : isCashier ? { ...scope, day: today } : { ...scope, actorId: user.id },
    days: isOwner ? scope : isCashier ? { ...scope, day: today } : { ...scope, _id: { $in: [] } },
    audit: isOwner ? scope : { ...scope, _id: { $in: [] } },
  };
  const models: Record<string, any> = { packageTemplates: PackageTemplate, customers: Customer, services: Service, staff: User, appointments: Appointment, invoices: Invoice, deposits: Deposit, allocations: Allocation, cash: CashEntry, treatments: Treatment, uses: TreatmentUse, days: Day, audit: Audit };
  const fields: Record<string, string> = { staff: user.role === 'OWNER' ? 'name email phone role cashier active' : 'name role cashier active', uses: '-snapshot -digest -signatureDigest -evidenceReference' };
  const search = query.search;
  const expression = { $regex: literalPattern(search), $options: 'i' };
  const [customerIds, staffIds, serviceIds] = await Promise.all([
    search ? Customer.find({ $and: [access.customers, { $or: [{ name: expression }, { phone: expression }, { notes: expression }] }] }).distinct('_id') : [],
    search ? User.find({ ...scope, name: expression }).distinct('_id') : [],
    search ? Service.find({ ...scope, name: expression }).distinct('_id') : [],
  ]);
  const treatmentIds = search ? await Treatment.find({ $and: [access.treatments, { $or: [{ name: expression }, { customerId: { $in: customerIds } }] }] }).distinct('_id') : [];
  function searchFilter(collection: string) {
      if (collection === 'days') return {};
    if (!search) return {};
    const textFields: Record<string, string[]> = {
      packageTemplates: ['name'],
      customers: ['name', 'phone', 'notes'], services: ['name'], staff: ['name', ...(user.role === 'OWNER' ? ['email', 'phone'] : [])],
      appointments: ['notes', 'changeReason', 'status'], invoices: ['code', 'effectiveCode', 'documentHistory.code', 'description', 'status', 'dueDate'], deposits: ['note'],
      allocations: ['reason'], cash: ['note', 'transferReference', 'kind', 'method', 'day'], treatments: ['name', 'status'],
      uses: ['reason', 'method'], days: ['day', 'status', 'note'], audit: ['action', 'targetId', 'details.reason', 'details.note', 'details.name', 'details.description', 'details.before.name', 'details.after.name'],
    };
    const clauses: Row[] = (textFields[collection] || []).filter(key => key !== 'targetId').map(key => ({ [key]: expression }));
    const numericFields: Record<string, string[]> = { services: ['price', 'duration'], invoices: ['total', 'paid'], deposits: ['amount', 'balance'], allocations: ['amount'], cash: ['amount'], treatments: ['remaining', 'totalSessions'], days: ['opening', 'expected', 'counted', 'difference'] };
    if (/^-?\d+$/.test(search) && Number.isSafeInteger(Number(search))) clauses.push(...(numericFields[collection] || []).map(key => ({ [key]: Number(search) })));
    if (/^[a-f\d]{6,23}$/i.test(search)) clauses.push({ $expr: { $regexMatch: { input: { $toString: '$_id' }, regex: literalPattern(search), options: 'i' } } });
    if (/^[a-f\d]{24}$/i.test(search)) clauses.push({ _id: search }, ...(collection === 'audit' ? [{ targetId: search }] : []));
    if (['appointments', 'invoices', 'deposits', 'treatments', 'cash'].includes(collection)) clauses.push({ customerId: { $in: customerIds } });
    if (collection === 'appointments') clauses.push({ staffId: { $in: staffIds } }, { serviceId: { $in: serviceIds } }, { 'requestedServices.serviceId': { $in: serviceIds } }, { 'requestedServices.name': expression });
    if (collection === 'uses') clauses.push({ treatmentId: { $in: treatmentIds } }, { actorId: { $in: staffIds } });
    if (collection === 'uses') {
      const methods: Record<string, string> = { DRAWN_SIGNATURE: 'Khách ký trên màn hình', SIGNATURE_REFERENCE: 'Tham chiếu phiếu ký', ALTERNATIVE: 'Xác nhận thay thế' };
      clauses.push({ method: { $in: Object.keys(methods).filter(k => methods[k].toLocaleLowerCase('vi').includes(search.toLocaleLowerCase('vi'))) } });
    }
    if (collection === 'allocations' && /^[a-f\d]{24}$/i.test(search)) clauses.push({ depositId: search }, { invoiceId: search });
    if (collection === 'audit') clauses.push({ actorId: { $in: staffIds } }, { 'details.customerId': { $in: customerIds } }, { 'details.before.customerId': { $in: customerIds } }, { 'details.after.customerId': { $in: customerIds } }, { action: { $in: Object.keys(auditActions).filter(k => auditActions[k].toLocaleLowerCase('vi').includes(search.toLocaleLowerCase('vi'))) } });
    return { $or: clauses };
  }
  async function page(collection: string, requestedPage = query.page) {
    const extra: Row = collection === 'audit' ? {
      ...(query.actor ? { actorId: query.actor } : {}), ...(query.action ? { action: query.action } : {}),
      ...(query.from || query.to ? { createdAt: { ...(query.from ? { $gte: new Date(query.from + 'T00:00:00+07:00') } : {}), ...(query.to ? { $lt: new Date(new Date(query.to + 'T00:00:00+07:00').getTime() + 86400_000) } : {}) } } : {}),
    } : {};
    if (collection === 'packageTemplates' && query.category) extra.serviceId = { $in: await Service.find({ ...scope, category: query.category }).distinct('_id') };
    const filter = { $and: [filters[collection], searchFilter(collection), listFilter(collection, query, today), extra] };
    const total = await models[collection].countDocuments(filter);
    const number = Math.min(requestedPage, Math.max(1, Math.ceil(total / query.pageSize)));
    const sort = collection === 'appointments' ? { startAt: query.order === 'asc' ? 1 : -1, _id: -1 } : { createdAt: -1, _id: -1 };
    const rows = await models[collection].find(filter).select(fields[collection] || '').sort(sort).skip((number - 1) * query.pageSize).limit(query.pageSize).lean();
    let summary;
    if (collection === 'cash') {
      const match = models.cash.find(filter).cast(models.cash);
      const result = await CashEntry.aggregate([{ $match: cashFlowMatch(match) }, { $group: { _id: null,
        incoming: { $sum: { $cond: [{ $eq: ['$direction', 'IN'] }, '$amount', 0] } },
        outgoing: { $sum: { $cond: [{ $eq: ['$direction', 'OUT'] }, '$amount', 0] } },
      } }]);
      summary = { incoming: result[0]?.incoming || 0, outgoing: result[0]?.outgoing || 0 };
    }
    return { rows, total, page: number, pageSize: query.pageSize, summary };
  }
  const pages: Record<string, any> = {};
  const collection = sectionCollection[query.section];
  const listed = (key: string): Row[] => pages[key]?.rows || [];
  const auditIds = (key: string) => listed('audit').flatMap(a => [a.details?.[key], a.details?.before?.[key], a.details?.after?.[key]])
    .filter(id => typeof id === 'string' && /^[a-f\d]{24}$/i.test(id));
  // Catalogs and usable balances support form choices; history is loaded only by page.
  // Independent reads can share a network round trip; no transaction writes here.
  const [primaryPage, allocationPage, [services, serviceGroups, packageTemplates, productGroups, products, staff]] = await Promise.all([
    collection ? page(collection) : undefined,
    query.section === 'deposits' ? page('allocations', query.allocationPage) : undefined,
    Promise.all([
    Service.find(scope).lean(),
    user.role==='OWNER' && ['services','package_catalog'].includes(query.section) ? ServiceGroup.find(scope).select('name').sort({name:1}).lean() : [],
    PackageTemplate.find(scope).lean(),
    query.section === 'cashier' && finance ? ProductGroup.find(scope).select('name').lean() : [],
    query.section === 'cashier' && finance ? Product.find({ ...scope, active: true }).select('name sku unit groupId price stock active').lean() : [],
    User.find({ ...scope, role: { $in: ['OWNER', 'STAFF'] } }).select(fields.staff).lean(),
    ]),
  ]);
  if (collection) pages[collection] = primaryPage;
  if (pages.cash) pages.cash.rows = await cashReversalReferences(user.spaId, listed('cash'));
  if(finance && pages.days) {
    const openDays=listed('days').filter(day=>day.status==='OPEN');
    const flows=openDays.length ? await CashEntry.aggregate([
      {$match:cashFlowMatch({spaId:new mongoose.Types.ObjectId(user.spaId),day:{$in:openDays.map(day=>day.day)}})},
      {$group:{_id:{day:'$day',method:'$method',direction:'$direction'},amount:{$sum:'$amount'}}},
    ]) : [];
    pages.days.rows=listed('days').map(day=>{
      if(day.status!=='OPEN') return day;
      const sum=(method:string,direction:string)=>flows.filter(row=>row._id.day===day.day && row._id.method===method && row._id.direction===direction).reduce((n,row)=>n+row.amount,0);
      const cashIn=sum('CASH','IN'),cashOut=sum('CASH','OUT');
      const bankIn=sum('BANK_TRANSFER','IN'),bankOut=sum('BANK_TRANSFER','OUT');
      return {...day,liveExpected:day.opening+cashIn-cashOut,cashIn,cashOut,bankIn,bankOut,liveBankNet:bankIn-bankOut};
    });
  }

  if (allocationPage) pages.allocations = allocationPage;
  const appointments: Row[] = query.section === 'overview'
    ? await Appointment.find({ ...filters.appointments, status: 'CONFIRMED', startAt: { $gte: new Date() } }).sort({ startAt: 1, _id: 1 }).limit(6).lean()
    : listed('appointments');
  if (auditIds('appointmentId').length || auditIds('replacementAppointmentId').length) {
    const references = await Appointment.find({ ...filters.appointments, _id: { $in: [...auditIds('appointmentId'), ...auditIds('replacementAppointmentId')] } }).lean();
    appointments.push(...references.filter(a => !appointments.some(r => String(r._id) === String(a._id))));
  }
  if (appointments.length) {
    const related = await Appointment.find({ ...filters.appointments, $or: [{ rescheduledFromId: { $in: appointments.map(a => a._id) } }, { _id: { $in: appointments.map(a => a.rescheduledFromId).filter(Boolean) } }] }).lean();
    appointments.push(...related.filter(a => !appointments.some(r => String(r._id) === String(a._id))));
  }
  const [invoiceChoices, deposits] = await Promise.all([
    Invoice.find({ $and: [filters.invoices, { $or: [
    { $expr: { $gt: ['$total', '$paid'] } }, { _id: { $in: listed('invoices').map(i => i._id) } },
    { _id: { $in: auditIds('invoiceId') } },
    { appointmentId: { $in: appointments.map(a => a._id) } },
    { appointmentId: { $exists: false }, customerId: { $in: appointments.map(a => a.customerId) } },
  ] }] }).lean(),
    Deposit.find({ $and: [filters.deposits, { $or: [{ balance: { $gt: 0 } }, { _id: { $in: [...listed('deposits').map(d => d._id), ...auditIds('depositId')] } }] }] }).lean(),
  ]);
  const invoices = invoiceChoices.map(i => ({ ...i, status: i.status === 'CANCELLED' ? 'CANCELLED' : invoiceState(i.total, i.paid), canAllocate: user.role === 'OWNER' || assignableIds.has(String(i._id)) }));
  const treatments = await Treatment.find({ $and: [access.treatments, { $or: [
    availableTreatmentFilter(), { _id: { $in: listed('treatments').map(t => t._id) } },
    { _id: { $in: auditIds('treatmentId') } },
    { _id: { $in: [...appointments.flatMap(a => a.treatmentIds?.length ? a.treatmentIds : [a.treatmentId]), ...listed('uses').map(u => u.treatmentId)].filter(Boolean) } },
    { invoiceId: { $in: invoices.map(i => i._id) } },
  ] }] }).lean();
  const customerRefs = [...appointments, ...invoices, ...deposits, ...treatments, ...listed('cash'), ...listed('uses')].map(r => r.customerId).filter(Boolean);
  const [packageInvoices, cancelledPackageInvoices, customers] = await Promise.all([
    Invoice.find({ $and: [filters.invoices, { _id: { $in: treatments.map(t => t.invoiceId) } }] }).select('_id serviceId dueDate total paid').lean(),
    Invoice.find({ ...scope, status: 'CANCELLED', _id: { $in: treatments.map(t => t.invoiceId) } }).select('_id').lean(),
    Customer.find({ $and: [access.customers, { _id: { $in: [...customerRefs, ...listed('customers').map(c => c._id), ...auditIds('customerId'), ...(query.customer ? [query.customer] : [])] } }] }).lean(),
  ]);
  const treatmentPageIds = collection === 'treatments' ? listed('treatments').map(t => t._id) : [];
  const recordedUses = treatmentPageIds.length ? await TreatmentUse.find({spaId:user.spaId,treatmentId:{$in:treatmentPageIds}}).select('_id spaId treatmentId').lean() : [];
  const adjustmentState=treatmentPageIds.length?await loadTreatmentUseAdjustmentState(user.spaId,treatmentPageIds,recordedUses):{validUseIds:new Set<string>(),invalidUseIds:new Set<string>(),invalidTreatmentIds:new Set<string>()};
  const recordedUseCounts = new Map<string,number>(),rawUseCounts=new Map<string,number>();
  for(const treatmentId of treatmentPageIds){const id=String(treatmentId);rawUseCounts.set(id,recordedUses.filter(use=>String(use.treatmentId)===id).length);recordedUseCounts.set(id,effectiveTreatmentUseCount(recordedUses,adjustmentState.validUseIds,treatmentId));}
  const editableTreatmentIds = new Set(treatmentPageIds.map(String));
  const cancelledPackageInvoiceSet = new Set(cancelledPackageInvoices.map(i => String(i._id)));
  const packages = treatments.map(t => { const bill = packageInvoices.find(i => String(i._id) === String(t.invoiceId)); return { ...t, sourceInvoiceCancelled: cancelledPackageInvoiceSet.has(String(t.invoiceId)), ...(editableTreatmentIds.has(String(t._id)) ? { recordedUseCount: recordedUseCounts.get(String(t._id)) || 0,rawUseCount:rawUseCounts.get(String(t._id))||0,adjustmentHistoryInvalid:adjustmentState.invalidTreatmentIds.has(String(t._id)) } : {}), serviceId: t.serviceId || bill?.serviceId, paymentDueDate: bill?.dueDate, paymentOverdue: !!bill?.dueDate && bill.paid < bill.total }; });
  if(primaryPage&&collection==='uses'&&primaryPage.rows.length){
    const useRows=primaryPage.rows as any[],treatmentIds=[...new Map(useRows.filter(row=>row.treatmentId).map(row=>[String(row.treatmentId),row.treatmentId])).values()];
    const useAdjustmentState=treatmentIds.length?await loadTreatmentUseAdjustmentState(user.spaId,treatmentIds,useRows):adjustmentState;
    const adjustments=await TreatmentUseAdjustment.find({...scope,treatmentUseId:{$in:useRows.map(row=>row._id)}}).select('spaId treatmentUseId treatmentId actorId reason createdAt before after invoiceId kind effectiveUseDelta').lean();
    const adjustmentActors=adjustments.length?await User.find({...scope,_id:{$in:adjustments.map(row=>row.actorId)}}).select('name').lean():[];
    primaryPage.rows=useRows.map(row=>{
      const useId=String(row._id),rows=adjustments.filter(item=>String(item.treatmentUseId)===useId);
      const valid=useAdjustmentState.validUseIds.has(useId),adjustment=valid?rows[0]:undefined;
      return {...row,returnAdjustmentStatus:valid?'VALID':rows.length||useAdjustmentState.invalidUseIds.has(useId)?'INVALID':'NONE',
        returnAdjustment:adjustment?{...adjustment,actorName:adjustmentActors.find(person=>String(person._id)===String(adjustment.actorId))?.name||'Chủ spa'}:undefined};
    });
  }
  if (pages.invoices) pages.invoices.rows = listed('invoices').map(i => ({ ...i, status: i.status === 'CANCELLED' ? 'CANCELLED' : invoiceState(i.total, i.paid), canAllocate: user.role === 'OWNER' || assignableIds.has(String(i._id)) }));
  if (pages.treatments) pages.treatments.rows = listed('treatments').map(t => packages.find(p => String(p._id) === String(t._id)) || t);
  const spaObjectId = new mongoose.Types.ObjectId(user.spaId);
  const aggregateScope = { spaId: spaObjectId };
  const [debt, credit, flow, bookings, treatmentStats, useCount] = await Promise.all([
    user.role === 'OWNER' && query.section === 'overview' ? Invoice.aggregate([{ $match: aggregateScope }, { $group: { _id: null, total: { $sum: { $subtract: ['$total', '$paid'] } } } }]) : [],
    user.role === 'OWNER' && query.section === 'overview' ? Deposit.aggregate([{ $match: aggregateScope }, { $group: { _id: null, total: { $sum: '$balance' } } }]) : [],
    user.role === 'OWNER' && query.section === 'overview' ? CashEntry.aggregate([{ $match: cashFlowMatch({ ...aggregateScope, day: today }) }, { $group: { _id: { method: '$method', direction: '$direction' }, total: { $sum: '$amount' } } }]) : [],
    query.section === 'overview' ? Appointment.countDocuments({ ...filters.appointments, startAt: { $gte: new Date(today + 'T00:00:00+07:00'), $lt: new Date(new Date(today + 'T00:00:00+07:00').getTime() + 86400_000) }, status: { $in: finance && query.section === 'overview' ? ['CONFIRMED', 'COMPLETED'] : ['CONFIRMED'] } }) : 0,
    query.section === 'treatment_uses' ? Treatment.aggregate([{ $match: Treatment.find(access.treatments).cast(Treatment) }, { $group: { _id: null, count: { $sum: 1 }, remaining: { $sum: '$remaining' }, active: { $sum: { $cond: [{ $eq: ['$status', 'ACTIVE'] }, 1, 0] } } } }]) : [],
    query.section === 'treatment_uses' ? TreatmentUse.countDocuments(access.uses) : 0,
  ]);
  let report: Row = { inflow: 0, outflow: 0, days: [] };
  if (query.section === 'reports') {
    report = await readReport(user, query);
  }
  const overviewFlow = (method: string, direction: string) =>
    flow.find(f => f._id.method === method && f._id.direction === direction)?.total || 0;
  const overviewTotal = (direction: string) =>
    flow.filter(f => f._id.direction === direction).reduce((sum, f) => sum + f.total, 0);
  const paymentInfo = finance || invoices.length ? { bankName: process.env.BANK_NAME || '', accountNumber: process.env.BANK_ACCOUNT_NUMBER || '', accountName: process.env.BANK_ACCOUNT_NAME || '', qrImagePath: /^\/[a-zA-Z0-9_./-]+$/.test(process.env.BANK_QR_IMAGE_PATH || '') && !(process.env.BANK_QR_IMAGE_PATH || '').includes('..') && !(process.env.BANK_QR_IMAGE_PATH || '').startsWith('//') ? process.env.BANK_QR_IMAGE_PATH : '' } : undefined;
  return { user, today, todayDay, pages, products, productGroups, serviceGroups, packageTemplates, customers, services, staff, appointments, invoices, deposits, allocations: listed('allocations'), cash: listed('cash'), treatments: packages, uses: listed('uses'), days: listed('days'), audit: listed('audit'), paymentInfo, report,
    totals: { debt: debt[0]?.total || 0, credit: credit[0]?.total || 0, inflow: overviewTotal('IN'), outflow: overviewTotal('OUT'), cashInflow: overviewFlow('CASH', 'IN'), bankInflow: overviewFlow('BANK_TRANSFER', 'IN'), bookings, treatments: treatmentStats[0]?.count || 0, remaining: treatmentStats[0]?.remaining || 0, activeTreatments: treatmentStats[0]?.active || 0, uses: useCount } };
}
