import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  INTEGRATION_ENV, IntegrationSafetyError, assertIntegrationEnvironment,
  assertConnectedServerIdentity, inspectIntegrationSchema,
} from '../tests/integration-safety.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
const composeFile = fileURLToPath(new URL('../compose.yaml', import.meta.url));
export const INTEGRATION_PROJECT = 'spacare-platform-spa-admin';
export const INTEGRATION_VOLUME = 'spacare-platform-spa-admin_platform_spa_admin_mongo';
const compose = ['compose', '--project-directory', root, '--file', composeFile, '--project-name', INTEGRATION_PROJECT];

// Validate the resolved Compose topology before starting anything or preparing indexes.
export function assertIntegrationCompose(raw: string) {
  let config;
  try { config = JSON.parse(raw); } catch { throw new Error('BLOCKED [COMPOSE_TARGET]: Không đọc được cấu hình Compose đã resolve.'); }
  const mongo = config?.services?.mongo, ports = mongo?.ports, mounts = mongo?.volumes;
  const volume = config?.volumes?.platform_spa_admin_mongo;
  if (config?.name !== INTEGRATION_PROJECT || ports?.length !== 1
    || ports[0].host_ip !== '127.0.0.1' || String(ports[0].published) !== '27019' || Number(ports[0].target) !== 27019
    || ports[0].protocol !== 'tcp' || !Array.isArray(mounts)
    || mounts.filter((mount: { target?: string }) => mount.target === '/data/db').length !== 1
    || !mounts.some((mount: { type?: string; source?: string; target?: string }) => mount.type === 'volume' && mount.source === 'platform_spa_admin_mongo' && mount.target === '/data/db')
    || volume?.name !== INTEGRATION_VOLUME || volume?.external)
    throw new Error('BLOCKED [COMPOSE_TARGET]: Chỉ dùng project/volume spa-admin riêng và loopback:27019; không dùng tài nguyên checkout gốc.');
}

type Command = { env: NodeJS.ProcessEnv; timeout: number; inherit?: boolean };
type CommandResult = { code: number; output: string };
type RunCommand = (command: string, args: string[], options: Command) => Promise<CommandResult>;
export type IntegrationMode = 'managed' | 'external-local';

export function parseIntegrationMode(args: string[]): IntegrationMode {
  if (args.length === 0) return 'managed';
  if (args.length === 1 && args[0] === '--mode=managed') return 'managed';
  if (args.length === 1 && args[0] === '--mode=external-local') return 'external-local';
  throw new Error('BLOCKED [INTEGRATION_MODE]: Chỉ chấp nhận --mode=managed hoặc --mode=external-local.');
}

const EXTERNAL_LOCAL_URI = 'mongodb://127.0.0.1:27019/spacare_test?replicaSet=rs0&directConnection=true';
type IntegrationTraceEvent = 'uri-exact-comparison' | 'uri-exact-match' | 'uri-parse' | 'environment-guard' | 'managed-docker' | 'prepare' | 'test-process';

function observe(trace: ((event: IntegrationTraceEvent) => unknown) | undefined, event: IntegrationTraceEvent) {
  try {
    const result = trace?.(event);
    if (result && (typeof result === 'object' || typeof result === 'function'))
      void Promise.resolve(result).catch(() => { /* Observation must never affect runner behavior. */ });
  } catch { /* Observation must never affect runner behavior. */ }
}

export function assertExternalLocalUri(raw: string, trace?: (event: IntegrationTraceEvent) => unknown) {
  observe(trace, 'uri-exact-comparison');
  if (raw !== EXTERNAL_LOCAL_URI)
    throw new Error('BLOCKED [EXTERNAL_LOCAL_URI]: URI phải khớp chính xác target external-local đã duyệt.');
  observe(trace, 'uri-exact-match');
  observe(trace, 'uri-parse');
  let uri: URL;
  try { uri = new URL(raw); } catch { throw new Error('BLOCKED [EXTERNAL_LOCAL_URI]: URI local không hợp lệ.'); }
  if (uri.protocol !== 'mongodb:' || uri.username || uri.password
    || uri.hostname !== '127.0.0.1' || uri.port !== '27019'
    || uri.pathname !== '/spacare_test' || uri.hash
    || [...uri.searchParams.entries()].length !== 2 || uri.searchParams.getAll('replicaSet').length !== 1
    || uri.searchParams.get('replicaSet') !== 'rs0'
    || uri.searchParams.getAll('directConnection').length !== 1
    || uri.searchParams.get('directConnection') !== 'true')
    throw new Error('BLOCKED [EXTERNAL_LOCAL_URI]: Chỉ chấp nhận 127.0.0.1:27019/spacare_test với replicaSet=rs0 và directConnection=true.');
  return raw;
}

