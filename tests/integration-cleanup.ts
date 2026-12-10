type CleanupModel = {
  schema: { path(name: string): unknown };
  deleteMany(filter: unknown): Promise<unknown>;
};

type CleanupBucket = {
  find(filter: unknown): { toArray(): Promise<Array<{ _id: unknown }>> };
  delete(id: unknown): Promise<unknown>;
};

export async function finalizeIntegrationRun(args: {
  hasPrimaryError: boolean;
  primaryError?: unknown;
  cleanup(): Promise<void>;
  disconnect(): Promise<unknown>;
}) {
  const secondaryErrors: unknown[] = [];
  try { await args.cleanup(); }
  catch (error) { secondaryErrors.push(error); }
  try { await args.disconnect(); }
  catch (error) { secondaryErrors.push(error); }

  if (args.hasPrimaryError) {
    if (secondaryErrors.length) throw new AggregateError([args.primaryError, ...secondaryErrors], 'Integration run failed; cleanup/disconnect also reported errors.', { cause: args.primaryError });
    throw args.primaryError;
  }
  if (secondaryErrors.length) throw new AggregateError(secondaryErrors, 'Integration cleanup/disconnect reported errors.');
}

export async function cleanupIntegrationFixtures(args: {
  spaIds: readonly unknown[];
  models: readonly CleanupModel[];
  Spa: { deleteMany(filter: unknown): Promise<unknown> };
  imageBucket?: CleanupBucket | (() => CleanupBucket);
}) {
  const spaIds = [...new Map(args.spaIds.filter(id => String(id)).map(id => [String(id), id])).values()];
  const spaIdStrings = spaIds.map(String);
  const errors: unknown[] = [];

  if (spaIds.length) {
      if (args.imageBucket) {
        try {
          const bucket = typeof args.imageBucket === 'function' ? args.imageBucket() : args.imageBucket;
          const images = await bucket.find({ 'metadata.spaId': { $in: spaIdStrings } }).toArray();
          for (const image of images) {
            try { await bucket.delete(image._id); }
            catch (error) { errors.push(error); }
          }
        } catch (error) { errors.push(error); }
      }

      for (const model of args.models) {
        let tenantScoped = false;
        try { tenantScoped = !!model.schema.path('spaId'); }
        catch (error) { errors.push(error); continue; }
        if (!tenantScoped) continue;
        try { await model.deleteMany({ spaId: { $in: spaIds } }); }
        catch (error) { errors.push(error); }
      }

      try { await args.Spa.deleteMany({ _id: { $in: spaIds } }); }
      catch (error) { errors.push(error); }
  }
  if (errors.length) throw new AggregateError(errors, 'Integration fixture cleanup had one or more failures.');
}
