import { LoginAttempt } from './models';
import { assertSchemaIndexes } from './schema-indexes';
import { DomainError } from './rules';

export async function assertLoginAttemptIndexes() {
  try {
    await assertSchemaIndexes(LoginAttempt);
  } catch {
    throw new DomainError('Chưa chuẩn bị index bảo vệ đăng nhập. Vui lòng liên hệ quản trị viên.', 503);
  }
}
