// The rules of docs/PLAN.md section 6, on data the pipeline has gathered. Nothing here fetches anything: each
// function reads what it is given, adds figures to the report and raises the rules the data calls for. Every
// comparison is exact (src/check/decimal.ts), and a figure a rule needs that is missing raises
// DATA_UNAVAILABLE: a check never passes a rule it could not apply. The one exception is the top-10 holder
// share: without it the owner decides (HOLDER_DATA_UNAVAILABLE, a hold, Q15).
import type { RwaAsset, RwaListItem, TokenInfo, TokenMarket, TopPool } from '../coingecko/types.js';
import type { QuoteRequest, SwapQuote } from '../quote/types.js';
import type { Receipt } from '../receipts/receipt.js';
import type { Credit, Sourced } from '../sourced.js';
import { add, cmp, div, fromLimit, fromRaw, mul, parseDecimal, sub, type Ratio } from './decimal.js';
import { exactUsd, hours, minutes, percent, quoted, seconds, usd } from './format.js';
import type { PythFeed, PythPrice } from '../reference/pyth.js';
import { tradeAge, type TradeAge } from './freshness.js';
import type { Policy } from './policy.js';
import type { Report } from './report.js';

const ZERO: Ratio = { n: 0n, d: 1n };
const ONE: Ratio = { n: 1n, d: 1n };
const HUNDRED: Ratio = { n: 100n, d: 1n };

/** What the gate knows about the token bought as a tokenized stock. */
export type StockState =
  /** Its symbol is not the symbol of a token of any stock Coingecko lists. */
  | { readonly kind: 'none' }
  /** The stock data could not be read; DATA_UNAVAILABLE has been raised. */
  | { readonly kind: 'unknown' }
  /** Its symbol is the symbol of a token of `stock`: listed when the mint is one Coingecko lists for it. */
  | {
      readonly kind: 'listed' | 'not-listed';
      readonly stock: RwaListItem;
      readonly asset: Sourced<RwaAsset>;
      readonly symbol: string;
      /** The Solana mints Coingecko lists for the stock's tokens with this symbol. */
      readonly mints: readonly string[];
    };

export interface MarketData {
  readonly request: QuoteRequest;
  readonly quote: SwapQuote;
  readonly markets: Sourced<readonly TokenMarket[]>;
  /** Undefined when the call failed; DATA_UNAVAILABLE has been raised. */
  readonly info: Sourced<TokenInfo> | undefined;
  readonly stock: StockState;
  /** Pools lists read for tokens with no last trade time, by mint (see needsPoolList). */
  readonly poolLists?: ReadonlyMap<string, PoolList>;
  /** Pyth's price of the stock, for a listed stock token. */
  readonly reference?: StockReference;
}

/** Pyth's US equity feed of a stock and its latest price, or why there is none. */
export type StockReference =
  | {
      readonly ok: true;
      readonly feeds: Sourced<readonly PythFeed[]>;
      readonly feed: PythFeed;
      readonly price: Sourced<PythPrice>;
    }
  | { readonly ok: false; readonly why: string };

/** A token's pools list, or why it could not be read. */
export type PoolList =
  | { readonly ok: true; readonly value: Sourced<readonly TopPool[]> }
  | { readonly ok: false; readonly error: string };

/** The name of the service an answer came from, for findings. */
export function by(s: Sourced<unknown>): string {
  return s.provenance.provider === 'geckoterminal' ? 'GeckoTerminal' : 'Coingecko';
}

/**
 * Whether the pools list of a token is needed to tell the age of its price: there is no last trade time, and
 * its top pools show no trade within the limit.
 */
export function needsPoolList(
  market: TokenMarket | undefined,
  markets: Sourced<readonly TokenMarket[]>,
  policy: Policy,
  now: Date,
): boolean {
  if (market === undefined || market.lastTradeAt !== undefined) return false;
  return (
    tradeAge(market.topPools, markets.provenance.fetchedAt, now, policy.priceMaxAgeMinutes).kind !== 'fresh'
  );
}

