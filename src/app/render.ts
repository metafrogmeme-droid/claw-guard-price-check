// A check's answer as text and as JSON, the same for every entry point. The line comes first and is the only
// text that reads like one of the three lines. In fixture mode every answer says "fixture data" (the label).
// Wherever a figure shows Coingecko, GeckoTerminal or Pyth data, their credit is printed with its link.
import type { PriceCheck } from './price-check.js';
import type { AnchorCheck, ReceiptVerification } from './verify-receipt.js';

/** The answer as lines of text. `journal` is where the receipt was written, when there is a file. */
export function checkText(pc: PriceCheck, journal: string | undefined): string[] {
  const { result } = pc;
  const lines = [result.line];
  if (pc.label !== undefined) lines.push(`Data: ${pc.label}: recorded answers, not live prices`);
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

/** `n thing` or `n things`. */
const count = (n: number, thing: string): string => `${n} ${thing}${n === 1 ? '' : 's'}`;

function anchorLines(a: AnchorCheck): string[] {
  switch (a.status) {
    case 'verified': {
      const slot = a.slot === undefined ? '' : `, slot ${a.slot}`;
      const at = a.blockTime === undefined ? '' : `, ${new Date(a.blockTime * 1000).toISOString()}`;
      return [
        `  anchor: receipt ${a.anchorSeq} put the hash of receipt ${a.anchoredSeq} on devnet in transaction ${a.signature}${slot}${at}`,
        `  memo: ${a.memo}`,
        `  explorer: ${a.explorer}`,
      ];
    }
    case 'unanchored':
      return ['  anchor: none yet; run anchor to put the head of the journal on devnet'];
    case 'skipped':
      return ['  anchor: not looked at (offline)'];
    case 'failed':
      return [
        '  anchor: not verified',
        ...a.tried.flatMap((t) =>
          t.problems.map((p) => `    anchor receipt ${t.anchorSeq} (${t.signature}): ${p}`),
        ),
      ];
  }
}

/** A receipt's verification as lines of text: verified or not first, then each part of it. */
export function verifyText(v: ReceiptVerification, path: string, offline: boolean): string[] {
  const r = v.receipt;
  const which = r === undefined ? `the journal ${path}` : `receipt ${r.seq} of ${path}`;
  const head = !v.ok
    ? `Not verified: ${which}`
    : offline
      ? `Verified offline: ${which}, its hash chain and line only; its devnet anchor was not looked at`
      : `Verified: ${which}, with its anchor on Solana devnet`;
  const lines = [head];
  if (r !== undefined) {
    lines.push(`  receipt: ${r.seq}, ${r.kind} at ${r.ts}, hash ${r.hash}`);
    if (typeof r.data['data'] === 'string') lines.push(`  data: ${r.data['data']}`);
    if (r.kind === 'check' && v.problems.length === 0) {
      lines.push(`  line: ${JSON.stringify(r.data['line'])} follows from its codes`);
    }
  }
  for (const p of v.problems) lines.push(`  line: ${p}`);
  if (v.chain.ok)
    lines.push(`  hash chain: ${count(v.chain.count, 'receipt')}, every hash and link verifies`);
  else {
    lines.push(`  hash chain: does not verify`);
    for (const p of v.chain.problems) lines.push(`    receipt ${p.seq}: ${p.problem}`);
  }
  lines.push(...anchorLines(v.anchor));
  return lines;
}

/** A receipt's verification as plain JSON. */
export function verifyJson(v: ReceiptVerification, journal: string): Record<string, unknown> {
  const r = v.receipt;
  return {
    ok: v.ok,
    journal,
    receipt: r === undefined ? undefined : { seq: r.seq, kind: r.kind, ts: r.ts, hash: r.hash },
    ...(typeof r?.data['data'] === 'string' ? { data: r.data['data'] } : {}),
    chain: v.chain,
    problems: v.problems,
    anchor: v.anchor,
  };
}
