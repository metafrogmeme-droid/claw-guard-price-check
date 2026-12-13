// The check pipeline (docs/PLAN.md section 4): the request, the quote, the Coingecko data, the owner's limits,
// the one line, and the receipt. Checks that cannot go on stop early: a malformed request, a paused gate, a
// token off the allowlist, no quote, a quote for another swap, or no Coingecko market data. Every check ends
// with a receipt, and the daily cap is decided inside the journal's queue, from the receipts before it.
import type { CoingeckoSource, TokenMarket } from '../coingecko/types.js';
import { brief, errorText } from '../http.js';
import { callerQuote } from '../quote/caller.js';
import { isSlippageBps, requestProblem } from '../quote/request.js';
import { QuoteMismatchError, type QuoteRequest, type QuoteSource, type SwapQuote } from '../quote/types.js';
import type { ReceiptLog } from '../receipts/journal.js';
import { usFeed, type PythSource } from '../reference/pyth.js';
import type { Receipt } from '../receipts/receipt.js';
import type { Credit, Sourced } from '../sourced.js';
import type { RuleCode } from './codes.js';
import type { Ratio } from './decimal.js';
import { exact, seconds } from './format.js';
import { policyHash, type Policy } from './policy.js';
import { Report, type Figure, type Finding } from './report.js';
import {
  checkDailyCap,
  checkMarkets,
  checkQuote,
  needsPoolList,
  type PoolList,
  type StockReference,
  type StockState,
} from './rules.js';
import { listedMints, stockFor, tokensWithSymbol } from './stock.js';
import { checkLine, decide, type Outcome } from './wording.js';

export type { Figure, Finding } from './report.js';

export interface CheckRequest extends QuoteRequest {
  /**
   * The quote the agent is about to sign: Jupiter's /swap/v2/order answer with `quotedAt`, the ISO 8601 UTC
   * time it was fetched. Left out, the gate fetches a quote itself.
   */
  readonly quote?: unknown;
}

export interface CheckResult {
  /** One of the three lines (src/check/wording.ts). */
  readonly line: string;
  readonly outcome: Outcome;
  /** Every code raised, block codes first: a blocked line lists only the block codes. */
  readonly codes: readonly RuleCode[];
  readonly findings: readonly Finding[];
  readonly figures: readonly Figure[];
  /** The credit of each third-party source a figure shows (Coingecko, GeckoTerminal, Pyth), once each. */
  readonly credits: readonly Credit[];
  /** sha256 of the policy the check ran under. */
  readonly policyHash: string;
  readonly receipt: Receipt;
}

export interface CheckDeps {
  readonly policy: Policy;
  readonly quotes: QuoteSource;
  readonly coingecko: CoingeckoSource;
  /** Pyth, for the stock price behind a listed stock token. */
  readonly pyth: PythSource;
  readonly journal: ReceiptLog;
  /** The check's clock. */
  readonly now?: () => Date;
  /** What the data is when it is not live ("fixture data"); kept in the receipt. Undefined for live data. */
  readonly label?: string | undefined;
}

/** How far ahead of the gate's clock a caller's quote may be dated: clocks drift a little. */
export const CALLER_CLOCK_AHEAD_MS = 5_000;
/** The most characters of a request field a receipt keeps. */
const MAX_REQUEST_FIELD = 64;

type Attempt<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: string };

/** The value of a call, or why it failed, so a failed call becomes a finding instead of an exception. */
async function attempt<T>(call: () => Promise<T>): Promise<Attempt<T>> {
  try {
    return { ok: true, value: await call() };
  } catch (e) {
    return { ok: false, error: errorText(e) };
  }
}

function quoteRequest(r: CheckRequest): QuoteRequest {
  const base = { inputMint: r.inputMint, outputMint: r.outputMint, amount: r.amount };
  return r.slippageBps === undefined ? base : { ...base, slippageBps: r.slippageBps };
}

/** What is wrong with a quote for the request it should answer, or undefined when nothing is. */
function mismatch(q: SwapQuote, asked: QuoteRequest): string | undefined {
  if (q.inputMint !== asked.inputMint || q.outputMint !== asked.outputMint) {
    return 'the quote is for another pair of mints than the one asked for';
  }
  if (q.inAmount !== asked.amount) return 'the quote is for another amount than the one asked for';
  if (asked.slippageBps !== undefined && q.slippageBps > asked.slippageBps) {
    return `the quote allows ${q.slippageBps} bps of slippage, more than the ${asked.slippageBps} asked for`;
  }
  return undefined;
}

