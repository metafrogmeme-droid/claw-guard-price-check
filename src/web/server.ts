// Process entry of the web page: a local node:http server on PORT (default 8787). All logic is in page.ts,
// which is tested; this file only wires it to a socket. Nothing is deployed.
import { createServer } from 'node:http';

import { handleRequest } from './page.js';

const port = Number(process.env['PORT'] ?? '8787');

createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on('data', (c: Buffer) => chunks.push(c));
  req.on('end', () => {
    handleRequest({
      method: req.method ?? 'GET',
      path: new URL(req.url ?? '/', 'http://localhost').pathname,
      body: Buffer.concat(chunks).toString('utf8'),
    })
      .then((r) => {
        res.writeHead(r.status, r.headers).end(r.body);
      })
      .catch(() => {
        res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' }).end('internal error');
      });
  });
}).listen(port, '127.0.0.1', () => {
  console.log(`Claw Guard Price Check: http://127.0.0.1:${String(port)}/`);
});
