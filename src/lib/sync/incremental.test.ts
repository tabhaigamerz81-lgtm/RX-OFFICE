import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RxOfficeDatabase } from '@/lib/db/database';
import { createRecord, deleteRecord, getActiveRecord, outboxKey, updateRecord } from '@/lib/db/repository';
import { MemoryServer } from '@/test/memoryServer';
import { COLLECTIONS, type CollectionName, type NoteRecord } from '@/types/records';
import { SAFETY_INTERVAL_MS, SAFETY_LOOKBACK_MS } from './cursor';
import { SyncEngine } from './engine';
import type { PullFilter, RemoteStore } from './remote';
import { shiftServerTime } from './serverTime';
import { useSyncStatus } from './syncStatusStore';

const UID = 'user-1';

// Controls navigator.onLine for the simulated devices.
let online = true;
Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => online });

interface PullRecord {
  collection: CollectionName;
  filter: PullFilter;
  returned: number;
}

interface Device {
  db: RxOfficeDatabase;
  engine: SyncEngine;
  pulls: PullRecord[];
}

/** Wraps the server so each pull is recorded with its filter and how many documents came back. */
function recordingRemote(server: MemoryServer, pulls: PullRecord[]): RemoteStore {
  const base = server.remote();
  return {
    push: (input) => base.push(input),
    pullCollection: async (collection, filter) => {
      const docs = await base.pullCollection(collection, filter);
      pulls.push({ collection, filter, returned: docs.length });
      return docs;
    },
  };
}

