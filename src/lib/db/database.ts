import Dexie, { type Table } from 'dexie';
import type {
  AnyRecord,
  CollectionName,
  ConflictRecord,
  DocumentRecord,
  NoteRecord,
  OutboxEntry,
  ProgressRecord,
  ProjectRecord,
  RoutineRecord,
  RoutineTaskRecord,
  SettingsRecord,
  SyncCursorRecord,
  ThoughtRecord,
  UserProfileRecord,
} from '@/types/records';

export const databaseName = (uid: string): string => `rx-office:${uid}`;

/**
 * Per-user local database (IndexedDB). The UI reads from here; Firestore is the sync target.
 * One database per uid, so a second account on the same device never sees the first one's data.
 */
export class RxOfficeDatabase extends Dexie {
  declare thoughts: Table<ThoughtRecord, string>;
  declare notes: Table<NoteRecord, string>;
  declare routines: Table<RoutineRecord, string>;
  declare routine_tasks: Table<RoutineTaskRecord, string>;
  // The "tables" collection is reached through db.table('tables'): Dexie itself owns the `tables` property.
  declare documents: Table<DocumentRecord, string>;
  declare projects: Table<ProjectRecord, string>;
  declare progress: Table<ProgressRecord, string>;
  declare settings: Table<SettingsRecord, string>;
  declare user_profiles: Table<UserProfileRecord, string>;
  declare outbox: Table<OutboxEntry, string>;
  declare conflicts: Table<ConflictRecord, string>;
  declare sync_cursors: Table<SyncCursorRecord, string>;

  constructor(
    readonly uid: string,
    name: string = databaseName(uid),
  ) {
    super(name);
    this.version(1).stores({
      thoughts: 'id, updatedAt',
      notes: 'id, updatedAt',
      routines: 'id, updatedAt',
      routine_tasks: 'id, updatedAt',
      tables: 'id, updatedAt',
      documents: 'id, updatedAt',
      projects: 'id, updatedAt',
      progress: 'id, updatedAt',
      settings: 'id, updatedAt',
      user_profiles: 'id, updatedAt',
      outbox: 'key, nextAttemptAt, enqueuedAt',
      conflicts: 'id, detectedAt',
    });
    // Version 2 adds the incremental-sync cursors. Existing databases upgrade in place; no data changes.
    this.version(2).stores({
      sync_cursors: 'collection',
    });
  }
}

/** Untyped-by-collection view of a table, for code that works across collections. */
export function tableFor(db: RxOfficeDatabase, collection: CollectionName): Table<AnyRecord, string> {
  return db.table(collection) as Table<AnyRecord, string>;
}