const dec = (text: string | undefined): Ratio | undefined =>
  text === undefined ? undefined : parseDecimal(text);
const above = (value: Ratio, limit: number): boolean => cmp(value, fromLimit(limit)) > 0;
const below = (value: Ratio, limit: number): boolean => cmp(value, fromLimit(limit)) < 0;

/** An ISO time as Coingecko writes one, in ms; undefined when there is none or it does not read. */
function isoMs(text: string | undefined): number | undefined {
  if (text === undefined || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?Z$/.test(text))
    return undefined;
  const ms = Date.parse(text);
  return Number.isNaN(ms) ? undefined : ms;
}

/** The quote and its age: QUOTE_STALE. */
export function checkQuote(quote: Sourced<SwapQuote>, policy: Policy, now: Date, report: Report): void {
  const q = quote.value;
  report.sourced(
    'quote',
    `${q.inAmount.toString()} in, ${q.outAmount.toString()} out, at least ${q.minOutAmount.toString()} out (raw units), slippage ${q.slippageBps} bps`,
    quote,
  );
  const at = Date.parse(quote.provenance.fetchedAt);
  if (Number.isNaN(at)) {
    report.raise('QUOTE_STALE', 'the quote has no readable time, so its age is unknown');
    return;
  }
  const age = now.getTime() - at;
  report.own(
    'quote age',
    age < 0 ? `0 s (dated ${seconds(-age)} after the gate's clock)` : seconds(age),
    `the quote time ${quote.provenance.fetchedAt} against the gate's clock at ${now.toISOString()}`,
  );
  if (age > policy.quoteMaxAgeSeconds * 1000) {
    report.raise(
      'QUOTE_STALE',
      `the quote is ${seconds(age)} old; your limit is ${policy.quoteMaxAgeSeconds} s`,
    );
  }
}

interface Side {
  readonly market: TokenMarket | undefined;
  /** The price in USD, when Coingecko gives one above zero. */
  readonly price: Ratio | undefined;
}

/** A fresh trade, as a figure. */
function freshFigure(
  age: TradeAge & { kind: 'fresh' },
  from: Sourced<readonly TopPool[]> | Sourced<readonly TokenMarket[]>,
  pools: number,
  which: string,
  report: Report,
): void {
  report.sourced(
    `last trade of the token ${which}`,
    `at most ${minutes(age.withinMs)} before the check (a trade in the ${age.windowMin} min before ${from.provenance.fetchedAt}, in ${pools} ${pools === 1 ? 'pool' : 'pools'})`,
    from,
  );
}

/**
 * The age of a price with no last trade time, from trade counts: the top pools can show it fresh; only the
 * pools list can show it stale. PRICE_STALE, or DATA_UNAVAILABLE when the counts decide nothing.
 */
function lastTradeFromCounts(
  market: TokenMarket,
  markets: Sourced<readonly TokenMarket[]>,
  poolList: PoolList | undefined,
  which: string,
  policy: Policy,
  now: Date,
  report: Report,
): void {
  const token = `the token ${which} (${market.address})`;
  const limit = policy.priceMaxAgeMinutes;
  const top = tradeAge(market.topPools, markets.provenance.fetchedAt, now, limit);
  if (top.kind === 'fresh') {
    freshFigure(top, markets, market.topPools.length, which, report);
    return;
  }
  const none = `${by(markets)} gives no last trade time for ${token}`;
  if (!poolList?.ok) {
    const why = poolList === undefined ? '' : `; its pools list could not be read: ${poolList.error}`;
    report.raise(
      'DATA_UNAVAILABLE',
      `${none}, and the trade counts of its top pools show no trade within your limit of ${limit} min${why}`,
    );
    return;
  }
  const list = poolList.value;
  const age = tradeAge(list.value, list.provenance.fetchedAt, now, limit);
  const n = `${list.value.length} ${list.value.length === 1 ? 'pool' : 'pools'}`;
  if (age.kind === 'fresh') freshFigure(age, list, list.value.length, which, report);
  else if (age.kind === 'stale') {
    report.raise(
      'PRICE_STALE',
      `${by(list)} lists no trade of ${token} in the ${age.windowMin} min before ${list.provenance.fetchedAt} in the ${n} it lists, so its price is at least ${minutes(age.quietMs)} old; your limit is ${limit} min`,
    );
  } else {
    report.raise(
      'DATA_UNAVAILABLE',
      `${none}, and the trade counts of the ${n} it lists do not tell whether it traded in the last ${limit} min`,
    );
  }
}

