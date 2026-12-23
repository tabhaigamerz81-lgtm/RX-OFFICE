import { describe, expect, it } from 'vitest';
import { RxOfficeDatabase } from './database';
import {
  createRecord,
  deleteRecord,
  getActiveRecord,
  listRecords,
  outboxKey,
  RecordNotFoundError,
  updateRecord,
  upsertRecord,
} from './repository';

const openDb = () => new RxOfficeDatabase('user-repo', `rx-repo-${crypto.randomUUID()}`);

describe('local repository', () => {
  it('creates a record with base fields and queues a create', async () => {
    const db = openDb();
    const note = await createRecord(db, 'notes', { title: 'Plan', body: 'Q1 goals', pinned: true });

    expect(note).toMatchObject({
      ownerId: 'user-repo',
      version: 1,
      deletedAt: null,
      serverVersion: 0,
      title: 'Plan',
    });
    const entry = await db.outbox.get(outboxKey('notes', note.id));
    expect(entry?.op).toBe('create');
    db.close();
  });

  it('increments the version on update and keeps one queue entry per document', async () => {
    const db = openDb();
    const note = await createRecord(db, 'notes', { title: 'Draft', body: '', pinned: false });
    await updateRecord(db, 'notes', note.id, { title: 'Draft 2' });
    const updated = await updateRecord(db, 'notes', note.id, { title: 'Final' });

    expect(updated.version).toBe(3);
    expect(await db.outbox.count()).toBe(1);
    expect((await db.outbox.get(outboxKey('notes', note.id)))?.op).toBe('create');
    db.close();
  });

  it('rejects updates to a missing or deleted record', async () => {
    const db = openDb();
    await expect(updateRecord(db, 'notes', 'missing', { title: 'x' })).rejects.toBeInstanceOf(RecordNotFoundError);
    const note = await createRecord(db, 'notes', { title: 'Gone', body: '', pinned: false });
    await deleteRecord(db, 'notes', note.id);
    await expect(updateRecord(db, 'notes', note.id, { title: 'x' })).rejects.toBeInstanceOf(RecordNotFoundError);
    db.close();
  });

  it('soft-deletes: hidden from reads, still stored with deletedAt, and queued as a delete', async () => {
    const db = openDb();
    const keep = await createRecord(db, 'notes', { title: 'Keep', body: '', pinned: false });
    const drop = await createRecord(db, 'notes', { title: 'Drop', body: '', pinned: false });
    await deleteRecord(db, 'notes', drop.id);

    const live = await listRecords(db, 'notes');
    expect(live.map((row) => row.id)).toEqual([keep.id]);
    expect((await db.notes.get(drop.id))?.deletedAt).not.toBeNull();
    expect((await db.outbox.get(outboxKey('notes', drop.id)))?.op).toBe('delete');
    expect(await getActiveRecord(db, 'notes', drop.id)).toBeUndefined();
    db.close();
  });

  it('upserts a singleton: creates it once, then updates it in place', async () => {
    const db = openDb();
    const defaults = { displayName: '' };
    const first = await upsertRecord(db, 'user_profiles', 'profile', { displayName: 'Ada' }, defaults);
    const second = await upsertRecord(db, 'user_profiles', 'profile', { displayName: 'Ada L' }, defaults);

    expect(first.version).toBe(1);
    expect(second.version).toBe(2);
    expect(second.displayName).toBe('Ada L');
    expect(await db.user_profiles.count()).toBe(1);
    db.close();
  });

  it('refuses values that do not match the collection schema', async () => {
    const db = openDb();
    await expect(createRecord(db, 'notes', { title: 'x'.repeat(300), body: '', pinned: false })).rejects.toThrow();
    expect(await db.outbox.count()).toBe(0);
    db.close();
  });
});
