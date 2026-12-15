#!/usr/bin/env bash
# gitleaks self-test: plant fake secrets in a temp dir and require .gitleaks.toml to catch each one,
# and require clean files to pass. Fake values are generated at run time, so none live in the repo.
# Adapted from claw-guard-perps-public (MIT, Copyright (c) 2026 Patrick Baur (RUNECLAW)). See PROVENANCE.md.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CONFIG="$ROOT/.gitleaks.toml"
GITLEAKS="${GITLEAKS:-gitleaks}"
command -v "$GITLEAKS" >/dev/null || { echo "gitleaks-selftest: gitleaks not found (set GITLEAKS=...)" >&2; exit 2; }

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

hex64() { od -An -N32 -tx1 /dev/urandom | tr -d ' \n'; }
# N random byte values as a comma-separated list, N random base58 characters, N random letters and digits.
bytes() { od -An -N"$1" -tu1 -v /dev/urandom | tr -s ' \n' ',' | sed 's/^,//; s/,$//'; }
b58() { head -c 800 /dev/urandom | base64 -w0 | tr -dc '1-9A-HJ-NP-Za-km-z' | cut -c1-"$1"; }
alnum() { head -c 800 /dev/urandom | base64 -w0 | tr -dc 'A-Za-z0-9' | cut -c1-"$1"; }

fail=0
# expect <want-exit> <name> <content> [<file path inside the case directory>]
# @B58@ in the content stands for a random base58 value of 44 characters, for the cases that lean on gitleaks'
# default rule for a generic key. That rule lets a value through when it happens to hold a word of its stopword
# list (a random value once held "ldap"), so a case that must be caught tries a fresh value, up to 5 times. A
# rule or an allowlist that is broken still fails every time.
expect() {
  local want="$1" name="$2" content="$3" file="${4:-file.txt}" got=0 tries=1 try
  if [[ "$want" == 1 && "$content" == *@B58@* ]]; then tries=5; fi
  mkdir -p "$(dirname "$WORK/$name/$file")"
  for ((try = 1; try <= tries; try++)); do
    got=0
    printf '%s\n' "${content//@B58@/$(b58 44)}" >"$WORK/$name/$file"
    "$GITLEAKS" dir --no-banner --log-level error --redact --config "$CONFIG" "$WORK/$name" >/dev/null 2>&1 || got=$?
    if [[ "$got" == "$want" ]]; then break; fi
  done
  if [[ "$got" == "$want" ]]; then
    echo "ok   $name (exit $got)"
  else
    echo "FAIL $name: want exit $want, got $got" >&2
    fail=1
  fi
}

# Secrets that must be caught.
expect 1 anchor-keypair-array   "SOLANA_ANCHOR_SECRET_KEY=[$(bytes 64)]"
expect 1 anchor-keypair-bare    "[$(bytes 64)]"
expect 1 anchor-key-base58      "SOLANA_ANCHOR_SECRET_KEY=$(b58 88)"
expect 1 anchor-seed-hex        "ANCHOR_SEED_KEY=$(hex64)"
expect 1 coingecko-key-env      "COINGECKO_API_KEY=CG-$(alnum 24)"
expect 1 coingecko-demo-key-env "COINGECKO_DEMO_API_KEY=CG-$(alnum 24)"
expect 1 coingecko-pro-key-env  "COINGECKO_PRO_API_KEY=CG-$(alnum 24)"
expect 1 coingecko-demo-key-any "COINGECKO_DEMO_API_KEY=$(alnum 27)"
expect 1 coingecko-demo-header  "x-cg-demo-api-key: CG-$(alnum 24)"
expect 1 coingecko-key-json     "{\"cg\": \"CG-$(alnum 24)\"}"
expect 1 coingecko-key-header   "x-cg-pro-api-key: CG-$(alnum 24)"
expect 1 jupiter-key-env        "JUPITER_API_KEY=jup_$(alnum 32)"
expect 1 jupiter-key-in-code    "const k = 'jup_$(alnum 32)';"
# The ammKey allowlist is narrow: another field, a key by its prefix, or the same field outside the Jupiter
# fixtures is still caught.
expect 1 fixture-api-key-field  "{\"apiKey\": \"@B58@\"}" fixtures/jupiter/order.json
expect 1 fixture-jupiter-key    "{\"ammKey\": \"jup_$(alnum 32)\"}" fixtures/jupiter/order.json
expect 1 amm-key-outside        "{\"ammKey\": \"@B58@\"}" src/quote/order.json
expect 1 amm-key-other-demo     "{\"ammKey\": \"@B58@\"}" fixtures/demo/geckoterminal/order.json
expect 1 demo-api-key-field     "{\"apiKey\": \"@B58@\"}" fixtures/demo/jupiter/order.json

# Things that look alike and must pass.
expect 0 clean-example          "$(cat "$ROOT/.env.example")"
expect 0 receipt-hash           "{\"hash\":\"$(hex64)\",\"prevHash\":\"$(hex64)\"}"
expect 0 anchored-root-memo     "cgpc1 seq=7 root=$(hex64)"
expect 0 solana-pubkey-array    "[$(bytes 32)]"
expect 0 solana-address         "SOLANA_ANCHOR_ADDRESS=$(b58 44)"
expect 0 solana-signature       "| anchor | $(b58 88) |"
expect 0 env-names-in-code      "const key = env['COINGECKO_API_KEY'] ?? env['JUPITER_API_KEY'];"
expect 0 env-names-demo-pro     "const key = env['COINGECKO_DEMO_API_KEY'] ?? env['COINGECKO_PRO_API_KEY'];"
expect 0 env-export-placeholder 'export COINGECKO_DEMO_API_KEY="<your Demo API key>"'
expect 0 jupiter-pool-address   "{\"swapInfo\": {\"ammKey\": \"$(b58 44)\", \"label\": \"Whirlpool\"}}" fixtures/jupiter/order.json
expect 0 demo-pool-address      "{\"swapInfo\": {\"ammKey\": \"$(b58 44)\", \"label\": \"Whirlpool\"}}" fixtures/demo/jupiter/order.json

if [[ "$fail" != 0 ]]; then echo "gitleaks-selftest: FAILED" >&2; exit 1; fi
echo "gitleaks-selftest: all cases passed"
