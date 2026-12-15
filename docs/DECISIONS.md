# Decisions

Decisions made while building the MVP (from 11 Dec 2026), with the facts they rest on. The plan is in
[PLAN.md](PLAN.md); its open questions are referred to as Q1 to Q16. Facts about outside services were seen
on the date given and can change.

## D1. Stock reference price: Pyth Hermes first, Coingecko as the cross-check

**Decision.** For a tokenized stock (xStocks and similar), the reference price is Pyth's US equity feed for
the stock (`Equity.US.<TICKER>/USD`), read from Pyth's Hermes service. Coingecko's market price for the
stock's tokens (`/rwas/{id}`, `tokenized_market_data.current_price`) is the cross-check. This answers Q5.

**Why.**

- Coingecko's figure is the market price of the stock tokens themselves: the same market the agent is about
  to trade in. Measuring a stock token against its own market cannot catch that market being off the stock.
  Pyth publishes the stock's own price, from exchange and market-maker publishers.
- Pyth is free and Solana-native: its feeds are produced on Pythnet, a Solana-based chain, and the same feeds
  are what Solana programs read onchain. Hermes is its public HTTP service.
- Closed markets have an answer: Hermes's feed list says whether the regular session is open, so a price can
  be held to a tight age while the market is open and a loose one while it is closed.

**How it works.**

- The gate finds the stock's feed in Hermes's feed list (`/v2/price_feeds?query=<ticker>&asset_type=equity`), then reads its
  latest price (`/v2/updates/price/latest`). Prices stay exact decimal strings.
- Paying more than 2 % above the reference, at worst, blocks (`STOCK_PRICE_GAP_TOO_WIDE`). Paying less is never
  held.
- Pyth and Coingecko more than 2 % apart needs your OK (`STOCK_REFERENCE_DISAGREES`).
- A Pyth price older than 300 s with the market open, or 96 h with it closed, counts as no price.
- No Pyth price: the check needs your OK (`STOCK_REFERENCE_UNAVAILABLE`), and the gap is measured against
  Coingecko's price, so a quote far off the market still blocks.
- Every limit is in the owner's policy (`stockPriceGapBlockPct`, `stockReferenceDisagreePct`,
  `stockReferenceMaxAgeSeconds`, `stockReferenceClosedMaxAgeHours`).

**Finding (12 Dec 2026).** Hermes's feed list still answers without a key, but every price endpoint now
answers HTTP 401 without one; Pyth issues free keys through a Pyth Terminal account. So the price is read only
with `PYTH_API_KEY`, sent as a Bearer token, never put in a URL and never logged. The demo set was recorded
without a key, so its stock-token check shows the fallback: `Needs your OK: HOLDERS_ABOVE_OK,
STOCK_REFERENCE_UNAVAILABLE`. The keyed path is tested on recorded Hermes answers only.

## D2. Keyless Coingecko: the public root, GeckoTerminal for onchain data, bounded backoff

**Decision.** A Coingecko key is optional (which names hold one: D12). Without one, the stock list, the stocks
and the coin entries come from Coingecko's public root (`api.coingecko.com/api/v3`, no key header), and the onchain calls go to
GeckoTerminal's public API (`api.geckoterminal.com/api/v2`), with the same paths and the same answer shape.

**Why.** Coingecko's keyless root answers its `/onchain` endpoints with HTTP 401 (12 Dec 2026). GeckoTerminal
is Coingecko's onchain DEX data, served without a key, so a judge can run a live check with no key at all.

**Limits.** Both keyless services limit per shared IP. The client keeps a sliding one-minute window under each
service's limit, and on a 429 or a full window it waits (`Retry-After`, else 2, 4 and 8 s) and tries again,
never longer than a set bound at a time; then the check answers `DATA_UNAVAILABLE`. With a key there is no
retry loop, as before. The CLI and the servers say on stderr which keyless path they took.

**Credit.** Data read from GeckoTerminal is credited "On-chain data provided by GeckoTerminal", the words
Coingecko's attribution guide gives for onchain data via GeckoTerminal; data from Coingecko's API keeps
"Powered by Coingecko API". The web page shows both in its footer, whichever mode answered. Since D12 an
answer with GeckoTerminal figures carries the Coingecko credit too.

## D3. Freshness from trade counts

GeckoTerminal's token answers often carry no last-trade time. The gate then reads the token's pools
(`/tokens/{address}/pools`) and their trade counts over the last 5, 15 and 30 minutes and 1, 6 and 24
hours. The shortest window with a trade bounds the last trade's age ("at most 5.3 min before the check"), and the price
is fresh when that bound is within the limit. A window at least as long as the limit with no trade at all
makes it `PRICE_STALE`. When the counts say neither, the age is unknown, never fresh, and the check does not
pass on it.