/** No shell, env-file loading, teardown or volume deletion. */
export const runCommand: RunCommand = (command, args, options) => new Promise((resolve, reject) => {
  const child = spawn(command, args, { cwd: root, env: options.env, shell: false,
    stdio: options.inherit ? 'inherit' : ['ignore', 'pipe', 'pipe'], windowsHide: true,
    detached: process.platform !== 'win32' });
  let output = '', expired = false;
  child.stdout?.on('data', chunk => { output = (output + chunk).slice(-6000); });
  child.stderr?.on('data', chunk => { output = (output + chunk).slice(-6000); });
  const timer = setTimeout(() => {
    expired = true;
    // Docker Compose and node --test can have child processes holding the pipes open.
    if (child.pid && process.platform === 'win32') {
      const stop = spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
      stop.unref();
      stop.once('error', () => { child.kill(); });
      stop.once('close', code => { if (code !== 0) child.kill(); });
      // Restricted shells can deny/hang taskkill; the direct child must still terminate.
      setTimeout(() => { child.kill(); }, 500).unref();
    } else if (child.pid) {
      try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill(); }
    }
    reject(new Error('COMMAND_TIMEOUT'));
  }, options.timeout);
  child.once('error', error => { clearTimeout(timer); reject(error); });
  child.once('close', code => {
    clearTimeout(timer);
    if (expired) reject(new Error('COMMAND_TIMEOUT'));
    else resolve({ code: code ?? 1, output: output.trim() });
  });
});

export async function prepareIntegrationDatabase(env: NodeJS.ProcessEnv) {
  const target = assertIntegrationEnvironment(env);
  const { default: mongoose } = await import('mongoose');
  const deadline = Date.now() + 60_000;
  let ready = false;
  try {
    while (!ready && Date.now() < deadline) {
      try {
        await mongoose.connect(target.uri, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 2000, connectTimeoutMS: 2000 });
        await assertConnectedServerIdentity(mongoose.connection, target);
        ready = true;
      } catch (error) {
        await mongoose.disconnect();
        if (error instanceof IntegrationSafetyError) throw error;
        if (Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 1000));
      }
    }
    if (!ready) throw new Error('BLOCKED [MONGO_NOT_READY]: Không kết nối được MongoDB rs0 PRIMARY tại 127.0.0.1:27019 trong 60 giây. Kiểm tra container, cổng và quá trình bầu PRIMARY.');
    // No writes until the environment, connected host/database and rs0 primary are verified.
    const { allModels } = await import('../src/lib/models');
    try {
      for (const model of allModels) {
        await model.createCollection();
        await model.createIndexes();
      }
      await inspectIntegrationSchema(mongoose.connection, allModels);
    } catch (error) {
      if (error instanceof IntegrationSafetyError) throw error;
      throw new Error('BLOCKED [TEST_SCHEMA]: Không tạo được collections/indexes trong spacare_test. Có thể có index cũ xung đột, dữ liệu test trùng hoặc thiếu quyền; không tự xóa dữ liệu/index.');
    }
  } finally { await mongoose.disconnect(); }
}

type Dependencies = {
  env?: NodeJS.ProcessEnv;
  run?: RunCommand;
  prepare?: typeof prepareIntegrationDatabase;
  log?: (message: string) => void;
  /** Test seam. Any supplied URI still passes the exact canonical validator. */
  externalLocalUri?: string;
  /** Test-only observation hook; event names contain no environment or URI data. */
  trace?: (event: IntegrationTraceEvent) => unknown;
};