/** One token of the swap: PRICE_UNKNOWN and PRICE_STALE. */
function side(
  markets: Sourced<readonly TokenMarket[]>,
  poolList: PoolList | undefined,
  mint: string,
  which: 'sold' | 'bought',
  policy: Policy,
  now: Date,
  report: Report,
): Side {
  const token = `the token ${which} (${mint})`;
  const market = markets.value.find((t) => t.address === mint);
  if (market === undefined) {
    report.sourced(`token ${which}`, `${mint} (not known to ${by(markets)})`, markets);
    report.raise('PRICE_UNKNOWN', `${by(markets)} does not know ${token}`);
    report.raise('DATA_UNAVAILABLE', `${by(markets)} has no market data for ${token}`);
    return { market, price: undefined };
  }
  report.sourced(`token ${which}`, `${mint} ${quoted(market.symbol)}`, markets);
  const price = dec(market.priceUsd);
  if (price === undefined) report.raise('PRICE_UNKNOWN', `${by(markets)} has no price for ${token}`);
  else {
    report.sourced(`price of the token ${which}`, exactUsd(price), markets);
    if (price.n === 0n) report.raise('PRICE_UNKNOWN', `${by(markets)} gives ${token} a price of 0 USD`);
  }
  if (market.lastTradeAt === undefined) {
    lastTradeFromCounts(market, markets, poolList, which, policy, now, report);
    return { market, price: price !== undefined && price.n > 0n ? price : undefined };
  }
  const lastTrade = isoMs(market.lastTradeAt);
  if (lastTrade === undefined) {
    report.raise('DATA_UNAVAILABLE', `${by(markets)} gives no last trade time for ${token}`);
  } else {
    report.sourced(`last trade of the token ${which}`, market.lastTradeAt, markets);
    const age = now.getTime() - lastTrade;
    if (age > policy.priceMaxAgeMinutes * 60_000) {
      report.raise(
        'PRICE_STALE',
        `the last trade of ${token} on ${by(markets)} was at ${market.lastTradeAt}, ${minutes(age)} before the check; your limit is ${policy.priceMaxAgeMinutes} min`,
      );
    }
  }
  return { market, price: price !== undefined && price.n > 0n ? price : undefined };
}

/** Whether a live authority on the token bought is expected, and why; "open" when the stock data is missing. */
function expectation(mint: string, policy: Policy, stock: StockState): string | undefined {
  if (policy.expectedAuthorityMints.includes(mint)) return 'on your list';
  if (!policy.listedStockTokensExpectAuthority) return undefined;
  if (stock.kind === 'listed') return 'a listed stock token';
  return stock.kind === 'unknown' ? 'open' : undefined;
}