## D4. A token and a size, not only mints and raw units

`check` takes what a person types: a Coingecko id (`tesla-xstock`), a mint, or USDC, USDT or SOL, and a size
in whole units of what is paid. USDC, USDT and wrapped SOL are known by mint and decimals. Any other Coingecko
id is turned into its Solana mint and decimals from the coin's Coingecko entry; any other mint takes its
decimals from the onchain token answer. A token that cannot be placed, or a size with more decimals than the
token has, is refused with the reason. Nothing is guessed, and sizes become raw units exactly, never through a
floating-point number. The two-mints form (`--in`, `--out`, `--amount`) stays for agents that already hold
raw amounts.

## D5. Fixture mode: one demo set, recorded live, labelled everywhere

- The demo set in `fixtures/demo` was recorded live and keyless on 12 Dec 2026: five swaps chosen to show the
  three lines (a listed stock token, a stock look-alike, a thin new token, a young token whose quote is off
  the market, and a large trade). Every file is a live recording, with its request and time.
- Fixture mode answers only those five swaps; anything else is refused with the list.
- The gate's clock is set 5 s after the recorded quote, so the age rules read a recording as they did when it
  was made. A real check run later would call it stale.
- Every output says "fixture data": the text, the JSON's `data` field, each figure's source, and the receipt
  (`data: "fixture data"`), so a fixture receipt can never be shown as a live one.
- The young token's gap (3.57 %) is the real gap of the recorded quote against the recorded GeckoTerminal
  price; nothing in the demo set was edited.

## D6. One journal per entry point

The CLI (`runs/receipts.jsonl`), the MCP server (`runs/mcp-receipts.jsonl`) and the web API
(`runs/web-receipts.jsonl`) each keep their own journal, and fixture mode its own beside each. The journal's
append queue serialises writers inside one process only; two processes appending to one file could fork the
chain. Separate files make that impossible without a lock file. `--journal` still points any of them at any
file, and a journal is a plain JSON Lines file anyone can verify.

## D7. Anchor and verify

- `anchor` reads the key from `SOLANA_ANCHOR_SECRET_KEY` before anything else; without it, it stops with a
  clear error and nothing is signed or sent. It never creates, stores or prints a key.
- Order: an empty journal, or a head that is already an anchor, sends nothing; then the node's genesis hash
  must be devnet's; then the key's balance must cover the fee; then the Memo is built, checked byte for byte,
  signed and sent, and its status polled for up to 30 s. A transaction that failed onchain writes no receipt.
  One sent but not confirmed in time is written as `unconfirmed`, and `verify` settles it later.
- **Finding (12 Dec 2026).** Devnet's RPC airdrop is closed (`requestAirdrop` answers 410 and points to
  `https://faucet.solana.com`). So the gate does not try to airdrop: a key with no devnet SOL is refused before
  signing, with the faucet link. No real anchor has been sent yet for the same reason.
- An anchor of receipt N covers every receipt up to N. `verify` checks the whole chain first, then that the
  receipt's line follows from its codes, then reads the anchor's transaction from devnet: signer, one Memo
  instruction, and a memo equal to the one the journal implies (computed from the journal, not read from the
  anchor receipt). A broken chain at or before the anchored receipt fails the anchor without asking devnet.

## D8. MCP server: the official TypeScript SDK

The MCP server uses `@modelcontextprotocol/sdk` (MIT), the project's only runtime dependency, over stdio. The
tools are declared with plain JSON Schemas on the SDK's `McpServer`, so no schema library (zod) is needed. A
check that is not allowed is an ordinary answer with the line first, not a tool error; only input that cannot
be read, a swap that cannot be checked, or a check that could not run is `isError`. stdout carries the protocol only.

## D9. Web page: the same check in the browser, or a tiny API

- The page bundles the real check (`src/app`, `src/check`, the fixture sources) for the browser with esbuild
  (MIT, a development dependency), so the static demo runs the same code as the CLI. Three small shims stand in
  for Node modules: a synchronous sha256 (checked against `node:crypto` in tests), `node:path`, and a
  `node:fs/promises` that refuses. No polyfill packages.
- `web/` is a static site after `pnpm web:build`, so it can be deployed read-only anywhere. Without an API
  next to it, the page answers on fixture data in the browser and keeps receipts in the page only.
