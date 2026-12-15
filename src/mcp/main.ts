#!/usr/bin/env node
// Process entry of the MCP server, over stdio. All logic is in server.ts and tool.ts, which are tested; this file
// only wires them to the process. stdout carries the protocol, so every note goes to stderr.
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';

import { DEFAULT_DEPS } from '../cli/io.js';
import { DEFAULT_POLICY, readPolicy } from '../check/policy.js';
import { errorText } from '../http.js';
import { Journal } from '../receipts/journal.js';
import { scrubEnv } from '../secrets.js';
import { createMcpServer, mcpOptions } from './server.js';

const options = mcpOptions(process.argv.slice(2), process.env);
if (typeof options === 'string') {
  console.error(
    `claw-guard-price-check-mcp: ${options}\nUsage: claw-guard-price-check-mcp [--fixtures] [--journal FILE] [--policy FILE] [--rpc URL]`,
  );
  process.exit(2);
}

// a setting that cannot be used (COINGECKO_API_PLAN=pro without a pro key, say) stops the server with one line
// that names the variable: no stack, no value
const runtime = await DEFAULT_DEPS.runtime(options.fixtures ? 'fixture' : 'live', process.env).catch(
  (e: unknown) => {
    console.error(`claw-guard-price-check-mcp: ${scrubEnv(errorText(e), process.env)}`);
    process.exit(1);
  },
);
for (const note of runtime.notes) console.error(`note: ${note}`);
if (runtime.label !== undefined) console.error(`note: every answer is ${runtime.label}`);
const server = createMcpServer({
  runtime,
  policy: options.policy === undefined ? DEFAULT_POLICY : await readPolicy(options.policy),
  journal: await Journal.open(options.journal),
  node: () => DEFAULT_DEPS.rpc(options.rpc),
  env: process.env,
});
await server.connect(new StdioServerTransport());
console.error(`claw-guard-price-check MCP server on stdio; receipts in ${options.journal}`);
