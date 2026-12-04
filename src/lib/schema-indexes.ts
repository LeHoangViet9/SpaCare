import type { Model } from 'mongoose';

type IndexInfo = {
  key?: Record<string, unknown>;
  name?: string;
  unique?: boolean;
  sparse?: boolean;
  expireAfterSeconds?: number;
  partialFilterExpression?: unknown;
  collation?: unknown;
};

type SchemaIndex = [Record<string, 1 | -1>, Record<string, unknown>?];

export class SchemaIndexError extends Error {
  constructor() {
    super('Required database indexes are missing or conflict with existing indexes.');
    this.name = 'SchemaIndexError';
  }
}

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map(key => `${JSON.stringify(key)}:${stable(record[key])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'undefined';
}

function sameKey(left: unknown, right: unknown) {
  return stable(left) === stable(right);
}

function matchingOptions(actual: IndexInfo, expected: Record<string, unknown>) {
  return Boolean(actual.unique) === Boolean(expected.unique)
    && Boolean(actual.sparse) === Boolean(expected.sparse)
    && actual.expireAfterSeconds === expected.expireAfterSeconds
    && stable(actual.partialFilterExpression) === stable(expected.partialFilterExpression)
    && stable(actual.collation) === stable(expected.collation);
}

function defaultName(keys: Record<string, unknown>) {
  return Object.entries(keys).map(([key, value]) => `${key}_${String(value)}`).join('_');
}

async function listIndexes(model: Model<any>): Promise<IndexInfo[]> {
  try {
    return await model.collection.listIndexes().toArray() as IndexInfo[];
  } catch (error) {
    const value = error as { code?: number; codeName?: string } | null;
    if (value?.code === 26 || value?.codeName === 'NamespaceNotFound') return [];
    throw new SchemaIndexError();
  }
}

function requiredIndexes(model: Model<any>): SchemaIndex[] {
  return model.schema.indexes() as SchemaIndex[];
}

export async function assertSchemaIndexes(model: Model<any>) {
  const actual = await listIndexes(model);
  for (const [keys, options = {}] of requiredIndexes(model)) {
    const sameKeyIndexes = actual.filter(index => sameKey(index.key, keys));
    if (sameKeyIndexes.length !== 1 || !matchingOptions(sameKeyIndexes[0], options)) {
      throw new SchemaIndexError();
    }
  }
}

export async function ensureSchemaIndexes(model: Model<any>) {
  const actual = await listIndexes(model);
  for (const [keys, options = {}] of requiredIndexes(model)) {
    const sameKeyIndexes = actual.filter(index => sameKey(index.key, keys));
    if (sameKeyIndexes.length > 1) throw new SchemaIndexError();
    if (sameKeyIndexes.length === 1) {
      if (!matchingOptions(sameKeyIndexes[0], options)) throw new SchemaIndexError();
      continue;
    }

    const name = typeof options.name === 'string' ? options.name : defaultName(keys);
    if (actual.some(index => index.name === name)) throw new SchemaIndexError();
    try {
      await model.collection.createIndex(keys, options);
    } catch {
      throw new SchemaIndexError();
    }
    actual.push({ key: keys, name, ...options } as IndexInfo);
  }
}
