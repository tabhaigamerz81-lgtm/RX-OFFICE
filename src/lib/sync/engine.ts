import type { RxOfficeDatabase } from '@/lib/db/database';
import { tableFor } from '@/lib/db/database';
import { outboxKey } from '@/lib/db/repository';
import { logError } from '@/lib/logger';
import { COLLECTIONS, type CollectionName, type OutboxEntry, type SyncCursorRecord } from '@/types/records';
import { backoffDelayMs } from './backoff';
import { cursorOf, nextCursor, planPull, SAFETY_INTERVAL_MS } from './cursor';
import { fromCloudDoc } from './mapping';
import { decidePull, type PushOutcome, sameLocalRecord } from './pushCore';
import type { RemoteStore } from './remote';
import { compareServerTime, SERVER_TIME_START, serverTimeFromIso, shiftServerTime } from './serverTime';
import { useSyncStatus } from './syncStatusStore';

const REMOTE_TIMEOUT_MS = 20_000;

/** What resolving a conflict did. 'newer-edit-kept' means a later local edit was kept and will sync. */
export type ResolveOutcome = 'resolved' | 'newer-edit-kept' | 'already-resolved';

/** Every conflict gets its own id, so a new conflict can never overwrite an earlier one for the same record. */
const newConflictId = (key: string): string => `${key}#${crypto.randomUUID()}`;

export interface SyncEngineOptions {
  db: RxOfficeDatabase;
  remote: RemoteStore;
  pollIntervalMs?: number;
  debounceMs?: number;
  safetyIntervalMs?: number;
  random?: () => number;
  now?: () => Date;
}

/**
 * Pushes queued local changes to the cloud and pulls remote changes down.
 * Local writes never wait for this engine: it runs when online, on an interval while the app is
 * visible, after writes, and when the device reconnects or the app becomes visible again.
 * Pulls are incremental: each collection only fetches documents updated since its stored cursor.
 */
export class SyncEngine {
  private readonly db: RxOfficeDatabase;
  private readonly remote: RemoteStore;
  private readonly pollIntervalMs: number;
  private readonly debounceMs: number;
  private readonly safetyIntervalMs: number;
  private readonly random: () => number;
  private readonly now: () => Date;
  private running = false;
  /** Set when sync is requested during a running cycle, so that request is not dropped. */
  private rerunRequested = false;
  /** Set on reconnect: the next pull re-reads the lookback window for every collection. */
  private safetyRequested = false;
  private listening = false;
  private stopped = false;
  private pollTimer: ReturnType<typeof setInterval> | undefined;
  private debounceTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(options: SyncEngineOptions) {
    this.db = options.db;
    this.remote = options.remote;
    this.pollIntervalMs = options.pollIntervalMs ?? 30_000;
    this.debounceMs = options.debounceMs ?? 500;
    this.safetyIntervalMs = options.safetyIntervalMs ?? SAFETY_INTERVAL_MS;
    this.random = options.random ?? Math.random;
    this.now = options.now ?? (() => new Date());
  }

  /** Starts background sync: an immediate cycle, the online event, and a poll while the app is visible. */
  start(): void {
    if (this.listening) return;
    this.listening = true;
    this.stopped = false;
    window.addEventListener('online', this.handleOnline);
    window.addEventListener('offline', this.handleOffline);
    document.addEventListener('visibilitychange', this.handleVisibility);
    if (document.visibilityState !== 'hidden') this.startPolling();
    void this.syncNow();
  }

  stop(): void {
    this.stopped = true;
    if (!this.listening) return;
    this.listening = false;
    window.removeEventListener('online', this.handleOnline);
    window.removeEventListener('offline', this.handleOffline);
    document.removeEventListener('visibilitychange', this.handleVisibility);
    this.stopPolling();
    clearTimeout(this.debounceTimer);
  }

  /** True while the periodic poll is scheduled. It is paused while the app is hidden. */
  get polling(): boolean {
    return this.pollTimer !== undefined;
  }

