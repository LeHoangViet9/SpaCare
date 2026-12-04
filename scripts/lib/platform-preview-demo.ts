export const PREVIEW_DEMO_DATABASE = 'spacare_preview';
export const PREVIEW_DEMO_HOST = 'spacare-staging.vufhaa2.mongodb.net';
export const PREVIEW_DEMO_SLUG_PREFIX = 'preview-demo-';
export const PREVIEW_DEMO_VERSION = 1;

const objectIdPattern = /^[a-f\d]{24}$/i;
const stepPattern = /^[a-z0-9-]{1,48}$/;

export class PreviewDemoSafetyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PreviewDemoSafetyError';
  }
}

export type DemoManifest = {
  version: number;
  spaId: string;
  staffIds: string[];
  day: string;
  months: string[];
  keys: string[];
};

export type DemoCliOptions = {
  apply: boolean;
  spaIds: string[];
};

export function idempotencyKey(spaId: string, step: string) {
  if (!objectIdPattern.test(spaId) || !stepPattern.test(step)) {
    throw new PreviewDemoSafetyError('Invalid demo operation identity.');
  }
  return `preview-demo-v${PREVIEW_DEMO_VERSION}-${spaId}-${step}`;
}

export function buildDemoManifest(spaId: string, staffIds: string[], day: string): DemoManifest {
  if (!objectIdPattern.test(spaId) || staffIds.length < 3 || staffIds.some(id => !objectIdPattern.test(id))) {
    throw new PreviewDemoSafetyError('The demo manifest requires one spa and at least three valid staff IDs.');
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
    throw new PreviewDemoSafetyError('The demo manifest requires a valid cash day.');
  }
  if (new Set(staffIds).size !== staffIds.length) {
    throw new PreviewDemoSafetyError('The demo manifest contains duplicate staff IDs.');
  }

  const months = ['2026-09', '2026-10', '2026-11'];
  const keys = [
    idempotencyKey(spaId, `open-day-${day}`),
    idempotencyKey(spaId, 'customer'),
    idempotencyKey(spaId, 'service-commission-0'),
    idempotencyKey(spaId, 'service-commission-1'),
    idempotencyKey(spaId, 'service-adjustment'),
    ...staffIds.flatMap((staffId, index) => [
      ...months.flatMap(month => [
        idempotencyKey(spaId, `invoice-${index}-${month}`),
        idempotencyKey(spaId, `payment-${index}-${month}`),
        idempotencyKey(spaId, `payroll-save-${index}-${month}`),
      ]),
      idempotencyKey(spaId, `leave-record-${index}`),
      ...(index > 0 ? [idempotencyKey(spaId, `leave-review-${index}`)] : []),
      idempotencyKey(spaId, `payroll-approve-${index}-2026-10`),
      idempotencyKey(spaId, `payroll-approve-${index}-2026-11`),
      idempotencyKey(spaId, `payroll-pay-${index}-2026-11`),
    ]),
    idempotencyKey(spaId, 'adjustment-invoice'),
    idempotencyKey(spaId, 'adjustment-payment'),
    idempotencyKey(spaId, 'adjustment-preview'),
    idempotencyKey(spaId, 'adjustment-apply'),
    idempotencyKey(spaId, 'adjustment-refund'),
  ];

  if (new Set(keys).size !== keys.length) {
    throw new PreviewDemoSafetyError('The demo manifest contains duplicate operation keys.');
  }
  return { version: PREVIEW_DEMO_VERSION, spaId, staffIds, day, months, keys };
}

