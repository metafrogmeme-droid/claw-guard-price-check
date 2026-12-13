// `check`: one swap, given as a token and a size or as two mints and a raw amount, checked against the owner's
// limits. The line comes first; the exit code says the outcome.
import { readFile } from 'node:fs/promises';

import { InputError, priceCheck, type SwapInput } from '../app/price-check.js';
import { checkJson, checkText } from '../app/render.js';
import { DEFAULT_POLICY, PolicyError, readPolicy, type Policy } from '../check/policy.js';
import { errorText } from '../http.js';
import { Journal } from '../receipts/journal.js';
import { EXIT, fixturesOn, JOURNAL_ENV, setting, UsageError, type CliDeps, type CliIo } from './io.js';
import { readOptions, type Options } from './options.js';

const SPEC = {
  values: [
    '--size',
    '--with',
    '--in',
    '--out',
    '--amount',
    '--slippage-bps',
    '--quote',
    '--policy',
    '--journal',
  ],
  flags: ['--sell', '--fixtures', '--json'],
  positionals: 1,
};

/** A whole number of basis points from 0 to 10000. */
function slippage(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  if (!/^[0-9]{1,5}$/.test(value) || Number(value) > 10_000) {
    throw new UsageError('the slippage is not a whole number of basis points from 0 to 10000');
  }
  return Number(value);
}

async function quoteFile(path: string | undefined): Promise<unknown> {
  if (path === undefined) return undefined;
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (e) {
    throw new UsageError(`--quote ${path}: cannot be read (${errorText(e)})`, false);
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new UsageError(`--quote ${path}: not JSON`, false);
  }
}

async function policyFile(path: string | undefined): Promise<Policy> {
  if (path === undefined) return DEFAULT_POLICY;
  try {
    return await readPolicy(path);
  } catch (e) {
    if (e instanceof PolicyError) throw new UsageError(`--policy ${e.message}`, false);
    throw e;
  }
}

/** The swap the options describe. */
async function swapInput(options: Options): Promise<SwapInput> {
  const { values, flags, positionals } = options;
  const token = positionals[0];
  const size = values.get('--size');
  const mints = ['--in', '--out', '--amount'].filter((o) => values.has(o));
  const slippageBps = slippage(values.get('--slippage-bps'));
  const quote = await quoteFile(values.get('--quote'));
  const extra = {
    ...(slippageBps === undefined ? {} : { slippageBps }),
    ...(quote === undefined ? {} : { quote }),
  };
  if (token !== undefined || size !== undefined) {
    if (mints.length > 0)
      throw new UsageError('give a token and --size, or --in, --out and --amount, not both');
    if (token === undefined || size === undefined) throw new UsageError('a token and --size go together');
    const other = values.get('--with');
    return {
      token,
      size,
      ...(flags.has('--sell') ? { side: 'sell' as const } : {}),
      ...(other === undefined ? {} : { with: other }),
      ...extra,
    };
  }
  if (mints.length < 3) throw new UsageError('give a token and --size, or --in, --out and --amount');
  if (flags.has('--sell') || values.has('--with')) {
    throw new UsageError('--sell and --with go with a token and --size, not with --in and --out');
  }
  const amount = values.get('--amount') ?? '';
  if (!/^[1-9][0-9]{0,19}$/.test(amount)) {
    throw new UsageError('the amount is not a whole number of raw units above 0');
  }
  return {
    inputMint: values.get('--in') ?? '',
    outputMint: values.get('--out') ?? '',
    amount: BigInt(amount),
    ...extra,
  };
}

export async function checkCommand(args: readonly string[], io: CliIo, deps: CliDeps): Promise<number> {
  const options = readOptions(args, SPEC);
  const input = await swapInput(options);
  const policy = await policyFile(options.values.get('--policy'));
  const runtime = await deps.runtime(fixturesOn(options.flags, io.env) ? 'fixture' : 'live', io.env);
  const path = options.values.get('--journal') ?? setting(io.env, JOURNAL_ENV) ?? runtime.journalPath;
  const journal = await Journal.open(path);
  for (const note of runtime.notes) io.err(`note: ${note}`);
  let pc;
  try {
    pc = await priceCheck(input, { runtime, policy, journal });
  } catch (e) {
    if (e instanceof InputError) throw new UsageError(e.message, false);
    throw e;
  }
  if (options.flags.has('--json')) io.out(JSON.stringify(checkJson(pc, path), null, 2));
  else io.out(checkText(pc, path).join('\n'));
  switch (pc.result.outcome.kind) {
    case 'allowed':
      return EXIT.allowed;
    case 'needs_ok':
      return EXIT.needsOk;
    case 'blocked':
      return EXIT.blocked;
  }
}
