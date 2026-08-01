#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

unset GOOGLE_API_KEY
unset GEMINI_API_KEY

if [[ ! -d node_modules ]]; then
  npm ci
fi

echo
echo "Project Pilot is starting at http://127.0.0.1:8080."
echo "The public UI is always local-first; AI stays off until explicitly enabled."
echo

if [[ -f .env.local ]]; then
  exec node --env-file=.env.local server.js
fi

exec npm start
