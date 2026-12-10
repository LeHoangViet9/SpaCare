import mongoose, { Schema, type Model } from 'mongoose';

const id = { type: Schema.Types.ObjectId, required: true };
const optionalId = { type: Schema.Types.ObjectId };
const amount = {
  type: Number,
  required: true,
  min: 0,
  max: 1_000_000_000_000,
  validate: Number.isSafeInteger,
};

// Explicit schemas reject undeclared fields. Application services own cross-document invariants.
function model(
  name: string,
  fields: Record<string, unknown>,
  indexes: [Record<string, 1 | -1>, Record<string, unknown>?][] = [],
): Model<any> {
  const schema = new Schema(
    { spaId: id, ...fields },
    { timestamps: true, strict: 'throw', versionKey: false },
  );
  for (const [keys, options] of indexes) schema.index(keys, options || {});
  return mongoose.models[name] || mongoose.model(name, schema);
}

export const Spa =
  mongoose.models.Spa ||
  mongoose.model(
    'Spa',
    new Schema({ name: String, timezone: { type: String, default: 'Asia/Ho_Chi_Minh' },
      slug: { type: String, match: /^[a-z0-9]+(?:-[a-z0-9]+)*$/, maxlength: 63 },
      active: { type: Boolean, default: true }, publicEnabled: { type: Boolean, default: false },
    }, { timestamps: true, strict: 'throw', versionKey: false }).index({ slug: 1 },
      { unique: true, name: 'spa_slug_present', partialFilterExpression: { slug: { $type: 'string' } } }),
  );

// Platform identities never belong to a tenant and never use tenant sessions.
function platformModel(name: string, fields: Record<string, unknown>, indexes: [Record<string, 1 | -1>, Record<string, unknown>?][] = []) {
  const schema = new Schema<any>(fields, { timestamps: true, strict: 'throw', versionKey: false });
  for (const [keys, options] of indexes) schema.index(keys, options || {});
  return mongoose.models[name] || mongoose.model(name, schema);
}
export const PlatformAdmin = platformModel('PlatformAdmin', {
  name: { type: String, required: true }, email: { type: String, required: true },
  role: { type: String, enum: ['PLATFORM_ADMIN'], required: true },
  passwordHash: { type: String, required: true, select: false },
  active: { type: Boolean, default: true }, revision: { type: Number, default: 0 }, bootstrapKey: String,
}, [[{ email: 1 }, { unique: true }], [{ bootstrapKey: 1 }, { unique: true, partialFilterExpression: { bootstrapKey: { $type: 'string' } } }]]);
export const PlatformSession = platformModel('PlatformSession', {
  adminId: id, tokenHash: { type: String, required: true, select: false }, expiresAt: { type: Date, required: true },
}, [[{ tokenHash: 1 }, { unique: true }], [{ expiresAt: 1 }, { expireAfterSeconds: 0 }]]);
export const PlatformAudit = platformModel('PlatformAudit', {
  actorId: id, targetSpaId: id, targetOwnerId: optionalId,
  action: { type: String, enum: ['createSpa', 'updateSpa', 'setSpaStatus', 'updateOwner', 'setOwnerStatus', 'revokeOwnerSessions', 'importData'], required: true },
  details: { type: Schema.Types.Mixed, required: true },
}, [[{ targetSpaId: 1, createdAt: -1 }]]);
export const PlatformRequest = platformModel('PlatformRequest', {
  actorId: id, key: { type: String, required: true }, fingerprint: { type: String, required: true },
  fingerprintVersion: { type: Number, enum: [2], required: true },
  credentialHash: { type: String, select: false }, result: Schema.Types.Mixed,
}, [[{ actorId: 1, key: 1 }, { unique: true }]]);

