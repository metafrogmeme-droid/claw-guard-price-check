// How recent a token's last trade was, from the trade counts of its pools, when no last trade time is given.
import { describe, expect, it } from 'vitest';

import { tradeAge, TRADE_WINDOWS } from '../src/check/freshness.js';
import type { TopPool } from '../src/coingecko/types.js';

const FETCHED = '2026-12-12T17:00:00.000Z';
const at = (minutesAfter: number): Date => new Date(Date.parse(FETCHED) + minutesAfter * 60_000);

/** A pool with these trade counts, by window in minutes. */
function pool(counts: Partial<Record<(typeof TRADE_WINDOWS)[number], number>>): TopPool {
  return {
    address: 'So11111111111111111111111111111111111111112',
    name: 'X / USDC',
    dex: 'raydium',
    reserveUsd: '1000',
    createdAt: '2026-01-01T00:00:00Z',
    trades: TRADE_WINDOWS.filter((w) => counts[w] !== undefined).map((w) => ({
      minutes: w,
      count: counts[w] ?? 0,
    })),
  };
}

describe('trade age from trade counts', () => {
  it('fresh: the smallest window with a trade, plus the time since the answer was fetched, is within the limit', () => {
    const pools = [pool({ 5: 0, 15: 0, 30: 3, 60: 9 }), pool({ 5: 0, 15: 2, 30: 2 })];
    expect(tradeAge(pools, FETCHED, at(0), 60)).toEqual({
      kind: 'fresh',
      windowMin: 15,
      withinMs: 15 * 60_000,
    });
    expect(tradeAge(pools, FETCHED, at(45), 60)).toEqual({
      kind: 'fresh',
      windowMin: 15,
      withinMs: 60 * 60_000,
    });
  });

  it('stale: no trade in any pool over a window at least as long as the limit', () => {
    const quiet = [pool({ 5: 0, 15: 0, 30: 0, 60: 0, 360: 4, 1440: 9 }), pool({ 60: 0 })];
    expect(tradeAge(quiet, FETCHED, at(0), 60)).toEqual({
      kind: 'stale',
      windowMin: 60,
      quietMs: 60 * 60_000,
    });
    expect(tradeAge([pool({ 1440: 0 })], FETCHED, at(1), 90)).toEqual({
      kind: 'stale',
      windowMin: 1440,
      quietMs: 1441 * 60_000,
    });
    // the time since the fetch counts: no trade in 30 min, fetched 31 min ago, is older than an hour
    expect(tradeAge([pool({ 30: 0 })], FETCHED, at(31), 60)).toEqual({
      kind: 'stale',
      windowMin: 30,
      quietMs: 61 * 60_000,
    });
  });

  it('unknown: no counts at all, or counts that cannot tell either way', () => {
    expect(tradeAge([], FETCHED, at(0), 60)).toEqual({ kind: 'unknown' });
    expect(tradeAge([pool({})], FETCHED, at(0), 60)).toEqual({ kind: 'unknown' });
    // a trade within 6 h but none within 1 h, against a 2 h limit
    expect(tradeAge([pool({ 60: 0, 360: 5 })], FETCHED, at(0), 120)).toEqual({ kind: 'unknown' });
    // a trade within 5 min, fetched so long ago that the bound passes the limit
    expect(tradeAge([pool({ 5: 1 })], FETCHED, at(58), 60)).toEqual({ kind: 'unknown' });
    expect(tradeAge([pool({ 5: 1 })], 'not a time', at(0), 60)).toEqual({ kind: 'unknown' });
  });

  it('a fetch time after the clock counts as no time passed', () => {
    expect(tradeAge([pool({ 5: 1 })], FETCHED, at(-1), 60)).toEqual({
      kind: 'fresh',
      windowMin: 5,
      withinMs: 5 * 60_000,
    });
  });
});
