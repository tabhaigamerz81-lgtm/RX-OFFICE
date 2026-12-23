import { Link } from 'react-router';
import { useSyncStatus } from '@/lib/sync/syncStatusStore';

/** Shows offline state, pending changes and sync conflicts. Hidden when everything is in order. */
export function SyncBanner() {
  const online = useSyncStatus((state) => state.online);
  const pendingCount = useSyncStatus((state) => state.pendingCount);
  const conflictCount = useSyncStatus((state) => state.conflictCount);

  if (!online) {
    return (
      <div role="status" className="border-b border-amber-500/40 bg-amber-500/10 px-4 py-2 text-sm text-ink md:px-8">
        You&apos;re offline. Changes are saved on this device and will sync when you reconnect.
      </div>
    );
  }
  if (conflictCount > 0) {
    return (
      <div role="status" className="border-b border-danger/40 bg-danger/10 px-4 py-2 text-sm text-ink md:px-8">
        {conflictCount} sync {conflictCount === 1 ? 'conflict needs' : 'conflicts need'} your attention.{' '}
        <Link to="/settings#sync" className="font-medium text-accent underline underline-offset-2">
          Review in Settings
        </Link>
      </div>
    );
  }
  if (pendingCount > 0) {
    return (
      <div role="status" className="border-b border-line bg-surface px-4 py-2 text-sm text-muted md:px-8">
        {pendingCount} {pendingCount === 1 ? 'change is' : 'changes are'} waiting to sync.
      </div>
    );
  }
  return null;
}