// Staged mapped values only: never raw workbooks, credentials or tenant finance.
export const PlatformImportBatch = platformModel('PlatformImportBatch', {
  actorId:id,targetSpaId:id,kind:{type:String,enum:['CUSTOMERS','SERVICES','PRODUCTS'],required:true},
  state:{type:String,enum:['PREVIEWED','COMMITTED'],required:true},policy:{type:String,enum:['SKIP','ERROR'],required:true},
  rows:{type:Schema.Types.Mixed,select:false,required:true},digest:{type:String,required:true},
  createdIds:{type:[Schema.Types.ObjectId],select:false,default:undefined},
  counts:{type:Schema.Types.Mixed,required:true},expiresAt:{type:Date,required:true},committedAt:Date,
}, [[{targetSpaId:1,createdAt:-1}],[{expiresAt:1},{expireAfterSeconds:0,partialFilterExpression:{state:'PREVIEWED'}}]]);

export const User = model(
  'User',
  {
    name: String,
    email: { type: String },
    phone: { type: String },
    passwordHash: { type: String, required: true, select: false },
    salaryPolicy: { type: Schema.Types.Mixed, select: false },
    baseSalary: { ...amount, required: false, select: false },
    role: { type: String, enum: ['OWNER', 'STAFF', 'CUSTOMER'], required: true },
    customerId: optionalId,
    cashier: { type: Boolean, default: false },
    active: { type: Boolean, default: true },
  },
  [[{ email: 1 }, { unique: true, name: 'user_email_present', partialFilterExpression: { email: { $type: 'string' } } }],
    [{ phone: 1 }, { unique: true, name: 'user_phone_present', partialFilterExpression: { phone: { $type: 'string' } } }]],
);

export const Session = model(
  'Session',
  { userId: id, tokenHash: String, expiresAt: Date },
  [[{ tokenHash: 1 }, { unique: true }], [{ expiresAt: 1 }, { expireAfterSeconds: 0 }]],
);

export const LoginAttempt =
  mongoose.models.LoginAttempt ||
  mongoose.model(
    'LoginAttempt',
    new Schema({
      key: { type: String, unique: true },
      count: Number,
      expiresAt: { type: Date, index: { expires: 0 } },
    }),
  );

export const Control = model('Control', { revision: { type: Number, default: 0 }, invoiceSequence: { type: Number, default: 0, min: 0, validate: Number.isSafeInteger } }, [
  [{ spaId: 1 }, { unique: true }],
]);

export const Customer = model(
  'Customer',
  { name: { type: String, required: true }, phone: { type: String, trim: true, set: (value: string | undefined) => value?.trim() || undefined }, notes: String, consultantId: optionalId },
  [[{ spaId: 1, phone: 1 }]],
);

export const ServiceGroup = model('ServiceGroup', {name:{type:String,required:true},nameKey:{type:String,required:true},actorId:id}, [[{spaId:1,nameKey:1},{unique:true}]]);

export const Service = model('Service', {
  category: String,
  commission: { ...amount, default: 0 },
  name: String,
  price: amount,
  duration: Number,
  active: { type: Boolean, default: true },
});

export const PackageTemplate = model('PackageTemplate', {
  name: { type: String, required: true }, serviceId: id,
  packageType: { type: String, enum: ['SESSIONS', 'TIME'] },
  durationMonths: { type: Number, min: 1, max: 120 },
  totalSessions: { type: Number, min: 1, max: 1000 }, price: amount,
  active: { type: Boolean, default: true },
});

