// The rule code catalogue, and its parity with the rule table in docs/PLAN.md section 6: a code is added to
// both or to neither.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { BLOCK_CODES, HOLD_CODES, isBlockCode, isHoldCode } from '../src/check/codes.js';

const PLAN = readFileSync(join(import.meta.dirname, '..', 'docs', 'PLAN.md'), 'utf8');

/** The rows of the table in section 6, as code and kind. */
function planRows(): { code: string; kind: string }[] {
  const section = PLAN.split(/^## /m).find((s) => s.startsWith('6. Rule catalogue')) ?? '';
  return [...section.matchAll(/^\| `([A-Z0-9_]+)` \| (block|hold) \|/gm)].map((m) => ({
    code: m[1] ?? '',
    kind: m[2] ?? '',
  }));
}

describe('rule codes', () => {
  it('are upper snake case, each listed once, and either block or hold', () => {
    const all = [...BLOCK_CODES, ...HOLD_CODES];
    for (const code of all) expect(code).toMatch(/^[A-Z][A-Z0-9_]*$/);
    expect(new Set(all).size).toBe(all.length);
    for (const code of BLOCK_CODES) expect([isBlockCode(code), isHoldCode(code)]).toEqual([true, false]);
    for (const code of HOLD_CODES) expect([isBlockCode(code), isHoldCode(code)]).toEqual([false, true]);
    expect(isBlockCode('NOT_A_CODE')).toBe(false);
    expect(isHoldCode('paused')).toBe(false);
  });

  it('match the table in docs/PLAN.md section 6, code for code and kind for kind', () => {
    const rows = planRows();
    expect(rows).toHaveLength(BLOCK_CODES.length + HOLD_CODES.length);
    const of = (kind: string): string[] =>
      rows
        .filter((r) => r.kind === kind)
        .map((r) => r.code)
        .sort();
    expect(of('block')).toEqual([...BLOCK_CODES].sort());
    expect(of('hold')).toEqual([...HOLD_CODES].sort());
  });
});
