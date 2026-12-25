import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { deleteApp, initializeApp, type FirebaseApp } from 'firebase/app';
import { connectFirestoreEmulator, getFirestore, terminate, type Firestore } from 'firebase/firestore';
import { initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { nextCursor } from '@/lib/sync/cursor';
import { createFirestoreRemote } from '@/lib/sync/firestoreRemote';
import { SERVER_TIME_START } from '@/lib/sync/serverTime';
import type { NoteRecord } from '@/types/records';

// Needs the Firestore emulator: run with `npm run test:rules`.
// This checks the real updatedAt range queries and the soft-delete path, which the in-memory test
// double only imitates. It loads open rules on purpose: it needs no sign-in, and the production rules
// have their own suite in firestore.rules.test.ts.
const PROJECT_ID = 'demo-rx-office';
const WRITTEN_AT = '2026-12-23T03:30:00.000Z';
const OPEN_RULES = `rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /{document=**} {
      allow read, write: if true;
    }
  }
}`;

let testEnv: RulesTestEnvironment;
let app: FirebaseApp;
let db: Firestore;

beforeAll(async () => {
  const emulator = process.env.FIRESTORE_EMULATOR_HOST;
  if (!emulator) throw new Error('FIRESTORE_EMULATOR_HOST is not set; run this with `npm run test:rules`.');
  const [host, port] = emulator.split(':');
  testEnv = await initializeTestEnvironment({ projectId: PROJECT_ID, firestore: { rules: OPEN_RULES } });
  app = initializeApp({ projectId: PROJECT_ID }, 'incremental-sync-emulator-test');
  db = getFirestore(app);
  connectFirestoreEmulator(db, host ?? '127.0.0.1', Number(port ?? 8080));
});

afterAll(async () => {
  await testEnv.clearFirestore();
  await terminate(db);
  await deleteApp(app);
  await testEnv.cleanup();
});

function note(uid: string, id: string, version: number, overrides: Partial<NoteRecord> = {}): NoteRecord {
  return {
    id,
    ownerId: uid,
    createdAt: WRITTEN_AT,
    updatedAt: WRITTEN_AT,
    version,
    deletedAt: null,
    serverVersion: version - 1,
    title: 'Note',
    body: '',
    pinned: false,
    ...overrides,
  };
}

describe('incremental pulls against the Firestore emulator', () => {
  it('returns only documents changed after the cursor, and finds soft deletes as updates', async () => {
    const uid = 'incremental-user-1';
    const remote = createFirestoreRemote(db, uid);

    await remote.push({ collection: 'notes', docId: 'n1', record: note(uid, 'n1', 1, { title: 'One', serverVersion: 0 }) });
    await remote.push({ collection: 'notes', docId: 'n2', record: note(uid, 'n2', 1, { title: 'Two', serverVersion: 0 }) });

    const everything = await remote.pullCollection('notes', { kind: 'all' });
    expect(everything.map((doc) => doc.id).sort()).toEqual(['n1', 'n2']);
    expect(everything.every((doc) => doc.updatedAt !== null)).toBe(true);
    // The cursor keeps the server's exact nanoseconds, so the newest document is not returned again.
    const cursor = nextCursor(SERVER_TIME_START, everything);

    // Nothing has changed since the cursor, so an incremental pull returns no documents.
    expect(await remote.pullCollection('notes', { kind: 'after', at: cursor })).toEqual([]);

    await remote.push({
      collection: 'notes',
      docId: 'n1',
      record: note(uid, 'n1', 2, { title: 'One, edited', serverVersion: 1 }),
    });
    const edited = await remote.pullCollection('notes', { kind: 'after', at: cursor });
    expect(edited.map((doc) => doc.id)).toEqual(['n1']);
    expect(edited[0]?.version).toBe(2);

    // A soft delete is an update that sets deletedAt, so the same incremental query returns it.
    const cursorAfterEdit = nextCursor(cursor, edited);
    await remote.push({
      collection: 'notes',
      docId: 'n2',
      record: note(uid, 'n2', 2, { deletedAt: WRITTEN_AT, serverVersion: 1 }),
    });
    const deleted = await remote.pullCollection('notes', { kind: 'after', at: cursorAfterEdit });
    expect(deleted.map((doc) => doc.id)).toEqual(['n2']);
    expect(deleted[0]?.data.deletedAt).not.toBeNull();

    // The lookback query includes documents exactly at the boundary, down to the nanosecond.
    const boundary = deleted[0]!.updatedAt!;
    const atBoundary = await remote.pullCollection('notes', { kind: 'atOrAfter', at: boundary });
    expect(atBoundary.map((doc) => doc.id)).toContain('n2');
  });
});