/** Holders, authorities and the honeypot flag of the token bought. */
function security(
  info: Sourced<TokenInfo>,
  mint: string,
  policy: Policy,
  stock: StockState,
  report: Report,
): void {
  const token = `the token bought (${mint})`;
  const i = info.value;
  const top10 = dec(i.holders.top10Pct);
  if (top10 === undefined)
    report.raise('HOLDER_DATA_UNAVAILABLE', `${by(info)} gives no top-10 holder share for ${token}`);
  else {
    report.sourced('top-10 holder share of the token bought', percent(top10), info);
    const share = `the top 10 holders of ${token} hold ${percent(top10)} of it`;
    if (above(top10, policy.holdersTop10BlockPct)) {
      report.raise('HOLDERS_TOO_CONCENTRATED', `${share}; your limit is ${policy.holdersTop10BlockPct} %`);
    } else if (above(top10, policy.holdersTop10NeedsOkPct)) {
      report.raise('HOLDERS_ABOVE_OK', `${share}; above ${policy.holdersTop10NeedsOkPct} % needs your OK`);
    }
  }
  const expected = expectation(mint, policy, stock);
  const authorities = [
    ['mint', i.mintAuthority, 'MINT_AUTHORITY_LIVE'],
    ['freeze', i.freezeAuthority, 'FREEZE_AUTHORITY_LIVE'],
  ] as const;
  for (const [kind, flag, code] of authorities) {
    const name = `${kind} authority of the token bought`;
    if (flag === 'no' || expected === undefined) report.sourced(name, flag, info);
    else if (expected === 'open') {
      report.sourced(
        name,
        `${flag} (expected if it is a listed stock token, which the stock data left open)`,
        info,
      );
    } else report.sourced(name, `${flag} (expected: ${expected})`, info);
    if (expected !== undefined) continue;
    if (flag === 'yes') {
      report.raise(code, `${token} has a live ${kind} authority, and it is not a mint where you expect one`);
    } else if (flag === 'unknown') {
      report.raise('SECURITY_UNKNOWN', `${by(info)} gives no answer on the ${kind} authority of ${token}`);
    }
  }
  report.sourced('honeypot flag of the token bought', i.honeypot, info);
  if (i.honeypot === 'yes') report.raise('HONEYPOT_FLAGGED', `${by(info)} flags ${token} as a honeypot`);
}

/** Liquidity and age of the token bought: LIQUIDITY_*, NEW_TOKEN. */
function market(
  m: TokenMarket,
  markets: Sourced<readonly TokenMarket[]>,
  policy: Policy,
  now: Date,
  report: Report,
): void {
  const token = `the token bought (${m.address})`;
  const reserve = dec(m.reserveUsd);
  if (reserve === undefined)
    report.raise('DATA_UNAVAILABLE', `${by(markets)} gives no liquidity figure for ${token}`);
  else {
    report.sourced('liquidity of the token bought', usd(reserve), markets);
    if (below(reserve, policy.liquidityBlockBelowUsd)) {
      report.raise(
        'LIQUIDITY_TOO_THIN',
        `${token} has ${usd(reserve)} of liquidity; your limit is ${policy.liquidityBlockBelowUsd} USD`,
      );
    } else if (below(reserve, policy.liquidityNeedsOkBelowUsd)) {
      report.raise(
        'LIQUIDITY_BELOW_OK',
        `${token} has ${usd(reserve)} of liquidity; below ${policy.liquidityNeedsOkBelowUsd} USD needs your OK`,
      );
    }
  }
  // the token's age is that of its oldest top pool; a pool without a creation time cannot make it older
  let oldest: { readonly text: string; readonly ms: number } | undefined;
  for (const p of m.topPools) {
    const ms = isoMs(p.createdAt);
    if (p.createdAt !== undefined && ms !== undefined && (oldest === undefined || ms < oldest.ms)) {
      oldest = { text: p.createdAt, ms };
    }
  }
  if (oldest === undefined) {
    if (policy.newTokenHours > 0) {
      report.raise('DATA_UNAVAILABLE', `${by(markets)} gives no top pool with a creation time for ${token}`);
    }
    return;
  }
  report.sourced('oldest top pool of the token bought', oldest.text, markets);
  const age = now.getTime() - oldest.ms;
  if (age < policy.newTokenHours * 3_600_000) {
    report.raise(
      'NEW_TOKEN',
      `the oldest top pool of ${token} was created at ${oldest.text}, ${hours(age)} before the check; younger than ${policy.newTokenHours} h needs your OK`,
    );
  }
}

