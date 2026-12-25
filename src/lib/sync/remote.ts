import type { CollectionName, ServerTime } from '@/types/records';
import type { CloudDoc, PushInput, PushOutcome } from './pushCore';

export interface RemoteDoc extends CloudDoc {
  id: string;
  /** The server-set updatedAt, exact to the nanosecond. Null if the document has none. */
  updatedAt: ServerTime | null;
}

/**
 * Which documents a pull asks for.
 * - all: every document in the collection (first sync of a collection).
 * - after: documents updated strictly after `at` (the normal incremental pull).
 * - atOrAfter: documents updated at or after `at` (the lookback safety pass).
 */
export type PullFilter =
  | { kind: 'all' }
  | { kind: 'after'; at: ServerTime }
  | { kind: 'atOrAfter'; at: ServerTime };

/** The cloud side of sync. Implemented by Firestore; tests use an in-memory version of the same logic. */
export interface RemoteStore {
  pullCollection(collection: CollectionName, filter: PullFilter): Promise<RemoteDoc[]>;
  push(input: PushInput): Promise<PushOutcome>;
}
