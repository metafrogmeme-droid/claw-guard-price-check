# Claw Guard Price Check: plan

Status: MVP. Written 6 Dec 2026 for the draft PR "M0 plan and scaffold for Claw Guard Price Check" (merged),
brought up to date for "M1 core with fixtures" (merged), the owner's answers to the open questions of 7 Dec
(section 10), and the MVP (12 Dec): the CLI, the MCP server, the web page, the keyless live mode and the Pyth
stock reference. The decisions made while building the MVP are in [DECISIONS.md](DECISIONS.md); where they
change what this plan said, the plan points to them.

- Event: Long Tail (Coingecko x Superteam), **AI Agents** track. Build window 1 to 15 Dec 2026.
- Submission due: Tue 15 Dec 2026, 23:59:59 UTC (Wed 16 Dec, 00:59:59 CET). Results on 22 Dec.
- This is a **new, standalone project**, started on 6 Dec 2026. It is not a feature of Claw Guard Perps and
  does not depend on it. Some Solana plumbing and tooling is reused from the public MIT repository
  `claw-guard-perps-public`, with attribution (see `PROVENANCE.md`).

### What this plan is based on

The brief for this PR names three rule documents: `FEASIBILITY.md` section 3, `lt-agents.md` and
`lt-trading.md` (context only). They were **not in the workspace** when this plan was written, so the plan
follows the brief given for this PR and the official track listing on Superteam Earn (read on 6 Dec 2026).
They are still not in the repository. The owner decided on 7 Dec to work from the rules in this repository's
docs, and to note the missing documents in each PR (Q1).

Facts about outside services below were checked on 6 Dec 2026 against the live APIs or their current docs,
and are marked "checked 6 Dec". They can change; the fixtures record what was seen.
"Coingecko" is spelled as in its current API docs and attribution guide.

## 1. What it does

Before a Solana agent signs a swap, it asks the gate. The gate looks at the swap quote, compares it with
Coingecko data (onchain token price, pool liquidity, holder concentration and security flags, and the
tokenized-stock market where the swap involves a stock token), applies the owner's limits, and answers with
**exactly one** of three lines:

| Line | Meaning |
| --- | --- |
| `Allowed: within your limits` | No rule of the owner is hit. |
| `Needs your OK: <CODES>` | Hold: one or more rules ask for the owner's OK. Nothing blocks. |
| `Blocked by your rule: <CODES>` | One or more rules block. Blocking wins over holding. |

Codes are upper snake case, joined by a comma and a space, for example
`Blocked by your rule: LIQUIDITY_TOO_THIN, HOLDERS_TOO_CONCENTRATED`. A blocked line lists only blocking codes;
a needs-OK line lists only hold codes.

Each answer also carries the figures behind it (each with its source endpoint and fetch time), the Coingecko
credit, and the id of its receipt. Every answer is written to a hash-linked receipt journal, and the journal's
latest root can be anchored on Solana devnet with the Memo program.

Wording rule: the gate never labels a token or a trade with a verdict-like word. It says only whether the
trade is within the owner's limits, and which rule spoke. Two such words are banned everywhere in the
repository; `scripts/copy-lint.mjs` fails CI if either appears in any tracked file.

It ships as a CLI, an MCP tool and a small web page, all three over the same check.

## 2. Who it is for

Someone who runs a trading agent on Solana (with Solana Agent Kit, an MCP-capable assistant or their own
script) and wants it to act on its own within limits they set. An agent with a wallet takes whatever quote
the router hands it: a quote well below the market, a pool with a few thousand dollars of liquidity, a token
whose top ten wallets hold most of the supply, a mint whose authority can still print more, or a look-alike of
a tokenized stock that carries the same ticker on another mint. The gate catches these before the signature,
says why in one line, and keeps a record anyone can check.

The track's lens is "does it act reliably on its own, and are its answers grounded in data?". The gate is
built for exactly that: it fails closed, it shows the data behind each answer, and it never makes up a
figure.

## 3. Ground rules

- **Read-only data.** Quote reads and Coingecko calls are read-only. Mainnet is used for read-only price data
  only.
- **No funds move.** The gate never signs or sends a swap. It returns a line; the agent or its owner decides.
  No mainnet transaction is ever signed.
- **Devnet anchor only.** The one transaction this project signs is the Memo anchor, on Solana devnet, from a
  throwaway key read from the `SOLANA_ANCHOR_SECRET_KEY` env var. Before signing, the RPC node's genesis hash
  must be devnet's. Anything else (mainnet-beta, testnet, a local validator, an unknown or silent node) is
  refused before signing, and nothing is sent.
