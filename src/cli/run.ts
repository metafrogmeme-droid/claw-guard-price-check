// The CLI: check, anchor and verify. Its commands and exit codes are fixed and tested. Keys come from the
// environment only, and no output ever holds one: an unexpected error is printed with every key scrubbed.
import { InputError } from '../app/price-check.js';
import { ANCHOR_KEY_ENV } from '../chain/solana/key-env.js';
import { DEMO_KEY_ENV, PLAN_ENV, PRO_KEY_ENV, SHARED_KEY_ENV } from '../coingecko/client.js';
import { errorText } from '../http.js';
import { PYTH_KEY_ENV } from '../reference/pyth.js';
import { FIXTURE_DATA } from '../runtime.js';
import { scrubEnv } from '../secrets.js';
import { anchorCommand } from './anchor.js';
import { checkCommand } from './check.js';
import {
  DEFAULT_DEPS,
  DEVNET_RPC,
  EXIT,
  FIXTURES_ENV,
  JOURNAL_ENV,
  RPC_ENV,
  UsageError,
  type CliIo,
} from './io.js';
import { verifyCommand } from './verify.js';

export { DEVNET_RPC, EXIT, type CliDeps, type CliIo } from './io.js';

export const USAGE = `Usage: claw-guard-price-check <command> [options]

Before an agent signs a Solana swap: price the token from live Coingecko data and the Jupiter quote, compare it
with a reference price, apply your limits, and answer with one line. Every check writes a hash-chained receipt.

Commands:
  check <token> --size N      check buying <token> with N USDC (or selling N <token> with --sell)
  check --in <mint> --out <mint> --amount <raw>
                              check one swap given as two mints and a raw amount
  anchor                      write the hash of the receipt journal's head to Solana devnet, in a memo
  verify                      re-check a receipt: the hash chain, its line, and its anchor on devnet
  help                        print this text (also --help or -h)

Options of check:
  <token>             a Coingecko id (tesla-xstock), a Solana mint, or USDC, USDT or SOL
  --size N            whole units of what is paid: USDC (or the --with token) when buying, <token> when selling
  --with <token>      the other token of the swap; USDC by default
  --sell              sell <token> instead of buying it
  --in <mint>         mint of the token the swap sells
  --out <mint>        mint of the token the swap buys
  --amount <raw>      amount sold, in raw units of the input token (its smallest unit)
  --slippage-bps N    slippage to ask the quote for, 0 to 10000 basis points; 50 by default
  --quote FILE        the Jupiter quote you are about to sign (JSON with quotedAt), instead of fetching one
  --policy FILE       your limits, a JSON file like docs/policy.example.json
  --fixtures          answer from the recorded demo set, with no key and no network; every answer then
                      says "${FIXTURE_DATA}"
  --journal FILE      the receipt journal; runs/receipts.jsonl, or runs/fixture-receipts.jsonl with --fixtures
  --json              print the answer as JSON

Options of anchor:
  --journal FILE, --fixtures   the journal, as for check
  --rpc URL           the Solana devnet RPC node; ${DEVNET_RPC} by default. It must answer
                      with devnet's genesis hash, or nothing is signed.
  --json              print the result as JSON
  The key is read from ${ANCHOR_KEY_ENV}: a throwaway devnet key, never one that holds real funds.
  This tool never creates or stores a key.

Options of verify:
  --receipt N|HASH    the receipt, by sequence number or hash; the latest check by default
  --journal FILE, --fixtures, --rpc URL, --json   as for anchor
  --offline           check the hash chain and the line only, without asking devnet

Environment (see .env.example). Coingecko, all optional: ${DEMO_KEY_ENV}, a free Demo API key, is the
default (Demo API: api.coingecko.com). ${PRO_KEY_ENV} is used only when ${PLAN_ENV}=pro
(Pro API: pro-api.coingecko.com). ${SHARED_KEY_ENV} still works as the key of either plan. With no key: the
keyless public API with backoff, and GeckoTerminal for onchain data. Data is credited "Powered by Coingecko API".
Others: JUPITER_API_KEY (optional), ${PYTH_KEY_ENV} (optional; Pyth's stock prices need it), ${ANCHOR_KEY_ENV}
(anchor only). Options win over these: ${FIXTURES_ENV}=1 (as --fixtures), ${JOURNAL_ENV} (as --journal),
${RPC_ENV} (as --rpc).

Exit codes: check: 0 allowed, 10 needs your OK, 20 blocked by a rule. anchor and verify: 0 done, 1 not done.
Any command: 2 usage error, 1 unexpected error. An agent must treat anything but 0 as not allowed.`;

const HELP: readonly string[] = ['help', '--help', '-h'];

function usageError(io: CliIo, problem: string, help: boolean): number {
  io.err(
    `claw-guard-price-check: ${problem}${help ? `\n\n${USAGE}` : '\nSee claw-guard-price-check --help.'}`,
  );
  return EXIT.usage;
}

/** Runs one command and resolves with its exit code. It does not reject. */
export async function runCli(argv: readonly string[], io: CliIo): Promise<number> {
  const [command = '', ...args] = argv;
  if (HELP.includes(command)) {
    io.out(USAGE);
    return EXIT.allowed;
  }
  const deps = { ...DEFAULT_DEPS, ...io.deps };
  const commands: Readonly<Record<string, typeof checkCommand>> = {
    check: checkCommand,
    anchor: anchorCommand,
    verify: verifyCommand,
  };
  const run = commands[command];
  if (command === '') return usageError(io, 'no command given', true);
  if (run === undefined) return usageError(io, `unknown command ${command.slice(0, 40)}`, true);
  try {
    return await run(args, io, deps);
  } catch (e) {
    const clean = scrubEnv(errorText(e), io.env);
    if (e instanceof UsageError) return usageError(io, `${command}: ${clean}`, e.help);
    if (e instanceof InputError) return usageError(io, `${command}: ${clean}`, false);
    io.err(`claw-guard-price-check: ${command}: ${clean}`);
    return EXIT.error;
  }
}
