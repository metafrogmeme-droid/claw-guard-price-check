// The anchor guard: before the anchor key signs, the exact message bytes must be the anchor and nothing else.
// A legacy message; one signer, which is the anchor key and pays the fee; one instruction, to the Memo program,
// carrying exactly the expected memo and no accounts; the expected recent blockhash; no other key, program or
// lookup table; only the fee payer writable. Anything else is refused with a code.
//
// Adapted from claw-guard-perps-public (MIT, Copyright (c) 2026 Patrick Baur (RUNECLAW)),
// src/chain/solana/txguard.ts at 41326122: the five codes it needs, one reason kept per code, codes reported
// in catalogue order, and the rule that it never throws. The checks are rewritten for one Memo instruction.
// See PROVENANCE.md.
import { ANCHOR_MEMO_PATTERN, MEMO_PROGRAM_ID, type AnchorMessageInput } from './memo.js';
import { decodeMessage, isWritable } from './message.js';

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

const sameBytes = (a: Uint8Array, b: Uint8Array): boolean =>
  a.length === b.length && a.every((x, i) => x === b[i]);

/** Never throws: any bytes get an answer. */
export function guardAnchor(message: Uint8Array, expected: AnchorExpectation): AnchorGuardResult {
  const fired = new Map<AnchorGuardCode, string>();
  const fire = (code: AnchorGuardCode, why: string): void => {
    if (!fired.has(code)) fired.set(code, why);
  };
  const d = decodeMessage(message);
  if (!d.ok) {
    fire('TX_UNDECODABLE', d.error);
    return result(fired);
  }
  const m = d.message;

  // One signer: the anchor key, which pays the fee.
  if (m.header.numRequiredSignatures !== 1) {
    fire('TX_SIGNER_MISMATCH', `${m.header.numRequiredSignatures} signers; the anchor key signs alone`);
  }
  if (m.accountKeys[0] !== expected.payer) fire('TX_SIGNER_MISMATCH', 'the fee payer is not the anchor key');

  if (m.version !== 'legacy')
    fire('TX_INTENT_MISMATCH', 'a versioned message; the anchor is a legacy message');
  if (m.addressTableLookups.length > 0) {
    fire('TX_LOOKUP_TABLE', 'the message loads accounts from an address lookup table');
    // accounts from a table cannot be checked: nothing below would mean anything
    return result(fired);
  }

  for (const ix of m.instructions) {
    const program = m.accountKeys[ix.programIdIndex];
    if (program !== MEMO_PROGRAM_ID) {
      fire('TX_PROGRAM_NOT_ALLOWED', `an instruction for program ${String(program)}, which is not Memo v2`);
    }
  }

  if (m.recentBlockhash !== expected.recentBlockhash) {
    fire('TX_INTENT_MISMATCH', 'the recent blockhash is not the one the sender read');
  }
  if (m.accountKeys.length !== 2 || m.accountKeys[1] !== MEMO_PROGRAM_ID) {
    fire('TX_INTENT_MISMATCH', 'the message holds keys other than the anchor key and the Memo program');
  }
  if (m.accountKeys.some((_, i) => i > 0 && isWritable(m, i))) {
    fire('TX_INTENT_MISMATCH', 'a key other than the fee payer is writable');
  }
  const [only] = m.instructions;
  if (m.instructions.length !== 1 || only === undefined) {
    fire('TX_INTENT_MISMATCH', `${m.instructions.length} instructions; the anchor is one Memo instruction`);
  } else {
    if (only.accounts.length > 0) fire('TX_INTENT_MISMATCH', 'the Memo instruction is given accounts');
    if (!sameBytes(only.data, new TextEncoder().encode(expected.memo))) {
      fire('TX_INTENT_MISMATCH', 'the memo is not the expected anchor memo');
    }
  }
  if (!ANCHOR_MEMO_PATTERN.test(expected.memo)) {
    fire('TX_INTENT_MISMATCH', 'the expected memo is not an anchor memo');
  }
  return result(fired);
}

function result(fired: ReadonlyMap<AnchorGuardCode, string>): AnchorGuardResult {
  if (fired.size === 0) return { ok: true };
  const found = [...fired].sort(([a], [b]) => ANCHOR_GUARD_CODES.indexOf(a) - ANCHOR_GUARD_CODES.indexOf(b));
  return {
    ok: false,
    codes: found.map(([code]) => code),
    reason: `the anchor transaction was refused: ${found.map(([code, why]) => `${code} (${why})`).join('; ')}`,
  };
}
