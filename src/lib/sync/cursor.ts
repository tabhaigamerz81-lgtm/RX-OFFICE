import type { ServerTime, SyncCursorRecord } from '@/types/records';
import type { PullFilter, RemoteDoc } from './remote';
import { compareServerTime, serverTimeFromLegacyMs, shiftServerTime } from './serverTime';

/** How often the safety pass runs while the app is open. */
export const SAFETY_INTERVAL_MS = 10 * 60_000;

/**
 * How far back the safety pass re-reads. A document can be committed with an updatedAt earlier than
 * a newer document that is already visible. The normal pull would then skip it, so the safety pass
 * re-reads this window. It covers any visibility delay shorter than this value.
 */
export const SAFETY_LOOKBACK_MS = 5 * 60_000;

/**
 * The pull position of a collection, exact to the nanosecond, or null before anything has been pulled.
 * A row saved by the previous version holds `cursorMs` instead. It is converted here, and the next write drops it.
 */
export function cursorOf(state: SyncCursorRecord | undefined): ServerTime | null {
  if (!state) return null;
  if (state.cursor) return state.cursor;
  return state.cursorMs === undefined ? null : serverTimeFromLegacyMs(state.cursorMs);
}

/**
 * Chooses the pull query for one collection.
 * - No cursor yet: a full read (first sync on this device).
 * - Safety pass due: re-read the lookback window behind the cursor.
 * - Otherwise: only documents updated strictly after the cursor.
 */
export function planPull(state: SyncCursorRecord | undefined, safetyDue: boolean): PullFilter {
  const cursor = cursorOf(state);
  if (!cursor) return { kind: 'all' };
  if (safetyDue) return { kind: 'atOrAfter', at: shiftServerTime(cursor, -SAFETY_LOOKBACK_MS) };
  return { kind: 'after', at: cursor };
}

/**
 * Moves the cursor to the newest updatedAt in a pull result, compared exactly. It never moves backwards.
 * Documents without a usable updatedAt are ignored.
 */
export function nextCursor(previous: ServerTime, docs: readonly Pick<RemoteDoc, 'updatedAt'>[]): ServerTime {
  let next = previous;
  for (const doc of docs) {
    if (doc.updatedAt && compareServerTime(doc.updatedAt, next) > 0) next = doc.updatedAt;
  }
  return next;
}
