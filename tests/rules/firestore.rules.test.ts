import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { deleteDoc, doc, getDoc, setDoc, Timestamp, updateDoc } from 'firebase/firestore';

// These tests need the Firestore emulator. Run them with `npm run test:rules`, which starts the emulator.
const PROJECT_ID = 'demo-rx-office';

function baseRecord(uid: string, docId: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: docId,
    ownerId: uid,
    createdAt: Timestamp.now(),
    updatedAt: Timestamp.now(),
    version: 1,
    deletedAt: null,
    title: 'Sample',
    ...overrides,
  };
}

let env: RulesTestEnvironment;

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { rules: readFileSync(resolve(process.cwd(), 'firestore.rules'), 'utf8') },
  });
});

afterAll(async () => {
  await env.cleanup();
});

beforeEach(async () => {
  await env.clearFirestore();
});

/** Writes a document while security rules are bypassed, so each test starts from a known state. */
async function seed(path: string, data: Record<string, unknown>): Promise<void> {
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), path), data);
  });
}

describe('account document users/{uid}', () => {
  it('lets the owner create their own account document', async () => {
    const alice = env.authenticatedContext('alice').firestore();
    await assertSucceeds(setDoc(doc(alice, 'users/alice'), baseRecord('alice', 'alice', { email: 'a@example.com' })));
  });

  it('lets the owner read their own account document', async () => {
    await seed('users/alice', baseRecord('alice', 'alice'));
    const alice = env.authenticatedContext('alice').firestore();
    await assertSucceeds(getDoc(doc(alice, 'users/alice')));
  });

  it('denies reading another user’s account document', async () => {
    await seed('users/alice', baseRecord('alice', 'alice'));
    const bob = env.authenticatedContext('bob').firestore();
    await assertFails(getDoc(doc(bob, 'users/alice')));
  });

  it('denies creating an account document for someone else', async () => {
    const bob = env.authenticatedContext('bob').firestore();
    await assertFails(setDoc(doc(bob, 'users/alice'), baseRecord('alice', 'alice')));
  });

  it('denies deleting the account document, even for its owner', async () => {
    await seed('users/alice', baseRecord('alice', 'alice'));
    const alice = env.authenticatedContext('alice').firestore();
    await assertFails(deleteDoc(doc(alice, 'users/alice')));
  });
});

