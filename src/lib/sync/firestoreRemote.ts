import {
  collection as firestoreCollection,
  doc,
  getDocs,
  runTransaction,
  serverTimestamp,
  type Firestore,
  type Transaction,
} from 'firebase/firestore';
import { collectionPath } from '@/lib/firebase/paths';
import type { CollectionName } from '@/types/records';
import { SERVER_TIMESTAMP, pushInTransaction, type TxStore, type PushInput, type PushOutcome } from './pushCore';
import type { RemoteStore, RemoteDoc } from './remote';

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
    async pullCollection(collection: CollectionName): Promise<RemoteDoc[]> {
      const snapshot = await getDocs(firestoreCollection(db, collectionPath(uid, collection)));
      return snapshot.docs.map((document) => {
        const data = document.data();
        return { id: document.id, version: Number(data.version ?? 0), data };
      });
    },
    push(input: PushInput): Promise<PushOutcome> {
      return runTransaction(db, (tx) => pushInTransaction(txStore(tx), input));
    },
  };
}
