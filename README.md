# Claw Guard Price Check

Before a Solana agent signs a swap, it asks this gate. The gate prices the token from live Coingecko data and
the Jupiter quote, compares the price with a reference (Pyth's stock price for a tokenized stock), applies the
owner's limits, and answers with exactly one of three lines:

- `Allowed: within your limits`
- `Needs your OK: <reason>`
- `Blocked by your rule: <reason>`

The reason is one or more rule codes, such as `Blocked by your rule: STOCK_TOKEN_NOT_LISTED`. Below the line
come the findings in plain words and every figure with its source. Every answer is written to a hash-chained
receipt journal, and the journal's head can be anchored on Solana devnet in a Memo transaction, so anyone can
check later that the record was not rewritten. It ships as a CLI, an MCP stdio server and a small web page,
all three over the same check.

An entry for the Long Tail (Coingecko x Superteam) hackathon, AI Agents track. It is a new, standalone
project, started on 6 Dec 2026, and not a feature of Claw Guard Perps.

Jump to: [Quick start](#quick-start-no-key-no-network) · [Setup](#setup) ·
[How the Coingecko API is used](#how-the-coingecko-api-is-used) · [How Solana is used](#how-solana-is-used) ·
[Built from 1 Dec 2026](#built-from-1-dec-2026)

**Live demo:** <https://claw-guard-price-check-rune-claw.vercel.app/>. It is the static page of this
repository: it runs the check in the browser on fixture data, needs no key and calls no API.

## Screenshots

All four show fixture mode: the demo set, recorded live on 12 Dec 2026. No Coingecko key was available when
they were taken, so none shows a live run. Each shows the Coingecko credit next to the data.

![The demo page, desktop, after the stock-token check: the line "Needs your OK", the findings, every figure with its source, and "Powered by Coingecko API" under the intro, under the figures and in the footer](docs/screenshots/web-stock-token.png)

**1. Web page, desktop (1280 wide, full page), demo swap `stock-token` (TSLAx).** The line, the findings and
every figure with its source. "Powered by Coingecko API" stands under the intro, under the figures and in the
footer. Fixture data.

![The demo page, desktop, after the thin-new-token check: the line "Blocked by your rule: LIQUIDITY_TOO_THIN", the figures read from GeckoTerminal, and "Powered by Coingecko API" under them and in the footer](docs/screenshots/web-thin-new-token.png)

**2. Web page, desktop (1280 wide, full page), demo swap `thin-new-token`.** Every figure here was read from
GeckoTerminal, which serves Coingecko's onchain data, so the answer carries "Powered by Coingecko API" first
and the GeckoTerminal credit after it, under the figures and in the footer. Fixture data.

![The demo page on a phone, at the end of the young-token answer: the last figures, the credit line "Powered by Coingecko API" and "On-chain data provided by GeckoTerminal", the receipt and the footer credits](docs/screenshots/web-phone-young-token.png)

**3. Web page, phone (390 x 844), demo swap `young-token`.** The end of the answer: the last figures, the
credit line, the receipt, and the footer credits. Fixture data.

![A terminal showing pnpm cli check solana --size 500 --fixtures: the line "Needs your OK: HOLDERS_ABOVE_OK, TRADE_SIZE_ABOVE_OK", the figures with their sources, and under "Data from:" the lines "Powered by Coingecko API" and "On-chain data provided by GeckoTerminal"](docs/screenshots/cli-large-trade.png)

**4. CLI, demo swap `large-trade`:** `pnpm cli check solana --size 500 --fixtures`. The command's own output,
set as an image: the line first, then the figures with their sources, then the credits under `Data from:`.
Fixture data.

## Quick start: no key, no network

Needs Node 22.13 or newer and pnpm 10.

```bash
pnpm install
```

```bash
pnpm cli check tesla-xstock --size 50 --fixtures
```

`--fixtures` answers from the demo set recorded in `fixtures/demo` (live recordings of 12 Dec 2026), with no
key and no network. Every output then says `fixture data`. The demo set holds five swaps, each bought with
USDC:

| Command | Answer | What it shows |
| --- | --- | --- |
| `pnpm cli check tesla-xstock --size 50 --fixtures` | `Needs your OK: HOLDERS_ABOVE_OK, STOCK_REFERENCE_UNAVAILABLE` | TSLAx, the Tesla xStock, on its listed mint; recorded without a Pyth key, so the stock reference is Coingecko's price and needs your OK |
| `pnpm cli check NFLX7qV57zuVxCoHy3s1jiGZyALraLNwttbxdvmYJLJ --size 20 --fixtures` | `Blocked by your rule: STOCK_TOKEN_NOT_LISTED` | a token that calls itself NFLX, on a mint Coingecko does not list for any Netflix token |
| `pnpm cli check 5MeWu6iK8F4TkL6gV6CDzKngEzncSLNsBSfJM2GJpump --size 20 --fixtures` | `Blocked by your rule: LIQUIDITY_TOO_THIN` | a pump.fun token a few minutes old, with about 1,400 USD of liquidity |
| `pnpm cli check 3yEaiiDXzAsvSkEpoksMH6UPMhoMym1bwDTfqyd4pump --size 20 --fixtures` | `Blocked by your rule: PRICE_GAP_TOO_WIDE` | a token half a day old: at worst the quote gives 3.57 % less value than it costs (the limit is 3 %) |
| `pnpm cli check solana --size 500 --fixtures` | `Needs your OK: HOLDERS_ABOVE_OK, TRADE_SIZE_ABOVE_OK` | a trade above the size that needs your OK |

Drop `--fixtures` to run the same command on live data, with a free Coingecko Demo key or with no key at
all: see [Setup](#setup).

## Setup

1. **Tools.** Node 22.13 or newer (`.nvmrc` names 22) and pnpm 10 (`corepack enable` picks the pinned
   version).

2. **Install.**

   ```bash
   pnpm install
   ```

3. **Run on fixture data.** No key, no network; every output says `fixture data`.

   ```bash
   pnpm cli check tesla-xstock --size 50 --fixtures
   ```

4. **Run live on the Coingecko Demo API.** The free Demo API is the default plan. Create a Demo key at
   <https://www.coingecko.com/en/developers/dashboard> and put it in `COINGECKO_DEMO_API_KEY`. The app reads
   env vars only: it does not load a `.env` file by itself. Either export the key in your shell:

   ```bash
   export COINGECKO_DEMO_API_KEY="<your Demo API key>"
   ```

   ```bash
   pnpm cli check tesla-xstock --size 50
   ```

   or copy `.env.example` to `.env` (git ignores `.env`), fill it in, and let Node load it:

   ```bash
   node --env-file=.env --import tsx src/cli/main.ts check tesla-xstock --size 50
   ```

   A live run says on stderr which plan it uses, by variable name only:
   `note: Coingecko: Demo API, with the key in COINGECKO_DEMO_API_KEY`. Live mode also runs with no Coingecko
   key at all, keyless and slower (see [Two modes](#two-modes)).

5. **Optional: a paid Coingecko plan.** The Pro API is used only when the plan says so:

   ```bash
   export COINGECKO_API_PLAN=pro
   ```

   ```bash
   export COINGECKO_PRO_API_KEY="<your pro API key>"
   ```

   With `COINGECKO_API_PLAN=pro` and no pro key the tool stops with an error that names the variable. Nothing
   in this project needs a paid plan: every endpoint it calls is on the Demo plan.

6. **CLI, MCP server, web page.** Each takes `--fixtures` for the demo set; without it they run live.

   ```bash
   pnpm cli check solana --size 500 --fixtures
   ```

   ```bash
   pnpm mcp --fixtures
   ```

   ```bash
   pnpm web:build
   ```

   ```bash
   pnpm web --fixtures
   ```

   Details: [Run the CLI](#run-the-cli), [Run the MCP server](#run-the-mcp-server),
   [Run the web page](#run-the-web-page). With a `.env` file, the servers start the same way as the CLI:
   `node --env-file=.env --import tsx src/mcp/main.ts` and `node --env-file=.env --import tsx src/web/server.ts`.
   The static demo page (the `web/` folder after `pnpm web:build`, and the live demo above) needs no key: it
   answers in the browser on fixture data.

7. **Tests.**

   ```bash
   pnpm test
   ```

   The tests need no key and no network: the global `fetch` rejects in tests, and every key they see is a
   stub, whatever the shell holds.

### Environment

Configuration is by env vars only, and every one is optional. [`.env.example`](.env.example) lists them with
comments; it holds names only, no values. Keep the values outside the repository and never commit them.

| Variable | Use |
| --- | --- |
| `COINGECKO_DEMO_API_KEY` | free Coingecko Demo API key, the default plan: sent to `api.coingecko.com` in the `x-cg-demo-api-key` header |
| `COINGECKO_PRO_API_KEY` | paid plan key, read only when `COINGECKO_API_PLAN=pro`: sent to `pro-api.coingecko.com` in the `x-cg-pro-api-key` header |
| `COINGECKO_API_KEY` | the one name of earlier versions, still read: the key of the plan `COINGECKO_API_PLAN` names, used when that plan's own variable is empty |
| `COINGECKO_API_PLAN` | `demo` or `pro`; empty means `demo`. `pro` without a pro key is an error |
| `JUPITER_API_KEY` | Jupiter key; empty means keyless quotes |
| `PYTH_API_KEY` | Pyth key for the stock reference price, sent as a Bearer token; Hermes answers 401 without one |
| `SOLANA_RPC_URL` | devnet RPC for `anchor` and `verify`; its genesis hash is checked, never its URL |
| `SOLANA_ANCHOR_SECRET_KEY` | throwaway devnet key that signs the Memo anchor and nothing else |
| `PRICE_CHECK_FIXTURES` | `1` to answer from the demo set, as `--fixtures` |
| `PRICE_CHECK_JOURNAL` | the CLI's receipt journal, as `--journal`; default `runs/receipts.jsonl` |

Which Coingecko key is used:

- Plan `demo` (or empty): `COINGECKO_DEMO_API_KEY`, else `COINGECKO_API_KEY`. With neither, live mode runs
  keyless. A `COINGECKO_PRO_API_KEY` is not read, and the run says so.
- Plan `pro`: `COINGECKO_PRO_API_KEY`, else `COINGECKO_API_KEY`. With neither, an error. A
  `COINGECKO_DEMO_API_KEY` is not read.
- So a key in `COINGECKO_DEMO_API_KEY` is never sent to the Pro root, and a key in `COINGECKO_PRO_API_KEY`
  never to the Demo root. `COINGECKO_API_KEY` goes where `COINGECKO_API_PLAN` points, as it always did, so a
  setup that uses it keeps working.

A key is sent in its request header only, never in a URL, and never logged. A command-line option always wins
over its env var. Errors never quote a key or the RPC URL: they are scrubbed from everything the CLI, the MCP
server and the web API print.

## Two modes

- **Live** (the default). Coingecko data, a fresh Jupiter quote (or the caller's own quote) and, for a
  tokenized stock, Pyth's price. With a Demo key (`COINGECKO_DEMO_API_KEY`) every Coingecko call goes to the
  Demo API. With no Coingecko key, the gate uses Coingecko's public endpoints and GeckoTerminal's public API
  for the onchain data, and backs off on a 429 (it waits `Retry-After`, else 2, 4 and 8 s, and never longer
  than a set bound at a time). The CLI and the servers say on stderr which plan or keyless path they took.
- **Fixture** (`--fixtures` or `PRICE_CHECK_FIXTURES=1`). The recorded demo set, no key, no network. The
  gate's clock is set 5 s after the recorded quote, so a recording reads as it did when it was made. Every
  output says `fixture data`: the text answer, the JSON (`"data": "fixture data"`), each figure's source and the
  receipt itself. Fixture receipts go to their own journal (`runs/fixture-receipts.jsonl`), never mixed with
  live ones. Only the five demo swaps can be checked; anything else is refused with the list.

## Run the CLI

```bash
pnpm cli --help
```

### check

```bash
pnpm cli check <token> --size N [--with TOKEN] [--sell] [--slippage-bps N] [--quote FILE] [--policy FILE] [--fixtures] [--journal FILE] [--json]
```

```bash
pnpm cli check --in <mint> --out <mint> --amount <raw> [options]
```

`<token>` is a Coingecko id (`tesla-xstock`), a Solana mint, or `USDC`, `USDT` or `SOL`. `--size` is in whole
units of what is paid: USDC (or the `--with` token) when buying, the token when selling. A Coingecko id is
turned into its Solana mint and decimals from the coin's Coingecko entry; nothing is guessed. `--quote FILE`
checks the exact Jupiter quote the agent is about to sign (its `/swap/v2/order` answer plus `quotedAt`), and
`--policy FILE` the owner's limits (see `docs/policy.example.json`).

The first line printed is always one of the three lines. The exit code says the same: 0 allowed, 10 needs your
OK, 20 blocked; 2 usage error, 1 any other error. An agent must treat anything but 0 as not allowed. `--json`
prints the answer as one JSON object (`line`, `outcome`, `codes`, `findings`, `figures`, `credits`, `swap`,
`data`, `policyHash`, `receipt`).

### anchor

```bash
SOLANA_ANCHOR_SECRET_KEY='<throwaway devnet key>' pnpm cli anchor [--fixtures] [--journal FILE] [--rpc URL] [--json]
```

Writes the hash of the journal's head to Solana devnet in a Memo transaction: `cgpc1 seq=<n> root=<hash>`.
The key is read from `SOLANA_ANCHOR_SECRET_KEY` only (a JSON array of 64 bytes or base58). The tool never
creates, stores or prints a key; without the variable it stops with a clear error and nothing is signed or
sent. Before anything is signed, the node must answer with devnet's genesis hash. A key with no devnet SOL is
refused before signing too, with the faucet to use: `https://faucet.solana.com` (devnet's RPC airdrop is
closed). The transaction signature is written back to the journal as an anchor receipt, with its explorer
link (`https://explorer.solana.com/tx/<signature>?cluster=devnet`).

### verify

```bash
pnpm cli verify [--receipt N|HASH] [--fixtures] [--journal FILE] [--rpc URL] [--offline] [--json]
```

Re-checks a receipt (the latest check by default): the whole hash chain, that its line follows from its codes,
and the devnet anchor that covers it. An anchor of receipt N covers every receipt up to N; `verify` reads the
anchor's transaction from devnet and checks its signer, its one Memo instruction and that the memo is the one
the journal implies. `--offline` checks the chain and the line only. Exit 0 when everything checked verifies,
1 otherwise.

## Run the MCP server

```bash
pnpm mcp [--fixtures] [--journal FILE] [--policy FILE] [--rpc URL]
```

A stdio server with two tools:

- `price_check`: give `token` and `size` (with optional `side`, `with`, `slippageBps`, `quote`), or
  `inputMint`, `outputMint` and a raw `amount`. The text answer starts with the line; the structured answer
  carries `line`, `outcome`, `codes`, `findings`, `figures`, `credits`, `data` and the `receipt`. A check that
  is not allowed is an ordinary answer, not a tool error.
- `verify_receipt`: `receipt` (sequence number or hash; the latest check by default) and `offline`.

Its receipts go to `runs/mcp-receipts.jsonl` (or `runs/mcp-fixture-receipts.jsonl`), so the server and the CLI
never write the same file. stdout carries the protocol; notes go to stderr. To add it to an MCP client, run it
through pnpm from the repository (Claude Desktop's `claude_desktop_config.json`, for example):

```json
{
  "mcpServers": {
    "claw-guard-price-check": {
      "command": "pnpm",
      "args": ["--silent", "--dir", "/path/to/claw-guard-price-check", "mcp", "--fixtures"]
    }
  }
}
```

Drop `"--fixtures"` for live data, and pass keys in the client's `env` block. In Claude Code:

```bash
claude mcp add price-check -- pnpm --silent --dir /path/to/claw-guard-price-check mcp --fixtures
```

## Run the web page

```bash
pnpm web:build
```

```bash
pnpm web --fixtures
```

Then open `http://127.0.0.1:8787`. `pnpm web:build` bundles the check for the browser into `web/app.js` and
writes the demo set to `web/fixtures.json`. `pnpm web [--fixtures] [--port N] [--host H] [--journal FILE]
[--policy FILE]` serves the page and a tiny API: `GET /api/info` and `POST /api/check`, which takes the same
fields as the MCP tool and answers with the same JSON as `check --json` (status 422 for a swap it cannot
check, 413 for a body over 16 KiB). Without `--fixtures` the API answers on live data. Its receipts go to
`runs/web-receipts.jsonl` (or `runs/web-fixture-receipts.jsonl`).

The page can run a demo check in two ways: in the browser, on the recorded demo set, with no server at all;
or by asking the API. It shows "Powered by Coingecko API" under its intro, before any check, and credits
its data sources (Coingecko, GeckoTerminal, Pyth) under every answer and in its footer. It shows values as
text only, under a strict Content-Security-Policy.

**Read-only demo deploy:** after `pnpm web:build`, the `web/` folder is a static site (`index.html`,
`style.css`, `app.js`, `fixtures.json`). Put it on any static host. With no API next to it, the page hides
the API choice and answers in the browser on fixture data, keeping its receipts in the page only.

## How the Coingecko API is used

Coingecko data is where the gate learns what each side of a swap is worth and what market stands behind it.
It runs on Coingecko's free **Demo API** by default: base URL `https://api.coingecko.com/api/v3`, with the
key of `COINGECKO_DEMO_API_KEY` in the `x-cg-demo-api-key` header. Every endpoint it calls is on the Demo
plan (Coingecko's Demo API reference, checked 15 Dec 2026):

| Endpoint | Used for | Demo plan |
| --- | --- | --- |
| `GET /onchain/networks/solana/tokens/multi/{addresses}?include=top_pools` | price, decimals, pool liquidity and top pools of both mints, in one call | yes (at most 30 addresses a call; the client refuses more) |
| `GET /onchain/networks/solana/tokens/{address}/info` | holder concentration and security flags of the token bought: the top-10 holder share, mint and freeze authority, the honeypot flag | yes |
| `GET /onchain/networks/solana/tokens/{address}/pools` | trade counts of each token's pools, which tell how recent the last trade is when the answer gives no last-trade time | yes (first page, the only one read) |
| `GET /rwas/list?asset_type=stock` | the stock list, to tell whether a token names a tokenized stock | yes |
| `GET /rwas/{id}?tokens=true&tokenized_market_data=true` | a stock's tokens, their Solana mints and their market price, to catch a look-alike mint and to cross-check the stock reference price | yes |
| `GET /coins/{id}` (market data, tickers and the other extras switched off) | the Solana mint and decimals of a token given by its Coingecko id | yes |

The paid-plan onchain endpoints (pool megafilter, token OHLCV, `top_holders`, `holders_chart`) are not used.

The worst-case output of the quote (the least amount out after slippage) is valued with these prices. The gap
between what goes in and what comes out, with the liquidity, holder, security and stock data, decides whether
the trade is within the owner's limits. Every figure shown carries its endpoint and fetch time.

**Plans and keys.**

- **Demo (default).** `COINGECKO_DEMO_API_KEY`, sent to `https://api.coingecko.com/api/v3` in
  `x-cg-demo-api-key`. Onchain calls go to the same root. The client keeps itself under 90 calls a minute.
- **Pro (optional).** Only with `COINGECKO_API_PLAN=pro`: `COINGECKO_PRO_API_KEY`, sent to
  `https://pro-api.coingecko.com/api/v3` in `x-cg-pro-api-key`. The client keeps itself under 450 calls a
  minute. The same endpoints, nothing more.
- **No key.** The stock list, the stocks and the coin entries come from Coingecko's public root without a key
  header, and the onchain calls go to GeckoTerminal's public API (`https://api.geckoterminal.com/api/v2`),
  which serves the same onchain data without a key; Coingecko's keyless root refuses its `/onchain` endpoints
  (HTTP 401). Both keyless services limit per shared IP, so the client keeps a low sliding one-minute window
  and backs off on a 429.
- `COINGECKO_API_KEY`, the one name of earlier versions, still works as the key of either plan
  (see [Environment](#environment)).

All calls are read-only GET requests, cached briefly. A key goes in its header only, never in a URL, and is
never logged, written to a receipt or recorded in a fixture.

**Credit.** Every answer that shows Coingecko data carries "Powered by Coingecko API", linked to
`https://www.coingecko.com/en/api`, next to the data. That includes onchain data read from GeckoTerminal,
which is Coingecko's onchain data: such an answer carries the Coingecko credit first and "On-chain data
provided by GeckoTerminal", linked to `https://www.geckoterminal.com`, after it. Both wordings are from
Coingecko's attribution guide. The CLI prints the credits under the figures (`Data from:`), `--json`, the MCP
structured answer and the web API carry them in `credits`, the MCP text prints them, and the web page shows
them under every answer, under its intro and in its footer. Each figure keeps the credit of the service that
answered, in the receipt too. Jupiter, Pyth and Solana data are never credited to Coingecko.

## How Solana is used

- The swap being checked is a Solana swap: its mints, its Jupiter quote (`/swap/v2/order`, a quote only, no
  transaction) and its prices are Solana mainnet data, read only. The gate never signs or sends a swap.
- All onchain data is Solana data: every onchain call names the network `solana`
  (`/onchain/networks/solana/...`), tokens are Solana mints, and a tokenized stock is matched by the Solana
  mint Coingecko lists for it.
- Every check is written to a hash-chained receipt journal (sha256 over canonical JSON, each receipt linked to
  the one before). `anchor` writes the journal head's hash to **Solana devnet** in a transaction with one
  instruction to the Memo program (`MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr`), signed by a throwaway
  devnet key from `SOLANA_ANCHOR_SECRET_KEY`.
- Before it signs, the gate asks the node for its genesis hash and refuses anything but devnet's; the RPC URL
  is never taken as evidence. The message is checked byte for byte before signing: one signer, one Memo
  instruction with exactly the expected memo, no other program, no transfer.
- `verify` reads the anchor transaction back from devnet and checks it against the journal, so anyone with the
  journal can check that the record of decisions was not rewritten after the anchor.

In short: the data is Solana mainnet, read only; the receipt anchor is one Memo transaction on Solana devnet.

## Stock reference price

For a tokenized stock (xStocks and similar), the reference is Pyth's US equity price feed for the stock, read
from Pyth's Hermes service, with Coingecko's market price for the stock's tokens as a cross-check. Paying more
than 2 % above the reference blocks (`STOCK_PRICE_GAP_TOO_WIDE`); Coingecko and Pyth more than 2 % apart needs
your OK (`STOCK_REFERENCE_DISAGREES`). Pyth's feed list is public, but Hermes now answers its price endpoints
with HTTP 401 without a key, so a price needs `PYTH_API_KEY`. Without one, or with a Pyth price that is too
old, the check needs your OK (`STOCK_REFERENCE_UNAVAILABLE`) and the gap is measured against Coingecko's
price instead. Why Pyth: [docs/DECISIONS.md](docs/DECISIONS.md).

## What it never does

- Sign or send a swap, or move funds. It answers; the agent or its owner decides.
- Sign anything on mainnet. Mainnet is read for price data only, and the one transaction it signs, the Memo
  anchor, is refused on any node whose genesis hash is not devnet's.
- Create or store a wallet, or read a key from anywhere but an env var.

## Built from 1 Dec 2026

The project is new. It started on 6 Dec 2026 with its first commit (`09dada3`); the repository has no commit
before that day. What was built since, from `git log --since=2026-12-01` on `main`:

| When | What | Pull request |
| --- | --- | --- |
| 6 Dec 2026 | **M0, plan and scaffold:** the plan, tooling and CI, the three lines, the receipt hash chain and journal, the devnet-only anchor sender, the Coingecko and Jupiter clients behind interfaces | [#1](https://github.com/metafrogmeme-droid/claw-guard-price-check/pull/1) |
| 7 Dec 2026 | **M1, core with fixtures:** the rules, the check pipeline, the owner's policy, the caller's own quote | [#2](https://github.com/metafrogmeme-droid/claw-guard-price-check/pull/2) |
| 9 Dec 2026 | **Owner decisions:** missing holder data needs an OK; stub keys in tests | [#3](https://github.com/metafrogmeme-droid/claw-guard-price-check/pull/3) |
| 13 Dec 2026 | **MVP:** CLI `check`, `anchor` and `verify`, the MCP server, the web page with its tiny API, live and fixture modes, the keyless Coingecko path, the Pyth stock reference | [#4](https://github.com/metafrogmeme-droid/claw-guard-price-check/pull/4) |
| 13 Dec 2026 | **RUNECLAW branding** of the demo page: wordmark, owl mascot, dark theme | [#5](https://github.com/metafrogmeme-droid/claw-guard-price-check/pull/5) |
| 15 Dec 2026 | **Coingecko Demo API by default,** the Coingecko credit on every answer, this README and its screenshots | [#6](https://github.com/metafrogmeme-droid/claw-guard-price-check/pull/6) |

Some Solana plumbing and tooling is reused from the public MIT repository `claw-guard-perps-public`;
[PROVENANCE.md](PROVENANCE.md) lists each reused file. Everything else was written for this project in the
days above.

## Status

The MVP: `check`, `anchor` and `verify` in the CLI, the MCP stdio server, the web page with its tiny API, live
and fixture modes, the Coingecko Demo API by default with an optional pro key and a keyless path, and the
Pyth stock reference. The plan, with the rule catalogue and the open questions, is in
[docs/PLAN.md](docs/PLAN.md); the decisions made while building are in
[docs/DECISIONS.md](docs/DECISIONS.md).

Not done yet:

- No real devnet anchor has been sent: devnet's RPC airdrop is closed, so the throwaway key needs SOL from the
  web faucet first. The anchor and verify paths are tested end to end against an in-memory devnet node, and
  were run against real devnet up to the balance check.
- The Pyth price path with a key is tested on recorded answers only; the demo set was recorded without a key.
- No run with a real Coingecko Demo or pro key: none was available while this was built. The Demo and Pro
  paths (root, header, key routing, errors) are tested against a stand-in API. Against Coingecko itself, live
  mode was run on the keyless path, and once on the Demo path with a made-up key, which Coingecko refused
  (HTTP 401) as it should: the check then answered `Blocked by your rule: DATA_UNAVAILABLE` and named
  `COINGECKO_DEMO_API_KEY`. For the same reason the screenshots show fixture data.

## Checks

`pnpm run format:check`, `lint`, `typecheck`, `coverage`, `web:build`, `copy-lint` and `license-check` run in
CI with a dependency audit and gitleaks (a self-test of the project rules, then the whole history). The
pre-commit hook runs gitleaks and copy-lint.

## Data credit

Prices, stock and onchain data: [Powered by Coingecko API](https://www.coingecko.com/en/api). Where the onchain
data was read from GeckoTerminal (keyless runs and the demo set), also:
[On-chain data provided by GeckoTerminal](https://www.geckoterminal.com). Swap quotes: Jupiter Swap API. Stock
reference price: [Pyth Network](https://www.pyth.network). Data from other providers is never credited to
Coingecko.

## Provenance and licence

Business Source License 1.1, see `LICENSE`.

Some Solana plumbing and tooling is reused from the public repository
[claw-guard-perps-public](https://github.com/metafrogmeme-droid/claw-guard-perps-public) under its MIT licence.
[PROVENANCE.md](PROVENANCE.md) lists each reused file and carries the MIT notice.
