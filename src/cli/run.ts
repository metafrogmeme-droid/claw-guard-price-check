// The CLI. Its commands and exit codes are fixed and tested. The check itself is built (src/check/pipeline.ts,
// M1); the CLI runs it from the MVP. Until then `check` says it is not built yet, without printing any of the
// three check lines.
import { requestProblem } from '../quote/request.js';

/** Exit codes. An agent must treat anything but 0 as "not allowed". */
export const EXIT = {
  allowed: 0,
  error: 1,
  usage: 2,
  needsOk: 10,
  blocked: 20,
  notBuilt: 69,
} as const;

export interface CliIo {
  readonly out: (line: string) => void;
  readonly err: (line: string) => void;
  readonly env: Readonly<Record<string, string | undefined>>;
}

export const USAGE = `Usage: claw-guard-price-check <command> [options]

Before an agent signs a Solana swap, compare its quote with Coingecko data and answer with one line.

Commands:
  check --in <mint> --out <mint> --amount <raw> [--slippage-bps N] [--policy FILE] [--fixtures] [--json]
            check one swap (MVP)
  anchor    anchor the head of the receipt journal on Solana devnet (MVP)
  verify    check the hash chain of the receipt journal (MVP)
  help      print this text (also --help or -h)

Options of check:
  --in <mint>         mint of the token the swap sells
  --out <mint>        mint of the token the swap buys
  --amount <raw>      amount sold, in raw units of the input token (its smallest unit)
  --slippage-bps N    slippage to ask the quote for, 0 to 10000 basis points
  --policy FILE       the owner's limits, a JSON file like docs/policy.example.json
  --fixtures          answer from the recorded fixtures; every figure is then labelled as a fixture
  --json              print the answer as JSON

Exit codes: 0 allowed, 10 needs your OK, 20 blocked by a rule, 2 usage error, 1 unexpected error,
69 not built yet. An agent must treat anything but 0 as not allowed.

Not built yet in this CLI: check, anchor and verify come with the MVP (Fri 11 Dec).`;

const HELP: readonly string[] = ['help', '--help', '-h'];
const VALUE_OPTIONS: readonly string[] = ['--in', '--out', '--amount', '--slippage-bps', '--policy'];
const FLAGS: readonly string[] = ['--fixtures', '--json'];

/** The options of `check` by name, or what is wrong with them. Values are not printed back in full. */
function readOptions(args: readonly string[]): Map<string, string> | string {
  const options = new Map<string, string>();
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? '';
    const shown = arg.slice(0, 40);
    if (options.has(arg)) return `${shown} is given twice`;
    if (FLAGS.includes(arg)) {
      options.set(arg, '');
    } else if (VALUE_OPTIONS.includes(arg)) {
      const value = args[i + 1];
      if (value === undefined || value.startsWith('--')) return `${arg} needs a value`;
      options.set(arg, value);
      i++;
    } else {
      return arg.startsWith('-') ? `unknown option ${shown}` : `unexpected argument ${shown}`;
    }
  }
  return options;
}

/** What is wrong with the options of `check`, or undefined when it could run. */
function checkProblem(args: readonly string[]): string | undefined {
  const options = readOptions(args);
  if (typeof options === 'string') return options;
  const inputMint = options.get('--in');
  const outputMint = options.get('--out');
  const amount = options.get('--amount');
  if (inputMint === undefined || outputMint === undefined || amount === undefined) {
    return '--in, --out and --amount are required';
  }
  if (!/^[1-9][0-9]*$/.test(amount)) return 'the amount is not a whole number of raw units above 0';
  const slippage = options.get('--slippage-bps');
  if (slippage !== undefined && !/^[0-9]{1,5}$/.test(slippage)) {
    return 'the slippage is not a whole number of basis points from 0 to 10000';
  }
  return requestProblem({
    inputMint,
    outputMint,
    amount: BigInt(amount),
    ...(slippage === undefined ? {} : { slippageBps: Number(slippage) }),
  });
}

function usageError(io: CliIo, problem: string): number {
  io.err(`claw-guard-price-check: ${problem}\n\n${USAGE}`);
  return EXIT.usage;
}

function run(argv: readonly string[], io: CliIo): number {
  const [command = '', ...args] = argv;
  if (HELP.includes(command)) {
    io.out(USAGE);
    return EXIT.allowed;
  }
  switch (command) {
    case 'check': {
      const problem = checkProblem(args);
      if (problem !== undefined) return usageError(io, `check: ${problem}`);
      io.err(
        'check: not built yet in the CLI. The options are valid; the CLI runs the check from the MVP (Fri 11 Dec).',
      );
      return EXIT.notBuilt;
    }
    case 'anchor':
    case 'verify':
      io.err(`${command}: not built yet. It comes with the MVP (Fri 11 Dec).`);
      return EXIT.notBuilt;
    case '':
      return usageError(io, 'no command given');
    default:
      return usageError(io, `unknown command ${command.slice(0, 40)}`);
  }
}

/** Runs one command and resolves with its exit code. */
export function runCli(argv: readonly string[], io: CliIo): Promise<number> {
  // a Promise, so that anything thrown becomes a rejection the process entry reports as exit 1
  return new Promise((resolve) => {
    resolve(run(argv, io));
  });
}
