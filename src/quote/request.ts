// The checks on a quote request, shared by the Jupiter client, the CLI and the MCP tool, so the three refuse the
// same requests in the same words.
import { isKey } from '../chain/solana/base58.js';
import { brief } from '../http.js';
import type { QuoteRequest } from './types.js';

/** The largest raw amount a Solana token account can hold (u64). */
export const U64_MAX = 2n ** 64n - 1n;
export const MAX_SLIPPAGE_BPS = 10_000;

/** A slippage in basis points: a whole number from 0 to 10000. */
export const isSlippageBps = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= MAX_SLIPPAGE_BPS;

/** What is wrong with a request, or undefined when nothing is. */
export function requestProblem(r: QuoteRequest): string | undefined {
  if (!isKey(r.inputMint)) return `the input mint is not a Solana address: ${brief(r.inputMint)}`;
  if (!isKey(r.outputMint)) return `the output mint is not a Solana address: ${brief(r.outputMint)}`;
  if (r.inputMint === r.outputMint) return 'the input and output mints are the same';
  if (r.amount < 1n || r.amount > U64_MAX)
    return 'the amount is not a whole number of raw units from 1 to 2^64 - 1';
  if (r.slippageBps !== undefined && !isSlippageBps(r.slippageBps)) {
    return 'the slippage is not a whole number of basis points from 0 to 10000';
  }
  return undefined;
}