- **Keys from env vars only**, never committed: `COINGECKO_DEMO_API_KEY`, `COINGECKO_PRO_API_KEY`,
  `COINGECKO_API_KEY`, `JUPITER_API_KEY`, `PYTH_API_KEY`, `SOLANA_ANCHOR_SECRET_KEY` (and `SOLANA_RPC_URL`, which can carry a provider's key). `.env.example` lists
  names only, and every entry point scrubs these values from what it prints. gitleaks runs in the pre-commit hook and in CI
  (with a self-test that proves the project rules catch these keys).
- **Fail closed.** Missing, stale or unreadable data never yields `Allowed: within your limits`.
- **No made-up data.** Fixture data is always labelled as such and is never shown as live. A documented
  example from an API reference is labelled as an example, not as a recording.
- **Credit Coingecko** wherever its data is shown. Never credit Coingecko for another provider's data.
- **Licences.** No GPL, AGPL or LGPL code, in the tree or in the dependencies (`scripts/license-check.mjs`
  in CI).

## 4. Architecture

```text
 agent / owner
    |  price_check { inputMint, outputMint, amount, slippageBps?, quote? }
    v
 +--------------------------- entry points ----------------------------+
 |  CLI (src/cli)          MCP tool (src/mcp)          web page (src/web) |
 +-----------------------------------+---------------------------------+
                                     v
                           check pipeline (src/check)
        +----------------------------+-----------------------------+
        v                            v                             v
  QuoteSource (src/quote)    CoingeckoSource (src/coingecko)    policy (owner limits)
  Jupiter /swap/v2/order     tokens/multi, token info, RWA
  or caller's quote          (cached, rate-limited)
  or recorded fixtures       or recorded fixtures
        +----------------------------+-----------------------------+
                                     v
          outcome: one of the three lines + codes + figures with sources
                                     v
                  receipt journal (src/receipts): hash-linked JSONL
                                     v
        anchor (src/chain/solana): Memo transaction on Solana devnet only
```

Every input and output goes through an interface, so the pipeline runs the same way against live services,
recorded fixtures and test fakes.

| Path | Role | State after M1 |
| --- | --- | --- |
| `src/check/wording.ts` | the three lines, code joining, blocking-wins rule | done, tested |
| `src/check/codes.ts` | rule code catalogue (block and hold) | done; every code is raised by a rule |
| `src/check/pipeline.ts` | the check: request, quote, Coingecko data, rules, line, receipt | done, tested end to end |
| `src/check/rules.ts` | the rules of section 6 on the gathered data | done; each code has a case that raises it and one that does not |
| `src/check/policy.ts` | the owner's policy: schema, defaults, file reader, hash | done, tested |
| `src/check/decimal.ts` | exact decimal arithmetic (bigint ratios) for prices, amounts and limits | done, tested, with property tests |
| `src/check/stock.ts` | which stock a token symbol may belong to, and the Solana mints Coingecko lists for it | done, tested |
| `src/check/report.ts`, `format.ts` | findings and figures; third-party text quoted and escaped | done, tested |
| `src/sourced.ts` | `Sourced<T>`: a value with its provider, endpoint, fetch time, mode and credit | done, tested |
| `src/fixtures/` | fixture envelope format and checks | done, tested |
| `src/coingecko/` | `CoingeckoSource` interface, HTTP client (key in header, TTL cache, rate limiter, 429 handling), parsers, fixture source, credit line, stock list | done, tested against fixtures |
| `src/quote/` | `QuoteSource` interface, Jupiter client, parser, fixture source, the caller's quote | done, tested against fixtures |
| `src/receipts/` | canonical JSON, sha256 hash chain, append-only JSONL journal (receipts built inside the append queue), chain check | done, tested |
| `src/chain/solana/` | base58, message codec, RPC, genesis check, signer, Memo message, anchor guard and sender | done, tested with fakes; no live anchor yet |
| `src/reference/` | Pyth Hermes source for the stock reference price (MVP, DECISIONS D1) | done, tested on recorded answers |
| `src/check/resolve.ts`, `src/tokens.ts` | a token and a size into the swap to check (MVP, D4) | done, tested |
| `src/runtime.ts` | the live and fixture runtimes (MVP, D2 and D5) | done, tested |
| `src/app/` | one check, anchor and verify for every entry point, rendered as text or JSON (MVP) | done, tested |
| `src/cli/`, `src/mcp/`, `src/web/` | entry points (MVP, section 8) | done, tested; the web page is also checked in a browser |

Main interfaces (simplified; the code is the reference):

```ts
interface QuoteSource {
  quote(request: QuoteRequest): Promise<Sourced<SwapQuote>>;
}
interface CoingeckoSource {
  tokens(network: 'solana', addresses: readonly string[]): Promise<Sourced<TokenMarket[]>>;
  tokenInfo(network: 'solana', address: string): Promise<Sourced<TokenInfo>>;
  rwa(id: string): Promise<Sourced<RwaAsset>>;
  stocks(): Promise<Sourced<RwaListItem[]>>;
}
interface Sourced<T> {
  value: T;
  provenance: { provider; endpoint; fetchedAt; mode: 'live' | 'cache' | 'fixture' | 'caller'; fixture? };
  credit?: { text: 'Powered by Coingecko API'; url: 'https://www.coingecko.com/en/api' };
}
function runCheck(request: CheckRequest, deps: { policy; quotes; coingecko; journal; now? }): Promise<CheckResult>;
// CheckResult: { line, outcome, codes, findings: { code, reason }[], figures: { name, value, source, credit? }[],
//                credit?, policyHash, receipt }
```

### Check pipeline (M1)

1. Read the request. Mints must be 32-byte base58 keys and differ, the amount a whole number of raw units from
   1 to 2^64 - 1, the slippage (when given) 0 to 10000 bps. Otherwise `REQUEST_MALFORMED`.
2. If the owner's pause switch is on: `PAUSED`.
3. An allowlist, when set: both mints must be on it, or `TOKEN_NOT_ALLOWED`.
4. Get the quote: the caller's own quote when given (the quote the agent is about to sign, 5.2), otherwise a
   fresh Jupiter quote. No quote: `QUOTE_UNAVAILABLE`. A quote for other mints, another amount or more
   slippage than asked: `QUOTE_MISMATCH`. A caller's quote that cannot be read, has no time, or is dated more
   than 5 s ahead of the gate's clock: `REQUEST_MALFORMED`. Older than the limit: `QUOTE_STALE`.
   Steps 1 to 4 stop the check at the first of these codes, before any Coingecko call; `QUOTE_STALE` does not
   stop it, so the answer shows every problem with the quote.
5. One Coingecko call for both mints (`tokens/multi`, the token bought first): price, decimals, liquidity, last
   trade time, top pools. If it fails: `DATA_UNAVAILABLE`, and the check stops. A mint Coingecko does not know,
   no price or a price of 0: `PRICE_UNKNOWN`. Last trade of either token older than the limit: `PRICE_STALE`.
6. Then, at the same time: token info for the token bought, and the stock list (then the stock's own entry
   when the symbol of the token bought fits a stock, step 10).
7. Value both sides with Coingecko prices, using the **worst case** the agent would accept
   (`otherAmountThreshold`, the minimum out after slippage):
   `gap = (amountIn x priceIn - minOut x priceOut) / (amountIn x priceIn)`. Above the hold limit:
   `PRICE_GAP_ABOVE_OK`. Above the block limit: `PRICE_GAP_TOO_WIDE`. The USD values Jupiter puts in its own
   answer are never used: the trade is valued with Coingecko prices only.
8. Liquidity of the token bought: `LIQUIDITY_BELOW_OK` or `LIQUIDITY_TOO_THIN`. Its age is that of its oldest
   top pool: younger than the limit, `NEW_TOKEN` (a limit of 0 h turns the rule off).
9. Token info for the token bought: top-10 holder share (`HOLDERS_ABOVE_OK`, `HOLDERS_TOO_CONCENTRATED`, or
   `HOLDER_DATA_UNAVAILABLE` when the answer gives none, Q15), mint and freeze authority
   (`MINT_AUTHORITY_LIVE`, `FREEZE_AUTHORITY_LIVE`), honeypot flag (`HONEYPOT_FLAGGED`, raised only on "yes"),
   and no answer on an authority (`SECURITY_UNKNOWN`). A live authority is expected, and raises nothing, only
   on a mint of the owner's list (USDC and USDT by default, by mint address) and, when the policy says so (on
   by default, Q4), on a Solana mint Coingecko lists for a stock token. A token that only has the symbol of
   one of these gets no pass. When the stock data is missing, that is left open: the authorities raise
   nothing, and `DATA_UNAVAILABLE` blocks. When the token info call fails, `DATA_UNAVAILABLE` blocks too.
