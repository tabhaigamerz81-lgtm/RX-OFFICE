import { parseRecord } from '@/types/schemas';
import type { AnyRecord, CollectionName } from '@/types/records';
import type { CloudDoc } from './pushCore';

/** Turns Firestore Timestamp-like values (anything with toDate()) into ISO strings. */
export function toIsoValue(value: unknown): unknown {
  if (value && typeof value === 'object' && 'toDate' in value && typeof value.toDate === 'function') {
    return (value as { toDate: () => Date }).toDate().toISOString();
  }
  return value;
}

/** Converts a cloud document into a validated local record. Throws if the data is malformed. */
export function fromCloudDoc(collection: CollectionName, docId: string, cloud: CloudDoc): AnyRecord {
  const fields: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(cloud.data)) {
    fields[key] = toIsoValue(value);
  }
  return parseRecord(collection, {
    ...fields,
    id: docId,
    version: cloud.version,
    serverVersion: cloud.version,
  });
}