/** The tokenized-stock rules: STOCK_TOKEN_NOT_LISTED and STOCK_PRICE_GAP_TOO_WIDE. */
function stockRules(
  stock: StockState,
  quote: SwapQuote,
  bought: TokenMarket,
  size: Ratio | undefined,
  /** The credit of the prices the trade size was computed from. */
  sizeCredit: Credit | undefined,
  reference: StockReference | undefined,
  policy: Policy,
  now: Date,
  report: Report,
): void {
  if (stock.kind === 'none' || stock.kind === 'unknown') return;
  const { asset, symbol, mints } = stock;
  const of = `${quoted(asset.value.name)} (${stock.stock.id})`;
  const where = mints.length === 0 ? 'on no Solana mint' : `on Solana at ${mints.join(', ')}`;
  if (stock.kind === 'not-listed') {
    report.sourced(
      'stock token',
      `${quoted(symbol)} is the symbol of a token of ${of}, which Coingecko lists ${where}`,
      asset,
    );
    report.raise(
      'STOCK_TOKEN_NOT_LISTED',
      `the token bought calls itself ${quoted(symbol)}, the symbol of a token of ${of}, but its mint ${bought.address} is not one Coingecko lists for it (it lists it ${where})`,
    );
    return;
  }
  report.sourced(
    'stock token',
    `${quoted(symbol)} is a token of ${of}, listed on Solana at ${bought.address}`,
    asset,
  );
  const marketPrice = dec(asset.value.marketPriceUsd);
  const coingeckoPrice = marketPrice !== undefined && marketPrice.n > 0n ? marketPrice : undefined;
  if (coingeckoPrice !== undefined)
    report.sourced('stock token market price', exactUsd(coingeckoPrice), asset);
  const pythPrice = stockReference(reference, stock.stock.symbol.toUpperCase(), now, policy, report);
  if (pythPrice !== undefined && coingeckoPrice !== undefined) {
    const apart = mul(sub(div(coingeckoPrice, pythPrice.price), ONE), HUNDRED);
    const gap = cmp(apart, ZERO) < 0 ? mul(apart, { n: -1n, d: 1n }) : apart;
    report.computed(
      'stock token market price vs stock price',
      percent(apart),
      'Coingecko stock token market price / Pyth stock price - 1',
      pythPrice.credit,
    );
    if (above(gap, policy.stockReferenceDisagreePct)) {
      report.raise(
        'STOCK_REFERENCE_DISAGREES',
        `Coingecko's market price of the stock token ${of}, ${exactUsd(coingeckoPrice)}, is ${percent(apart)} off Pyth's stock price of ${exactUsd(pythPrice.price)}; above ${policy.stockReferenceDisagreePct} % needs your OK`,
      );
    }
  }
  const against =
    pythPrice !== undefined
      ? { price: pythPrice.price, name: "Pyth's stock price", credit: pythPrice.credit }
      : coingeckoPrice !== undefined
        ? { price: coingeckoPrice, name: "Coingecko's market price", credit: asset.credit }
        : undefined;
  if (against === undefined) {
    report.raise('DATA_UNAVAILABLE', `neither Pyth nor Coingecko gives a price for the stock token ${of}`);
    return;
  }
  if (size === undefined) return;
  const limit = `your limit is ${policy.stockPriceGapBlockPct} % above ${against.name} for ${of}`;
  if (quote.minOutAmount === 0n) {
    report.computed(
      'stock price gap',
      'no bound: the quote accepts 0 out',
      'the least amount out is 0',
      against.credit,
    );
    report.raise(
      'STOCK_PRICE_GAP_TOO_WIDE',
      `the quote accepts 0 ${quoted(symbol)} out, so the price paid per token has no bound; ${limit}`,
    );
    return;
  }
  const paid = div(size, fromRaw(quote.minOutAmount, bought.decimals));
  report.computed('paid per stock token, worst case', usd(paid), 'trade size / least amount out', sizeCredit);
  const gap = mul(sub(div(paid, against.price), ONE), HUNDRED);
  report.computed(
    'stock price gap',
    percent(gap),
    `paid per stock token / ${against.name} - 1`,
    against.credit,
  );
  if (above(gap, policy.stockPriceGapBlockPct)) {
    report.raise(
      'STOCK_PRICE_GAP_TOO_WIDE',
      `the quote pays up to ${usd(paid)} per ${quoted(symbol)}, ${percent(gap)} above ${against.name} of ${exactUsd(against.price)}; ${limit}`,
    );
  }
}

