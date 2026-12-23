import type { RxOfficeDatabase } from '@/lib/db/database';
import { tableFor } from '@/lib/db/database';
import { outboxKey } from '@/lib/db/repository';
import { logError } from '@/lib/logger';
import { COLLECTIONS, type OutboxEntry } from '@/types/records';
import { backoffDelayMs } from './backoff';
import { fromCloudDoc } from './mapping';
import { decidePull, type PushOutcome } from './pushCore';
import type { RemoteStore } from './remote';
import { useSyncStatus } from './syncStatusStore';

const REMOTE_TIMEOUT_MS = 20_000;

export interface SyncEngineOptions {
  db: RxOfficeDatabase;
  remote: RemoteStore;
  pollIntervalMs?: number;
  debounceMs?: number;
  random?: () => number;
  now?: () => Date;
}

/**
 * Pushes queued local changes to the cloud and pulls remote changes down.
 * Local writes never wait for this engine: it runs when online, on an interval, and after writes.
 */
export class SyncEngine {
  private readonly db: RxOfficeDatabase;
  private readonly remote: RemoteStore;
  private readonly pollIntervalMs: number;
  private readonly debounceMs: number;
  private readonly random: () => number;
  private readonly now: () => Date;
  private running = false;
  private listening = false;
  private stopped = false;
  private pollTimer: ReturnType<typeof setInterval> | undefined;
  private debounceTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(options: SyncEngineOptions) {
    this.db = options.db;
    this.remote = options.remote;
    this.pollIntervalMs = options.pollIntervalMs ?? 30_000;
    this.debounceMs = options.debounceMs ?? 500;
    this.random = options.random ?? Math.random;
    this.now = options.now ?? (() => new Date());
  }

  /** Starts background sync: an immediate cycle, the online event, and a periodic poll. */
  start(): void {
    if (this.listening) return;
    this.listening = true;
    this.stopped = false;
    window.addEventListener('online', this.handleOnline);
    window.addEventListener('offline', this.handleOffline);
    this.pollTimer = setInterval(() => void this.syncNow(), this.pollIntervalMs);
    void this.syncNow();
  }

  stop(): void {
    this.stopped = true;
    if (!this.listening) return;
    this.listening = false;
    window.removeEventListener('online', this.handleOnline);
    window.removeEventListener('offline', this.handleOffline);
    clearInterval(this.pollTimer);
    clearTimeout(this.debounceTimer);
  }

  /** Call after a local write so the queue drains soon instead of waiting for the next poll. */
  schedule(): void {
    if (this.stopped) return;
    clearTimeout(this.debounceTimer);
    this.debounceTimer = setTimeout(() => void this.syncNow(), this.debounceMs);
  }

  /** One sync cycle: push due changes, then pull. Overlapping calls are ignored. */
  async syncNow(): Promise<void> {
    if (this.stopped || this.running) return;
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
    }
  }

  /**
   * Resolves a conflict. 'keep-server' discards the local change.
   * 'keep-local' re-applies it on top of the current server version and pushes it.
   */
  async resolveConflict(id: string, resolution: 'keep-server' | 'keep-local'): Promise<void> {
    const conflict = await this.db.conflicts.get(id);
    if (!conflict || conflict.resolvedAt) return;
    const table = tableFor(this.db, conflict.collection);
    const at = this.now().toISOString();
    await this.db.transaction('rw', [table, this.db.outbox, this.db.conflicts], async () => {
      if (resolution === 'keep-server') {
        await table.put(conflict.serverSnapshot);
        await this.db.outbox.delete(id);
      } else {
        const base = conflict.serverSnapshot.version;
        await table.put({ ...conflict.localSnapshot, serverVersion: base, version: base + 1, updatedAt: at });
        await this.db.outbox.put({
          key: id,
          collection: conflict.collection,
          docId: conflict.docId,
          op: 'update',
          enqueuedAt: at,
          nextAttemptAt: at,
          attempts: 0,
          lastError: null,
        });
      }
      await this.db.conflicts.update(id, { resolvedAt: at, resolution });
    });
    await this.refreshCounts();
    this.schedule();
  }

  private readonly handleOnline = (): void => {
    useSyncStatus.getState().patch({ online: true });
    void this.syncNow();
  };

  private readonly handleOffline = (): void => {
    useSyncStatus.getState().patch({ online: false });
  };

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
      // If the user edited the record while the push was in flight, keep the queue entry for that edit.
      const unchangedSincePush = current !== undefined && current.version === local.version;

      if (outcome.status === 'applied') {
        if (current) await table.put({ ...current, serverVersion: outcome.version });
        if (unchangedSincePush) await this.db.outbox.delete(entry.key);
        return;
      }

      // Conflict: the server is newer. Keep the server version and surface the local change.
      const serverSnapshot = fromCloudDoc(entry.collection, entry.docId, outcome.server);
      await this.db.conflicts.put({
        id: entry.key,
        collection: entry.collection,
        docId: entry.docId,
        localSnapshot: current ?? local,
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

  private async pullAll(): Promise<void> {
    for (const collection of COLLECTIONS) {
      const docs = await withTimeout(this.remote.pullCollection(collection), REMOTE_TIMEOUT_MS);
      const table = tableFor(this.db, collection);
      await this.db.transaction('rw', [table, this.db.outbox], async () => {
        for (const doc of docs) {
          const local = await table.get(doc.id);
          const hasPending = (await this.db.outbox.get(outboxKey(collection, doc.id))) !== undefined;
          if (decidePull(local, hasPending, doc.version) === 'keep') continue;
          try {
            await table.put(fromCloudDoc(collection, doc.id, doc));
          } catch (error) {
            logError(`Skipped malformed server document ${collection}/${doc.id}`, error);
          }
        }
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