describe('user records users/{uid}/{collection}/{docId}', () => {
  it('denies unauthenticated reads and writes', async () => {
    await seed('users/alice/notes/n1', baseRecord('alice', 'n1'));
    const anon = env.unauthenticatedContext().firestore();
    await assertFails(getDoc(doc(anon, 'users/alice/notes/n1')));
    await assertFails(setDoc(doc(anon, 'users/alice/notes/n2'), baseRecord('alice', 'n2')));
  });

  it('lets the owner create and read a record in a known collection', async () => {
    const alice = env.authenticatedContext('alice').firestore();
    await assertSucceeds(setDoc(doc(alice, 'users/alice/notes/n1'), baseRecord('alice', 'n1')));
    await assertSucceeds(getDoc(doc(alice, 'users/alice/notes/n1')));
  });

  it('accepts the settings and profile singletons', async () => {
    const alice = env.authenticatedContext('alice').firestore();
    await assertSucceeds(setDoc(doc(alice, 'users/alice/settings/preferences'), baseRecord('alice', 'preferences', { theme: 'dark' })));
    await assertSucceeds(setDoc(doc(alice, 'users/alice/user_profiles/profile'), baseRecord('alice', 'profile', { displayName: 'Ada' })));
  });

  it('denies reading another user’s record', async () => {
    await seed('users/alice/notes/n1', baseRecord('alice', 'n1'));
    const bob = env.authenticatedContext('bob').firestore();
    await assertFails(getDoc(doc(bob, 'users/alice/notes/n1')));
  });

  it('denies writing into another user’s path', async () => {
    const bob = env.authenticatedContext('bob').firestore();
    await assertFails(setDoc(doc(bob, 'users/alice/notes/n1'), baseRecord('bob', 'n1')));
  });

  it('denies a record whose ownerId names someone else', async () => {
    const alice = env.authenticatedContext('alice').firestore();
    await assertFails(setDoc(doc(alice, 'users/alice/notes/n1'), baseRecord('alice', 'n1', { ownerId: 'bob' })));
  });

  it('denies a record whose id does not match its document id', async () => {
    const alice = env.authenticatedContext('alice').firestore();
    await assertFails(setDoc(doc(alice, 'users/alice/notes/n1'), baseRecord('alice', 'n1', { id: 'other' })));
  });

  it('denies a record missing a required base field', async () => {
    const alice = env.authenticatedContext('alice').firestore();
    const data = baseRecord('alice', 'n1');
    delete data.updatedAt;
    await assertFails(setDoc(doc(alice, 'users/alice/notes/n1'), data));
  });

  it('denies a record with the wrong field type', async () => {
    const alice = env.authenticatedContext('alice').firestore();
    await assertFails(setDoc(doc(alice, 'users/alice/notes/n1'), baseRecord('alice', 'n1', { version: '1' })));
  });

  it('denies changing ownerId on update', async () => {
    await seed('users/alice/notes/n1', baseRecord('alice', 'n1'));
    const alice = env.authenticatedContext('alice').firestore();
    await assertFails(updateDoc(doc(alice, 'users/alice/notes/n1'), { ownerId: 'bob', version: 2 }));
  });

  it('denies changing createdAt on update', async () => {
    await seed('users/alice/notes/n1', baseRecord('alice', 'n1'));
    const alice = env.authenticatedContext('alice').firestore();
    await assertFails(updateDoc(doc(alice, 'users/alice/notes/n1'), { createdAt: Timestamp.fromDate(new Date(0)), version: 2 }));
  });

  it('denies an update that does not increase version', async () => {
    await seed('users/alice/notes/n1', baseRecord('alice', 'n1', { version: 3 }));
    const alice = env.authenticatedContext('alice').firestore();
    await assertFails(updateDoc(doc(alice, 'users/alice/notes/n1'), { title: 'Same version', version: 3 }));
    await assertFails(updateDoc(doc(alice, 'users/alice/notes/n1'), { title: 'Older', version: 2 }));
  });

  it('allows an update that increases version', async () => {
    await seed('users/alice/notes/n1', baseRecord('alice', 'n1', { version: 1 }));
    const alice = env.authenticatedContext('alice').firestore();
    await assertSucceeds(updateDoc(doc(alice, 'users/alice/notes/n1'), { title: 'Edited', version: 2 }));
  });

  it('allows a soft delete that sets deletedAt and increases version', async () => {
    await seed('users/alice/notes/n1', baseRecord('alice', 'n1', { version: 1 }));
    const alice = env.authenticatedContext('alice').firestore();
    await assertSucceeds(updateDoc(doc(alice, 'users/alice/notes/n1'), { deletedAt: Timestamp.now(), version: 2 }));
  });

  it('denies hard deletes, even for the owner', async () => {
    await seed('users/alice/notes/n1', baseRecord('alice', 'n1'));
    const alice = env.authenticatedContext('alice').firestore();
    await assertFails(deleteDoc(doc(alice, 'users/alice/notes/n1')));
  });

  it('denies an unknown collection under the user', async () => {
    const alice = env.authenticatedContext('alice').firestore();
    await assertFails(setDoc(doc(alice, 'users/alice/secrets/s1'), baseRecord('alice', 's1')));
  });

  it('denies unknown top-level paths', async () => {
    const alice = env.authenticatedContext('alice').firestore();
    await assertFails(setDoc(doc(alice, 'other/x1'), baseRecord('alice', 'x1')));
  });
});
