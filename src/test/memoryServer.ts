import { pushInTransaction, SERVER_TIMESTAMP, type CloudDoc, type TxStore } from '@/lib/sync/pushCore';
import type { PullFilter, RemoteDoc, RemoteStore } from '@/lib/sync/remote';
import { compareServerTime } from '@/lib/sync/serverTime';
import type { CollectionName, ServerTime } from '@/types/records';

interface StoredDoc extends CloudDoc {
  collection: CollectionName;
  id: string;
  /** Server commit time, exact to the microsecond like Firestore's. Queries filter on this, as Firestore filters on updatedAt. */
  updatedAt: ServerTime;
}

const key = (collection: CollectionName, docId: string): string => `${collection}/${docId}`;
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

function matches(at: ServerTime, filter: PullFilter): boolean {
  if (filter.kind === 'all') return true;
  const order = compareServerTime(at, filter.at);
  return filter.kind === 'after' ? order > 0 : order >= 0;
}

/**
 * Test double for the cloud. It runs the same transactional push logic as the Firestore adapter
 * (pushInTransaction) against an in-memory map. It does NOT exercise Firestore itself: that needs
 * the emulator, which the sandbox cannot download. See tests/rules and TESTING_REPORT.md.
 *
 * Commits get a strictly increasing server time, like Firestore's commit timestamps, so incremental
 * pulls can be tested. Tests can also simulate two failures seen in production:
 * - a commit that becomes visible to queries late (holdNextCommit, then reveal);
 * - a commit that succeeds on the server while the response is lost (failAfterCommitNext).
 */
export class MemoryServer {
  private readonly docs = new Map<string, StoredDoc>();
  /** Keys committed but not yet visible to pull queries. */
  private readonly hidden = new Set<string>();
  private failuresLeft = 0;
  private failAfterCommitLeft = 0;
  private holdCommits = 0;
  private lastCommitMicros = 0;

  constructor(private readonly clock: () => number = () => Date.now()) {}

  /** Makes the next `count` requests fail before reaching the server, as if it were unreachable. */
  failNext(count: number): void {
    this.failuresLeft = count;
  }

  /** The next `count` pushes are committed, but the client gets an error instead of the response. */
  failAfterCommitNext(count: number): void {
    this.failAfterCommitLeft = count;
  }

  /** The next commit is stored, but pull queries do not see it until reveal() is called. */
  holdNextCommit(): void {
    this.holdCommits += 1;
  }

  /** Makes a held document visible to pull queries. */
  reveal(collection: CollectionName, docId: string): void {
    this.hidden.delete(key(collection, docId));
  }

  get(collection: CollectionName, docId: string): CloudDoc | undefined {
    const stored = this.docs.get(key(collection, docId));
    return stored ? { version: stored.version, data: clone(stored.data) } : undefined;
  }

  /** Writes raw fields straight to the server, bypassing the device. Used to simulate bad data. */
  inject(collection: CollectionName, docId: string, fields: Record<string, unknown>): void {
    this.txStore().write(collection, docId, { ...fields, updatedAt: SERVER_TIMESTAMP });
  }

  remote(): RemoteStore {
    return {
      pullCollection: async (collection: CollectionName, filter: PullFilter): Promise<RemoteDoc[]> => {
        this.maybeFail();
        const rows: RemoteDoc[] = [];
        for (const [mapKey, stored] of this.docs) {
          if (stored.collection !== collection || this.hidden.has(mapKey)) continue;
          if (!matches(stored.updatedAt, filter)) continue;
          rows.push({
            id: stored.id,
            version: stored.version,
            updatedAt: { ...stored.updatedAt },
            data: clone(stored.data),
          });
        }
        return rows;
      },
      push: async (input) => {
        this.maybeFail();
        const outcome = await pushInTransaction(this.txStore(), input);
        if (this.failAfterCommitLeft > 0) {
          this.failAfterCommitLeft -= 1;
          throw Object.assign(new Error('response lost after commit'), { code: 'unavailable' });
        }
        return outcome;
      },
    };
  }

  private maybeFail(): void {
    if (this.failuresLeft > 0) {
      this.failuresLeft -= 1;
      throw Object.assign(new Error('network unavailable'), { code: 'unavailable' });
    }
  }

  /**
   * The next commit time: strictly increasing, at microsecond resolution like Firestore. Several commits in
   * the same millisecond get distinct microseconds, which is the case a millisecond cursor gets wrong.
   */
  private nextCommitTime(): ServerTime {
    this.lastCommitMicros = Math.max(this.lastCommitMicros + 1, this.clock() * 1000);
    const micros = this.lastCommitMicros;
    return { seconds: Math.floor(micros / 1_000_000), nanos: (micros % 1_000_000) * 1000 };
  }

  private txStore(): TxStore {
    return {
      read: async (collection, docId) => this.get(collection, docId) ?? null,
      write: (collection, docId, data) => {
        const updatedAt = this.nextCommitTime();
        // The document body carries millisecond precision, as the app's records do.
        const iso = new Date(updatedAt.seconds * 1000 + Math.floor(updatedAt.nanos / 1_000_000)).toISOString();
        const stored: Record<string, unknown> = {};
        for (const [field, value] of Object.entries(data)) {
          stored[field] = value === SERVER_TIMESTAMP ? iso : value;
        }
        const mapKey = key(collection, docId);
        this.docs.set(mapKey, {
          collection,
          id: docId,
          version: Number(stored.version),
          updatedAt,
          data: stored,
        });
        if (this.holdCommits > 0) {
          this.holdCommits -= 1;
          this.hidden.add(mapKey);
        } else {
          this.hidden.delete(mapKey);
        }
      },
    };
  }
}