export const ProductGroup = model('ProductGroup', { name: { type: String, required: true }, nameKey: { type: String, required: true } }, [[{ spaId: 1, nameKey: 1 }, { unique: true }]]);
export const Product = model('Product', {
  origin: String, manufacturedOn: String, expiresOn: String,
  name: { type: String, required: true }, sku: { type: String, required: true }, unit: { type: String, required: true },
  sizeMl: { type: Number, min: 1, max: 100_000, validate: Number.isSafeInteger, required: false },
  groupId: optionalId, price: amount, stock: { type: Number, min: 0, max: 1_000_000_000, validate: Number.isSafeInteger, default: 0 }, active: { type: Boolean, default: true },
  description: String, imageUrl: String,
  minStock: { type: Number, min: 0, max: 1_000_000_000, validate: Number.isSafeInteger, default: 0 },
}, [[{ spaId: 1, sku: 1 }, { unique: true }], [{ spaId: 1, groupId: 1, active: 1 }]]);
export const StockMovement = model('StockMovement', {
  checkoutInvoiceId: optionalId,
  reversalOf: optionalId,
  productId: id, productName: String, sku: String, unit: String, actorId: id, actorName: String,
  direction: { type: String, enum: ['IN', 'OUT'], required: true }, kind: { type: String, enum: ['MANUAL', 'SALE'], required: true },
  quantity: { type: Number, min: 1, max: 1_000_000_000, validate: Number.isSafeInteger, required: true },
  before: Number, after: Number, reason: String, invoiceId: optionalId,
}, [[{ spaId: 1, productId: 1, createdAt: -1 }], [{ spaId: 1, invoiceId: 1 }, { unique: true, partialFilterExpression: { invoiceId: { $exists: true } } }]]);

const requestedServiceSchema = new Schema({ serviceId: id, name: { type: String, required: true } },
  { _id: false, versionKey: false, strict: 'throw' });
export const Appointment = model(
  'Appointment',
  {
    bookingSource: { type: String, enum: ['PUBLIC_WEB'] },
    requestedServices: { type: [requestedServiceSchema], default: undefined },
    serviceIds:{type:[Schema.Types.ObjectId],default:undefined},
    customerId: id,
    serviceId: id,
    treatmentId: optionalId,
    treatmentIds: {type:[Schema.Types.ObjectId],default:undefined},
    rescheduledFromId: optionalId,
    staffId: optionalId,
    startAt: Date,
    endAt: Date,
    status: { type: String, enum: ['CONFIRMED', 'POSTPONED', 'COMPLETED', 'CANCELLED'], default: 'CONFIRMED' },
    changeReason: String,
    notes: String,
  },
  [[{ spaId: 1, staffId: 1, startAt: 1, endAt: 1 }], [{ spaId: 1, rescheduledFromId: 1 }, { unique: true, partialFilterExpression: { rescheduledFromId: { $exists: true } } }]],
);

const saleParticipantSchema = new Schema({ staffId: id, staffName: { type: String, required: true } },
  { _id: false, versionKey: false, strict: 'throw' });

const serviceItemSchema = new Schema({ lineId: optionalId, serviceId: id, name: { type: String, required: true }, total: amount, commission: amount, performerId: optionalId, performerIds: {type:[Schema.Types.ObjectId],default:undefined}, performerNames: {type:[String],default:undefined} },
  { _id: false, versionKey: false, strict: 'throw' });

export const DiscountProgram = model('DiscountProgram', {
  code:{type:String,required:true},name:{type:String,required:true},
  startsOn:{type:String,required:true},endsOn:{type:String,required:true},
  percent:{type:Number,min:0,max:100,validate:Number.isSafeInteger,required:true},
  enabled:{type:Boolean,required:true},scope:{type:String,enum:['ALL_NEW_SALES'],default:'ALL_NEW_SALES'},
}, [[{spaId:1,code:1},{unique:true}],[{spaId:1,enabled:1,startsOn:1,endsOn:1}]]);