- `pnpm web` adds the API (`node:http`, no framework): a whitelist of static files, `GET /api/info` and
  `POST /api/check`, a 16 KiB body limit, and a strict Content-Security-Policy. Values are shown with
  `textContent` only.

## D10. Settings and secrets

- Every option of the entry points that a deployment would set has an env var: `PRICE_CHECK_FIXTURES=1`,
  `PRICE_CHECK_JOURNAL` (CLI) and `SOLANA_RPC_URL`. A command-line option always wins.
- One list of secret env vars (`src/secrets.ts`): the three Coingecko key names (D12), the Jupiter and Pyth
  keys, the anchor key and `SOLANA_RPC_URL`, since a provider's RPC URL can carry a key. The CLI, the MCP tools and the web API scrub
  every one of them from anything they print.

## D11. Exit codes

The M0 placeholder exit code 69 ("not built yet") is gone. `check` exits 0 allowed, 10 needs your OK, 20
blocked; `anchor` and `verify` 0 done, 1 not done; any command 2 on a usage error and 1 on any other error.

## D12. Coingecko Demo API by default; the Coingecko credit on every answer (15 Dec 2026)

**Facts.** The hackathon's Analyst (pro) key never arrived, so the entry has to run on what anyone can get:
Coingecko's free Demo API. Every endpoint the gate calls is in the Demo API reference (checked 15 Dec 2026):
`/rwas/list`, `/rwas/{id}`, `/coins/{id}`, and the onchain `tokens/multi` (at most 30 addresses), token `info`
and token `pools` (first page). The paid-plan onchain endpoints (megafilter, token OHLCV, `top_holders`,
`holders_chart`) are not used.

**Decision: keys.** The Demo API is the default plan, and each plan has its own variable:

- `COINGECKO_DEMO_API_KEY`: the Demo key, sent to `https://api.coingecko.com/api/v3` in `x-cg-demo-api-key`.
- `COINGECKO_PRO_API_KEY`: read only when `COINGECKO_API_PLAN=pro`, sent to
  `https://pro-api.coingecko.com/api/v3` in `x-cg-pro-api-key`.
- `COINGECKO_API_KEY`, the one name used until now, is still read as the key of whichever plan
  `COINGECKO_API_PLAN` names, after that plan's own variable. Nothing that is set today breaks.
- `COINGECKO_API_PLAN=pro` without a pro key is an error that names the variables. Before, a pro plan without
  a key ran keyless, with a note; a pro plan that is asked for and cannot be used should stop, not pass for
  one that works.
- No key at all: the keyless path of D2, unchanged.

**Why two names.** With one name and a plan switch, a key could be sent to the other plan's root by setting
one variable wrong. Coingecko answers that with error 10010 or 10011, but the key has left the machine by
then. With a name for each plan, a Demo key is never read for the pro plan and a pro key never for the demo
plan, so neither reaches the other's root. A pro key that is set while the plan is not `pro` is left unused,
and the run says so by name.

**What a run says.** A live run prints one note on stderr with the plan and the name of the variable that
holds the key, such as `Coingecko: Demo API, with the key in COINGECKO_DEMO_API_KEY`. No output holds a key:
all three names are in the secret list (D10), and error texts name variables only.

**Decision: credit.** Every answer that shows Coingecko data carries "Powered by Coingecko API", linked to
`https://www.coingecko.com/en/api`, first among its credits. That now includes answers whose figures were
read from GeckoTerminal: GeckoTerminal serves Coingecko's onchain data, so the data is Coingecko's whichever
door it came through. The GeckoTerminal credit stays, after it. Before, a keyless or fixture answer for a
token that is not a stock showed the GeckoTerminal credit only.

The rule sits in one place, the report's list of credits (`src/check/report.ts`), so the CLI text, `--json`,
the MCP text and structured content, the web API and the page's line under each answer all follow. Each
figure still keeps the credit of the service that answered it, in the receipt too. The page also shows the
credit under its intro, before any check, because the intro names Coingecko data. Jupiter's quote, Pyth's
price and the gate's own figures bring no Coingecko credit: a check that stops before any Coingecko call has
none.

**Not checked.** No real Demo or pro key was available while this was built, so the keyed paths are tested
against a stand-in API (root, header, key routing, error texts). Against Coingecko itself the Demo path was
run once with a made-up key (15 Dec 2026): Coingecko refused it with HTTP 401, and the check answered
`Blocked by your rule: DATA_UNAVAILABLE`, naming `COINGECKO_DEMO_API_KEY`. A run with a real key is still to
do.
