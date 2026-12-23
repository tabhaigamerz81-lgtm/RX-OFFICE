import { parseRecord } from '@/types/schemas';
import type {
  AnyRecord,
  CollectionName,
  DomainOf,
  OutboxOp,
  RecordByCollection,
} from '@/types/records';
import { tableFor, type RxOfficeDatabase } from './database';

export class RecordNotFoundError extends Error {
  constructor(collection: CollectionName, id: string) {
    super(`Record ${id} was not found in ${collection}`);
    this.name = 'RecordNotFoundError';
  }
}

export const outboxKey = (collection: CollectionName, docId: string): string => `${collection}/${docId}`;

const nowIso = (): string => new Date().toISOString();

/**
 * Records a pending push for a document. There is one entry per document, so repeated edits
 * collapse into one push of the latest state. Call this inside the same IndexedDB transaction
 * as the data write, so the change and its queue entry commit together.
 */
async function enqueue(
  db: RxOfficeDatabase,
  collection: CollectionName,
  docId: string,
  op: OutboxOp,
  at: string,
): Promise<void> {
  const key = outboxKey(collection, docId);
  const existing = await db.outbox.get(key);
  await db.outbox.put({
    key,
    collection,
    docId,
    op: existing?.op === 'create' && op !== 'delete' ? 'create' : op,
    enqueuedAt: existing?.enqueuedAt ?? at,
    nextAttemptAt: at,
    attempts: existing?.attempts ?? 0,
    lastError: existing?.lastError ?? null,
  });
}

const txTables = (db: RxOfficeDatabase, collection: CollectionName) =>
  [tableFor(db, collection), db.outbox] as const;

export async function createRecord<C extends CollectionName>(
  db: RxOfficeDatabase,
  collection: C,
  domain: DomainOf<C>,
  id: string = crypto.randomUUID(),
): Promise<RecordByCollection[C]> {
  const at = nowIso();
  const record = parseRecord(collection, {
    ...domain,
    id,
    ownerId: db.uid,
    createdAt: at,
    updatedAt: at,
    version: 1,
    deletedAt: null,
    serverVersion: 0,
  });
  await db.transaction('rw', txTables(db, collection), async () => {
    await tableFor(db, collection).add(record);
    await enqueue(db, collection, id, 'create', at);
  });
  return record as RecordByCollection[C];
}

export async function updateRecord<C extends CollectionName>(
  db: RxOfficeDatabase,
  collection: C,
  id: string,
  patch: Partial<DomainOf<C>>,
): Promise<RecordByCollection[C]> {
  const at = nowIso();
  return db.transaction('rw', txTables(db, collection), async () => {
    const table = tableFor(db, collection);
    const current = await table.get(id);
    if (!current || current.deletedAt) throw new RecordNotFoundError(collection, id);
    const next = parseRecord(collection, {
      ...current,
      ...patch,
      updatedAt: at,
      version: current.version + 1,
    });
    await table.put(next);
    await enqueue(db, collection, id, 'update', at);
    return next as RecordByCollection[C];
  });
}

/** Soft delete (Section 9): sets deletedAt so the deletion syncs to other devices. */
export async function deleteRecord(db: RxOfficeDatabase, collection: CollectionName, id: string): Promise<void> {
  const at = nowIso();
  await db.transaction('rw', txTables(db, collection), async () => {
    const table = tableFor(db, collection);
    const current = await table.get(id);
    if (!current || current.deletedAt) return;
    await table.put({ ...current, deletedAt: at, updatedAt: at, version: current.version + 1 });
    await enqueue(db, collection, id, 'delete', at);
  });
}

/**
 * Creates a singleton document (such as settings/preferences) or updates it if it exists.
 * Defaults are only written when the user actually saves, so no empty records are pushed.
 */
export async function upsertRecord<C extends CollectionName>(
  db: RxOfficeDatabase,
  collection: C,
  id: string,
  patch: Partial<DomainOf<C>>,
  defaults: DomainOf<C>,
): Promise<RecordByCollection[C]> {
  const at = nowIso();
  return db.transaction('rw', txTables(db, collection), async () => {
    const table = tableFor(db, collection);
    const current = await table.get(id);
    let next: AnyRecord;
    if (current && !current.deletedAt) {
      next = parseRecord(collection, { ...current, ...patch, updatedAt: at, version: current.version + 1 });
    } else if (current) {
      // Revive a soft-deleted singleton. Keep createdAt and move the version forward.
      next = parseRecord(collection, {
        ...current,
        ...defaults,
        ...patch,
        deletedAt: null,
        updatedAt: at,
        version: current.version + 1,
      });
    } else {
      next = parseRecord(collection, {
        ...defaults,
        ...patch,
        id,
        ownerId: db.uid,
        createdAt: at,
        updatedAt: at,
        version: 1,
        deletedAt: null,
        serverVersion: 0,
      });
    }
    await table.put(next);
    await enqueue(db, collection, id, current ? 'update' : 'create', at);
    return next as RecordByCollection[C];
  });
}

export async function getActiveRecord<C extends CollectionName>(
  db: RxOfficeDatabase,
  collection: C,
  id: string,
): Promise<RecordByCollection[C] | undefined> {
  const row = await tableFor(db, collection).get(id);
  return row && !row.deletedAt ? (row as RecordByCollection[C]) : undefined;
}

/** Live (not deleted) records, newest first. */
export async function listRecords<C extends CollectionName>(
  db: RxOfficeDatabase,
  collection: C,
): Promise<RecordByCollection[C][]> {
  const rows = await tableFor(db, collection).filter((row) => !row.deletedAt).sortBy('updatedAt');
  return (rows as RecordByCollection[C][]).reverse();
}
