#!/usr/bin/env bash
# Local only: a brand-new state folder for every end-to-end run (nothing is reused or deleted),
# then the Worker on port 8790 with a test Feedback Hub address.
set -euo pipefail
cd "$(dirname "$0")/.."
export WRANGLER_SEND_METRICS=false
STATE=".wrangler/e2e-state/run-$(date +%s)-$$"
mkdir -p "$STATE"
node scripts/build-web.mjs >/dev/null
bash scripts/local-db.sh "$STATE"
exec npx wrangler dev --port 8790 --ip 127.0.0.1 --persist-to "$STATE" --var FEEDBACK_HUB_URL:https://feedback.example.test/