/**
 * Pyth's stock price, when there is one fresh enough: within the limit while the market is open, within the
 * closed-market limit while it is closed (the last close stands). Otherwise STOCK_REFERENCE_UNAVAILABLE, and
 * undefined: the stock gap is then measured against Coingecko's price.
 */
function stockReference(
  reference: StockReference | undefined,
  ticker: string,
  now: Date,
  policy: Policy,
  report: Report,
): { readonly price: Ratio; readonly credit: Credit | undefined } | undefined {
  const fallback = "; the stock price gap is measured against Coingecko's market price instead";
  if (!reference?.ok) {
    const why = reference?.why ?? 'it was not asked';
    report.raise('STOCK_REFERENCE_UNAVAILABLE', `no Pyth price for ${quoted(ticker)}: ${why}${fallback}`);
    return undefined;
  }
  const { feed, price } = reference;
  const closed = feed.marketOpen === false;
  report.sourced(
    'stock price feed',
    `${feed.symbol}, market ${closed ? 'closed' : feed.marketOpen === true ? 'open' : 'hours not given'}`,
    reference.feeds,
  );
  const value = dec(price.value.priceUsd);
  if (value === undefined || value.n === 0n) {
    report.raise('STOCK_REFERENCE_UNAVAILABLE', `Pyth gives no price above 0 for ${feed.symbol}${fallback}`);
    return undefined;
  }
  report.sourced('stock price', `${exactUsd(value)} published ${price.value.publishedAt}`, price);
  const age = now.getTime() - Date.parse(price.value.publishedAt);
  const maxMs = closed
    ? policy.stockReferenceClosedMaxAgeHours * 3_600_000
    : policy.stockReferenceMaxAgeSeconds * 1000;
  if (age > maxMs) {
    const limit = closed
      ? `${policy.stockReferenceClosedMaxAgeHours} h with the market closed`
      : `${policy.stockReferenceMaxAgeSeconds} s with the market open`;
    report.raise(
      'STOCK_REFERENCE_UNAVAILABLE',
      `Pyth's price for ${feed.symbol} was published at ${price.value.publishedAt}, ${closed ? hours(age) : seconds(age)} before the check; your limit is ${limit}${fallback}`,
    );
    return undefined;
  }
  return { price: value, credit: price.credit };
}

/**
 * Every rule on the Coingecko data and the quote but the daily cap: prices, the price gap, liquidity, age,
 * holders, authorities, the honeypot flag, stock tokens and the trade size. Returns the trade size in USD at
 * Coingecko prices, when it is known.
 */
