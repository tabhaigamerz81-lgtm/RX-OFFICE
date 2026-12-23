import type { CollectionName } from '@/types/records';
import type { CloudDoc, PushInput, PushOutcome } from './pushCore';

export interface RemoteDoc extends CloudDoc {
  id: string;
}

/** The cloud side of sync. Implemented by Firestore; tests use an in-memory version of the same logic. */
export interface RemoteStore {
  pullCollection(collection: CollectionName): Promise<RemoteDoc[]>;
  push(input: PushInput): Promise<PushOutcome>;
}
