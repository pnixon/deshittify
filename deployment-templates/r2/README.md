# Hosting a Signal Feed on Cloudflare R2

R2 is an S3-compatible object store with no egress fees — ideal for hosting a static `signal.json` feed that anyone's browser can fetch directly.

---

## 1. Create an R2 bucket

In the Cloudflare dashboard → **R2 Object Storage** → **Create bucket**.

- Name it something like `my-signal-feed`
- Region: automatic

## 2. Enable public access

By default R2 buckets are private. Two options:

**Option A — R2 public URL (simplest)**

In the bucket settings → **Public access** → enable "Allow public access".  
Your feed will be at:  
`https://pub-<hash>.r2.dev/signal.json`

**Option B — Custom domain via Worker (recommended)**

Deploy the included `worker.js` (see §4). This also lets you set headers properly.

## 3. Apply CORS so browsers can fetch the feed

Using the AWS CLI pointed at R2:

```bash
export AWS_ACCESS_KEY_ID="$R2_ACCESS_KEY_ID"
export AWS_SECRET_ACCESS_KEY="$R2_SECRET_ACCESS_KEY"

aws s3api put-bucket-cors \
  --bucket "$R2_BUCKET" \
  --endpoint-url "$R2_ENDPOINT" \
  --cors-configuration file://cors.json
```

`cors.json` (included) allows GET/HEAD from any origin.

## 4. Upload your feed

Set the required environment variables, then run `upload.sh`:

```bash
export R2_ACCESS_KEY_ID="your-access-key-id"
export R2_SECRET_ACCESS_KEY="your-secret-access-key"
export R2_BUCKET="my-signal-feed"
export R2_ENDPOINT="https://<ACCOUNT_ID>.r2.cloudflarestorage.com"

bash upload.sh
```

Find your Account ID in the Cloudflare dashboard sidebar.  
Create API tokens at **R2 → Manage R2 API tokens** (needs *Object Read & Write* on the target bucket).

Re-run `upload.sh` any time you publish new posts.

## 5. (Optional) Worker for custom headers

If you want your feed served from a custom domain (e.g. `https://pete.example.com/signal.json`) with full header control:

1. Edit `wrangler.toml` — set `bucket_name` to your R2 bucket.
2. Deploy:
   ```bash
   npx wrangler deploy
   ```
3. In the Cloudflare dashboard, add a custom domain to the Worker under **Workers → Triggers**.

`worker.js` sets `Content-Type`, `Cache-Control`, and `Access-Control-Allow-Origin` automatically.

---

## Automation: auto-publish on post

Add a step to your CI/CD or a local git hook to run `upload.sh` whenever `feed.json` changes:

```bash
# .git/hooks/post-commit
#!/bin/sh
if git diff HEAD~1 --name-only | grep -q 'feed.json'; then
  bash deployment-templates/r2/upload.sh
fi
```

---

## Files in this directory

| File | Purpose |
|------|---------|
| `cors.json` | CORS config — allows browser fetches from any origin |
| `upload.sh` | Upload `feed.json` to R2 via S3-compatible API |
| `wrangler.toml` | Wrangler config for the optional Worker |
| `worker.js` | Cloudflare Worker — serves feed from R2 with correct headers |
