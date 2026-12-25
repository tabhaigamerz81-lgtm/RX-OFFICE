import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { deleteApp, initializeApp, type FirebaseApp } from 'firebase/app';
import { connectFirestoreEmulator, getFirestore, terminate, type Firestore } from 'firebase/firestore';
import { initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { createFirestoreRemote } from '@/lib/sync/firestoreRemote';
import type { NoteRecord } from '@/types/records';

// The app's own Firestore writer (createFirestoreRemote) run against the PRODUCTION rules in firestore.rules.
// firestore.rules.test.ts checks hand-built documents; this file checks the documents the app actually writes.
// Needs the Firestore emulator: run with `npm run test:rules`.
const PROJECT_ID = 'demo-rx-office';
// Emulator tests must never address a real project. A "demo-" project exists only in the emulator.
if (!PROJECT_ID.startsWith('demo-')) throw new Error(`refusing to run emulator tests against ${PROJECT_ID}`);
const WRITTEN_AT = '2026-12-23T03:30:00.000Z';

let env: RulesTestEnvironment;
const apps: FirebaseApp[] = [];
const databases: Firestore[] = [];

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { rules: readFileSync(resolve(process.cwd(), 'firestore.rules'), 'utf8') },
  });
});

afterAll(async () => {
  for (const db of databases) await terminate(db);
  for (const app of apps) await deleteApp(app);
  await env.cleanup();
});

beforeEach(async () => {
  await env.clearFirestore();
});

/**
 * A modular Firestore connected to the emulator. Pass a uid to sign in as that user (the emulator's mock token
 * matches what rules-unit-testing sends), or null to stay signed out. Modular instances keep the types of the
 * production code path exact, and this file does not depend on the compat SDK.
 */
function connect(uid: string | null): Firestore {
  const emulator = process.env.FIRESTORE_EMULATOR_HOST;
  if (!emulator) throw new Error('FIRESTORE_EMULATOR_HOST is not set; run this with `npm run test:rules`.');
  const [host, port] = emulator.split(':');
  const app = initializeApp({ projectId: PROJECT_ID }, `app-remote-${uid ?? 'signed-out'}-${crypto.randomUUID()}`);
  apps.push(app);
  const db = getFirestore(app);
  databases.push(db);
  connectFirestoreEmulator(
    db,
    host ?? '127.0.0.1',
    Number(port ?? 8080),
    uid ? { mockUserToken: { sub: uid, user_id: uid } } : undefined,
  );
  return db;
}

function note(
  uid: string,
  id: string,
  version: number,
  serverVersion: number,
  overrides: Partial<NoteRecord> = {},
): NoteRecord {
  return {
    id,
    ownerId: uid,
    createdAt: WRITTEN_AT,
    updatedAt: WRITTEN_AT,
    version,
    deletedAt: null,
    serverVersion,
    title: 'Note',
    body: '',
    pinned: false,
    ...overrides,
  };
}

describe('the app’s own writes under the production rules', () => {
  it('accepts create, edit and soft delete from the signed-in owner', async () => {
    const uid = 'alice';
    const remote = createFirestoreRemote(connect(uid), uid);

    const created = await remote.push({ collection: 'notes', docId: 'n1', record: note(uid, 'n1', 1, 0) });
    const edited = await remote.push({
      collection: 'notes',
      docId: 'n1',
      record: note(uid, 'n1', 2, 1, { title: 'Edited' }),
    });
    const deleted = await remote.push({
      collection: 'notes',
      docId: 'n1',
      record: note(uid, 'n1', 3, 2, { deletedAt: WRITTEN_AT }),
    });
    expect(created).toMatchObject({ status: 'applied' });
    expect(edited).toMatchObject({ status: 'applied' });
    expect(deleted).toMatchObject({ status: 'applied' });

    const pulled = await remote.pullCollection('notes', { kind: 'all' });
    expect(pulled).toHaveLength(1);
    expect(pulled[0]).toMatchObject({ id: 'n1', version: 3 });
    expect(pulled[0]?.data.deletedAt).not.toBeNull();
  });

  it('refuses the app’s writes into another user’s path, and refuses reads of it', async () => {
    const mallory = createFirestoreRemote(connect('mallory'), 'alice');

    await expect(
      mallory.push({ collection: 'notes', docId: 'n1', record: note('alice', 'n1', 1, 0) }),
    ).rejects.toThrow();
    await expect(mallory.pullCollection('notes', { kind: 'all' })).rejects.toThrow();
  });

  it('refuses the app’s writes when no one is signed in', async () => {
    const anonymous = createFirestoreRemote(connect(null), 'alice');

    await expect(
      anonymous.push({ collection: 'notes', docId: 'n1', record: note('alice', 'n1', 1, 0) }),
    ).rejects.toThrow();
  });
});
