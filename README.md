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

## Screenshots

> **Screenshot 1 (placeholder):** the CLI, `pnpm cli check tesla-xstock --size 50`, a tokenized-stock check
> with its figures and sources. File: `docs/screenshots/cli-check.png`.

> **Screenshot 2 (placeholder):** an MCP client calling `price_check` and stopping on
> `Blocked by your rule: STOCK_TOKEN_NOT_LISTED`. File: `docs/screenshots/mcp-blocked.png`.

> **Screenshot 3 (placeholder):** the web page answering a demo check, with the figures table and the
> "Powered by Coingecko API" credit. File: `docs/screenshots/web-page.png`.

> **Screenshot 4 (placeholder):** `pnpm cli verify` on an anchored receipt, and its Memo transaction in the
> Solana explorer (devnet). File: `docs/screenshots/verify-anchor.png`.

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

Drop `--fixtures` to run the same command on live data, with or without keys.

## Setup

```bash
pnpm install
```

```bash
pnpm test
```

The tests need no key and no network: the global `fetch` rejects in tests, and every key they see is a stub,
whatever the shell holds.

Configuration is by env vars only, and every one is optional. `.env.example` lists the names; keep the values
outside the repository and never commit them.

| Variable | Use |
| --- | --- |
| `COINGECKO_API_KEY` | Coingecko API key, sent in a request header only. Empty: keyless, the public API with backoff |
| `COINGECKO_API_PLAN` | `demo` or `pro` (the hackathon Analyst key is `pro`); empty means `demo` |
| `JUPITER_API_KEY` | Jupiter key; empty means keyless quotes |
| `PYTH_API_KEY` | Pyth key for the stock reference price, sent as a Bearer token; Hermes answers 401 without one |
| `SOLANA_RPC_URL` | devnet RPC for `anchor` and `verify`; its genesis hash is checked, never its URL |
| `SOLANA_ANCHOR_SECRET_KEY` | throwaway devnet key that signs the Memo anchor and nothing else |
| `PRICE_CHECK_FIXTURES` | `1` to answer from the demo set, as `--fixtures` |
| `PRICE_CHECK_JOURNAL` | the CLI's receipt journal, as `--journal`; default `runs/receipts.jsonl` |

A command-line option always wins over its env var. Errors never quote a key or the RPC URL: they are scrubbed
from everything the CLI, the MCP server and the web API print.

## Two modes

- **Live** (the default). Coingecko data, a fresh Jupiter quote (or the caller's own quote) and, for a
  tokenized stock, Pyth's price. With no `COINGECKO_API_KEY`, the gate uses Coingecko's public endpoints and
  GeckoTerminal's public API for the onchain data, and backs off on a 429 (it waits `Retry-After`, else 2, 4
  and 8 s, and never longer than a set bound at a time). The CLI says on stderr which keyless path it took.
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
or by asking the API. It credits its data sources (Coingecko, GeckoTerminal, Pyth) under every answer and in
its footer, and shows values as text only, under a strict Content-Security-Policy.

**Read-only demo deploy:** after `pnpm web:build`, the `web/` folder is a static site (`index.html`,
`style.css`, `app.js`, `fixtures.json`). Put it on any static host. With no API next to it, the page hides
the API choice and answers in the browser on fixture data, keeping its receipts in the page only.

## How the Coingecko API is used

Coingecko data is where the gate learns what each side of a swap is worth and what market stands behind it.
For every check it reads:

- the onchain price, decimals, pool liquidity and top pools of both mints, in one call
  (`/onchain/networks/solana/tokens/multi/{addresses}?include=top_pools`);
- the pools of each token (`/onchain/networks/solana/tokens/{address}/pools`), whose trade counts tell how
  recent the last trade is when the answer gives no last-trade time;
- holder concentration and security flags of the token being bought
  (`/onchain/networks/solana/tokens/{address}/info`): the top-10 holder share, mint and freeze authority, and
  the honeypot flag;
- for tokenized stocks, the stock list and the stock's entry with its tokens, their Solana mints and their
  market price (`/rwas/list?asset_type=stock`, `/rwas/{id}`), to catch a look-alike mint and to cross-check
  the stock reference price;
