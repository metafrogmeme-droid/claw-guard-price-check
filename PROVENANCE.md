# Provenance and third-party notices

Claw Guard Price Check is a new, standalone project, started on 6 December 2026 for the Long Tail
(Coingecko x Superteam) hackathon, AI Agents track. It is not a feature of Claw Guard Perps and does not
depend on it.

## Code reused under the MIT licence

Some files are ported or adapted from one public repository:

- Source: https://github.com/metafrogmeme-droid/claw-guard-perps-public
- Commit: `41326122598163be8284ed5c2b9ea05c496f71f3`
- Licence: MIT, Copyright (c) 2026 Patrick Baur (RUNECLAW). The full text is at the end of this file.

Each reused file names its source in a header comment. Nothing is copied from any other Claw Guard repository,
private or public.

| File here | Source file | Change |
| --- | --- | --- |
| `scripts/copy-lint.mjs` | `scripts/copy-lint.mjs` | wording of two messages |
| `scripts/copy-lint.test.mjs` | `scripts/copy-lint.test.mjs` | none |
| `.githooks/pre-commit` | `.githooks/pre-commit` | none |
| `test-setup/no-network.ts` | `test-setup/no-network.ts` | none |
| `.gitleaks.toml` | `.gitleaks.toml` | rules rewritten for a Solana key and Coingecko and Jupiter API keys |
| `scripts/gitleaks-selftest.sh` | `scripts/gitleaks-selftest.sh` | cases rewritten for those rules |
| `.github/workflows/ci.yml` | `.github/workflows/ci.yml` | licence check added; Semgrep and Foundry jobs left out |
| `tsconfig.json`, `eslint.config.js`, `vitest.config.ts`, `.prettierrc.json`, `.prettierignore`, `.nvmrc` | same names | paths and coverage exclusions |
| `src/chain/solana/base58.ts` | `src/chain/solana/base58.ts` | none |
| `src/chain/solana/bytes.ts` | `src/chain/solana/bytes.ts` | trimmed to what the message codec uses |
| `src/chain/solana/message.ts` | `src/chain/solana/message.ts` | comments |
| `src/chain/solana/network.ts` | `src/chain/solana/network.ts` | comments and error wording; testnet hash exported |
| `src/chain/solana/rpc.ts` | `src/chain/solana/rpc.ts` | trimmed to the calls the anchor needs |
| `src/chain/solana/signer.ts` | `src/chain/solana/signer.ts` | interface renamed to `AnchorSigner` |
| `test/fixtures/solana/wire.ts` | `test/fixtures/solana/wire.ts` | trimmed to the message builder |
| `test/solana-base58.test.ts`, `test/solana-bytes.test.ts`, `test/solana-message.test.ts`, `test/solana-signer.test.ts`, `test/solana-rpc.test.ts`, `test/solana-network.test.ts` | `test/solana-core.test.ts`, `test/solana-network.test.ts`, `test/solana-txguard.test.ts`, `test/solana-txguard-refusals.test.ts`, `test/solana-simulation-send.test.ts` | split by module; cases for code that was not ported are left out |
| `src/chain/solana/anchor-guard.ts` | `src/chain/solana/txguard.ts` | adapted: the five codes it needs, one reason per code, catalogue order, never throws; the checks are rewritten for one Memo instruction |
| `src/chain/solana/anchor.ts` | `src/chain/solana/sender.ts` | adapted: the order of checks and the rule that nothing throws once a signature exists; flag, simulation and owner prompt left out |
| `test/anchor.test.ts` | `test/fixtures/solana/rpc.ts`, `test/solana-send-failure.test.ts` | adapted: the in-memory node and the cases where nothing is signed off devnet, for the Memo anchor |
| `test/receipts.test.ts` | `test/receipts.test.ts` | adapted: sha256 in place of keccak256, no per-receipt signature |
| `src/receipts/canonical.ts` | `src/gate/policy.ts` (`canonicalJson`) | adapted: refuses non-finite numbers, cycles and values that are not plain data |
| `src/receipts/receipt.ts` | `src/receipts/receipt.ts` | adapted: sha256 in place of keccak256, ISO times, no per-receipt signature |
| `src/receipts/journal.ts` | `src/receipts/journal.ts` | adapted: the chain is verified on open, lines are canonical JSON, receipts are not signed |

