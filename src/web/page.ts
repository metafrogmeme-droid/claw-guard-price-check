// The web page. The page and the routes are fixed and tested; the check behind the form comes with the MVP, so
// POST /check answers 501 and the page prints none of the three check lines.
import { createHash } from 'node:crypto';

import { COINGECKO_CREDIT } from '../sourced.js';

export interface WebRequest {
  readonly method: string;
  readonly path: string;
  readonly body?: string;
}

export interface WebResponse {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

const STYLE =
  'body{font-family:system-ui,sans-serif;max-width:40rem;margin:2rem auto;padding:0 1rem;line-height:1.5}' +
  'label{display:block;margin-top:.75rem}input{display:block;width:100%;font:inherit;padding:.3rem}' +
  'button{margin-top:1rem;font:inherit;padding:.4rem 1rem}' +
  '.note{background:#fff4d6;padding:.5rem .75rem;border-radius:.25rem}' +
  'footer{margin-top:2rem;font-size:.9rem;color:#555}';

/** No script, and only the one inline style, allowed by its hash. */
const PAGE_POLICY = [
  "default-src 'none'",
  `style-src 'sha256-${createHash('sha256').update(STYLE, 'utf8').digest('base64')}'`,
  "form-action 'self'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
].join('; ');

const COMMON_HEADERS = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' } as const;
const HTML_HEADERS = {
  ...COMMON_HEADERS,
  'content-type': 'text/html; charset=utf-8',
  'content-security-policy': PAGE_POLICY,
};
const TEXT_HEADERS = {
  ...COMMON_HEADERS,
  'content-type': 'text/plain; charset=utf-8',
  'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
};
const MINT_PATTERN = '[1-9A-HJ-NP-Za-km-z]{32,44}';

export function renderPage(): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Claw Guard Price Check</title>
<style>${STYLE}</style>
</head>
<body>
<h1>Claw Guard Price Check</h1>
<p>Before an agent signs a Solana swap, this page compares its quote with Coingecko data and answers with one line.</p>
<p class="note">The check is not built yet on this page: it comes with the MVP (Fri 11 Dec). The form shows what the check will take; sending it answers 501.</p>
<form method="post" action="/check">
<label>Input mint, the token the swap sells<input name="inputMint" required pattern="${MINT_PATTERN}" autocomplete="off"></label>
<label>Output mint, the token the swap buys<input name="outputMint" required pattern="${MINT_PATTERN}" autocomplete="off"></label>
<label>Amount, in raw units of the input token<input name="amount" required inputmode="numeric" pattern="[1-9][0-9]*" autocomplete="off"></label>
<button type="submit">Check</button>
</form>
<footer>Market data: <a href="${COINGECKO_CREDIT.url}">${COINGECKO_CREDIT.text}</a></footer>
</body>
</html>
`;
}

export function handleRequest(req: WebRequest): Promise<WebResponse> {
  if (req.method === 'GET' && req.path === '/') {
    return Promise.resolve({ status: 200, headers: HTML_HEADERS, body: renderPage() });
  }
  if (req.method === 'POST' && req.path === '/check') {
    return Promise.resolve({
      status: 501,
      headers: TEXT_HEADERS,
      body: 'The check is not built yet: it comes with the MVP (Fri 11 Dec). Nothing was checked.\n',
    });
  }
  return Promise.resolve({ status: 404, headers: TEXT_HEADERS, body: 'Not found.\n' });
}
