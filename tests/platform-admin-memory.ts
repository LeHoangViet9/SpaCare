// Model doubles only. Mongo transaction/race evidence remains in integration tests.
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { allModels } from '../src/lib/models';
export function platformMemory() {
  let state: Record<string, any[]> = Object.fromEntries(allModels.map(model => [model.modelName, []]));
  const clone = <T>(value: T): T => structuredClone(value);
  const equal = (a: any, b: any) => a instanceof Date || b instanceof Date ? +new Date(a) === +new Date(b) : String(a) === String(b);
  const match = (row: any, filter: any): boolean => Object.entries(filter).every(([key, value]: any) => {
    if (key === '$or') return value.some((part: any) => match(row, part));
    if (key === '$and') return value.every((part: any) => match(row, part));
    if (value && typeof value === 'object' && !(value instanceof Date) && !(value instanceof mongoose.Types.ObjectId))
      return Object.entries(value).every(([op, val]: any) => op === '$ne' ? !equal(row[key], val) : op === '$in' ? val.some((v: any) => equal(row[key], v)) : op === '$gt' ? row[key] > val : op === '$lte' ? row[key] <= val : op === '$lt' ? row[key] < val : false);
    return equal(row[key], value);
  });
  const document = (name: string, row: any): any => row && Object.assign(clone(row), {
    async save(options: any) {
      assert.ok(options.session);
      const { save, ...values } = this as any;
      if (options.timestamps !== false) values.updatedAt = new Date();
      state[name][state[name].findIndex(item => equal(item._id, values._id))] = clone(values);
    },
  });
  const query = (name: string, value: any): any => {
    let selected = '';
    const result = () => {
      const clean = (row: any) => { const doc = document(name, row); if (doc && name === 'PlatformRequest' && !selected.includes('+credentialHash')) delete doc.credentialHash; return doc; };
      return Array.isArray(value) ? value.map(clean) : value && typeof value === 'object' ? clean(value) : value;
    };
    const chain = { select(fields: string) { selected = fields; return chain; }, session() { return chain; }, sort() { return chain; }, limit() { return chain; }, skip() { return chain; },
      lean: async () => clone(value), then: (resolve: any, reject: any) => Promise.resolve().then(result).then(resolve, reject) };
    return chain;
  };
  const apply = (row: any, update: any) => { Object.assign(row, clone(update.$set || (Object.keys(update).some(key => key.charCodeAt(0) === 36) ? {} : update))); for (const [key, value] of Object.entries(update.$inc || {})) row[key] = (row[key] || 0) + Number(value); };
  for (const model of allModels) {
    const name = model.modelName;
    (model.collection as any).listIndexes = () => ({ toArray: async () => model.schema.indexes().map(([key, options]) => ({ key, ...options })) });
    (model as any).findOne = (filter: any) => query(name, state[name].find(row => match(row, filter)) || null);
    (model as any).exists = (filter: any) => query(name, state[name].find(row => match(row, filter)) ? { _id: 'present' } : null);
    (model as any).find = (filter: any) => query(name, state[name].filter(row => match(row, filter)));
    (model as any).findOneAndUpdate = (filter: any, update: any) => { const row = state[name].find(row => match(row, filter)); if (row) apply(row, update); return query(name, row || null); };
    for (const method of ['updateOne', 'updateMany']) (model as any)[method] = (filter: any, update: any) => { const rows = state[name].filter(row => match(row, filter)); for (const row of method === 'updateOne' ? rows.slice(0, 1) : rows) apply(row, update); return query(name, { modifiedCount: rows.length }); };
    (model as any).deleteMany = (filter: any) => { state[name] = state[name].filter(row => !match(row, filter)); return query(name, { acknowledged: true }); };
    (model as any).create = async (values: any[], options: any) => {
      assert.ok(options?.session);
      const docs = [];
      for (const value of values) { const doc = new model({ createdAt: new Date(), updatedAt: new Date(), ...value }); await doc.validate(); const row = clone(JSON.parse(JSON.stringify(doc.toObject()))); for (const key of ['createdAt', 'updatedAt', 'startAt', 'expiresAt', 'nextAttemptAt']) if (row[key]) row[key] = new Date(row[key]); state[name].push(row); docs.push(document(name, row)); }
      return docs;
    };
  }
  (mongoose.connection as any).transaction = async (fn: any) => { const before = clone(state); try { return await fn({ fixture: true }); } catch (error) { state = before; throw error; } };
  return { rows: (name: string) => state[name], seed: (name: string, rows: any[]) => { state[name].push(...clone(rows)); } };
}
