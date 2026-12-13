// The web page's server, as plain functions: the static page and its files from web/, and a tiny API that runs
// the same check as the CLI. GET /api/info says the mode and lists the demo swaps; POST /api/check takes the
// input of the MCP tool as JSON and answers with the CLI's JSON answer. Only the listed paths are served, so
// nothing outside web/ can be reached. server.ts wires this to a socket.
import { join } from 'node:path';

import { priceCheckInput } from '../app/input.js';
import { InputError, priceCheck } from '../app/price-check.js';
import { checkJson } from '../app/render.js';
import type { Policy } from '../check/policy.js';
import { fixturesOn } from '../cli/io.js';
import { parseOptions } from '../cli/options.js';
import { SCENARIOS } from '../fixtures/scenarios.js';
import { errorText } from '../http.js';
import type { Journal } from '../receipts/journal.js';
import type { Runtime } from '../runtime.js';
import { scrubEnv } from '../secrets.js';

export interface WebRequest {
  readonly method: string;
  readonly path: string;
  readonly body?: string;
}

export interface WebResponse {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  /** Text, or the bytes of a file such as an image. */
  readonly body: string | Uint8Array;
}

export interface WebContext {
  readonly runtime: Runtime;
  readonly policy: Policy;
  readonly journal: Journal;
  readonly env: Readonly<Record<string, string | undefined>>;
  /** A file of web/ by name, as text or bytes, or undefined when it is not there. */
  readonly file: (name: string) => Promise<string | Uint8Array | undefined>;
}

/** The web server's own journals, apart from the CLI's and the MCP server's. */
export const WEB_LIVE_JOURNAL = join('runs', 'web-receipts.jsonl');
export const WEB_FIXTURE_JOURNAL = join('runs', 'web-fixture-receipts.jsonl');

export const MAX_BODY_BYTES = 16 * 1024;

/** The page loads its own script, style and data only, and may be framed by nobody. */
export const PAGE_POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "connect-src 'self'",
  "img-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

const BASE_HEADERS = {
  'content-security-policy': PAGE_POLICY,
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
} as const;

/** The files of web/ that are served, by path, with their types. */
const FILES: ReadonlyMap<string, { readonly name: string; readonly type: string }> = new Map([
  ['/', { name: 'index.html', type: 'text/html; charset=utf-8' }],
  ['/index.html', { name: 'index.html', type: 'text/html; charset=utf-8' }],
  ['/app.js', { name: 'app.js', type: 'text/javascript; charset=utf-8' }],
  ['/style.css', { name: 'style.css', type: 'text/css; charset=utf-8' }],
  ['/fixtures.json', { name: 'fixtures.json', type: 'application/json; charset=utf-8' }],
  // the RUNECLAW brand files, copied byte for byte from the house repositories (PROVENANCE.md)
  ['/assets/runeclaw-wordmark.png', { name: 'assets/runeclaw-wordmark.png', type: 'image/png' }],
  ['/assets/runeclaw-mark-64.png', { name: 'assets/runeclaw-mark-64.png', type: 'image/png' }],
  ['/assets/runeclaw-mark.png', { name: 'assets/runeclaw-mark.png', type: 'image/png' }],
  ['/assets/runeclaw_owl_round.webp', { name: 'assets/runeclaw_owl_round.webp', type: 'image/webp' }],
]);

const API_METHODS: ReadonlyMap<string, string> = new Map([
  ['/api/info', 'GET'],
  ['/api/check', 'POST'],
]);

function answer(status: number, value: unknown): WebResponse {
  return {
    status,
    headers: {
      ...BASE_HEADERS,
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
    body: JSON.stringify(value),
  };
}

const text = (status: number, body: string, extra: Record<string, string> = {}): WebResponse => ({
  status,
  headers: { ...BASE_HEADERS, 'content-type': 'text/plain; charset=utf-8', ...extra },
  body,
});

async function check(body: string, ctx: WebContext): Promise<WebResponse> {
  if (Buffer.byteLength(body, 'utf8') > MAX_BODY_BYTES) {
    return answer(413, { error: `the body is larger than ${MAX_BODY_BYTES} bytes` });
  }
  let args: unknown;
  try {
    args = JSON.parse(body);
  } catch {
    return answer(400, { error: 'the body is not JSON' });
  }
  const input = priceCheckInput(args);
  if (typeof input === 'string') return answer(400, { error: `invalid input: ${input}` });
  try {
    const pc = await priceCheck(input, ctx);
    return answer(200, checkJson(pc, undefined));
  } catch (e) {
    if (e instanceof InputError) return answer(422, { error: `cannot check this swap: ${e.message}` });
    const clean = scrubEnv(errorText(e), ctx.env);
    return answer(500, { error: `the check could not run: ${clean}` });
  }
}

export async function handleRequest(req: WebRequest, ctx: WebContext): Promise<WebResponse> {
  const file = FILES.get(req.path);
  if (file !== undefined) {
    if (req.method !== 'GET') return text(405, 'method not allowed', { allow: 'GET' });
    const body = await ctx.file(file.name);
    if (body === undefined) return text(404, `${file.name} is not built yet: run pnpm web:build`);
    return {
      status: 200,
      headers: { ...BASE_HEADERS, 'content-type': file.type, 'cache-control': 'no-cache' },
      body,
    };
  }
  const method = API_METHODS.get(req.path);
  if (method === undefined) return text(404, 'not found');
  if (req.method !== method) return text(405, 'method not allowed', { allow: method });
  if (req.path === '/api/info') {
    return answer(200, {
      mode: ctx.runtime.mode,
      data: ctx.runtime.label ?? 'live',
      scenarios: SCENARIOS.map((s) => ({ name: s.name, token: s.token, size: s.size, note: s.note })),
    });
  }
  return check(req.body ?? '', ctx);
}

export interface WebOptions {
  readonly fixtures: boolean;
  readonly journal: string;
  readonly policy: string | undefined;
  readonly port: number;
  readonly host: string;
}

/** The server's options from its command line, or what is wrong with them. */
export function webOptions(
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>> = {},
): WebOptions | string {
  const o = parseOptions(argv, {
    values: ['--journal', '--policy', '--port', '--host'],
    flags: ['--fixtures'],
    positionals: 0,
  });
  if (typeof o === 'string') return o;
  const port = Number(o.values.get('--port') ?? '8787');
  if (!Number.isInteger(port) || port < 1 || port > 65_535)
    return 'the port is not a whole number from 1 to 65535';
  const fixtures = fixturesOn(o.flags, env);
  return {
    fixtures,
    journal: o.values.get('--journal') ?? (fixtures ? WEB_FIXTURE_JOURNAL : WEB_LIVE_JOURNAL),
    policy: o.values.get('--policy'),
    port,
    host: o.values.get('--host') ?? '127.0.0.1',
  };
}
