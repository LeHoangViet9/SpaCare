import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import mongoose from 'mongoose';
import {createManagedMongoClient,MongoTopologyError,resolveMongoTarget} from '../src/lib/mongo-target.js';

export function createLiveBackupDependencies({
  createClient = uri => new mongoose.mongo.MongoClient(uri, {serverSelectionTimeoutMS: 8000}),
  fsImpl = fs,
  spawnImpl = spawnSync,
  timeoutMs = 8000,
} = {}) {
  return {
    fsImpl,
    spawnImpl,
    async verifyTopology(target) {
      const client = createClient(target.uri);
      const managed = createManagedMongoClient(client, target, {timeoutMs});
      let primaryError;
      try {
        await managed.verify();
        managed.assertVerified();
      } catch (error) {
        primaryError = error;
        throw error;
      } finally {
        try {
          await managed.close();
        } catch (cleanupError) {
          if (!primaryError) throw cleanupError;
        }
      }
    },
  };
}

// Note: mongodump runs as a separate external process and opens its own connection
// independently of Node.js preflight. Network egress controls / IP allowlisting and a
// least-privilege backup DB user remain required alongside this preflight guard.
export async function runLiveBackup(
  args = process.argv.slice(2),
  env = process.env,
  dependencies = createLiveBackupDependencies(),
) {
  const {fsImpl, spawnImpl, verifyTopology} = dependencies;
  const exe = args[0], uri = env.MONGODB_URI || '';
  const target = resolveMongoTarget(env, uri);
  if (!exe || !fsImpl.existsSync(exe) || target.environment !== 'production' || target.database !== 'spacare_live' || env.VERCEL) {
    throw new Error('BLOCKED_BACKUP_TARGET');
  }
  if (!target.replicaSet) {
    throw new MongoTopologyError('TOPOLOGY_REPLICA_SET_REQUIRED');
  }
  await verifyTopology(target);

  let temporary;
  try {
    const folder = path.resolve('outputs/backups');
    fsImpl.mkdirSync(folder, {recursive: true});
    const archive = path.join(folder, `spacare_live-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID()}.archive.gz`);
    temporary = fsImpl.mkdtempSync(path.join(os.tmpdir(), 'spacare-backup-'));
    if (process.platform === 'win32') {
      const account = env.USERDOMAIN + '\\' + env.USERNAME;
      const acl = spawnImpl('icacls.exe', [temporary, '/inheritance:r', '/grant:r', account + ':(OI)(CI)F'], {stdio: 'ignore'});
      if (acl.status !== 0) throw new Error('BACKUP_ACL_FAILED');
    } else {
      fsImpl.chmodSync(temporary, 0o700);
    }
    const config = path.join(temporary, 'config.yml');
    fsImpl.writeFileSync(config, 'uri: ' + JSON.stringify(uri) + '\n', {flag: 'wx', mode: 0o600});
    console.log('Dang sao luu chi doc spacare_live. Khong nhap/sua du lieu trong luc nay.');
    // External binary runs independently of Node.js MongoClient; pass verified config file only.
    const result = spawnImpl(exe, ['--config', config, '--db', 'spacare_live', '--gzip', '--archive=' + archive], {stdio: 'ignore'});
    if (result.status !== 0) throw new Error('MONGODUMP_FAILED');
    const data = fsImpl.readFileSync(archive);
    if (data.length < 20 || data[0] !== 31 || data[1] !== 139) throw new Error('BACKUP_ARCHIVE_INVALID');
    const manifest = {
      database: 'spacare_live',
      createdAt: new Date().toISOString(),
      bytes: data.length,
      sha256: createHash('sha256').update(data).digest('hex'),
      preflightVerified: true,
      separateMongodumpConnection: true,
      restoreTested: false,
    };
    fsImpl.writeFileSync(archive + '.json', JSON.stringify(manifest, null, 2), {flag: 'wx'});
    console.log('Sao luu thanh cong:', archive);
    console.log('Da tao SHA256. Chua thu khoi phuc.');
    return {archive, manifest};
  } finally {
    if (temporary) fsImpl.rmSync(temporary, {recursive: true, force: true});
  }
}

if (process.argv[1] && path.resolve(fileURLToPath(import.meta.url)) === path.resolve(process.argv[1])) {
  runLiveBackup().catch(() => {
    console.error('Sao luu KHONG thanh cong. Khong dung file chua hoan tat. Kiem tra cong cu, ket noi, quyen va cau hinh spacare_live; khong gui URI/mat khau len chat.');
    process.exitCode = 1;
  });
}
