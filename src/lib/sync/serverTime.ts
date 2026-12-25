import type { ServerTime } from '@/types/records';

const NANOS_PER_MILLI = 1_000_000;
const NANOS_PER_SECOND = 1_000_000_000;

/** The earliest server time. The cursor before anything has been pulled, and the floor for shifted times. */
export const SERVER_TIME_START: ServerTime = { seconds: 0, nanos: 0 };

/**
 * Orders two server times exactly: by seconds, then by nanoseconds. It never converts to milliseconds,
 * so two documents committed in the same millisecond still order correctly.
 */
export function compareServerTime(a: ServerTime, b: ServerTime): number {
  if (a.seconds !== b.seconds) return a.seconds < b.seconds ? -1 : 1;
  if (a.nanos !== b.nanos) return a.nanos < b.nanos ? -1 : 1;
  return 0;
}

/** The exact server time for whole epoch milliseconds, such as a Date's getTime(). */
export function serverTimeFromMillis(ms: number): ServerTime {
  if (!Number.isInteger(ms) || ms < 0) throw new RangeError(`expected whole epoch milliseconds, got ${ms}`);
  return { seconds: Math.floor(ms / 1000), nanos: (ms % 1000) * NANOS_PER_MILLI };
}

/**
 * Moves a server time by a whole number of milliseconds, using integer nanosecond arithmetic. It never goes
 * below the epoch. The result is exact, so a five-minute lookback lands on the same nanosecond every time.
 */
export function shiftServerTime(time: ServerTime, deltaMs: number): ServerTime {
  if (!Number.isInteger(deltaMs)) throw new RangeError(`expected whole milliseconds, got ${deltaMs}`);
  let nanos = time.nanos + deltaMs * NANOS_PER_MILLI;
  let carry = Math.floor(nanos / NANOS_PER_SECOND);
  nanos -= carry * NANOS_PER_SECOND;
  // Guard against any rounding in the division above.
  if (nanos < 0) {
    nanos += NANOS_PER_SECOND;
    carry -= 1;
  } else if (nanos >= NANOS_PER_SECOND) {
    nanos -= NANOS_PER_SECOND;
    carry += 1;
  }
  const seconds = time.seconds + carry;
  return seconds < 0 ? SERVER_TIME_START : { seconds, nanos };
}

/**
 * Reads a Firestore Timestamp, or anything with its seconds and nanoseconds fields. Returns null for a missing
 * or malformed value, so one bad document cannot move the cursor.
 */
export function serverTimeFromTimestamp(value: unknown): ServerTime | null {
  const candidate = value as { seconds?: unknown; nanoseconds?: unknown } | null | undefined;
  const seconds = candidate?.seconds;
  const nanos = candidate?.nanoseconds;
  if (typeof seconds !== 'number' || typeof nanos !== 'number') return null;
  if (!Number.isInteger(seconds) || !Number.isInteger(nanos)) return null;
  if (seconds < 0 || nanos < 0 || nanos >= NANOS_PER_SECOND) return null;
  return { seconds, nanos };
}

/**
 * Converts a cursor saved by the previous version (fractional epoch milliseconds) to an exact server time,
 * one whole millisecond earlier. The old value could sit a fraction of a millisecond away from the true time,
 * so starting a full millisecond back means no document is skipped. The cost is one small re-read, once.
 */
export function serverTimeFromLegacyMs(ms: number): ServerTime | null {
  if (!Number.isFinite(ms) || ms < 0) return null;
  return shiftServerTime(serverTimeFromMillis(Math.floor(ms)), -1);
}

/** An ISO timestamp from a local record (millisecond precision) as an exact server time, or null if it does not parse. */
export function serverTimeFromIso(iso: string): ServerTime | null {
  const ms = Date.parse(iso);
  return Number.isFinite(ms) && ms >= 0 ? serverTimeFromMillis(ms) : null;
}