10. Tokenized stocks. Coingecko's stock list gives each stock's own symbol ("TSLA"); its tokens carry that
    symbol and a short issuer suffix ("TSLAx", "TSLAon"). When the symbol of the token bought starts with a
    stock's symbol and has at most 2 characters more (the longest stock symbol wins), the gate reads that
    stock's entry. If a token of the stock has exactly this symbol (letter case ignored), the mint must be one
    Coingecko lists for such a token on Solana, or `STOCK_TOKEN_NOT_LISTED`. For a listed one, the worst-case
    price paid per token (trade size / least amount out) is compared with Coingecko's market price for the
    stock's tokens: more than the limit above it, `STOCK_PRICE_GAP_TOO_WIDE`. Paying less is never held.
11. Size: the trade's value at Coingecko prices (amount sold x price of the token sold) against the owner's caps
    (`TRADE_SIZE_ABOVE_OK`, `TRADE_SIZE_CAP`), and the day's total (`DAILY_SIZE_CAP`): the trades the gate
    allowed on the check's UTC day, read from the journal. The cap is decided inside the journal's append
    queue, so two checks at the same time cannot both use the same room. Checks that were blocked or needed an
    OK do not count (Q16).
12. Any data call that fails, after the cache, and any figure a rule needs that is missing:
    `DATA_UNAVAILABLE`, saying which. A missing figure never lets a rule pass. The one missing figure that
    holds instead of blocking is the top-10 holder share (`HOLDER_DATA_UNAVAILABLE`, step 9).
13. Where a measure has a hold and a block limit, only the stronger code is raised. Outcome: any block code
    gives `Blocked by your rule: ...`; else any hold code gives `Needs your OK: ...`; else
    `Allowed: within your limits`. Then the receipt is appended; a check whose receipt cannot be written fails
    instead of answering.

Every figure behind the answer is shown with its source: the request line and fetch time (`live`, `cache`, a
fixture label, or "from the caller"), or `computed: ...` for a value worked out from Coingecko data. Figures
from Coingecko data carry the credit. Third-party text (symbols, names) is quoted and escaped, and cut to 64
characters, so it can never read as one of the three lines. All money arithmetic is exact (`src/check/decimal.ts`):
prices stay decimal strings until they become bigint ratios, and nothing is rounded before a comparison.

## 5. Data sources

### 5.1 Coingecko API (REST first)

**Roots and keys** (checked 6 Dec):

| Plan | Root URL | Key header |
| --- | --- | --- |
| Demo (free) | `https://api.coingecko.com/api/v3` | `x-cg-demo-api-key` |
| Paid, including the hackathon Analyst plan | `https://pro-api.coingecko.com/api/v3` | `x-cg-pro-api-key` |

`COINGECKO_API_PLAN` (`demo` or `pro`, empty means `demo`) picks the root. Since 15 Dec each plan has its own
key variable: `COINGECKO_DEMO_API_KEY` (the default plan) and `COINGECKO_PRO_API_KEY` (read only when the plan
is `pro`); `COINGECKO_API_KEY`, the one name until then, is still read for either plan (DECISIONS D12). The
hackathon Analyst key never arrived, so the entry runs on the Demo API by default.
The key goes in the header only, never in a URL (the docs also allow a query string; it is not used, so keys
cannot leak into logs), and it is never logged or written to a receipt or fixture. A key for the wrong root
gives Coingecko errors 10010 or 10011, which the client reports in plain words.

