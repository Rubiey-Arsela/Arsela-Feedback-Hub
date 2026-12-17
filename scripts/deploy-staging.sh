#!/usr/bin/env bash
# One-command STAGING deploy (never production). Idempotent: safe to run again.
# Needs a Cloudflare API token with Workers Scripts Edit, D1 Edit and Workers R2 Storage Edit:
#   - in a Claude cloud session: saved as a network secret for api.cloudflare.com (a dummy value is used here
#     and the proxy supplies the real one), or
#   - on a computer: export CLOUDFLARE_API_TOKEN=... before running.
# It creates the D1 database and R2 bucket if missing, writes their ids and the workers.dev address into
# wrangler.jsonc, applies migrations, loads SYNTHETIC review data, sets the review sign-in secrets, and deploys.
set -euo pipefail
cd "$(dirname "$0")/.."
export WRANGLER_SEND_METRICS=false
export CLOUDFLARE_API_TOKEN="${CLOUDFLARE_API_TOKEN:-proxy-supplied-token}"
API=https://api.cloudflare.com/client/v4
cf() { curl -sS -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" -H 'content-type: application/json' "$@"; }

ACCOUNT_ID="${CLOUDFLARE_ACCOUNT_ID:-15a07465da5c8e32bb9fb326e5336782}"
: "${ACCOUNT_ID:=$(cf "$API/accounts?per_page=5" | node -e 'const j=JSON.parse(require("fs").readFileSync(0));if(!j.success||!j.result.length){console.error(JSON.stringify(j.errors));process.exit(1)}console.log(j.result[0].id)')}"
export CLOUDFLARE_ACCOUNT_ID="$ACCOUNT_ID"
echo "Account: $ACCOUNT_ID"

SUB=$(cf "$API/accounts/$ACCOUNT_ID/workers/subdomain" | node -e 'const j=JSON.parse(require("fs").readFileSync(0));console.log(j.result&&j.result.subdomain||"")')
if [ -z "$SUB" ]; then
  SUB="arsela-$(head -c3 /dev/urandom | od -An -tx1 | tr -d ' \n')"
  cf -X PUT "$API/accounts/$ACCOUNT_ID/workers/subdomain" --data "{\"subdomain\":\"$SUB\"}" >/dev/null
fi
BASE="https://arsela-feedback-hub-staging.$SUB.workers.dev"
echo "Staging address: $BASE"

DB_ID=$(cf "$API/accounts/$ACCOUNT_ID/d1/database?name=feedback-hub-staging" | node -e 'const j=JSON.parse(require("fs").readFileSync(0));const d=(j.result||[]).find(x=>x.name==="feedback-hub-staging");console.log(d?d.uuid:"")')
if [ -z "$DB_ID" ]; then
  DB_ID=$(cf -X POST "$API/accounts/$ACCOUNT_ID/d1/database" --data '{"name":"feedback-hub-staging"}' | node -e 'const j=JSON.parse(require("fs").readFileSync(0));if(!j.success){console.error(JSON.stringify(j.errors));process.exit(1)}console.log(j.result.uuid)')
fi
echo "D1: $DB_ID"

if ! cf "$API/accounts/$ACCOUNT_ID/r2/buckets/feedback-hub-evidence-staging" | grep -q '"success":true'; then
  cf -X POST "$API/accounts/$ACCOUNT_ID/r2/buckets" --data '{"name":"feedback-hub-evidence-staging"}' | grep -q '"success":true' \
    || { echo "Could not create the R2 bucket. R2 must be enabled once in the Cloudflare dashboard (R2 Object Storage > Get started)."; exit 1; }
fi
echo "R2 bucket ready"

node - "$BASE" "$DB_ID" <<'EOF'
const fs = require('fs');
const [base, db] = process.argv.slice(2);
let s = fs.readFileSync('wrangler.jsonc', 'utf8');
s = s.replace(/https:\/\/arsela-feedback-hub-staging\.[^".\/]+\.workers\.dev/g, base.replace(/\/$/, ''));
s = s.replace(/("database_name": "feedback-hub-staging", "database_id": ")[^"]*"/, `$1${db}"`);
fs.writeFileSync('wrangler.jsonc', s);
EOF

npm run build:web --silent
npx wrangler d1 migrations apply feedback-hub-staging --env staging --remote
node scripts/gen-fixtures.mjs --review > fixtures/synthetic-review.sql
N=$(npx wrangler d1 execute feedback-hub-staging --env staging --remote --json --command "SELECT COUNT(*) AS n FROM issues" 2>/dev/null | node -e 'try{console.log(JSON.parse(require("fs").readFileSync(0))[0].results[0].n)}catch{console.log(-1)}')
if [ "$N" = "0" ] && [ "${LOAD_SYNTHETIC:-0}" = "1" ]; then
  npx wrangler d1 execute feedback-hub-staging --env staging --remote --file fixtures/synthetic-review.sql
else
  echo "Not loading synthetic data (set LOAD_SYNTHETIC=1 to load it into an empty staging database)."
fi

# Workers Static Assets uploads use their own Authorization header, which a credential-injecting proxy
# overwrites. In that case (or with EMBED_ASSETS=1) bundle public/ into the Worker instead.
CONFIG=()
if [ "${CLOUDFLARE_API_TOKEN}" = "proxy-supplied-token" ] || [ "${EMBED_ASSETS:-0}" = "1" ]; then
  node scripts/embed-assets.mjs
  node scripts/no-assets-config.mjs
  CONFIG=(--config wrangler.noassets.json)
  trap 'git checkout -- src/worker/embedded-assets.ts; rm -f wrangler.noassets.json' EXIT
fi
npx wrangler deploy --env staging "${CONFIG[@]}"

# Review sign-in secrets: generated here, sent straight to Cloudflare, never written to disk or git.
if [ "${REVIEW_SIGNIN:-0}" = "1" ] && ! npx wrangler secret list --env staging "${CONFIG[@]}" 2>/dev/null | grep -q REVIEW_IDP_PRIVATE_KEY; then
  node -e 'const{generateKeyPairSync}=require("crypto");const{privateKey}=generateKeyPairSync("rsa",{modulusLength:2048});process.stdout.write(JSON.stringify(privateKey.export({format:"jwk"})))' \
    | npx wrangler secret put REVIEW_IDP_PRIVATE_KEY --env staging "${CONFIG[@]}"
  node -e 'process.stdout.write(require("crypto").randomBytes(32).toString("base64url"))' \
    | npx wrangler secret put OIDC_CLIENT_SECRET --env staging "${CONFIG[@]}"
fi

code=$(curl -s -o /dev/null -w '%{http_code}' "$BASE/auth/config" || true)
echo "Sign-in config check: HTTP $code"
echo
echo "Staging link: $BASE"
echo "Password sign-in needs the INITIAL_PASSWORD secret once: npx wrangler secret put INITIAL_PASSWORD --env staging"