export const Invoice = model('Invoice', {
  subtotal: { ...amount, required: false },
  discount: { type: new Schema({type:{type:String,enum:['AMOUNT','PERCENT'],required:true},value:{type:Number,min:0,required:true},amount:amount,programId:optionalId,programCode:String,programName:String},{_id:false,versionKey:false,strict:'throw'}), default:undefined },
  financialRevision: Number, adjustmentCredit: {type:Number,min:0}, lastAdjustmentId: optionalId,
  // One operational invoice, immutable prior document snapshots. Replacements
  // are not new sales and never enter financial aggregates as extra invoices.
  activeDocumentId: optionalId, effectiveCode: String,
  documentHistory: { type: [Schema.Types.Mixed], default: undefined },
  treatmentSessions: {type:[new Schema({lineId:optionalId,treatmentId:id,treatmentUseId:id,name:String,performerId:optionalId,total:amount,paid:{...amount,default:0}},{_id:false,versionKey:false,strict:'throw'})],default:undefined},
  packageItems: {type:[new Schema({lineId:optionalId,templateId:optionalId,treatmentId:id,serviceId:id,name:String,total:amount,paid:{...amount,default:0},promotion:String,giftCashCardAmount:Number,performerId:optionalId,packageType:String,totalSessions:Number,durationMonths:Number,startsOn:String,sellerId:optionalId,sellerName:String},{_id:false,versionKey:false,strict:'throw'})],default:undefined},
  recordedAt:Date,
  cancelledTotal: { ...amount, required: false }, cancelledAt: Date, cancelledBy: optionalId, cancelReason: String,
  code: { type: String, match: /^HD[0-9]+$/ },
  productItems: {type:[new Schema({lineId:optionalId,productId:id,name:String,unit:String,quantity:Number,unitPrice:amount,total:amount,productSellerId:optionalId,productSellerName:String,paid:{...amount,default:0}},{_id:false,versionKey:false,strict:'throw'})],default:undefined},
  serviceItems: { type: [new Schema({ lineId: optionalId, serviceId: id, name: { type: String, required: true }, total: amount, paid: { ...amount, default: 0 }, commission: amount, performerId: optionalId, performerIds: {type:[Schema.Types.ObjectId],default:undefined}, performerNames: {type:[String],default:undefined} }, { _id: false, versionKey: false, strict: 'throw' })], default: undefined },
  openingBalance: Boolean, openingDate: String,
  saleParticipants: [saleParticipantSchema],
  productSellerId: optionalId, productSellerName: String, productCommissionVersion: Number, productCommissionAccrued: Number,
  sellerId: optionalId, sellerName: String, saleCommissionVersion: Number, saleCommissionAccrued: Number, refunded: { type: Number, default: 0 },
  performedBy: optionalId,
  performedAt: Date,
  createdBy: optionalId,
  creatorName: String,
  consultantId: optionalId,
  consultantName: String,
  commission: { ...amount, required: false },
  treatmentUseId: optionalId,
  treatmentId: optionalId,
  giftCashCardAmount: { ...amount, required: false },
  cardPaid: { ...amount, required: false },
  kind: { type: String, enum: ['SERVICE', 'PACKAGE', 'SESSION', 'GIFT', 'PRODUCT'] },
  productId: optionalId,
  productName: String,
  productSku: String,
  productUnit: String,
  quantity: Number,
  unitPrice: { ...amount, required: false },
  promotion: String,
  giftOfInvoiceId: optionalId,
  appointmentId: optionalId,
  customerId: id,
  serviceId: optionalId,
  description: String,
  total: amount,
  paid: { ...amount, default: 0 },
  dueDate: String,
  status: { type: String, enum: ['OPEN', 'PARTIALLY_PAID', 'PAID', 'CANCELLED'], default: 'OPEN' },
}, [[{ spaId: 1, code: 1 }, { unique: true, partialFilterExpression: { code: { $exists: true } } }], [{ spaId: 1, appointmentId: 1 }, { unique: true, partialFilterExpression: { appointmentId: { $exists: true } } }], [{ spaId: 1, treatmentUseId: 1 }, { unique: true, partialFilterExpression: { treatmentUseId: { $exists: true } } }]]);

// Immutable sources and redemption ledger; balances change only in operations transactions.
export const CashCard = model('CashCard', {
  openingDate: String, sourceLabel: String,
  customerId: id, amount, balance: amount, origin: { type: String, enum: ['PURCHASE', 'GIFT', 'OPENING'], required: true },
  receiptId: optionalId, sourceInvoiceId: optionalId, promotion: String, actorId: id,
}, [[{ spaId: 1, customerId: 1, createdAt: -1 }],
  [{ spaId: 1, receiptId: 1 }, { unique: true, partialFilterExpression: { receiptId: { $exists: true } } }],
  [{ spaId: 1, sourceInvoiceId: 1 }, { unique: true, partialFilterExpression: { sourceInvoiceId: { $exists: true } } }]]);
