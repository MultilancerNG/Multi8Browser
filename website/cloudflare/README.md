# Cloudflare deployment for browser.multi8.space

This Workers Static Assets project serves the public Multi8Browser download website on the single custom domain `browser.multi8.space`. The team workspace uses its own HTTPS backend and origin.

## Stage a release

Build the public site using the website packaging instructions. Then use Python 3.11 or newer to stage that generated site in a new or empty directory outside the repository.

```sh
python3 website/cloudflare/prepare.py \
  --site /workspace/shared/Multi8Browser-website \
  --output /tmp/multi8-cloudflare-release \
  --zip /tmp/Multi8Browser-Cloudflare.zip
```

The builder checks both installers and their public checksum file against the release pins. It copies published pages and the assets referenced by those pages. The Windows installer is stored in chunks of up to 8 MiB to meet the 25 MiB Workers Static Assets file limit. The original download URL returns a single file with its published size and SHA-256. All other static files, including the installation video, must fit the per-file limit.

For a new walkthrough, reference its video, captions and poster under `assets/` from the website source, rebuild the public site, then run the staging command with a fresh output folder. The Worker supports single-range video seeking and resumed installer downloads.

## Check locally

Use Node.js 22.16 or later and Wrangler 4.169.1. In a terminal, switch to the generated deployment directory.

```sh
cd /tmp/multi8-cloudflare-release
npx --yes wrangler@4.169.1 deploy --dry-run
npx --yes wrangler@4.169.1 dev --local --ip 127.0.0.1 --port 8787
```

In a second terminal at the repository root, run the integrity checks against the local Workers runtime.

```sh
node website/cloudflare/verify.mjs http://127.0.0.1:8787 /tmp/multi8-cloudflare-release
```

The checks read every public asset, verify download checksums, validate conditional and partial responses, and confirm that internal chunk paths and private files return 404.

## Publish through Workers

The deployment ZIP contains `wrangler.jsonc`, `worker.js`, `manifest.json`, and `public/` at its root. Extract it into a fresh directory. The Worker configuration sends every incoming request through the public route allowlist and keeps the asset binding internal. Use the complete bundle with **Workers** so the download and access rules run.

To publish, authenticate Wrangler to the Cloudflare account that manages the active `multi8.space` zone. Check the existing DNS and application assignment for `browser.multi8.space` before assigning that hostname. From the extracted directory, the release operator can run:

```sh
npx --yes wrangler@4.169.1 deploy
```

Cloudflare provisions the custom-domain DNS record and certificate through that deployment. Check both installers against `https://browser.multi8.space/downloads/Multi8Browser-SHA256.txt` after the domain becomes active.
