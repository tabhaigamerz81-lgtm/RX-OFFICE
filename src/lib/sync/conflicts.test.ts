import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RxOfficeDatabase } from '@/lib/db/database';
import { createRecord, getActiveRecord, updateRecord } from '@/lib/db/repository';
import { MemoryServer } from '@/test/memoryServer';
import type { ConflictRecord, NoteRecord } from '@/types/records';
import { SyncEngine } from './engine';
import { sameLocalRecord } from './pushCore';
import type { RemoteStore } from './remote';

const UID = 'user-1';

// Controls navigator.onLine for the simulated devices.
let online = true;
Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => online });

interface Device {
  dbName: string;
  db: RxOfficeDatabase;
  engine: SyncEngine;
}

const titleOf = (snapshot: unknown): string => (snapshot as NoteRecord).title;

describe('conflicts: no local or server data is silently lost', () => {
  let server: MemoryServer;
  let devices: Device[];

  /** Opens one simulated device. Pass the same dbName to reopen it, as an app restart does. */
  const open = (
    name: string,
    remote: RemoteStore = server.remote(),
    dbName = `rx-conflicts-${name}-${crypto.randomUUID()}`,
  ): Device => {
    const db = new RxOfficeDatabase(UID, dbName);
    // Polling and the debounced follow-up cycle are effectively off, so each cycle runs only when a test calls it.
    const engine = new SyncEngine({ db, remote, pollIntervalMs: 1e9, debounceMs: 1e9, random: () => 0.5 });
    const device = { dbName, db, engine };
    devices.push(device);
    return device;
  };

  const unresolved = (db: RxOfficeDatabase): Promise<ConflictRecord[]> =>
    db.conflicts.filter((conflict) => conflict.resolvedAt === null).toArray();

  const localTitle = async (db: RxOfficeDatabase, noteId: string) => (await getActiveRecord(db, 'notes', noteId))?.title;

  const serverTitle = (noteId: string) => server.get('notes', noteId)?.data.title;

  /** The laptop creates a note, and both devices receive it. */
  async function setUpNote() {
    const laptop = open('laptop');
    const phone = open('phone');
    const note = await createRecord(laptop.db, 'notes', { title: 'v1', body: 'milk, eggs', pinned: false });
    await laptop.engine.syncNow();
    await phone.engine.syncNow();
    return { laptop, phone, noteId: note.id };
  }

  /** The laptop edits and syncs first. The phone's edit, made from the older version, then conflicts. */
  async function makeConflict(laptop: Device, phone: Device, noteId: string, laptopTitle: string, phoneTitle: string) {
    await updateRecord(laptop.db, 'notes', noteId, { title: laptopTitle });
    await laptop.engine.syncNow();
    await updateRecord(phone.db, 'notes', noteId, { title: phoneTitle });
    await phone.engine.syncNow();
  }

  /** Every title written for this note that still exists: on the device, in a queued edit, in a conflict row, or on the server. */
  async function knownTitles(device: Device, noteId: string): Promise<Set<string>> {
    const known = new Set<string>();
    const local = await device.db.notes.get(noteId);
    if (local) known.add(local.title);
    for (const row of await device.db.conflicts.toArray()) {
      if (row.docId !== noteId) continue;
      known.add(titleOf(row.localSnapshot));
      known.add(titleOf(row.serverSnapshot));
    }
    const onServer = server.get('notes', noteId);
    if (onServer) known.add(String(onServer.data.title));
    return known;
  }

  const expectKept = (known: Set<string>, titles: string[]) => {
    for (const title of titles) expect(known.has(title), `"${title}" must still exist somewhere`).toBe(true);
  };

  beforeEach(() => {
    // Fake only Date: repository timestamps and queue scheduling then share one clock.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-23T03:30:00.000Z'));
    online = true;
    server = new MemoryServer();
    devices = [];
  });

  afterEach(() => {
    for (const { db, engine } of devices) {
      engine.stop();
      db.close();
    }
    vi.useRealTimers();
  });

  it('keeps two conflicts on one note, and resolves each one on its own', async () => {
    const { laptop, phone, noteId } = await setUpNote();
    await makeConflict(laptop, phone, noteId, 'Laptop v2', 'Phone A');
    await makeConflict(laptop, phone, noteId, 'Laptop v3', 'Phone B');

    const pending = await unresolved(phone.db);
    expect(pending.map((conflict) => titleOf(conflict.localSnapshot)).sort()).toEqual(['Phone A', 'Phone B']);
    const phoneA = pending.find((conflict) => titleOf(conflict.localSnapshot) === 'Phone A')!;
    const phoneB = pending.find((conflict) => titleOf(conflict.localSnapshot) === 'Phone B')!;
    expect(titleOf(phoneA.serverSnapshot)).toBe('Laptop v2');
    expect(titleOf(phoneB.serverSnapshot)).toBe('Laptop v3');

    // Resolving the first conflict leaves the second open, with both of its snapshots.
    expect(await phone.engine.resolveConflict(phoneA.id, 'keep-server')).toBe('resolved');
    const remaining = await unresolved(phone.db);
    expect(remaining.map((conflict) => conflict.id)).toEqual([phoneB.id]);
    expect(titleOf(remaining[0]!.localSnapshot)).toBe('Phone B');
    expect(titleOf(remaining[0]!.serverSnapshot)).toBe('Laptop v3');
    expect(await localTitle(phone.db, noteId)).toBe('Laptop v3');

    // Keeping the second one pushes it on top of version 3. Nothing is left open, and both rows stay as history.
    await phone.engine.resolveConflict(phoneB.id, 'keep-local');
    await phone.engine.syncNow();
    expect(serverTitle(noteId)).toBe('Phone B');
    expect(await unresolved(phone.db)).toHaveLength(0);
    expect(await phone.db.conflicts.count()).toBe(2);
  });

  it.each(['keep-server', 'keep-local'] as const)(
    'resolving an older conflict with %s keeps a newer local edit, and that edit then syncs',
    async (resolution) => {
      const { laptop, phone, noteId } = await setUpNote();
      await makeConflict(laptop, phone, noteId, 'Laptop v2', 'Phone A');
      const [conflict] = await unresolved(phone.db);

      // The user edits again on this device before the old conflict is resolved. The edit is not synced yet.
      await updateRecord(phone.db, 'notes', noteId, { title: 'Phone C' });

      expect(await phone.engine.resolveConflict(conflict!.id, resolution)).toBe('newer-edit-kept');
      expect(await localTitle(phone.db, noteId)).toBe('Phone C');
      expect(await phone.db.outbox.count()).toBe(1);
      expect(await unresolved(phone.db)).toHaveLength(0);
      expect(titleOf((await phone.db.conflicts.get(conflict!.id))!.localSnapshot)).toBe('Phone A');

      await phone.engine.syncNow();
      expect(serverTitle(noteId)).toBe('Phone C');
      expect(await phone.db.outbox.count()).toBe(0);
      expectKept(await knownTitles(phone, noteId), ['Phone A', 'Phone C']);
    },
  );

  it('when keep-local meets a newer server version, it becomes a new conflict, and resolving that one works', async () => {
    const { laptop, phone, noteId } = await setUpNote();
    await makeConflict(laptop, phone, noteId, 'Laptop v2', 'Phone A');
    const [first] = await unresolved(phone.db);

    // The laptop moves on before the user decides.
    await updateRecord(laptop.db, 'notes', noteId, { title: 'Laptop v3' });
    await laptop.engine.syncNow();

    // Keep my version. It is applied on top of version 2, which the server no longer has, so it conflicts again.
    expect(await phone.engine.resolveConflict(first!.id, 'keep-local')).toBe('resolved');
    await phone.engine.syncNow();
    const pending = await unresolved(phone.db);
    expect(pending).toHaveLength(1);
    expect(titleOf(pending[0]!.localSnapshot)).toBe('Phone A');
    expect(titleOf(pending[0]!.serverSnapshot)).toBe('Laptop v3');
    // The newer server version is still on the device, not overwritten.
    expect(await localTitle(phone.db, noteId)).toBe('Laptop v3');

    // Keep my version again. This time it is applied on top of version 3 and syncs.
    await phone.engine.resolveConflict(pending[0]!.id, 'keep-local');
    await phone.engine.syncNow();
    expect(serverTitle(noteId)).toBe('Phone A');
    expect(await unresolved(phone.db)).toHaveLength(0);
    expect(await phone.db.conflicts.count()).toBe(2);
    expectKept(await knownTitles(phone, noteId), ['Phone A', 'Laptop v3']);
  });

  it('resolving the same conflict twice does nothing the second time', async () => {
    const { laptop, phone, noteId } = await setUpNote();
    await makeConflict(laptop, phone, noteId, 'Laptop v2', 'Phone A');
    const [conflict] = await unresolved(phone.db);

    expect(await phone.engine.resolveConflict(conflict!.id, 'keep-local')).toBe('resolved');
    expect(await phone.engine.resolveConflict(conflict!.id, 'keep-local')).toBe('already-resolved');
    expect(await phone.engine.resolveConflict(conflict!.id, 'keep-server')).toBe('already-resolved');
    expect(await phone.db.outbox.count()).toBe(1);
    expect((await phone.db.conflicts.get(conflict!.id))?.resolution).toBe('keep-local');

    await phone.engine.syncNow();
    expect(serverTitle(noteId)).toBe('Phone A');
    expect(await phone.db.conflicts.count()).toBe(1);
  });

  it('unresolved conflicts survive an app restart and can still be resolved one by one', async () => {
    const { laptop, phone, noteId } = await setUpNote();
    await makeConflict(laptop, phone, noteId, 'Laptop v2', 'Phone A');
    await makeConflict(laptop, phone, noteId, 'Laptop v3', 'Phone B');

    // The app closes and starts again: a new database connection and a new engine on the same local database.
    phone.engine.stop();
    phone.db.close();
    const restarted = open('phone', server.remote(), phone.dbName);

    const pending = await unresolved(restarted.db);
    expect(pending.map((conflict) => titleOf(conflict.localSnapshot)).sort()).toEqual(['Phone A', 'Phone B']);
    const phoneA = pending.find((conflict) => titleOf(conflict.localSnapshot) === 'Phone A')!;
    const phoneB = pending.find((conflict) => titleOf(conflict.localSnapshot) === 'Phone B')!;

    await restarted.engine.resolveConflict(phoneA.id, 'keep-server');
    expect((await unresolved(restarted.db)).map((conflict) => conflict.id)).toEqual([phoneB.id]);
    await restarted.engine.resolveConflict(phoneB.id, 'keep-local');
    await restarted.engine.syncNow();
    expect(serverTitle(noteId)).toBe('Phone B');
    expect(await unresolved(restarted.db)).toHaveLength(0);
  });

  it('an offline resolution is pushed by the first sync after reconnecting', async () => {
    const { laptop, phone, noteId } = await setUpNote();
    await makeConflict(laptop, phone, noteId, 'Laptop v2', 'Phone A');
    const [conflict] = await unresolved(phone.db);

    online = false;
    expect(await phone.engine.resolveConflict(conflict!.id, 'keep-local')).toBe('resolved');
    await phone.engine.syncNow();
    expect(serverTitle(noteId)).toBe('Laptop v2');
    expect(await phone.db.outbox.count()).toBe(1);
    expect(await localTitle(phone.db, noteId)).toBe('Phone A');

    online = true;
    await phone.engine.syncNow();
    expect(serverTitle(noteId)).toBe('Phone A');
    expect(await phone.db.outbox.count()).toBe(0);
    expect(await unresolved(phone.db)).toHaveLength(0);
  });

  it('an edit made while its push is in flight is kept, and the rejected version gets its own conflict row', async () => {
    const laptop = open('laptop');
    const note = await createRecord(laptop.db, 'notes', { title: 'v1', body: 'milk, eggs', pinned: false });
    await laptop.engine.syncNow();

    // The phone's push is held until the test releases it, so an edit can happen while the push is in flight.
    const base = server.remote();
    let holdNextPush = false;
    let pushReached!: () => void;
    const reached = new Promise<void>((resolve) => {
      pushReached = resolve;
    });
    let releasePush!: () => void;
    const released = new Promise<void>((resolve) => {
      releasePush = resolve;
    });
    const heldRemote: RemoteStore = {
      pullCollection: (collection, filter) => base.pullCollection(collection, filter),
      push: async (input) => {
        if (holdNextPush) {
          holdNextPush = false;
          pushReached();
          await released;
        }
        return base.push(input);
      },
    };
    const phone = open('phone', heldRemote);
    await phone.engine.syncNow();

    await updateRecord(laptop.db, 'notes', note.id, { title: 'Laptop v2' });
    await laptop.engine.syncNow();
    await updateRecord(phone.db, 'notes', note.id, { title: 'Phone A' });

    holdNextPush = true;
    const cycle = phone.engine.syncNow();
    await reached;
    await updateRecord(phone.db, 'notes', note.id, { title: 'Phone A2' });
    releasePush();
    await cycle;

    // The server rejected 'Phone A', so that exact version is stored. 'Phone A2' is newer, so it stays queued.
    expect(await localTitle(phone.db, note.id)).toBe('Phone A2');
    expect(await phone.db.outbox.count()).toBe(1);
    expect((await unresolved(phone.db)).map((conflict) => titleOf(conflict.localSnapshot))).toEqual(['Phone A']);

    // The next cycle pushes 'Phone A2', and the server rejects that version too.
    await phone.engine.syncNow();
    expect((await unresolved(phone.db)).map((conflict) => titleOf(conflict.localSnapshot)).sort()).toEqual([
      'Phone A',
      'Phone A2',
    ]);
    expect(await phone.db.outbox.count()).toBe(0);

    // Further cycles add no duplicate rows.
    await phone.engine.syncNow();
    expect(await phone.db.conflicts.count()).toBe(2);
    expectKept(await knownTitles(phone, note.id), ['Phone A', 'Phone A2']);
  });
});

describe('sameLocalRecord: a version number alone does not identify an edit', () => {
  const note = (fields: Partial<NoteRecord>): NoteRecord => ({
    id: 'n1',
    ownerId: UID,
    createdAt: '2026-12-23T03:30:00.000Z',
    updatedAt: '2026-12-23T03:30:00.000Z',
    version: 2,
    deletedAt: null,
    serverVersion: 1,
    title: 'A',
    body: '',
    pinned: false,
    ...fields,
  });

  it('ignores serverVersion, and compares the content, the local version and the edit time', () => {
    expect(sameLocalRecord(note({}), note({ serverVersion: 5 }))).toBe(true);
    expect(sameLocalRecord(note({}), note({ title: 'B' }))).toBe(false);
    expect(sameLocalRecord(note({}), note({ version: 3 }))).toBe(false);
    expect(sameLocalRecord(note({}), note({ updatedAt: '2026-12-23T03:31:00.000Z' }))).toBe(false);
  });
});