export const CashCardUse = model('CashCardUse', {
  adjustmentReturned: {type:Number,min:0},
  reversedAt:Date,
  cardId: id, customerId: id, invoiceId: id, amount, balanceBefore: amount, balanceAfter: amount, actorId: id,
  lineAllocations: { type: [new Schema({ lineId: id, amount }, { _id: false, versionKey: false, strict: 'throw' })], default: undefined },
}, [[{ spaId: 1, customerId: 1, createdAt: -1 }], [{ spaId: 1, invoiceId: 1 }], [{ spaId: 1, cardId: 1, createdAt: -1 }]]);

export const Deposit = model('Deposit', {
  customerId: id,
  amount,
  balance: amount,
  note: String,
  receiptId: optionalId,
});

export const Allocation = model('Allocation', {
  adjustmentReturned: {type:Number,min:0},
  depositId: id,
  invoiceId: id,
  amount,
  lineAllocations: { type: [new Schema({ lineId: id, amount }, { _id: false, versionKey: false, strict: 'throw' })], default: undefined },
  reason: String,
  approvedBy: id,
  reversed: { type: Boolean, default: false },
});

export const Payment = model('Payment', {
  transferReference: String,
  receivedConfirmation: Boolean,
  invoiceId: id,
  amount,
  lineAllocations: { type: [new Schema({ lineId: id, amount }, { _id: false, versionKey: false, strict: 'throw' })], default: undefined },
  receiptId: id,
  reversed: { type: Boolean, default: false },
});

export const CashEntry = model(
  'CashEntry',
  {
    payrollId: optionalId,
    employeeId: optionalId,
    amount,
    direction: { type: String, enum: ['IN', 'OUT'], required: true },
    method: { type: String, enum: ['CASH', 'BANK_TRANSFER'], required: true },
    transferReference: String,
    kind: {
      type: String,
      enum: ['DEPOSIT', 'PAYMENT', 'INCOME', 'EXPENSE', 'REVERSAL', 'PAYROLL', 'REFUND', 'CARD_SALE'],
      required: true,
    },
    day: String,
    note: String,
    actorId: id,
    customerId: optionalId,
    reversed: { type: Boolean, default: false },
    originalId: optionalId,
  },
  [
    [{ spaId: 1, day: 1, method: 1 }],
    [{ spaId: 1, payrollId: 1 }, { unique: true, partialFilterExpression: { payrollId: { $exists: true } } }],
    [
      { spaId: 1, originalId: 1 },
      { unique: true, partialFilterExpression: { originalId: { $exists: true } } },
    ],
  ],
);

export const Treatment = model(
  'Treatment',
  {
    retainedAfterVoid: Boolean,
    openingBalance: Boolean, openingRemaining: Number,
    templateId: optionalId,
    giftOfInvoiceId: optionalId,
    promotion: String,
    customerId: id,
    invoiceId: id,
    serviceId: optionalId,
    name: String,
    packageType: { type: String, enum: ['SESSIONS', 'TIME'] },
    durationMonths: Number, startsOn: String, usedSessions: { type: Number, min: 0 },
    notes: String,
    totalSessions: Number,
    remaining: Number,
    status: { type: String, enum: ['ACTIVE', 'PAUSED', 'COMPLETED', 'CANCELLED'], default: 'ACTIVE' },
    holdUntil: String,
    holdReason: String,
    heldAt: Date,
    heldBy: optionalId,
    resumedAt: Date,
    resumedBy: optionalId,
    expiresOn: String,
  },
  [[{ spaId: 1, invoiceId: 1 }, { name: 'treatment_invoice_lookup' }]],
);

