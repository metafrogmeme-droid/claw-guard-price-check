// Retry-After, as both clients read it after a 429.
import { describe, expect, it } from 'vitest';

import { retryAfterSeconds } from '../src/http.js';

const NOW = Date.parse('2026-12-06T13:39:30.000Z');

describe('Retry-After', () => {
  it('reads whole seconds', () => {
    expect(retryAfterSeconds('30', NOW)).toBe(30);
    expect(retryAfterSeconds('0', NOW)).toBe(0);
    expect(retryAfterSeconds(' 12 ', NOW)).toBe(12);
  });

  it('reads an HTTP date, rounds up, and never goes below zero', () => {
    expect(retryAfterSeconds('Sun, 06 Dec 2026 13:40:00 GMT', NOW)).toBe(30);
    expect(retryAfterSeconds('Sun, 06 Dec 2026 13:40:00 GMT', NOW + 500)).toBe(30);
    expect(retryAfterSeconds('Sun, 06 Dec 2026 13:39:00 GMT', NOW)).toBe(0);
  });

  it('gives undefined for a missing or unreadable value', () => {
    for (const value of [null, '', '-5', '1.5', '1e3', 'soon', '0x10']) {
      expect(retryAfterSeconds(value, NOW), String(value)).toBeUndefined();
    }
  });
});
