#!/usr/bin/env bash
# Arsela App Hub: one-command STAGING deploy (never production). Safe to run again.
# Needs a Cloudflare API token with Workers Scripts Edit and D1 Edit:
#   - in a Claude cloud session: saved as a network secret for api.cloudflare.com (a dummy value is used
#     here and the proxy supplies the real one), or
#   - on a computer: export CLOUDFLARE_API_TOKEN=... before running.
# It creates the App Hub's own D1 database if missing, writes its id into wrangler.jsonc, applies the
# App Hub migrations to that database only, and deploys. The Feedback Hub database (IDENTITY_DB) is
# bound read-only by the code and is never migrated or written by this script.
set -euo pipefail
cd "$(dirname "$0")/.."
export WRANGLER_SEND_METRICS=false
export CLOUDFLARE_API_TOKEN="${CLOUDFLARE_API_TOKEN:-proxy-supplied-token}"
API=https://api.cloudflare.com/client/v4
cf() { curl -sS -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" -H 'content-type: application/json' "$@"; }

ACCOUNT_ID="${CLOUDFLARE_ACCOUNT_ID:-15a07465da5c8e32bb9fb326e5336782}"
export CLOUDFLARE_ACCOUNT_ID="$ACCOUNT_ID"
echo "Account: $ACCOUNT_ID"

SUB=$(cf "$API/accounts/$ACCOUNT_ID/workers/subdomain" | node -e 'const j=JSON.parse(require("fs").readFileSync(0));console.log(j.result&&j.result.subdomain||"")')
[ -n "$SUB" ] || { echo "No workers.dev subdomain on this account."; exit 1; }
BASE="https://arsela-app-hub.$SUB.workers.dev"
echo "App Hub staging address: $BASE"

DB_ID=$(cf "$API/accounts/$ACCOUNT_ID/d1/database?name=app-hub-staging" | node -e 'const j=JSON.parse(require("fs").readFileSync(0));const d=(j.result||[]).find(x=>x.name==="app-hub-staging");console.log(d?d.uuid:"")')
if [ -z "$DB_ID" ]; then
  DB_ID=$(cf -X POST "$API/accounts/$ACCOUNT_ID/d1/database" --data '{"name":"app-hub-staging"}' | node -e 'const j=JSON.parse(require("fs").readFileSync(0));if(!j.success){console.error(JSON.stringify(j.errors));process.exit(1)}console.log(j.result.uuid)')
fi
echo "App Hub D1: $DB_ID"
node -e '
const fs = require("fs");
let s = fs.readFileSync("wrangler.jsonc", "utf8");
s = s.replace(/("database_name": "app-hub-staging", "database_id": ")[^"]*"/, `$1${process.argv[1]}"`);
fs.writeFileSync("wrangler.jsonc", s);
' "$DB_ID"

npm run build:web --silent
npx wrangler d1 migrations apply app-hub-staging --env staging --remote

# Workers Static Assets uploads use their own Authorization header, which a credential-injecting proxy
# overwrites. In that case (or with EMBED_ASSETS=1) bundle public/ into the Worker instead.
CONFIG=()
if [ "${CLOUDFLARE_API_TOKEN}" = "proxy-supplied-token" ] || [ "${EMBED_ASSETS:-0}" = "1" ]; then
  node scripts/embed-assets.mjs
  node scripts/no-assets-config.mjs
  CONFIG=(--config wrangler.noassets.json)
  trap 'git checkout -- src/worker/embedded-assets.ts' EXIT
fi
npx wrangler deploy --env staging "${CONFIG[@]}" ${DRY_RUN:+--dry-run --outdir .wrangler/dry-run}

if [ -z "${DRY_RUN:-}" ]; then
  code=$(curl -s -o /dev/null -w '%{http_code}' "$BASE/api/config" || true)
  echo "Config check: HTTP $code"
  echo "App Hub staging link: $BASE"
fi
