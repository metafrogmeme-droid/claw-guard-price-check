// A check's answer as text and as JSON, the same for every entry point. The line comes first and is the only
// text that reads like one of the three lines. In fixture mode every answer says "fixture data". Wherever a
// figure shows Coingecko, GeckoTerminal or Pyth data, their credit is printed with its link.
import { FIXTURE_DATA } from '../runtime.js';
import type { PriceCheck } from './price-check.js';

/** The answer as lines of text. `journal` is where the receipt was written, when there is a file. */
export function checkText(pc: PriceCheck, journal: string | undefined): string[] {
  const { result } = pc;
  const lines = [result.line];
  if (pc.label !== undefined) {
    lines.push(
      pc.label === FIXTURE_DATA
        ? `Data: ${FIXTURE_DATA}, recorded in fixtures/demo; not live prices`
        : `Data: ${pc.label}`,
    );
  }
  lines.push(`Swap: ${pc.swap}`);
  if (result.findings.length > 0) {
    lines.push('', 'Why:');
    for (const f of result.findings) lines.push(`  ${f.code}: ${f.reason}`);
  }
  if (result.figures.length > 0) {
    lines.push('', 'Figures:');
    for (const f of result.figures) lines.push(`  ${f.name}: ${f.value}`, `    from ${f.source}`);
  }
  if (result.credits.length > 0) {
    lines.push('', 'Data from:');
    for (const c of result.credits) lines.push(`  ${c.text}: ${c.url}`);
  }
  const where = journal === undefined ? '' : ` in ${journal}`;
  const label = pc.label === undefined ? '' : ` (${pc.label})`;
  lines.push('', `Receipt ${String(result.receipt.seq)}: ${result.receipt.hash}${where}${label}`);
  return lines;
}

/** The answer as plain JSON: no bigint, nothing JSON cannot hold. */
export function checkJson(pc: PriceCheck, journal: string | undefined): Record<string, unknown> {
  const { result } = pc;
  const r = result.receipt;
  return {
    line: result.line,
    outcome: result.outcome.kind,
    codes: result.codes,
    findings: result.findings,
    figures: result.figures,
    credits: result.credits,
    swap: pc.swap,
    data: pc.label ?? 'live',
    policyHash: result.policyHash,
    receipt: {
      seq: r.seq,
      hash: r.hash,
      prevHash: r.prevHash,
      ts: r.ts,
      ...(journal === undefined ? {} : { journal }),
    },
  };
}
