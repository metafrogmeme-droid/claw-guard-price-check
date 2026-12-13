// What every command of the CLI shares: its exit codes, its output, and the parts a test replaces (the runtime
// of a mode, the devnet node and the clock's sleep).
import type { SolanaRpc } from '../chain/solana/rpc.js';
import type { TransactionReader } from '../chain/solana/verify-anchor.js';
import { fixtureRuntime, liveRuntime, loadDemoFixtures, DEMO_FIXTURES, type Runtime } from '../runtime.js';
import { httpRpc } from '../chain/solana/rpc.js';

/** Exit codes. An agent must treat anything but 0 as "not allowed". */
export const EXIT = {
  allowed: 0,
  error: 1,
  usage: 2,
  needsOk: 10,
  blocked: 20,
} as const;

/** The devnet node used when none is named. */
export const DEVNET_RPC = 'https://api.devnet.solana.com';

/** Settings an env var can give, for when no option gives them (see .env.example). */
export const FIXTURES_ENV = 'PRICE_CHECK_FIXTURES';
export const JOURNAL_ENV = 'PRICE_CHECK_JOURNAL';
export const RPC_ENV = 'SOLANA_RPC_URL';

type Env = Readonly<Record<string, string | undefined>>;

/** An env var's value, or undefined when it is unset or empty. */
export function setting(env: Env, name: string): string | undefined {
  const v = env[name]?.trim();
  return v === undefined || v === '' ? undefined : v;
}

/** Fixture mode: --fixtures, or PRICE_CHECK_FIXTURES=1. */
export function fixturesOn(flags: ReadonlySet<string>, env: Env): boolean {
  return flags.has('--fixtures') || setting(env, FIXTURES_ENV) === '1';
}

/** The devnet node: --rpc, else SOLANA_RPC_URL, else the public devnet node. */
export function rpcOf(values: ReadonlyMap<string, string>, env: Env): string {
  return values.get('--rpc') ?? setting(env, RPC_ENV) ?? DEVNET_RPC;
}

export interface CliDeps {
  /** The runtime of a mode. */
  readonly runtime: (
    mode: 'live' | 'fixture',
    env: Readonly<Record<string, string | undefined>>,
  ) => Promise<Runtime>;
  /** A devnet node at a URL. */
  readonly rpc: (url: string) => SolanaRpc & TransactionReader;
  readonly sleep: (ms: number) => Promise<void>;
}

export interface CliIo {
  readonly out: (line: string) => void;
  readonly err: (line: string) => void;
  readonly env: Readonly<Record<string, string | undefined>>;
  /** Replaced in tests; the defaults reach the network and the clock. */
  readonly deps?: Partial<CliDeps>;
}

export const DEFAULT_DEPS: CliDeps = {
  runtime: async (mode, env) =>
    mode === 'fixture' ? fixtureRuntime(await loadDemoFixtures(DEMO_FIXTURES)) : liveRuntime(env),
  rpc: (url) => httpRpc(url),
  sleep: (ms) =>
    new Promise((resolve) => {
      setTimeout(resolve, ms);
    }),
};

/** A problem with how a command was called: exit 2. `help` adds the usage text. */
export class UsageError extends Error {
  constructor(
    message: string,
    readonly help = true,
  ) {
    super(message);
    this.name = 'UsageError';
  }
}