  /** Call after a local write so the queue drains soon instead of waiting for the next poll. */
  schedule(): void {
    if (this.stopped) return;
    clearTimeout(this.debounceTimer);
    this.debounceTimer = setTimeout(() => void this.syncNow(), this.debounceMs);
  }

  /**
   * One sync cycle: push due changes, then pull. A call made during a running cycle is not dropped:
   * the cycle runs once more when the current one finishes.
   */
  async syncNow(): Promise<void> {
    if (this.stopped) return;
    if (this.running) {
      this.rerunRequested = true;
      return;
    }
    if (!navigator.onLine) {
      useSyncStatus.getState().patch({ online: false });
      await this.refreshCounts();
      return;
    }
    this.running = true;
    useSyncStatus.getState().patch({ online: true, syncing: true });
    try {
      await this.pushDue();
      await this.pullAll();
      if (!this.stopped) {
        useSyncStatus.getState().patch({ lastSyncAt: this.now().toISOString(), lastError: null });
      }
    } catch (error) {
      logError('Sync cycle failed; it will retry', error);
      if (!this.stopped) useSyncStatus.getState().patch({ lastError: describeSyncError(error) });
    } finally {
      this.running = false;
      await this.refreshCounts();
      if (!this.stopped) useSyncStatus.getState().patch({ syncing: false });
      if (this.rerunRequested && !this.stopped) {
        this.rerunRequested = false;
        void this.syncNow();
      }
    }
  }

  /**
   * Resolves one conflict. Each conflict is resolved on its own, and its snapshots stay in the table as history.
   * 'keep-server' discards the local version. 'keep-local' re-applies it on top of the server version and pushes it.
   * A newer local edit is never replaced or dropped by resolving an older conflict. If one is queued, it is kept,
   * syncs normally, and the result is 'newer-edit-kept'.
   */
  async resolveConflict(id: string, resolution: 'keep-server' | 'keep-local'): Promise<ResolveOutcome> {
    const found = await this.db.conflicts.get(id);
    if (!found || found.resolvedAt) return 'already-resolved';
    const { collection, docId } = found;
    const table = tableFor(this.db, collection);
    const key = outboxKey(collection, docId);
    const at = this.now().toISOString();

    const outcome = await this.db.transaction(
      'rw',
      [table, this.db.outbox, this.db.conflicts, this.db.sync_cursors],
      async (): Promise<ResolveOutcome> => {
        // Read again inside the transaction, so two resolutions of the same conflict cannot both apply.
        const conflict = await this.db.conflicts.get(id);
        if (!conflict || conflict.resolvedAt) return 'already-resolved';

        const local = await table.get(docId);
        const queued = await this.db.outbox.get(key);
        // The queued entry belongs to this conflict only while the record is exactly the conflicting version.
        const newerEditQueued =
          queued !== undefined && local !== undefined && !sameLocalRecord(local, conflict.localSnapshot);
        if (newerEditQueued) {
          await this.db.conflicts.update(id, { resolvedAt: at, resolution });
          return 'newer-edit-kept';
        }

        if (resolution === 'keep-server') {
          const server = conflict.serverSnapshot;
          // Never replace a copy that already holds a newer server version with an older snapshot.
          if (!local || local.serverVersion <= server.serverVersion) {
            await table.put(server);
            if (queued) await this.db.outbox.delete(key);
            // The cursor may already be past this snapshot, so rewind it: the next pull re-reads it and anything newer.
            await this.rewindCursor(collection, server.updatedAt);
          }
        } else {
          const base = conflict.serverSnapshot.version;
          await table.put({ ...conflict.localSnapshot, serverVersion: base, version: base + 1, updatedAt: at });
          await this.db.outbox.put({
            key,
            collection,
            docId,
            op: 'update',
            enqueuedAt: at,
            nextAttemptAt: at,
            attempts: 0,
            lastError: null,
          });
        }
        await this.db.conflicts.update(id, { resolvedAt: at, resolution });
        return 'resolved';
      },
    );
    await this.refreshCounts();
    this.schedule();
    return outcome;
  }

