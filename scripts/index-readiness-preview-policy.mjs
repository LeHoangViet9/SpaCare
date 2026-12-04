// Pure read-only policy helpers for Preview MongoDB index readiness. No DB I/O or logging.

export const PREVIEW_TARGET_ENV = 'preview';
export const PREVIEW_TARGET_DATABASE = 'spacare_preview';
export const PREVIEW_COLLECTIONS = Object.freeze(['commissions', 'invoicelinecommissions']);

export const EXPECTED_PREVIEW_INDEXES = Object.freeze({
  commissions: Object.freeze([
    Object.freeze({ key: Object.freeze({ spaId: 1, sourceType: 1, sourceId: 1 }), unique: true }),
    Object.freeze({ key: Object.freeze({ spaId: 1, invoiceId: 1 }), unique: true }),
    Object.freeze({ key: Object.freeze({ spaId: 1, staffId: 1, earnedAt: -1 }), unique: false }),
  ]),
  invoicelinecommissions: Object.freeze([
    Object.freeze({ key: Object.freeze({ spaId: 1, invoiceId: 1, lineId: 1, category: 1 }), unique: true }),
    Object.freeze({ key: Object.freeze({ spaId: 1, sourceType: 1, sourceId: 1 }), unique: true }),
    Object.freeze({ key: Object.freeze({ spaId: 1, staffId: 1, earnedAt: -1 }), unique: false }),
  ]),
});

const MAX_ERROR_CAUSE_DEPTH = 3;
const MONGO_SERVER_ERROR_CODES = new Map([
  [13, 'BLOCKED_AUTHORIZATION'],
  [18, 'BLOCKED_AUTHENTICATION'],
]);
const MONGO_SERVER_ERROR_CODE_NAMES = new Map([
  ['Unauthorized', 'BLOCKED_AUTHORIZATION'],
  ['AuthenticationFailed', 'BLOCKED_AUTHENTICATION'],
]);
const GENERIC_READINESS_ERROR = 'BLOCKED_PREVIEW_READINESS';

export class PreviewReadinessError extends Error {
  constructor(code = 'BLOCKED_PREVIEW_READINESS') {
    super(code);
    this.name = 'PreviewReadinessError';
    this.code = code;
  }
}

export function assertPreviewEnvironment(env = process.env) {
  if (!env || typeof env !== 'object') {
    throw new PreviewReadinessError('BLOCKED_ENV');
  }
  if (env.SPACARE_ENV !== PREVIEW_TARGET_ENV) {
    throw new PreviewReadinessError('BLOCKED_ENV');
  }
  if (env.SPACARE_TARGET_DATABASE !== PREVIEW_TARGET_DATABASE) {
    throw new PreviewReadinessError('BLOCKED_TARGET_DATABASE');
  }
  if (env.SPACARE_WRITE_FREEZE !== 'ON') {
    throw new PreviewReadinessError('BLOCKED_WRITE_FREEZE');
  }
  if (env.VERCEL_ENV !== undefined && env.VERCEL_ENV !== PREVIEW_TARGET_ENV) {
    throw new PreviewReadinessError('BLOCKED_VERCEL_ENV');
  }
  if (env.VERCEL && env.VERCEL_ENV !== PREVIEW_TARGET_ENV) {
    throw new PreviewReadinessError('BLOCKED_VERCEL_ENV');
  }
  return {
    environment: PREVIEW_TARGET_ENV,
    database: PREVIEW_TARGET_DATABASE,
    writeFreeze: 'ON',
    vercelEnv: env.VERCEL_ENV ?? null,
  };
}

export function keySignature(key) {
  if (!key || typeof key !== 'object' || Array.isArray(key)) {
    return '';
  }
  const entries = Object.entries(key);
  if (entries.length === 0) {
    return '';
  }
  return entries.map(([field, direction]) => `${field}:${String(direction)}`).join(',');
}

function canonicalOptionValue(value) {
  if (value === undefined || value === null) return null;
  if (Array.isArray(value)) return value.map(canonicalOptionValue);
  if (typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map(k => [k, canonicalOptionValue(value[k])]),
    );
  }
  return value;
}

function mismatchReasons(actual, wanted) {
  const reasons = [];
  if (Boolean(actual?.unique) !== Boolean(wanted.unique)) {
    reasons.push('unique');
  }
  if (Boolean(actual?.sparse) !== Boolean(wanted.sparse ?? false)) {
    reasons.push('sparse');
  }
  if (Boolean(actual?.hidden) !== Boolean(wanted.hidden ?? false)) {
    reasons.push('hidden');
  }
  const actualExpire = actual?.expireAfterSeconds ?? null;
  const wantedExpire = wanted.expireAfterSeconds ?? null;
  if (actualExpire !== wantedExpire) {
    reasons.push('expireAfterSeconds');
  }
  const actualPartial = JSON.stringify(canonicalOptionValue(actual?.partialFilterExpression ?? null));
  const wantedPartial = JSON.stringify(canonicalOptionValue(wanted.partialFilterExpression ?? null));
  if (actualPartial !== wantedPartial) {
    reasons.push('partialFilterExpression');
  }
  const actualCollation = JSON.stringify(canonicalOptionValue(actual?.collation ?? null));
  const wantedCollation = JSON.stringify(canonicalOptionValue(wanted.collation ?? null));
  if (actualCollation !== wantedCollation) {
    reasons.push('collation');
  }
  return reasons;
}

