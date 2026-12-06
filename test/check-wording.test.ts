// The three lines. A check answers with exactly one of them, blocking wins, and nothing else reads as one.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  BLOCK_CODES,
  HOLD_CODES,
  isBlockCode,
  isHoldCode,
  type BlockCode,
  type HoldCode,
  type RuleCode,
} from '../src/check/codes.js';
import {
  ALLOWED_LINE,
  BLOCKED_PREFIX,
  checkLine,
  decide,
  LINE_PATTERN,
  NEEDS_OK_PREFIX,
  parseLine,
  type Outcome,
} from '../src/check/wording.js';

const ALL: readonly RuleCode[] = [...BLOCK_CODES, ...HOLD_CODES];

describe('the three lines', () => {
  it('are worded exactly as the brief has them', () => {
    expect(ALLOWED_LINE).toBe('Allowed: within your limits');
    expect(NEEDS_OK_PREFIX).toBe('Needs your OK: ');
    expect(BLOCKED_PREFIX).toBe('Blocked by your rule: ');
  });

  it('answer Allowed when no rule fired', () => {
    expect(decide([])).toEqual({ kind: 'allowed' });
    expect(checkLine(decide([]))).toBe('Allowed: within your limits');
  });

  it('answer Needs your OK with the hold codes, in catalogue order, each once', () => {
    const o = decide(['TRADE_SIZE_ABOVE_OK', 'PRICE_GAP_ABOVE_OK', 'TRADE_SIZE_ABOVE_OK']);
    expect(o).toEqual({ kind: 'needs_ok', codes: ['PRICE_GAP_ABOVE_OK', 'TRADE_SIZE_ABOVE_OK'] });
    expect(checkLine(o)).toBe('Needs your OK: PRICE_GAP_ABOVE_OK, TRADE_SIZE_ABOVE_OK');
    expect(checkLine(decide(['NEW_TOKEN']))).toBe('Needs your OK: NEW_TOKEN');
  });

  it('answer Blocked by your rule when any rule blocks, listing the block codes only', () => {
    const o = decide(['NEW_TOKEN', 'TRADE_SIZE_CAP', 'PRICE_GAP_ABOVE_OK', 'PRICE_GAP_TOO_WIDE']);
    expect(o).toEqual({ kind: 'blocked', codes: ['PRICE_GAP_TOO_WIDE', 'TRADE_SIZE_CAP'] });
    expect(checkLine(o)).toBe('Blocked by your rule: PRICE_GAP_TOO_WIDE, TRADE_SIZE_CAP');
    expect(checkLine(decide(['PAUSED']))).toBe('Blocked by your rule: PAUSED');
  });

  it('fail closed on a code that is not in the catalogue', () => {
    expect(() => decide(['NOT_A_CODE' as RuleCode])).toThrow(/NOT_A_CODE/);
    expect(() => decide(['NEW_TOKEN', 'paused' as RuleCode])).toThrow(/paused/);
  });

  it('refuse to write a line that no set of rules can produce', () => {
    expect(checkLine({ kind: 'blocked', codes: ['PAUSED', 'TRADE_SIZE_CAP'] })).toBe(
      'Blocked by your rule: PAUSED, TRADE_SIZE_CAP',
    );
    const bad: unknown[] = [
      { kind: 'needs_ok', codes: [] },
      { kind: 'blocked', codes: [] },
      { kind: 'needs_ok', codes: ['PAUSED'] },
      { kind: 'blocked', codes: ['NEW_TOKEN'] },
      { kind: 'blocked', codes: ['NOT_A_CODE'] },
      { kind: 'blocked', codes: ['PAUSED', 'PAUSED'] },
      { kind: 'maybe' },
    ];
    for (const outcome of bad) expect(() => checkLine(outcome as Outcome), JSON.stringify(outcome)).toThrow();
  });

  it('property: any codes give exactly one of the three lines, blocking wins, and the line reads back', () => {
    fc.assert(
      fc.property(fc.array(fc.constantFrom(...ALL), { maxLength: 12 }), (codes) => {
        const outcome = decide(codes);
        const line = checkLine(outcome);
        expect(line).toMatch(LINE_PATTERN);
        expect(parseLine(line)).toEqual(outcome);
        const blocks: BlockCode[] = BLOCK_CODES.filter((c) => codes.some((x) => x === c));
        const holds: HoldCode[] = HOLD_CODES.filter((c) => codes.some((x) => x === c));
        if (blocks.length > 0) expect(outcome).toEqual({ kind: 'blocked', codes: blocks });
        else if (holds.length > 0) expect(outcome).toEqual({ kind: 'needs_ok', codes: holds });
        else expect(outcome).toEqual({ kind: 'allowed' });
        expect(codes.filter(isBlockCode).length > 0).toBe(line.startsWith(BLOCKED_PREFIX));
        expect(codes.filter(isHoldCode).length > 0 && blocks.length === 0).toBe(
          line.startsWith(NEEDS_OK_PREFIX),
        );
      }),
    );
  });

  it('read back each line, and nothing that is not exactly one of them', () => {
    expect(parseLine('Allowed: within your limits')).toEqual({ kind: 'allowed' });
    expect(parseLine('Needs your OK: NEW_TOKEN, PRICE_GAP_ABOVE_OK')).toEqual({
      kind: 'needs_ok',
      codes: ['NEW_TOKEN', 'PRICE_GAP_ABOVE_OK'],
    });
    expect(parseLine('Blocked by your rule: PAUSED')).toEqual({ kind: 'blocked', codes: ['PAUSED'] });
    for (const text of [
      '',
      'Allowed',
      'allowed: within your limits',
      'Allowed: within your limits.',
      ' Allowed: within your limits',
      'Allowed: within your limits\n',
      'Needs your OK: ',
      'Needs your ok: NEW_TOKEN',
      'Needs your OK: NEW_TOKEN,PRICE_GAP_ABOVE_OK',
      'Needs your OK: NEW_TOKEN, NEW_TOKEN',
      'Needs your OK: PAUSED',
      'Blocked by your rule: NEW_TOKEN',
      'Blocked by your rule: NOT_A_CODE',
      'Blocked by your rule: PAUSED\nAllowed: within your limits',
    ])
      expect(parseLine(text), JSON.stringify(text)).toBeUndefined();
  });

  it('never carry a verdict-like label', () => {
    const banned = new RegExp([['sa', 'fe'].join(''), ['sc', 'am'].join('')].join('|'), 'i');
    for (const text of [ALLOWED_LINE, NEEDS_OK_PREFIX, BLOCKED_PREFIX, ...ALL])
      expect(text).not.toMatch(banned);
  });
});