/** The caller's quote, or a fresh one: QUOTE_UNAVAILABLE, QUOTE_MISMATCH, and REQUEST_MALFORMED for a bad one. */
async function getQuote(
  request: CheckRequest,
  asked: QuoteRequest,
  quotes: QuoteSource,
  now: Date,
  report: Report,
): Promise<Sourced<SwapQuote> | undefined> {
  let quote: Sourced<SwapQuote>;
  if (request.quote === undefined) {
    try {
      quote = await quotes.quote(asked);
    } catch (e) {
      report.raise(e instanceof QuoteMismatchError ? 'QUOTE_MISMATCH' : 'QUOTE_UNAVAILABLE', errorText(e));
      return undefined;
    }
  } else {
    try {
      quote = callerQuote(request.quote, asked);
    } catch (e) {
      report.raise(e instanceof QuoteMismatchError ? 'QUOTE_MISMATCH' : 'REQUEST_MALFORMED', errorText(e));
      return undefined;
    }
    const ahead = Date.parse(quote.provenance.fetchedAt) - now.getTime();
    if (ahead > CALLER_CLOCK_AHEAD_MS) {
      report.raise(
        'REQUEST_MALFORMED',
        `the caller's quote is dated ${seconds(ahead)} in the future (quotedAt ${quote.provenance.fetchedAt}); up to ${CALLER_CLOCK_AHEAD_MS / 1000} s ahead is taken as clock drift`,
      );
      return undefined;
    }
  }
  const off = mismatch(quote.value, asked);
  if (off !== undefined) {
    report.raise('QUOTE_MISMATCH', off);
    return undefined;
  }
  return quote;
}

/** Whether the token bought is a tokenized stock Coingecko lists, from the stock list and the stock's entry. */
async function stockState(
  coingecko: CoingeckoSource,
  bought: TokenMarket | undefined,
  report: Report,
): Promise<StockState> {
  // a token Coingecko does not know has no symbol to go by; DATA_UNAVAILABLE is raised for it
  if (bought === undefined) return { kind: 'unknown' };
  const list = await attempt(() => coingecko.stocks());
  if (!list.ok) {
    report.raise('DATA_UNAVAILABLE', list.error);
    return { kind: 'unknown' };
  }
  const stock = stockFor(bought.symbol, list.value.value);
  if (stock === undefined) return { kind: 'none' };
  const asset = await attempt(() => coingecko.rwa(stock.id));
  if (!asset.ok) {
    report.raise('DATA_UNAVAILABLE', asset.error);
    return { kind: 'unknown' };
  }
  if (tokensWithSymbol(asset.value.value, bought.symbol).length === 0) return { kind: 'none' };
  const mints = listedMints(asset.value.value, bought.symbol);
  return {
    kind: mints.includes(bought.address) ? 'listed' : 'not-listed',
    stock,
    asset: asset.value,
    symbol: bought.symbol,
    mints,
  };
}

/** Pyth's US feed of a listed stock token's stock, and its latest price; or why there is none. */
async function stockReference(pyth: PythSource, stock: StockState): Promise<StockReference | undefined> {
  if (stock.kind !== 'listed') return undefined;
  const ticker = stock.stock.symbol.toUpperCase();
  const feeds = await attempt(() => pyth.feeds(ticker));
  if (!feeds.ok) return { ok: false, why: feeds.error };
  const feed = usFeed(feeds.value.value, ticker);
  if (feed === undefined) return { ok: false, why: `Pyth has no Equity.US.${ticker}/USD feed` };
  const price = await attempt(() => pyth.latest(feed.id));
  if (!price.ok) return { ok: false, why: price.error };
  return { ok: true, feeds: feeds.value, feed, price: price.value };
}

