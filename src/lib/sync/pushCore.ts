import type { AnyRecord, CollectionName } from '@/types/records';

/** Marker that the transaction layer replaces with the database's own server timestamp. */
export const SERVER_TIMESTAMP = Symbol('serverTimestamp');

/** A document as stored in the cloud: its version plus the raw field values. */
export interface CloudDoc {
  version: number;
  data: Record<string, unknown>;
}

export type CloudWrite = Record<string, unknown>;

/**
 * Minimal transactional view of the cloud. The Firestore adapter and the in-memory test adapter
 * both implement it, so the conflict logic below is the same code in production and in tests.
 */
export interface TxStore {
  read(collection: CollectionName, docId: string): Promise<CloudDoc | null>;
  write(collection: CollectionName, docId: string, data: CloudWrite): void;
}

export interface PushInput {
  collection: CollectionName;
  docId: string;
  record: AnyRecord;
}

export type PushOutcome =
  | { status: 'applied'; version: number }
  | { status: 'conflict'; server: CloudDoc };

export type PullAction = 'insert' | 'replace' | 'keep';

/**
 * True when the server document has moved past the version this device last synced.
 * A push must never overwrite a newer server version (Section 9).
 */
export function serverMovedSince(baseVersion: number, server: CloudDoc | null): server is CloudDoc {
  return server !== null && server.version !== baseVersion;
}

/** Fields that the server or the local layer owns. They are not part of the content comparison. */
const METADATA_FIELDS = new Set(['id', 'ownerId', 'createdAt', 'updatedAt', 'version', 'deletedAt', 'serverVersion']);

/**
 * True when the server document already holds this record's content. That happens when an earlier
 * push committed but its response was lost, so the retry would otherwise look like a conflict with
 * the device's own write. Identical content cannot lose data, so the retry is treated as applied.
 */
export function sameContent(record: AnyRecord, server: CloudDoc): boolean {
  if ((record.deletedAt !== null) !== (server.data.deletedAt != null)) return false;
  const fields = Object.keys(record).filter((field) => !METADATA_FIELDS.has(field));
  const local = record as unknown as Record<string, unknown>;
  return fields.every((field) => JSON.stringify(local[field]) === JSON.stringify(server.data[field]));
}

/**
 * True when two local records hold the same content and the same local version. `serverVersion` is sync
 * bookkeeping and is ignored. A version number alone does not identify an edit: it is compared with the content too.
 */
export function sameLocalRecord(a: AnyRecord, b: AnyRecord): boolean {
  const fieldsA = Object.keys(a).filter((field) => field !== 'serverVersion');
  const fieldsB = Object.keys(b).filter((field) => field !== 'serverVersion');
  if (fieldsA.length !== fieldsB.length) return false;
  const left = a as unknown as Record<string, unknown>;
  const right = b as unknown as Record<string, unknown>;
  return fieldsA.every((field) => JSON.stringify(left[field]) === JSON.stringify(right[field]));
}

/**
 * Decides how to apply one server document locally.
 * Pending local changes always win for now; the next push decides whether they conflict.
 */
export function decidePull(local: AnyRecord | undefined, hasPendingChange: boolean, serverVersion: number): PullAction {
  if (!local) return 'insert';
  if (hasPendingChange) return 'keep';
  return serverVersion > local.serverVersion ? 'replace' : 'keep';
}

/** Builds the cloud document for a local record. Timestamps are set by the server. */
export function toCloudWrite(record: AnyRecord, server: CloudDoc | null): CloudWrite {
  const data: Record<string, unknown> = { ...record };
  delete data.serverVersion;
  data.createdAt = server?.data.createdAt ?? SERVER_TIMESTAMP;
  data.updatedAt = SERVER_TIMESTAMP;
  data.deletedAt = record.deletedAt ? SERVER_TIMESTAMP : null;
  return data;
}

/**
 * Runs inside one transaction: read the server document, refuse the write if the server moved on,
 * otherwise write the local record with the new version.
 */
export async function pushInTransaction(tx: TxStore, input: PushInput): Promise<PushOutcome> {
  const { collection, docId, record } = input;
  const server = await tx.read(collection, docId);
  if (serverMovedSince(record.serverVersion, server)) {
    if (sameContent(record, server)) return { status: 'applied', version: server.version };
    return { status: 'conflict', server };
  }
  tx.write(collection, docId, toCloudWrite(record, server));
  return { status: 'applied', version: record.version };
}
