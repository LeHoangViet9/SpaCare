import { ensure } from './rules.ts';

// Explicit database AND environment confirmation; never load an env file here.
export function platformSetupTarget(env: NodeJS.ProcessEnv, database: string, confirmation: string) {
  ensure(['local', 'preview', 'production'].includes(env.SPACARE_ENV || ''), 'Cần SPACARE_ENV tường minh.');
  ensure(/^[a-z][a-z0-9_-]{2,62}$/.test(database), 'Tên database không hợp lệ.');
  ensure(confirmation === `${env.SPACARE_ENV}:${database}`, 'Xác nhận môi trường/database không khớp.');
  ensure(env.VERCEL_ENV !== 'production' || env.SPACARE_ENV === 'production', 'Không dùng cấu hình Preview trong Production.');
  ensure(env.VERCEL_ENV !== 'preview' || env.SPACARE_ENV === 'preview', 'Không dùng cấu hình Production trong Preview.');
  let uri: URL;
  try { uri = new URL(env.MONGODB_URI || ''); } catch { throw new Error('Cấu hình kết nối không hợp lệ.'); }
  ensure(['mongodb:', 'mongodb+srv:'].includes(uri.protocol) && decodeURIComponent(uri.pathname) === `/${database}`, 'Database trong kết nối không khớp mục tiêu.');
  ensure(!uri.searchParams.has('dbName'), 'Không chấp nhận database override.');
  if (env.SPACARE_ENV !== 'production') {
    ensure(/(?:^|[_-])(?:test|preview|dev|local)(?:$|[_-])/.test(database), 'Môi trường thử phải dùng database có tên test/preview/dev/local.');
    ensure(!/(?:^|[_-])(?:live|prod|production)(?:$|[_-])/.test(database), 'Từ chối database vận hành trong môi trường thử.');
  }
  return { database, production: env.SPACARE_ENV === 'production' };
}
