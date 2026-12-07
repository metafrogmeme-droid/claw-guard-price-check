// Tokenized stocks. Coingecko's stock list gives each stock's own symbol ("TSLA"); the tokens of a stock carry
// that symbol with a short issuer suffix ("TSLAx", "TSLAon"). A token whose symbol starts with a stock's symbol
// and has at most MAX_SYMBOL_SUFFIX characters more may be a token of that stock. Whether it is one, and on
// which Solana mints, is then read from the stock's own Coingecko entry: only a token of the stock with exactly
// that symbol counts, and only the Solana mints Coingecko lists for such tokens are the real ones.
import { isKey } from '../chain/solana/base58.js';
import type { RwaAsset, RwaListItem, RwaToken } from '../coingecko/types.js';

/** At most this many characters after the stock's symbol: "x" in TSLAx, "on" in TSLAon. */
export const MAX_SYMBOL_SUFFIX = 2;

/**
 * The stock whose symbol `symbol` starts with, leaving at most MAX_SYMBOL_SUFFIX more characters; the longest
 * stock symbol wins (TSLAx is Tesla's, not TSL's). Letter case is ignored. Undefined when no stock fits.
 */
export function stockFor(symbol: string, stocks: readonly RwaListItem[]): RwaListItem | undefined {
  const s = symbol.toLowerCase();
  let best: RwaListItem | undefined;
  for (const stock of stocks) {
    const own = stock.symbol.toLowerCase();
    if (own === '' || !s.startsWith(own) || s.length - own.length > MAX_SYMBOL_SUFFIX) continue;
    if (best === undefined || own.length > best.symbol.length) best = stock;
  }
  return best;
}

/** The tokens of an asset with exactly this symbol, letter case ignored. */
export function tokensWithSymbol(asset: RwaAsset, symbol: string): RwaToken[] {
  const s = symbol.toLowerCase();
  return s === '' ? [] : asset.tokens.filter((t) => t.symbol.toLowerCase() === s);
}

/** The Solana mints Coingecko lists for the asset's tokens with exactly this symbol. */
export function listedMints(asset: RwaAsset, symbol: string): string[] {
  return tokensWithSymbol(asset, symbol).flatMap((t) => {
    const mint = t.platforms['solana'];
    return isKey(mint) ? [mint] : [];
  });
}
