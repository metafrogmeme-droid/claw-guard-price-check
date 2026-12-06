// The anchor guard: before the anchor key signs, the exact message bytes must be the anchor and nothing else.
// A legacy message; one signer, which is the anchor key and pays the fee; one instruction, to the Memo program,
// carrying exactly the expected memo and no accounts; the expected recent blockhash; no other key, program or
// lookup table; only the fee payer writable. Anything else is refused with a code.
import type { AnchorMessageInput } from './memo.js';

export const ANCHOR_GUARD_CODES = [
  'TX_UNDECODABLE',
  'TX_LOOKUP_TABLE',
  'TX_PROGRAM_NOT_ALLOWED',
  'TX_SIGNER_MISMATCH',
  'TX_INTENT_MISMATCH',
] as const;
export type AnchorGuardCode = (typeof ANCHOR_GUARD_CODES)[number];

/** What the bytes must be: the anchor the sender meant to build. */
export type AnchorExpectation = AnchorMessageInput;

export type AnchorGuardResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly codes: readonly AnchorGuardCode[]; readonly reason: string };

/** Never throws: any bytes get an answer. */
export function guardAnchor(_message: Uint8Array, _expected: AnchorExpectation): AnchorGuardResult {
  throw new Error('not implemented');
}
