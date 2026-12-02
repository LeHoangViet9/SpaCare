import { DatabaseUnavailableError } from './db';
import { DomainError } from './rules';

const stages = ['check_origin', 'connect_db', 'verify_login_attempt_indexes', 'write_login_attempt', 'find_platform_admin', 'verify_password', 'create_platform_session'] as const;
export type PlatformLoginStage = typeof stages[number];

// Translate only known values to constants. Never serialize an error, message,
// stack, cause, driver details, request data or arbitrary error.code/name.
function safeCode(error: unknown): string {
  if (error instanceof DatabaseUnavailableError) {
    switch (error.code) {
      case 'DB_CONFIG_MISSING': case 'DB_CONFIG_INVALID': case 'DB_AUTH_FAILED':
      case 'DB_DNS_FAILED': case 'DB_CONNECTION_FAILED': return error.code;
    }
  }
  if (error instanceof DomainError) return 'DOMAIN_REJECTED';
  const value = error as { code?: unknown; name?: unknown } | null;
  switch (value?.code) {
    case 13: return 'DB_UNAUTHORIZED';
    case 18: return 'DB_AUTH_FAILED';
    case 20: return 'DB_ILLEGAL_OPERATION';
    case 26: return 'DB_NAMESPACE_NOT_FOUND';
    case 112: return 'DB_WRITE_CONFLICT';
    case 121: return 'DB_DOCUMENT_VALIDATION_FAILED';
    case 11000: return 'DUPLICATE_KEY';
    case 'ERR_CRYPTO_INVALID_SCRYPT_PARAMS': return 'PASSWORD_SCRYPT_INVALID_PARAMS';
    case 'ERR_INVALID_ARG_TYPE': return 'INVALID_ARGUMENT_TYPE';
  }
  switch (value?.name) {
    case 'MongoServerSelectionError': return 'DB_SERVER_SELECTION_FAILED';
    case 'MongoNetworkError': case 'MongoNetworkTimeoutError': return 'DB_NETWORK_FAILED';
    case 'ValidationError': return 'MODEL_VALIDATION_FAILED';
    case 'CastError': return 'MODEL_CAST_FAILED';
  }
  return 'UNEXPECTED_ERROR';
}

export function logPlatformLoginFailure(stage: PlatformLoginStage, error: unknown): void {
  // Diagnostics must not replace the original exception, even with a bad sink
  // or an error object whose properties throw when read.
  try {
    if (!stages.includes(stage)) return;
    let code = 'UNEXPECTED_ERROR';
    try { code = safeCode(error); } catch { /* keep the fixed fallback */ }
    console.error(JSON.stringify({ event: 'platform.login.stage_failed', stage, code }));
  } catch { /* unavailable log sink */ }
}