export async function runIntegration({ env: inherited = process.env, run = runCommand, prepare = prepareIntegrationDatabase, log = console.log, mode = 'managed', externalLocalUri = EXTERNAL_LOCAL_URI, trace }: Dependencies & { mode?: IntegrationMode } = {}) {
  const notify = (event: IntegrationTraceEvent) => observe(trace, event);
  const env: NodeJS.ProcessEnv = { ...inherited, ...INTEGRATION_ENV };
  // A parent process cannot inject env-file/preload flags into the test child.
  delete env.NODE_OPTIONS;
  delete env.NODE_PATH;
  delete env.TSX_TSCONFIG_PATH;
  if (mode === 'external-local') env.MONGODB_URI = assertExternalLocalUri(externalLocalUri, notify);
  notify('environment-guard');
  assertIntegrationEnvironment(env); // Hosted/CI guards remain enforced, not cleared.

  async function check(command: string, args: string[], code: string, hint: string, timeout = 30_000) {
    let result: CommandResult;
    try { result = await run(command, args, { env, timeout }); }
    catch (error) {
      const reason = (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'không tìm thấy lệnh' : (error as Error).message === 'COMMAND_TIMEOUT' ? 'quá thời gian chờ' : 'không chạy được tiến trình';
      throw new Error(`BLOCKED [${code}]: ${hint} (${reason}).`);
    }
    if (result.code !== 0) throw new Error(`BLOCKED [${code}]: ${hint}\n${result.output}`);
    return result.output;
  }

  if (mode === 'managed') {
    notify('managed-docker');
    log('Kiểm tra Docker CLI, daemon và Docker Compose…');
    await check('docker', ['--version'], 'DOCKER_CLI', 'Cần cài Docker và thêm docker vào PATH');
    // Avoid starting a remote daemon while testing a different server on local loopback.
    const endpoint = !inherited.DOCKER_CONTEXT && inherited.DOCKER_HOST || (await check('docker', ['context', 'inspect', ...(inherited.DOCKER_CONTEXT ? [inherited.DOCKER_CONTEXT] : []), '--format', '{{.Endpoints.docker.Host}}'], 'DOCKER_CONTEXT', 'Không đọc được Docker context hiện tại'));
    if (!/^(?:npipe:\/\/|unix:\/\/|tcp:\/\/(?:127\.0\.0\.1|localhost):\d+$)/.test(endpoint))
      throw new Error('BLOCKED [DOCKER_CONTEXT]: Chỉ dùng Docker daemon local (npipe/unix/loopback), không dùng context remote.');
    await check('docker', ['info', '--format', '{{.ServerVersion}}'], 'DOCKER_DAEMON', 'Docker daemon chưa sẵn sàng; mở Docker Desktop hoặc khởi động Docker Engine');
    await check('docker', ['compose', 'version'], 'DOCKER_COMPOSE', 'Cần Docker Compose v2 hỗ trợ up --wait');
    const config = await check('docker', [...compose, 'config', '--format', 'json'], 'COMPOSE_CONFIG', 'Không resolve được cấu hình Compose riêng của spa-admin');
    assertIntegrationCompose(config);
    log('Khởi động MongoDB từ compose.yaml và đợi healthcheck…');
    await check('docker', [...compose, 'up', '--detach', '--wait', '--wait-timeout', '90', 'mongo'], 'MONGO_START', 'Không khởi động được MongoDB test; kiểm tra image mongo:8.0, cổng 27019 và container cùng project', 180_000);
    log('Khởi tạo/kiểm tra replica set rs0…');
    await check('docker', [...compose, 'run', '--rm', '--no-deps', 'mongo-init'], 'RS_INIT', 'Không khởi tạo/kiểm tra được rs0; giữ nguyên volume để kiểm tra', 60_000);
  } else if (mode === 'external-local') {
    log('Dùng MongoDB local đã có; Docker/Compose và khởi tạo replica set bị tắt trong chế độ này…');
  } else {
    throw new Error('BLOCKED [INTEGRATION_MODE]: Chế độ integration không hợp lệ.');
  }
  log('Đợi PRIMARY, xác minh spacare_test và chuẩn bị collections/indexes test…');
  notify('prepare');
  await prepare(env);
  log('Chạy integration tests trên spacare_test…');
  notify('test-process');
  let result: CommandResult;
  try {
    result = await run(process.execPath, ['--import', 'tsx', '--test', 'tests/integration.test.ts'], { env, timeout: 600_000, inherit: true });
  } catch (error) {
    const reason = (error as Error).message === 'COMMAND_TIMEOUT' ? 'quá thời gian 10 phút' : 'không khởi chạy được tiến trình test';
    throw new Error(`FAILED [INTEGRATION_PROCESS]: ${reason}; không ghi nhận test đạt. MongoDB và volume được giữ nguyên.`);
  }
  if (result.code !== 0) log('Integration tests thất bại; không ghi nhận đạt. MongoDB và volume được giữ nguyên.');
  return result.code;
}