Without a key the onchain endpoints answer 401, and a keyless `/ping` from this workspace answered 429 because
keyless limits are per shared IP (checked 6 Dec). Since the MVP, live mode runs without a key all the same:
the public root for the stock list, the stocks and the coin entries, GeckoTerminal's public API for the
onchain data, with backoff (DECISIONS D2).

**Endpoints** (all on the Demo plan unless marked):

| Need | Endpoint | Feeds | Cache |
| --- | --- | --- | --- |
| price, decimals, liquidity, last trade and top pools of both mints, in one call | `GET /onchain/networks/solana/tokens/multi/{in},{out}?include=top_pools` | price gap, `PRICE_UNKNOWN`, `PRICE_STALE`, `LIQUIDITY_*`, `NEW_TOKEN`, size in USD | 30 s |
| holders and security flags of the token being bought | `GET /onchain/networks/solana/tokens/{address}/info` | `HOLDERS_*`, `HOLDER_DATA_UNAVAILABLE`, `MINT_AUTHORITY_LIVE`, `FREEZE_AUTHORITY_LIVE`, `HONEYPOT_FLAGGED`, `SECURITY_UNKNOWN` | 10 min |
| which real-world assets are stocks | `GET /rwas/list?asset_type=stock` | stock check | 6 h |
| a stock token's Solana mints and market price | `GET /rwas/{id}?tokens=true&tokenized_market_data=true` | `STOCK_TOKEN_NOT_LISTED`, `STOCK_PRICE_GAP_TOO_WIDE` | 60 s (one answer carries both) |
| named top holders (paid plans) | `GET /onchain/networks/solana/tokens/{address}/top_holders` | detail for `HOLDERS_*` | 10 min |

Solana's network id is `solana`. The onchain endpoints send prices and reserves as decimal strings. They stay
strings until the rule maths, which uses exact decimal arithmetic on raw units (no floating point for money).
`/rwas/{id}` sends the stock tokens' market price as a JSON number instead. It is read as the shortest decimal
that reads back as the same number (`4325.388412841455` in the documented example).

**Rate limits** (checked 6 Dec): Demo 100 calls a minute; the Analyst key 500 calls a minute and 500,000 calls,
until 31 Dec. Every request counts, 4xx and 5xx included. The client keeps a sliding one-minute window below
the plan's limit (default 90 for Demo, 450 for paid) and does not send when the window is full. On a 429 it
reads `retry-after` and does not retry in a loop: the check answers `DATA_UNAVAILABLE`, and a later check can
try again once the wait is over. A cold check costs 3 calls (tokens, token info, stock list), and 4 when the
token bought may be a stock token; the stock list is then kept for 6 hours, and a repeat within the other
cache times costs none.

**Caching:** in memory, keyed by path and query, with the TTLs above. A cached answer keeps its first fetch
time and is labelled `cache`. Staleness rules read the data's own timestamps (`last_trade_timestamp`), never
the cache time.

**Credit:** every output that shows Coingecko data carries the line **"Powered by Coingecko API"** linked to
`https://www.coingecko.com/en/api`, placed right next to the figures, as the Coingecko attribution guide asks
(that line is one of the texts the guide lists for both market and onchain data). CLI: a line under the
figures. MCP: a `credit` field and the same line in the text. Web page: under the figures table. Receipts:
each Coingecko figure keeps its credit. Jupiter and Solana data are never credited to Coingecko, and nothing
suggests a partnership or an endorsement. Since 15 Dec the line also stands on answers whose onchain figures
were read from GeckoTerminal, before the GeckoTerminal credit, and under the web page's intro (DECISIONS D12).

### 5.2 Swap quotes (Jupiter)

`GET https://api.jup.ag/swap/v2/order?inputMint=...&outputMint=...&amount=...[&slippageBps=...]`

Without a `taker` the answer is a quote only, with `transaction: null` (checked 6 Dec). Keyless access works,
at 0.5 requests a second (30 in a 60-second sliding window). An optional `x-api-key` header from
`JUPITER_API_KEY` raises the limit. Only `ExactIn` is supported. Fields used: `inputMint`, `outputMint`,
`inAmount`, `outAmount`, `otherAmountThreshold`, `swapMode`, `slippageBps`, `priceImpact`, `routePlan` labels,
`router` and `requestId`. A `transaction` in an answer is dropped unread: the gate never signs a swap. The
older `/swap/v1/quote` still answers as a legacy route; `quote-api.jup.ag/v6` is gone.

**Fallback.** If the keyless quote API starts to need a key or changes its answer, live mode fails closed with
`QUOTE_UNAVAILABLE` and says why. With `PRICE_CHECK_FIXTURES=1` the gate answers from recorded quotes, and
every output says "fixture data", with the recording date in each figure's source. A recorded quote is never shown as a live one. In M1 the caller
can also pass the exact quote the agent is about to sign; that is the most useful mode for an agent, and the
quote is labelled "from the caller".

