import { z } from 'zod';
import { ensure } from './rules.ts';
export const performerList = z.array(z.string().regex(/^[a-f\d]{24}$/i)).min(1).max(20)
  .refine(ids=>new Set(ids.map(id=>id.toLowerCase())).size===ids.length,'Không chọn trùng kỹ thuật viên.');

export function orderedPerformerIds(line: {performerId?:unknown;performerIds?:unknown[]}) {
  const ids = (line.performerIds?.length ? line.performerIds : line.performerId ? [line.performerId] : []).map(id=>String(id).toLowerCase());
  ensure(!line.performerId || !ids.length || String(line.performerId).toLowerCase()===ids[0], 'Kỹ thuật viên chính phải là người được chọn đầu tiên.');
  return ids;
}
