import { describe, expect, it } from 'vitest';
import {
  compareServerTime,
  SERVER_TIME_START,
  serverTimeFromIso,
  serverTimeFromLegacyMs,
  serverTimeFromMillis,
  serverTimeFromTimestamp,
  shiftServerTime,
} from './serverTime';

describe('exact server time', () => {
  it('orders by seconds, then by nanoseconds, so a difference inside one millisecond still counts', () => {
    const earlier = { seconds: 100, nanos: 123_456_000 };
    const later = { seconds: 100, nanos: 123_789_000 }; // same millisecond, later microseconds
    expect(compareServerTime(earlier, later)).toBe(-1);
    expect(compareServerTime(later, earlier)).toBe(1);
    expect(compareServerTime(earlier, { ...earlier })).toBe(0);
    expect(compareServerTime({ seconds: 101, nanos: 0 }, later)).toBe(1);
  });

  it('shifts across a second boundary without rounding', () => {
    expect(shiftServerTime({ seconds: 10, nanos: 0 }, -1)).toEqual({ seconds: 9, nanos: 999_000_000 });
    expect(shiftServerTime({ seconds: 10, nanos: 999_999_000 }, 1)).toEqual({ seconds: 11, nanos: 999_000 });
    expect(shiftServerTime({ seconds: 1_798_000_000, nanos: 123_456_000 }, -5 * 60_000)).toEqual({
      seconds: 1_797_999_700,
      nanos: 123_456_000,
    });
  });

  it('never shifts below the epoch', () => {
    expect(shiftServerTime({ seconds: 0, nanos: 500 }, -1)).toEqual(SERVER_TIME_START);
    expect(shiftServerTime({ seconds: 10, nanos: 0 }, -60_000)).toEqual(SERVER_TIME_START);
  });

  it('converts whole epoch milliseconds exactly, and refuses fractional ones', () => {
    expect(serverTimeFromMillis(1_798_000_000_123)).toEqual({ seconds: 1_798_000_000, nanos: 123_000_000 });
    expect(() => serverTimeFromMillis(1.5)).toThrow(RangeError);
    expect(() => shiftServerTime({ seconds: 1, nanos: 0 }, 0.5)).toThrow(RangeError);
  });

  it('keeps microseconds that a millisecond conversion would lose', () => {
    const exact = { seconds: 1_798_000_000, nanos: 123_456_000 };
    // The previous design: round to milliseconds, then back. The nanoseconds change, so a query bound would move.
    const viaMillis = serverTimeFromMillis(Math.floor(exact.seconds * 1000 + exact.nanos / 1e6));
    expect(viaMillis.nanos).not.toBe(exact.nanos);
    expect(serverTimeFromTimestamp({ seconds: exact.seconds, nanoseconds: exact.nanos })).toEqual(exact);
  });

  it('reads a Firestore timestamp exactly, and rejects malformed values', () => {
    expect(serverTimeFromTimestamp({ seconds: 1_798_000_000, nanoseconds: 123_456_000 })).toEqual({
      seconds: 1_798_000_000,
      nanos: 123_456_000,
    });
    expect(serverTimeFromTimestamp(null)).toBeNull();
    expect(serverTimeFromTimestamp(undefined)).toBeNull();
    expect(serverTimeFromTimestamp({ seconds: 1 })).toBeNull();
    expect(serverTimeFromTimestamp({ seconds: 1, nanoseconds: 1_000_000_000 })).toBeNull();
    expect(serverTimeFromTimestamp({ seconds: 1.5, nanoseconds: 0 })).toBeNull();
    expect(serverTimeFromTimestamp({ seconds: -1, nanoseconds: 0 })).toBeNull();
  });

  it('converts a legacy fractional-millisecond cursor to a time strictly before the value it came from', () => {
    const trueTime = { seconds: 1_798_000_000, nanos: 123_456_000 };
    const legacy = trueTime.seconds * 1000 + trueTime.nanos / 1e6; // 1798000000123.456
    const converted = serverTimeFromLegacyMs(legacy);
    expect(converted).toEqual({ seconds: 1_798_000_000, nanos: 122_000_000 });
    expect(compareServerTime(converted!, trueTime)).toBe(-1);
  });

  it('returns null for an unusable legacy cursor', () => {
    expect(serverTimeFromLegacyMs(Number.NaN)).toBeNull();
    expect(serverTimeFromLegacyMs(-1)).toBeNull();
  });

  it('reads an ISO record time at millisecond precision, and rejects text that is not a date', () => {
    expect(serverTimeFromIso('2026-12-23T03:30:00.123Z')).toEqual(
      serverTimeFromMillis(Date.parse('2026-12-23T03:30:00.123Z')),
    );
    expect(serverTimeFromIso('not a date')).toBeNull();
  });
});