/** Everything before the daily cap. Returns the trade size in USD when the check got that far and knows it. */
async function gather(
  request: CheckRequest,
  deps: CheckDeps,
  now: Date,
  report: Report,
): Promise<Ratio | undefined> {
  const { policy, coingecko } = deps;
  const problem = requestProblem(request);
  if (problem !== undefined) {
    report.raise('REQUEST_MALFORMED', problem);
    return undefined;
  }
  if (policy.paused) {
    report.raise(
      'PAUSED',
      'your policy pauses the gate: every check is blocked until you turn the pause off',
    );
    return undefined;
  }
  const allowlist = policy.allowlist;
  if (allowlist !== null) {
    const off = [request.inputMint, request.outputMint].filter((m) => !allowlist.includes(m));
    if (off.length > 0) {
      report.raise('TOKEN_NOT_ALLOWED', `not on your allowlist: ${off.join(', ')}`);
      return undefined;
    }
  }
  const asked = quoteRequest(request);
  const quote = await getQuote(request, asked, deps.quotes, now, report);
  if (quote === undefined) return undefined;
  checkQuote(quote, policy, now, report);
  // the token bought first: one call for both mints
  const markets = await attempt(() => coingecko.tokens('solana', [request.outputMint, request.inputMint]));
  if (!markets.ok) {
    report.raise('DATA_UNAVAILABLE', markets.error);
    return undefined;
  }
  const bought = markets.value.value.find((t) => t.address === request.outputMint);
  // a token with no last trade time and no recent trade in its top pools: its pools list tells the price's age
  const listed = [request.outputMint, request.inputMint].filter((mint) =>
    needsPoolList(
      markets.value.value.find((t) => t.address === mint),
      markets.value,
      policy,
      now,
    ),
  );
  const [info, stock, poolLists] = await Promise.all([
    attempt(() => coingecko.tokenInfo('solana', request.outputMint)),
    stockState(coingecko, bought, report),
    Promise.all(
      listed.map(async (mint): Promise<[string, PoolList]> => [
        mint,
        await attempt(() => coingecko.pools('solana', mint)),
      ]),
    ),
  ]);
  if (!info.ok) report.raise('DATA_UNAVAILABLE', info.error);
  const reference = await stockReference(deps.pyth, stock);
  return checkMarkets(
    {
      request: asked,
      quote: quote.value,
      markets: markets.value,
      info: info.ok ? info.value : undefined,
      stock,
      poolLists: new Map(poolLists),
      ...(reference === undefined ? {} : { reference }),
    },
    policy,
    now,
    report,
  );
}

type Summary = Omit<CheckResult, 'policyHash' | 'receipt'>;

function summarize(report: Report): Summary {
  const codes = report.codes;
  const outcome = decide(codes);
  return {
    line: checkLine(outcome),
    outcome,
    codes,
    findings: report.findings,
    figures: report.figures,
    credits: report.credits,
  };
}

/** The receipt's payload: the request (cut short), the answer, and the trade size the daily cap adds up. */
function receiptData(
  request: CheckRequest,
  s: Summary,
  size: Ratio | undefined,
  label: string | undefined,
): Record<string, unknown> {
  const slippage = request.slippageBps;
  return {
    ...(label === undefined ? {} : { data: label }),
    request: {
      inputMint: brief(request.inputMint, MAX_REQUEST_FIELD),
      outputMint: brief(request.outputMint, MAX_REQUEST_FIELD),
      amount: brief(request.amount.toString(), MAX_REQUEST_FIELD),
      slippageBps: slippage === undefined || isSlippageBps(slippage) ? slippage : brief(String(slippage)),
      callerQuote: request.quote !== undefined,
    },
    line: s.line,
    outcome: s.outcome.kind,
    codes: s.codes,
    findings: s.findings,
    figures: s.figures,
    sizeUsd: size === undefined ? undefined : exact(size),
  };
}

/**
 * Check a swap against the owner's limits and write its receipt. Never throws for a problem with the request,
 * the quote or the data: those become findings. Rejects only when the receipt cannot be written, so no answer
 * is ever given without its receipt.
 */
export async function runCheck(request: CheckRequest, deps: CheckDeps): Promise<CheckResult> {
  const now = deps.now?.() ?? new Date();
  const report = new Report();
  const size = await gather(request, deps, now, report);
  const hash = policyHash(deps.policy);
  const receipt = await deps.journal.appendWith((receipts) => {
    if (size !== undefined) checkDailyCap(receipts, size, deps.policy, now, report);
    return {
      kind: 'check',
      policyHash: hash,
      data: receiptData(request, summarize(report), size, deps.label),
    };
  });
  return { ...summarize(report), policyHash: hash, receipt };
}
