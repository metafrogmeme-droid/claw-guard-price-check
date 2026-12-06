# Claw Guard Price Check: plan

Status: M0, plan and scaffold. Written 6 Dec 2026 for the draft PR "M0 plan and scaffold for Claw Guard Price
Check".

- Event: Long Tail (Coingecko x Superteam), **AI Agents** track. Build window 1 to 15 Dec 2026.
- Submission due: Tue 15 Dec 2026, 23:59:59 UTC (Wed 16 Dec, 00:59:59 CET). Results on 22 Dec.
- This is a **new, standalone project**, started on 6 Dec 2026. It is not a feature of Claw Guard Perps and
  does not depend on it. Some Solana plumbing and tooling is reused from the public MIT repository
  `claw-guard-perps-public`, with attribution (see `PROVENANCE.md`).

### What this plan is based on

The brief for this PR names three rule documents: `FEASIBILITY.md` section 3, `lt-agents.md` and
`lt-trading.md` (context only). They were **not in the workspace** when this plan was written, so the plan
follows the brief given for this PR and the official track listing on Superteam Earn (read on 6 Dec 2026).
Checking the plan against those three files is open question Q1.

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
- **Keys from env vars only**, never committed: `COINGECKO_API_KEY`, `JUPITER_API_KEY`,
  `SOLANA_ANCHOR_SECRET_KEY`. `.env.example` lists names only. gitleaks runs in the pre-commit hook and in CI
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

| Path | Role | State after M0 |
| --- | --- | --- |
| `src/check/wording.ts` | the three lines, code joining, blocking-wins rule | done, tested |
| `src/check/codes.ts` | rule code catalogue (block and hold) | catalogue only; rules in M1 |
| `src/sourced.ts` | `Sourced<T>`: a value with its provider, endpoint, fetch time, mode and credit | done, tested |
| `src/fixtures/` | fixture envelope format and checks | done, tested |
| `src/coingecko/` | `CoingeckoSource` interface, HTTP client (key in header, TTL cache, rate limiter, 429 handling), parsers, fixture source, credit line | done, tested against fixtures |
| `src/quote/` | `QuoteSource` interface, Jupiter client, parser, fixture source | done, tested against fixtures |
| `src/receipts/` | canonical JSON, sha256 hash chain, append-only JSONL journal, chain check | done, tested |
| `src/chain/solana/` | base58, message codec, RPC, genesis check, signer, Memo message, anchor guard and sender | done, tested with fakes; no live anchor yet |
| `src/cli/`, `src/mcp/`, `src/web/` | entry points | stubs whose contracts are tested; they never print a check line yet |

Main interfaces (simplified; the code is the reference):

```ts
interface QuoteSource {
  quote(request: QuoteRequest): Promise<Sourced<SwapQuote>>;
}
interface CoingeckoSource {
  tokens(network: 'solana', addresses: readonly string[]): Promise<Sourced<TokenMarket[]>>;
  tokenInfo(network: 'solana', address: string): Promise<Sourced<TokenInfo>>;
  rwa(id: string): Promise<Sourced<RwaAsset>>;
}
interface Sourced<T> {
  value: T;
  provenance: { provider; endpoint; fetchedAt; mode: 'live' | 'cache' | 'fixture'; fixture? };
  credit?: { text: 'Powered by Coingecko API'; url: 'https://www.coingecko.com/en/api' };
}
```

### Check pipeline (M1)

1. Read the request. Mints must be 32-byte base58 keys, the amount a positive whole number of raw units.
   Otherwise `REQUEST_MALFORMED`.
2. If the owner's pause switch is on: `PAUSED`.
3. Get the quote: the caller's own quote when given (the quote the agent is about to sign), otherwise a fresh
   Jupiter quote. No quote: `QUOTE_UNAVAILABLE`. Older than the limit: `QUOTE_STALE`. Mints or amount differ
   from the request: `QUOTE_MISMATCH`.
4. One Coingecko call for both mints (`tokens/multi`): price, decimals, liquidity, last trade time, top pools.
   No price: `PRICE_UNKNOWN`. Last trade older than the limit: `PRICE_STALE`.
5. Value both sides with Coingecko prices, using the **worst case** the agent would accept
   (`otherAmountThreshold`, the minimum out after slippage):
   `gap = (amountIn x priceIn - minOut x priceOut) / (amountIn x priceIn)`. Above the hold limit:
   `PRICE_GAP_ABOVE_OK`. Above the block limit: `PRICE_GAP_TOO_WIDE`. The USD values Jupiter puts in its own
   answer are never used: the trade is valued with Coingecko prices only.
