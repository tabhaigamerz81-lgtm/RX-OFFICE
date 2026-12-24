import type { SyncCursorRecord } from '@/types/records';
import type { PullFilter, RemoteDoc } from './remote';

/** How often the safety pass runs while the app is open. */
export const SAFETY_INTERVAL_MS = 10 * 60_000;

/**
 * How far back the safety pass re-reads. A document can be committed with an updatedAt earlier than
 * a newer document that is already visible. The normal pull would then skip it, so the safety pass
 * re-reads this window. It covers any visibility delay shorter than this value.
 */
export const SAFETY_LOOKBACK_MS = 5 * 60_000;

/**
 * Chooses the pull query for one collection.
 * - No cursor yet: a full read (first sync on this device).
 * - Safety pass due: re-read the lookback window behind the cursor.
 * - Otherwise: only documents updated after the cursor.
 */
export function planPull(state: Pick<SyncCursorRecord, 'cursorMs'> | undefined, safetyDue: boolean): PullFilter {
  if (!state) return { kind: 'all' };
  if (safetyDue) return { kind: 'atOrAfter', ms: Math.max(0, state.cursorMs - SAFETY_LOOKBACK_MS) };
  return { kind: 'after', ms: state.cursorMs };
}

/** Moves the cursor to the newest updatedAt in a pull result. It never moves backwards. */
export function nextCursorMs(previous: number, docs: readonly Pick<RemoteDoc, 'updatedAtMs'>[]): number {
  let next = previous;
  for (const doc of docs) {
    if (Number.isFinite(doc.updatedAtMs) && doc.updatedAtMs > next) next = doc.updatedAtMs;
  }
  return next;
}