export const TreatmentUse = model('TreatmentUse', {
  confirmationUseId: optionalId,
  checkoutInvoiceId: optionalId,
  appointmentId: optionalId,
  treatmentId: id,
  actorId: id,
  method: String,
  reason: String,
  evidenceReference: String,
  signature: { type: Schema.Types.Mixed, select: false },
  signatureDigest: String,
  sessionNumber: Number,
  customerId: optionalId,
  ownerCustomerId: optionalId,
  recipientCustomerId: optionalId,
  recipientName: String,
  recipientPhone: String,
  // Legacy recipient fields remain readable; new uses are recorded for the package owner.
  isShared: Boolean,
  staffId: optionalId,
  snapshot: String,
  digest: String,
  performedAt: Date,
}, [[{ spaId: 1, appointmentId: 1 }, { unique: true, partialFilterExpression: { appointmentId: { $exists: true } } }]]);

// Append-only compensation for a use explicitly confirmed as not performed.
// A source use can be returned at most once, independent of request idempotency.
export const TreatmentUseAdjustment = model('TreatmentUseAdjustment', {
  treatmentUseId: { type: Schema.Types.ObjectId, required: true },
  treatmentId: { type: Schema.Types.ObjectId, required: true },
  invoiceId: { type: Schema.Types.ObjectId, required: true },
  actorId: { type: Schema.Types.ObjectId, required: true },
  reason: { type: String, required: true },
  kind: { type: String, required: true, enum: ['SESSION_RESTORATION'] },
  before: { type: Schema.Types.Mixed, required: true },
  after: { type: Schema.Types.Mixed, required: true },
  effectiveUseDelta: { type: Number, required: true, enum: [-1] },
}, [[{ spaId: 1, treatmentUseId: 1 }, { unique: true, name: 'treatment_use_adjustment_once' }],
  [{ spaId: 1, treatmentId: 1, createdAt: -1 }],
  [{ spaId: 1, invoiceId: 1, createdAt: -1 }]]);

export const Commission = model('Commission', {
  cancelledAt: Date,
  staffId: id, staffName: String, serviceId: optionalId, serviceName: String, customerId: id,
  invoiceId: id, category: { type: String, enum: ['SERVICE', 'PACKAGE_SALE'], default: 'SERVICE' },
  sourceType: { type: String, enum: ['APPOINTMENT', 'TREATMENT_USE', 'INVOICE', 'PACKAGE_PAYMENT', 'PACKAGE_ADJUSTMENT'], required: true },
  sourceId: id, amount: { ...amount, min: -1_000_000_000_000 }, earnedAt: { type: Date, required: true }, payrollId: optionalId,
}, [[{ spaId: 1, sourceType: 1, sourceId: 1 }, { unique: true }], [{ spaId: 1, invoiceId: 1 }, { unique: true }], [{ spaId: 1, staffId: 1, earnedAt: -1 }]]);

// Additive per-line ledger. Legacy Commission keeps its production unique
// invoice index; new line rows use a separate collection and stable identity.
export const InvoiceLineCommission = model('InvoiceLineCommission', {
  adjustmentId: optionalId, originalLedgerIds: {type:[Schema.Types.ObjectId],default:undefined},
  cancelledAt: Date, staffId: id, staffName: String, serviceId: optionalId, serviceName: String, customerId: id,
  invoiceId: id, lineId: id, category: { type: String, enum: ['SERVICE'], default: 'SERVICE' },
  sourceType: { type: String, enum: ['INVOICE_LINE', 'TREATMENT_USE_LINE', 'APPOINTMENT_LINE', 'INVOICE_ADJUSTMENT'], required: true },
  sourceId: id, amount: { ...amount, min: -1_000_000_000_000 }, earnedAt: { type: Date, required: true }, payrollId: optionalId,
}, [[{ spaId: 1, invoiceId: 1, lineId: 1, category: 1 }, { unique: true }], [{ spaId: 1, sourceType: 1, sourceId: 1 }, { unique: true }], [{ spaId: 1, staffId: 1, earnedAt: -1 }]]);

