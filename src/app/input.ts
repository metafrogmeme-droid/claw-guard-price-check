// The input of a check from a caller that is not the CLI (the MCP tool, the web API): a token and a size, or two
// mints and a raw amount, with an optional slippage and quote. Read field by field, nothing guessed; anything
// that does not fit is refused with the reason.
import { record, brief } from '../http.js';
import { isSlippageBps } from '../quote/request.js';
import type { SwapInput } from './price-check.js';

export const MINT_PATTERN = '^[1-9A-HJ-NP-Za-km-z]{32,44}$';
const SIZE = /^\d{1,30}(\.\d{1,30})?$/;
const AMOUNT = /^[1-9][0-9]{0,19}$/;
/** Every field a check takes; the MCP tool's input schema has exactly these. */
export const INPUT_FIELDS: readonly string[] = [
  'token',
  'size',
  'side',
  'with',
  'inputMint',
  'outputMint',
  'amount',
  'slippageBps',
  'quote',
];
const TOKEN_FIELDS = ['token', 'size', 'side', 'with'];
const MINT_FIELDS = ['inputMint', 'outputMint', 'amount'];

/** The swap the arguments of price_check describe, or what does not fit the input schema. */
export function priceCheckInput(args: unknown): SwapInput | string {
  const a = record(args);
  if (a === undefined) return 'the arguments are not an object';
  const extra = Object.keys(a).find((k) => !INPUT_FIELDS.includes(k));
  if (extra !== undefined) return `unknown field ${brief(extra, 40)}`;
  const { slippageBps, quote } = a;
  if (slippageBps !== undefined && !isSlippageBps(slippageBps)) {
    return 'slippageBps is not a whole number of basis points from 0 to 10000';
  }
  if (quote !== undefined && record(quote) === undefined) return 'quote is not an object';
  const extras = {
    ...(slippageBps === undefined ? {} : { slippageBps }),
    ...(quote === undefined ? {} : { quote }),
  };
  const byToken = TOKEN_FIELDS.some((k) => k in a);
  const byMints = MINT_FIELDS.some((k) => k in a);
  if (byToken === byMints) return 'give token and size, or inputMint, outputMint and amount';
  if (byToken) {
    const { token, size, side, with: other } = a;
    if (typeof token !== 'string' || token.trim() === '' || token.length > 100)
      return 'token is required, as text';
    if (typeof size !== 'string' || !SIZE.test(size))
      return 'size is required, as digits with an optional fraction';
    if (side !== undefined && side !== 'buy' && side !== 'sell') return 'side is buy or sell';
    if (other !== undefined && (typeof other !== 'string' || other.length > 100))
      return 'with is a token, as text';
    return {
      token,
      size,
      ...(side === undefined ? {} : { side }),
      ...(other === undefined ? {} : { with: other }),
      ...extras,
    };
  }
  const { inputMint, outputMint, amount } = a;
  const mint = new RegExp(MINT_PATTERN);
  if (
    typeof inputMint !== 'string' ||
    typeof outputMint !== 'string' ||
    !mint.test(inputMint) ||
    !mint.test(outputMint)
  ) {
    return 'inputMint and outputMint are required, as mint addresses';
  }
  if (typeof amount !== 'string' || !AMOUNT.test(amount)) {
    return 'amount is required, as a string of digits above 0 (raw units)';
  }
  return { inputMint, outputMint, amount: BigInt(amount), ...extras };
}
