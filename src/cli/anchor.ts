// `anchor`: put the hash of the receipt journal's head on Solana devnet, in a Memo transaction signed by the
// throwaway devnet key in SOLANA_ANCHOR_SECRET_KEY. The key is read from that env var only; the CLI never
// creates, stores or prints a key, and fails clearly when the var is missing.
import { anchorJournal } from '../app/anchor-journal.js';
import { anchorSignerFromEnv } from '../chain/solana/key-env.js';
import type { AnchorSigner } from '../chain/solana/signer.js';
import { errorText } from '../http.js';
import { Journal } from '../receipts/journal.js';
import { FIXTURE_DATA, FIXTURE_JOURNAL, LIVE_JOURNAL } from '../runtime.js';
import { EXIT, fixturesOn, JOURNAL_ENV, rpcOf, setting, type CliDeps, type CliIo } from './io.js';
import { readOptions } from './options.js';

const SPEC = { values: ['--journal', '--rpc'], flags: ['--fixtures', '--json'], positionals: 0 };

/** The journal: --journal, else PRICE_CHECK_JOURNAL, else the fixture or the live journal. */
export function journalOf(
  values: ReadonlyMap<string, string>,
  fixtures: boolean,
  env: Readonly<Record<string, string | undefined>>,
): string {
  return values.get('--journal') ?? setting(env, JOURNAL_ENV) ?? (fixtures ? FIXTURE_JOURNAL : LIVE_JOURNAL);
}

export async function anchorCommand(args: readonly string[], io: CliIo, deps: CliDeps): Promise<number> {
  const { values, flags } = readOptions(args, SPEC);
  let signer: AnchorSigner;
  try {
    signer = anchorSignerFromEnv(io.env);
  } catch (e) {
    io.err(`anchor: ${errorText(e)} Nothing was signed or sent.`);
    return EXIT.error;
  }
  const fixtures = fixturesOn(flags, io.env);
  const path = journalOf(values, fixtures, io.env);
  const journal = await Journal.open(path);
  if (fixtures) io.err(`note: ${path} holds checks run on ${FIXTURE_DATA}`);
  const rpc = deps.rpc(rpcOf(values, io.env));
  const a = await anchorJournal(journal, { rpc, signer, sleep: deps.sleep });
  if (flags.has('--json')) io.out(JSON.stringify({ journal: path, ...a }, null, 2));

  switch (a.kind) {
    case 'nothing-new':
      if (!flags.has('--json')) {
        io.out(
          `Nothing new to anchor: receipt ${a.head.seq} of ${path} is the anchor of receipt ${String(a.head.data['anchoredSeq'])}`,
        );
      }
      return EXIT.allowed;
    case 'refused':
      io.err(`anchor: ${a.reason}`);
      return EXIT.error;
    case 'failed':
      io.err(`anchor: ${a.reason}. No receipt was written for it.\n  explorer: ${a.explorer}`);
      return EXIT.error;
    case 'anchored':
      if (!flags.has('--json')) {
        io.out(
          [
            a.confirmed
              ? `Anchored on Solana devnet: receipt ${a.anchoredSeq} of ${path}`
              : `Sent to Solana devnet, not confirmed yet: receipt ${a.anchoredSeq} of ${path}`,
            `  memo: ${a.memo}`,
            `  transaction: ${a.signature}`,
            `  explorer: ${a.explorer}`,
            `  signed by: ${a.payer} (the throwaway devnet key in SOLANA_ANCHOR_SECRET_KEY)`,
            `  anchor receipt: ${a.receipt.seq}, ${a.receipt.hash}`,
            ...(a.sendError === undefined ? [] : [`  the node said: ${a.sendError}`]),
            ...(a.confirmed ? [] : ['Run verify later to check that it landed.']),
          ].join('\n'),
        );
      }
      return a.confirmed ? EXIT.allowed : EXIT.error;
  }
}