export function parseDemoArgs(args: string[]): DemoCliOptions {
  let apply = false;
  let confirmed = false;
  const spaIds: string[] = [];

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--apply') {
      if (apply) throw new PreviewDemoSafetyError('Duplicate --apply flag.');
      apply = true;
    } else if (arg === '--confirm-preview=spacare_preview') {
      if (confirmed) throw new PreviewDemoSafetyError('Duplicate confirmation flag.');
      confirmed = true;
    } else if (arg === '--spa-id') {
      const value = args[++index];
      if (!value) throw new PreviewDemoSafetyError('Each --spa-id requires a value.');
      spaIds.push(value);
    } else if (arg.startsWith('--spa-id=')) {
      spaIds.push(arg.slice('--spa-id='.length));
    } else {
      throw new PreviewDemoSafetyError('Unsupported command-line option.');
    }
  }

  if (apply !== confirmed) {
    throw new PreviewDemoSafetyError('Apply requires --apply and --confirm-preview=spacare_preview together.');
  }
  if (spaIds.length < 2 || spaIds.some(id => !objectIdPattern.test(id)) || new Set(spaIds).size !== spaIds.length) {
    throw new PreviewDemoSafetyError('Provide at least two unique demo spa IDs in MongoDB ObjectId format.');
  }
  return { apply, spaIds };
}

export function assertPreviewDemoEnvironment(env: NodeJS.ProcessEnv) {
  if (
    env.VERCEL_ENV !== 'preview' ||
    env.SPACARE_ENV !== 'preview' ||
    env.SPACARE_TARGET_DATABASE !== PREVIEW_DEMO_DATABASE
  ) {
    throw new PreviewDemoSafetyError('Blocked: explicit Preview environment markers do not match the approved target.');
  }

  const rawUri = env.MONGODB_URI?.trim();
  if (!rawUri) throw new PreviewDemoSafetyError('Blocked: MongoDB target is not configured.');

  let uri: URL;
  try {
    uri = new URL(rawUri);
  } catch {
    throw new PreviewDemoSafetyError('Blocked: MongoDB target configuration is invalid.');
  }

  if (
    uri.protocol !== 'mongodb+srv:' ||
    uri.hostname.toLowerCase() !== PREVIEW_DEMO_HOST ||
    decodeURIComponent(uri.pathname) !== `/${PREVIEW_DEMO_DATABASE}`
  ) {
    throw new PreviewDemoSafetyError('Blocked: MongoDB target does not match the approved Preview host and database.');
  }
}

const [PREVIEW_DEMO_CLUSTER, ...PREVIEW_DEMO_DOMAIN_PARTS] = PREVIEW_DEMO_HOST.split('.');
const PREVIEW_DEMO_DOMAIN_SUFFIX = PREVIEW_DEMO_DOMAIN_PARTS.join('.');
const dnsLabelPattern = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?';
const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const previewStagingSubdomainPattern = new RegExp(
  `^(?:${dnsLabelPattern}\\.)+${escapeRegExp(PREVIEW_DEMO_HOST)}$`
);
const previewStagingShardPattern = new RegExp(
  `^(?:ac-)?${escapeRegExp(PREVIEW_DEMO_CLUSTER)}-shard-\\d{2}-\\d{2}\\.${escapeRegExp(PREVIEW_DEMO_DOMAIN_SUFFIX)}$`
);

function isApprovedPreviewHost(rawHost: string | undefined): boolean {
  const host = typeof rawHost === 'string' ? rawHost.trim().toLowerCase() : '';
  if (!host) return false;
  return (
    host === PREVIEW_DEMO_HOST ||
    previewStagingSubdomainPattern.test(host) ||
    previewStagingShardPattern.test(host)
  );
}

export function assertConnectedPreviewDatabase(connection: {
  host?: string;
  db?: { databaseName?: string };
}) {
  if (
    connection.db?.databaseName !== PREVIEW_DEMO_DATABASE ||
    !isApprovedPreviewHost(connection.host)
  ) {
    throw new PreviewDemoSafetyError('Blocked: connected database identity does not match the approved Preview target.');
  }
}

function assertSafeAmount(value: number) {
  if (!Number.isSafeInteger(value) || value < 0) throw new PreviewDemoSafetyError('Invalid financial amount in demo reconciliation.');
}

