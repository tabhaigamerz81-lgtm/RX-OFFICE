/** Collections under users/{uid}/ (Section 8 of the Phase 1 spec). */
export const COLLECTIONS = [
  'thoughts',
  'notes',
  'routines',
  'routine_tasks',
  'tables',
  'documents',
  'projects',
  'progress',
  'settings',
  'user_profiles',
] as const;

export type CollectionName = (typeof COLLECTIONS)[number];

/** Singleton document ids used by the Phase 1 settings and profile. */
export const PREFERENCES_ID = 'preferences';
export const PROFILE_ID = 'profile';

export type ThemeMode = 'system' | 'light' | 'dark';

/**
 * Fields every record carries. `serverVersion` is local-only sync metadata: the version
 * the server last confirmed for this record. It is never sent to Firestore.
 */
export interface BaseRecord {
  id: string;
  ownerId: string;
  createdAt: string;
  updatedAt: string;
  version: number;
  deletedAt: string | null;
  serverVersion: number;
}

export interface ThoughtRecord extends BaseRecord {
  body: string;
}
export interface NoteRecord extends BaseRecord {
  title: string;
  body: string;
  pinned: boolean;
}
export interface RoutineRecord extends BaseRecord {
  title: string;
  description: string;
  active: boolean;
}
export interface RoutineTaskRecord extends BaseRecord {
  routineId: string;
  title: string;
  done: boolean;
}
export interface TableRecord extends BaseRecord {
  name: string;
  columns: string[];
}
export interface DocumentRecord extends BaseRecord {
  title: string;
  body: string;
}
export interface ProjectRecord extends BaseRecord {
  name: string;
  status: 'active' | 'paused' | 'done';
}
export interface ProgressRecord extends BaseRecord {
  metric: string;
  value: number;
}
export interface SettingsRecord extends BaseRecord {
  theme: ThemeMode;
  accentColor: string;
}
export interface UserProfileRecord extends BaseRecord {
  displayName: string;
}

export interface RecordByCollection {
  thoughts: ThoughtRecord;
  notes: NoteRecord;
  routines: RoutineRecord;
  routine_tasks: RoutineTaskRecord;
  tables: TableRecord;
  documents: DocumentRecord;
  projects: ProjectRecord;
  progress: ProgressRecord;
  settings: SettingsRecord;
  user_profiles: UserProfileRecord;
}

export type AnyRecord = RecordByCollection[CollectionName];

/** The user-editable fields of a record collection (everything except the base fields). */
export type DomainOf<C extends CollectionName> = Omit<RecordByCollection[C], keyof BaseRecord>;

export type OutboxOp = 'create' | 'update' | 'delete';

/** One pending push per document, keyed by `${collection}/${docId}`. Holds the latest intent. */
export interface OutboxEntry {
  key: string;
  collection: CollectionName;
  docId: string;
  op: OutboxOp;
  enqueuedAt: string;
  nextAttemptAt: string;
  attempts: number;
  lastError: string | null;
}

/**
 * A Firestore server timestamp, kept exact as whole seconds plus nanoseconds. Firestore stores microseconds,
 * so milliseconds are too coarse: two documents written in the same millisecond must still order correctly.
 */
export interface ServerTime {
  seconds: number;
  /** 0 to 999,999,999. */
  nanos: number;
}

/**
 * Per-collection pull position for incremental sync. Written in the same transaction as the
 * records it covers, so a crash never leaves the cursor ahead of the data.
 * cursor: exact updatedAt of the newest server document seen so far (absent before the first pull).
 * cursorMs: the previous version's fractional-millisecond cursor. Read only, for rows saved before `cursor`
 * existed; it is dropped the next time the row is written. lastSafetyMs: last lookback pass (local clock).
 */
export interface SyncCursorRecord {
  collection: CollectionName;
  cursor?: ServerTime;
  cursorMs?: number;
  lastSafetyMs: number;
}

/** A local change that the server rejected because the server document had moved on. */
export interface ConflictRecord {
  id: string;
  collection: CollectionName;
  docId: string;
  localSnapshot: AnyRecord;
  serverSnapshot: AnyRecord;
  detectedAt: string;
  resolvedAt: string | null;
  resolution: 'keep-server' | 'keep-local' | null;
}

export const DEFAULT_ACCENT = '#2563eb';

export const DEFAULT_PREFERENCES: { theme: ThemeMode; accentColor: string } = {
  theme: 'system',
  accentColor: DEFAULT_ACCENT,
};
