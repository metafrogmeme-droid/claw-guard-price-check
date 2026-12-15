// Process entry of the web page and its API: a node:http server, on 127.0.0.1:8787 by default. All logic is in
// api.ts, which is tested; this file only wires it to a socket. The page's script is built by pnpm web:build.
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';

import { DEFAULT_DEPS } from '../cli/io.js';
import { DEFAULT_POLICY, readPolicy } from '../check/policy.js';
import { errorText } from '../http.js';
import { Journal } from '../receipts/journal.js';
import { scrubEnv } from '../secrets.js';
import { handleRequest, MAX_BODY_BYTES, webOptions } from './api.js';

const WEB = join(import.meta.dirname, '..', '..', 'web');

const options = webOptions(process.argv.slice(2), process.env);
if (typeof options === 'string') {
  console.error(
    `claw-guard-price-check-web: ${options}\nUsage: pnpm web [--fixtures] [--port N] [--host H] [--journal FILE] [--policy FILE]`,
  );
  process.exit(2);
}

// a setting that cannot be used (COINGECKO_API_PLAN=pro without a pro key, say) stops the server with one line
// that names the variable: no stack, no value
const runtime = await DEFAULT_DEPS.runtime(options.fixtures ? 'fixture' : 'live', process.env).catch(
  (e: unknown) => {
    console.error(`claw-guard-price-check-web: ${scrubEnv(errorText(e), process.env)}`);
    process.exit(1);
  },
);
for (const note of runtime.notes) console.error(`note: ${note}`);
const ctx = {
  runtime,
  policy: options.policy === undefined ? DEFAULT_POLICY : await readPolicy(options.policy),
  journal: await Journal.open(options.journal),
  env: process.env,
  // bytes, so an image is sent as it is on disk
  file: (name: string) => readFile(join(WEB, name)).catch(() => undefined),
};

createServer((req, res) => {
  const chunks: Buffer[] = [];
  let size = 0;
  req.on('data', (c: Buffer) => {
    size += c.length;
    // a body past the limit is not read further; the API answers 413 for it
    if (size <= MAX_BODY_BYTES + 1) chunks.push(c);
  });
  req.on('end', () => {
    handleRequest(
      {
        method: req.method ?? 'GET',
        path: new URL(req.url ?? '/', 'http://localhost').pathname,
        body: Buffer.concat(chunks).toString('utf8'),
      },
      ctx,
    )
      .then((r) => {
        res.writeHead(r.status, r.headers).end(r.body);
      })
      .catch(() => {
        res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' }).end('internal error');
      });
  });
}).listen(options.port, options.host, () => {
  console.log(
    `Claw Guard Price Check: http://${options.host}:${String(options.port)}/ (API: ${runtime.label ?? 'live'}; receipts in ${options.journal})`,
  );
});