export function inspectIndexes(actualIndexes, expectedIndexes) {
  if (!Array.isArray(actualIndexes) || !Array.isArray(expectedIndexes)) {
    throw new PreviewReadinessError('BLOCKED_INDEX_METADATA');
  }

  const missing = [];
  const mismatched = [];
  const matched = [];

  for (const wanted of expectedIndexes) {
    const signature = keySignature(wanted?.key);
    if (!signature) {
      throw new PreviewReadinessError('BLOCKED_INDEX_SPEC');
    }
    const candidates = actualIndexes.filter(index => keySignature(index?.key) === signature);
    if (candidates.length === 0) {
      missing.push({ keySignature: signature, unique: Boolean(wanted.unique) });
      continue;
    }
    if (candidates.length > 1) {
      mismatched.push({ keySignature: signature, reasons: ['duplicate_definition'] });
      continue;
    }
    const found = candidates[0];
    const reasons = mismatchReasons(found, wanted);
    if (reasons.length > 0) {
      mismatched.push({ keySignature: signature, reasons });
      continue;
    }
    matched.push({
      name: typeof found?.name === 'string' ? found.name : null,
      keySignature: signature,
      unique: Boolean(found?.unique),
    });
  }

  return {
    ok: missing.length === 0 && mismatched.length === 0,
    missing,
    mismatched,
    matched,
  };
}

export function duplicatePipeline(fields) {
  if (!Array.isArray(fields) || fields.length === 0) {
    throw new PreviewReadinessError('BLOCKED_PIPELINE_SPEC');
  }
  const groupId = {};
  for (const field of fields) {
    if (typeof field !== 'string' || !/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(field)) {
      throw new PreviewReadinessError('BLOCKED_PIPELINE_SPEC');
    }
    groupId[field] = `$${field}`;
  }
  return [
    { $group: { _id: groupId, count: { $sum: 1 } } },
    { $match: { count: { $gt: 1 } } },
    { $limit: 1 },
    { $project: { _id: 0, duplicate: { $literal: true } } },
  ];
}

function classifyKnownError(error) {
  try {
    if (error instanceof PreviewReadinessError) {
      const code = safeReadProperty(error, 'code');
      if (!code.ok) return GENERIC_READINESS_ERROR;
      if (typeof code.value === 'string' && /^BLOCKED_[A-Z0-9_]+$/.test(code.value)) {
        return code.value;
      }
    }

    const name = safeReadProperty(error, 'name');
    if (!name.ok) return GENERIC_READINESS_ERROR;
    if (name.value === 'MongoTargetConfigError') {
      return 'BLOCKED_TARGET';
    }
    if (name.value === 'MongoTopologyError') {
      const code = safeReadProperty(error, 'code');
      if (!code.ok) return GENERIC_READINESS_ERROR;
      if (typeof code.value === 'string' && /^[A-Z0-9_]+$/.test(code.value)) {
        return `BLOCKED_${code.value}`;
      }
    }
    if (
      name.value === 'MongoOperationTimeoutError'
      || name.value === 'AbortError'
      || name.value === 'TimeoutError'
    ) {
      return 'BLOCKED_QUERY_TIMEOUT';
    }

    const code = safeReadProperty(error, 'code');
    if (!code.ok) return GENERIC_READINESS_ERROR;
    if (code.value === 'ETIMEDOUT' || code.value === 50) {
      return 'BLOCKED_QUERY_TIMEOUT';
    }
    if (code.value === 11000) {
      return 'BLOCKED_DUPLICATE_KEY';
    }
    return undefined;
  } catch {
    return GENERIC_READINESS_ERROR;
  }
}

function classifyMongoServerError(error) {
  try {
    const name = safeReadProperty(error, 'name');
    if (!name.ok) return GENERIC_READINESS_ERROR;
    if (name.value !== 'MongoServerError') return undefined;

    const numericCode = safeReadProperty(error, 'code');
    if (!numericCode.ok) return GENERIC_READINESS_ERROR;
    if (typeof numericCode.value === 'number') {
      return MONGO_SERVER_ERROR_CODES.get(numericCode.value) || GENERIC_READINESS_ERROR;
    }
    if (numericCode.value !== undefined) {
      return GENERIC_READINESS_ERROR;
    }

    const codeName = safeReadProperty(error, 'codeName');
    if (!codeName.ok) return GENERIC_READINESS_ERROR;
    return MONGO_SERVER_ERROR_CODE_NAMES.get(codeName.value) || GENERIC_READINESS_ERROR;
  } catch {
    return GENERIC_READINESS_ERROR;
  }
}

function safeReadProperty(error, property) {
  try {
    return { ok: true, value: error?.[property] };
  } catch {
    return { ok: false, value: undefined };
  }
}

export function safeError(error) {
  try {
    const knownErrorCode = classifyKnownError(error);
    if (knownErrorCode) {
      return knownErrorCode;
    }

    const seen = new Set();
    let current = error;
    for (let depth = 0; depth <= MAX_ERROR_CAUSE_DEPTH; depth++) {
      if (!current || (typeof current !== 'object' && typeof current !== 'function') || seen.has(current)) {
        break;
      }
      seen.add(current);

      if (depth > 0) {
        const causeErrorCode = classifyKnownError(current);
        if (causeErrorCode) {
          return causeErrorCode;
        }
      }

      const mongoServerErrorCode = classifyMongoServerError(current);
      if (mongoServerErrorCode) {
        return mongoServerErrorCode;
      }

      const cause = safeReadProperty(current, 'cause');
      if (!cause.ok) return GENERIC_READINESS_ERROR;
      current = cause.value;
    }
  } catch {
    return GENERIC_READINESS_ERROR;
  }

  return GENERIC_READINESS_ERROR;
}