  /**
   * Moves a collection's cursor back to just before `updatedAt`. It only ever moves backwards, so nothing is skipped.
   * The ISO time in a local record has millisecond precision and is never later than the server time it came from,
   * so one whole millisecond earlier is always before the document.
   */
  private async rewindCursor(collection: CollectionName, updatedAt: string): Promise<void> {
    const state = await this.db.sync_cursors.get(collection);
    const current = cursorOf(state);
    if (!state || !current) return; // No cursor yet: the next pull is a full read anyway.
    const snapshotTime = serverTimeFromIso(updatedAt);
    const rewindTo = snapshotTime ? shiftServerTime(snapshotTime, -1) : SERVER_TIME_START;
    if (compareServerTime(current, rewindTo) > 0) {
      // Written in the exact format. The legacy cursorMs field is dropped here.
      await this.db.sync_cursors.put({ collection, cursor: rewindTo, lastSafetyMs: state.lastSafetyMs });
    }
  }

  private readonly handleOnline = (): void => {
    useSyncStatus.getState().patch({ online: true });
    // Documents committed while offline may have become visible out of order, so re-read the lookback window.
    this.safetyRequested = true;
    void this.syncNow();
  };

  private readonly handleOffline = (): void => {
    useSyncStatus.getState().patch({ online: false });
  };

  /**
   * Pauses the poll while the app is hidden, after one last cycle that pushes queued edits.
   * Resumes the poll and catches up as soon as the app is visible again.
   */
  private readonly handleVisibility = (): void => {
    if (this.stopped) return;
    if (document.visibilityState === 'hidden') {
      this.stopPolling();
    } else {
      this.startPolling();
    }
    void this.syncNow();
  };

  private startPolling(): void {
    if (this.pollTimer !== undefined) return;
    this.pollTimer = setInterval(() => void this.syncNow(), this.pollIntervalMs);
  }

  private stopPolling(): void {
    clearInterval(this.pollTimer);
    this.pollTimer = undefined;
  }

  private async pushDue(): Promise<void> {
    const due = await this.db.outbox
      .where('nextAttemptAt')
      .belowOrEqual(this.now().toISOString())
      .sortBy('enqueuedAt');
    for (const entry of due) {
      if (this.stopped) return;
      await this.pushEntry(entry);
    }
  }

  private async pushEntry(entry: OutboxEntry): Promise<void> {
    const table = tableFor(this.db, entry.collection);
    const local = await table.get(entry.docId);
    if (!local) {
      await this.db.outbox.delete(entry.key);
      return;
    }

    let outcome: PushOutcome;
    try {
      outcome = await withTimeout(
        this.remote.push({ collection: entry.collection, docId: entry.docId, record: local }),
        REMOTE_TIMEOUT_MS,
      );
    } catch (error) {
      await this.scheduleRetry(entry, error);
      return;
    }

    await this.db.transaction('rw', [table, this.db.conflicts, this.db.outbox], async () => {
      const current = await table.get(entry.docId);
      // The queue entry may be dropped only while the record is still exactly the version that was pushed.
      // An edit made during the push keeps its entry, so it is pushed on the next cycle.
      const unchangedSincePush = current !== undefined && sameLocalRecord(current, local);

      if (outcome.status === 'applied') {
        if (current) await table.put({ ...current, serverVersion: outcome.version });
        if (unchangedSincePush) await this.db.outbox.delete(entry.key);
        return;
      }

      // Conflict: the server rejected exactly the version that was pushed. It is stored as its own row, so an
      // earlier unresolved conflict on this record is kept too.
      const serverSnapshot = fromCloudDoc(entry.collection, entry.docId, outcome.server);
      await this.db.conflicts.add({
        id: newConflictId(entry.key),
        collection: entry.collection,
        docId: entry.docId,
        localSnapshot: local,
        serverSnapshot,
        detectedAt: this.now().toISOString(),
        resolvedAt: null,
        resolution: null,
      });
      if (unchangedSincePush) {
        await table.put(serverSnapshot);
        await this.db.outbox.delete(entry.key);
      }
    });
  }

