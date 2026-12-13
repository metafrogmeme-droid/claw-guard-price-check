// The rule codes. A check answers with codes from exactly one of the two lists: block codes after
// "Blocked by your rule: ", hold codes after "Needs your OK: ". The order here is the order they are reported
// in. docs/PLAN.md section 6 describes each one; test/check-codes.test.ts keeps the two in step.

export const BLOCK_CODES = [
  'REQUEST_MALFORMED',
  'PAUSED',
  'QUOTE_UNAVAILABLE',
  'QUOTE_STALE',
  'QUOTE_MISMATCH',
  'PRICE_UNKNOWN',
  'PRICE_STALE',
  'PRICE_GAP_TOO_WIDE',
  'LIQUIDITY_TOO_THIN',
  'HOLDERS_TOO_CONCENTRATED',
  'MINT_AUTHORITY_LIVE',
  'FREEZE_AUTHORITY_LIVE',
  'HONEYPOT_FLAGGED',
  'STOCK_TOKEN_NOT_LISTED',
  'STOCK_PRICE_GAP_TOO_WIDE',
  'TRADE_SIZE_CAP',
  'DAILY_SIZE_CAP',
  'TOKEN_NOT_ALLOWED',
  'DATA_UNAVAILABLE',
] as const;

export const HOLD_CODES = [
  'PRICE_GAP_ABOVE_OK',
  'LIQUIDITY_BELOW_OK',
  'HOLDERS_ABOVE_OK',
  'HOLDER_DATA_UNAVAILABLE',
  'SECURITY_UNKNOWN',
  'NEW_TOKEN',
  'STOCK_REFERENCE_UNAVAILABLE',
  'STOCK_REFERENCE_DISAGREES',
  'TRADE_SIZE_ABOVE_OK',
] as const;

export type BlockCode = (typeof BLOCK_CODES)[number];
export type HoldCode = (typeof HOLD_CODES)[number];
export type RuleCode = BlockCode | HoldCode;

const BLOCK: ReadonlySet<string> = new Set(BLOCK_CODES);
const HOLD: ReadonlySet<string> = new Set(HOLD_CODES);

export function isBlockCode(code: string): code is BlockCode {
  return BLOCK.has(code);
}

export function isHoldCode(code: string): code is HoldCode {
  return HOLD.has(code);
}
