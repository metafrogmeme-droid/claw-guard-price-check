// The only three lines a check ever answers with. Nothing else the gate prints may look like one of them.
//
//   Allowed: within your limits
//   Needs your OK: <HOLD_CODE>[, <HOLD_CODE>...]
//   Blocked by your rule: <BLOCK_CODE>[, <BLOCK_CODE>...]
//
// Blocking wins: when any rule blocks, the line is "Blocked by your rule" and lists only the block codes.
import {
  BLOCK_CODES,
  HOLD_CODES,
  isBlockCode,
  isHoldCode,
  type BlockCode,
  type HoldCode,
  type RuleCode,
} from './codes.js';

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

/** A plain boolean on purpose: a code typed as a RuleCode can still be anything at run time. */
const inCatalogue = (code: string): boolean => isBlockCode(code) || isHoldCode(code);

/** The outcome for the codes the rules raised: any block code blocks, else any hold code holds. */
export function decide(codes: readonly RuleCode[]): Outcome {
  const unknown = codes.find((c) => !inCatalogue(c));
  if (unknown !== undefined) throw new Error(`unknown rule code: ${unknown}`);
  const blocks = BLOCK_CODES.filter((c) => codes.includes(c));
  if (blocks.length > 0) return { kind: 'blocked', codes: blocks };
  const holds = HOLD_CODES.filter((c) => codes.includes(c));
  if (holds.length > 0) return { kind: 'needs_ok', codes: holds };
  return { kind: 'allowed' };
}

/** The one line for an outcome. Throws for an outcome no rule can produce (no codes, or a code of the wrong kind). */
export function checkLine(outcome: Outcome): string {
  switch (outcome.kind) {
    case 'allowed':
      return ALLOWED_LINE;
    case 'needs_ok':
      return NEEDS_OK_PREFIX + listed(outcome.codes, isHoldCode);
    case 'blocked':
      return BLOCKED_PREFIX + listed(outcome.codes, isBlockCode);
  }
  throw new Error('not an outcome');
}

/** The codes of one line, joined. Throws unless they are one or more distinct codes of the line's kind. */
function listed(codes: readonly string[], ofKind: (code: string) => boolean): string {
  if (codes.length === 0) throw new Error('a line that is not Allowed needs at least one code');
  if (new Set(codes).size !== codes.length) throw new Error('a code is listed twice');
  const wrong = codes.find((c) => !ofKind(c));
  if (wrong !== undefined) throw new Error(`the code ${wrong} does not belong on this line`);
  return codes.join(', ');
}

/** The outcome a line stands for, or undefined when the text is not exactly one of the three lines. */
export function parseLine(line: string): Outcome | undefined {
  if (!LINE_PATTERN.test(line)) return undefined;
  if (line === ALLOWED_LINE) return { kind: 'allowed' };
  const blocked = line.startsWith(BLOCKED_PREFIX);
  const codes = line.slice((blocked ? BLOCKED_PREFIX : NEEDS_OK_PREFIX).length).split(', ');
  if (new Set(codes).size !== codes.length) return undefined;
  if (blocked) return codes.every(isBlockCode) ? { kind: 'blocked', codes } : undefined;
  return codes.every(isHoldCode) ? { kind: 'needs_ok', codes } : undefined;
}
