// The MCP server: price_check and verify_receipt over the MCP TypeScript SDK. The tools keep their own JSON
// schemas (the SDK's registerTool takes zod schemas), so their requests are handled on McpServer's underlying
// server, as the SDK documents for advanced use. The transport is the caller's: stdio in main.ts, in memory in the tests. Its options
// and its journals are here, so they are tested; main.ts only wires them to the process.
import { join } from 'node:path';

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type CallToolResult,
} from '@modelcontextprotocol/sdk/types.js';

import { fixturesOn, rpcOf } from '../cli/io.js';
import { parseOptions } from '../cli/options.js';
import {
  handlePriceCheck,
  handleVerifyReceipt,
  PRICE_CHECK_TOOL,
  VERIFY_RECEIPT_TOOL,
  type ToolContext,
  type ToolResult,
} from './tool.js';

export type McpContext = ToolContext;

/** The MCP server's own journals, apart from the CLI's, so that two processes never write one journal. */
export const MCP_LIVE_JOURNAL = join('runs', 'mcp-receipts.jsonl');
export const MCP_FIXTURE_JOURNAL = join('runs', 'mcp-fixture-receipts.jsonl');

export const SERVER_INFO = { name: 'claw-guard-price-check', version: '0.1.0' } as const;

export interface McpOptions {
  readonly fixtures: boolean;
  readonly journal: string;
  readonly policy: string | undefined;
  readonly rpc: string;
}

/** The server's options from its command line, or what is wrong with them. */
export function mcpOptions(
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>> = {},
): McpOptions | string {
  const o = parseOptions(argv, {
    values: ['--journal', '--policy', '--rpc'],
    flags: ['--fixtures'],
    positionals: 0,
  });
  if (typeof o === 'string') return o;
  const fixtures = fixturesOn(o.flags, env);
  return {
    fixtures,
    journal: o.values.get('--journal') ?? (fixtures ? MCP_FIXTURE_JOURNAL : MCP_LIVE_JOURNAL),
    policy: o.values.get('--policy'),
    rpc: rpcOf(o.values, env),
  };
}

/** A tool's result as the protocol carries it. */
function answer(r: ToolResult): CallToolResult {
  return {
    content: [...r.content],
    ...(r.isError === true ? { isError: true } : {}),
    ...(r.structuredContent === undefined ? {} : { structuredContent: r.structuredContent }),
  };
}

/** A server with the two tools, not yet connected to a transport. */
export function createMcpServer(ctx: McpContext): McpServer {
  const mcp = new McpServer(SERVER_INFO, {
    capabilities: { tools: {} },
    instructions:
      'Call price_check before you sign a Solana swap, and sign only when its first line is "Allowed: within ' +
      'your limits". verify_receipt re-checks a receipt and its devnet anchor.',
  });
  const tools = [PRICE_CHECK_TOOL, VERIFY_RECEIPT_TOOL];
  const { server } = mcp;
  server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })),
  }));
  server.setRequestHandler(CallToolRequestSchema, async (request): Promise<CallToolResult> => {
    const { name, arguments: args } = request.params;
    if (name === PRICE_CHECK_TOOL.name) return answer(await handlePriceCheck(args ?? {}, ctx));
    if (name === VERIFY_RECEIPT_TOOL.name) return answer(await handleVerifyReceipt(args ?? {}, ctx));
    return { isError: true, content: [{ type: 'text', text: `unknown tool ${name.slice(0, 40)}` }] };
  });
  return mcp;
}
