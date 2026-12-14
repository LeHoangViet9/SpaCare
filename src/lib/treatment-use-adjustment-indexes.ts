import { TreatmentUseAdjustment } from './models';
import { DomainError } from './rules';

export const TREATMENT_USE_ADJUSTMENT_INDEX_NAME = 'treatment_use_adjustment_once';
export const TREATMENT_USE_ADJUSTMENT_INDEX_KEY = { spaId: 1, treatmentUseId: 1 } as const;

export type TreatmentUseAdjustmentIndex = {
  name?: string;
  key?: Record<string, unknown>;
  unique?: boolean;
  sparse?: boolean;
  partialFilterExpression?: unknown;
};

function sameOrderedKey(left: Record<string, unknown> | undefined, right: Record<string, unknown>) {
  if (!left) return false;
  const leftEntries = Object.entries(left);
  const rightEntries = Object.entries(right);
  return leftEntries.length === rightEntries.length
    && leftEntries.every(([key, value], index) => key === rightEntries[index][0] && value === rightEntries[index][1]);
}

export function hasTreatmentUseAdjustmentUniqueIndex(indexes: readonly TreatmentUseAdjustmentIndex[]) {
  const byName = indexes.filter(index => index.name === TREATMENT_USE_ADJUSTMENT_INDEX_NAME);
  const byKey = indexes.filter(index => sameOrderedKey(index.key, TREATMENT_USE_ADJUSTMENT_INDEX_KEY));
  return byName.length === 1
    && byKey.length === 1
    && sameOrderedKey(byName[0].key, TREATMENT_USE_ADJUSTMENT_INDEX_KEY)
    && byName[0].unique === true
    && byName[0].sparse !== true
    && byName[0].partialFilterExpression === undefined;
}

const notReady = () => new DomainError('Index bảo vệ hoàn lượt TreatmentUse chưa sẵn sàng; thao tác bị từ chối.', 503);

export async function assertTreatmentUseAdjustmentIndexReady(
  readIndexes: () => Promise<TreatmentUseAdjustmentIndex[]> = async () =>
    TreatmentUseAdjustment.collection.listIndexes().toArray() as Promise<TreatmentUseAdjustmentIndex[]>,
) {
  let indexes: TreatmentUseAdjustmentIndex[];
  try {
    indexes = await readIndexes();
  } catch {
    throw notReady();
  }
  if (!hasTreatmentUseAdjustmentUniqueIndex(indexes)) throw notReady();
}