  private async scheduleRetry(entry: OutboxEntry, error: unknown): Promise<void> {
    const attempts = entry.attempts + 1;
    const delay = backoffDelayMs(attempts, { random: this.random });
    const nextAttemptAt = new Date(this.now().getTime() + delay).toISOString();
    await this.db.outbox.update(entry.key, { attempts, nextAttemptAt, lastError: describeSyncError(error) });
    logError(`Push failed for ${entry.key} (attempt ${attempts}); retrying at ${nextAttemptAt}`, error);
  }

  /**
   * Incremental pull. Each collection fetches only documents updated since its cursor, and the
   * cursor moves in the same transaction as the records. The first pull of a collection reads it in
   * full. A safety pass (periodic, and after reconnecting) re-reads a lookback window behind the
   * cursor. See cursor.ts for the reasoning.
   */
  private async pullAll(): Promise<void> {
    // Take the reconnect request now. A reconnect that arrives during this cycle sets the flag again for the next one.
    const forceSafety = this.safetyRequested;
    this.safetyRequested = false;
    try {
      await this.pullCollections(forceSafety);
    } catch (error) {
      if (forceSafety) this.safetyRequested = true;
      throw error;
    }
  }

  private async pullCollections(forceSafety: boolean): Promise<void> {
    const nowMs = this.now().getTime();
    for (const collection of COLLECTIONS) {
      const table = tableFor(this.db, collection);
      const state = await this.db.sync_cursors.get(collection);
      // A clock that moved backwards (negative elapsed time) also counts as due, so the safety pass cannot stall.
      const elapsedMs = state ? nowMs - state.lastSafetyMs : Number.POSITIVE_INFINITY;
      const safetyDue = forceSafety || elapsedMs < 0 || elapsedMs >= this.safetyIntervalMs;

      const docs = await withTimeout(
        this.remote.pullCollection(collection, planPull(state, safetyDue)),
        REMOTE_TIMEOUT_MS,
      );
      // Written in the exact format. For a row saved by the previous version, this replaces its cursorMs.
      const cursor: SyncCursorRecord = {
        collection,
        cursor: nextCursor(cursorOf(state) ?? SERVER_TIME_START, docs),
        lastSafetyMs: safetyDue ? nowMs : (state?.lastSafetyMs ?? nowMs),
      };

      await this.db.transaction('rw', [table, this.db.outbox, this.db.sync_cursors], async () => {
        for (const doc of docs) {
          const local = await table.get(doc.id);
          const hasPending = (await this.db.outbox.get(outboxKey(collection, doc.id))) !== undefined;
          if (decidePull(local, hasPending, doc.version) === 'keep') continue;
          try {
            await table.put(fromCloudDoc(collection, doc.id, doc));
          } catch (error) {
            // A malformed document is logged and skipped. The cursor still moves past it, so it is not re-read every cycle.
            logError(`Skipped malformed server document ${collection}/${doc.id}`, error);
          }
        }
        await this.db.sync_cursors.put(cursor);
      });
    }
  }

  private async refreshCounts(): Promise<void> {
    if (this.stopped) return;
    try {
      const [pendingCount, conflictCount] = await Promise.all([
        this.db.outbox.count(),
        this.db.conflicts.filter((conflict) => conflict.resolvedAt === null).count(),
      ]);
      useSyncStatus.getState().patch({ pendingCount, conflictCount });
    } catch (error) {
      logError('Could not read sync counts', error);
    }
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Timed out waiting for the server')), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** User-facing sync message. Technical detail is logged separately. */
export function describeSyncError(error: unknown): string {
  const code = typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : '';
  if (code === 'permission-denied') {
    return 'The server rejected a change. Sign out and back in, or contact support.';
  }
  return 'Could not reach the server. Your changes are saved on this device and will sync automatically.';
}
