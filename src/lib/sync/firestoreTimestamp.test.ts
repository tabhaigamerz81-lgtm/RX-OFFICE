import { Timestamp } from 'firebase/firestore';
import { describe, expect, it } from 'vitest';
import { toFirestoreTimestamp } from './firestoreRemote';
import { serverTimeFromTimestamp } from './serverTime';

describe('Firestore timestamps keep their microseconds', () => {
  it('builds a query bound from seconds and nanoseconds, with nothing rounded', () => {
    const bound = toFirestoreTimestamp({ seconds: 1_798_000_000, nanos: 123_456_000 });
    expect(bound.seconds).toBe(1_798_000_000);
    expect(bound.nanoseconds).toBe(123_456_000);
  });

  it('reads a stored Timestamp back exactly, including its microseconds', () => {
    expect(serverTimeFromTimestamp(new Timestamp(1_798_000_000, 123_456_000))).toEqual({
      seconds: 1_798_000_000,
      nanos: 123_456_000,
    });
  });

  it('round-trips every microsecond within one millisecond', () => {
    for (let micro = 0; micro < 1000; micro += 1) {
      const nanos = 123_000_000 + micro * 1000;
      const at = serverTimeFromTimestamp(toFirestoreTimestamp({ seconds: 1_798_000_000, nanos }));
      expect(at).toEqual({ seconds: 1_798_000_000, nanos });
    }
  });
});