/** Polls a condition with real timers. Date is faked in these tests, so the loop counts iterations instead. */
async function waitUntil(condition: () => boolean | Promise<boolean>): Promise<void> {
  for (let attempt = 0; attempt < 500; attempt += 1) {
    if (await condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  throw new Error('condition was not reached in time');
}

const idle = (): boolean => !useSyncStatus.getState().syncing;

describe('incremental sync: two devices against one server', () => {
  let server: MemoryServer;
  let devices: Device[];

  const device = (name: string): Device => {
    const pulls: PullRecord[] = [];
    const db = new RxOfficeDatabase(UID, `rx-incr-${name}-${crypto.randomUUID()}`);
    const engine = new SyncEngine({
      db,
      remote: recordingRemote(server, pulls),
      pollIntervalMs: 1e9,
      debounceMs: 0,
      safetyIntervalMs: SAFETY_INTERVAL_MS,
      random: () => 0.5,
    });
    const created = { db, engine, pulls };
    devices.push(created);
    return created;
  };

  const newNote = (db: RxOfficeDatabase, title = 'Shopping') =>
    createRecord(db, 'notes', { title, body: 'milk, eggs', pinned: false });

  const notePulls = (pulls: PullRecord[]) => pulls.filter((pull) => pull.collection === 'notes');

  beforeEach(() => {
    // Fake only Date: repository timestamps, backoff and the safety-pass clock then share one clock.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-23T03:30:00.000Z'));
    online = true;
    server = new MemoryServer();
    devices = [];
  });

  afterEach(async () => {
    // Let any in-flight cycle finish before stopping. A stopped engine does not clear the shared sync status,
    // and a leftover cycle would otherwise leak into the next test.
    await waitUntil(idle);
    for (const { db, engine } of devices) {
      engine.stop();
      db.close();
    }
    vi.useRealTimers();
  });

  it('reads every collection in full once, then asks only for documents changed since the cursor', async () => {
    const laptop = device('laptop');
    const phone = device('phone');
    const notes = [await newNote(laptop.db, 'One'), await newNote(laptop.db, 'Two'), await newNote(laptop.db, 'Three')];
    await laptop.engine.syncNow();

    await phone.engine.syncNow();
    expect(phone.pulls).toHaveLength(COLLECTIONS.length);
    expect(phone.pulls.every((pull) => pull.filter.kind === 'all')).toBe(true);
    expect(notePulls(phone.pulls)[0]?.returned).toBe(3);

    // The laptop changes one of three notes. The phone's next pull should return exactly that note.
    await updateRecord(laptop.db, 'notes', notes[1]!.id, { title: 'Two, edited' });
    await laptop.engine.syncNow();
    phone.pulls.length = 0;
    await phone.engine.syncNow();

    expect(phone.pulls).toHaveLength(COLLECTIONS.length);
    expect(phone.pulls.every((pull) => pull.filter.kind === 'after')).toBe(true);
    expect(phone.pulls.reduce((sum, pull) => sum + pull.returned, 0)).toBe(1);
    expect((await getActiveRecord(phone.db, 'notes', notes[1]!.id))?.title).toBe('Two, edited');
  });

  it('keeps each collection cursor in the local database, so a restarted engine does not re-read everything', async () => {
    const laptop = device('laptop');
    const phone = device('phone');
    await newNote(laptop.db);
    await laptop.engine.syncNow();
    await phone.engine.syncNow();

    const cursor = await phone.db.sync_cursors.get('notes');
    expect(cursor?.cursor).toBeDefined();
    expect(cursor?.cursorMs).toBeUndefined();

    // A new engine on the same database (an app restart) must continue from the stored cursors.
    const restarted = new SyncEngine({
      db: phone.db,
      remote: recordingRemote(server, phone.pulls),
      pollIntervalMs: 1e9,
      debounceMs: 0,
      random: () => 0.5,
    });
    phone.pulls.length = 0;
    await restarted.syncNow();
    expect(phone.pulls.every((pull) => pull.filter.kind === 'after')).toBe(true);
  });

  it('delivers two notes written in the same millisecond once, and an idle device never re-reads the newest one', async () => {
    const laptop = device('laptop');
    const phone = device('phone');
    // The clock is frozen, so both notes share one millisecond. The server still gives them distinct commit times.
    const first = await newNote(laptop.db, 'Same millisecond, first');
    const second = await newNote(laptop.db, 'Same millisecond, second');
    await laptop.engine.syncNow();
    await phone.engine.syncNow();
    expect(await getActiveRecord(phone.db, 'notes', first.id)).toBeDefined();
    expect(await getActiveRecord(phone.db, 'notes', second.id)).toBeDefined();

    // Nothing has changed since the phone's pull. Every later poll asks for documents after the cursor and gets none.
    for (let poll = 0; poll < 3; poll += 1) {
      phone.pulls.length = 0;
      await phone.engine.syncNow();
      expect(notePulls(phone.pulls)[0]).toMatchObject({ filter: { kind: 'after' }, returned: 0 });
    }
  });

  it('delivers a note written later in the same millisecond as the last one pulled', async () => {
    const laptop = device('laptop');
    const phone = device('phone');
    await newNote(laptop.db, 'Earlier');
    await laptop.engine.syncNow();
    await phone.engine.syncNow();

    const later = await newNote(laptop.db, 'Later, same millisecond');
    await laptop.engine.syncNow();
    phone.pulls.length = 0;
    await phone.engine.syncNow();

    expect(notePulls(phone.pulls)[0]).toMatchObject({ filter: { kind: 'after' }, returned: 1 });
    expect((await getActiveRecord(phone.db, 'notes', later.id))?.title).toBe('Later, same millisecond');
  });

  it('converts a cursor saved in the previous millisecond format once, and skips no document', async () => {
    const laptop = device('laptop');
    const phone = device('phone');
    await newNote(laptop.db, 'Before upgrade');
    await laptop.engine.syncNow();
    await phone.engine.syncNow();

    // Write the row the way the previous version did: fractional epoch milliseconds, and no exact cursor.
    const row = (await phone.db.sync_cursors.get('notes'))!;
    const exact = row.cursor!;
    await phone.db.sync_cursors.put({
      collection: 'notes',
      cursorMs: exact.seconds * 1000 + exact.nanos / 1e6,
      lastSafetyMs: row.lastSafetyMs,
    });

    const after = await newNote(laptop.db, 'After upgrade');
    await laptop.engine.syncNow();
    phone.pulls.length = 0;
    await phone.engine.syncNow();

    // The converted cursor starts one millisecond earlier, so the old note may be read once more. Nothing is skipped.
    expect(notePulls(phone.pulls)[0]?.filter.kind).toBe('after');
    expect(notePulls(phone.pulls)[0]?.returned).toBeLessThanOrEqual(2);
    expect((await getActiveRecord(phone.db, 'notes', after.id))?.title).toBe('After upgrade');

    // The row is now in the exact format, and the legacy field is gone.
    const migrated = await phone.db.sync_cursors.get('notes');
    expect(migrated?.cursor).toBeDefined();
    expect(migrated?.cursorMs).toBeUndefined();
  });

  it('the safety pass looks back exactly five minutes from the exact cursor', async () => {
    const laptop = device('laptop');
    const phone = device('phone');
    await newNote(laptop.db);
    await laptop.engine.syncNow();
    await phone.engine.syncNow();
    const cursor = (await phone.db.sync_cursors.get('notes'))!.cursor!;

    vi.setSystemTime(new Date(Date.now() + SAFETY_INTERVAL_MS));
    phone.pulls.length = 0;
    await phone.engine.syncNow();
    expect(notePulls(phone.pulls)[0]?.filter).toEqual({
      kind: 'atOrAfter',
      at: shiftServerTime(cursor, -SAFETY_LOOKBACK_MS),
    });
  });

  it('propagates a soft delete through an incremental pull without removing the record', async () => {
    const laptop = device('laptop');
    const phone = device('phone');
    const note = await newNote(laptop.db);
    await laptop.engine.syncNow();
    await phone.engine.syncNow();

    await deleteRecord(phone.db, 'notes', note.id);
    await phone.engine.syncNow();

    laptop.pulls.length = 0;
    await laptop.engine.syncNow();
    expect(notePulls(laptop.pulls)[0]).toMatchObject({ filter: { kind: 'after' }, returned: 1 });
    expect(await getActiveRecord(laptop.db, 'notes', note.id)).toBeUndefined();
    expect((await laptop.db.notes.get(note.id))?.deletedAt).not.toBeNull();
  });

  it('after reconnecting, sends queued edits and re-reads only the lookback window, not everything', async () => {
    const laptop = device('laptop');
    const phone = device('phone');
    const shared = await newNote(laptop.db, 'Shared');
    await laptop.engine.syncNow();
    await phone.engine.syncNow();
    phone.engine.start();
    await waitUntil(idle);

    // The laptop changes the shared note while both devices are online. The phone has not pulled it yet.
    await updateRecord(laptop.db, 'notes', shared.id, { title: 'Laptop edit before reconnect' });
    await laptop.engine.syncNow();

    // Both devices share navigator.onLine in this file, so the phone goes offline after the laptop has synced.
    online = false;
    const offlineNote = await newNote(phone.db, 'Made offline');
    await phone.engine.syncNow();
    expect(await phone.db.outbox.count()).toBe(1);
    expect(server.get('notes', offlineNote.id)).toBeUndefined();

    phone.pulls.length = 0;
    online = true;
    window.dispatchEvent(new Event('online'));
    await waitUntil(() => phone.pulls.length === COLLECTIONS.length && idle());

    expect(server.get('notes', offlineNote.id)?.version).toBe(1);
    expect(await phone.db.outbox.count()).toBe(0);
    expect((await getActiveRecord(phone.db, 'notes', shared.id))?.title).toBe('Laptop edit before reconnect');
    expect(phone.pulls.some((pull) => pull.filter.kind === 'all')).toBe(false);
    expect(notePulls(phone.pulls)[0]?.filter.kind).toBe('atOrAfter');
  });

  it('keeps a pending local edit through an incremental pull, and the next push still reports the conflict', async () => {
    const laptop = device('laptop');
    const phone = device('phone');
    const note = await newNote(laptop.db);
    await laptop.engine.syncNow();
    await phone.engine.syncNow();

    await updateRecord(laptop.db, 'notes', note.id, { title: 'Laptop edit' });
    await laptop.engine.syncNow();

    // The phone edits from version 1 and its push fails, so the edit stays pending.
    await updateRecord(phone.db, 'notes', note.id, { title: 'Phone edit' });
    server.failNext(1);
    await phone.engine.syncNow();
    expect(await phone.db.outbox.count()).toBe(1);

    // The pull in that same cycle sees the laptop's newer version but must not overwrite the pending edit.
    expect((await getActiveRecord(phone.db, 'notes', note.id))?.title).toBe('Phone edit');

    vi.setSystemTime(new Date(Date.now() + 60_000));
    await phone.engine.syncNow();
    const [conflict] = await phone.db.conflicts.toArray();
    expect((conflict?.localSnapshot as { title: string } | undefined)?.title).toBe('Phone edit');
    expect((conflict?.serverSnapshot as { title: string } | undefined)?.title).toBe('Laptop edit');
    expect(server.get('notes', note.id)?.data.title).toBe('Laptop edit');
  });

  it('finds a document that became visible late only in the safety pass, not in the normal poll', async () => {
    const laptop = device('laptop');
    const phone = device('phone');
    await phone.engine.syncNow();

    // A is committed first, but stays invisible to queries for now. B is committed after it and is visible.
    server.holdNextCommit();
    const late = await newNote(laptop.db, 'Committed first, visible late');
    await laptop.engine.syncNow();
    const visible = await newNote(phone.db, 'Committed second, visible now');
    await phone.engine.syncNow();
    expect(server.get('notes', visible.id)).toBeDefined();

    server.reveal('notes', late.id);
    await phone.engine.syncNow();
    expect(await getActiveRecord(phone.db, 'notes', late.id)).toBeUndefined();

    vi.setSystemTime(new Date(Date.now() + SAFETY_INTERVAL_MS));
    phone.pulls.length = 0;
    await phone.engine.syncNow();
    expect(notePulls(phone.pulls)[0]?.filter.kind).toBe('atOrAfter');
    expect((await getActiveRecord(phone.db, 'notes', late.id))?.title).toBe('Committed first, visible late');
  });

  it('treats a retry after a lost response as already applied, with no conflict and no duplicate', async () => {
    const phone = device('phone');
    const note = await newNote(phone.db, 'Response was lost');

    // The server commits the write, but the client receives an error.
    server.failAfterCommitNext(1);
    await phone.engine.syncNow();
    expect(server.get('notes', note.id)?.version).toBe(1);
    expect((await phone.db.outbox.get(outboxKey('notes', note.id)))?.attempts).toBe(1);

    vi.setSystemTime(new Date(Date.now() + 2_000));
    await phone.engine.syncNow();

    expect(await phone.db.outbox.count()).toBe(0);
    expect(await phone.db.conflicts.count()).toBe(0);
    expect((await getActiveRecord(phone.db, 'notes', note.id))?.serverVersion).toBe(1);
    expect(await phone.db.notes.count()).toBe(1);
  });

  it('skips a malformed server document once, and the cursor moves past it instead of re-reading it every cycle', async () => {
    const phone = device('phone');
    server.inject('notes', 'bad-note', {
      id: 'bad-note',
      ownerId: UID,
      createdAt: '2026-12-23T03:30:00.000Z',
      version: 1,
      deletedAt: null,
      title: 123,
      body: 'not a string title',
      pinned: false,
    });

    await phone.engine.syncNow();
    expect(await phone.db.notes.get('bad-note')).toBeUndefined();

    phone.pulls.length = 0;
    await phone.engine.syncNow();
    expect(notePulls(phone.pulls)[0]).toMatchObject({ filter: { kind: 'after' }, returned: 0 });
  });

  it('runs a call made during a running cycle once that cycle finishes, instead of dropping it', async () => {
    const phone = device('phone');
    const base = server.remote();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let gated = false;
    const gatedRemote: RemoteStore = {
      push: (input) => base.push(input),
      pullCollection: async (collection, filter) => {
        if (!gated) {
          gated = true;
          await gate;
        }
        return base.pullCollection(collection, filter);
      },
    };
    const engine = new SyncEngine({ db: phone.db, remote: gatedRemote, pollIntervalMs: 1e9, debounceMs: 0, random: () => 0.5 });

    const running = engine.syncNow();
    await waitUntil(() => gated);
    // The first cycle is now blocked inside its pull, so this write and the second call happen mid-cycle.
    const note = await newNote(phone.db, 'Written while a cycle was running');
    await engine.syncNow();
    release();
    await running;

    await waitUntil(() => server.get('notes', note.id) !== undefined);
    expect(server.get('notes', note.id)?.version).toBe(1);
  });

  it('a reconnect during a running cycle still forces the safety pass in the cycle that follows', async () => {
    const base = server.remote();
    const filters: PullFilter[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let gated = false;
    const gatedRemote: RemoteStore = {
      push: (input) => base.push(input),
      pullCollection: async (collection, filter) => {
        filters.push(filter);
        if (!gated) {
          gated = true;
          await gate;
        }
        return base.pullCollection(collection, filter);
      },
    };
    const db = new RxOfficeDatabase(UID, `rx-incr-reconnect-${crypto.randomUUID()}`);
    const engine = new SyncEngine({ db, remote: gatedRemote, pollIntervalMs: 1e9, debounceMs: 0, random: () => 0.5 });
    devices.push({ db, engine, pulls: [] });

    // The first cycle starts and blocks in its first pull. The device reconnects while it is still running.
    engine.start();
    await waitUntil(() => gated);
    window.dispatchEvent(new Event('online'));
    release();

    await waitUntil(() => filters.length >= 2 * COLLECTIONS.length && idle());
    const followingCycle = filters.slice(COLLECTIONS.length, 2 * COLLECTIONS.length);
    expect(followingCycle.every((filter) => filter.kind === 'atOrAfter')).toBe(true);
  });

  it('keep-server after a newer server change still leaves the current server version on the device', async () => {
    const laptop = device('laptop');
    const phone = device('phone');
    const note = await newNote(laptop.db, 'v1');
    await laptop.engine.syncNow();
    await phone.engine.syncNow();

    await updateRecord(laptop.db, 'notes', note.id, { title: 'Laptop v2' });
    await laptop.engine.syncNow();
    await updateRecord(phone.db, 'notes', note.id, { title: 'Phone edit' });
    await phone.engine.syncNow();
    const [conflict] = await phone.db.conflicts.toArray();
    expect(conflict).toBeDefined();

    // The laptop moves on again, and the phone pulls that newer version before the user resolves the conflict.
    await updateRecord(laptop.db, 'notes', note.id, { title: 'Laptop v3' });
    await laptop.engine.syncNow();
    await phone.engine.syncNow();

    await phone.engine.resolveConflict(conflict!.id, 'keep-server');
    await phone.engine.syncNow();

    expect(server.get('notes', note.id)?.data.title).toBe('Laptop v3');
    expect((await getActiveRecord(phone.db, 'notes', note.id))?.title).toBe('Laptop v3');
  });

  it('a device clock that moves backwards still runs the safety pass', async () => {
    const laptop = device('laptop');
    const phone = device('phone');
    await newNote(laptop.db);
    await laptop.engine.syncNow();
    await phone.engine.syncNow();

    vi.setSystemTime(new Date(Date.now() - 60 * 60_000));
    phone.pulls.length = 0;
    await phone.engine.syncNow();
    expect(notePulls(phone.pulls)[0]?.filter.kind).toBe('atOrAfter');
  });

  it('keeps the first unresolved conflict when a second conflict arrives on the same record', async () => {
    const laptop = device('laptop');
    const phone = device('phone');
    const note = await newNote(laptop.db, 'v1');
    await laptop.engine.syncNow();
    await phone.engine.syncNow();

    await updateRecord(laptop.db, 'notes', note.id, { title: 'Laptop v2' });
    await laptop.engine.syncNow();
    await updateRecord(phone.db, 'notes', note.id, { title: 'Phone A' });
    await phone.engine.syncNow();

    await updateRecord(laptop.db, 'notes', note.id, { title: 'Laptop v3' });
    await laptop.engine.syncNow();
    await updateRecord(phone.db, 'notes', note.id, { title: 'Phone B' });
    await phone.engine.syncNow();

    const titles = (await phone.db.conflicts.toArray()).map((row) => (row.localSnapshot as NoteRecord).title);
    expect(titles).toContain('Phone A');
  });

  it('keeps a newer local edit when an older conflict is resolved with keep-server', async () => {
    const laptop = device('laptop');
    const phone = device('phone');
    const note = await newNote(laptop.db, 'v1');
    await laptop.engine.syncNow();
    await phone.engine.syncNow();

    await updateRecord(laptop.db, 'notes', note.id, { title: 'Laptop v2' });
    await laptop.engine.syncNow();
    await updateRecord(phone.db, 'notes', note.id, { title: 'Phone A' });
    await phone.engine.syncNow();
    const [conflict] = await phone.db.conflicts.toArray();

    // A newer edit is made before the old conflict is resolved, and has not synced yet.
    await updateRecord(phone.db, 'notes', note.id, { title: 'Phone C' });
    await phone.engine.resolveConflict(conflict!.id, 'keep-server');
    await phone.engine.syncNow();

    expect(server.get('notes', note.id)?.data.title).toBe('Phone C');
  });
});

describe('incremental sync: polling follows app visibility', () => {
  const visibility: { state: DocumentVisibilityState } = { state: 'visible' };
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility.state });

  const setVisibility = (state: DocumentVisibilityState) => {
    visibility.state = state;
    document.dispatchEvent(new Event('visibilitychange'));
  };

  afterEach(() => {
    vi.useRealTimers();
    visibility.state = 'visible';
  });

  it('polls while visible, stops when hidden (after one flush), and resumes when visible again', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const server = new MemoryServer();
    const base = server.remote();
    const pulls: CollectionName[] = [];
    const remote: RemoteStore = {
      push: (input) => base.push(input),
      pullCollection: (collection, filter) => {
        pulls.push(collection);
        return base.pullCollection(collection, filter);
      },
    };
    const db = new RxOfficeDatabase(UID, `rx-incr-visibility-${crypto.randomUUID()}`);
    const engine = new SyncEngine({ db, remote, pollIntervalMs: 1_000, debounceMs: 0, random: () => 0.5 });

    try {
      engine.start();
      await waitUntil(idle);
      expect(engine.polling).toBe(true);

      const afterStart = pulls.length;
      vi.advanceTimersByTime(1_000);
      await waitUntil(() => pulls.length > afterStart && idle());

      // Hidden: one flush cycle runs, then the poll stops.
      const beforeHide = pulls.length;
      setVisibility('hidden');
      await waitUntil(() => pulls.length > beforeHide && idle());
      expect(engine.polling).toBe(false);

      const hidden = pulls.length;
      vi.advanceTimersByTime(60_000);
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(pulls.length).toBe(hidden);

      // Visible again: catch up immediately and restart the poll.
      setVisibility('visible');
      await waitUntil(() => pulls.length > hidden && idle());
      expect(engine.polling).toBe(true);
    } finally {
      await waitUntil(idle);
      engine.stop();
      db.close();
    }
  });
});
