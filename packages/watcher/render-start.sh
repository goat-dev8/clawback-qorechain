#!/bin/sh
# render-start.sh — Render entrypoint for the PRODUCTION Clawback watcher.
#
# The agent key is NEVER baked into the image and NEVER committed: Render
# injects it as the secret env var CLAWBACK_AGENT_KEY_JSON (the JSON of
# data/keys/agent-unified.json, the rotated production agent). This script
# writes it to the path the watcher reads (CLAWBACK_AGENT_KEY) with 0600
# perms, then starts the watch loop. Without the secret the service idles
# read-only like the demo (it cannot revoke without a key).
set -e
if [ -n "$CLAWBACK_AGENT_KEY_JSON" ]; then
  mkdir -p /app/data/keys
  printf '%s' "$CLAWBACK_AGENT_KEY_JSON" > /app/data/keys/agent-unified.json
  chmod 600 /app/data/keys/agent-unified.json
  export CLAWBACK_AGENT_KEY=/app/data/keys/agent-unified.json
  echo "clawback: production agent key mounted (address from key file, not printed)."
else
  echo "clawback: no CLAWBACK_AGENT_KEY_JSON — running without revoke authority."
fi
if [ -z "$CLAWBACK_OWNER" ]; then
  echo "clawback: set CLAWBACK_OWNER to watch an address; running idle."
  exec tail -f /dev/null
fi
exec node dist/cli.js watch
