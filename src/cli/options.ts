// The options of one command: flags, options that take a value, and positional arguments. Anything else, an
// option given twice or an option without its value is refused. Values are never printed back in full.
import { UsageError } from './io.js';

export interface OptionSpec {
  /** Options that take a value, such as --size. */
  readonly values: readonly string[];
  /** Options that take none, such as --json. */
  readonly flags: readonly string[];
  /** How many positional arguments the command takes at most. */
  readonly positionals: number;
}

export interface Options {
  readonly positionals: readonly string[];
  readonly values: ReadonlyMap<string, string>;
  readonly flags: ReadonlySet<string>;
}

/** The options as given, or what is wrong with them. */
export function parseOptions(args: readonly string[], spec: OptionSpec): Options | string {
  const positionals: string[] = [];
  const values = new Map<string, string>();
  const flags = new Set<string>();
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? '';
    const shown = arg.slice(0, 40);
    if (values.has(arg) || flags.has(arg)) return `${shown} is given twice`;
    if (spec.flags.includes(arg)) {
      flags.add(arg);
    } else if (spec.values.includes(arg)) {
      const value = args[i + 1];
      if (value === undefined || value.startsWith('--')) return `${arg} needs a value`;
      values.set(arg, value);
      i++;
    } else if (arg.startsWith('-')) {
      return `unknown option ${shown}`;
    } else if (positionals.length < spec.positionals) {
      positionals.push(arg);
    } else {
      return `unexpected argument ${shown}`;
    }
  }
  return { positionals, values, flags };
}

/** The options of a command, or a UsageError saying what is wrong with them. */
export function readOptions(args: readonly string[], spec: OptionSpec): Options {
  const options = parseOptions(args, spec);
  if (typeof options === 'string') throw new UsageError(options);
  return options;
}
