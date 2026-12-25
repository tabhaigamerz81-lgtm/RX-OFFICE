import {
  collection as firestoreCollection,
  doc,
  getDocsFromServer,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  Timestamp,
  where,
  type Firestore,
  type Transaction,
} from 'firebase/firestore';
import { collectionPath } from '@/lib/firebase/paths';
import type { CollectionName, ServerTime } from '@/types/records';
import { SERVER_TIMESTAMP, pushInTransaction, type TxStore, type PushInput, type PushOutcome } from './pushCore';
import type { PullFilter, RemoteStore, RemoteDoc } from './remote';
import { serverTimeFromTimestamp } from './serverTime';

/** The Firestore Timestamp for an exact server time. Built from seconds and nanoseconds, so nothing is rounded. */
export function toFirestoreTimestamp(at: ServerTime): Timestamp {
  return new Timestamp(at.seconds, at.nanos);
}

/** Firestore implementation of RemoteStore. Every push runs inside a Firestore transaction. */
export function createFirestoreRemote(db: Firestore, uid: string): RemoteStore {
  const ref = (collection: CollectionName, docId: string) => doc(db, collectionPath(uid, collection), docId);

  const txStore = (tx: Transaction): TxStore => ({
    async read(collection, docId) {
      const snapshot = await tx.get(ref(collection, docId));
      if (!snapshot.exists()) return null;
      const data = snapshot.data();
      return { version: Number(data.version ?? 0), data };
    },
    write(collection, docId, data) {
      const payload: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(data)) {
        payload[key] = value === SERVER_TIMESTAMP ? serverTimestamp() : value;
      }
      tx.set(ref(collection, docId), payload);
    },
  });

  return {
    async pullCollection(collection: CollectionName, filter: PullFilter): Promise<RemoteDoc[]> {
      const base = firestoreCollection(db, collectionPath(uid, collection));
      // Range filters on updatedAt need orderBy on the same field. A single-field index covers this.
      const pullQuery =
        filter.kind === 'all'
          ? base
          : query(
              base,
              where('updatedAt', filter.kind === 'after' ? '>' : '>=', toFirestoreTimestamp(filter.at)),
              orderBy('updatedAt'),
            );
      // Server-only read: a cached result could be incomplete, and the cursor would then skip documents.
      const snapshot = await getDocsFromServer(pullQuery);
      return snapshot.docs.map((document) => {
        const data = document.data();
        return {
          id: document.id,
          version: Number(data.version ?? 0),
          updatedAt: serverTimeFromTimestamp(data.updatedAt),
          data,
        };
      });
    },
    push(input: PushInput): Promise<PushOutcome> {
      return runTransaction(db, (tx) => pushInTransaction(txStore(tx), input));
    },
  };
}
