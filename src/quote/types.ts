// A swap quote, as the gate checks it. Amounts are raw units (the smallest unit of each token), as bigints.
import type { Sourced } from '../sourced.js';

export interface QuoteRequest {
  readonly inputMint: string;
  readonly outputMint: string;
  /** Raw units of the input token. */
  readonly amount: bigint;
  /** 0 to 10000. Left out: the quote source picks the slippage. */
  readonly slippageBps?: number;
}

export interface SwapQuote {
  readonly inputMint: string;
  readonly outputMint: string;
  readonly inAmount: bigint;
  readonly outAmount: bigint;
  /** The least the swap may give out after slippage (Jupiter's otherAmountThreshold): the worst case. */
  readonly minOutAmount: bigint;
  readonly swapMode: 'ExactIn';
  readonly slippageBps: number;
  /** Price impact as Jupiter reports it, in percent. */
  readonly priceImpactPct: number | undefined;
  /** The venues the route goes through, in order, for example ["Whirlpool", "Meteora DLMM"]. */
  readonly routeLabels: readonly string[];
  readonly router: string | undefined;
  readonly requestId: string | undefined;
}

export interface QuoteSource {
  quote(request: QuoteRequest): Promise<Sourced<SwapQuote>>;
}

export class QuoteError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly retryAfterSec?: number,
  ) {
    super(message);
    this.name = 'QuoteError';
  }
}

/** A quote for another swap than the one asked for: other mints, amount, swap mode, or more slippage. */
export class QuoteMismatchError extends QuoteError {
  constructor(message: string) {
    super(message);
    this.name = 'QuoteMismatchError';
  }
}
