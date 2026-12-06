// The CLI. M0: the commands and exit codes are fixed and tested; `check` is not built yet (M1) and answers so,
// without printing any of the three check lines.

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

export const USAGE = '';

/** Runs one command and resolves with its exit code. */
export function runCli(_argv: readonly string[], _io: CliIo): Promise<number> {
  return Promise.reject(new Error('not implemented'));
}
