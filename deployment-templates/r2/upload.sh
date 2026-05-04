#!/usr/bin/env bash
# Upload your local feed.json to a Cloudflare R2 bucket.
#
# Required env vars:
#   R2_ACCESS_KEY_ID       — R2 API token with Object Write permission
#   R2_SECRET_ACCESS_KEY   — paired secret key
#   R2_BUCKET              — bucket name (e.g. "my-signal-feed")
#   R2_ENDPOINT            — account-scoped S3 endpoint
#                            e.g. https://<ACCOUNT_ID>.r2.cloudflarestorage.com
#
# Optional:
#   FEED_FILE              — local path to feed.json (default: ./feed.json)
#   FEED_KEY               — object key in the bucket (default: signal.json)

set -euo pipefail

FEED_FILE="${FEED_FILE:-./feed.json}"
FEED_KEY="${FEED_KEY:-signal.json}"

: "${R2_ACCESS_KEY_ID:?R2_ACCESS_KEY_ID is required}"
: "${R2_SECRET_ACCESS_KEY:?R2_SECRET_ACCESS_KEY is required}"
: "${R2_BUCKET:?R2_BUCKET is required}"
: "${R2_ENDPOINT:?R2_ENDPOINT is required}"

if [[ ! -f "$FEED_FILE" ]]; then
  echo "Error: feed file not found at $FEED_FILE" >&2
  exit 1
fi

echo "Uploading $FEED_FILE → s3://$R2_BUCKET/$FEED_KEY"

AWS_ACCESS_KEY_ID="$R2_ACCESS_KEY_ID" \
AWS_SECRET_ACCESS_KEY="$R2_SECRET_ACCESS_KEY" \
aws s3 cp "$FEED_FILE" "s3://$R2_BUCKET/$FEED_KEY" \
  --endpoint-url "$R2_ENDPOINT" \
  --content-type "application/json" \
  --cache-control "public, max-age=60" \
  --metadata-directive REPLACE

echo "Done. Public URL (if bucket is public):"
echo "  ${R2_ENDPOINT}/${R2_BUCKET}/${FEED_KEY}"
