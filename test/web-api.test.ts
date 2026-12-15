// The web page's server: the static page and its files, and a tiny API (GET /api/info, POST /api/check) that
// runs the same check as the CLI. Fixture mode on the demo set; no network, no socket.
import { createHash } from 'node:crypto';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { DEFAULT_POLICY } from '../src/check/policy.js';
import { BLOCKED_PREFIX, LINE_PATTERN, NEEDS_OK_PREFIX } from '../src/check/wording.js';
import { SCENARIOS } from '../src/fixtures/scenarios.js';
import { Journal } from '../src/receipts/journal.js';
import { DEMO_FIXTURES, FIXTURE_DATA, fixtureRuntime, loadDemoFixtures } from '../src/runtime.js';
import { COINGECKO_CREDIT, GECKOTERMINAL_CREDIT } from '../src/sourced.js';
import { PYTH_CREDIT } from '../src/reference/pyth.js';
import {
  handleRequest,
  MAX_BODY_BYTES,
  PAGE_POLICY,
  webOptions,
  WEB_FIXTURE_JOURNAL,
  WEB_LIVE_JOURNAL,
  type WebContext,
  type WebResponse,
} from '../src/web/api.js';

const STATIC: Readonly<Record<string, string>> = {
  'index.html': '<!doctype html><title>page</title>',
  'app.js': 'console.log(1)',
  'style.css': 'body{}',
  'fixtures.json': '[]',
};

async function context(env = {}): Promise<WebContext> {
  return {
    runtime: fixtureRuntime(await loadDemoFixtures(DEMO_FIXTURES)),
    policy: DEFAULT_POLICY,
    journal: await Journal.open(join(await mkdtemp(join(tmpdir(), 'cgpc-web-')), 'receipts.jsonl')),
    env,
    file: (name) => Promise.resolve(STATIC[name]),
  };
}

const bodyText = (body: string | Uint8Array): string =>
  typeof body === 'string' ? body : new TextDecoder().decode(body);

const json = (body: string | Uint8Array): Record<string, unknown> =>
  JSON.parse(bodyText(body)) as Record<string, unknown>;

/** The brand files the page shows, with their types and the SHA-256 of the house originals. */
const BRAND: readonly (readonly [string, string, string])[] = [
  [
    '/assets/runeclaw-wordmark.png',
    'image/png',
    '20d37add139ef19f7b7faaa9c97319385fc5c2208fedffeeb6dfc58ecdfc9630',
  ],
  [
    '/assets/runeclaw-mark-64.png',
    'image/png',
    '3d451f2cf24e34c587f947b58c69f5ba0d31360e29f45bcbc3058369ca817d55',
  ],
  [
    '/assets/runeclaw-mark.png',
    'image/png',
    '947e28e97f01cca7a6ee81fb324cd39677bf065abb4bc4118a819335c51c8ed4',
  ],
  [
    '/assets/runeclaw_owl_round.webp',
    'image/webp',
    'a2547dc383bf308dc8250b07804581eace57b1c356a76c575b9fb6ffa8a0adc0',
  ],
];

const checkLinesIn = (text: string): string[] =>
  text
    .split(/[\n<>]/)
    .map((l) => l.trim())
    .filter(
      (l) =>
        LINE_PATTERN.test(l) ||
        l.startsWith('Allowed:') ||
        l.startsWith(NEEDS_OK_PREFIX.trim()) ||
        l.startsWith(BLOCKED_PREFIX.trim()),
    );

