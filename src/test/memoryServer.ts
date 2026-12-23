import { pushInTransaction, SERVER_TIMESTAMP, type CloudDoc, type TxStore } from '@/lib/sync/pushCore';
import type { RemoteDoc, RemoteStore } from '@/lib/sync/remote';
import type { CollectionName } from '@/types/records';

interface StoredDoc extends CloudDoc {
  collection: CollectionName;
  id: string;
}

const key = (collection: CollectionName, docId: string): string => `${collection}/${docId}`;
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/**
 * Test double for the cloud. It runs the same transactional push logic as the Firestore adapter
 * (pushInTransaction) against an in-memory map. It does NOT exercise Firestore itself: that needs
 * the emulator, which the sandbox cannot download. See tests/rules and TESTING_REPORT.md.
 */
export class MemoryServer {
  private readonly docs = new Map<string, StoredDoc>();
  private failuresLeft = 0;

  /** Makes the next `count` requests fail as if the backend were unreachable. */
  failNext(count: number): void {
    this.failuresLeft = count;
  }

  get(collection: CollectionName, docId: string): CloudDoc | undefined {
    const stored = this.docs.get(key(collection, docId));
    return stored ? { version: stored.version, data: clone(stored.data) } : undefined;
  }

  remote(): RemoteStore {
    return {
      pullCollection: async (collection: CollectionName): Promise<RemoteDoc[]> => {
        this.maybeFail();
        const rows: RemoteDoc[] = [];
        for (const stored of this.docs.values()) {
          if (stored.collection === collection) {
            rows.push({ id: stored.id, version: stored.version, data: clone(stored.data) });
          }
        }
        return rows;
      },
      push: async (input) => {
        this.maybeFail();
        return pushInTransaction(this.txStore(), input);
      },
    };
  }

  private maybeFail(): void {
    if (this.failuresLeft > 0) {
      this.failuresLeft -= 1;
      throw Object.assign(new Error('network unavailable'), { code: 'unavailable' });
    }
  }

  private txStore(): TxStore {
    return {
      read: async (collection, docId) => this.get(collection, docId) ?? null,
      write: (collection, docId, data) => {
        const now = new Date().toISOString();
        const stored: Record<string, unknown> = {};
        for (const [field, value] of Object.entries(data)) {
          stored[field] = value === SERVER_TIMESTAMP ? now : value;
        }
        this.docs.set(key(collection, docId), {
          collection,
          id: docId,
          version: Number(stored.version),
          data: stored,
        });
      },
    };
  }
}
