import { ensure } from './rules.ts';
import { resolveMongoTarget } from './mongo-target.js';

// Explicit target and confirmation; never load an env file here.
export function platformSetupTarget(env: NodeJS.ProcessEnv, database: string, confirmation: string) {
  ensure(['local', 'preview', 'production'].includes(env.SPACARE_ENV || ''), 'Cần SPACARE_ENV tường minh.');
  ensure(/^[a-z][a-z0-9_-]{2,62}$/.test(database), 'Tên database không hợp lệ.');
  ensure(confirmation === `${env.SPACARE_ENV}:${database}`, 'Xác nhận môi trường/database không khớp.');
  const target = resolveMongoTarget(env);
  ensure(target.database === database, 'Database đích không khớp allowlist.');
  if (env.SPACARE_ENV !== 'production') {
    ensure(/(?:^|[_-])(?:test|preview|dev|local)(?:$|[_-])/.test(database), 'Môi trường thử phải dùng database có tên test/preview/dev/local.');
    ensure(!/(?:^|[_-])(?:live|prod|production)(?:$|[_-])/.test(database), 'Từ chối database vận hành trong môi trường thử.');
  }
  return { ...target, production: env.SPACARE_ENV === 'production' };
}