- for a token given by its Coingecko id, the coin's entry (`/coins/{id}`), for its Solana mint and decimals.

The worst-case output of the quote (the least amount out after slippage) is valued with these prices. The gap
between what goes in and what comes out, with the liquidity, holder, security and stock data, decides whether
the trade is within the owner's limits. Every figure shown carries its endpoint and fetch time.

With `COINGECKO_API_KEY` the calls go to the plan's root (`api.coingecko.com` for Demo,
`pro-api.coingecko.com` for paid plans), with the key in a header. Without a key, the stock list, the stocks and
the coin entries come from Coingecko's public root, and the onchain calls go to GeckoTerminal's public API
(`api.geckoterminal.com/api/v2`), which serves the same onchain data without a key; Coingecko's keyless root
refuses its `/onchain` endpoints. Both keyless services limit per shared IP, so the client keeps a sliding
one-minute window under the limit and backs off on a 429. All calls are read-only GET requests, cached
briefly.

**Credit.** Coingecko API data is shown with "Powered by Coingecko API", linked to
`https://www.coingecko.com/en/api`; onchain data read keyless from GeckoTerminal is shown with "On-chain data
provided by GeckoTerminal", linked to `https://www.geckoterminal.com`, as Coingecko's attribution guide words
it. Each figure keeps its credit in the receipt. The CLI prints the credits under the figures, the MCP answer
carries them in `credits` and in the text, and the web page shows them under every answer and in its footer.
Jupiter, Pyth and Solana data are never credited to Coingecko.

## How Solana is used

- The swap being checked is a Solana swap: its mints, its Jupiter quote (`/swap/v2/order`, a quote only, no
  transaction) and its prices are Solana mainnet data, read only. The gate never signs or sends a swap.
- Every check is written to a hash-chained receipt journal (sha256 over canonical JSON, each receipt linked to
  the one before). `anchor` writes the journal head's hash to **Solana devnet** in a transaction with one
  instruction to the Memo program (`MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr`), signed by a throwaway
  devnet key from `SOLANA_ANCHOR_SECRET_KEY`.
- Before it signs, the gate asks the node for its genesis hash and refuses anything but devnet's; the RPC URL
  is never taken as evidence. The message is checked byte for byte before signing: one signer, one Memo
  instruction with exactly the expected memo, no other program, no transfer.
- `verify` reads the anchor transaction back from devnet and checks it against the journal, so anyone with the
  journal can check that the record of decisions was not rewritten after the anchor.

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

## Status

The MVP: `check`, `anchor` and `verify` in the CLI, the MCP stdio server, the web page with its tiny API, live
and fixture modes, the keyless Coingecko path, and the Pyth stock reference. The plan, with the rule
catalogue and the open questions, is in [docs/PLAN.md](docs/PLAN.md); the decisions made while building the
MVP are in [docs/DECISIONS.md](docs/DECISIONS.md).

Not done yet:

- No real devnet anchor has been sent: devnet's RPC airdrop is closed, so the throwaway key needs SOL from the
  web faucet first. The anchor and verify paths are tested end to end against an in-memory devnet node, and
  were run against real devnet up to the balance check.
- The Pyth price path with a key is tested on recorded answers only; the demo set was recorded without a key.
- The screenshots above are placeholders.

## Checks

`pnpm run format:check`, `lint`, `typecheck`, `coverage`, `web:build`, `copy-lint` and `license-check` run in
CI with a dependency audit and gitleaks (a self-test of the project rules, then the whole history). The
pre-commit hook runs gitleaks and copy-lint.

## Data credit

Prices and onchain data: [Powered by Coingecko API](https://www.coingecko.com/en/api), and, without a key,
[On-chain data provided by GeckoTerminal](https://www.geckoterminal.com). Swap quotes: Jupiter Swap API. Stock
reference price: [Pyth Network](https://www.pyth.network). Data from other providers is never credited to
Coingecko.

## Provenance and licence

Business Source License 1.1, see `LICENSE`.

Some Solana plumbing and tooling is reused from the public repository
[claw-guard-perps-public](https://github.com/metafrogmeme-droid/claw-guard-perps-public) under its MIT licence.
[PROVENANCE.md](PROVENANCE.md) lists each reused file and carries the MIT notice.
