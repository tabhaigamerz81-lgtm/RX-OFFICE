import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RxOfficeDatabase } from '@/lib/db/database';
import { createRecord, deleteRecord, getActiveRecord, outboxKey, updateRecord } from '@/lib/db/repository';
import { MemoryServer } from '@/test/memoryServer';
import type { NoteRecord } from '@/types/records';
import { SyncEngine } from './engine';

const UID = 'user-1';

// Controls navigator.onLine for the simulated devices.
let online = true;
Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => online });

interface Device {
  db: RxOfficeDatabase;
  engine: SyncEngine;
}

describe('sync engine: two devices against one server', () => {
  let server: MemoryServer;
  let devices: Device[];

  // Each device gets its own IndexedDB name, so the two databases behave like two phones.
  const device = (name: string): Device => {
    const db = new RxOfficeDatabase(UID, `rx-test-${name}-${crypto.randomUUID()}`);
    const engine = new SyncEngine({
      db,
      remote: server.remote(),
      pollIntervalMs: 1e9,
      debounceMs: 0,
      random: () => 0.5,
    });
    const created = { db, engine };
    devices.push(created);
    return created;
  };

  const newNote = (db: RxOfficeDatabase, title = 'Shopping') =>
    createRecord(db, 'notes', { title, body: 'milk, eggs', pinned: false });

  beforeEach(() => {
    // Fake only Date: repository timestamps and queue scheduling then share one clock.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-23T03:30:00.000Z'));
    online = true;
    server = new MemoryServer();
    devices = [];
  });

  afterEach(() => {
    for (const { db } of devices) db.close();
    vi.useRealTimers();
  });

  it('keeps an offline write locally and pushes it once the device is back online', async () => {
    const phone = device('phone');
    online = false;
    const note = await newNote(phone.db, 'Written on a train');

    await phone.engine.syncNow();
    expect(await phone.db.outbox.count()).toBe(1);
    expect(server.get('notes', note.id)).toBeUndefined();

    online = true;
    await phone.engine.syncNow();
    expect(await phone.db.outbox.count()).toBe(0);
    expect(server.get('notes', note.id)?.version).toBe(1);
    expect((await getActiveRecord(phone.db, 'notes', note.id))?.serverVersion).toBe(1);
  });

  it('detects a concurrent edit, keeps the server version, and keeps the local change for the user', async () => {
    const { note, laptop, phone } = await setUpSharedNote();

    // Laptop edits and syncs first, so the server moves to version 2.
    await updateRecord(laptop.db, 'notes', note.id, { title: 'Edited on laptop' });
    await laptop.engine.syncNow();

    // Phone edits from its older base (version 1) and syncs second.
    await updateRecord(phone.db, 'notes', note.id, { title: 'Edited on phone' });
    await phone.engine.syncNow();

    expect(server.get('notes', note.id)?.version).toBe(2);
    expect(server.get('notes', note.id)?.data.title).toBe('Edited on laptop');

    const conflicts = await phone.db.conflicts.toArray();
    expect(conflicts).toHaveLength(1);
    expect((conflicts[0]?.localSnapshot as NoteRecord).title).toBe('Edited on phone');
    expect((conflicts[0]?.serverSnapshot as NoteRecord).title).toBe('Edited on laptop');
    expect((await getActiveRecord(phone.db, 'notes', note.id))?.title).toBe('Edited on laptop');
    expect(await phone.db.outbox.count()).toBe(0);
  });

  it('keeps the server version when the user resolves a conflict with keep-server', async () => {
    const { note, laptop, phone } = await setUpSharedNote();
    await updateRecord(laptop.db, 'notes', note.id, { title: 'Laptop wins' });
    await laptop.engine.syncNow();
    await updateRecord(phone.db, 'notes', note.id, { title: 'Phone loses' });
    await phone.engine.syncNow();

    const [conflict] = await phone.db.conflicts.toArray();
    await phone.engine.resolveConflict(conflict!.id, 'keep-server');

    expect((await getActiveRecord(phone.db, 'notes', note.id))?.title).toBe('Laptop wins');
    expect(server.get('notes', note.id)?.data.title).toBe('Laptop wins');
    expect(await phone.db.conflicts.filter((row) => row.resolvedAt === null).count()).toBe(0);
  });

  it('pushes the kept local change on top of the server version with keep-local', async () => {
    const { note, laptop, phone } = await setUpSharedNote();
    await updateRecord(laptop.db, 'notes', note.id, { title: 'Laptop edit' });
    await laptop.engine.syncNow();
    await updateRecord(phone.db, 'notes', note.id, { title: 'Phone edit I want' });
    await phone.engine.syncNow();

    const [conflict] = await phone.db.conflicts.toArray();
    await phone.engine.resolveConflict(conflict!.id, 'keep-local');
    await phone.engine.syncNow();

    expect(server.get('notes', note.id)).toMatchObject({ version: 3, data: { title: 'Phone edit I want' } });
    expect(await phone.db.outbox.count()).toBe(0);
  });

  it('syncs a soft delete to other devices without removing the record', async () => {
    const { note, laptop, phone } = await setUpSharedNote();
    await deleteRecord(phone.db, 'notes', note.id);
    await phone.engine.syncNow();

    expect(server.get('notes', note.id)?.data.deletedAt).not.toBeNull();

    await laptop.engine.syncNow();
    expect(await getActiveRecord(laptop.db, 'notes', note.id)).toBeUndefined();
    expect((await laptop.db.notes.get(note.id))?.deletedAt).not.toBeNull();
  });

  it('retries a failed push with exponential backoff and succeeds once the server recovers', async () => {
    const phone = device('phone');
    const note = await newNote(phone.db);

    server.failNext(1);
    await phone.engine.syncNow();
    const entry = await phone.db.outbox.get(outboxKey('notes', note.id));
    expect(entry?.attempts).toBe(1);
    expect(entry?.lastError).toMatch(/reach the server/);
    expect(server.get('notes', note.id)).toBeUndefined();

    // First retry is due after about 1.5 s (equal jitter with random = 0.5). Not due yet:
    await phone.engine.syncNow();
    expect(server.get('notes', note.id)).toBeUndefined();

    vi.setSystemTime(new Date(Date.now() + 2_000));
    await phone.engine.syncNow();
    expect(server.get('notes', note.id)?.version).toBe(1);
    expect(await phone.db.outbox.count()).toBe(0);
  });

  /** Creates a note on the laptop, syncs it, and brings the phone up to the same version. */
  async function setUpSharedNote() {
    const laptop = device('laptop');
    const phone = device('phone');
    const note = await newNote(laptop.db);
    await laptop.engine.syncNow();
    await phone.engine.syncNow();
    expect((await getActiveRecord(phone.db, 'notes', note.id))?.serverVersion).toBe(1);
    return { note, laptop, phone };
  }
});