export const SaleCommission = model('SaleCommission', {
  paymentId: optionalId,
  cancelledAt: Date,
  staffId: id, staffName: String, invoiceId: id,
  serviceId: {type:Schema.Types.ObjectId,required:function(this:any){return this.category!=='PRODUCT_SALE';}}, serviceName: String, customerId: id,
  productItems: {type:[new Schema({productId:id,name:String,unit:String,quantity:Number,unitPrice:amount,total:amount},{_id:false,versionKey:false,strict:'throw'})],default:undefined},
  productReceived: {...amount,required:false}, rate: {type:Number,enum:[5]}, adjustmentId: optionalId, originalLedgerIds: {type:[Schema.Types.ObjectId],default:undefined},
  category: {type:String, enum:['PACKAGE_SALE','PRODUCT_SALE'], default:'PACKAGE_SALE'}, sourceType:String, sourceId:id,
  amount: {...amount, min:-1_000_000_000_000}, earnedAt:Date, payrollId:optionalId,
}, [[{spaId:1,sourceType:1,sourceId:1},{unique:true}], [{spaId:1,staffId:1,earnedAt:-1}]]);
// Additive ledger: keeps the legacy single-seller unique index unchanged.
export const SharedSaleCommission = model('SharedSaleCommission', {
  paymentId: optionalId,
  cancelledAt: Date,
  staffId: id, staffName: String, invoiceId: id, serviceId: id, serviceName: String, customerId: id,
  category: { type: String, default: 'PACKAGE_SALE' }, sharedSale: { type: Boolean, default: true },
  sourceType: String, sourceId: id, shareCount: Number,
  amount: { ...amount, min: -1_000_000_000_000 }, earnedAt: Date, payrollId: optionalId,
}, [[{ spaId: 1, sourceType: 1, sourceId: 1, staffId: 1 }, { unique: true }], [{ spaId: 1, staffId: 1, earnedAt: -1 }]]);
export const Workday = model('Workday', {staffId:id, day:String, period:String, note:String, actorId:id}, [[{spaId:1,staffId:1,day:1},{unique:true}]]);
export const StaffLeave = model('StaffLeave', {
  staffId: id, staffName: String, day: { type: String, required: true }, startDay:String, endDay:String, period:String, paid:Boolean, status:{type:String,enum:['PENDING','APPROVED','REJECTED']}, reviewedBy:optionalId, reviewedAt:Date,
  type: { type: String, enum: ['PERMITTED', 'UNPERMITTED'], required: true }, note: String, actorId: id,
}, [[{ spaId: 1, staffId: 1, day: 1, period:1 }], [{ spaId: 1, day: -1 }]]);

export const Payroll = model('Payroll', {
  needsRecalculation: Boolean,
  staffId: id, staffName: String, month: { type: String, required: true }, baseSalary: amount,
  commissionTotal: {...amount,min:-1_000_000_000_000}, commissionCount: Number, carryoverCount: Number,
  attendanceDigest:String, earnedBase: Number, leaveDeduction:Number, attendanceConfirmed:Boolean, workdays:Number, leaveStats:Schema.Types.Mixed, salaryPolicy:Schema.Types.Mixed, advance:{...amount,default:0}, saleCommissionTotal:Number, serviceCommissionTotal:Number, saleCommissionIds:[{type:Schema.Types.ObjectId}], sharedSaleCommissionIds:[{type:Schema.Types.ObjectId}], invoiceLineCommissionIds:[{type:Schema.Types.ObjectId}],
  bonus: { ...amount, default: 0 }, deductions: { ...amount, default: 0 }, total: amount, note: String,
  commissionIds: [{ type: Schema.Types.ObjectId }],
  status: { type: String, enum: ['DRAFT', 'APPROVED', 'PAID'], default: 'DRAFT' },
  approvedBy: optionalId, approvedAt: Date, paidBy: optionalId, paidAt: Date, receiptId: optionalId,
}, [[{ spaId: 1, staffId: 1, month: 1 }, { unique: true }]]);

