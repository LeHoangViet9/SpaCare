import mongoose from 'mongoose';
import { z } from 'zod';
import { PlatformAdmin, PlatformSession, PlatformAudit, PlatformRequest, PlatformImportBatch, Spa, User, Control, LoginAttempt } from '../src/lib/models';
import { platformEmail } from '../src/lib/platform-rules';
import { platformSetupTarget } from '../src/lib/platform-setup-target';
import { createMongoTopologyGuard, MongoTopologyError, verifyConnectedMongoTopology } from '../src/lib/mongo-target.js';
import { assertSchemaIndexes, ensureSchemaIndexes } from '../src/lib/schema-indexes';
import { hashPassword } from '../src/lib/password';
import { ensure } from '../src/lib/rules';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const setupModels = [Spa, User, Control, PlatformAdmin, PlatformSession, PlatformAudit, PlatformRequest, PlatformImportBatch, LoginAttempt];
type SetupTarget = ReturnType<typeof platformSetupTarget>;
type SetupAccount = { name: string; email: string; password: string };
export type SetupDependencies = {
  connect(target: SetupTarget): Promise<void>;
  disconnect(): Promise<void>;
  assertIndexes(): Promise<void>;
  ensureIndexes(): Promise<void>;
  checkDuplicateSlugs(): Promise<void>;
  bootstrap(account: SetupAccount): Promise<void>;
};

export function createPlatformAdminSetupDependencies(
  mongooseClient: Pick<typeof mongoose, 'connect' | 'disconnect' | 'connection'> = mongoose,
): SetupDependencies {
  let activeGuard: ReturnType<typeof createMongoTopologyGuard> | undefined;

  function requireVerified() {
    if (!activeGuard) throw new MongoTopologyError('TOPOLOGY_UNVERIFIED');
    activeGuard.assertVerified();
  }

  return {
    async connect(target) {
      ensure(mongooseClient.connection.readyState === 0, 'Đang có kết nối database khác; từ chối tái sử dụng pool.');
      await mongooseClient.connect(target.uri, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 8000 });
      try {
        activeGuard = await verifyConnectedMongoTopology(mongooseClient.connection, target, activeGuard);
      } catch (error) {
        activeGuard?.dispose();
        activeGuard = undefined;
        await mongooseClient.disconnect().catch(() => {});
        throw error;
      }
    },
    async disconnect() {
      activeGuard?.dispose();
      activeGuard = undefined;
      if (mongooseClient.connection.readyState !== 0) await mongooseClient.disconnect();
    },
    async assertIndexes() {
      requireVerified();
      for (const model of setupModels) {
        requireVerified();
        await assertSchemaIndexes(model);
      }
    },
    async ensureIndexes() {
      requireVerified();
      for (const model of setupModels) {
        requireVerified();
        await ensureSchemaIndexes(model);
      }
    },
    async checkDuplicateSlugs() {
      requireVerified();
      const duplicates = await Spa.aggregate([
        { $match: { slug: { $type: 'string' } } },
        { $group: { _id: '$slug', count: { $sum: 1 } } },
        { $match: { count: { $gt: 1 } } },
        { $limit: 1 },
      ]);
      ensure(!duplicates.length, 'Có slug trùng; dừng trước khi tạo index. Không tự sửa dữ liệu.');
    },
    async bootstrap(account) {
      requireVerified();
      await mongooseClient.connection.transaction(async session => {
        requireVerified();
        ensure(!await PlatformAdmin.exists({}).session(session), 'Đã có quản trị viên nền tảng. Bootstrap không tạo thêm hoặc nâng quyền tài khoản.');
        await PlatformAdmin.create([{
          name: account.name,
          email: account.email,
          passwordHash: hashPassword(account.password),
          role: 'PLATFORM_ADMIN',
          active: true,
          bootstrapKey: 'initial',
        }], { session });
      });
    },
  };
}

const defaultDependencies: SetupDependencies = createPlatformAdminSetupDependencies();

export async function runPlatformAdminSetup(
  args = process.argv.slice(2),
  env = process.env,
  dependencies: SetupDependencies = defaultDependencies,
) {
  const option = (name: string) => args.find(arg => arg.startsWith(name + '='))?.slice(name.length + 1) || '';
  const target = platformSetupTarget(env, option('--database'), option('--confirm'));
  const mode = option('--mode');
  ensure(['indexes', 'bootstrap'].includes(mode), 'Chọn --mode=indexes hoặc --mode=bootstrap.');
  ensure(!target.production || args.includes('--allow-production'), 'Production cần --allow-production tường minh.');

  let account: SetupAccount | undefined;
  if (mode === 'bootstrap') {
    ensure(!process.stdin.isTTY, 'Cấp thông tin qua stdin an toàn, không qua đối số lệnh.');
    let input = '';
    for await (const chunk of process.stdin) {
      input += chunk;
      ensure(input.length <= 4096, 'Dữ liệu quá dài.');
    }
    account = z.object({
      name: z.string().trim().min(2).max(100),
      email: platformEmail,
      password: z.string().min(16).max(128),
    }).strict().parse(JSON.parse(input));
  }

  if (!args.includes('--apply')) {
    console.log('DRY-RUN: đầu vào hợp lệ; chưa kết nối hoặc ghi database.');
    return;
  }

  await dependencies.connect(target);
  try {
    if (mode === 'indexes') {
      await dependencies.checkDuplicateSlugs();
      await dependencies.ensureIndexes();
      console.log('Đã bảo đảm index bổ sung; không xóa index hoặc dữ liệu.');
    } else {
      await dependencies.assertIndexes();
      await dependencies.bootstrap(account!);
      console.log('Đã tạo quản trị viên nền tảng đầu tiên. Không hiển thị thông tin đăng nhập.');
    }
  } finally {
    await dependencies.disconnect();
  }
}

if (process.argv[1] && resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1])) {
  runPlatformAdminSetup().catch(() => {
    console.error('Thiết lập quản trị bị từ chối hoặc thất bại. Kiểm tra đầu vào, mục tiêu, index và quyền; không ghi lỗi driver hoặc thông tin bí mật.');
    process.exitCode = 1;
  });
}