The Semgrep job is left out because the Semgrep command-line tool is LGPL-2.1, and this project uses no GPL,
AGPL or LGPL code. The Foundry job checked Solidity contracts, and this project has none.

New in this repository: `scripts/license-check.mjs` and its test.

## Coingecko client

The Coingecko client is new code, written from the public Coingecko API documentation. As the project rules
require, the client pattern of the earlier `001` project is used as a concept only; none of its code is here.

## Data

- Coingecko API data is credited wherever it is shown, with a "Powered by Coingecko API" line that links to
  https://www.coingecko.com/en/api, as the Coingecko attribution guide asks. Data from any other provider is
  never credited to Coingecko.
- Coingecko's onchain data read without a key from GeckoTerminal's public API is credited "On-chain data
  provided by GeckoTerminal", linked to https://www.geckoterminal.com.
- Swap quotes come from the Jupiter Swap API and are labelled as Jupiter quotes.
- Stock reference prices come from Pyth Network's Hermes service and are credited to Pyth.
- Recorded fixtures in `fixtures/` say where each answer came from and whether it is a live recording or an
  example taken from the provider's public API reference.

## Dependencies

One runtime dependency: `@modelcontextprotocol/sdk` 1.32.2 (MIT), the official MCP TypeScript SDK, for the
stdio server. Only its server, its stdio transport and its request schemas are used; its HTTP transports are
not. Its own dependencies are under MIT, ISC or BSD licences. Everything else is a development dependency,
among them esbuild (MIT), which bundles the web page.
`scripts/license-check.mjs` runs in CI and fails on any installed package under a GPL, AGPL or LGPL licence,
or one that declares no licence.

## Brand assets

The RUNECLAW wordmark, rune mark and owl mascot in `web/assets/` are the RUNECLAW team's own brand files. They
are copied byte for byte from the house repositories, not redrawn, recoloured or resized, and
`test/web-brand.test.ts` checks each SHA-256.

| File here | Source | SHA-256 |
| --- | --- | --- |
| `web/assets/runeclaw-wordmark.png` | `metafrogmeme-droid/keylease`, `apps/web/public/runeclaw/runeclaw-wordmark.png` | `20d37add139ef19f7b7faaa9c97319385fc5c2208fedffeeb6dfc58ecdfc9630` |
| `web/assets/runeclaw-mark-64.png` | `metafrogmeme-droid/keylease`, `apps/web/public/runeclaw/runeclaw-mark-64.png` | `3d451f2cf24e34c587f947b58c69f5ba0d31360e29f45bcbc3058369ca817d55` |
| `web/assets/runeclaw-mark.png` | `metafrogmeme-droid/keylease`, `apps/web/public/runeclaw/runeclaw-mark.png` | `947e28e97f01cca7a6ee81fb324cd39677bf065abb4bc4118a819335c51c8ed4` |
| `web/assets/runeclaw_owl_round.webp` | `metafrogmeme-droid/001`, `app/public/mascot/runeclaw_owl_round.webp` | `a2547dc383bf308dc8250b07804581eace57b1c356a76c575b9fb6ffa8a0adc0` |

`web/style.css` is written for this page. Its colours, and the values of its backdrop, card and button
gradients, are the RUNECLAW design system's Theme A "Void" tokens, as KeyLease's `apps/web/app/rc-theme.css`
and `rc-tokens.css` give them (KeyLease is MIT, Copyright (c) 2026 Patrick Baur (RUNECLAW)).

## MIT licence of claw-guard-perps-public

```
MIT License

Copyright (c) 2026 Patrick Baur (RUNECLAW)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