describe('static files', () => {
  it('serves the page and its files with their types and a strict policy', async () => {
    const ctx = await context();
    const types: Record<string, string> = {
      '/': 'text/html; charset=utf-8',
      '/index.html': 'text/html; charset=utf-8',
      '/app.js': 'text/javascript; charset=utf-8',
      '/style.css': 'text/css; charset=utf-8',
      '/fixtures.json': 'application/json; charset=utf-8',
    };
    for (const [path, type] of Object.entries(types)) {
      const r = await handleRequest({ method: 'GET', path }, ctx);
      expect(r.status, path).toBe(200);
      expect(r.headers['content-type']).toBe(type);
      expect(r.headers['content-security-policy']).toBe(PAGE_POLICY);
      expect(r.headers['x-content-type-options']).toBe('nosniff');
      expect(r.headers['referrer-policy']).toBe('no-referrer');
    }
    expect(PAGE_POLICY).toMatch(/default-src 'none'/);
    expect(PAGE_POLICY).toMatch(/script-src 'self'/);
    expect(PAGE_POLICY).toMatch(/connect-src 'self'/);
    expect(PAGE_POLICY).toMatch(/frame-ancestors 'none'/);
    // no inline script or style, and no eval
    expect(PAGE_POLICY).not.toMatch(/inline|eval/);
  });

  it('serves the brand files of web/assets byte for byte, as images, under the same policy', async () => {
    const ctx = await context();
    const disk = { ...ctx, file: (name: string) => readFile(join('web', name)).catch(() => undefined) };
    for (const [path, type, sha] of BRAND) {
      const r = await handleRequest({ method: 'GET', path }, disk);
      expect(r.status, path).toBe(200);
      expect(r.headers['content-type'], path).toBe(type);
      expect(r.headers['content-security-policy']).toBe(PAGE_POLICY);
      expect(r.headers['x-content-type-options']).toBe('nosniff');
      expect(r.body, path).toBeInstanceOf(Uint8Array);
      expect(createHash('sha256').update(r.body).digest('hex'), path).toBe(sha);
    }
    for (const path of [
      '/assets/',
      '/assets',
      '/assets/other.png',
      '/assets/runeclaw-mark.svg',
      '/assets/../package.json',
      '/assets/%2e%2e/.env',
    ]) {
      expect((await handleRequest({ method: 'GET', path }, disk)).status, path).toBe(404);
    }
  });

  it('answers 404 for anything else, a path that climbs out included, and when the script is not built', async () => {
    const ctx = await context();
    for (const path of [
      '/admin',
      '/../package.json',
      '/web/../.env',
      '/%2e%2e/.env',
      '/app.js.map',
      '/.env',
    ]) {
      expect((await handleRequest({ method: 'GET', path }, ctx)).status, path).toBe(404);
    }
    const unbuilt = { ...ctx, file: () => Promise.resolve(undefined) };
    const r = await handleRequest({ method: 'GET', path: '/app.js' }, unbuilt);
    expect(r.status).toBe(404);
    expect(r.body).toMatch(/pnpm web:build/);
  });

  it('answers 405, with the methods it takes, for a known path and another method', async () => {
    const ctx = await context();
    for (const [method, path, allow] of [
      ['POST', '/', 'GET'],
      ['DELETE', '/api/check', 'POST'],
      ['GET', '/api/check', 'POST'],
      ['POST', '/api/info', 'GET'],
    ] as const) {
      const r = await handleRequest({ method, path }, ctx);
      expect(r.status, `${method} ${path}`).toBe(405);
      expect(r.headers['allow']).toBe(allow);
    }
  });
});

