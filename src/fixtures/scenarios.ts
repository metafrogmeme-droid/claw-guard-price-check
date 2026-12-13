// The demo scenarios: real swaps whose answers were recorded together in fixtures/demo, so a check can run on
// them with no key and no network (fixture mode). Each buys a token with USDC at DEMO_SLIPPAGE_BPS, sized in
// whole USDC, and the token is named as a person would type it: a Coingecko id or a mint.

/** The slippage a check asks for when none is given, and the one every demo quote was recorded with. */
export const DEMO_SLIPPAGE_BPS = 50;

export interface Scenario {
  /** A short name, for listing. */
  readonly name: string;
  /** The token bought, as typed: a Coingecko id or a mint address. */
  readonly token: string;
  /** USDC paid, in whole USDC. */
  readonly size: string;
  /** What the scenario shows. */
  readonly note: string;
}

/** Mints of the demo tokens that have no Coingecko id: a look-alike, a pump.fun token a few minutes old, a young token. */
const NFLX_LOOKALIKE = 'NFLX7qV57zuVxCoHy3s1jiGZyALraLNwttbxdvmYJLJ';
const SNOWBALL = '5MeWu6iK8F4TkL6gV6CDzKngEzncSLNsBSfJM2GJpump';
const HEARTBEAT = '3yEaiiDXzAsvSkEpoksMH6UPMhoMym1bwDTfqyd4pump';

export const SCENARIOS: readonly Scenario[] = [
  {
    name: 'stock-token',
    token: 'tesla-xstock',
    size: '50',
    note: 'TSLAx, the Tesla xStock, on the mint Coingecko lists for it: priced against Pyth and Coingecko',
  },
  {
    name: 'stock-lookalike',
    token: NFLX_LOOKALIKE,
    size: '20',
    note: 'a token that calls itself NFLX, on a mint Coingecko does not list for any Netflix token',
  },
  {
    name: 'thin-new-token',
    token: SNOWBALL,
    size: '20',
    note: 'a pump.fun token a few minutes old, with about 1,400 USD of liquidity',
  },
  {
    name: 'young-token',
    token: HEARTBEAT,
    size: '20',
    note: 'a token half a day old, with liquidity just under 100,000 USD',
  },
  {
    name: 'large-trade',
    token: 'solana',
    size: '500',
    note: 'SOL for 500 USDC: a trade above the size that needs your OK',
  },
];

/** The scenario for a token and size, as typed; undefined when none was recorded for them. */
export function findScenario(token: string, size: string): Scenario | undefined {
  return SCENARIOS.find((s) => s.token === token && s.size === size);
}
