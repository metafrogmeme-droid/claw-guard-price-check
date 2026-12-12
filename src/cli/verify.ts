// `verify`: re-check a receipt. Its journal's hash chain, its line against its own codes, and the devnet
// transaction of an anchor that covers it. --offline leaves devnet out. Exit 0 only when all of it verifies.
import { verifyJson, verifyText } from '../app/render.js';
import { verifyReceipt } from '../app/verify-receipt.js';
import { readJournal } from '../receipts/journal.js';
import { EXIT, fixturesOn, rpcOf, type CliDeps, type CliIo } from './io.js';
import { journalOf } from './anchor.js';
import { readOptions } from './options.js';

const SPEC = {
  values: ['--journal', '--receipt', '--rpc'],
  flags: ['--fixtures', '--offline', '--json'],
  positionals: 0,
};

export async function verifyCommand(args: readonly string[], io: CliIo, deps: CliDeps): Promise<number> {
  const { values, flags } = readOptions(args, SPEC);
  const path = journalOf(values, fixturesOn(flags, io.env), io.env);
  const offline = flags.has('--offline');
  const receipts = await readJournal(path);
  const v = await verifyReceipt(receipts, {
    target: values.get('--receipt'),
    offline,
    node: offline ? undefined : deps.rpc(rpcOf(values, io.env)),
  });
  if (flags.has('--json')) io.out(JSON.stringify(verifyJson(v, path), null, 2));
  else io.out(verifyText(v, path, offline).join('\n'));
  return v.ok ? EXIT.allowed : EXIT.error;
}