describe('the API', () => {
  it('GET /api/info says the mode and lists the demo swaps', async () => {
    const r = await handleRequest({ method: 'GET', path: '/api/info' }, await context());
    expect(r.status).toBe(200);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(json(r.body)).toEqual({
      mode: 'fixture',
      data: FIXTURE_DATA,
      scenarios: SCENARIOS.map((s) => ({ name: s.name, token: s.token, size: s.size, note: s.note })),
    });
  });

  it('POST /api/check answers a demo swap with the CLI JSON answer, says fixture data, and writes a receipt', async () => {
    const ctx = await context();
    for (const s of SCENARIOS) {
      const r = await handleRequest(
        { method: 'POST', path: '/api/check', body: JSON.stringify({ token: s.token, size: s.size }) },
        ctx,
      );
      expect(r.status, s.name).toBe(200);
      const a = json(r.body);
      expect(a['line']).toMatch(LINE_PATTERN);
      expect(a['data']).toBe(FIXTURE_DATA);
      expect((a['credits'] as unknown[])[0], s.name).toEqual({
        text: 'Powered by Coingecko API',
        url: 'https://www.coingecko.com/en/api',
      });
      expect(a['credits']).toContainEqual(GECKOTERMINAL_CREDIT);
      expect(a['receipt']).not.toHaveProperty('journal');
    }
    expect(ctx.journal.receipts).toHaveLength(SCENARIOS.length);
  });

  it('refuses a body that is not JSON, too large, or does not fit; a swap with no recording is 422', async () => {
    const ctx = await context();
    const post = (body: string): Promise<WebResponse> =>
      handleRequest({ method: 'POST', path: '/api/check', body }, ctx);
    const notJson = await post('token=SOL');
    expect(notJson.status).toBe(400);
    expect(json(notJson.body)['error']).toMatch(/not JSON/);
    expect((await post('x'.repeat(MAX_BODY_BYTES + 1))).status).toBe(413);
    const bad = await post(JSON.stringify({ token: 'SOL' }));
    expect(bad.status).toBe(400);
    expect(json(bad.body)['error']).toMatch(/^invalid input/);
    const none = await post(JSON.stringify({ token: 'solana', size: '499' }));
    expect(none.status).toBe(422);
    expect(json(none.body)['error']).toMatch(/fixture data/);
    for (const r of [notJson, bad, none]) expect(checkLinesIn(bodyText(r.body))).toEqual([]);
    expect(ctx.journal.receipts).toEqual([]);
  });

  it('an error inside the check is 500, with any key scrubbed', async () => {
    const secret = ['a', 'stub', 'key', 'value'].join('-');
    const ctx = await context({ COINGECKO_API_KEY: secret });
    const broken: WebContext = {
      ...ctx,
      runtime: {
        ...ctx.runtime,
        clockFor: () => {
          throw new Error(`clock broke near ${secret}`);
        },
      },
    };
    const r = await handleRequest(
      { method: 'POST', path: '/api/check', body: JSON.stringify({ token: 'solana', size: '500' }) },
      broken,
    );
    expect(r.status).toBe(500);
    expect(json(r.body)).toEqual({ error: 'the check could not run: clock broke near [key]' });
  });
});

describe('the page', () => {
  it('credits Coingecko, GeckoTerminal and Pyth with their links, loads only its own script, and shows no line', async () => {
    const html = await readFile(join('web', 'index.html'), 'utf8');
    for (const c of [COINGECKO_CREDIT, GECKOTERMINAL_CREDIT, PYTH_CREDIT]) {
      expect(html).toContain(`<a href="${c.url}">${c.text}</a>`);
    }
    expect(html).toContain('<script type="module" src="app.js"></script>');
    expect(html).toContain('<link rel="stylesheet" href="style.css" />');
    // the policy of the server, less frame-ancestors, which a meta tag cannot set
    const meta = /<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]*)"/.exec(html)?.[1];
    expect(meta).toBe(PAGE_POLICY.replace("; frame-ancestors 'none'", ''));
    expect(html).not.toMatch(/<script>|style="|onclick=/);
    expect(html).toContain(FIXTURE_DATA);
    expect(checkLinesIn(html.replace(/<[^>]*>/g, '\n'))).toEqual([]);
  });
});

describe('the stylesheet', () => {
  // label { display: block } is an author rule and beats the browser's [hidden] { display: none }, so the
  // API choice showed on the static demo, where there is no API to answer it
  it('hides whatever is hidden, whatever display another rule gives it', async () => {
    const css = await readFile(join('web', 'style.css'), 'utf8');
    expect(css).toMatch(/\[hidden\]\s*\{\s*display:\s*none\s*!important;?\s*\}/);
  });
});

describe('server options', () => {
  it('reads --fixtures, --journal, --policy, --port and --host; binds to this machine by default', () => {
    expect(webOptions([])).toEqual({
      fixtures: false,
      journal: WEB_LIVE_JOURNAL,
      policy: undefined,
      port: 8787,
      host: '127.0.0.1',
    });
    expect(webOptions(['--fixtures', '--port', '9000'])).toMatchObject({
      fixtures: true,
      journal: WEB_FIXTURE_JOURNAL,
      port: 9000,
    });
    expect(WEB_LIVE_JOURNAL).toBe(join('runs', 'web-receipts.jsonl'));
    expect(WEB_FIXTURE_JOURNAL).toBe(join('runs', 'web-fixture-receipts.jsonl'));
    expect(webOptions([], { PRICE_CHECK_FIXTURES: '1' })).toMatchObject({
      fixtures: true,
      journal: WEB_FIXTURE_JOURNAL,
    });
    for (const argv of [['--port', 'x'], ['--port', '70000'], ['--json'], ['serve']]) {
      expect(typeof webOptions(argv), argv.join(' ')).toBe('string');
    }
  });
});
