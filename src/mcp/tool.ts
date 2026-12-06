// The MCP tool `price_check`. M0: the descriptor and its input schema are fixed and tested; the handler is not
// built yet (MVP) and answers with an error result, never with one of the three check lines. The MVP serves it
// over stdio with the MCP TypeScript SDK.

export interface ToolText {
  readonly type: 'text';
  readonly text: string;
}

export interface ToolResult {
  readonly isError?: boolean;
  readonly content: readonly ToolText[];
}

export interface ToolDescriptor {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: {
    readonly type: 'object';
    readonly properties: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
    readonly required: readonly string[];
    readonly additionalProperties: false;
  };
}

export const PRICE_CHECK_TOOL: ToolDescriptor = {
  name: '',
  description: '',
  inputSchema: { type: 'object', properties: {}, required: [], additionalProperties: false },
};

export function handlePriceCheck(_args: unknown): Promise<ToolResult> {
  return Promise.reject(new Error('not implemented'));
}
