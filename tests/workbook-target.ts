import mongoose from 'mongoose';
import type { Connection } from 'mongoose';
import { assertConnectedMongoTarget, resolveMongoTarget } from '../src/lib/mongo-target.js';

const WORKBOOK_DATABASE = 'spacare_test';

type MongoTarget = ReturnType<typeof resolveMongoTarget>;
type WorkbookClient = { connection: Connection };
type WorkbookDependencies = {
  connect(uri: string, options: { autoIndex: false; serverSelectionTimeoutMS: number }): Promise<WorkbookClient>;
  disconnect(): Promise<unknown>;
  verify(connection: Connection, target: MongoTarget): void;
};

const defaultDependencies: WorkbookDependencies = {
  connect: (uri, options) => mongoose.connect(uri, options),
  disconnect: () => mongoose.disconnect(),
  verify: assertConnectedMongoTarget,
};

export function resolveWorkbookTarget(env: NodeJS.ProcessEnv = process.env): MongoTarget {
  const target = resolveMongoTarget(env);
  if (target.environment !== 'test' || target.database !== WORKBOOK_DATABASE || target.protocol !== 'mongodb:') {
    throw new Error('Workbook fixtures require an authorized direct spacare_test target.');
  }
  return target;
}

export async function connectWorkbookDatabase(
  env: NodeJS.ProcessEnv = process.env,
  dependencies: WorkbookDependencies = defaultDependencies,
): Promise<WorkbookClient> {
  const target = resolveWorkbookTarget(env);
  let client: WorkbookClient;
  try {
    client = await dependencies.connect(target.uri, { autoIndex: false, serverSelectionTimeoutMS: 5000 });
  } catch {
    throw new Error('Workbook MongoDB connection failed for the authorized test target.');
  }

  try {
    dependencies.verify(client.connection, target);
  } catch {
    await dependencies.disconnect();
    throw new Error('Workbook MongoDB connection did not match the authorized test target.');
  }
  return client;
}
