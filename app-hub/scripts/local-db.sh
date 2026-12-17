#!/usr/bin/env bash
# Local only: applies App Hub migrations and seeds the local identity stand-in with synthetic accounts.
# Pass a state directory as $1 to keep it apart from your everyday local data (the end-to-end tests do).
set -euo pipefail
cd "$(dirname "$0")/.."
export WRANGLER_SEND_METRICS=false
PERSIST=()
if [ -n "${1:-}" ]; then PERSIST=(--persist-to "$1"); fi
npx wrangler d1 migrations apply HUB_DB --local "${PERSIST[@]}" >/dev/null
npx wrangler d1 migrations apply IDENTITY_DB --local "${PERSIST[@]}" >/dev/null
node scripts/seed-identity.mjs
npx wrangler d1 execute IDENTITY_DB --local "${PERSIST[@]}" --file identity-dev/seed.local.sql >/dev/null
