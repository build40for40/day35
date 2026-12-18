#!/usr/bin/env bash
# Loads the fake tenant fixture into the live API. Needs a key for a throwaway tenant in DAY35_API_KEY.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
api=${DAY35_API:-https://build40for40.com/day35/api}
auth="Authorization: Bearer ${DAY35_API_KEY:?set DAY35_API_KEY to a test tenant key}"

for list in topics shows relationships; do
  curl -fsS -X PUT "$api/vocabulary/$list" -H "$auth" -H 'Content-Type: application/json' --data-binary @"$here/$list.json"; echo
done
curl -fsS -X POST "$api/import" -H "$auth" -H 'Content-Type: application/x-ndjson' --data-binary @"$here/records.jsonl"; echo

echo "Waiting two minutes for the pipeline and Vectorize to catch up"
sleep 120
search() { curl -fsS -X POST "$api/search/content" -H "$auth" -H 'Content-Type: application/json' -d "$1"; echo; }
search '{"query":"how did they pick a lead investor for a hardware seed round?","limit":3}'
search '{"query":"comment recruter des ingénieurs docteurs ?","limit":3}'
search '{"query":"fundraising","filters":{"language":"fr"},"limit":3}'
curl -fsS -X POST "$api/search/audience" -H "$auth" -H 'Content-Type: application/json' -d '{"asset_id":"yt:e2e-ep-2","limit":5}'; echo
