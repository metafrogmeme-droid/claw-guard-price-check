# Claw Guard Price Check

Before a Solana agent signs a swap, this gate compares the swap quote with Coingecko data (onchain token price,
pool liquidity, holder concentration and security flags, and the tokenized-stock market where relevant) and
answers with exactly one of three lines:

- `Allowed: within your limits`
- `Needs your OK: <CODES>`
- `Blocked by your rule: <CODES>`

Every answer is written to a hash-linked receipt journal, and the journal's latest root is anchored on Solana
devnet with the Memo program. It ships as a CLI, an MCP tool and a small web page.

An entry for the Long Tail (Coingecko x Superteam) hackathon, AI Agents track. It is a new, standalone
project, started on 6 Dec 2026, and not a feature of Claw Guard Perps.

## Status

**M1: core with fixtures.** The plan, with the architecture, data sources, rule catalogue, milestones and open
questions, is in [docs/PLAN.md](docs/PLAN.md).

Built and tested so far:

- M0: the three lines, the receipt hash chain and journal, the devnet-only anchor sender (tested with fakes;
  no live anchor yet), and the Coingecko and Jupiter clients behind interfaces (tested against recorded
  fixtures).
- M1: the check pipeline end to end (`src/check/pipeline.ts`), every rule of the catalogue with a case that
  raises it and one that does not, the owner's policy file (`docs/policy.example.json`), exact decimal
  arithmetic for money, the caller's own quote, the tokenized-stock check, and a daily cap that holds under
  concurrent checks. Live Coingecko recordings wait for the API key; until then the Coingecko side is tested
  on made-up test answers and on Coingecko's documented examples, each labelled as what it is.
- The owner's decisions of 7 Dec: the conservative default limits stand; a missing top-10 holder share needs
  your OK (`HOLDER_DATA_UNAVAILABLE`) instead of blocking; a live mint or freeze authority passes only for
  USDC, USDT and listed stock-token mints, by mint address; and tests run with stub keys.

The CLI, the MCP tool and the web page are still stubs: their contracts are tested, and they never print a
check line yet. They run the check from the MVP.

## Setup

Needs Node 22.13 or newer and pnpm 10.

```bash
pnpm install
```

```bash
pnpm test
```

The tests need no key and no network. They run on the recorded answers in `fixtures/`, and every fixture says
where it came from and whether it is a live recording or an example from a provider's API reference.

Configuration is by env vars only. `.env.example` lists the names; keep the values outside the repository and
never commit them.

| Variable | Use |
| --- | --- |
| `COINGECKO_API_KEY` | Coingecko API key, sent in a request header only |
| `COINGECKO_API_PLAN` | `demo` or `pro` (the hackathon Analyst key is `pro`); empty means `demo` |
| `JUPITER_API_KEY` | optional Jupiter key; empty means keyless quotes |
| `SOLANA_RPC_URL` | devnet RPC for the anchor; its genesis hash is checked, never its URL |
| `SOLANA_ANCHOR_SECRET_KEY` | throwaway devnet key that signs the Memo anchor and nothing else |
| `PRICE_CHECK_FIXTURES` | `1` to answer from recorded fixtures; every output is then labelled |
| `PRICE_CHECK_JOURNAL` | path of the receipt journal; default `runs/receipts.jsonl` |

## What it never does

- Sign or send a swap, or move funds. It answers; the agent or its owner decides.
- Sign anything on mainnet. Mainnet is read for price data only, and the one transaction it signs, the Memo
  anchor, is refused on any node whose genesis hash is not devnet's.
- Read a key from anywhere but an env var.

## Checks

`pnpm run format:check`, `lint`, `typecheck`, `coverage`, `copy-lint` and `license-check` run in CI with a
dependency audit and gitleaks (a self-test of the project rules, then the whole history). The pre-commit hook
runs gitleaks and copy-lint. Tests use no network, and every key they see is a stub, whatever the shell holds.

## Data credit

Prices and onchain data: [Powered by Coingecko API](https://www.coingecko.com/en/api). Swap quotes: Jupiter
Swap API. Data from other providers is never credited to Coingecko.

## Provenance and licence

Business Source License 1.1, see `LICENSE`.

Some Solana plumbing and tooling is reused from the public repository
[claw-guard-perps-public](https://github.com/metafrogmeme-droid/claw-guard-perps-public) under its MIT licence.
[PROVENANCE.md](PROVENANCE.md) lists each reused file and carries the MIT notice.
