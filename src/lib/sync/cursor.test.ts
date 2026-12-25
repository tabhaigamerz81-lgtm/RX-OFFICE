import { describe, expect, it } from 'vitest';
import type { SyncCursorRecord } from '@/types/records';
import { cursorOf, nextCursor, planPull, SAFETY_LOOKBACK_MS } from './cursor';
import { SERVER_TIME_START } from './serverTime';

const at = (seconds: number, nanos: number) => ({ seconds, nanos });
const exactRow = (cursor: { seconds: number; nanos: number }): SyncCursorRecord => ({
  collection: 'notes',
  cursor,
  lastSafetyMs: 0,
});

describe('planPull: the pull query uses the exact cursor', () => {
  it('reads everything before the first pull', () => {
    expect(planPull(undefined, false)).toEqual({ kind: 'all' });
  });

  it('asks only for documents strictly after the cursor, to the nanosecond', () => {
    const cursor = at(1_798_000_000, 123_456_000);
    expect(planPull(exactRow(cursor), false)).toEqual({ kind: 'after', at: cursor });
  });

  it('passes a sub-millisecond cursor through unchanged, so the newest document is not read again on every poll', () => {
    // Rounding this to whole milliseconds would move the bound below the document, and it would be returned again.
    const filter = planPull(exactRow(at(1_798_000_000, 123_456_000)), false);
    expect(filter).toEqual({ kind: 'after', at: at(1_798_000_000, 123_456_000) });
  });

  it('the safety pass re-reads exactly the lookback window behind the cursor', () => {
    const cursor = at(1_798_000_000, 123_456_000);
    expect(planPull(exactRow(cursor), true)).toEqual({
      kind: 'atOrAfter',
      at: at(1_798_000_000 - SAFETY_LOOKBACK_MS / 1000, 123_456_000),
    });
  });

  it('clamps the safety lookback at the epoch', () => {
    expect(planPull(exactRow(at(10, 0)), true)).toEqual({ kind: 'atOrAfter', at: SERVER_TIME_START });
  });

  it('converts a row saved by the previous version before using it', () => {
    const legacy: SyncCursorRecord = { collection: 'notes', cursorMs: 1_798_000_000_123.456, lastSafetyMs: 0 };
    expect(cursorOf(legacy)).toEqual(at(1_798_000_000, 122_000_000));
    expect(planPull(legacy, false)).toEqual({ kind: 'after', at: at(1_798_000_000, 122_000_000) });
  });

  it('prefers the exact cursor when a row has both fields', () => {
    const both: SyncCursorRecord = { collection: 'notes', cursor: at(5, 1), cursorMs: 9_999, lastSafetyMs: 0 };
    expect(cursorOf(both)).toEqual(at(5, 1));
  });
});

describe('nextCursor: moves to the newest exact updatedAt', () => {
  it('orders two documents in the same millisecond by their microseconds', () => {
    const docs = [
      { updatedAt: at(100, 123_456_000) },
      { updatedAt: at(100, 123_789_000) },
      { updatedAt: at(100, 123_100_000) },
    ];
    expect(nextCursor(SERVER_TIME_START, docs)).toEqual(at(100, 123_789_000));
  });

  it('never moves backwards', () => {
    expect(nextCursor(at(200, 0), [{ updatedAt: at(100, 999_000_000) }])).toEqual(at(200, 0));
  });

  it('ignores documents without a usable updatedAt', () => {
    expect(nextCursor(at(1, 0), [{ updatedAt: null }])).toEqual(at(1, 0));
  });
});
