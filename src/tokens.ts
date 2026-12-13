// The tokens the gate knows without asking anyone: USDC, USDT and wrapped SOL, by mint address. They are what an
// agent usually pays with, so a check can turn "50" into raw units of them without a data call. Any other
// token is looked up (src/check/resolve.ts). Sizes in whole tokens become raw units exactly, never through a
// floating-point number.
import { USDC_MINT, USDT_MINT } from './check/policy.js';
import { U64_MAX } from './quote/request.js';

/** Wrapped SOL: the mint swaps use for SOL. */
export const WSOL_MINT = 'So11111111111111111111111111111111111111112';

export interface KnownToken {
  readonly symbol: string;
  readonly mint: string;
  readonly decimals: number;
  readonly coingeckoId: string;
  /** Other Coingecko ids that name the same mint. */
  readonly otherIds: readonly string[];
}

export const KNOWN_TOKENS: readonly KnownToken[] = [
  { symbol: 'USDC', mint: USDC_MINT, decimals: 6, coingeckoId: 'usd-coin', otherIds: [] },
  { symbol: 'USDT', mint: USDT_MINT, decimals: 6, coingeckoId: 'tether', otherIds: [] },
  { symbol: 'SOL', mint: WSOL_MINT, decimals: 9, coingeckoId: 'solana', otherIds: ['wrapped-solana'] },
];

/** The known token with this mint, Coingecko id or symbol (any letter case), or undefined. */
export function knownToken(name: string): KnownToken | undefined {
  const lower = name.toLowerCase();
  return KNOWN_TOKENS.find(
    (t) =>
      t.mint === name ||
      t.coingeckoId === name ||
      t.otherIds.includes(name) ||
      (lower !== '' && t.symbol.toLowerCase() === lower),
  );
}

/** A size in whole tokens: digits, with an optional fraction after a dot. */
const SIZE = /^(\d+)(?:\.(\d+))?$/;

/**
 * Raw units for a size in whole tokens of a token with `decimals` decimals. Throws RangeError on a size that is
 * not a plain decimal above zero, has more places than the token, or is above the largest token amount.
 */
export function rawAmount(size: string, decimals: number): bigint {
  const m = SIZE.exec(size);
  if (m === null) throw new RangeError('the size is not a plain number such as 50 or 0.5');
  const fraction = m[2] ?? '';
  if (fraction.length > decimals) {
    throw new RangeError(`the size has more decimal places than the token's ${decimals}`);
  }
  const raw = BigInt(`${m[1] ?? '0'}${fraction.padEnd(decimals, '0')}`);
  if (raw < 1n) throw new RangeError('the size is not above zero');
  if (raw > U64_MAX) throw new RangeError('the size is above the largest token amount');
  return raw;
}