**The caller's quote** (built in M1): the `quote` field of a check is Jupiter's `/swap/v2/order` answer as the
agent got it, plus `quotedAt`, the ISO 8601 UTC time the agent fetched it (`2026-12-06T13:39:02.657Z`). It is
read exactly like a quote the gate fetched: the same fields, the same checks against the request, and Jupiter's
USD values ignored. Its age counts from `quotedAt`; a time more than 5 s ahead of the gate's clock is refused
as `REQUEST_MALFORMED` (clocks drift a little, quotes do not come from the future). Its source reads
`jupiter quote from the caller for GET /swap/v2/order?..., quoted at <time>`.

### 5.3 Solana

- Devnet RPC from `SOLANA_RPC_URL` (default `https://api.devnet.solana.com`): `getGenesisHash`,
  `getLatestBlockhash`, `sendTransaction`, `getSignatureStatuses`, `getBalance` (a key with no devnet SOL is
  refused before signing, D7), and `getTransaction` for `verify`.
- Genesis hashes (checked 6 Dec): devnet `EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG`, mainnet-beta
  `5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d`, testnet `4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY`.
- Memo program v2: `MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr`, executable on devnet and on mainnet (checked
  6 Dec). The same id on both clusters, so the program id proves nothing about where a transaction lands; only
  the genesis hash does. The RPC URL is never taken as evidence either.
- The mints, quotes and prices being checked are mainnet data, read only. No code path holds a mainnet write.
- A local test validator is not supported: its genesis hash differs from devnet's, so it is refused like any
  other node (open question Q9).

### 5.4 Fixtures

`fixtures/{coingecko,jupiter,solana}/*.json`, each file an envelope:

```json
{
  "_fixture": {
    "provider": "jupiter",
    "origin": "live-recording",
    "source": "https://api.jup.ag/swap/v2/order",
    "request": "GET /swap/v2/order?inputMint=...&outputMint=...&amount=...",
    "recordedAt": "2026-12-06T12:00:00.000Z",
    "note": "keyless; quote only, no taker"
  },
  "body": {}
}
```

- `live-recording`: the answer a real request got, unchanged in `body`. Used for Jupiter quotes and Solana RPC
  answers.
- `documented-example`: an example answer from the provider's public API reference. Used for Coingecko until
  the key arrives: tokens/multi, token info, `/rwas/{id}` and, since M1, `/rwas/list`. Their figures are the
  reference's examples, not market data from the recording date, and anything built on them says so. They are
  re-recorded live once the key arrives (Q2).
- `scripts/record-fixtures.ts` (`pnpm fixtures:record`) writes them. It sends keys in headers only and never
  writes a header, a key or a URL with a key into a fixture. Names on the command line pick what to record (a
  provider, or one file such as `coingecko/rwas-list.example.json`), so a new fixture does not re-record the
  others.
- The pipeline tests also run in a test world (`test/fixtures/check/world.ts`): the real clients, pipeline and
  journal over a fake `fetch`, with the live Jupiter recordings and made-up Coingecko answers (round numbers
  close to what the recorded quotes imply, said so in the file). Those answers are test inputs only, never
  shown as market data. One test runs the whole check on Coingecko's documented examples.
- Tests load fixtures through a fake `fetch`. The global `fetch` rejects in tests, so CI needs no key and no
  network.

## 6. Rule catalogue (implemented in M1)

Limits are the owner's and live in a policy file whose hash goes into every receipt. The owner confirmed these
conservative defaults on 7 Dec (Q3). `docs/policy.example.json` lists every field with its default. A
policy file may set any of them; the others keep their defaults. A field the gate does not know is refused, so
a misspelt limit never falls back to its default unnoticed, and so are a hold limit beyond its block limit and
a number written with an exponent. Besides the limits below, the policy holds `paused`,
`expectedAuthorityMints` (default USDC and USDT, by mint address), `listedStockTokensExpectAuthority`
(default on) and `allowlist` (default none). The policy hash is sha256 of the canonical JSON of the whole
policy, defaults included.

| Code | Kind | Data | Default |
| --- | --- | --- | --- |
| `REQUEST_MALFORMED` | block | request | mints are 32-byte keys, amount > 0 |
| `PAUSED` | block | owner's pause switch | off |
| `QUOTE_UNAVAILABLE` | block | Jupiter or caller | no quote |
| `QUOTE_STALE` | block | quote time | older than 30 s |
| `QUOTE_MISMATCH` | block | quote vs request | mints or amount differ |
| `PRICE_UNKNOWN` | block | Coingecko `tokens/multi` | no price for a mint |
| `PRICE_STALE` | block | `last_trade_timestamp` | last trade older than 60 min |
| `PRICE_GAP_ABOVE_OK` | hold | quote vs Coingecko prices | worst-case gap above 1 % |
| `PRICE_GAP_TOO_WIDE` | block | quote vs Coingecko prices | worst-case gap above 3 % |
| `LIQUIDITY_BELOW_OK` | hold | `total_reserve_in_usd` | below $100,000 |
| `LIQUIDITY_TOO_THIN` | block | `total_reserve_in_usd` | below $10,000 |
| `HOLDERS_ABOVE_OK` | hold | token info `holders.distribution_percentage.top_10` | above 50 % |
| `HOLDERS_TOO_CONCENTRATED` | block | same | above 80 % |
| `HOLDER_DATA_UNAVAILABLE` | hold | same | no top-10 holder share in the answer (Q15) |
| `MINT_AUTHORITY_LIVE` | block | token info `mint_authority` | live, unless the mint is on the owner's list or a listed stock-token mint (Q4) |
| `FREEZE_AUTHORITY_LIVE` | block | token info `freeze_authority` | live, unless the mint is on the owner's list or a listed stock-token mint (Q4) |
| `HONEYPOT_FLAGGED` | block | token info `is_honeypot` | flagged |
| `SECURITY_UNKNOWN` | hold | token info | no answer on mint or freeze authority |
| `NEW_TOKEN` | hold | top pool `pool_created_at` | younger than 24 h |
| `STOCK_TOKEN_NOT_LISTED` | block | `/rwas` tokens and platforms | ticker of a listed stock token on another mint |
| `STOCK_PRICE_GAP_TOO_WIDE` | block | Pyth `Equity.US.<TICKER>/USD` price, else the `/rwas/{id}` market price | gap above 2 % |
| `STOCK_REFERENCE_UNAVAILABLE` | hold | Pyth Hermes equity feed | no Pyth price, or one older than 300 s with the market open (96 h closed); the gap is then measured against Coingecko's price |
| `STOCK_REFERENCE_DISAGREES` | hold | Coingecko `/rwas/{id}` market price vs Pyth | differ by more than 2 % |
| `TRADE_SIZE_ABOVE_OK` | hold | value at Coingecko prices | above $250 |
| `TRADE_SIZE_CAP` | block | same | above $1,000 |
| `DAILY_SIZE_CAP` | block | journal, today (UTC) | above $5,000 |
| `TOKEN_NOT_ALLOWED` | block | owner's allowlist | only when a list is set |
| `DATA_UNAVAILABLE` | block | any source | a call failed, or a figure a rule needs is missing (but a missing top-10 holder share is `HOLDER_DATA_UNAVAILABLE`) |

