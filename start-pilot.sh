#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

export GOOGLE_CLOUD_PROJECT="soe-mathoragent"
export GOOGLE_CLOUD_LOCATION="global"
export GOOGLE_GENAI_MODEL="gemini-2.5-flash"
unset GOOGLE_API_KEY

gcloud config set project "$GOOGLE_CLOUD_PROJECT" >/dev/null

if [[ ! -d node_modules ]]; then
  npm ci
fi

echo
echo "Project Pilot is starting with Stanford ADC."
echo "After it starts, choose Web preview → Preview on port 8080."
echo

exec npm start