6. Liquidity of the token being bought: `LIQUIDITY_BELOW_OK` or `LIQUIDITY_TOO_THIN`.
7. Token info for the token being bought (one call): top-10 holder share (`HOLDERS_ABOVE_OK`,
   `HOLDERS_TOO_CONCENTRATED`), mint and freeze authority (`MINT_AUTHORITY_LIVE`, `FREEZE_AUTHORITY_LIVE`, unless
   the mint is on the owner's list of mints where a live authority is expected, such as USDC), honeypot flag
   (`HONEYPOT_FLAGGED`), no answer on the authorities (`SECURITY_UNKNOWN`). A top pool younger than the limit:
   `NEW_TOKEN`.
8. Tokenized stocks: when the token's symbol is the symbol of a stock token Coingecko lists, the mint must be
   one Coingecko lists for it on Solana, or `STOCK_TOKEN_NOT_LISTED`. For a listed one, the quote's price is
   compared with Coingecko's market price for the stock token: `STOCK_PRICE_GAP_TOO_WIDE`.
9. Size: the trade's value at Coingecko prices against the owner's caps (`TRADE_SIZE_ABOVE_OK`,
   `TRADE_SIZE_CAP`), and the day's total from the journal (`DAILY_SIZE_CAP`). An allowlist, when set:
   `TOKEN_NOT_ALLOWED`.
10. Any data call that fails, after the cache: `DATA_UNAVAILABLE`.
11. Outcome: any block code gives `Blocked by your rule: ...`; else any hold code gives
    `Needs your OK: ...`; else `Allowed: within your limits`. Then the receipt is appended.

## 5. Data sources

### 5.1 Coingecko API (REST first)

**Roots and keys** (checked 6 Dec):

| Plan | Root URL | Key header |
| --- | --- | --- |
| Demo (free) | `https://api.coingecko.com/api/v3` | `x-cg-demo-api-key` |
| Paid, including the hackathon Analyst plan | `https://pro-api.coingecko.com/api/v3` | `x-cg-pro-api-key` |

`COINGECKO_API_PLAN` (`demo` or `pro`, empty means `demo`) picks the root; `COINGECKO_API_KEY` holds the key.
The key goes in the header only, never in a URL (the docs also allow a query string; it is not used, so keys
cannot leak into logs), and it is never logged or written to a receipt or fixture. A key for the wrong root
gives Coingecko errors 10010 or 10011, which the client reports in plain words.

Without a key the onchain endpoints answer 401, and a keyless `/ping` from this workspace answered 429 because
keyless limits are per shared IP (checked 6 Dec). Live Coingecko data therefore needs a key. Until the key
arrives, the client is tested against Coingecko's own documented examples (5.4).

**Endpoints** (all on the Demo plan unless marked):

| Need | Endpoint | Feeds | Cache |
| --- | --- | --- | --- |
| price, decimals, liquidity, last trade and top pools of both mints, in one call | `GET /onchain/networks/solana/tokens/multi/{in},{out}?include=top_pools` | price gap, `PRICE_UNKNOWN`, `PRICE_STALE`, `LIQUIDITY_*`, `NEW_TOKEN`, size in USD | 30 s |
| holders and security flags of the token being bought | `GET /onchain/networks/solana/tokens/{address}/info` | `HOLDERS_*`, `MINT_AUTHORITY_LIVE`, `FREEZE_AUTHORITY_LIVE`, `HONEYPOT_FLAGGED`, `SECURITY_UNKNOWN` | 10 min |
| which real-world assets are stocks | `GET /rwas/list?asset_type=stock` | stock check | 6 h |
| a stock token's Solana mints and market price | `GET /rwas/{id}?tokens=true&tokenized_market_data=true` | `STOCK_TOKEN_NOT_LISTED`, `STOCK_PRICE_GAP_TOO_WIDE` | 6 h for mints, 60 s for price |
| named top holders (paid plans) | `GET /onchain/networks/solana/tokens/{address}/top_holders` | detail for `HOLDERS_*` | 10 min |

Solana's network id is `solana`. Prices and reserves arrive as decimal strings and are kept as strings until
the rule maths, which uses exact decimal arithmetic on raw units (no floating point for money).

**Rate limits** (checked 6 Dec): Demo 100 calls a minute; the Analyst key 500 calls a minute and 500,000 calls,
until 31 Dec. Every request counts, 4xx and 5xx included. The client keeps a sliding one-minute window below
the plan's limit (default 90 for Demo, 450 for paid) and does not send when the window is full. On a 429 it
reads `retry-after` and does not retry in a loop: the check answers `DATA_UNAVAILABLE`, and a later check can
try again once the wait is over. A cold check costs 2 calls (3 or 4 for a stock token); a warm one can cost
none.

**Caching:** in memory, keyed by path and query, with the TTLs above. A cached answer keeps its first fetch
time and is labelled `cache`. Staleness rules read the data's own timestamps (`last_trade_timestamp`), never
the cache time.

**Credit:** every output that shows Coingecko data carries the line **"Powered by Coingecko API"** linked to
`https://www.coingecko.com/en/api`, placed right next to the figures, as the Coingecko attribution guide asks
(that line is one of the texts the guide lists for both market and onchain data). CLI: a line under the
figures. MCP: a `credit` field and the same line in the text. Web page: under the figures table. Receipts:
each Coingecko figure keeps its credit. Jupiter and Solana data are never credited to Coingecko, and nothing
suggests a partnership or an endorsement.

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
every output says "fixture, recorded <date>". A recorded quote is never shown as a live one. In M1 the caller
can also pass the exact quote the agent is about to sign; that is the most useful mode for an agent, and the
quote is labelled "from the caller".

### 5.3 Solana

- Devnet RPC from `SOLANA_RPC_URL` (default `https://api.devnet.solana.com`): `getGenesisHash`,
  `getLatestBlockhash`, `sendTransaction`, `getSignatureStatuses`, `getBalance` (to explain a missing airdrop),
  and `simulateTransaction` before the live anchor in the MVP.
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
  the key arrives. Its figures are the reference's examples, not market data from the recording date, and
  anything built on them says so. In M1 they are re-recorded live with the key.
- `scripts/record-fixtures.ts` (`pnpm fixtures:record`) writes them. It sends keys in headers only and never
  writes a header, a key or a URL with a key into a fixture.
- Tests load fixtures through a fake `fetch`. The global `fetch` rejects in tests, so CI needs no key and no
  network.

## 6. Rule catalogue (draft; implemented in M1)

Limits are the owner's and live in a policy file whose hash goes into every receipt. The numbers are
proposals for the owner to confirm (Q3).

| Code | Kind | Data | Proposed default |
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
| `MINT_AUTHORITY_LIVE` | block | token info `mint_authority` | live, unless the mint is on the owner's list |
| `FREEZE_AUTHORITY_LIVE` | block | token info `freeze_authority` | live, unless the mint is on the owner's list |
| `HONEYPOT_FLAGGED` | block | token info `is_honeypot` | flagged |
| `SECURITY_UNKNOWN` | hold | token info | no answer on mint or freeze authority |
| `NEW_TOKEN` | hold | top pool `pool_created_at` | younger than 24 h |
| `STOCK_TOKEN_NOT_LISTED` | block | `/rwas` tokens and platforms | ticker of a listed stock token on another mint |
| `STOCK_PRICE_GAP_TOO_WIDE` | block | `/rwas/{id}` market price | gap above 2 % |
| `TRADE_SIZE_ABOVE_OK` | hold | value at Coingecko prices | above $250 |
| `TRADE_SIZE_CAP` | block | same | above $1,000 |
| `DAILY_SIZE_CAP` | block | journal, today (UTC) | above $5,000 |
| `TOKEN_NOT_ALLOWED` | block | owner's allowlist | only when a list is set |
| `DATA_UNAVAILABLE` | block | any source | a call failed |

Every rule gets two tests in M1: one fixture that triggers it and one that does not.

## 7. Receipts and the devnet anchor

- **Receipt**: `{ v: 1, seq, ts, kind, prevHash, policyHash, data, hash }`. `kind` is `check` or `anchor`.
  `hash` is sha256 (hex) of the canonical JSON of every other field. The first receipt's `prevHash` is 64 zeros.
- **Canonical JSON**: object keys sorted, no whitespace, bigints as decimal strings, `undefined` fields left
  out; `NaN` and infinities are refused.
- **Journal**: JSON Lines, append only (`runs/receipts.jsonl` by default, which git ignores; set with
  `PRICE_CHECK_JOURNAL`). Appends are queued, so concurrent checks never fork the chain. The chain check
  verifies version, sequence, the link to the previous hash and every hash, and names the first receipt that
  fails.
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

All three call the same check. Contracts (the M0 stubs already meet the parts marked "M0"):

**CLI** (`pnpm cli ...`, later the `claw-guard-price-check` binary):

- `check --in <mint> --out <mint> --amount <raw> [--slippage-bps N] [--policy FILE] [--fixtures] [--json]`
  prints the line first, then the figures with sources, the Coingecko credit and the receipt id.
- Exit codes: 0 Allowed, 10 Needs your OK, 20 Blocked, 2 usage error, 1 unexpected error (an agent must treat
  1 as "not allowed"). M0: `check` answers exit 69 "not built yet" and prints none of the three lines.
- `anchor` (MVP) anchors the journal head on devnet; `verify` (MVP) checks the journal chain.
- `--help` lists the commands (M0).

**MCP tool** `price_check` (MVP: stdio server with the MCP TypeScript SDK, MIT licence):

- Input: `inputMint`, `outputMint`, `amount` (raw units, as a string), optional `slippageBps`, optional `quote`
  (the caller's quote).
- Output: text content with the line, figures and credit; structured content with `line`, `outcome`,
  `codes`, `figures`, `receipt` and `credit`.
- M0: the descriptor and input schema exist; the handler answers `isError: true` "not built yet" and never a
  check line.

**Web page** (MVP: `node:http`, no framework, run locally; no deploy in this PR):

- A form (input mint, output mint, amount); the line in large type; the figures table with sources and times;
  the Coingecko credit under the figures; the receipt id and, once anchored, a link to the devnet transaction
  on the Solana explorer.
- M0: `GET /` serves the page with a "not built yet" note; `POST /check` answers 501; anything else 404.

## 9. Milestones

| Milestone | When | Delivers | Done when |
| --- | --- | --- | --- |
| **M0** plan and scaffold (this PR) | Mon 7 Dec, 14:00 CET | this plan; tooling and CI; the three lines; receipt hash chain and journal; devnet-only anchor sender tested with fakes; Coingecko and Jupiter clients behind interfaces with fixtures; stub entry points | CI green on the draft PR |
| **M1** core with fixtures | Wed 9 Dec | policy schema and defaults; every rule in section 6 with its two tests; check pipeline end to end on fixtures; caller-supplied quote; live Coingecko recordings with the key; stock-token mapping | each code has a fixture that triggers it and one that does not |
| **MVP**: CLI, MCP tool, devnet anchor (draft PR) | Fri 11 Dec, 18:00 CET | working `check`, `anchor` and `verify` commands; MCP stdio server; local web page; one real devnet anchor from a throwaway key; README run steps | a judge can run it from the README: fixture mode with no key, live mode with a key |
| **Final** docs | Sun 13 Dec | final README; two to four screenshots or GIFs; 3-minute video script; draft answers for the submission form | ready for the owner's review |

Mon 14 and Tue 15 Dec are buffer. Merging, deploying, making the repository public, recording the video and
submitting are the owner's steps, not part of any of these PRs.

## 10. Open questions

1. **Rule documents.** `FEASIBILITY.md` section 3, `lt-agents.md` and `lt-trading.md` were not in the
   workspace. Please check this plan against them, or add them to the workspace.
2. **Coingecko key.** Claim the complimentary Analyst key through the access form; the form closes on Sat
   12 Dec, 23:59 UTC. M1 (Wed 9 Dec) needs it for live recordings, so it is best claimed by Tue 8 Dec. It is a
   paid-plan key, so `COINGECKO_API_PLAN` is set to `pro`.
3. **Policy defaults.** Confirm or change the proposed numbers in section 6.
4. **Expected live authorities.** Stablecoins and tokenized stocks keep a mint and freeze authority by design.
   Default list: USDC, USDT and the Solana mints Coingecko lists for stock tokens?
5. **Stock reference price.** `tokenized_market_data.current_price` is the market price of the stock tokens,
   not the exchange price of the stock. Is that the reference we want? How should weekends and closed markets
   count?
6. **Which quote to check.** Plan: the caller's quote when given (the one the agent will sign), else a fresh
   Jupiter quote. Agreed?
7. **Third-party names.** Token names and symbols come from outside and can contain any word. The gate shows
   them as quoted data next to the mint, and the three lines contain only codes. Fixtures are covered by
   copy-lint, so fixture tokens are picked to pass it. Agreed?
8. **Licence and visibility.** The repository is BSL 1.1 and private; the submission needs a public
   repository. That is the owner's decision.
9. **Local test validator.** Refused today. Add an explicit opt-in that still refuses mainnet and testnet?
10. **Receipt signatures.** Sign each receipt with the anchor key, or rely on the devnet anchor of the root?
11. **Live app link.** The submission asks for a live app or demo link (or the repo for an agent). Where should
    the web page run, if anywhere?
12. **Submission details.** One-line pitch and the team's X handles for the form.
13. **Holder detail.** `top_holders` (named wallets) is a paid-plan endpoint. Check what the Analyst key
    includes once it arrives.

## 11. Risks

- **Key arrives late:** M1 rules would run on documented examples only, and the demo needs live data. Claim
  the key early (Q2).
- **Jupiter keyless limit** (30 a minute): enough for a demo; `JUPITER_API_KEY` raises it.
- **Long-tail tokens trade rarely:** a price can be old. `PRICE_STALE` blocks instead of trusting it.
- **A crowded idea:** "price check for agent trades" is one of the track's own example ideas. What sets this
  one apart: holder and security checks, the tokenized-stock look-alike check, receipts anchored on devnet,
  one-line answers, and the same check as CLI, MCP tool and web page.

## 12. README drafts

These sections go into the README in the final milestone, updated to what was built.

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
