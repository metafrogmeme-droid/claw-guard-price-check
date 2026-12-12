// From what a person types to the swap a check runs on. A token is a mint, the symbol or Coingecko id of a
// known token (USDC, USDT, SOL), or any Coingecko id, whose coin entry gives its Solana mint. A size is in
// whole units of the token paid: USDC when buying, the token when selling. Nothing here is guessed: a token
// that cannot be placed, or a size that does not fit its decimals, is refused with the reason.
import { isKey } from '../chain/solana/base58.js';
import type { CoingeckoSource } from '../coingecko/types.js';
import { DEMO_SLIPPAGE_BPS } from '../fixtures/scenarios.js';
import { errorText } from '../http.js';
import { knownToken, rawAmount } from '../tokens.js';
import type { CheckRequest } from './pipeline.js';

export class ResolveError extends Error {
  /**
   * @param lookup true when a data lookup failed (a Coingecko id or a token's decimals), false when the input
   *   itself cannot be read.
   */
  constructor(
    message: string,
    readonly lookup = false,
  ) {
    super(message);
    this.name = 'ResolveError';
  }
}

export interface ResolvedToken {
  readonly mint: string;
  /** For display; undefined when nothing has said it yet. */
  readonly symbol: string | undefined;
  /** undefined when nothing has said it yet; read from the market data when a size needs it. */
  readonly decimals: number | undefined;
  /** How it was placed: "known token", "mint" or "Coingecko coin <id>". */
  readonly via: string;
}

/** A Coingecko coin id: lowercase letters, digits and dashes. */
const COIN_ID = /^[a-z0-9][a-z0-9-]{0,99}$/;

export async function resolveToken(name: string, coingecko: CoingeckoSource): Promise<ResolvedToken> {
  const typed = name.trim();
  const known = knownToken(typed);
  if (known !== undefined) {
    return { mint: known.mint, symbol: known.symbol, decimals: known.decimals, via: 'known token' };
  }
  const key: unknown = typed;
  if (isKey(key)) return { mint: key, symbol: undefined, decimals: undefined, via: 'mint' };
  if (!COIN_ID.test(typed)) {
    throw new ResolveError(
      `not a token: give a Solana mint, a Coingecko id (like tesla-xstock) or USDC, USDT or SOL`,
    );
  }
  let entry;
  try {
    entry = (await coingecko.coin(typed)).value;
  } catch (e) {
    throw new ResolveError(`the Coingecko id ${typed} could not be looked up: ${errorText(e)}`, true);
  }
  if (entry.solana === undefined) throw new ResolveError(`Coingecko lists no Solana mint for ${typed}`);
  return {
    mint: entry.solana.mint,
    symbol: entry.symbol.toUpperCase(),
    decimals: entry.solana.decimals,
    via: `Coingecko coin ${typed}`,
  };
}

export interface TokenCheck {
  /** The token to check, as typed. */
  readonly token: string;
  /** The size in whole units of what is paid: the other token when buying, this token when selling. */
  readonly size: string;
  /** buy (default): pay with `with` for the token. sell: pay with the token for `with`. */
  readonly side?: 'buy' | 'sell';
  /** The other token, as typed; USDC by default. */
  readonly with?: string;
  readonly slippageBps?: number;
}

export interface BuiltRequest {
  readonly request: CheckRequest;
  /** One line saying what the swap is. */
  readonly summary: string;
}

/** The token's decimals, from what resolved it or else from the market data of the pair. */
async function decimals(
  t: ResolvedToken,
  other: ResolvedToken,
  coingecko: CoingeckoSource,
): Promise<ResolvedToken> {
  if (t.decimals !== undefined) return t;
  try {
    const markets = await coingecko.tokens('solana', [t.mint, other.mint]);
    const m = markets.value.find((x) => x.address === t.mint);
    if (m !== undefined)
      return { ...t, decimals: m.decimals, symbol: t.symbol ?? (m.symbol === '' ? undefined : m.symbol) };
  } catch {
    // reported below: without decimals the size cannot be read
  }
  throw new ResolveError(
    `the decimals of ${t.mint} are not known, so a size in whole tokens cannot be read`,
    true,
  );
}

const named = (t: ResolvedToken): string => (t.symbol === undefined ? t.mint : `${t.symbol} (${t.mint})`);

export async function buildRequest(c: TokenCheck, coingecko: CoingeckoSource): Promise<BuiltRequest> {
  const token = await resolveToken(c.token, coingecko);
  const other = await resolveToken(c.with ?? 'USDC', coingecko);
  if (token.mint === other.mint) throw new ResolveError('the same token on both sides: nothing to swap');
  const sell = c.side === 'sell';
  const paid = sell ? await decimals(token, other, coingecko) : await decimals(other, token, coingecko);
  let amount: bigint;
  try {
    amount = rawAmount(c.size, paid.decimals ?? 0);
  } catch (e) {
    const why = errorText(e).includes('places')
      ? `more decimal places than ${paid.symbol ?? paid.mint} has (${String(paid.decimals)})`
      : errorText(e);
    throw new ResolveError(`size ${c.size.slice(0, 40)}: ${why}`);
  }
  const slippageBps = c.slippageBps ?? DEMO_SLIPPAGE_BPS;
  const request: CheckRequest = sell
    ? { inputMint: paid.mint, outputMint: other.mint, amount, slippageBps }
    : { inputMint: paid.mint, outputMint: token.mint, amount, slippageBps };
  const summary = sell
    ? `sell ${c.size} ${named(paid)} for ${other.symbol ?? other.mint}`
    : `buy ${named(token)} with ${c.size} ${paid.symbol ?? paid.mint}`;
  return { request, summary };
}
