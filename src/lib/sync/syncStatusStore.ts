import { create } from 'zustand';

export interface SyncStatus {
  online: boolean;
  syncing: boolean;
  pendingCount: number;
  conflictCount: number;
  lastSyncAt: string | null;
  lastError: string | null;
}

interface SyncStatusStore extends SyncStatus {
  patch: (changes: Partial<SyncStatus>) => void;
  reset: () => void;
}

const initialStatus = (): SyncStatus => ({
  online: typeof navigator === 'undefined' ? true : navigator.onLine,
  syncing: false,
  pendingCount: 0,
  conflictCount: 0,
  lastSyncAt: null,
  lastError: null,
});

export const useSyncStatus = create<SyncStatusStore>((set) => ({
  ...initialStatus(),
  patch: (changes) => set(changes),
  reset: () => set(initialStatus()),
}));