Every rule has its two tests in `test/check-rules.test.ts`: one case that raises it and, next to it, one that
does not, on the limit itself where the rule has a number (1 ms past a time limit). The table of cases is typed
by the code catalogue, so a new code without its two cases does not compile.

## 7. Receipts and the devnet anchor

- **Receipt**: `{ v: 1, seq, ts, kind, prevHash, policyHash, data, hash }`. `kind` is `check` or `anchor`.
  `hash` is sha256 (hex) of the canonical JSON of every other field. The first receipt's `prevHash` is 64 zeros.
- **Canonical JSON**: object keys sorted, no whitespace, bigints as decimal strings, `undefined` fields left
  out; `NaN` and infinities are refused.
- **Journal**: JSON Lines, append only (`runs/receipts.jsonl` by default, which git ignores; set with
  `PRICE_CHECK_JOURNAL`). Appends are queued, so concurrent checks never fork the chain. A check builds its
  receipt inside the queue, from the receipts before it, which is how the daily cap holds under concurrent
  checks. The chain check verifies version, sequence, the link to the previous hash and every hash, and names
  the first receipt that fails.
- **Check receipt data**: `request` (mints, amount, slippage, whether the caller gave the quote; cut short when
  malformed), `line`, `outcome`, `codes` (every code raised, block codes first), `findings` (code and reason),
  `figures` (name, value, source, credit) and `sizeUsd`, the exact trade size the daily cap adds up.
- **No per-receipt signature in M0.** The devnet anchor attests the chain's head; whether to sign each receipt
  too is Q10.
- **Anchor memo**: `cgpc1 seq=<n> root=<64 hex>`, ASCII, under 100 bytes. Sent on demand (`anchor` command)
  or every N checks. The anchor's transaction signature is written back as an `anchor` receipt.
- **Anchor transaction**: a legacy message with one signer (the anchor key, which is also the fee payer) and
  exactly one instruction, to the Memo program, whose data is exactly the expected memo. Nothing else: no
  other program, no lookup table, no transfer, only the fee payer writable, the expected recent blockhash.
- **Order in the sender**: check the node's genesis hash (devnet only), read a recent blockhash, build the
  message, check those exact bytes against the expectation, sign that same buffer, send (MVP: then read the
  status). Tests show that on a mainnet, testnet, local, unknown or silent node the genesis hash is the only
  call made: no blockhash is read, the signer is never called and nothing is sent. Once a signature exists,
  nothing throws: the result always carries the signature, computed locally.

## 8. Entry points

All three call the same check (`src/app/price-check.ts`) and render it the same way (`src/app/render.ts`). The
README has the run steps.

**CLI** (`pnpm cli ...`):

- `check <token> --size N [--with TOKEN] [--sell]`, or `check --in <mint> --out <mint> --amount <raw>`, with
  `[--slippage-bps N] [--quote FILE] [--policy FILE] [--fixtures] [--journal FILE] [--json]`. Prints the line
  first, then the findings, the figures with their sources, the data credits and the receipt.
- `anchor [--fixtures] [--journal FILE] [--rpc URL] [--json]` anchors the journal's head on devnet with the key
  in `SOLANA_ANCHOR_SECRET_KEY` (section 7, DECISIONS D7).
- `verify [--receipt N|HASH] [--fixtures] [--journal FILE] [--rpc URL] [--offline] [--json]` re-checks a
  receipt: the chain, its line, and the devnet anchor that covers it.
- Exit codes: `check` 0 allowed, 10 needs your OK, 20 blocked; `anchor` and `verify` 0 done, 1 not done; any
  command 2 usage error, 1 unexpected error. An agent must treat anything but 0 as not allowed. The M0
  placeholder code 69 is gone.
- `PRICE_CHECK_FIXTURES=1`, `PRICE_CHECK_JOURNAL` and `SOLANA_RPC_URL` stand in for `--fixtures`, `--journal`
  and `--rpc`; an option wins.

