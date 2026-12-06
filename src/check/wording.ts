// The only three lines a check ever answers with. Nothing else the gate prints may look like one of them.
//
//   Allowed: within your limits
//   Needs your OK: <HOLD_CODE>[, <HOLD_CODE>...]
//   Blocked by your rule: <BLOCK_CODE>[, <BLOCK_CODE>...]
//
// Blocking wins: when any rule blocks, the line is "Blocked by your rule" and lists only the block codes.
import type { BlockCode, HoldCode, RuleCode } from './codes.js';

export const ALLOWED_LINE = 'Allowed: within your limits';
export const NEEDS_OK_PREFIX = 'Needs your OK: ';
export const BLOCKED_PREFIX = 'Blocked by your rule: ';

/** Matches each of the three lines, and nothing else. */
export const LINE_PATTERN =
  /^(Allowed: within your limits|Needs your OK: [A-Z][A-Z0-9_]*(, [A-Z][A-Z0-9_]*)*|Blocked by your rule: [A-Z][A-Z0-9_]*(, [A-Z][A-Z0-9_]*)*)$/;

export type Outcome =
  | { readonly kind: 'allowed' }
  | { readonly kind: 'needs_ok'; readonly codes: readonly HoldCode[] }
  | { readonly kind: 'blocked'; readonly codes: readonly BlockCode[] };

/** The outcome for the codes the rules raised: any block code blocks, else any hold code holds. */
export function decide(_codes: readonly RuleCode[]): Outcome {
  throw new Error('not implemented');
}

/** The one line for an outcome. Throws for an outcome no rule can produce (no codes, or a code of the wrong kind). */
export function checkLine(_outcome: Outcome): string {
  throw new Error('not implemented');
}

/** The outcome a line stands for, or undefined when the text is not exactly one of the three lines. */
export function parseLine(_line: string): Outcome | undefined {
  throw new Error('not implemented');
}