export function checkMarkets(data: MarketData, policy: Policy, now: Date, report: Report): Ratio | undefined {
  const { request, quote, markets } = data;
  const lists = data.poolLists;
  const sold = side(markets, lists?.get(request.inputMint), request.inputMint, 'sold', policy, now, report);
  const bought = side(
    markets,
    lists?.get(request.outputMint),
    request.outputMint,
    'bought',
    policy,
    now,
    report,
  );
  let size: Ratio | undefined;
  if (sold.market !== undefined && sold.price !== undefined) {
    size = mul(fromRaw(quote.inAmount, sold.market.decimals), sold.price);
    report.computed(
      'trade size',
      usd(size),
      `amount sold x ${by(markets)} price of the token sold`,
      markets.credit,
    );
  }
  if (size !== undefined && bought.market !== undefined && bought.price !== undefined) {
    const least = mul(fromRaw(quote.minOutAmount, bought.market.decimals), bought.price);
    report.computed(
      'least value bought',
      usd(least),
      `least amount out x ${by(markets)} price of the token bought`,
      markets.credit,
    );
    const gap = mul(div(sub(size, least), size), HUNDRED);
    report.computed(
      'worst-case price gap',
      percent(gap),
      '(trade size - least value bought) / trade size',
      markets.credit,
    );
    const worst = `at worst the swap gives ${usd(least)} for ${usd(size)}, a gap of ${percent(gap)}`;
    if (above(gap, policy.priceGapBlockPct)) {
      report.raise('PRICE_GAP_TOO_WIDE', `${worst}; your limit is ${policy.priceGapBlockPct} %`);
    } else if (above(gap, policy.priceGapNeedsOkPct)) {
      report.raise('PRICE_GAP_ABOVE_OK', `${worst}; above ${policy.priceGapNeedsOkPct} % needs your OK`);
    }
  }
  if (bought.market !== undefined) market(bought.market, markets, policy, now, report);
  if (data.info !== undefined) security(data.info, request.outputMint, policy, data.stock, report);
  if (bought.market !== undefined)
    stockRules(data.stock, quote, bought.market, size, markets.credit, data.reference, policy, now, report);
  if (size !== undefined) {
    if (above(size, policy.tradeSizeBlockUsd)) {
      report.raise(
        'TRADE_SIZE_CAP',
        `the trade is worth ${usd(size)}; your limit is ${policy.tradeSizeBlockUsd} USD`,
      );
    } else if (above(size, policy.tradeSizeNeedsOkUsd)) {
      report.raise(
        'TRADE_SIZE_ABOVE_OK',
        `the trade is worth ${usd(size)}; above ${policy.tradeSizeNeedsOkUsd} USD needs your OK`,
      );
    }
  }
  return size;
}

/**
 * DAILY_SIZE_CAP: the trades the gate allowed on the check's UTC day, read from the receipts before this one,
 * and this trade. A receipt of an allowed check of the day without a readable size makes the total unknown.
 */
export function checkDailyCap(
  receipts: readonly Receipt[],
  size: Ratio,
  policy: Policy,
  now: Date,
  report: Report,
): void {
  const day = now.toISOString().slice(0, 10);
  let total = ZERO;
  const unreadable: number[] = [];
  for (const r of receipts) {
    if (r.kind !== 'check' || !r.ts.startsWith(day) || r.data['outcome'] !== 'allowed') continue;
    const spent = r.data['sizeUsd'];
    const value = typeof spent === 'string' ? parseDecimal(spent) : undefined;
    if (value === undefined) unreadable.push(r.seq);
    else total = add(total, value);
  }
  if (unreadable.length > 0) {
    report.raise(
      'DATA_UNAVAILABLE',
      `the receipt journal holds allowed checks of ${day} without a readable size (receipt ${unreadable.join(', ')}), so the day's total is unknown`,
    );
    return;
  }
  report.own(
    'allowed today before this check',
    usd(total),
    `receipt journal: checks allowed on ${day} (UTC)`,
  );
  const after = add(total, size);
  if (above(after, policy.dailySizeBlockUsd)) {
    report.raise(
      'DAILY_SIZE_CAP',
      `the trades allowed on ${day} (UTC) come to ${usd(total)}; with this one they would be ${usd(after)}, and your limit is ${policy.dailySizeBlockUsd} USD`,
    );
  }
}
