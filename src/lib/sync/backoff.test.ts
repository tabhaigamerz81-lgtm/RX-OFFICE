import { describe, expect, it } from 'vitest';
import { backoffDelayMs } from './backoff';

describe('backoffDelayMs', () => {
  it('doubles the delay each attempt, with equal jitter', () => {
    const lowest = () => 0; // half of the exponential delay
    const highest = () => 1; // the full exponential delay
    expect(backoffDelayMs(1, { random: lowest, baseMs: 2_000 })).toBe(1_000);
    expect(backoffDelayMs(1, { random: highest, baseMs: 2_000 })).toBe(2_000);
    expect(backoffDelayMs(2, { random: highest, baseMs: 2_000 })).toBe(4_000);
    expect(backoffDelayMs(3, { random: highest, baseMs: 2_000 })).toBe(8_000);
  });

  it('never exceeds the maximum', () => {
    expect(backoffDelayMs(30, { random: () => 1, maxMs: 300_000 })).toBe(300_000);
  });

  it('stays within [half, full] of the exponential value', () => {
    for (let attempt = 1; attempt <= 10; attempt += 1) {
      const exponential = Math.min(300_000, 2_000 * 2 ** (attempt - 1));
      const delay = backoffDelayMs(attempt, { random: Math.random });
      expect(delay).toBeGreaterThanOrEqual(exponential / 2);
      expect(delay).toBeLessThanOrEqual(exponential);
    }
  });
});
