import { productImageId, productImageUrl } from './product-image-url';
import { customerPhone } from './customer-phone';
import { orderedPerformerIds, performerList } from './invoice-people';
import { assertSpaActive } from './tenant-state';
import { syncProductCommission } from './product-commission';
import { productCommissionTarget } from './product-commission-rules';
import { openAdjustedCommissionEarnedAt, openCommissionEarnedAt } from './commission-period';
import { invoiceCommissionDate, moveInvoiceCommissionPeriod } from './commission-business-date';
import { assertTreatmentUseAdjustmentIndexReady } from './treatment-use-adjustment-indexes';
import {optionalInvoiceDeadline} from './invoice-deadline';
import { invoiceDiscount } from './invoice-discount';
import { ensureGroupedPackageIndex } from './package-invoice-indexes';
import {receiptDayInput} from './receipt-day';
import {adjustInvoice, refundInvoiceAdjustment} from './invoice-adjustment';
import {invoiceAdjustmentInput, invoiceAdjustmentRefundInput} from './invoice-adjustment-rules';
import { customerTreatmentInput, treatmentEditRights, assertTreatmentTemplateCompatible } from './treatment-edit';
import { saleablePackage } from './package-catalog';
import { replacePackageAdvisor } from './invoice-replacement';
import { coversVisit } from './appointment-checkout';
import { invoiceDeletionBlock, repriceInvoiceItems } from './invoice-correction';
import { hasSettledCommissionLedgers, settledCommissionLedgerIdSet } from './commission-settlement';
import { sequenceInvoiceCode } from './invoice-code';
import { queueAppointmentCreatedNotifications, queueInvoiceNotifications } from './notification-events';
import { appointmentServiceIds } from './appointment-services';
import { ServiceGroup } from './models';
import { serviceGroupName, serviceGroupKey } from './service-groups';
import { CashCard, CashCardUse } from './models';
import { invoiceCardInput, cashCardInputs, cardPayment, ensureCardService, ignoredLineAllocations } from './cash-card-rules';
import { timedPackage, treatmentAvailable, treatmentUseRemaining, treatmentUsed, useToken, packageSnapshot, packageStartOnPurchase } from './treatment-rules';
import { treatmentUseState, verifiedTreatmentUseCount } from './treatment-use-adjustment-rules';
import { leavesOverlap, summarizeLeave, monthlyLeaveSalary } from './leave-rules';
import { packageCommissionDelta, sharedCommissionDeltas } from './sale-commission';
import { applyInvoiceLinePayment } from './invoice-line-payments';
import { isValidSignature, type Signature } from './signature';
import mongoose from 'mongoose';
import { staffPhone } from './login-identity';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { packageTemplateInput, packageSaleInput, invoiceCharge } from './package-input';
import { payrollCommissionPeriod, payrollInputs, monthBounds, commissionTotals } from './payroll-rules';
import { productInputs, productNameKey, stockBalance, productTotal } from './product-rules';
import type { Actor } from './auth';
import { cashFlowMatch, cashFlowNet, cashFlowTotals } from './cash-flow';
import { hashPassword } from './password';
import { connect } from './db';
import {
  User,
  ActivityNotification,
  Control,
  Customer,
  Service,
  PackageTemplate,
  Appointment,
  Invoice,
  Deposit,
  Allocation,
  Payment,
  CashEntry,
  Treatment,
  TreatmentUse,
  Day,
  Audit,
  Idempotency,
  Commission,
  InvoiceLineCommission,
  Payroll,
  StaffLeave,
  SaleCommission, SharedSaleCommission,
  Product, ProductGroup, StockMovement,
} from './models';
import {
  ensure,
  money,
  allocationResult,
  dayBounds,
  spaDay,
  MAX_MONEY,
  invoiceState,
  packagePaymentDeadline,
  paymentEvidence,
  withinArrivalHours,
} from './rules';

const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'ID không hợp lệ');
const text = z.string().trim().min(1).max(500);
const note = z.string().trim().max(2000).default('');
const moneySchema = z.number().int().positive().max(MAX_MONEY);
const zeroMoney = z.number().int().min(0).max(MAX_MONEY);
const method = z.enum(['CASH', 'BANK_TRANSFER']);
const date = z.string().datetime({ offset: true });
const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const signature = z.custom<Signature>(isValidSignature, 'Khách cần ký trực tiếp để xác nhận buổi.');
const remainingBefore = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const phone = z.string().trim().transform(value => value.replace(/[\s().-]/g, '').replace(/^\+84/, '0')).pipe(z.string().regex(/^0\d{9,10}$/, 'Số điện thoại phải có 10–11 chữ số, bắt đầu bằng 0 hoặc +84.'));
const paymentInput = z.object({ invoiceId: objectId, amount: moneySchema, method, note, transferReference: z.string().trim().max(500).optional(), receivedConfirmation: z.literal(true, 'Cần xác nhận đã thực nhận tiền.'), receivedOn:receiptDayInput.optional(), lineAllocations: ignoredLineAllocations });
const creationPaymentsInput=z.array(paymentInput.omit({invoiceId:true}).extend({receivedOn:receiptDayInput}).strict()).min(1).max(2)
  .refine(payments=>new Set(payments.map(payment=>payment.method)).size===payments.length,'Không lặp phương thức trong cùng lần thanh toán.');
const discountInput=z.object({type:z.enum(['AMOUNT','PERCENT']),value:z.number().int().min(0).max(MAX_MONEY)}).strict().refine(d=>d.type!=='PERCENT'||d.value<=100,'Phần trăm giảm giá phải từ 0 đến 100.');
const invoiceCreationActions=new Set(['invoice','serviceInvoice','sellPackage','sellProduct','productInvoice','checkout']);
const commissionMutationActions = new Set(['invoice','serviceInvoice','sellPackage','sellProduct','productInvoice','checkout',
  'payment','splitPayment','allocate','reverseAllocation','reverseCash','refundPackage','applyInvoiceAdjustment',
  'replacePackageAdvisor','deleteInvoice','cancelInvoice','updateInvoice','correctInvoiceDate','completeInvoiceService',
  'completeAppointment','completeTreatmentAppointment','use']);

const schemas = {
  previewInvoiceAdjustment: invoiceAdjustmentInput,
  applyInvoiceAdjustment: invoiceAdjustmentInput,
  refundInvoiceAdjustment: invoiceAdjustmentRefundInput,
  updateCustomerTreatment: customerTreatmentInput,
  correctInvoiceDate: z.object({id:objectId,expectedUpdatedAt:date,issuedOn:dateOnly,adjustPaymentDates:z.boolean().default(false),reason:text}).strict(),
  previewPackageAdvisorReplacement: z.object({id:objectId,expectedUpdatedAt:date,expectedDocumentId:objectId,oldStaffId:objectId,newStaffId:objectId}).strict(),
  replacePackageAdvisor: z.object({id:objectId,expectedUpdatedAt:date,expectedDocumentId:objectId,oldStaffId:objectId,newStaffId:objectId,reason:text}).strict(),
  linkAppointmentInvoice: z.object({appointmentId:objectId,invoiceId:objectId,reason:text}),
  checkout: z.object({customerId:objectId,appointmentId:objectId.optional(),actions:z.array(z.object({action:z.enum(['invoice','serviceInvoice','sellPackage','productInvoice']),data:z.record(z.string(),z.unknown())})).min(1).max(31)}),
  productInvoice: z.object({productSellerId:objectId.optional(),customerId:objectId,dueDate:optionalInvoiceDeadline,items:z.array(z.object({productId:objectId,quantity:z.number().int().min(1).max(1_000_000_000),unitPrice:zeroMoney,productSellerId:objectId.optional()})).min(1).max(30)}),
  serviceGroup: z.object({name:z.string().transform(serviceGroupName).pipe(z.string().min(1,'Nhập tên nhóm dịch vụ.').max(100))}),
  ...cashCardInputs,
  ...productInputs,
  ...payrollInputs,
  refundPackage: z.object({exceptionApproved:z.literal(true), invoiceId:objectId, amount:moneySchema, method:z.enum(['CASH','BANK_TRANSFER']), receivedConfirmation:z.literal(true), reason:z.string().trim().min(1).max(2000), transferReference:z.string().trim().max(500).optional()}),
  customer: z.object({ name: text, phone: customerPhone, notes: note, consultantId: objectId.optional() }),
  updateCustomer: z.object({ id: objectId, name: text, phone: customerPhone, notes: note, consultantId: objectId.optional() }),
  updateService: z.object({ id: objectId, name: text, price: moneySchema, duration: z.number().int().min(5).max(480).optional(), commission: zeroMoney.default(0), category: z.string().trim().max(100).default('') }),
  packageTemplate: packageTemplateInput,
  updatePackageTemplate: packageTemplateInput.safeExtend({ id: objectId }),
  packageTemplateStatus: z.object({ id: objectId, active: z.boolean() }),
  serviceStatus: z.object({ id: objectId, active: z.boolean() }),
  updateUser: z.object({ id: objectId, name: text, phone: staffPhone, cashier: z.boolean() }),
  userStatus: z.object({ id: objectId, active: z.boolean() }),
  service: z.object({
    category: z.string().trim().max(100).default(''),
    commission: zeroMoney.default(0),
    name: text,
    price: moneySchema,
    duration: z.number().int().min(5).max(480).optional(),
  }),
  user: z.object({
    name: text,
    phone: staffPhone,
    password: z.string().min(12).max(128),
    cashier: z.boolean().default(false),
  }),
  appointment: z.object({
    serviceIds:z.array(objectId).min(1).max(30).refine(ids=>new Set(ids).size===ids.length,'Không chọn trùng dịch vụ lẻ.').optional(),
    treatmentIds: z.array(objectId).min(1).max(30).refine(ids => new Set(ids).size === ids.length, 'Không chọn trùng liệu trình.').optional(),
    treatmentId: objectId.optional(),
    customerId: objectId,
    serviceId: objectId,
    staffId: objectId.optional(),
    startAt: date,
    notes: note,
  }),
  appointmentStatus: z.object({ id: objectId, status: z.enum(['COMPLETED', 'CANCELLED', 'POSTPONED']), reason: note }),
  rescheduleAppointment: z.object({ id: objectId, staffId: objectId, startAt: date, reason: text }),
  completeTreatmentAppointment: z.object({ id: objectId, staffId: objectId.optional(), signature: signature.optional(), remainingBefore: remainingBefore.optional(), treatments: z.array(z.object({treatmentId:objectId,signature:signature.optional(),remainingBefore:remainingBefore.optional()})).min(1).max(30).optional() }),
  completeAppointment: z.object({ id: objectId, staffId: objectId.optional(), existingInvoiceId: objectId.optional(), dueDate:optionalInvoiceDeadline, description: text.optional(), total: zeroMoney.optional(), consultantId: objectId.optional() }),
  deleteInvoice: z.object({id:objectId,expectedUpdatedAt:date,reason:text,confirmDelete:z.literal(true)}),
  cancelInvoice: z.object({id:objectId, expectedUpdatedAt:date, reason:text}),
  updateInvoice: z.object({id:objectId, expectedUpdatedAt:date, issuedOn:dateOnly.optional(), description:text, total:moneySchema, dueDate:dateOnly.optional(), reason:text, items:z.array(z.object({serviceId:objectId,total:moneySchema})).min(1).max(30).optional(),
    packageName:text.optional(), packageType:z.enum(['SESSIONS','TIME']).optional(), totalSessions:z.number().int().min(1).max(10000).optional(), durationMonths:z.number().int().min(1).max(120).optional(), startsOn:dateOnly.optional()}),
  sellPackage: packageSaleInput,
  serviceInvoice: z.object({
    productSellerId:objectId.optional(),
    additionalProducts:z.array(z.object({productId:objectId,quantity:z.number().int().min(1).max(1_000_000_000),unitPrice:zeroMoney,productSellerId:objectId.optional()})).max(30).optional(),
    customerId: objectId, staffId: objectId.optional(), dueDate:optionalInvoiceDeadline, cashCard: invoiceCardInput.optional(),
    items: z.array(z.object({ serviceId: objectId, total: zeroMoney.optional(), performerId: objectId.optional(), performerIds: performerList.optional() })).min(1).max(30),
  }),
  invoice: z.object({
    productSellerId:objectId.optional(),
    performerIds:performerList.optional(),
    treatments: z.array(z.object({treatmentId:objectId,signature:signature.optional(),remainingBefore,performerId:objectId.optional()})).min(1).max(30).optional(),
    additionalProducts:z.array(z.object({productId:objectId,quantity:z.number().int().min(1).max(1_000_000_000),unitPrice:zeroMoney,productSellerId:objectId.optional()})).max(30).optional(),
    additionalServices:z.array(z.object({serviceId:objectId,total:zeroMoney,performerId:objectId.optional(),performerIds:performerList.optional()})).max(30).optional(),
    cashCard: invoiceCardInput.optional(),
    staffId: objectId.optional(),
    treatmentId: objectId.optional(), signature: signature.optional(), remainingBefore: remainingBefore.optional(),
    customerId: objectId,
    serviceId: objectId,
    description: text.optional(),
    total: zeroMoney.optional(),
    consultantId: objectId.optional(),
    dueDate:optionalInvoiceDeadline,
  }),
  deposit: z.object({ customerId: objectId, amount: moneySchema, method, note }),
  allocate: z.object({
    depositId: objectId,
    invoiceId: objectId,
    amount: moneySchema,
    lineAllocations: ignoredLineAllocations,
    reason: text,
  }),
  reverseAllocation: z.object({ id: objectId, reason: text }),
  payment: paymentInput,
  splitPayment: z.object({invoiceId:objectId,payments:z.array(paymentInput.omit({invoiceId:true}).strict()).min(1).max(2)}).strict().refine(data=>new Set(data.payments.map(payment=>payment.method)).size===data.payments.length,'Không lặp phương thức trong cùng lần thanh toán.'),
  cash: z.object({ direction: z.enum(['IN', 'OUT']), amount: moneySchema, method, note: text }),
  reverseCash: z.object({ id: objectId, reason: text }),
  treatment: z.object({
    invoiceId: objectId,
    name: text,
    totalSessions: z.number().int().min(1).max(1000),
  }),
  use: z.object({
    treatmentId: objectId,
    signature: signature.optional(),
    remainingBefore: remainingBefore.optional(),
    staffId: objectId.optional(),
    appointmentId: objectId.optional(),
    sessions: z.array(z.object({
      treatmentId: objectId.optional(),
      signature: signature.optional(),
      remainingBefore: remainingBefore.optional(),
      staffId: objectId.optional(),
      appointmentId: objectId.optional(),
      notes: note.optional(),
    }).strict()).min(1).max(30).optional(),
  }).strict(),
  pauseTreatment: z.object({ id: objectId, holdUntil: dateOnly, reason: text }),
  extendTreatmentHold: z.object({ id: objectId, holdUntil: dateOnly, reason: text }),
  resumeTreatment: z.object({ id: objectId, reason: text, expiresOn: dateOnly.optional() }),
  openDay: z.object({ day: dateOnly, opening: zeroMoney }),
  closeDay: z.object({ day: dateOnly, counted: zeroMoney, note, expectedPreview:z.number().int().optional(),
    expectedFlowPreview:z.object({opening:z.number().int().nonnegative(),cashIn:z.number().int().nonnegative(),cashOut:z.number().int().nonnegative(),bankIn:z.number().int().nonnegative(),bankOut:z.number().int().nonnegative()}).strict().optional() }),
  reopenDay: z.object({ day: dateOnly, reason: text }),
  adjustDayOpening: z.object({ id: objectId, day: dateOnly, expectedOpening: zeroMoney, opening: zeroMoney, reason: text }).strict(),
};

export type Operation = keyof typeof schemas;

const ownerActions = new Set<Operation>([
  'previewInvoiceAdjustment','applyInvoiceAdjustment','refundInvoiceAdjustment',
  'updateCustomerTreatment',
  'previewPackageAdvisorReplacement', 'replacePackageAdvisor',
  'serviceGroup',
  'correctInvoiceDate', 'linkAppointmentInvoice', 'updateInvoice', 'cancelInvoice', 'deleteInvoice', 'product', 'updateProduct', 'productStatus', 'productGroup', 'updateProductGroup', 'stockMovement',
  'refundPackage', 'reviewStaffLeave', 'setSalaryPolicy', 'recordWorkday', 'setServiceCommission', 'setStaffSalary', 'savePayroll', 'approvePayroll', 'payPayroll',
  'packageTemplate', 'updatePackageTemplate', 'packageTemplateStatus',
  'pauseTreatment', 'extendTreatmentHold', 'resumeTreatment',
  'updateCustomer', 'updateService', 'serviceStatus', 'updateUser', 'userStatus',
  'service',
  'user',
  'reverseAllocation',
  'reverseCash',
  'closeDay',
  'reopenDay',
  'adjustDayOpening',
]);
const cashierActions = new Set<Operation>([
  'checkout','productInvoice',
  'serviceInvoice',
  'sellCashCard',
  'sellProduct',
  'completeInvoiceService',
  'invoice',
  'deposit',
  'cash',
  'treatment',
  'sellPackage',
  'openDay',
]);

const sha = (x: string) => createHash('sha256').update(x).digest('hex');

