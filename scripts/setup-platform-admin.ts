import mongoose from 'mongoose';
import { z } from 'zod';
import { PlatformAdmin, PlatformSession, PlatformAudit, PlatformRequest, PlatformImportBatch, Spa, User, Control } from '../src/lib/models';
import { platformEmail } from '../src/lib/platform-rules';
import { platformSetupTarget } from '../src/lib/platform-setup-target';
import { hashPassword } from '../src/lib/password';
import { ensure } from '../src/lib/rules';

async function main() {
  const args = process.argv.slice(2);
  const option = (name: string) => args.find(arg => arg.startsWith(name + '='))?.slice(name.length + 1) || '';
  const target = platformSetupTarget(process.env, option('--database'), option('--confirm'));
  const mode = option('--mode'); ensure(['indexes', 'bootstrap'].includes(mode), 'Chọn --mode=indexes hoặc --mode=bootstrap.');
  ensure(!target.production || args.includes('--allow-production'), 'Production cần --allow-production tường minh.');
  let account: { name: string; email: string; password: string } | undefined;
  if (mode === 'bootstrap') {
    ensure(!process.stdin.isTTY, 'Cấp thông tin qua stdin an toàn, không qua đối số lệnh.');
    let input = ''; for await (const chunk of process.stdin) { input += chunk; ensure(input.length <= 4096, 'Dữ liệu quá dài.'); }
    account = z.object({ name: z.string().trim().min(2).max(100), email: platformEmail, password: z.string().min(16).max(128) }).strict().parse(JSON.parse(input));
  }
  if (!args.includes('--apply')) { console.log('DRY-RUN: đầu vào hợp lệ; chưa kết nối hoặc ghi database.'); return; }
  await mongoose.connect(process.env.MONGODB_URI!, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 8000 });
  ensure(mongoose.connection.db?.databaseName === target.database, 'Database kết nối không khớp.');
  const hello = await mongoose.connection.db.admin().command({ hello: 1 });
  ensure(hello.setName && hello.isWritablePrimary, 'Cần replica set PRIMARY.');
  if (mode === 'indexes') {
    const duplicates = await Spa.aggregate([{ $match: { slug: { $type: 'string' } } }, { $group: { _id: '$slug', count: { $sum: 1 } } }, { $match: { count: { $gt: 1 } } }, { $limit: 1 }]);
    ensure(!duplicates.length, 'Có slug trùng; dừng trước khi tạo index. Không tự sửa dữ liệu.');
    for (const model of [Spa, User, Control, PlatformAdmin, PlatformSession, PlatformAudit, PlatformRequest, PlatformImportBatch]) { await model.createCollection(); await model.createIndexes(); }
    console.log('Đã tạo index bổ sung; không xóa index hoặc dữ liệu.');
  } else {
    const indexes = await PlatformAdmin.collection.listIndexes().toArray();
    ensure(indexes.some(index => index.unique && JSON.stringify(index.key) === JSON.stringify({ email: 1 })), 'Cần tạo index nền tảng trước.');
    ensure(indexes.some(index => index.unique && JSON.stringify(index.key) === JSON.stringify({ bootstrapKey: 1 })), 'Cần index chống bootstrap đồng thời.');
    await mongoose.connection.transaction(async session => {
      ensure(!await PlatformAdmin.exists({}).session(session), 'Đã có quản trị viên nền tảng. Bootstrap không tạo thêm hoặc nâng quyền tài khoản.');
      await PlatformAdmin.create([{ name: account!.name, email: account!.email, passwordHash: hashPassword(account!.password), role: 'PLATFORM_ADMIN', active: true, bootstrapKey: 'initial' }], { session });
    });
    console.log('Đã tạo quản trị viên nền tảng đầu tiên. Không hiển thị thông tin đăng nhập.');
  }
}
main().catch(() => { console.error('Thiết lập quản trị bị từ chối hoặc thất bại. Kiểm tra đầu vào, mục tiêu, index và quyền; không ghi lỗi driver hoặc thông tin bí mật.'); process.exitCode = 1; }).finally(() => mongoose.disconnect());
