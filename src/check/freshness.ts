// How recent a token's last trade was, from the trade counts of its pools. Coingecko's keyed onchain API gives
// a last trade time; GeckoTerminal's keyless one does not, but each pool says how many trades it had in the
// last 5, 15 and 30 minutes and 1, 6 and 24 hours before the answer was fetched. Those counts bound the age of
// the last trade both ways: a trade in a window means the last one is at most that old, none in a window means
// it is older, in the pools listed. The time since the fetch is added to both bounds.
import type { TopPool } from '../coingecko/types.js';

/** The trade-count windows the onchain API reports, in minutes: m5, m15, m30, h1, h6 and h24. */
export const TRADE_WINDOWS = [5, 15, 30, 60, 360, 1440] as const;

export type TradeAge =
  /** A trade in the last `windowMin` minutes before the fetch: the last one is at most `withinMs` old now. */
  | { readonly kind: 'fresh'; readonly windowMin: number; readonly withinMs: number }
  /** No trade in any pool in the last `windowMin` minutes before the fetch: none for at least `quietMs`. */
  | { readonly kind: 'stale'; readonly windowMin: number; readonly quietMs: number }
  /** No counts, or counts that do not decide it against the limit. */
  | { readonly kind: 'unknown' };

/** The total trades of the pools in a window, or undefined when no pool reports that window. */
function total(pools: readonly TopPool[], minutes: number): number | undefined {
  let sum: number | undefined;
  for (const p of pools) {
    const w = p.trades.find((t) => t.minutes === minutes);
    if (w !== undefined) sum = (sum ?? 0) + w.count;
  }
  return sum;
}

/**
 * Whether the last trade in `pools` is within `limitMin` minutes of `now`, from counts fetched at `fetchedAt`.
 * Fresh needs a trade in a window short enough; stale needs a window at least that long with no trade at all.
 */
export function tradeAge(
  pools: readonly TopPool[],
  fetchedAt: string,
  now: Date,
  limitMin: number,
): TradeAge {
  const fetched = Date.parse(fetchedAt);
  if (Number.isNaN(fetched)) return { kind: 'unknown' };
  const since = Math.max(0, now.getTime() - fetched);
  const limitMs = limitMin * 60_000;
  const counts = TRADE_WINDOWS.map((w) => ({ w, n: total(pools, w) }));
  const traded = counts.find((c) => c.n !== undefined && c.n > 0);
  if (traded !== undefined && traded.w * 60_000 + since <= limitMs) {
    return { kind: 'fresh', windowMin: traded.w, withinMs: traded.w * 60_000 + since };
  }
  // the longest window with no trade at all, below any window with one: the last trade is older than it
  const quiet = counts.filter((c) => c.n === 0 && (traded === undefined || c.w < traded.w)).at(-1);
  if (quiet !== undefined && quiet.w * 60_000 + since >= limitMs) {
    return { kind: 'stale', windowMin: quiet.w, quietMs: quiet.w * 60_000 + since };
  }
  return { kind: 'unknown' };
}