export function assertInvoiceReconciliation(input: {
  total: number;
  paid: number;
  adjustmentCredit?: number;
  refunded?: number;
  payments: Array<{ amount: number; receiptId: string; reversed?: boolean }>;
  receipts: Array<{ _id: string; amount: number; kind: string; direction: string; reversed?: boolean }>;
  refundReceipts?: Array<{ amount: number; kind: string; direction: string; reversed?: boolean }>;
}) {
  const credit = input.adjustmentCredit || 0;
  const refunded = input.refunded || 0;
  for (const amount of [input.total, input.paid, credit, refunded, ...input.payments.map(row => row.amount)]) {
    assertSafeAmount(amount);
  }

  const receipts = new Map(input.receipts.map(row => [String(row._id), row]));
  const validPayments = input.payments.filter(row => !row.reversed);
  const paymentTotal = validPayments.reduce((sum, row) => {
    const receipt = receipts.get(String(row.receiptId));
    if (
      !receipt ||
      receipt.reversed ||
      receipt.kind !== 'PAYMENT' ||
      receipt.direction !== 'IN' ||
      receipt.amount !== row.amount
    ) {
      throw new PreviewDemoSafetyError('Invoice payment does not match its receipt.');
    }
    return sum + row.amount;
  }, 0);

  const refunds = input.refundReceipts || [];
  const refundTotal = refunds.reduce((sum, receipt) => {
    if (receipt.reversed || receipt.kind !== 'REFUND' || receipt.direction !== 'OUT') {
      throw new PreviewDemoSafetyError('Invoice refund does not match its outgoing refund receipt.');
    }
    assertSafeAmount(receipt.amount);
    return sum + receipt.amount;
  }, 0);

  if (
    paymentTotal !== input.paid + credit + refunded ||
    refundTotal !== refunded ||
    input.paid > input.total
  ) {
    throw new PreviewDemoSafetyError('Invoice, payment, adjustment credit, or refund totals do not reconcile.');
  }
}

export function assertPayrollReconciliation(input: {
  id: string;
  staffId: string;
  status: 'DRAFT' | 'APPROVED' | 'PAID';
  earnedBase: number;
  commissionTotal: number;
  bonus: number;
  deductions: number;
  advance: number;
  total: number;
  ledgerAmounts: number[];
  ledgerPayrollIds: Array<string | undefined | null>;
  receipt?: {
    payrollId?: string;
    employeeId?: string;
    amount: number;
    kind: string;
    direction: string;
    reversed?: boolean;
  };
}) {
  for (const amount of [
    input.earnedBase,
    input.bonus,
    input.deductions,
    input.advance,
    input.total,
    ...input.ledgerAmounts.map(Math.abs),
  ]) {
    assertSafeAmount(amount);
  }

  const commissionTotal = input.ledgerAmounts.reduce((sum, amount) => sum + amount, 0);
  if (
    commissionTotal !== input.commissionTotal ||
    input.total !== input.earnedBase + commissionTotal + input.bonus - input.deductions - input.advance
  ) {
    throw new PreviewDemoSafetyError('Payroll totals do not reconcile with salary and commission ledgers.');
  }

  const isSettled = input.status === 'APPROVED' || input.status === 'PAID';
  if (input.ledgerPayrollIds.some(id => isSettled ? id !== input.id : id != null)) {
    throw new PreviewDemoSafetyError('Payroll ledger ownership does not match the payroll status.');
  }

  if (input.status === 'PAID') {
    if (
      !input.receipt ||
      input.receipt.reversed ||
      input.receipt.kind !== 'PAYROLL' ||
      input.receipt.direction !== 'OUT' ||
      input.receipt.payrollId !== input.id ||
      input.receipt.employeeId !== input.staffId ||
      input.receipt.amount !== input.total
    ) {
      throw new PreviewDemoSafetyError('Paid payroll does not match its payout receipt.');
    }
  } else if (input.receipt) {
    throw new PreviewDemoSafetyError('Unpaid payroll must not have a payout receipt.');
  }
}

export function assertDemoSpa(spa: {
  slug?: string;
  active?: boolean;
  publicEnabled?: boolean;
}, allowSuspended = false) {
  const validSlug = typeof spa.slug === 'string' && /^preview-demo-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(spa.slug);
  if (
    !validSlug ||
    spa.publicEnabled !== false ||
    (!allowSuspended && spa.active !== true) ||
    (allowSuspended && typeof spa.active !== 'boolean')
  ) {
    throw new PreviewDemoSafetyError('The selected spa is not an explicitly private Preview demo spa.');
  }
}
