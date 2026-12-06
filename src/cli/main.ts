#!/usr/bin/env node
// Process entry of the CLI. All logic is in run.ts, which is tested; this file only wires it to the process.
import { EXIT, runCli } from './run.js';

process.exitCode = await runCli(process.argv.slice(2), {
  out: (line) => {
    console.log(line);
  },
  err: (line) => {
    console.error(line);
  },
  env: process.env,
}).catch((e: unknown) => {
  console.error(`claw-guard-price-check: unexpected error: ${e instanceof Error ? e.message : 'unknown'}`);
  return EXIT.error;
});
