#!/usr/bin/env bash
# Fresh local database with launch data + synthetic fixtures, then mock IdP + Worker. Local only.
set -euo pipefail
cd "$(dirname "$0")/.."
export WRANGLER_SEND_METRICS=false
STATE=.wrangler/e2e-state
rm -rf "$STATE"
[ -f .dev.vars ] || cp .dev.vars.example .dev.vars
node scripts/build-web.mjs >/dev/null
npx wrangler d1 migrations apply DB --local --persist-to "$STATE" >/dev/null
node scripts/gen-fixtures.mjs > fixtures/synthetic.sql
npx wrangler d1 execute DB --local --persist-to "$STATE" --file fixtures/synthetic.sql >/dev/null
node tools/mock-idp.mjs &
IDP=$!
trap 'kill $IDP 2>/dev/null' EXIT
npx wrangler dev --port 8787 --ip 127.0.0.1 --persist-to "$STATE"
