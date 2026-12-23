import { create } from 'zustand';
import { RxOfficeDatabase } from './db/database';
import { getFirebase } from './firebase/client';
import { createFirestoreRemote } from './sync/firestoreRemote';
import { SyncEngine } from './sync/engine';
import { useSyncStatus } from './sync/syncStatusStore';

export interface Session {
  uid: string;
  db: RxOfficeDatabase;
  engine: SyncEngine;
}

/** Publishes only the active uid, so hooks can re-subscribe when the account changes. */
export const useSessionStore = create<{ uid: string | null }>(() => ({ uid: null }));

let active: Session | null = null;

/** Opens the local database and starts sync for a user. Idempotent for the same uid. */
export function startSession(uid: string): Session {
  if (active?.uid === uid) return active;
  stopSession();
  const db = new RxOfficeDatabase(uid);
  const engine = new SyncEngine({ db, remote: createFirestoreRemote(getFirebase().db, uid) });
  active = { uid, db, engine };
  useSessionStore.setState({ uid });
  engine.start();
  return active;
}

/** Stops sync and closes the local database. Unsynced changes stay in IndexedDB for the next sign-in. */
export function stopSession(): void {
  if (!active) return;
  const previous = active;
  active = null;
  previous.engine.stop();
  previous.db.close();
  useSessionStore.setState({ uid: null });
  useSyncStatus.getState().reset();
}

export function currentSession(): Session | null {
  return active;
}

export function requireSession(): Session {
  if (!active) throw new Error('No signed-in session');
  return active;
}