export const Day = model(
  'Day',
  {
    day: String,
    opening: amount,
    revision: { type: Number, default: 0 },
    status: { type: String, enum: ['OPEN', 'CLOSED'], default: 'OPEN' },
    expected: Number,
    counted: Number,
    difference: Number,
    bankNet: Number,
    note: String,
    closedBy: optionalId,
    closedAt: Date,
  },
  [[{ spaId: 1, day: 1 }, { unique: true }]],
);

export const Audit = model('Audit', {
  actorId: id,
  action: String,
  targetId: optionalId,
  details: Schema.Types.Mixed,
});

// Append-only correction documents; cash movement remains in CashEntry, never inferred.
export const InvoiceAdjustment = model('InvoiceAdjustment', {
  invoiceId:id, customerId:id, actorId:id, mode:{type:String,enum:['CORRECT','VOID','REFUND'],required:true},
  reason:String, before:Schema.Types.Mixed, after:Schema.Types.Mixed, reconciliation:Schema.Types.Mixed,
  delta:Number, receiptId:optionalId, previousAdjustmentId:optionalId,
}, [[{spaId:1,invoiceId:1,createdAt:-1}]]);

export const Idempotency = model(
  'Idempotency',
  { userId: id, key: String, fingerprint: String, result: Schema.Types.Mixed },
  [[{ spaId: 1, key: 1 }, { unique: true }]],
);

export const Migration =
  mongoose.models.Migration ||
  mongoose.model(
    'Migration',
    new Schema({ version: { type: Number, unique: true }, appliedAt: Date }),
  );

export const Notification = model('Notification', {
  userId: id, appointmentId: id, title: String, body: String, url: String, readAt: Date,
  pushState: { type: String, enum: ['PENDING', 'SENT', 'SKIPPED'], default: 'PENDING' },
  nextAttemptAt: { type: Date, default: Date.now }, attempts: { type: Number, default: 0 },
}, [[{ spaId: 1, userId: 1, appointmentId: 1 }, { unique: true }],
  [{ spaId: 1, userId: 1, createdAt: -1 }], [{ pushState: 1, nextAttemptAt: 1 }]]);

// General events use their own outbox, preserving legacy booking notification indexes.
export const ActivityNotification = model('ActivityNotification', {
  userId: id, eventKey: { type: String, required: true },
  kind: { type: String, enum: ['INVOICE_CREATED', 'DAY_CLOSE', 'APPOINTMENT_REMINDER'], required: true },
  invoiceId: optionalId, appointmentId: optionalId, appointmentStartAt: Date, day: String, title: String, body: String, url: String, readAt: Date,
  pushState: { type: String, enum: ['PENDING', 'SENT', 'SKIPPED'], default: 'PENDING' },
  nextAttemptAt: { type: Date, default: Date.now }, attempts: { type: Number, default: 0 },
}, [[{ spaId: 1, userId: 1, eventKey: 1 }, { unique: true }],
  [{ spaId: 1, userId: 1, createdAt: -1 }], [{ pushState: 1, nextAttemptAt: 1 }]]);

export const PushDevice = model('PushDevice', {
  userId: id, endpoint: { type: String, required: true },
  keys: { p256dh: String, auth: String },
}, [[{ endpoint: 1 }, { unique: true }], [{ spaId: 1, userId: 1 }]]);

export const allModels = [
    PlatformAdmin, PlatformSession, PlatformAudit, PlatformRequest, PlatformImportBatch,
  DiscountProgram,
  InvoiceAdjustment,
  ServiceGroup,
  CashCard, CashCardUse,
  Notification, ActivityNotification, PushDevice,
  Spa,
  User,
  Session,
  LoginAttempt,
  Control,
  Customer,
  Service,
  PackageTemplate,
  ProductGroup,
  Product,
  StockMovement,
  Appointment,
  Invoice,
  Deposit,
  Allocation,
  Payment,
  CashEntry,
  Treatment,
  TreatmentUse,
  TreatmentUseAdjustment,
  Commission, InvoiceLineCommission,
  Payroll,
  StaffLeave,
  Workday,
  SaleCommission, SharedSaleCommission,
  Day,
  Audit,
  Idempotency,
  Migration,
];