**MCP server** (`pnpm mcp [--fixtures] [--journal FILE] [--policy FILE] [--rpc URL]`, stdio, the MCP
TypeScript SDK, MIT licence):

- `price_check`: `token` and `size` (optional `side`, `with`), or `inputMint`, `outputMint` and a raw
  `amount`; optional `slippageBps` and `quote` (the caller's quote). Text content with the line first;
  structured content with `line`, `outcome`, `codes`, `findings`, `figures`, `credits`, `swap`, `data`,
  `policyHash` and `receipt`. A check that is not allowed is an ordinary answer, not a tool error.
- `verify_receipt`: optional `receipt` (sequence number or hash) and `offline`.
- Its own journal, `runs/mcp-receipts.jsonl` (D6).

**Web page** (`pnpm web:build`, then `pnpm web [--fixtures] [--port N] [--host H]`; `node:http`, no framework):

- A form (a demo swap, or a token and a size); the line in large type; the findings; the figures table with
  sources; the data credits under the answer and in the footer; the receipt.
- In the browser, on the recorded demo set (works as a static, read-only deploy of `web/`), or through the API:
  `GET /api/info`, `POST /api/check` (the MCP tool's input, the JSON of `check --json`).
- Its own journal, `runs/web-receipts.jsonl` (D6). Anchoring stays a CLI command.

## 9. Milestones

| Milestone | When | Delivers | Done when |
| --- | --- | --- | --- |
| **M0** plan and scaffold (this PR) | Mon 7 Dec, 14:00 CET | this plan; tooling and CI; the three lines; receipt hash chain and journal; devnet-only anchor sender tested with fakes; Coingecko and Jupiter clients behind interfaces with fixtures; stub entry points | CI green on the draft PR |
| **M1** core with fixtures (draft PR) | Wed 9 Dec | policy schema and defaults; every rule in section 6 with its two tests; check pipeline end to end on fixtures; caller-supplied quote; live Coingecko recordings with the key; stock-token mapping | each code has a fixture that triggers it and one that does not. Done on 6 Dec, except the live Coingecko recordings, which wait for the key (Q2) |
| **MVP**: CLI, MCP tool, devnet anchor (draft PR) | Fri 11 Dec, 18:00 CET | working `check`, `anchor` and `verify` commands; MCP stdio server; web page with a tiny API; one real devnet anchor from a throwaway key; README run steps | a judge can run it from the README: fixture mode with no key, live mode with or without a key. Built on 12 Dec, except the real devnet anchor: devnet's RPC airdrop is closed, so the throwaway key needs SOL from the web faucet first (D7) |
| **Final** docs | Sun 13 Dec | final README; two to four screenshots or GIFs; 3-minute video script; draft answers for the submission form | ready for the owner's review |

Mon 14 and Tue 15 Dec are buffer. Merging, deploying, making the repository public, recording the video and
submitting are the owner's steps, not part of any of these PRs.

## 10. Open questions

The owner answered Q1 to Q4, Q6 and Q14 to Q16 on 7 Dec; each is marked **Decided 7 Dec**. The others are
still open.

1. **Rule documents.** `FEASIBILITY.md` section 3, `lt-agents.md` and `lt-trading.md` were not in the
   workspace. **Decided 7 Dec:** work from the rules in this repository's docs, and note in each PR that the
   documents are still missing.
2. **Coingecko key.** **Decided 7 Dec:** the key comes from the team. It is read from the
   `COINGECKO_API_KEY` env var only and never committed, and tests run with stubs: a test setup file puts a
   stub in place of any key the shell holds (`test-setup/stub-keys.ts`). The live Coingecko recordings and the
   MVP's live mode wait for the key; the access form closes on Sat 12 Dec, 23:59 UTC. It is a paid-plan key,
   so `COINGECKO_API_PLAN` is set to `pro`. **15 Dec:** that key never arrived. The entry runs on the free
   Demo API by default (`COINGECKO_DEMO_API_KEY`), with a pro key optional (DECISIONS D12).
3. **Policy defaults.** **Decided 7 Dec:** the conservative defaults proposed in section 6 are the defaults.
4. **Expected live authorities.** Stablecoins and tokenized stocks keep a mint and freeze authority by design.
   **Decided 7 Dec:** a live authority passes only for USDC and USDT, by mint address
   (`expectedAuthorityMints`), and for the Solana mints Coingecko lists for a stock token
   (`listedStockTokensExpectAuthority`, on). A token that only carries one of their symbols gets no pass.
5. **Stock reference price.** `tokenized_market_data.current_price` is the market price of the stock tokens,
   not the exchange price of the stock. Is that the reference we want? How should weekends and closed markets
   count? **Decided for the MVP:** Pyth's US equity feed is the reference, Coingecko's price the cross-check,
   with a tighter age limit while the market is open (DECISIONS D1).
6. **Which quote to check.** **Decided 7 Dec:** the caller's quote when given (the one the agent will sign),
   else a fresh Jupiter quote.
7. **Third-party names.** Token names and symbols come from outside and can contain any word. The gate shows
   them as quoted data next to the mint, and the three lines contain only codes. Fixtures are covered by
   copy-lint, so fixture tokens are picked to pass it. Agreed?
8. **Licence and visibility.** The repository is BSL 1.1 and private; the submission needs a public
   repository. That is the owner's decision.
9. **Local test validator.** Refused today. Add an explicit opt-in that still refuses mainnet and testnet?
10. **Receipt signatures.** Sign each receipt with the anchor key, or rely on the devnet anchor of the root?
11. **Live app link.** The submission asks for a live app or demo link (or the repo for an agent). Where should
    the web page run, if anywhere? Since the MVP, `web/` deploys as a static, read-only demo that answers on
    fixture data in the browser; where to host it is still the owner's decision.
12. **Submission details.** One-line pitch and the team's X handles for the form.
13. **Holder detail.** `top_holders` (named wallets) is a paid-plan endpoint. Check what the Analyst key
    includes once it arrives.
14. **Stock token symbols.** **Decided 7 Dec**, as proposed. `/rwas/list` gives stock symbols, not token
    symbols, so a token is matched by its symbol: the stock's symbol plus at most 2 characters, then exactly a
    token symbol in the stock's entry. So a token named exactly like the stock ("TSLA") is a stock token only
    if the stock's entry lists a token with that very symbol, on any chain; on a mint the entry does not give
    for Solana, it is then `STOCK_TOKEN_NOT_LISTED`. If the entry lists none, the token gets neither the stock
    rules nor the expected-authority pass.
15. **No holder data.** **Decided 7 Dec:** a missing top-10 holder share needs the owner's OK
    (`Needs your OK: HOLDER_DATA_UNAVAILABLE`), not a block; some young tokens may have none yet. When the
    token info call fails as a whole, `DATA_UNAVAILABLE` still blocks, since the mint and freeze authorities
    and the honeypot flag are unknown then too.
16. **What the daily cap counts.** **Decided 7 Dec**, as proposed: the trades the gate allowed that day,
    whether or not the agent signed them. Checks that needed an OK are not counted, since the gate does not
    know if the owner gave it.

## 11. Risks

- **Key arrives late:** since the MVP, live mode runs without a key (DECISIONS D2), and the demo set was
  recorded live and keyless; a key raises the rate limit and reaches Coingecko's own API.
- **Jupiter keyless limit** (30 a minute): enough for a demo; `JUPITER_API_KEY` raises it.
- **Long-tail tokens trade rarely:** a price can be old. `PRICE_STALE` blocks instead of trusting it.
- **A crowded idea:** "price check for agent trades" is one of the track's own example ideas. What sets this
  one apart: holder and security checks, the tokenized-stock look-alike check, receipts anchored on devnet,
  one-line answers, and the same check as CLI, MCP tool and web page.

## 12. README drafts

These were the drafts; the README now has both sections, rewritten to what the MVP does (the keyless path,
GeckoTerminal, the coin entries, Pyth). The README is the reference.

### How Coingecko API is used

Coingecko API is where the gate learns what each side of a swap is worth and what market stands behind it.
For every check it reads:

- the onchain price, decimals, pool liquidity and time of the last trade of both mints, in one call
  (`/onchain/networks/solana/tokens/multi/{addresses}`);
- holder concentration and security flags of the token being bought (`/onchain/networks/solana/tokens/{address}/info`):
  the share held by the top ten wallets, mint and freeze authority, and the honeypot flag;
- for tokenized stocks, the stock tokens Coingecko lists with their Solana mints and market price (`/rwas/list`,
  `/rwas/{id}`), to catch a look-alike mint and a quote far from the stock token's market.

The worst-case output of the quote is valued with these prices. The gap between what goes in and what comes
out, with the liquidity, holder and security data, decides whether the trade is within the owner's limits.
Every figure shown carries its endpoint and fetch time, and every output carries "Powered by Coingecko API".
All calls are read-only, cached briefly and kept under the plan's rate limit.

### How Solana is used

- The swap being checked is a Solana swap. Its mints, its quote and the prices are Solana mainnet data, read
  only.
- Every check is written to a hash-linked receipt journal. The journal's latest root is anchored on Solana
  devnet in a Memo program transaction, so anyone can see that the record of decisions was not rewritten
  afterwards. The anchor key is a throwaway devnet key read from an env var. Before it signs, the gate asks the
  node for its genesis hash and refuses anything but devnet.
- The gate never signs a swap and moves no funds.

### What was built from 1 Dec

Everything in this repository is new work, started on 6 Dec 2026, during the build window. It is a standalone
project, not a feature of Claw Guard Perps. Some Solana plumbing and tooling is reused from the public MIT
repository `claw-guard-perps-public`; `PROVENANCE.md` lists each reused file.

## 13. How the plan meets the judging criteria

| Criterion | Where |
| --- | --- |
| Usefulness | sections 1 and 2: an agent owner's limits, enforced before the signature |
| Coingecko data at work | sections 4 to 6: every rule reads Coingecko data, credited where shown |
| Execution | section 8 and the MVP: runs from the README with fixtures and no key, or live with a key |
| Solana integration | sections 5.3 and 7: Solana swaps, devnet Memo anchor behind a genesis-hash check |
| Design and demo | three one-line answers; the demo story below |

Demo story (3 minutes, for the final milestone):

1. An agent wants to swap 50 USDC for a token called "TSLAx" whose mint is not the one Coingecko lists:
   `Blocked by your rule: STOCK_TOKEN_NOT_LISTED`.
2. The same swap with the listed mint, at a fair quote: `Allowed: within your limits`, with the figures and
   their sources.
3. A thin, concentrated new token: `Blocked by your rule: LIQUIDITY_TOO_THIN, HOLDERS_TOO_CONCENTRATED`.
4. A large trade: `Needs your OK: TRADE_SIZE_ABOVE_OK`.
5. The receipts: the chain verifies, its root is anchored on devnet, and the transaction opens in the
   explorer.
