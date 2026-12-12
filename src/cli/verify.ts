// `verify`: re-check a receipt. Its journal's hash chain, its line against its own codes, and the devnet
// transaction of an anchor that covers it. --offline leaves devnet out. Exit 0 only when all of it verifies.
import { verifyReceipt, type AnchorCheck, type ReceiptVerification } from '../app/verify-receipt.js';
import { readJournal } from '../receipts/journal.js';
import { DEVNET_RPC, EXIT, type CliDeps, type CliIo } from './io.js';
import { journalOf } from './anchor.js';
import { readOptions } from './options.js';

const SPEC = {
  values: ['--journal', '--receipt', '--rpc'],
  flags: ['--fixtures', '--offline', '--json'],
  positionals: 0,
};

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
      return ['  anchor: not looked at (--offline)'];
    case 'failed':
      return [
        '  anchor: not verified',
        ...a.tried.flatMap((t) =>
          t.problems.map((p) => `    anchor receipt ${t.anchorSeq} (${t.signature}): ${p}`),
        ),
      ];
  }
}

function text(v: ReceiptVerification, path: string, offline: boolean): string[] {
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

export async function verifyCommand(args: readonly string[], io: CliIo, deps: CliDeps): Promise<number> {
  const { values, flags } = readOptions(args, SPEC);
  const path = journalOf(values, flags.has('--fixtures'));
  const offline = flags.has('--offline');
  const receipts = await readJournal(path);
  const v = await verifyReceipt(receipts, {
    target: values.get('--receipt'),
    offline,
    node: offline ? undefined : deps.rpc(values.get('--rpc') ?? DEVNET_RPC),
  });
  if (flags.has('--json')) {
    const r = v.receipt;
    io.out(
      JSON.stringify(
        {
          ok: v.ok,
          journal: path,
          receipt: r === undefined ? undefined : { seq: r.seq, kind: r.kind, ts: r.ts, hash: r.hash },
          ...(typeof r?.data['data'] === 'string' ? { data: r.data['data'] } : {}),
          chain: v.chain,
          problems: v.problems,
          anchor: v.anchor,
        },
        null,
        2,
      ),
    );
  } else {
    io.out(text(v, path, offline).join('\n'));
  }
  return v.ok ? EXIT.allowed : EXIT.error;
}