export async function operate(initial: Actor, action: string, raw: unknown, key: string) {
  ensure(Object.hasOwn(schemas, action), 'Thao tác không hợp lệ.');
  ensure(/^[a-zA-Z0-9-]{16,100}$/.test(key), 'Cần Idempotency-Key hợp lệ.');
  const op = action as Operation;
  ensure(invoiceCreationActions.has(op) || !raw || typeof raw !== 'object' || !Object.hasOwn(raw,'discount'), 'Chỉ nhập giảm giá khi tạo hóa đơn mới.');
  const data = {...schemas[op].parse(raw), ...(invoiceCreationActions.has(op) ? {
    issuedOn:z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().parse((raw as Record<string,unknown>)?.issuedOn),
    discount:discountInput.optional().parse((raw as Record<string,unknown>)?.discount),
    payments:creationPaymentsInput.optional().parse((raw as Record<string,unknown>)?.payments),
  } : {})};
  const fingerprint = sha(JSON.stringify({ action, data }));
  await connect();
  // Index inspection must happen outside the transaction. A missing or
  // conflicting unique index cannot safely protect one-time TreatmentUse returns.
  if (op === 'applyInvoiceAdjustment' && (data as { returnUseIds?: string[] }).returnUseIds?.length) {
    await assertTreatmentUseAdjustmentIndexReady();
  }
  return mongoose.connection.transaction(
    async session => {
      // A per-spa write guard serializes competing writes, including day closure.
      // withTransaction retries transient conflicts with a fresh snapshot.
      const control = await Control.findOneAndUpdate(
        { spaId: initial.spaId },
        { $inc: { revision: 1 } },
        { session, returnDocument: 'after' },
      );
      ensure(control, 'Chạy npm run db:setup trước khi dùng ứng dụng.', 503);
      await assertSpaActive(initial.spaId, session);
      const user = await User.findOne({
        _id: initial.id,
        spaId: initial.spaId,
        active: true,
      }).session(session);
      ensure(user, 'Tài khoản không hoạt động.', 401);
      const actor = { ...initial, role: user.role, cashier: user.cashier };
      ensure(['OWNER', 'STAFF'].includes(actor.role), 'Vai trò không được thực hiện thao tác quản trị.', 403);
      if (ownerActions.has(op))
        ensure(actor.role === 'OWNER', 'Chỉ chủ spa được thực hiện thao tác này.', 403);
      if (cashierActions.has(op))
        ensure(actor.role === 'OWNER' || actor.cashier, 'Cần quyền thu ngân.', 403);
      const scope = { spaId: actor.spaId };
      const previous = await Idempotency.findOne({ ...scope, key }).session(session);
      if (previous) {
        ensure(
          String(previous.userId) === actor.id && previous.fingerprint === fingerprint,
          'Mã yêu cầu đã dùng cho nội dung khác.',
          409,
        );
        return previous.result;
      }
      let groupedPackageSale = false;
      const today=spaDay();
      let packageInvoice: any;
      let checkoutAppointmentId: string | undefined;
      const createdInvoiceIds: string[] = [];
      const create = async (model: mongoose.Model<any>, values: Record<string, unknown>) => {
        if (model === Invoice) {
          const counter = await Control.findOneAndUpdate(scope, { $inc: { invoiceSequence: 1 } }, { session, returnDocument: 'after' });
          ensure(counter, 'Spa chưa sẵn sàng cấp mã hóa đơn.', 503);
          if(data.issuedOn) {dayBounds(data.issuedOn);ensure(data.issuedOn <= spaDay(),'Không nhập hóa đơn ngày tương lai.');}
          values = { ...(values.total === 0 && values.paid === 0 ? {status:'PAID'} : {}), ...values, code: sequenceInvoiceCode(counter.invoiceSequence), recordedAt:new Date(), createdAt:data.issuedOn ? new Date(data.issuedOn+'T12:00:00+07:00') : values.createdAt || new Date() };
        }
        const record = (await model.create([{ ...scope, ...(model === Invoice ? { createdBy: actor.id, creatorName: user.name } : {}), ...values }], { session }))[0];
        if (model === Invoice) createdInvoiceIds.push(String(record._id));
        return record;
      };
      const get = async (model: mongoose.Model<any>, id: string) => {
        const doc = await model.findOne({ ...scope, _id: id }).session(session);
        ensure(doc, 'Không tìm thấy dữ liệu trong spa này.', 404);
        if(model === Invoice) ensure(doc.status !== 'CANCELLED', 'Hóa đơn đã hủy, không thể phát sinh thao tác mới.',409);
        if(model === Invoice && doc.financialRevision && ['reverseAllocation','reverseCash','refundPackage','updateInvoice','cancelInvoice','correctInvoiceDate','deleteInvoice','treatment'].includes(op))
          ensure(false,'Hóa đơn đã điều chỉnh: dùng luồng sửa sai/vô hiệu hóa hoặc hoàn tiền điều chỉnh để giữ đối soát.',409);
        if(model === Invoice && doc.activeDocumentId && !doc.financialRevision && ['payment','splitPayment','allocate','reverseAllocation','reverseCash','refundPackage','updateInvoice','cancelInvoice','correctInvoiceDate','treatment'].includes(op))
          ensure(false,'Chứng từ đã thay thế: phiên bản này chưa hỗ trợ thay đổi tài chính hoặc nội dung tiếp theo.',409);
        return doc;
      };
      const discountedIds = new Set<string>();
      const applyNewDiscount = async (invoice: any) => {
        if (discountedIds.has(String(invoice._id))) return;
        if (!createdInvoiceIds.includes(String(invoice._id))) {ensure(!data.discount,'Chỉ giảm giá hóa đơn mới trong lần tạo này.',409);return;}
        const eligible=!invoice.openingBalance && !invoice.giftOfInvoiceId &&
          (['SERVICE','PACKAGE','PRODUCT'].includes(invoice.kind) ||
           (invoice.kind === 'SESSION' && invoice.total > 0));
        if(!eligible){ensure(!data.discount,'Chứng từ này không hỗ trợ giảm giá.');return;}
        const selected=data.discount;
        if(!selected)return;
        ensure(invoice.paid === 0, 'Phải áp dụng giảm giá trước thanh toán.', 409);
        Object.assign(invoice, invoiceDiscount(invoice.total, selected));
        invoice.status = invoiceState(invoice.total, invoice.paid);
        await invoice.save({session});
        discountedIds.add(String(invoice._id));
        await create(Audit,{actorId:actor.id,action:'invoiceDiscount',targetId:invoice._id,
          details:{invoiceId:String(invoice._id),subtotal:invoice.subtotal,discount:invoice.discount,total:invoice.total}});
      };
      const checkTreatmentUse = async (treatment: any, day = today) => {
        const purchase = await Invoice.findOne({ ...scope, _id: treatment.invoiceId }).session(session);
        ensure(purchase, 'Không tìm thấy hóa đơn mua gói trong spa này.', 404);
        ensure(purchase.status !== 'CANCELLED' || treatment.retainedAfterVoid, 'Chứng từ mua đã vô hiệu hóa và không giữ quyền lợi.', 409);
        ensure(String(purchase.customerId) === String(treatment.customerId), 'Chứng từ mua và gói không cùng khách.', 409);
        ensure(treatmentAvailable(treatment, day), 'Gói chưa đến ngày dùng, đã hết hạn, bảo lưu hoặc hết buổi.');
        const useState=await treatmentUseState(actor.spaId,treatment._id,session);
        const recordedUseCount=verifiedTreatmentUseCount(treatment,useState.uses,useState.adjustments);
        ensure(treatmentUseRemaining(treatment, recordedUseCount) > 0, 'Số lượt dùng đã đạt quyền lợi còn lại của gói.', 409);
        const nextSessionNumber=Math.max(recordedUseCount,...useState.uses.map((row:{sessionNumber?:number})=>Number.isSafeInteger(row.sessionNumber)?row.sessionNumber!:0))+1;
        return { purchase, recordedUseCount, nextSessionNumber, remaining: treatmentUseRemaining(treatment, recordedUseCount) };
      };
      const commissionLedgerSnapshot = async (invoiceIds: unknown[]) => {
        const filter = { ...scope, invoiceId: { $in: invoiceIds } };
        const snapshot = async (model: mongoose.Model<any>) => {
          const rows = await model.find(filter).session(session).lean();
          return rows.map((row: any) => ({
            ledgerId: String(row._id),
            spaId: String(row.spaId),
            invoiceId: String(row.invoiceId),
            staffId: String(row.staffId),
            staffName: row.staffName,
            amount: row.amount,
            status: row.cancelledAt ? 'CANCELLED' : row.payrollId ? 'PAYROLL_ASSIGNED' : 'PENDING',
            ...(row.cancelledAt ? { cancelledAt: row.cancelledAt } : {}),
            ...(row.payrollId ? { payrollId: String(row.payrollId) } : {}),
            ...(row.customerId ? { customerId: String(row.customerId) } : {}),
            ...(row.serviceId ? { serviceId: String(row.serviceId) } : {}),
            ...(row.productItems ? {productItems:row.productItems,productReceived:row.productReceived,rate:row.rate} : {}),
            ...(row.serviceName ? { serviceName: row.serviceName } : {}),
            ...(row.category ? { category: row.category } : {}),
            ...(row.sourceType ? { sourceType: row.sourceType } : {}),
            ...(row.sourceId ? { sourceId: String(row.sourceId) } : {}),
            ...(row.lineId ? { lineId: String(row.lineId) } : {}),
            ...(row.earnedAt ? { earnedAt: row.earnedAt } : {}),
            ...(row.sharedSale !== undefined ? { sharedSale: row.sharedSale } : {}),
            ...(row.shareCount !== undefined ? { shareCount: row.shareCount } : {}),
          }));
        };
        return {
          commission: await snapshot(Commission),
          invoiceLineCommission: await snapshot(InvoiceLineCommission),
          saleCommission: await snapshot(SaleCommission),
          sharedSaleCommission: await snapshot(SharedSaleCommission),
        };
      };
      const consultant = async (customer: any, selectedId?: string) => {
        const consultantId = selectedId || (customer.consultantId ? String(customer.consultantId) : undefined);
        if (!consultantId) return {};
        const person = await get(User, consultantId);
        ensure(person.active, 'Nhân viên tư vấn đã ngừng hoạt động.');
        return { consultantId, consultantName: person.name };
      };
      const touchDay = async (receivedOn=today) => {
        dayBounds(receivedOn);
        ensure(receivedOn<=today,'Ngày thực nhận không được ở tương lai.');
        const day = await Day.findOneAndUpdate(
          { ...scope, day: receivedOn, status: 'OPEN' },
          { $inc: { revision: 1 } },
          { session, returnDocument: 'after' },
        );
        ensure(day,receivedOn===today?'Hãy mở sổ hôm nay trước khi ghi tiền. Nếu đã chốt, chủ spa cần mở lại.':'Không thể ghi khoản thu: sổ ngày '+receivedOn+' chưa mở hoặc đã chốt. Không tự chuyển khoản thu sang hôm nay.',409);
      };
      const receipt = async (values: Record<string, unknown>,receivedOn=today) => {
        await touchDay(receivedOn);
        return create(CashEntry, { ...values, day: receivedOn, actorId: actor.id });
      };
      const updatePaid = async (invoice: any, delta: number) => {
        invoice.paid += delta;
        ensure(
          invoice.paid >= 0 && invoice.paid <= invoice.total,
          'Số thanh toán hóa đơn không hợp lệ.',
        );
        invoice.status = invoiceState(invoice.total, invoice.paid);
        await invoice.save({ session });
      };
      // Only historical reversals touch stored line balances. New receipts are invoice-level.
      const reverseHistoricalLinePaid = (invoice: any, allocations: { lineId: string; amount: number }[] | undefined, amount: number) => {
        if (!allocations?.length) return;
        const groups = ['serviceItems', 'treatmentSessions', 'packageItems', 'productItems'] as const;
        const flattened = groups.flatMap(group => (invoice[group] || []).filter((line:any)=>group !== 'treatmentSessions' || !invoice.serviceItems?.some((item:any)=>item.lineId && String(item.lineId)===String(line.lineId) && item.total===0 && line.total===0)).map((line: any) => ({ ...line.toObject?.() || line, lineId: String(line.lineId || ''), paid: line.paid || 0 })));
        let updated;
        try {
          // invoice.paid may include later aggregate receipts; never infer or redistribute those.
          updated = applyInvoiceLinePayment(flattened, allocations.map(line=>({lineId:String(line.lineId),amount:line.amount})), amount, 'REVERSE');
        } catch (error) { ensure(false, (error as Error).message, 409); }
        const byId = new Map(updated.map(line => [line.lineId.toLowerCase(), line]));
        for (const group of groups) for (const line of invoice[group] || []) {
          const next = byId.get(String(line.lineId).toLowerCase());
          if (next) line.paid = next.paid;
        }
      };
      // Ordinary staff may collect/apply credit only for invoices attached to their visits.
      const assignedInvoice = async (invoice: any) => {
        const treatments = await Treatment.find({ ...scope, invoiceId: invoice._id }).session(session);
        const references = [
          ...(invoice.appointmentId ? [{ _id: invoice.appointmentId }] : []),
          ...(treatments.length ? [{ treatmentId: {$in:treatments.map(t=>t._id)} },{treatmentIds:{$in:treatments.map(t=>t._id)}}] : []),
        ];
        if (!references.length) return false;
        return !!await Appointment.exists({ ...scope, staffId: actor.id, status: { $in: ['CONFIRMED', 'COMPLETED'] }, $or: references }).session(session);
      };
      const redeemCard = async (d: z.infer<typeof cashCardInputs.redeemCashCard>) => {
          const invoice = await get(Invoice, d.invoiceId);
          ensure(actor.role === 'OWNER' || actor.cashier || await assignedInvoice(invoice), 'Chỉ dùng thẻ cho hóa đơn lịch mình phụ trách.', 403);
          ensureCardService(invoice.toObject());
          ensure(!await Treatment.exists({ ...scope, invoiceId: invoice._id }).session(session), 'Không dùng thẻ cho hóa đơn mua gói.', 409);
          const card = await get(CashCard, d.cardId);
          ensure(String(card.customerId) === String(invoice.customerId), 'Thẻ và hóa đơn phải cùng khách hàng.', 409);
          const before = card.balance;
          const next = cardPayment(before, invoice.total - invoice.paid, d.amount, d.additionalAmount);
          await touchDay();
          card.balance = next.balance;
          await card.save({ session });
          invoice.cardPaid = money((invoice.cardPaid || 0) + d.amount, true);
          await updatePaid(invoice, d.amount);
          const use = await create(CashCardUse, { cardId: card._id, customerId: invoice.customerId, invoiceId: invoice._id, amount: d.amount, balanceBefore: before, balanceAfter: next.balance, actorId: actor.id });
          if (d.additionalAmount) {
            await updatePaid(invoice, d.additionalAmount);
            const entry = await receipt({ customerId: invoice.customerId, amount: d.additionalAmount, method: d.method!, kind: 'PAYMENT', direction: 'IN', note: 'Thu thêm sau khi dùng thẻ tiền' },d.receivedOn);
            await create(Payment, { invoiceId: invoice._id, amount: d.additionalAmount, receiptId: entry._id, receivedConfirmation: true });
          }
          return use;
      };
      const accrueCommission = async (invoice: any, staffId: string, sourceType: string, sourceId: string, performedAt = new Date(), lineAmount?: number, line?: any) => {
        const staff = await get(User, staffId);
        const service = invoice.serviceItems?.length ? { _id: invoice.serviceId, name: invoice.serviceItems.map((item: { name: string }) => item.name).join(' + '), commission: invoice.commission } : await get(Service, String(invoice.serviceId));
        const lineLedger = !!line;
        const ledger = lineLedger ? InvoiceLineCommission : Commission;
        if (!lineLedger && invoice.serviceItems?.some((item:any)=>item.lineId) && await InvoiceLineCommission.exists({ ...scope, invoiceId: invoice._id }).session(session)) return undefined;
        const existing = await ledger.findOne({ ...scope, sourceType: lineLedger ? (sourceType === 'TREATMENT_USE' ? 'TREATMENT_USE_LINE' : sourceType === 'APPOINTMENT' ? 'APPOINTMENT_LINE' : 'INVOICE_LINE') : sourceType, sourceId }).session(session);
        if (existing) return existing;
        const amount = lineAmount ?? money(invoice.commission ?? service.commission ?? 0, true);
        if (!amount) return undefined;
        const lineSourceType = sourceType === 'TREATMENT_USE' ? 'TREATMENT_USE_LINE' : sourceType === 'APPOINTMENT' ? 'APPOINTMENT_LINE' : 'INVOICE_LINE';
        const earnedAt = await openCommissionEarnedAt(actor.spaId, staffId, session, invoiceCommissionDate(invoice));
        const commission = await create(ledger, { staffId, staffName: staff.name, serviceId: line?.serviceId || service._id, serviceName: line?.name || service.name,
          customerId: invoice.customerId, invoiceId: invoice._id, ...(lineLedger ? {lineId:line.lineId,category:'SERVICE'} : {}), sourceType: lineLedger ? lineSourceType : sourceType, sourceId, amount, earnedAt });
        if (!lineLedger) {
          invoice.performedBy = staffId; invoice.performedAt = performedAt;
          await invoice.save({ session });
        }
        return commission;
      };
      const syncSaleCommission = async (invoice:any, sourceType:string, sourceId:string) => {
        await syncProductCommission(actor.spaId, invoice, sourceType, sourceId, session);
        if (invoice.kind !== 'PACKAGE' || ![1,2].includes(invoice.saleCommissionVersion) || !invoice.sellerId) return;
        const shared = invoice.saleCommissionVersion === 2;
        const ledger = shared ? SharedSaleCommission : SaleCommission;
        const existing = await ledger.findOne({...scope,sourceType,sourceId}).session(session); if(existing) return;
        const accrued = invoice.saleCommissionAccrued || 0;
        const productMixed = invoice.productCommissionVersion === 1;
        const {target:total,delta} = packageCommissionDelta(productMixed ? productCommissionTarget(invoice).packageReceived : invoice.paid,productMixed || invoice.financialRevision ? 0 : invoice.refunded || 0,invoice.total,accrued);
        if (shared) {
          const participants = invoice.saleParticipants || [];
          ensure(participants.length > 1, 'Hóa đơn thiếu danh sách chia hoa hồng.');
          const priorShared = accrued ? await SharedSaleCommission.find({...scope,invoiceId:invoice._id,cancelledAt:{$exists:false}}).session(session) : [];
          for (const share of sharedCommissionDeltas(total, accrued, participants.map((p:any)=>String(p.staffId)))) {
            if (!share.amount) continue;
            const person = participants.find((p:any)=>String(p.staffId)===share.staffId);
            await create(SharedSaleCommission,{staffId:share.staffId,staffName:person.staffName,serviceId:invoice.serviceId,serviceName:invoice.description,customerId:invoice.customerId,invoiceId:invoice._id,sourceType,sourceId,shareCount:participants.length,amount:share.amount,earnedAt:await openAdjustedCommissionEarnedAt(actor.spaId,share.staffId,{sharedSaleCommission:priorShared.filter((r:any)=>String(r.staffId)===share.staffId)},session,invoiceCommissionDate(invoice))});
          }
        } else if (delta) {
          const priorSale = accrued ? (await SaleCommission.find({...scope,invoiceId:invoice._id,staffId:invoice.sellerId,cancelledAt:{$exists:false}}).session(session)).filter((r:any)=>r.category!=='PRODUCT_SALE') : [];
          await create(SaleCommission,{staffId:invoice.sellerId,staffName:invoice.sellerName,serviceId:invoice.serviceId || invoice.packageItems?.[0]?.serviceId,serviceName:invoice.description,customerId:invoice.customerId,invoiceId:invoice._id,sourceType,sourceId,amount:delta,earnedAt:await openAdjustedCommissionEarnedAt(actor.spaId,invoice.sellerId,{saleCommission:priorSale},session,invoiceCommissionDate(invoice))});
        }
        invoice.saleCommissionAccrued=total; await invoice.save({session});
      };
      const pendingCommissions = async (staffId: string, month: string, ownerPayrollId?: unknown) => {
        const filter = {...payrollCommissionPeriod({...scope,staffId},month),cancelledAt:{$exists:false}};
        const service = await Commission.find(filter).sort({earnedAt:1,_id:1}).session(session);
        const lineCandidates = await InvoiceLineCommission.find(filter).sort({earnedAt:1,_id:1}).session(session);
        const sale = await SaleCommission.find(filter).sort({earnedAt:1,_id:1}).session(session);
        const shared = await SharedSaleCommission.find(filter).sort({earnedAt:1,_id:1}).session(session);
        const candidates = {
          commission: service,
          invoiceLineCommission: lineCandidates,
          saleCommission: sale,
          sharedSaleCommission: shared,
        };
        // Resolve every candidate before filtering. Ambiguous snapshot membership,
        // stale payroll links, or missing membership must fail closed, never vanish.
        const settled = await settledCommissionLedgerIdSet(scope, candidates, session);
        const eligible = <T extends { _id: unknown; payrollId?: unknown }>(rows: T[]) => rows.filter(row =>
          !settled.has(String(row._id)) && (row.payrollId == null || (ownerPayrollId != null && String(row.payrollId) === String(ownerPayrollId))));
        const openService = eligible(service);
          const openLines = eligible(lineCandidates);
        const openSale = eligible(sale);
        const openShared = eligible(shared);
        return [
          ...openService.map(c=>({...c.toObject(),ledgerType:'commission'})),
          ...openLines.map(c=>({...c.toObject(),ledgerType:'invoiceLineCommission'})),
          ...openSale.map(c=>({...c.toObject(),ledgerType:'saleCommission'})),
          ...openShared.map(c=>({...c.toObject(),ledgerType:'sharedSaleCommission'})),
        ];
      };
      const newLineId = () => new mongoose.Types.ObjectId();
      const performerFor = async (requested: string | undefined, fallback: string | undefined) => {
        const staffId = requested || fallback;
        ensure(staffId, 'Cần chọn nhân viên thực hiện cho dòng dịch vụ.');
        ensure(!requested || requested === actor.id || actor.role === 'OWNER' || actor.cashier, 'Chỉ chủ spa hoặc thu ngân được chọn người thực hiện khác.', 403);
        const staff = await get(User, staffId);
        ensure(staff.active && ['OWNER', 'STAFF'].includes(staff.role), 'Nhân viên thực hiện không hoạt động.');
        return staff;
      };
      const performersFor = async (line: {performerId?:string;performerIds?:string[]}) => {
        const ids=orderedPerformerIds(line), people=[];
        ensure(ids.length,'Cần chọn nhân viên thực hiện cho dòng dịch vụ.');
        for (const id of ids) people.push(await performerFor(id,undefined));
        return {performerId:people[0]._id,performerIds:people.map(p=>p._id),performerNames:people.map(p=>p.name)};
      };
      const attendanceFor = async (staffId:string,month:string) => {
        const staff = await User.findOne({...scope,_id:staffId}).select('+salaryPolicy').session(session);
        const leaves = await StaffLeave.find({...scope,staffId,$or:[{startDay:{$lt:monthBounds(month).end.toLocaleDateString('sv-SE',{timeZone:'Asia/Ho_Chi_Minh'})},endDay:{$gte:month+'-01'}},{startDay:{$exists:false},day:{$gte:month+'-01',$lt:monthBounds(month).end.toLocaleDateString('sv-SE',{timeZone:'Asia/Ho_Chi_Minh'})}}]}).sort({_id:1}).session(session);
        const leaveStats = summarizeLeave(leaves.map(r=>r.toObject()),month);
        return {salaryPolicy:staff?.salaryPolicy, leaveStats, workdays:null,
          attendanceDigest:sha(JSON.stringify({version:'LEAVE_ONLY_V1',policy:staff?.salaryPolicy,leaves:leaves.map(r=>r.toObject())})),
          pendingLeaves:leaves.some(r=>r.status === 'PENDING')};
      };
      const fillPayroll = (payroll: any, commissions: any[]) => {
        payroll.commissionCount = commissions.length;
        payroll.carryoverCount = commissions.filter(c => c.earnedAt < monthBounds(payroll.month).start).length;
        Object.assign(payroll,commissionTotals(commissions));
        payroll.commissionIds = commissions.filter(c=>c.ledgerType === 'commission').map(c=>c._id);
        payroll.invoiceLineCommissionIds = commissions.filter(c=>c.ledgerType === 'invoiceLineCommission').map(c=>c._id);
        payroll.saleCommissionIds = commissions.filter(c=>c.ledgerType === 'saleCommission').map(c=>c._id);
        payroll.sharedSaleCommissionIds = commissions.filter(c=>c.ledgerType === 'sharedSaleCommission').map(c=>c._id);
        const base = monthlyLeaveSalary(payroll.baseSalary);
        Object.assign(payroll,base);
        payroll.total = money(payroll.earnedBase + payroll.commissionTotal + payroll.bonus - payroll.deductions - (payroll.advance || 0), true);
      };
      const payrollSnapshot = (p: any) => Object.fromEntries(['staffId', 'staffName', 'month', 'baseSalary', 'earnedBase', 'leaveDeduction', 'workdays', 'leaveStats', 'salaryPolicy', 'advance', 'serviceCommissionTotal', 'saleCommissionTotal', 'commissionTotal', 'commissionCount', 'carryoverCount', 'bonus', 'deductions', 'total', 'note', 'status', 'approvedBy', 'approvedAt', 'paidBy', 'paidAt', 'receiptId', 'sharedSaleCommissionIds', 'invoiceLineCommissionIds'].map(key => [key, p[key]]));
      const commonSignature = (provided: Signature | undefined, items: {signature?:Signature}[]) => {
        const candidates = [provided,...items.map(item=>item.signature)].filter((value): value is Signature => !!value);
        ensure(candidates.every(value=>JSON.stringify(value)===JSON.stringify(candidates[0])), 'Một hóa đơn chỉ dùng một chữ ký chung.');
        return candidates[0];
      };
      const recordUse = async (d: any, appointmentId: string | undefined = checkoutAppointmentId, staffId: string | null | undefined = d.staffId, sharedInvoice?: any, lineLabel = 'lượt dùng gói 1') => {
        const resolvedStaffId = staffId || undefined;
        ensure(!d.staffId || d.staffId === actor.id || actor.role === 'OWNER' || actor.cashier, 'Chỉ chủ spa hoặc thu ngân được chọn nhân viên thực hiện khác.', 403);
        const treatment = await get(Treatment, d.treatmentId);
        ensure(resolvedStaffId, `Chọn kỹ thuật viên cho ${lineLabel} (${treatment.name}).`);
        const { purchase, recordedUseCount, nextSessionNumber, remaining: remainingForUse } = await checkTreatmentUse(treatment);
        if (d.remainingBefore !== undefined) {
          ensure(useToken(treatment) === d.remainingBefore, 'Số buổi đã thay đổi. Tải lại gói và yêu cầu khách ký lại.', 409);
        }
        const ownerCustomer = await get(Customer, String(treatment.customerId));
        const staff = resolvedStaffId ? await get(User, resolvedStaffId) : undefined;
        ensure(!staff || staff.active && ['OWNER','STAFF'].includes(staff.role), 'Nhân viên thực hiện không hoạt động.');
        const performedAt = new Date();
        const signatureDigest = d.signature ? sha(JSON.stringify(d.signature)) : undefined;
        const firstUse = sharedInvoice?.treatmentUseId && d.signature
          ? await get(TreatmentUse, String(sharedInvoice.treatmentUseId)) : null;
        const confirmationUseId = firstUse?.signatureDigest === signatureDigest ? firstUse?._id : undefined;
        const confirmationMethod = d.signature ? (confirmationUseId ? 'INVOICE_SIGNATURE' : 'DRAWN_SIGNATURE') : 'STAFF_RECORDED';
        const sessionNumber = nextSessionNumber;
        const snapshot = JSON.stringify({ treatmentId: d.treatmentId, ...(appointmentId ? { appointmentId } : {}),
          customerId: String(ownerCustomer._id), customerName: ownerCustomer.name,
          ownerCustomerId: String(ownerCustomer._id), ownerCustomerName: ownerCustomer.name,
          name: treatment.name,
          ...(staff ? {staffId:resolvedStaffId, staffName: staff.name} : {}), actorId: actor.id, sessionNumber, remainingBefore: timedPackage(treatment) ? useToken(treatment) : remainingForUse, packageType: treatment.packageType || 'SESSIONS', startsOn: treatment.startsOn, expiresOn: treatment.expiresOn,
          performedAt: performedAt.toISOString(), method: confirmationMethod, signatureDigest, ...(confirmationUseId ? {confirmationUseId:String(confirmationUseId)} : {}),
          confirmationText: d.signature ? 'Khách ký chung xác nhận các dịch vụ đã thực hiện trên hóa đơn.' : 'Nhân viên ghi nhận đã thực hiện; không có chữ ký khách hàng.' });
        const recorded = await create(TreatmentUse, { treatmentId: d.treatmentId, ...(appointmentId && !sharedInvoice ? { appointmentId } : {}),
          actorId: actor.id, ...(staff ? {staffId:resolvedStaffId} : {}), customerId: ownerCustomer._id,
          ownerCustomerId: ownerCustomer._id,
          sessionNumber, method: confirmationMethod,
          ...(confirmationUseId ? {confirmationUseId} : d.signature ? {signature:d.signature} : {}), signatureDigest, performedAt, snapshot, digest: sha(snapshot) });
        ensure(String(purchase.customerId)===String(ownerCustomer._id),'Chứng từ mua và gói không cùng khách.',409);
        const serviceId = treatment.serviceId || purchase.serviceId;
        const service = serviceId ? await get(Service, String(serviceId)) : null;
        const displayName = treatment.name + ' · Buổi ' + sessionNumber;
        const line = { lineId: newLineId(), serviceId, name: displayName, total: 0, commission: staff ? service?.commission || 0 : 0, ...(staff ? {performerId:staff._id} : {}) };
        const sessionInvoice = sharedInvoice || await create(Invoice, { customerId: ownerCustomer._id, ...(service ? { serviceId: service._id } : {}),
          ...(appointmentId ? { appointmentId } : {}), treatmentId: treatment._id, treatmentUseId: recorded._id,
          kind: 'SESSION', description: line.name, total: 0, paid: 0, status: 'PAID',
          commission: line.commission, ...(staff ? {performedBy:staff._id} : {}), performedAt, serviceItems: service ? [line] : undefined,
          ...(purchase.consultantId ? { consultantId: purchase.consultantId, consultantName: purchase.consultantName } : await consultant(ownerCustomer)) });
        const reference = {lineId:line.lineId,treatmentId:treatment._id,treatmentUseId:recorded._id,name:line.name,...(staff ? {performerId:staff._id} : {}),total:0};
        if (sharedInvoice) {
          ensure(String(sharedInvoice.customerId) === String(ownerCustomer._id), 'Các liệu trình phải thuộc cùng khách.');
          sessionInvoice.description += ' + ' + line.name;
          sessionInvoice.serviceItems.push(line);
          sessionInvoice.commission = money((sessionInvoice.commission || 0) + line.commission, true);
          if (staff && line.commission) await accrueCommission(sessionInvoice, String(staff._id), 'INVOICE', String(line.lineId), performedAt, line.commission, line);
        }
        sessionInvoice.treatmentSessions = [...(sessionInvoice.treatmentSessions || []),reference];
        await sessionInvoice.save({session});
        recorded.checkoutInvoiceId = sessionInvoice._id;
        await recorded.save({session});
        linkedInvoiceId = String(sessionInvoice._id);
        if (!sharedInvoice && service && staff && line.commission) await accrueCommission(sessionInvoice, String(staff._id), 'TREATMENT_USE', String(line.lineId), performedAt, line.commission, line);
        if (timedPackage(treatment)) treatment.usedSessions = recordedUseCount + 1;
        else {
          if(treatment.openingBalance) treatment.usedSessions=recordedUseCount+1;
          treatment.remaining = remainingForUse - 1;
          if (!treatment.remaining) treatment.status = 'COMPLETED';
        }
        await treatment.save({ session });
        return recorded;
      };
      const addServices = async (invoice:any, lines:{serviceId:string;total:number;performerId?:string;performerIds?:string[]}[]) => {
        const items=[];
        for(const [index,line] of lines.entries()){
          const service=await get(Service,line.serviceId);ensure(service.active,'Dịch vụ đã ngừng hoạt động.');
          ensure(orderedPerformerIds(line).length, `Chọn kỹ thuật viên cho dòng dịch vụ thêm ${index+1} (${service.name}).`);
          const performers = await performersFor(line);
          items.push({lineId:newLineId(),serviceId:service._id,name:service.name,total:line.total,commission:service.commission || 0,...performers});
        }
        if(!items.length)return;
        invoice.serviceItems=[...(invoice.serviceItems || []),...items];
        invoice.total=money(invoice.total+items.reduce((sum,item)=>sum+item.total,0),true);
        invoice.status=invoiceState(invoice.total,invoice.paid);
        invoice.description+=' + '+items.map(item=>item.name).join(' + ');
        for (const item of items) if (item.performerId && item.commission) await accrueCommission(invoice, String(item.performerId), 'INVOICE', String(item.lineId), new Date(), item.commission, item);
        invoice.commission=money((invoice.commission || 0)+items.reduce((sum,item)=>sum+item.commission,0),true);
        await invoice.save({session});
      };
      const productSellerFor = async (selectedId:string|undefined) => {
        ensure(selectedId,'Chọn nhân viên bán sản phẩm.');
        ensure(actor.role==='OWNER'||actor.cashier||selectedId.toLowerCase()===actor.id.toLowerCase(),'Không có quyền chọn nhân viên bán sản phẩm khác.',403);
        const seller=await get(User,selectedId);
        ensure(seller.active===true&&['OWNER','STAFF'].includes(seller.role),'Nhân viên bán sản phẩm không hoạt động hoặc không hợp lệ.',409);
        return {productSellerId:seller._id,productSellerName:seller.name};
      };
      const addProducts = async (invoice:any, items:{productId:string;quantity:number;unitPrice:number;productSellerId?:string}[], selectedSellerId?:string) => {
        if(!items.length)return;
        ensure(new Set(items.map(item=>item.productId.toLowerCase())).size===items.length,'Không chọn trùng sản phẩm.');
        const lines=[];
        for(const item of items){
          const seller=await productSellerFor(item.productSellerId || selectedSellerId);
          const product=await get(Product,item.productId);ensure(product.active,'Sản phẩm đã ngừng bán.');
          const before=product.stock;product.stock=stockBalance(before,'OUT',item.quantity);
          const total=productTotal(item.unitPrice,item.quantity);
          lines.push({lineId:newLineId(),productId:product._id,name:product.name,unit:product.unit,quantity:item.quantity,unitPrice:item.unitPrice,...seller,total,paid:0});
          await product.save({session});
          await create(StockMovement,{checkoutInvoiceId:invoice._id,productId:product._id,productName:product.name,sku:product.sku,unit:product.unit,actorId:actor.id,actorName:user.name,direction:'OUT',kind:'SALE',quantity:item.quantity,before,after:product.stock,reason:'Bán hàng tại thu ngân'});
        }
        if(!lines.length)return;
        Object.assign(invoice,{productSellerId:lines[0].productSellerId,productSellerName:lines[0].productSellerName,productCommissionVersion:1,productCommissionAccrued:0});
        invoice.productItems=lines;invoice.total=money(invoice.total+lines.reduce((sum,line)=>sum+line.total,0),true);
        invoice.status=invoiceState(invoice.total,invoice.paid);
        invoice.description=[invoice.description,...lines.map(line=>line.name)].filter(Boolean).join(' + ');
        await invoice.save({session});
      };
      let target: any;
      let openingBefore: number | undefined;
      let appointmentBefore: Record<string, unknown> | undefined;
      let linkedInvoiceId: string | undefined;
      let commissionPeriods: Awaited<ReturnType<typeof moveInvoiceCommissionPeriod>> | undefined;
      let treatmentUseId: string | undefined;
      let replacementAppointmentId: string | undefined;
      let financialBefore: Record<string, unknown> | undefined;
      let commissionLedgerInvoiceIds: unknown[] | undefined;
      let commissionLedgerBefore: Record<string, unknown> | undefined;
      const linkVisit = async (appointment:any,invoice:any,reason:string) => {
        ensure(['CONFIRMED','COMPLETED'].includes(appointment.status),'Lịch đã hủy hoặc hoãn, không thể lập hóa đơn.',409);
        ensure(appointment.startAt <= new Date(),'Chưa tới thời gian thực hiện lịch.');
        ensure(String(invoice.customerId)===String(appointment.customerId),'Hóa đơn phải đúng khách của lịch.');
        ensure((!invoice.kind || ['SERVICE','SESSION'].includes(invoice.kind)) && !invoice.openingBalance && !invoice.giftOfInvoiceId && !invoice.refunded,'Chỉ liên kết hóa đơn dịch vụ/buổi thực hiện phù hợp.');
        ensure(!invoice.appointmentId || String(invoice.appointmentId)===String(appointment._id),'Hóa đơn đã liên kết lịch khác.',409);
        const existing=await Invoice.findOne({...scope,appointmentId:appointment._id}).session(session);
        ensure(!existing || String(existing._id)===String(invoice._id),'Lịch đã có hóa đơn. Mở hóa đơn đã liên kết.',409);
        const uses=await TreatmentUse.find({...scope,checkoutInvoiceId:invoice._id}).session(session);
        const serviceIds=(invoice.serviceItems?.length ? invoice.serviceItems.filter((line:any)=>invoice.kind!=='SESSION' || line.total>0).map((line:any)=>String(line.serviceId)) : invoice.serviceId ? [String(invoice.serviceId)] : []);
        // Session service lines may share a serviceId with standalone work; the
        // explicit checkout selection is checked before creation as well.
        ensure(coversVisit(appointment,serviceIds,uses.map(use=>String(use.treatmentId))),'Hóa đơn chưa đủ dịch vụ/liệu trình của lịch.');
        ensure(uses.every(use=>!use.appointmentId || String(use.appointmentId)===String(appointment._id)),'Buổi đã liên kết lịch khác.',409);
        ensure(invoice.performedAt && invoice.performedBy,'Hóa đơn chưa ghi nhận người thực hiện.');
        ensure(!appointment.staffId || String(appointment.staffId)===String(invoice.performedBy),'Nhân viên thực hiện không khớp lịch.');
        const before={appointment:appointment.toObject(),invoiceAppointmentId:invoice.appointmentId};
        invoice.appointmentId=appointment._id;await invoice.save({session});
        if(uses.length && !uses.some(use=>use.appointmentId)) {uses[0].appointmentId=appointment._id;await uses[0].save({session});}
        appointment.staffId=invoice.performedBy;appointment.status='COMPLETED';await appointment.save({session});
        await create(Audit,{actorId:actor.id,action:'linkAppointmentInvoice',targetId:appointment._id,details:{before,after:appointment.toObject(),invoiceId:invoice._id,reason}});
      };
      const execute = async (op:Operation,data:any): Promise<any> => {
      target=undefined;appointmentBefore=undefined;linkedInvoiceId=undefined;treatmentUseId=undefined;replacementAppointmentId=undefined;financialBefore=undefined;
      switch (op) {
        case 'previewInvoiceAdjustment':
        case 'applyInvoiceAdjustment':
          return adjustInvoice(actor,schemas.applyInvoiceAdjustment.parse(data),session,op==='applyInvoiceAdjustment');
        case 'refundInvoiceAdjustment':
          return refundInvoiceAdjustment(actor,schemas.refundInvoiceAdjustment.parse(data),session,receipt);
        case 'splitPayment': {
          const d = schemas.splitPayment.parse(data);
          const invoice = await get(Invoice, d.invoiceId);
          const amount = money(d.payments.reduce((sum, payment) => sum + payment.amount, 0));
          ensure(amount <= invoice.total - invoice.paid, 'Số thu vượt công nợ hóa đơn.');
          const paymentIds: string[] = [];
          // Reuse all receipt, assignment, day, allocation and commission guards.
          // Child audits and both receipts commit with the single outer idempotency key.
          for (const payment of d.payments) {
            const result = await execute('payment', { ...payment, invoiceId: d.invoiceId });
            paymentIds.push(result.id);
          }
          await create(Audit, { actorId: actor.id, action: 'splitPayment', targetId: invoice._id,
            details: { invoiceId: d.invoiceId, amount, paymentIds } });
          return { id: d.invoiceId, invoiceId: d.invoiceId, paymentIds, message: 'Đã ghi nhận thanh toán.' };
        }
        case 'previewPackageAdvisorReplacement':
        case 'replacePackageAdvisor':
          return replacePackageAdvisor(actor, data, session, op==='replacePackageAdvisor');
        case 'correctInvoiceDate': {
          const d=schemas.correctInvoiceDate.parse(data);
          const invoice=await get(Invoice,d.id);
          ensure(!invoice.openingBalance,'Chứng từ nhập ban đầu cần đối soát riêng, không đổi ngày bán.');
          ensure(invoice.updatedAt?.toISOString()===d.expectedUpdatedAt,'Hóa đơn đã thay đổi. Tải lại trước khi sửa.',409);
          dayBounds(d.issuedOn);
          ensure(d.issuedOn<=today,'Không nhập hóa đơn ngày tương lai.');
          const oldDay=spaDay(invoice.createdAt);
          for(const day of new Set([oldDay,d.issuedOn])) {
            ensure(!await Day.exists({...scope,day,status:'CLOSED'}).session(session),'Ngày '+day+' đã chốt sổ. Chủ spa cần mở lại trước khi sửa ngày hóa đơn.',409);
          }
          const proposedBusinessDate = d.issuedOn === oldDay ? invoice.createdAt : new Date(d.issuedOn+'T12:00:00+07:00');
          await moveInvoiceCommissionPeriod(actor.spaId, { ...invoice.toObject(), createdAt: proposedBusinessDate }, invoice.createdAt, session, false);
          const receiptChanges: {receiptId:string;paymentId:string;amount:number;method:string;before:string;after:string}[]=[];
          if(d.adjustPaymentDates) {
            ensure(!invoice.refunded,'Hóa đơn đã hoàn tiền cần đối soát riêng trước khi sửa ngày thu.');
            const payments=await Payment.find({...scope,invoiceId:invoice._id,reversed:{$ne:true}}).session(session);
            ensure(payments.length>0,'Hóa đơn không có khoản thu trực tiếp để điều chỉnh ngày. Tiền cọc và thẻ không được chuyển ngày.');
            for(const payment of payments) {
              const receipt=await get(CashEntry,String(payment.receiptId));
              ensure(receipt.kind==='PAYMENT' && receipt.direction==='IN' && !receipt.reversed && receipt.amount===payment.amount,'Khoản thu không còn nguyên trạng, cần đối soát riêng.',409);
              ensure(!await CashEntry.exists({...scope,originalId:receipt._id}).session(session),'Khoản thu đã có giao dịch đảo, cần đối soát riêng.',409);
              ensure(!await Payment.exists({...scope,receiptId:receipt._id,_id:{$ne:payment._id}}).session(session),'Khoản thu dùng chung cần đối soát riêng.',409);
              if(receipt.day!==d.issuedOn) receiptChanges.push({receiptId:String(receipt._id),paymentId:String(payment._id),amount:receipt.amount,method:receipt.method,before:receipt.day,after:d.issuedOn});
            }
            for(const day of new Set(receiptChanges.flatMap(change=>[change.before,change.after]))) {
              const book=await Day.findOneAndUpdate({...scope,day,status:'OPEN'},{$inc:{revision:1}},{session,returnDocument:'after'});
              ensure(book,'Sổ ngày '+day+' chưa mở hoặc đã chốt. Chủ spa cần mở/mở lại sổ trước khi sửa ngày thu.',409);
            }
            for(const change of receiptChanges) {
              await CashEntry.updateOne({...scope,_id:change.receiptId,day:change.before},{$set:{day:change.after}},{session});
            }
          }
          const before={createdAt:invoice.createdAt,recordedAt:invoice.recordedAt};
          const createdAt=d.issuedOn===oldDay ? invoice.createdAt : new Date(d.issuedOn+'T12:00:00+07:00');
          const recordedAt=invoice.recordedAt || invoice.createdAt;
          commissionPeriods = await moveInvoiceCommissionPeriod(actor.spaId, { ...invoice.toObject(), createdAt }, invoice.createdAt, session);
          await Invoice.updateOne({...scope,_id:invoice._id},{$set:{createdAt,recordedAt,updatedAt:new Date()}},{session,timestamps:false,overwriteImmutable:true});
          await create(Audit,{actorId:actor.id,action:op,targetId:invoice._id,details:{reason:d.reason,adjustPaymentDates:d.adjustPaymentDates,receiptChanges,commissionPeriods,before,after:{createdAt,recordedAt}}});
          return {id:String(invoice._id),invoiceId:String(invoice._id),message:d.adjustPaymentDates ? 'Đã điều chỉnh ngày hóa đơn và ngày thu tiền. Số tiền không đổi.' : 'Đã điều chỉnh ngày hóa đơn. Giữ nguyên tiền và lịch sử thực hiện.'};
        }
        case 'linkAppointmentInvoice': {
          const d=schemas.linkAppointmentInvoice.parse(data);
          target=await get(Appointment,d.appointmentId);
          const invoice=await get(Invoice,d.invoiceId);
          await linkVisit(target,invoice,d.reason);
          return {id:String(target._id),invoiceId:String(invoice._id),message:'Đã liên kết lịch và hóa đơn.'};
        }
        case 'productGroup':
        case 'updateProductGroup': {
          const d = schemas[op].parse(data);
          const nameKey = productNameKey(d.name);
          const existingId = 'id' in d && typeof d.id === 'string' ? d.id : undefined;
          ensure(!await ProductGroup.exists({ ...scope, nameKey, ...(existingId ? { _id: { $ne: existingId } } : {}) }).session(session), 'Tên nhóm sản phẩm đã tồn tại.', 409);
          if (existingId) { target = await get(ProductGroup, existingId); target.name = d.name; target.nameKey = nameKey; await target.save({ session }); }
          else target = await create(ProductGroup, { name: d.name, nameKey });
          break;
        }
        case 'product':
        case 'updateProduct': {
          const d = schemas[op].parse(data);
          const existingId = 'id' in d && typeof d.id === 'string' ? d.id : undefined;
          if (d.groupId) await get(ProductGroup, d.groupId);
          if (d.imageUrl?.startsWith('/api/product-images/')) {
            const imageId = productImageId(d.imageUrl) || '';
            const image = await mongoose.connection.db!.collection('product_images.files').findOne({
              _id: new mongoose.Types.ObjectId(imageId), 'metadata.spaId': actor.spaId, 'metadata.kind': 'PRODUCT_IMAGE',
            }, { session });
            ensure(image, 'Ảnh sản phẩm không thuộc spa này.', 400);
          }
          if (d.sku) ensure(!await Product.exists({ ...scope, sku: d.sku, ...(existingId ? { _id: { $ne: existingId } } : {}) }).session(session), 'Mã sản phẩm đã tồn tại.', 409);
          const values = { origin: d.origin || undefined, manufacturedOn: d.manufacturedOn || undefined, expiresOn: d.expiresOn || undefined, name: d.name, ...(d.sku ? { sku: d.sku } : {}), sizeMl: d.sizeMl, price: d.price, groupId: d.groupId || undefined, description: d.description || undefined, imageUrl: (d.imageUrl && d.imageUrl.trim()) ? productImageUrl(d.imageUrl.trim()) : undefined, minStock: d.minStock ?? 0 };
          if (existingId) { target = await get(Product, existingId); Object.assign(target, values); await target.save({ session }); }
          else target = await create(Product, { ...values, sku: d.sku || 'SP-' + new mongoose.Types.ObjectId().toHexString().toUpperCase(), unit: 'Sản phẩm' });
          break;
        }
        case 'productStatus': {
          const d = schemas.productStatus.parse(data); target = await get(Product, d.id); target.active = d.active; await target.save({ session }); break;
        }
        case 'stockMovement': {
          const d = schemas.stockMovement.parse(data); const product = await get(Product, d.productId);
          const before = product.stock; product.stock = stockBalance(before, d.direction, d.quantity);
          await product.save({ session });
          target = await create(StockMovement, { ...d, productName: product.name, sku: product.sku, unit: product.unit, actorId: actor.id, actorName: user.name, kind: 'MANUAL', before, after: product.stock });
          break;
        }
        case 'productInvoice': {
          const d=schemas.productInvoice.parse(data);await get(Customer,d.customerId);
          if(d.dueDate)dayBounds(d.dueDate);
          target=await create(Invoice,{customerId:d.customerId,kind:'PRODUCT',description:'',total:0,paid:0,...(d.dueDate?{dueDate:d.dueDate}:{})});
          await addProducts(target,d.items,d.productSellerId);linkedInvoiceId=String(target._id);break;
        }
        case 'sellProduct': {
          const d = schemas.sellProduct.parse(data); const seller=await productSellerFor(d.productSellerId); const customer = await get(Customer, d.customerId); const product = await get(Product, d.productId);
          ensure(product.active, 'Sản phẩm đã ngừng bán.');
          if (d.dueDate) dayBounds(d.dueDate);
          const before = product.stock; product.stock = stockBalance(before, 'OUT', d.quantity);
          const unitPrice = d.unitPrice ?? product.price;
          target = await create(Invoice, { customerId: customer._id, productId: product._id, productName: product.name, productSku: product.sku, productUnit: product.unit, quantity: d.quantity, unitPrice, productItems:[{lineId:newLineId(),productId:product._id,name:product.name,unit:product.unit,quantity:d.quantity,unitPrice,total:productTotal(unitPrice,d.quantity),...seller}], ...seller,productCommissionVersion:1,productCommissionAccrued:0, description: product.name, total: productTotal(unitPrice, d.quantity), paid: 0, kind: 'PRODUCT', ...(d.dueDate ? { dueDate: d.dueDate } : {}), ...await consultant(customer, d.consultantId) });
          await product.save({ session });
          await create(StockMovement, { productId: product._id, productName: product.name, sku: product.sku, unit: product.unit, actorId: actor.id, actorName: user.name, kind: 'SALE', direction: 'OUT', quantity: d.quantity, before, after: product.stock, reason: 'Bán hàng', invoiceId: target._id });
          linkedInvoiceId = String(target._id);
          break;
        }
        case 'setServiceCommission': {
          const d = schemas.setServiceCommission.parse(data);
          target = await get(Service, d.serviceId);
          financialBefore = { serviceId: target._id, commission: target.commission ?? 0 };
          target.commission = d.commission;
          await target.save({ session });
          break;
        }
        case 'setSalaryPolicy': {
          const {staffId,...policy} = schemas.setSalaryPolicy.parse(data);
          target = await User.findOne({...scope,_id:staffId,role:'STAFF'}).select('+salaryPolicy').session(session);
          ensure(target,'Không tìm thấy nhân viên.',404); appointmentBefore = {salaryPolicy:target.salaryPolicy};
          target.salaryPolicy = policy; await target.save({session}); break;
        }
        case 'recordWorkday': {
          ensure(false,'SpaCare chỉ ghi nhận nghỉ phép; luồng ghi ngày công đã ngừng.',409);
          break;
        }
        case 'recordStaffLeave': {
          const d = schemas.recordStaffLeave.parse(data);
          ensure(actor.role === 'OWNER' || d.staffId === actor.id,'Chỉ được gửi ngày nghỉ của mình.',403);
          const staff = await get(User,d.staffId); ensure(staff.role === 'STAFF','Lương và chấm công chỉ áp dụng cho nhân viên, không áp dụng cho chủ spa.',403);
          target = d.id ? await get(StaffLeave,d.id) : null;
          ensure(!target || String(target.staffId) === d.staffId,'Không đổi nhân viên của bản ghi nghỉ.');
          ensure(!target || actor.role === 'OWNER' || target.status === 'PENDING','Chỉ OWNER sửa bản nghỉ đã duyệt hoặc từ chối.',403);
          ensure(actor.role === 'OWNER' || !d.paid,'Chỉ OWNER xác định nghỉ hưởng lương.',403);
          const startDay = d.startDay || d.day!, endDay = d.endDay || startDay;
          const candidate = {...d,day:startDay,startDay,endDay,status:target?.status || 'PENDING'};
          const others = await StaffLeave.find({...scope,staffId:d.staffId,...(target ? {_id:{$ne:target._id}} : {})}).session(session);
          ensure(!others.some(r => leavesOverlap(r.toObject(),candidate)),'Khoảng nghỉ trùng bản ghi khác.',409);
          appointmentBefore = target?.toObject() || {status:null};
          if (!target) target = new StaffLeave({...scope,staffId:d.staffId});
          Object.assign(target,{day:startDay,startDay,endDay,period:d.period,type:d.type,note:d.note,paid:d.paid,staffName:staff.name,actorId:actor.id,status:candidate.status});
          if (target.status === 'APPROVED') {target.reviewedBy=actor.id;target.reviewedAt=new Date();}
          await target.save({session}); break;
        }
        case 'reviewStaffLeave': {
          const d = schemas.reviewStaffLeave.parse(data); target = await get(StaffLeave,d.id);
          ensure((await get(User,String(target.staffId))).role === 'STAFF','Không chấm công/nghỉ phép cho chủ spa.',403);
          ensure(target.status === 'PENDING','Bản ghi đã được xử lý; OWNER có thể sửa nội dung.',409);
          appointmentBefore = target.toObject(); target.status=d.status;target.paid=d.status === 'APPROVED' && d.paid;target.reviewedBy=actor.id;target.reviewedAt=new Date();
          await target.save({session});break;
        }
        case 'refundPackage': {
          const d = schemas.refundPackage.parse(data);
          ensure(!await CashCard.exists({ ...scope, sourceInvoiceId: d.invoiceId }).session(session), 'Gói có thẻ tiền tặng: cần chốt quy trình xử lý thẻ trước khi hoàn tiền.', 409); const invoice = await get(Invoice,d.invoiceId);
          ensure(!invoice.openingBalance,'Không hoàn tiền bằng chứng từ chuyển số dư lịch sử.',409);
          ensure(invoice.kind === 'PACKAGE','Chỉ hoàn tiền cho hóa đơn bán gói.');
          ensure(d.amount <= invoice.paid - (invoice.refunded || 0),'Số hoàn vượt phần thực thu còn lại.');
          paymentEvidence(d.method,d.receivedConfirmation,d.reason,d.transferReference);
          target = await receipt({amount:d.amount,method:d.method,direction:'OUT',kind:'REFUND',customerId:invoice.customerId,note:d.reason,transferReference:d.transferReference});
          invoice.refunded = (invoice.refunded || 0)+d.amount; await invoice.save({session});
          await syncSaleCommission(invoice,'REFUND',String(target._id)); break;
        }
        case 'setStaffSalary': {
          const d = schemas.setStaffSalary.parse(data);
          target = await User.findOne({ ...scope, _id: d.staffId, role: 'STAFF' }).select('+baseSalary').session(session);
          ensure(target, 'Không tìm thấy nhân viên trong spa.', 404);
          financialBefore = { staffId: target._id, baseSalary: target.baseSalary ?? null };
          target.baseSalary = d.baseSalary;
          await target.save({ session });
          break;
        }
        case 'savePayroll': {
          const d = schemas.savePayroll.parse(data);
          ensure(d.month <= today.slice(0, 7), 'Chưa lập bảng lương tháng tương lai.');
          ensure(!(d.bonus || d.deductions) || !!d.note.trim(), 'Nhập lý do cho thưởng hoặc khấu trừ.');
          const staff = await User.findOne({ ...scope, _id: d.staffId, role: 'STAFF' }).select('+baseSalary').session(session);
          ensure(staff && staff.role === 'STAFF', 'Không tìm thấy nhân viên trong spa.', 404);
          const existing = await Payroll.findOne({ ...scope, staffId: d.staffId, month: d.month }).session(session);
          ensure(!existing || existing.status === 'DRAFT', 'Bảng lương đã duyệt, không được sửa số liệu.', 409);
          ensure(existing ? d.id === String(existing._id) : !d.id, 'Bảng lương đã tồn tại hoặc đã thay đổi. Mở đúng bản nháp để cập nhật.', 409);
          financialBefore = existing ? payrollSnapshot(existing) : { status: null };
          const baseSalary = d.baseSalary ?? existing?.baseSalary ?? staff.baseSalary;
          ensure(baseSalary !== undefined, 'Cần cài lương cơ bản hoặc nhập lương tháng trước.');
          const commissions = await pendingCommissions(d.staffId, d.month, existing?._id);
          const { id, ...input } = d;
          // Persist only the declared snapshot fields; approval-only checks such as
          // pendingLeaves must never enter either the create or update payload.
          const { salaryPolicy, leaveStats, workdays, attendanceDigest } = await attendanceFor(d.staffId,d.month);
          const values: any = { ...input, salaryPolicy, leaveStats, workdays, attendanceDigest, baseSalary, staffName: staff.name, needsRecalculation:false };
          fillPayroll(values, commissions);
          if (existing) { Object.assign(existing, values); await existing.save({ session }); target = existing; }
          else target = await create(Payroll, values);
          break;
        }
        case 'approvePayroll': {
          const d = schemas.approvePayroll.parse(data);
          target = await get(Payroll, d.id);
          ensure((await get(User,String(target.staffId))).role === 'STAFF','Bảng lương chỉ áp dụng cho nhân viên.',403);
          financialBefore = payrollSnapshot(target);
          if (target.status !== 'DRAFT') { ensure(target.total === d.expectedTotal, 'Số tiền bảng lương đã thay đổi.', 409); break; }
          const commissions = await pendingCommissions(String(target.staffId), target.month, target._id);
          const attendance = await attendanceFor(String(target.staffId),target.month);
          ensure(attendance.attendanceDigest === target.attendanceDigest,'Ngày nghỉ hoặc chính sách đã đổi, hoặc nháp dùng cách tính công cũ. Cập nhật nháp trước khi duyệt.',409);
          ensure(!attendance.pendingLeaves,'Còn ngày nghỉ chờ duyệt trong kỳ. Duyệt hoặc từ chối nghỉ rồi cập nhật nháp trước khi duyệt lương.',409);
          // Refresh only the DRAFT's computed commission fields under Control.
          // expectedTotal below still guards the latest value shown to the owner.
          fillPayroll(target, commissions);
          target.needsRecalculation = false;
          // Current source ownership is checked again when attaching each ledger.
          ensure(target.total === d.expectedTotal, 'Số tiền đã thay đổi. Kiểm tra lại bảng lương.', 409);
          const attachPayroll = async (model: mongoose.Model<any>, commissionIds: any[]) => {
            const selected = commissionIds || [];
            if (!selected.length) return;
            const candidates = await model.find({ ...scope, _id: { $in: selected } }).select('_id payrollId').session(session).lean();
            ensure(candidates.length === selected.length && candidates.every(row => !row.payrollId || String(row.payrollId) === String(target._id)), 'Hoa hồng đã được chốt ở bảng lương khác. Cập nhật bản nháp trước khi duyệt.', 409);
            const result = await model.updateMany({ ...scope, _id: { $in: selected }, $or: [{ payrollId: { $exists: false } }, { payrollId: null }, { payrollId: target._id }] }, { $set: { payrollId: target._id } }, { session });
            ensure(result.matchedCount === selected.length, 'Hoa hồng đã được chốt ở bảng lương khác. Cập nhật bản nháp trước khi duyệt.', 409);
          };
          await attachPayroll(Commission,target.commissionIds);
          await attachPayroll(InvoiceLineCommission,target.invoiceLineCommissionIds);
          await attachPayroll(SaleCommission,target.saleCommissionIds);
          await attachPayroll(SharedSaleCommission,target.sharedSaleCommissionIds);
          target.status = 'APPROVED'; target.approvedBy = actor.id; target.approvedAt = new Date();
          await target.save({ session });
          break;
        }
        case 'payPayroll': {
          const d = schemas.payPayroll.parse(data);
          target = await get(Payroll, d.id);
          ensure((await get(User,String(target.staffId))).role === 'STAFF','Bảng lương chỉ áp dụng cho nhân viên.',403);
          financialBefore = payrollSnapshot(target);
          if (target.status === 'PAID') break;
          ensure(target.status === 'APPROVED', 'Chủ spa cần duyệt bảng lương trước khi chi.');
          ensure(d.method !== 'BANK_TRANSFER' || (d.transferReference || d.note).trim().length >= 3, 'Nhập ghi chú/tham chiếu chuyển khoản lương.');
          if (target.total > 0) {
            const entry = await receipt({ amount: target.total, direction: 'OUT', method: d.method, kind: 'PAYROLL',
              payrollId: target._id, employeeId: target.staffId, note: d.note || `Lương ${target.month} · ${target.staffName}`, transferReference: d.transferReference });
            target.receiptId = entry._id;
          }
          target.status = 'PAID'; target.paidBy = actor.id; target.paidAt = new Date();
          await target.save({ session });
          break;
        }
        case 'completeInvoiceService': {
          const d = schemas.completeInvoiceService.parse(data);
          target = await get(Invoice, d.id);
          ensure((target.serviceId||target.serviceItems?.length) && (!target.kind || target.kind === 'SERVICE')&&!target.treatmentUseId&&!target.treatmentSessions?.length, 'Chỉ hoàn thành hóa đơn dịch vụ lẻ.');
          ensure(!target.appointmentId, 'Hoàn thành dịch vụ có lịch tại mục Lịch hẹn.');
          const sourcePlans=await Treatment.find({...scope,invoiceId:target._id}).session(session);
          for(const plan of sourcePlans){
            const knownUnused=plan.packageType==='TIME'?plan.usedSessions===0:Number.isSafeInteger(plan.totalSessions)&&Number.isSafeInteger(plan.remaining)&&plan.totalSessions===plan.remaining;
            const useState=await treatmentUseState(actor.spaId,plan._id,session);
            ensure(plan.status==='CANCELLED'&&knownUnused&&treatmentUsed(plan,useState.effectiveCount)===0,'Hóa đơn có quyền lợi gói/buổi đã dùng hoặc thiếu nguồn xác minh; không xác nhận lại như dịch vụ lẻ.',409);
          }
          if (target.performedAt) { ensure(String(target.performedBy) === d.staffId||target.serviceItems?.some((item:any)=>String(item.performerId)===d.staffId), 'Dịch vụ đã ghi nhận cho nhân viên khác.', 409); break; }
          const fallback=await get(User,d.staffId);ensure(fallback.active,'Nhân viên không hoạt động.');
          const original=target.serviceItems?.length?target.serviceItems:[{lineId:newLineId(),serviceId:target.serviceId,total:target.total}];
          const items=[];
          for(const row of original){
            const service=await get(Service,String(row.serviceId)),staff=await get(User,String(row.performerId||d.staffId));
            ensure(staff.active,'Nhân viên không hoạt động.');
            items.push({...(row.toObject?.()||row),lineId:row.lineId||newLineId(),name:row.name||service.name,performerId:staff._id,commission:money(row.commission??(original.length===1?target.commission:undefined)??service.commission??0,true)});
          }
          target.serviceItems = items; target.commission = money(items.reduce((sum,item)=>sum+item.commission,0),true); target.performedBy = items[0].performerId; target.performedAt = new Date();
          await target.save({ session });
          for(const item of items)if(item.commission)await accrueCommission(target,String(item.performerId),'INVOICE',String(item.lineId),target.performedAt,item.commission,item);
          break;
        }
        case 'customer': {
          const d = schemas.customer.parse(data);
          const customers = await Customer.find(scope).select('phone').session(session);
          if (d.consultantId) await consultant({}, d.consultantId);
          ensure(!d.phone || !customers.some(c => phone.safeParse(c.phone).data === d.phone), 'Số điện thoại đã tồn tại.', 409);
          target = await create(Customer, d);
          break;
        }
        case 'updateCustomer': {
          const { id, ...d } = schemas.updateCustomer.parse(data);
          target = await get(Customer, id);
          if (d.consultantId) await consultant({}, d.consultantId);
          if (!d.consultantId) target.consultantId = undefined;
          const customers = await Customer.find({ ...scope, _id: { $ne: id } }).select('phone').session(session);
          ensure(!d.phone || !customers.some(c => phone.safeParse(c.phone).data === d.phone), 'Số điện thoại đã tồn tại.', 409);
          target.phone = d.phone;
          Object.assign(target, d);
          await target.save({ session });
          break;
        }
        case 'packageTemplate':
        case 'updatePackageTemplate': {
          const d = op === 'packageTemplate' ? schemas.packageTemplate.parse(data) : schemas.updatePackageTemplate.parse(data);
          const service = await get(Service, d.serviceId);
          ensure(service.active, 'Dịch vụ không hoạt động.');
          if ('id' in d) { target = await get(PackageTemplate, String(d.id)); const { id, ...values } = d; Object.assign(target, values); if (d.packageType === 'TIME') target.totalSessions = undefined; else target.durationMonths = undefined; await target.save({ session }); }
          else target = await create(PackageTemplate, d);
          break;
        }
        case 'packageTemplateStatus': {
          const d = schemas.packageTemplateStatus.parse(data);
          target = await get(PackageTemplate, d.id); target.active = d.active; await target.save({ session }); break;
        }
        case 'updateService': {
          const { id, ...d } = schemas.updateService.parse(data);
          target = await get(Service, id);
          Object.assign(target, d);
          await target.save({ session });
          break;
        }
        case 'serviceStatus': {
          const d = schemas.serviceStatus.parse(data);
          target = await get(Service, d.id);
          ensure(d.active || !await Appointment.exists({ ...scope, serviceId: d.id, status: 'CONFIRMED' }).session(session), 'Dịch vụ còn lịch hẹn chưa xử lý.', 409);
          target.active = d.active;
          await target.save({ session });
          break;
        }
        case 'updateUser': {
          const { id, ...d } = schemas.updateUser.parse(data);
          target = await get(User, id);
          ensure(target.role === 'STAFF', 'Chỉ sửa tài khoản nhân viên.', 403);
          ensure(!await User.exists({ _id: { $ne: id }, phone: d.phone }).session(session), 'Số điện thoại đã tồn tại.', 409);
          Object.assign(target, d);
          await target.save({ session });
          break;
        }
        case 'userStatus': {
          const d = schemas.userStatus.parse(data);
          target = await get(User, d.id);
          ensure(target.role === 'STAFF' && d.id !== actor.id, 'Không thể khóa tài khoản chủ spa.', 403);
          ensure(d.active || !await Appointment.exists({ ...scope, staffId: d.id, status: 'CONFIRMED' }).session(session), 'Nhân viên còn lịch hẹn chưa xử lý.', 409);
          target.active = d.active;
          await target.save({ session });
          break;
        }
        case 'serviceGroup': {
          const d = schemas.serviceGroup.parse(data);
          const nameKey = serviceGroupKey(d.name);
          const existing = await ServiceGroup.exists({...scope,nameKey}).session(session);
          const legacy = await Service.find(scope).distinct('category').session(session);
          ensure(!existing && !legacy.some(name=>typeof name==='string'&&serviceGroupKey(name)===nameKey), 'Nhóm dịch vụ đã tồn tại. Chọn nhóm có sẵn.',409);
          target = await create(ServiceGroup,{name:d.name,nameKey,actorId:actor.id});
          break;
        }
        case 'service':
          target = await create(Service, schemas.service.parse(data));
          break;
        case 'user': {
          const d = schemas.user.parse(data);
          ensure(!await User.exists({ phone: d.phone }).session(session), 'Số điện thoại đã tồn tại.', 409);
          target = await create(User, {
            name: d.name,
            phone: d.phone,
            passwordHash: hashPassword(d.password),
            role: 'STAFF',
            cashier: d.cashier,
          });
          break;
        }
        case 'appointment': {
          const d = schemas.appointment.parse(data);
          await get(Customer, d.customerId);
          const service = await get(Service, d.serviceId);
          const staff = d.staffId ? await get(User, d.staffId) : null;
          ensure(service.active && (!staff || (staff.active && ['OWNER', 'STAFF'].includes(staff.role))), 'Dịch vụ/nhân viên không hoạt động.');
          ensure(!(d.treatmentId && d.treatmentIds), 'Chỉ gửi một danh sách liệu trình.');
          const treatmentIds = d.treatmentIds || (d.treatmentId ? [d.treatmentId] : []);
          const requestedServices = [];
          const serviceIds=d.serviceIds || (!treatmentIds.length ? [d.serviceId] : []);
          for (const [index,id] of treatmentIds.entries()) {
            const treatment = await get(Treatment,id);
            const {purchase} = await checkTreatmentUse(treatment,spaDay(new Date(d.startAt)));
            const selectedService = await get(Service,String(treatment.serviceId || purchase.serviceId));
            ensure(String(treatment.customerId) === d.customerId && (index > 0 || String(selectedService._id) === d.serviceId), 'Gói phải thuộc đúng khách và dịch vụ.');
            ensure(selectedService.active, 'Dịch vụ của gói đã ngừng hoạt động.');
            requestedServices.push({serviceId:selectedService._id,name:treatment.name});
          }
          for(const id of serviceIds){
            const selected=await get(Service,id);ensure(selected.active,'Dịch vụ đã ngừng hoạt động.');
            requestedServices.push({serviceId:selected._id,name:selected.name});
          }
          ensure(requestedServices.length<=60,'Tối đa 30 dịch vụ lẻ và 30 liệu trình.');
          ensure(treatmentIds.length || serviceIds[0]===d.serviceId,'Dịch vụ đầu không khớp danh sách.');
          const startAt = new Date(d.startAt);
          ensure(startAt >= new Date(), 'Không đặt lịch trong quá khứ.');
          ensure(withinArrivalHours(startAt), 'Giờ đến phải nằm trong 09:00–22:00.');
          target = await create(Appointment, { ...d, serviceIds, requestedServices, ...(treatmentIds.length ? {treatmentId:treatmentIds[0],treatmentIds} : {}), startAt });
          await queueAppointmentCreatedNotifications(target, session);
          break;
        }
        case 'appointmentStatus': {
          const d = schemas.appointmentStatus.parse(data);
          target = await get(Appointment, d.id);
          ensure(target.status === 'CONFIRMED' || (target.status === 'POSTPONED' && d.status === 'CANCELLED'), 'Trạng thái lịch không cho phép thao tác này.');
          ensure(
            actor.role === 'OWNER' || actor.cashier || String(target.staffId) === actor.id,
            'Chỉ được cập nhật lịch của mình.',
            403,
          );
          if (d.status === 'COMPLETED') {
            ensure(!target.treatmentId, 'Lịch thuộc gói phải hoàn thành kèm xác nhận buổi.');
            ensure(appointmentServiceIds(target).length<=1,'Dùng hoàn thành và lập hóa đơn để ghi đủ các dịch vụ.');
            ensure(target.startAt <= new Date(), 'Chưa tới thời gian thực hiện lịch.');
            let invoice = await Invoice.findOne({ ...scope, appointmentId: target._id }).session(session);
            if (!invoice) {
              const service = await get(Service, String(target.serviceId));
                const customer = await get(Customer, String(target.customerId));
                invoice = await create(Invoice, { appointmentId: target._id, customerId: target.customerId, serviceId: target.serviceId, description: service.name, total: money(service.price), paid: 0, kind: 'SERVICE', commission: service.commission || 0, ...await consultant(customer) });
            }
            linkedInvoiceId = String(invoice._id);
              await accrueCommission(invoice, String(target.staffId), 'APPOINTMENT', String(target._id));
          }
          if (d.status === 'POSTPONED') ensure(d.reason.length > 0, 'Cần lý do hoãn lịch.');
          appointmentBefore = target.toObject();
          target.status = d.status;
          target.changeReason = d.reason;
          await target.save({ session });
          break;
        }
        case 'completeTreatmentAppointment': {
          const d = schemas.completeTreatmentAppointment.parse(data);
          target = await get(Appointment, d.id);
          ensure(actor.role === 'OWNER' || actor.cashier || String(target.staffId) === actor.id, 'Chỉ được hoàn thành lịch của mình.', 403);
          ensure(target.treatmentId, 'Lịch không liên kết gói liệu trình.');
          ensure(['CONFIRMED', 'COMPLETED'].includes(target.status), 'Lịch hoãn hoặc hủy không thể hoàn thành.');
          ensure(target.startAt <= new Date(), 'Chưa tới thời gian thực hiện lịch.');
          const oldUse = await TreatmentUse.findOne({ ...scope, appointmentId: target._id }).session(session);
          if (oldUse) {
            ensure(target.status === 'COMPLETED', 'Trạng thái lịch và buổi ghi nhận không khớp.', 409);
            treatmentUseId = String(oldUse._id);
            const existing = await Invoice.findOne({ ...scope, treatmentUseId: oldUse._id }).session(session);
            if (existing) linkedInvoiceId = String(existing._id);
            break;
          }
          const ids = target.treatmentIds?.length ? target.treatmentIds.map(String) : [String(target.treatmentId)];
          const selections = d.treatments || [{treatmentId:String(target.treatmentId),signature:d.signature,remainingBefore:d.remainingBefore}];
          const invoiceSignature = commonSignature(d.signature,selections);
          ensure(selections.every(item=>ids.includes(item.treatmentId)) && ids.every((id: string)=>selections.some(item=>item.treatmentId===id)), 'Xác nhận đủ từng liệu trình trong lịch.');
          ensure(!await Invoice.exists({ ...scope, appointmentId: target._id }).session(session), 'Lịch đã có hóa đơn; cần đối chiếu trước.', 409);
          appointmentBefore = target.toObject();
          if (!target.staffId) {
            ensure(d.staffId, 'Chọn nhân viên thực hiện trước khi hoàn thành lịch.');
            const performer = await get(User, d.staffId!);
            ensure(performer.active && ['OWNER','STAFF'].includes(performer.role), 'Nhân viên thực hiện không hợp lệ.');
            target.staffId = performer._id;
          }
          let combined: any;
          for (const item of selections) {
            const treatment = await get(Treatment,item.treatmentId);
            ensure(String(treatment.customerId) === String(target.customerId), 'Gói không khớp khách.');
            const itemSig = item.signature || invoiceSignature;
            const recorded = await recordUse({...item,signature:itemSig},String(target._id),String(target.staffId),combined);
            treatmentUseId ||= String(recorded._id);
            combined = await get(Invoice,linkedInvoiceId!);
          }
          const extras=[];
          for(const id of target.serviceIds || []){
            const service=await get(Service,String(id));ensure(service.active,'Dịch vụ đã ngừng hoạt động.');
            extras.push({serviceId:String(service._id),total:money(service.price),performerId:String(target.staffId)});
          }
          await addServices(combined,extras);
          target.status = 'COMPLETED';
          await target.save({ session });
          break;
        }
        case 'completeAppointment': {
          const d = schemas.completeAppointment.parse(data);
          target = await get(Appointment, d.id);
          const finance = actor.role === 'OWNER' || actor.cashier;
          ensure(finance || String(target.staffId) === actor.id, 'Chỉ được hoàn thành lịch của mình.', 403);
          ensure(finance || (!d.existingInvoiceId && !d.dueDate && !d.description && d.total === undefined && !d.consultantId), 'Chỉ thu ngân được chọn hoặc nhập thông tin hóa đơn.', 403);
          ensure(!target.treatmentId, 'Lịch thuộc gói không tạo hóa đơn dịch vụ lẻ.');
          ensure(['CONFIRMED', 'COMPLETED'].includes(target.status), 'Chỉ lập hóa đơn cho lịch đang xác nhận hoặc đã hoàn thành.');
          ensure(target.startAt <= new Date(), 'Chưa tới thời gian thực hiện lịch.');
          if (d.dueDate) dayBounds(d.dueDate);
          const existing = await Invoice.findOne({ ...scope, appointmentId: target._id }).session(session);
          let invoice = existing;
          if (existing && d.existingInvoiceId)
            ensure(String(existing._id) === d.existingInvoiceId, 'Lịch đã liên kết hóa đơn khác.', 409);
          const requestedIds = appointmentServiceIds(target);
          if (requestedIds.length > 1 && !invoice) {
            ensure(!d.existingInvoiceId, 'Lịch nhiều dịch vụ cần lập hóa đơn đủ các dịch vụ.');
            const serviceItems = [];
            for (const id of requestedIds) {
              const service = await get(Service, id);
              ensure(service.active, 'Dịch vụ đã ngừng cung cấp.');
              serviceItems.push({ serviceId: service._id, name: service.name, total: invoiceCharge(service.price, undefined, false), commission: service.commission || 0 });
            }
            const total = money(serviceItems.reduce((sum, item) => sum + item.total, 0));
            ensure(d.total === undefined || d.total === total, 'Giá dịch vụ đã thay đổi. Tải lại lịch để kiểm tra.', 409);
            invoice = await create(Invoice, { appointmentId: target._id, customerId: target.customerId,
              kind: 'SERVICE', serviceItems, description: serviceItems.map(item => item.name).join(' + '), total, paid: 0,
              commission: money(serviceItems.reduce((sum, item) => sum + item.commission, 0), true),
              ...(d.dueDate ? { dueDate: d.dueDate } : {}) });
          }
          if (!invoice && d.existingInvoiceId) {
            invoice = await get(Invoice, d.existingInvoiceId);
            ensure(String(invoice.customerId) === String(target.customerId) && String(invoice.serviceId) === String(target.serviceId), 'Hóa đơn phải đúng khách và dịch vụ của lịch.');
            ensure(!invoice.appointmentId, 'Hóa đơn đã liên kết lịch khác.', 409);
            ensure(!invoice.performedAt, 'Hóa đơn đã ghi nhận thực hiện dịch vụ, không gắn thêm lịch.', 409);
            ensure(!await Treatment.exists({ ...scope, invoiceId: invoice._id }).session(session), 'Hóa đơn gói liệu trình không dùng cho lịch dịch vụ lẻ.');
            invoice.appointmentId = target._id;
            await invoice.save({ session });
          }
          if (!invoice) {
            const service = await get(Service, String(target.serviceId));
            const customer = await get(Customer, String(target.customerId));
            const total = invoiceCharge(service.price, d.total, false);
            invoice = await create(Invoice, { appointmentId: target._id, customerId: target.customerId, serviceId: target.serviceId, description: d.description || service.name, total, paid: 0, kind: 'SERVICE', commission: service.commission || 0, serviceItems: [{ lineId: newLineId(), serviceId: service._id, name: service.name, total, commission: service.commission || 0 }], ...await consultant(customer, d.consultantId), ...(d.dueDate ? { dueDate: d.dueDate } : {}) });
          }
          appointmentBefore = target.toObject();
          if (!target.staffId) {
            ensure(d.staffId, 'Chọn nhân viên thực hiện trước khi hoàn thành lịch.');
            const performer = await get(User, d.staffId!);
            ensure(performer.active && ['OWNER', 'STAFF'].includes(performer.role), 'Nhân viên thực hiện không hợp lệ hoặc đã ngừng hoạt động.');
            target.staffId = performer._id;
          }

          if (target.status === 'CONFIRMED') {
            const serviceItems = invoice.serviceItems || [];
            if (!serviceItems.length) {
              // Legacy appointment invoices predate per-line serviceItems. Keep
              // their original Commission ledger and appointment source key.
              await accrueCommission(invoice, String(target.staffId), 'APPOINTMENT', String(target._id));
            }
            for (const item of serviceItems) {
              if (!item.lineId) item.lineId = newLineId();
              item.performerId = target.staffId;
              if (item.commission) await accrueCommission(invoice, String(target.staffId), 'APPOINTMENT', String(item.lineId), new Date(), item.commission, item);
            }
            invoice.performedBy = target.staffId; invoice.performedAt = new Date();
            await invoice.save({session});
          }
          target.status = 'COMPLETED';
          await target.save({ session });
          linkedInvoiceId = String(invoice._id);
          break;
        }
        case 'rescheduleAppointment': {
          const d = schemas.rescheduleAppointment.parse(data);
          target = await get(Appointment, d.id);
          ensure(['CONFIRMED', 'POSTPONED'].includes(target.status), 'Chỉ dời lịch đang xác nhận hoặc đang hoãn.');
          ensure(actor.role === 'OWNER' || actor.cashier || (String(target.staffId) === actor.id && d.staffId === actor.id), 'Chỉ được dời lịch của mình, không tự giao cho nhân viên khác.', 403);
          if (target.status === 'POSTPONED') ensure(!await Appointment.exists({ ...scope, rescheduledFromId: target._id }).session(session), 'Lịch hoãn đã được xếp lại.', 409);
          const staff = await get(User, d.staffId);
          const service = await get(Service, String(target.serviceId));
          ensure(staff.active && service.active, 'Dịch vụ/nhân viên không hoạt động.');
          for(const id of (target.serviceIds?.length ? target.serviceIds : !target.treatmentId ? appointmentServiceIds(target) : [])){
            ensure((await get(Service,String(id))).active,'Dịch vụ đã ngừng hoạt động.');
          }
          for (const id of (target.treatmentIds?.length ? target.treatmentIds : target.treatmentId ? [target.treatmentId] : [])) await checkTreatmentUse(await get(Treatment,String(id)),spaDay(new Date(d.startAt)));
          const startAt = new Date(d.startAt);
          ensure(startAt >= new Date(), 'Không dời lịch vào quá khứ.');
          ensure(withinArrivalHours(startAt), 'Giờ đến phải nằm trong 09:00–22:00.');
          appointmentBefore = target.toObject();
          // Keep the postponed record, its original time, and all references intact.
          if (target.status === 'POSTPONED') {
            const replacement = await create(Appointment, {
              customerId: target.customerId, serviceId: target.serviceId, requestedServices: target.requestedServices, treatmentIds: target.treatmentIds, serviceIds:target.serviceIds, bookingSource: target.bookingSource,
              ...(target.treatmentId ? { treatmentId: target.treatmentId } : {}),
              staffId: d.staffId, startAt, notes: target.notes,
              changeReason: d.reason, rescheduledFromId: target._id,
            });
            replacementAppointmentId = String(replacement._id);
          } else {
            Object.assign(target, { staffId: d.staffId, startAt, endAt: undefined, changeReason: d.reason });
            await target.save({ session });
          }
          break;
        }
        case 'sellPackage': {
          const d = schemas.sellPackage.parse(data);
          const customer = await get(Customer, d.customerId);
          const template = await get(PackageTemplate, d.templateId);
          ensure(template.active, 'Gói mẫu đã ngừng bán.');
          const service = await get(Service, String(template.serviceId));
          ensure(saleablePackage(template,service), 'Dịch vụ không hoạt động.');
          packagePaymentDeadline(d.dueDate, today);
          ensure(!d.gifts.length || d.promotion.trim().length > 0, 'Nhập đợt khuyến mãi khi có quà tặng.');
          const startsOn = packageStartOnPurchase(template, service.category, data.issuedOn || today, d.startsOn);
          if (timedPackage(template)) { ensure(startsOn, 'Chọn ngày bắt đầu cho gói theo thời gian.'); dayBounds(startsOn!); }
          const advisor = await consultant(customer, d.consultantId);
          const participants = [];
          for (const personId of d.participantIds || [d.sellerId || actor.id]) {
            const person = await get(User, personId);
            ensure(person.active && ['OWNER','STAFF'].includes(person.role), 'Người tư vấn phải là nhân sự đang hoạt động trong spa.');
            participants.push({staffId:person._id,staffName:person.name});
          }
          const seller = participants[0];
          const invoice = groupedPackageSale && packageInvoice ? packageInvoice : await create(Invoice, { customerId: d.customerId, serviceId: service._id, description: template.name + ' · ' + service.name, total: money(d.total ?? template.price, true), paid: 0, ...(d.dueDate ? { dueDate: d.dueDate } : {}), kind: 'PACKAGE', ...(d.giftCashCardAmount ? {giftCashCardAmount:d.giftCashCardAmount}:{}), sellerId:seller.staffId, sellerName:seller.staffName, saleParticipants:participants, saleCommissionVersion:participants.length > 1 ? 2 : 1, saleCommissionAccrued:0, promotion: d.promotion, commission: service.commission || 0, ...advisor });
          target = await create(Treatment, { customerId: d.customerId, serviceId: service._id, templateId: template._id, invoiceId: invoice._id, name: template.name, ...packageSnapshot(template, startsOn) });
          if(groupedPackageSale) {
            if(packageInvoice) {
              if (!invoice.saleParticipants?.length) {
                Object.assign(invoice, { sellerId:seller.staffId, sellerName:seller.staffName, saleParticipants:participants, saleCommissionVersion:participants.length > 1 ? 2 : 1, saleCommissionAccrued:0, ...(advisor.consultantId ? advisor : {}) });
              } else ensure(JSON.stringify(invoice.saleParticipants.map((p:any)=>String(p.staffId)))===JSON.stringify(participants.map(p=>String(p.staffId))) && (!invoice.dueDate || !d.dueDate || String(invoice.dueDate)===String(d.dueDate)) && String(invoice.consultantId || '')===String(advisor.consultantId || ''),'Các gói trong cùng hóa đơn phải có cùng người tư vấn và hạn thanh toán.');
              if (!invoice.dueDate && d.dueDate) invoice.dueDate=d.dueDate;
              invoice.total=money(invoice.total+money(d.total ?? template.price,true),true);
              invoice.giftCashCardAmount=money((invoice.giftCashCardAmount || 0)+(d.giftCashCardAmount || 0),true);
              // A mixed checkout is one financial document; retain its service
              // lines while marking the document package-eligible for the
              // existing 5% consultant commission rules.
              invoice.kind='PACKAGE';
            }
            invoice.packageItems=[...(invoice.packageItems || []),{lineId:newLineId(),templateId:template._id,treatmentId:target._id,serviceId:service._id,name:template.name+' · '+service.name,total:money(d.total ?? template.price, true),paid:0,promotion:d.promotion,giftCashCardAmount:d.giftCashCardAmount || 0,packageType:template.packageType || 'SESSIONS',totalSessions:template.packageType === 'TIME' ? undefined : template.totalSessions,durationMonths:template.packageType === 'TIME' ? template.durationMonths : undefined,startsOn,sellerId:seller.staffId,sellerName:seller.staffName}];
            invoice.description=invoice.packageItems.map((item:any)=>item.name).join(' + ');
            invoice.promotion=[...new Set(invoice.packageItems.map((item:any)=>item.promotion).filter(Boolean))].join('; ');
            invoice.status=invoiceState(invoice.total,invoice.paid);
            await invoice.save({session});packageInvoice=invoice;
          }
          for (const gift of d.gifts) {
            const giftService = await get(Service,gift.serviceId);
            ensure(giftService.active,'Dịch vụ quà tặng không hoạt động.');
            const name='Tặng 1 lần · '+giftService.name;
            const giftInvoice=await create(Invoice,{customerId:customer._id,serviceId:giftService._id,description:name,kind:'GIFT',total:0,paid:0,status:'PAID',giftOfInvoiceId:invoice._id,promotion:d.promotion,...advisor});
            await create(Treatment,{customerId:customer._id,invoiceId:giftInvoice._id,serviceId:giftService._id,name,packageType:'SESSIONS',totalSessions:1,remaining:1,giftOfInvoiceId:invoice._id,promotion:d.promotion});

          }
          if (d.giftCashCardAmount && !groupedPackageSale) await create(CashCard, { customerId: customer._id, amount: d.giftCashCardAmount, balance: d.giftCashCardAmount, origin: 'GIFT', sourceInvoiceId: invoice._id, promotion: d.promotion, actorId: actor.id });
          linkedInvoiceId = String(invoice._id);
          break;
        }
        case 'deleteInvoice': {
          const d=schemas.deleteInvoice.parse(data);
          // Read explicitly: the generic mutation getter deliberately rejects canceled invoices.
          target=await Invoice.findOne({...scope,_id:d.id}).session(session);
          ensure(target,'Không tìm thấy hóa đơn trong spa này.',404);
          ensure(!target.financialRevision,'Hóa đơn đã điều chỉnh: dùng luồng vô hiệu hóa có đối soát để giữ chuỗi chứng từ.',409);
          ensure(!target.paid && !await Payment.exists({...scope,invoiceId:target._id}).session(session) && !await Allocation.exists({...scope,invoiceId:target._id}).session(session) && !await CashCardUse.exists({...scope,invoiceId:target._id}).session(session),
            'Hóa đơn có lịch sử thanh toán: dùng luồng vô hiệu hóa có đối soát, không đảo khoản thu như hoàn tiền.',409);
          ensure(!target.activeDocumentId,'Chứng từ đã thay thế; chưa hỗ trợ vô hiệu hóa cả chuỗi.',409);
          ensure(target.status !== 'CANCELLED','Hóa đơn đã vô hiệu hóa; không được đảo giao dịch lần nữa.',409);
          ensure(target.updatedAt?.toISOString()===d.expectedUpdatedAt,'Hóa đơn đã thay đổi. Tải lại trước khi xóa.',409);
          const deletionBlock=invoiceDeletionBlock(target);ensure(!deletionBlock,deletionBlock,409);
          const family=await Invoice.find({...scope,$or:[{_id:target._id},{giftOfInvoiceId:target._id}]}).session(session);
          const ids=family.map(i=>i._id);
          const plans=await Treatment.find({...scope,invoiceId:{$in:ids}}).session(session);
          ensure(!await TreatmentUse.exists({...scope,treatmentId:{$in:plans.map(p=>p._id)}}).session(session),'Gói đã có lượt dùng; không xóa lịch sử thực hiện.',409);
          ensure(!await Appointment.exists({...scope,$or:[{treatmentId:{$in:plans.map(p=>p._id)}},{treatmentIds:{$in:plans.map(p=>p._id)}}],status:{$in:['CONFIRMED','POSTPONED']}}).session(session),'Gói còn lịch hẹn. Xử lý lịch trước khi xóa.',409);
          const gifts=await CashCard.find({...scope,sourceInvoiceId:{$in:ids}}).session(session);
          for(const card of gifts) ensure(card.balance===card.amount && !await CashCardUse.exists({...scope,cardId:card._id}).session(session),'Thẻ tặng đã sử dụng; cần đối soát riêng.',409);
          appointmentBefore=target.toObject();appointmentBefore!.family=family.map(i=>i.toObject());
          commissionLedgerInvoiceIds=ids;
          commissionLedgerBefore=await commissionLedgerSnapshot(ids);
          const deletionCommissions=await Commission.find({...scope,invoiceId:{$in:ids}}).session(session);
          const deletionLineCommissions=await InvoiceLineCommission.find({...scope,invoiceId:{$in:ids}}).session(session);
          const deletionSaleCommissions=await SaleCommission.find({...scope,invoiceId:{$in:ids}}).session(session);
          const deletionSharedSaleCommissions=await SharedSaleCommission.find({...scope,invoiceId:{$in:ids}}).session(session);
          ensure(!await hasSettledCommissionLedgers(scope,{
            commission:deletionCommissions,
            invoiceLineCommission:deletionLineCommissions,
            saleCommission:deletionSaleCommissions,
            sharedSaleCommission:deletionSharedSaleCommissions,
          },session),'Hoa hồng đã chốt/chi lương (payroll APPROVED/PAID) cần điều chỉnh bảng lương trước khi vô hiệu hóa hóa đơn.',409);
          const payments=await Payment.find({...scope,invoiceId:{$in:ids},reversed:false}).session(session);
          for(const payment of payments) {
            const original=await get(CashEntry,String(payment.receiptId));
            ensure(!original.reversed,'Khoản thu đã thay đổi, cần đối soát.',409);
            await receipt({amount:original.amount,method:original.method,direction:'OUT',kind:'REVERSAL',originalId:original._id,customerId:target.customerId,note:d.reason});
            original.reversed=true;payment.reversed=true;await original.save({session});await payment.save({session});
          }
          const allocations=await Allocation.find({...scope,invoiceId:{$in:ids},reversed:false}).session(session);
          for(const allocation of allocations) {
            const deposit=await get(Deposit,String(allocation.depositId));deposit.balance+=allocation.amount;
            ensure(deposit.balance<=deposit.amount,'Số dư cọc không hợp lệ.');await deposit.save({session});
            allocation.reversed=true;await allocation.save({session});
          }
          const cardUses=await CashCardUse.find({...scope,invoiceId:{$in:ids}}).session(session);
          for(const use of cardUses) {
            ensure(!use.reversedAt,'Lượt thẻ đã được điều chỉnh.',409);
            const card=await get(CashCard,String(use.cardId));card.balance+=use.amount;
            ensure(card.balance<=card.amount,'Số dư thẻ không hợp lệ.');await card.save({session});use.reversedAt=new Date();await use.save({session});
          }
          const voidedAt=new Date();
          for(const row of [...deletionCommissions,...deletionLineCommissions,...deletionSaleCommissions,...deletionSharedSaleCommissions]) {
            row.amount=0;
            row.cancelledAt=voidedAt;
            await row.save({session});
          }
          const movements=await StockMovement.find({...scope,$or:[{invoiceId:{$in:ids}},{checkoutInvoiceId:{$in:ids}}]}).session(session);
          for(const movement of movements) {
            ensure(movement.direction==='OUT','Phiếu kho không phải xuất bán, cần đối soát.',409);
            const product=await get(Product,String(movement.productId));const before=product.stock;product.stock=stockBalance(product.stock,'IN',movement.quantity);await product.save({session});
            await create(StockMovement,{productId:product._id,productName:product.name,sku:product.sku,unit:product.unit,actorId:actor.id,actorName:actor.name,direction:'IN',kind:'MANUAL',quantity:movement.quantity,before,after:product.stock,reason:d.reason,reversalOf:movement._id});
          }
          for(const plan of plans) {plan.status='CANCELLED';await plan.save({session});}
          for(const card of gifts) {card.balance=0;await card.save({session});}
          for(const gift of family.filter(i=>String(i._id)!==String(target._id))) {gift.cancelledTotal=gift.cancelledTotal ?? gift.total;gift.total=0;gift.paid=0;gift.status='CANCELLED';gift.cancelledAt=gift.cancelledAt || new Date();gift.cancelledBy=gift.cancelledBy || actor.id;gift.cancelReason=gift.cancelReason || d.reason;await gift.save({session});}
          await ActivityNotification.deleteMany({...scope,kind:'INVOICE_CREATED',invoiceId:{$in:ids}},{session});
          target.cancelledTotal=target.cancelledTotal ?? target.total;
          target.total=0;target.paid=0;target.status='CANCELLED';target.cancelledAt=target.cancelledAt || new Date();target.cancelledBy=target.cancelledBy || actor.id;target.cancelReason=target.cancelReason || d.reason;
          await target.save({session});
          break;
        }
        case 'cancelInvoice':
        case 'updateInvoice': {
          const cancelling = op === 'cancelInvoice';
          const d = cancelling ? {...schemas.cancelInvoice.parse(data), description:'', total:0, items:undefined, dueDate:undefined, packageName:undefined, packageType:undefined, totalSessions:undefined, durationMonths:undefined, startsOn:undefined, issuedOn:undefined} : schemas.updateInvoice.parse(data);
          target = await get(Invoice,d.id);
          ensure(target.status !== 'CANCELLED', 'Hóa đơn đã hủy, không thể sửa hoặc hủy lại.',409);
          ensure(!target.openingBalance,'Không sửa chứng từ chuyển số dư bằng luồng sửa hóa đơn bán mới.',409);
          ensure(target.updatedAt?.toISOString() === d.expectedUpdatedAt, 'Hóa đơn đã thay đổi. Tải lại trước khi sửa.',409);
          ensure(!target.productItems?.length,'Hóa đơn có sản phẩm cần đối soát kho bằng chức năng xóa sai sót; chưa hỗ trợ sửa/hủy từng dòng.',409);
          ensure(cancelling || !target.packageItems?.length,'Hóa đơn nhiều gói chỉ hỗ trợ sửa ngày; không sửa một gói làm lệch tổng hóa đơn.',409);
          const serviceCorrection = !target.kind || target.kind === 'SERVICE';
          ensure((serviceCorrection || target.kind === 'PACKAGE') && (serviceCorrection || (!target.performedAt && !target.appointmentId)) && !target.treatmentUseId && !target.treatmentId && !target.giftOfInvoiceId, 'Hóa đơn đã thực hiện hoặc có liên kết vận hành, không thể sửa.',409);
          ensure(!await CashCard.exists({ ...scope, sourceInvoiceId: target._id }).session(session), 'Hóa đơn đã phát hành thẻ tặng, không thể sửa.', 409);
          const family = await Invoice.find({...scope,$or:[{_id:target._id},{giftOfInvoiceId:target._id}]}).session(session);
          const ids=family.map(i=>i._id);
          for(const invoice of family) {
            ensure(!invoice.paid && !invoice.refunded && (serviceCorrection || !invoice.performedAt) && !invoice.saleCommissionAccrued,'Hóa đơn đã phát sinh giao dịch, không thể sửa.',409);
          }
          for(const model of [Payment,Allocation,CashCardUse,SaleCommission,SharedSaleCommission]) {
            ensure(!await model.exists({...scope,invoiceId:{$in:ids}}).session(session),'Hóa đơn đã có lịch sử giao dịch hoặc hoa hồng, không thể sửa.',409);
          }
          const serviceCommissions = await Commission.find({...scope,invoiceId:{$in:ids}}).session(session);
          const lineCommissions = await InvoiceLineCommission.find({...scope,invoiceId:{$in:ids}}).session(session);
          const saleCommissions = await SaleCommission.find({...scope,invoiceId:{$in:ids}}).session(session);
          const sharedSaleCommissions = await SharedSaleCommission.find({...scope,invoiceId:{$in:ids}}).session(session);
          ensure(cancelling || !lineCommissions.length, 'Hóa đơn đã có lịch sử giao dịch hoặc hoa hồng theo dòng; dùng luồng điều chỉnh performer có đối soát riêng.', 409);
          ensure(serviceCorrection || !serviceCommissions.length, 'Hóa đơn đã có hoa hồng, không thể sửa trực tiếp.',409);
          ensure(!await hasSettledCommissionLedgers(scope,{
            commission:serviceCommissions,
            invoiceLineCommission:lineCommissions,
            saleCommission:saleCommissions,
            sharedSaleCommission:sharedSaleCommissions,
          },session), 'Hoa hồng đã thuộc bảng lương duyệt/đã chi. Chưa có quy trình adjustment để sửa hoặc hủy hóa đơn.',409);
          commissionLedgerInvoiceIds=ids;
          commissionLedgerBefore=await commissionLedgerSnapshot(ids);
          const plans=await Treatment.find({...scope,invoiceId:{$in:ids}}).session(session);
          ensure(target.kind==='PACKAGE' || !plans.length,'Hóa đơn có liệu trình cũ cần đối soát riêng, không thể sửa trực tiếp.',409);
          for(const plan of plans) {
            ensure(plan.status==='ACTIVE' && !(plan.usedSessions || 0) && (timedPackage(plan) || plan.remaining===plan.totalSessions),'Liệu trình đã dùng hoặc thay đổi trạng thái, không thể sửa.',409);
          }
          ensure(!await TreatmentUse.exists({...scope,treatmentId:{$in:plans.map(p=>p._id)}}).session(session),'Liệu trình đã sử dụng, không thể sửa.',409);
          ensure(!await Appointment.exists({...scope,$or:[{treatmentId:{$in:plans.map(p=>p._id)}},{treatmentIds:{$in:plans.map(p=>p._id)}}]}).session(session),'Liệu trình đã có lịch hẹn. Cần xử lý liên kết trước khi sửa.',409);
          const closed=await Day.exists({...scope,day:spaDay(target.createdAt),status:'CLOSED'}).session(session);
          ensure(!closed,'Ngày lập hóa đơn đã chốt sổ. Chủ spa cần mở lại trước khi sửa.',409);
          if(d.dueDate) dayBounds(d.dueDate);
          const correctedDate = d.issuedOn && d.issuedOn !== spaDay(target.createdAt)
            ? new Date(d.issuedOn + 'T12:00:00+07:00') : undefined;
          if(d.issuedOn) {
            dayBounds(d.issuedOn);
            ensure(d.issuedOn <= spaDay(), 'Không nhập hóa đơn ngày tương lai.');
            ensure(!await Day.exists({...scope,day:d.issuedOn,status:'CLOSED'}).session(session), 'Ngày hóa đơn mới đã chốt sổ. Chủ spa cần mở lại trước khi sửa.',409);
          }
          if (correctedDate) {
            await moveInvoiceCommissionPeriod(
              actor.spaId,
              { ...target.toObject(), createdAt: correctedDate },
              target.createdAt,
              session,
              false
            );
          }
          appointmentBefore=target.toObject();
          const plan=plans.find(p=>String(p.invoiceId)===String(target._id));
          if(cancelling) {
            appointmentBefore!.commissions=serviceCommissions.map(c=>c.toObject());
            appointmentBefore!.lineCommissions=lineCommissions.map(c=>c.toObject());
            const voidedAt=new Date();
            for(const commission of [...serviceCommissions,...lineCommissions]) {
              commission.amount=0;
              commission.cancelledAt=voidedAt;
              await commission.save({session});
            }
            appointmentBefore!.family=family.map(invoice=>invoice.toObject());
            appointmentBefore!.treatments=plans.map(plan=>plan.toObject());
            for(const invoice of family) {
              invoice.cancelledTotal=invoice.total;
              invoice.total=0;
              invoice.status='CANCELLED';
              invoice.cancelledAt=new Date();
              invoice.cancelledBy=actor.id;
              invoice.cancelReason=d.reason;
              await invoice.save({session});
            }
            for(const plan of plans) {
              plan.status='CANCELLED';
              await plan.save({session});
            }
            target=family.find(invoice=>String(invoice._id)===String(target._id))!;
            linkedInvoiceId=String(target._id);
            break;
          }
          if(target.kind==='PACKAGE') {
            ensure(plan && d.packageName && d.packageType,'Cần nhập đầy đủ thông tin liệu trình.');
            ensure(d.packageType==='TIME' ? !!d.durationMonths && !!d.startsOn && d.totalSessions===undefined : !!d.totalSessions && d.durationMonths===undefined && !d.startsOn,'Chọn số buổi hoặc thời gian, không nhập cả hai.');
            const snapshot={...packageSnapshot(d,d.startsOn),...(d.packageType==='SESSIONS' && !timedPackage(plan!) && plan!.expiresOn ? {expiresOn:plan!.expiresOn} : {})};
            appointmentBefore!.treatment=plan!.toObject();
            for(const field of ['totalSessions','remaining','durationMonths','startsOn','expiresOn','usedSessions']) plan!.set(field,undefined);
            plan!.set('templateId',undefined);
            Object.assign(plan!,snapshot,{name:d.packageName});
            await plan!.save({session});
          } else ensure(!d.packageType && !d.packageName && d.totalSessions===undefined && d.durationMonths===undefined && !d.startsOn,'Hóa đơn dịch vụ không có thông tin gói.');
          if(serviceCorrection) {
            ensure(d.total > 0, 'Giá dịch vụ phải lớn hơn 0; dùng Hủy hóa đơn nếu nhập nhầm.');
            if(target.serviceItems?.length) target.serviceItems=repriceInvoiceItems(target.serviceItems.map((item:any)=>item.toObject()),d.total);
          }
          if(d.items) {
            ensure(serviceCorrection, 'Chỉ sửa danh sách dịch vụ của hóa đơn dịch vụ lẻ.');
            ensure(new Set(d.items.map(item=>item.serviceId)).size === d.items.length, 'Không chọn trùng dịch vụ.');
            if(lineCommissions.length) {
              const beforeIds=(target.serviceItems || []).map((item:any)=>String(item.serviceId)).sort().join(',');
              const afterIds=d.items.map(item=>item.serviceId).sort().join(',');
              ensure(beforeIds===afterIds,'Hóa đơn có hoa hồng theo từng dòng; chưa có quy trình adjustment để đổi dịch vụ hoặc số dòng.',409);
              const lineIds=new Set((target.serviceItems || []).map((item:any)=>String(item.lineId)));
              ensure(lineCommissions.every(c=>lineIds.has(String(c.lineId))),'Ledger hoa hồng không khớp dòng hóa đơn; cần đối soát trước khi sửa.',409);
            }
            const items=[];
            for(const item of d.items) {
              const service=await get(Service,item.serviceId);
              ensure(service.active && item.total > 0,'Dịch vụ phải đang hoạt động và có giá lớn hơn 0.');
              // Keep the original fixed rate when the service is unchanged.
              const previous=target.serviceItems?.find((old:any)=>String(old.serviceId)===item.serviceId);
              const rate=previous?.commission ?? (String(target.serviceId)===item.serviceId ? target.commission : undefined) ?? service.commission ?? 0;
              const performerId = previous?.performerId || (!target.serviceItems?.some((line:any)=>line.lineId) ? target.performedBy : undefined);
              items.push({serviceId:service._id,name:service.name,total:item.total,commission:performerId ? rate : 0,lineId:previous?.lineId || newLineId(),...(previous?.performerIds?{performerIds:previous.performerIds,performerNames:previous.performerNames}:{}),...(performerId ? {performerId} : {})});
            }
            ensure(money(items.reduce((n,item)=>n+item.total,0))===d.total,'Tổng giá từng dịch vụ không khớp hóa đơn.');
            const amount=money(items.reduce((n,item)=>n+item.commission,0),true);
            for(const commission of serviceCommissions) {
              ensure(!commission.payrollId || commission.amount===amount,'Hoa hồng đã chốt lương; không đổi dịch vụ làm thay đổi hoa hồng.',409);
              if(!commission.payrollId) {
                appointmentBefore!.commissions=serviceCommissions.map(c=>c.toObject());
                commission.amount=amount;commission.serviceName=items.map(item=>item.name).join(' + ');
                commission.serviceId=items.length===1 ? items[0].serviceId : undefined;
                await commission.save({session});
              }
            }
            if (!serviceCommissions.length) {
              for (const item of items) if (item.performerId && item.commission) {
                await accrueCommission(target, String(item.performerId), 'INVOICE', String(item.lineId), new Date(), item.commission, item);
              }
            }
            target.serviceItems=items;target.serviceId=items.length===1 ? items[0].serviceId : undefined;target.commission=amount;
          }
          target.description=d.items && d.description===target.description ? target.serviceItems.map((item:any)=>item.name).join(' + ') : d.description; target.total=d.total; if (d.dueDate !== undefined) target.dueDate=d.dueDate; target.status=invoiceState(d.total,target.paid || 0);
          await target.save({session});
          if (correctedDate) {
            commissionPeriods = await moveInvoiceCommissionPeriod(
              actor.spaId,
              { ...target.toObject(), createdAt: correctedDate },
              target.createdAt,
              session
            );
          }
          if(correctedDate) {
            // Mongoose timestamps make createdAt immutable by default. This scoped
            // correction is part of the same owner-only audited transaction.
            await Invoice.updateOne({...scope,_id:target._id}, {$set:{createdAt:correctedDate,recordedAt:target.recordedAt || appointmentBefore!.createdAt}}, {session,timestamps:false,overwriteImmutable:true});
            target=await get(Invoice,String(target._id));
          }
          linkedInvoiceId=String(target._id);
          break;
        }
        case 'serviceInvoice': {
          const d = schemas.serviceInvoice.parse(data);
          await get(Customer, d.customerId);
          const invoicePerformer = d.staffId ? await performerFor(d.staffId, undefined) : undefined;
          if (d.dueDate) dayBounds(d.dueDate);
          const serviceItems = [];
          // Sequential reads/writes inside this transaction preserve rollback and session semantics.
          for (const [index,item] of d.items.entries()) {
            const service = await get(Service, item.serviceId);
            ensure(service.active, 'Dịch vụ đã ngừng hoạt động.');
            const total = invoiceCharge(service.price, item.total, false);
            ensure(orderedPerformerIds(item).length, `Chọn kỹ thuật viên cho dòng dịch vụ ${index+1} (${service.name}).`);
            const performers = await performersFor(item);
            serviceItems.push({ lineId: newLineId(), serviceId: service._id, name: service.name, total, commission:service.commission || 0,...performers });
          }
          const total = money(serviceItems.reduce((sum, item) => sum + item.total, 0),true);
          const commission = money(serviceItems.reduce((sum, item) => sum + item.commission, 0), true);
          target = await create(Invoice, { customerId: d.customerId, kind: 'SERVICE', serviceItems,
            ...(serviceItems.length === 1 ? { serviceId: serviceItems[0].serviceId } : {}),
            description: serviceItems.map(item => item.name).join(' + '), total, paid: 0, commission,
            ...(d.dueDate ? { dueDate: d.dueDate } : {}), ...(invoicePerformer ? {performedBy:invoicePerformer._id} : {}), performedAt: new Date() });
          for (const item of serviceItems) {
            if (item.performerId && item.commission) await accrueCommission(target, String(item.performerId), 'INVOICE', String(item.lineId), target.performedAt, item.commission, item);
          }
          if(d.additionalProducts?.length){ensure(!d.cashCard,'Thẻ tiền chỉ dùng cho hóa đơn chỉ có dịch vụ lẻ.',409);await addProducts(target,d.additionalProducts,d.productSellerId);}
          if (d.cashCard) { await applyNewDiscount(target); await redeemCard({ ...d.cashCard, invoiceId: String(target._id) }); }
          linkedInvoiceId = String(target._id);
          break;
        }
        case 'invoice': {
          const d = schemas.invoice.parse(data);
          const customer = await get(Customer, d.customerId);
          const service = await get(Service, d.serviceId);
          ensure(!d.cashCard || (!d.treatmentId && !d.treatments?.length), 'Thẻ tiền chỉ dùng cho dịch vụ lẻ.', 409);
          ensure(!(d.treatmentId && d.treatments), 'Chỉ gửi một danh sách liệu trình.');
          const selections = d.treatments || (d.treatmentId ? [{treatmentId:d.treatmentId,signature:d.signature,remainingBefore:d.remainingBefore,performerId:d.staffId}] : []);
          if (selections.length) {
            const invoiceSignature = commonSignature(d.signature,selections);
            let combined: any;
            for (const [index,item] of selections.entries()) {
              const plan = await get(Treatment,item.treatmentId);
              const {purchase} = await checkTreatmentUse(plan);
              ensure(String(plan.customerId) === d.customerId && (index > 0 || String(plan.serviceId || purchase.serviceId) === d.serviceId), 'Gói không khớp khách hoặc dịch vụ.');
              const performerId = 'performerId' in item ? item.performerId : undefined;
              const recorded = await recordUse(schemas.use.parse({treatmentId:item.treatmentId,signature:invoiceSignature,remainingBefore:item.remainingBefore}),undefined,performerId || null,combined,`lượt dùng gói ${index+1}`);
              treatmentUseId ||= String(recorded._id);
              combined = await get(Invoice,linkedInvoiceId!);
            }
            target = combined;
            await addServices(target,d.additionalServices || []);
            await addProducts(target,d.additionalProducts || [],d.productSellerId);
            if (d.description && selections.length === 1 && !d.additionalServices?.length && !d.additionalProducts?.length) target.description = d.description;
            if (d.consultantId) Object.assign(target, await consultant(customer, d.consultantId));
            if (d.dueDate) target.dueDate=d.dueDate;
            await target.save({ session });
            break;
          }
          ensure(service.active, 'Dịch vụ không hoạt động.');
          ensure(!d.additionalServices?.length && !d.additionalProducts?.length,'Dịch vụ thêm chỉ dùng khi ghi buổi liệu trình.');
          ensure(!d.signature && !d.remainingBefore, 'Chỉ dùng chữ ký xác nhận khi chọn liệu trình.');
          if (d.staffId) {
            const performer = await get(User, d.staffId);
            ensure(performer.active && ['OWNER', 'STAFF'].includes(performer.role), 'Người thực hiện phải là chủ spa hoặc nhân viên đang hoạt động.');
          }
          if (d.dueDate) dayBounds(d.dueDate);
          const { cashCard, staffId, performerIds, productSellerId: _productSellerId, ...invoiceData } = d;
          const people = staffId || performerIds?.length ? await performersFor({performerId:staffId,performerIds}) : undefined;
          const performer = people ? {_id:people.performerId} : undefined;
          const line = { lineId: newLineId(), serviceId: service._id, name: service.name, total: invoiceCharge(service.price, d.total, false), commission: service.commission || 0, ...people };
          target = await create(Invoice, {
            ...invoiceData,
            ...await consultant(customer, d.consultantId), kind: 'SERVICE', commission: line.commission,
            description: d.description || service.name,
            total: line.total, serviceItems: [line],
            paid: 0, ...(performer ? {performedBy:performer._id,performedAt:new Date()} : {}),
          });
          if (cashCard) { await applyNewDiscount(target); await redeemCard({ ...cashCard, invoiceId: String(target._id) }); }
          if (performer && line.commission) await accrueCommission(target, String(performer._id), 'INVOICE', String(line.lineId), new Date(), line.commission, line);
          break;
        }
        case 'sellCashCard': {
          const d = schemas.sellCashCard.parse(data);
          await get(Customer, d.customerId);
          paymentEvidence(d.method, d.receivedConfirmation, d.note);
          const entry = await receipt({ customerId: d.customerId, amount: d.amount, method: d.method, note: d.note || 'Khách mua thẻ tiền', kind: 'CARD_SALE', direction: 'IN' });
          target = await create(CashCard, { customerId: d.customerId, amount: d.amount, balance: d.amount, origin: 'PURCHASE', receiptId: entry._id, actorId: actor.id });
          break;
        }
        case 'redeemCashCard': {
          const d = schemas.redeemCashCard.parse(data);
          target = await redeemCard(d);
          linkedInvoiceId = d.invoiceId;
          break;
        }
        case 'deposit': {
          const d = schemas.deposit.parse(data);
          await get(Customer, d.customerId);
          const entry = await receipt({ ...d, kind: 'DEPOSIT', direction: 'IN' });
          target = await create(Deposit, {
            customerId: d.customerId,
            amount: d.amount,
            balance: d.amount,
            note: d.note,
            receiptId: entry._id,
          });
          break;
        }
        case 'allocate': {
          const d = schemas.allocate.parse(data);
          const deposit = await get(Deposit, d.depositId);
          const invoice = await get(Invoice, d.invoiceId);
          ensure(actor.role === 'OWNER' || await assignedInvoice(invoice), 'Chỉ phân bổ cọc cho hóa đơn lịch mình phụ trách.', 403);
          ensure(
            String(deposit.customerId) === String(invoice.customerId),
            'Cọc và hóa đơn phải thuộc cùng khách.',
          );
          allocationResult(deposit.balance, invoice.total - invoice.paid, d.amount);
          deposit.balance -= d.amount;
          await deposit.save({ session });
          await updatePaid(invoice, d.amount);
          // No CashEntry here: allocation is not new money received.
          target = await create(Allocation, { depositId: d.depositId, invoiceId: d.invoiceId, amount: d.amount, reason: d.reason, approvedBy: actor.id });
          await syncSaleCommission(invoice,'ALLOCATION',String(target._id));
          break;
        }
        case 'reverseAllocation': {
          const d = schemas.reverseAllocation.parse(data);
          target = await get(Allocation, d.id);
          ensure(!target.reversed, 'Phân bổ đã được đảo.');
          const deposit = await get(Deposit, String(target.depositId));
          const invoice = await get(Invoice, String(target.invoiceId));
          deposit.balance += target.amount;
          ensure(deposit.balance <= deposit.amount, 'Số dư cọc vượt tiền gốc.');
          await deposit.save({ session });
          reverseHistoricalLinePaid(invoice, target.lineAllocations, target.amount);
          await updatePaid(invoice, -target.amount);
          ensure((invoice.refunded || 0) <= invoice.paid,'Không thể đảo tiền đã hoàn cho khách.');
          await syncSaleCommission(invoice,'REVERSE_ALLOCATION',String(target._id));
          target.reversed = true;
          await target.save({ session });
          break;
        }
        case 'payment': {
          const d = schemas.payment.parse(data);
          const invoice = await get(Invoice, d.invoiceId);
          ensure(actor.role === 'OWNER' || actor.cashier || await assignedInvoice(invoice), 'Chỉ thu tiền hóa đơn lịch mình phụ trách.', 403);
          paymentEvidence(d.method, d.receivedConfirmation, d.note, d.transferReference);
          ensure(d.amount <= invoice.total - invoice.paid, 'Số thu vượt công nợ hóa đơn.');
          const entry = await receipt({
            amount: d.amount,
            method: d.method,
            note: d.note,
            transferReference: d.transferReference,
            customerId: invoice.customerId,
            kind: 'PAYMENT',
            direction: 'IN',
          },d.receivedOn);
          await updatePaid(invoice, d.amount);
          target = await create(Payment, {
            invoiceId: d.invoiceId,
            transferReference: d.transferReference,
            receivedConfirmation: true,
            amount: d.amount,
            receiptId: entry._id,
          });
          await syncSaleCommission(invoice,'PAYMENT',String(target._id));
          break;
        }
        case 'cash': {
          const d = schemas.cash.parse(data);
          target = await receipt({ ...d, kind: d.direction === 'IN' ? 'INCOME' : 'EXPENSE' });
          break;
        }
        case 'reverseCash': {
          const d = schemas.reverseCash.parse(data);
          const original = await get(CashEntry, d.id);
          ensure(!['PAYROLL','REFUND','CARD_SALE'].includes(original.kind), 'Khoản lương, hoàn tiền hoặc mua thẻ không được đảo qua thu chi thông thường.');
          ensure(!original.reversed && original.kind !== 'REVERSAL', 'Giao dịch không thể đảo.');
          if (original.kind === 'DEPOSIT') {
            const deposit = await Deposit.findOne({
              ...scope,
              receiptId: original._id,
            }).session(session);
            ensure(deposit && deposit.balance === deposit.amount, 'Cần đảo mọi phân bổ của cọc trước.');
            deposit.balance = 0;
            await deposit.save({ session });
          }
          if (original.kind === 'PAYMENT') {
            const payment = await Payment.findOne({
              ...scope,
              receiptId: original._id,
              reversed: false,
            }).session(session);
            ensure(payment, 'Không tìm thấy lần thanh toán.');
            const invoice = await get(Invoice, String(payment.invoiceId));
            reverseHistoricalLinePaid(invoice, payment.lineAllocations, payment.amount);
            await updatePaid(invoice, -payment.amount);
            ensure((invoice.refunded || 0) <= invoice.paid,'Không thể đảo tiền đã hoàn cho khách.');
            await syncSaleCommission(invoice,'REVERSE_PAYMENT',String(payment._id));
            payment.reversed = true;
            await payment.save({ session });
          }
          target = await receipt({
            amount: original.amount,
            method: original.method,
            note: d.reason,
            direction: original.direction === 'IN' ? 'OUT' : 'IN',
            kind: 'REVERSAL',
            originalId: original._id,
            customerId: original.customerId,
          });
          original.reversed = true;
          await original.save({ session });
          break;
        }
        case 'treatment': {
          const d = schemas.treatment.parse(data);
          const invoice = await get(Invoice, d.invoiceId);
          ensure(!invoice.appointmentId, 'Hóa đơn lịch dịch vụ lẻ không dùng tạo gói.');
          target = await create(Treatment, {
            ...d,
            serviceId: invoice.serviceId,
            customerId: invoice.customerId,
            packageType: 'SESSIONS',
            remaining: d.totalSessions,
          });
          break;
        }
        case 'updateCustomerTreatment': {
          const d = schemas.updateCustomerTreatment.parse(data);
          target = await get(Treatment, d.id);
          ensure(target.updatedAt.toISOString() === d.expectedUpdatedAt, 'Gói đã thay đổi. Tải lại hồ sơ và xem lại trước khi sửa.', 409);
          const customer = await get(Customer, String(target.customerId));
          const invoice = await Invoice.findOne({...scope,_id:target.invoiceId}).session(session);
          ensure(invoice,'Không tìm thấy hóa đơn của gói trong spa này.',404);
          ensure(invoice.status!=='CANCELLED'||target.retainedAfterVoid,'Chứng từ mua đã vô hiệu hóa và không giữ quyền lợi.',409);
          ensure(String(invoice.customerId) === String(customer._id), 'Hóa đơn và gói không cùng khách.', 409);
          const service = await get(Service, d.serviceId);
          ensure(service.active || String(target.serviceId) === d.serviceId, 'Dịch vụ mới đã ngừng hoạt động.');
          const useState=await treatmentUseState(actor.spaId,target._id,session);
          const recorded=useState.effectiveCount;
          ensure(recorded === d.expectedUseCount, 'Lịch sử lượt dùng đã thay đổi. Tải lại và xem trước lại quyền lợi.', 409);
          let template;
          if(d.templateId){
            template=await get(PackageTemplate,d.templateId);
            ensure(saleablePackage(template,service),'Gói dịch vụ đã ngừng bán hoặc không có dịch vụ đang hoạt động.',409);
            ensure(d.name===template.name&&d.serviceId===String(template.serviceId),'Danh mục gói đã thay đổi hoặc tên/dịch vụ không khớp gói được chọn. Tải lại để đối chiếu.',409);
            try{assertTreatmentTemplateCompatible(target,template,recorded);}catch(error){ensure(false,(error as Error).message,409);}
          }else{
            // Older clients/legacy treatments can retain their historical identity,
            // but cannot assign a free-form name or an arbitrary standalone service.
            ensure(d.name===target.name&&d.serviceId===String(target.serviceId),'Chọn gói dịch vụ từ danh mục để đổi gói; không nhập riêng tên hoặc dịch vụ.',409);
          }
          let rights: ReturnType<typeof treatmentEditRights>;
          try { rights = treatmentEditRights(target, d, recorded); }
          catch (error) { ensure(false, (error as Error).message, 409); }
          appointmentBefore = target.toObject();
          const oldService = target.serviceId ? await get(Service, String(target.serviceId)) : null;
          appointmentBefore!.serviceName = oldService?.name;
          Object.assign(target, rights, { name: template ? template.name : target.name, serviceId: service._id, notes: d.notes,
            ...(template?{templateId:template._id}:{}),
            startsOn: d.startsOn, expiresOn: d.expiresOn });
          await target.save({ session });
          break;
        }
        case 'pauseTreatment':
        case 'extendTreatmentHold': {
          const d = op === 'pauseTreatment' ? schemas.pauseTreatment.parse(data) : schemas.extendTreatmentHold.parse(data);
          target = await get(Treatment, d.id);
          dayBounds(d.holdUntil);
          ensure(d.holdUntil >= today, 'Ngày kết thúc bảo lưu không được trước hôm nay.');
          ensure(timedPackage(target) || target.remaining > 0, 'Gói không còn buổi để bảo lưu.');
          ensure(target.status === (op === 'pauseTreatment' ? 'ACTIVE' : 'PAUSED'), 'Trạng thái gói không cho phép thao tác này.', 409);
          if (op === 'extendTreatmentHold') ensure(d.holdUntil > target.holdUntil, 'Ngày mới phải sau ngày kết thúc bảo lưu hiện tại.');
          appointmentBefore = target.toObject();
          target.status = 'PAUSED'; target.holdUntil = d.holdUntil; target.holdReason = d.reason;
          target.heldAt = new Date(); target.heldBy = actor.id;
          await target.save({ session });
          break;
        }
        case 'resumeTreatment': {
          const d = schemas.resumeTreatment.parse(data);
          target = await get(Treatment, d.id);
          ensure(target.status === 'PAUSED' && (timedPackage(target) || target.remaining > 0), 'Chỉ mở lại gói đang bảo lưu và còn buổi.', 409);
          if (d.expiresOn) {
            dayBounds(d.expiresOn);
            ensure(d.expiresOn >= today && (!target.expiresOn || d.expiresOn > target.expiresOn), 'Hạn sử dụng mới phải từ hôm nay và sau hạn hiện tại.');
          }
          appointmentBefore = target.toObject();
          target.status = 'ACTIVE'; target.resumedAt = new Date(); target.resumedBy = actor.id;
          if (d.expiresOn) target.expiresOn = d.expiresOn;
          await target.save({ session });
          break;
        }
        case 'use': {
          const d = schemas.use.parse(data);
          const treatment = await get(Treatment, d.treatmentId);
          await checkTreatmentUse(treatment);
          if (d.sessions && d.sessions.length > 0) {
            const sessions = d.sessions;
            if (!timedPackage(treatment)) {
              ensure((treatment.remaining || 0) >= sessions.length, 'Số lượt dùng (' + sessions.length + ') vượt quá số buổi còn lại (' + (treatment.remaining || 0) + ').', 409);
            }
            let combinedInvoice: any;
            const uses = [];
            const initialRemaining = useToken(treatment);
            for (const [index, s] of sessions.entries()) {
              const currentTreatment = await get(Treatment, s.treatmentId || d.treatmentId);
              const currentToken = useToken(currentTreatment);
              const expectedToken = s.remainingBefore !== undefined ? s.remainingBefore : (initialRemaining - index);
              ensure(currentToken === expectedToken, 'Số buổi đã thay đổi. Tải lại gói và yêu cầu khách ký lại.', 409);
              const recorded = await recordUse({
                treatmentId: s.treatmentId || d.treatmentId,
                staffId: s.staffId || d.staffId,
                signature: s.signature,
                remainingBefore: currentToken,
              }, s.appointmentId || d.appointmentId || checkoutAppointmentId, s.staffId || d.staffId, combinedInvoice, `lượt dùng gói ${index+1}`);
              uses.push(recorded);
              combinedInvoice = await get(Invoice, linkedInvoiceId!);
            }
            target = uses[0];
          } else {
            target = await recordUse(d);
          }
          break;
        }
        case 'openDay': {
          const d = schemas.openDay.parse(data);
          dayBounds(d.day);
          ensure(d.day === today, 'Bản MVP chỉ mở sổ ngày hiện tại.');
          const existingDay = await Day.findOne({ ...scope, day: d.day }).session(session);
          ensure(!existingDay || existingDay.status === 'OPEN', 'Sổ hôm nay đã chốt. Chủ spa cần dùng Mở lại sổ, không tạo sổ mới.', 409);
          target = existingDay || await create(Day, d);
          break;
        }
        case 'closeDay': {
          const d = schemas.closeDay.parse(data);
          dayBounds(d.day);
          ensure(d.day <= today, 'Không chốt ngày tương lai.');
          target = await Day.findOne({ ...scope, day: d.day, status: 'OPEN' }).session(session);
          ensure(target, 'Ngày chưa mở hoặc đã chốt.');
          const entries = await CashEntry.find(cashFlowMatch({ ...scope, day: d.day })).session(session);
          const net = (method: 'CASH' | 'BANK_TRANSFER') => cashFlowNet(entries, method);
          const expected=target.opening + net('CASH');
          ensure(d.expectedPreview===undefined || d.expectedPreview===expected,'Thu chi đã thay đổi từ lúc xem trước. Tải lại và đối chiếu trước khi chốt.',409);
          const latestFlow = { opening: target.opening, ...cashFlowTotals(entries) };
          ensure(!d.expectedFlowPreview || (Object.keys(latestFlow) as (keyof typeof latestFlow)[]).every(key => d.expectedFlowPreview![key] === latestFlow[key]),
            'Thu chi đã thay đổi từ lúc xem trước. Tải lại và đối chiếu trước khi chốt.',409);
          target.expected = expected;
          target.bankNet = net('BANK_TRANSFER');
          target.counted = d.counted;
          target.difference = d.counted - target.expected;
          target.note = d.note;
          target.status = 'CLOSED';
          target.closedBy = actor.id;
          target.closedAt = new Date();
          await target.save({ session });
          await ActivityNotification.updateMany({ ...scope, kind: 'DAY_CLOSE', day: d.day, readAt: null }, { $set: { readAt: new Date(), pushState: 'SENT' } }, { session });
          break;
        }
        case 'adjustDayOpening': {
          const d = schemas.adjustDayOpening.parse(data);
          dayBounds(d.day);
          ensure(d.day <= today, 'Không điều chỉnh ngày tương lai.');
          target = await Day.findOne({ ...scope, _id: d.id, day: d.day, status: 'OPEN' }).session(session);
          ensure(target, 'Không tìm thấy sổ đang mở. Nếu sổ đã chốt, hãy dùng Mở lại sổ trước.', 409);
          openingBefore = target.opening;
          ensure(openingBefore === d.expectedOpening, 'Tiền đầu ngày đã thay đổi. Tải lại sổ trước khi điều chỉnh.', 409);
          ensure(openingBefore !== d.opening, 'Số tiền mới phải khác số tiền hiện tại.');
          target.opening = d.opening;
          await target.save({ session });
          break;
        }
        case 'reopenDay': {
          const d = schemas.reopenDay.parse(data);
          target = await Day.findOne({ ...scope, day: d.day, status: 'CLOSED' }).session(session);
          ensure(target, 'Không tìm thấy ngày đã chốt.');
          target.status = 'OPEN';
          await target.save({ session });
          break;
        }
      }
      if (action !== 'checkout' && (invoiceCreationActions.has(op)||op==='completeAppointment')) await applyNewDiscount(await get(Invoice,linkedInvoiceId || String(target._id)));
      const details = { ...data } as Record<string, unknown>;
      if (commissionPeriods && op === 'updateInvoice' && (data as any).issuedOn) details.commissionPeriods = commissionPeriods;
      // Deprecated input fields are accepted for old clients/idempotency fingerprints only.
      // Do not describe ignored line assignments as applied in a new operation's audit.
      delete details.lineAllocations;
      delete details.additionalLineAllocations;
      if (details.cashCard && typeof details.cashCard === 'object') {
        const card = { ...details.cashCard } as Record<string, unknown>;
        delete card.lineAllocations; delete card.additionalLineAllocations; details.cashCard = card;
      }
      if(action==='checkout')details.checkoutKey=sha(key);
      if (appointmentBefore) {
        details.before = appointmentBefore;
        details.after = target.toObject();
        if(op==='updateCustomerTreatment')details.rightsImpact={requestedTotalSessions:(data as any).totalSessions,appliedTotalSessions:target.totalSessions,remainingBefore:appointmentBefore.remaining,remainingAfter:target.remaining,historicalUsesPreserved:true,moneyChange:0};
        if (op === 'updateCustomerTreatment') (details.after as Record<string, unknown>).serviceName = (await get(Service, String(target.serviceId))).name;
        if (commissionLedgerBefore && commissionLedgerInvoiceIds) {
          details.commissionLedgers = {
            before: commissionLedgerBefore,
            after: await commissionLedgerSnapshot(commissionLedgerInvoiceIds),
          };
        }
        if(op === 'updateInvoice' || op === 'cancelInvoice' || op === 'deleteInvoice') {
          details.commissionsAfter = await Commission.find({...scope,invoiceId:target._id}).session(session).lean();
          details.lineCommissionsAfter = await InvoiceLineCommission.find({...scope,invoiceId:target._id}).session(session).lean();
        }
        if(op === 'updateInvoice') details.treatmentAfter = await Treatment.findOne({...scope,invoiceId:target._id}).session(session).lean();
      }
      if (financialBefore) {
        details.before = financialBefore;
        details.after = op === 'setServiceCommission' ? { serviceId: target._id, commission: target.commission } : op === 'setStaffSalary' ? { staffId: target._id, baseSalary: target.baseSalary } : payrollSnapshot(target);
      }
      if (replacementAppointmentId) details.replacementAppointmentId = replacementAppointmentId;
      if (linkedInvoiceId) details.invoiceId = linkedInvoiceId;
      else if (op === 'deleteInvoice') details.invoiceId = String(target._id);
      delete details.password;
      if (Array.isArray(details.treatments)) {
        details.treatments = details.treatments.map((item: any) => ({treatmentId:item.treatmentId,remainingBefore:item.remainingBefore,...(item.performerId ? {performerId:item.performerId} : {}),...(item.signature ? {signatureDigest:sha(JSON.stringify(item.signature))} : {})}));
        details.evidenceRecorded = !!(data as any).signature || (data as any).treatments.some((item:any)=>!!item.signature);
      }
      if (treatmentUseId) details.treatmentUseId = treatmentUseId;
      if ('signature' in data && data.signature) {
        delete details.evidenceReference;
        delete details.signature;
        details.signatureDigest = sha(JSON.stringify((data as z.infer<typeof schemas.use>).signature));
        details.evidenceRecorded = true;
      }
      if (op === 'openDay' || op === 'closeDay' || op === 'reopenDay') details.daySnapshot = target.toObject();
      if (op === 'openDay') details.opening = target.opening;
      if (op === 'adjustDayOpening') {
        details.dayId = String(target._id);
        details.before = { opening: openingBefore };
        details.after = { opening: target.opening };
        details.adjustedAt = new Date();
      }
      await create(Audit, { actorId: actor.id, action: op, targetId: target._id, details });
      const result = { id: String(target._id), message: op === 'deleteInvoice' ? 'Đã vô hiệu hóa hóa đơn nhập nhầm và giữ lịch sử chứng từ.' : op === 'adjustDayOpening' ? 'Đã điều chỉnh tiền đầu ngày. Số dư được tính lại từ các giao dịch hiện có.' : 'Đã lưu thành công.', ...(linkedInvoiceId ? { invoiceId: linkedInvoiceId } : {}), ...(replacementAppointmentId ? { replacementAppointmentId } : {}), ...(treatmentUseId ? { treatmentUseId } : {}) };
      return result;
      };
      let result;
      if(op==='checkout'){
        const batch=schemas.checkout.parse(data);
        const results=[];
        const appointment=batch.appointmentId ? await get(Appointment,batch.appointmentId) : undefined;
        if(appointment) {
          ensure(['CONFIRMED','COMPLETED'].includes(appointment.status),'Lịch đã hủy hoặc hoãn, không thể thu ngân.',409);
          ensure(String(appointment.customerId)===batch.customerId,'Lịch không đúng khách.');
          ensure(appointment.startAt<=new Date(),'Chưa tới thời gian thực hiện lịch.');
          ensure(!await Invoice.exists({...scope,appointmentId:appointment._id}).session(session),'Lịch đã có hóa đơn. Mở hóa đơn đã liên kết.',409);
          ensure(!await TreatmentUse.exists({...scope,appointmentId:appointment._id}).session(session),'Lịch đã ghi buổi. Cần đối chiếu hóa đơn trước.',409);
          const base=batch.actions.find(line=>['invoice','serviceInvoice'].includes(line.action));
          ensure(base,'Chọn đủ dịch vụ/liệu trình đã thực hiện trong lịch.');
          const values:any=schemas[base!.action].parse({...base!.data,customerId:batch.customerId});
          const services=(values.items || values.additionalServices || (!values.treatmentId && !values.treatments?.length && values.serviceId ? [{serviceId:values.serviceId}] : [])).map((item:any)=>String(item.serviceId));
          const treatments=(values.treatments || (values.treatmentId ? [{treatmentId:values.treatmentId}] : [])).map((item:any)=>String(item.treatmentId));
          ensure(coversVisit(appointment,services,treatments),'Chọn đủ dịch vụ/liệu trình của lịch trước khi lưu.');
          ensure(!appointment.staffId || String(appointment.staffId)===values.staffId,'Nhân viên thực hiện không khớp lịch.');
          checkoutAppointmentId=String(appointment._id);
        }
        const packageLines=batch.actions.filter(line=>line.action==='sellPackage');
        const baseLines=batch.actions.filter(line=>line.action!=='sellPackage');
        const kinds=batch.actions.map((line: any)=> {
          if (line.action === 'sellPackage') {
            return line.data.cartId ? `package:cart:${line.data.cartId}` : `package:${String(line.data.templateId).toLowerCase()}`;
          }
          return line.action;
        });
        ensure(new Set(kinds).size===kinds.length,'Không chọn trùng gói mới hoặc tạo lặp hóa đơn dịch vụ/sản phẩm trong giỏ.');
        const mixedPackageCheckout=packageLines.length>0 && baseLines.length>0;
        ensure(!mixedPackageCheckout || !baseLines.some(line => !!(line.data as any).cashCard), 'Thẻ tiền chỉ áp dụng cho hóa đơn dịch vụ lẻ không kèm gói.', 409);
        groupedPackageSale=packageLines.length>1 || mixedPackageCheckout;
        if(groupedPackageSale) await ensureGroupedPackageIndex();
        const orderedActions=mixedPackageCheckout ? [...baseLines,...packageLines] : batch.actions;
        for(const line of orderedActions){
          ensure(line.data.discount===undefined,'Giảm giá của giỏ phải gửi ở cấp checkout.');
          ensure(line.data.payments===undefined,'Các khoản thu của giỏ phải gửi ở cấp checkout để thanh toán đúng hóa đơn chung.');
          ensure(line.data.customerId===undefined || line.data.customerId===batch.customerId,'Mọi mục trong giỏ phải cùng khách.');
          const values=schemas[line.action].parse({...line.data,customerId:batch.customerId});
          results.push(await execute(line.action,{...values,...('issuedOn' in data && data.issuedOn?{issuedOn:data.issuedOn}:{})}));
          if(mixedPackageCheckout && line.action!=='sellPackage' && !packageInvoice) packageInvoice=await get(Invoice,results[results.length-1].invoiceId || results[results.length-1].id);
        }
        if(packageInvoice?.giftCashCardAmount) await create(CashCard,{customerId:batch.customerId,amount:packageInvoice.giftCashCardAmount,balance:packageInvoice.giftCashCardAmount,origin:'GIFT',sourceInvoiceId:packageInvoice._id,promotion:packageInvoice.promotion,actorId:actor.id});
        const invoices=[];
        const seenInvoices=new Set<string>();
        for(const item of results){
          const invoice=await get(Invoice,item.invoiceId || item.id);
          if(seenInvoices.has(String(invoice._id))) continue;
          seenInvoices.add(String(invoice._id));
          invoices.push({id:String(invoice._id),code:invoice.code,total:invoice.total});
        }
        if(appointment) {
          const baseIndex=batch.actions.findIndex(line=>['invoice','serviceInvoice'].includes(line.action));
          const item=results[baseIndex];
          await linkVisit(appointment,await get(Invoice,item.invoiceId || item.id),'Hoàn thành lịch qua thu ngân');
        }
        const total=money(invoices.reduce((sum,item)=>sum+item.total,0),true);
        result={id:invoices[0].id,invoiceId:invoices[0].id,invoiceIds:invoices.map(item=>item.id),invoices,total,message:'Đã lưu '+invoices.length+' hóa đơn trong cùng lần thu ngân.'};
      }else result=await execute(op,data);
      if (op === 'checkout' && data.discount) {
        ensure(!data.discount||result.invoiceIds.length === 1, 'Chỉ giảm giá thủ công khi giỏ tạo một hóa đơn chung.',409);
        const invoices=[];
        for(const id of result.invoiceIds){const invoice=await get(Invoice,id);await applyNewDiscount(invoice);invoices.push({id:String(invoice._id),code:invoice.code,total:invoice.total});}
        result = {...result,total:money(invoices.reduce((sum,item)=>sum+item.total,0),true),invoices};
      }
      if(invoiceCreationActions.has(op)&&data.payments?.length){
        ensure(!result.invoiceIds||result.invoiceIds.length===1,'Chỉ ghi khoản thu tạo cùng một hóa đơn chung. Thanh toán riêng từng hóa đơn nếu giỏ tạo nhiều chứng từ.',409);
        const collected=await execute('splitPayment',{invoiceId:result.invoiceId||result.id,payments:data.payments});
        result={...result,paymentIds:collected.paymentIds};
      }
      if (commissionMutationActions.has(op)) {
        // The Control lock serializes sales with approval. Recompute in the same
        // transaction, never from GET and never touch approved/paid snapshots.
        const drafts = await Payroll.find({ ...scope, status: 'DRAFT' }).session(session);
        for (const draft of drafts) {
          const before = payrollSnapshot(draft);
          const previous = JSON.stringify(draft.toObject());
          const commissions = await pendingCommissions(String(draft.staffId), draft.month, draft._id);
          // Existing payroll policy disallows a negative payable balance. Keep
          // that exceptional draft for owner reconciliation without blocking a sale.
          const nextTotal = monthlyLeaveSalary(draft.baseSalary).earnedBase + commissionTotals(commissions).commissionTotal
            + draft.bonus - draft.deductions - (draft.advance || 0);
          if (nextTotal >= 0) {
            // Only computed payroll fields are written. Never round-trip the
            // document snapshot (_id/createdAt/etc.) through Mongoose setters.
            fillPayroll(draft, commissions);
            draft.needsRecalculation = false;
          } else draft.needsRecalculation = true;
          if (JSON.stringify(draft.toObject()) !== previous) {
            await draft.save({ session });
            await create(Audit, { actorId: actor.id, action: 'recalculateDraftPayroll', targetId: draft._id,
              details: { trigger: op, before, after: payrollSnapshot(draft) } });
          }
        }
      }
      for(const id of createdInvoiceIds.splice(0)) await queueInvoiceNotifications(await get(Invoice,id),session);
      await create(Idempotency, { userId: actor.id, key, fingerprint, result });
      return result;
    },
    { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } },
  );
}
