#!/usr/bin/env bash
# Deploy to Fly.io: checks first, then the deploy, then a smoke test against /health.
# Run only when the owner decides to deploy. Needs flyctl, logged in, and the secrets set (README «Деплой»).
set -euo pipefail

app="${FLY_APP:-ai-curator-demo}"

npm run check

if [ ! -f private/review.md ]; then
  echo "warning: private/review.md is missing, the analysis page will answer 404" >&2
fi

# One machine: the webhook and the nudge timer must not run twice.
fly deploy --app "$app" --ha=false

url="https://${app}.fly.dev/health"
for attempt in 1 2 3 4 5 6; do
  if curl -fsS "$url" | grep -q '"ok":true'; then
    echo "healthy: $url"
    exit 0
  fi
  echo "not healthy yet (attempt $attempt), waiting"
  sleep 5
done
echo "smoke test failed: $url" >&2
exit 1
