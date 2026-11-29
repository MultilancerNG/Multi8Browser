# Multi8Browser download website

The website contains a product page, an installation guide with a captioned video, and release downloads. It can be hosted on any HTTPS static file server, including under a subdirectory. For the `browser.multi8.space` deployment, follow the [Cloudflare instructions](cloudflare/README.md).

## Build and preview

Use Python 3.11 or newer. Place `Multi8Browser-Setup.exe` and `Multi8Browser.apk` together in a release directory. The packager checks the two installers against their SHA-256 pins in `package.py`, then writes their verified hashes to `downloads/Multi8Browser-SHA256.txt` in the generated site.

```sh
python3 website/package.py --releases /workspace/shared/downloads --output-parent /workspace/shared
python3 -m http.server 4173 --bind 127.0.0.1 --directory /workspace/shared/Multi8Browser-website
```

Open `http://127.0.0.1:4173/` to preview the pages and download links. The build writes `Multi8Browser-website.zip` to the release directory. Use `--archive-parent` to choose a different destination.

## Host the website

Deploy the generated folder as a fresh document root, or extract the distribution ZIP into an empty directory and switch the static host to that directory. Replacing the whole deployment removes retired files from the public host. If a CDN or reverse proxy cached the previous site, purge the old `downloads/Multi8Browser-source.zip` URL. Confirm it returns HTTP 404 or 410 from the public host. Keep `index.html`, `guide.html`, stylesheets, script, `assets/` and `downloads/` in the packaged layout. Configure HTTPS on the host. Website hosting and the team workspace backend are separate deployments.

When publishing a new release, obtain the verified Windows installer and Android APK from the release build and review the two pins in `package.py`. A rebuild replaces the generated site as a unit. If migrating the older site, the packager recognizes its prior source archive by checksum and omits it from the new distribution. Reference site images and fonts using literal relative `assets/…` paths in the page, script or stylesheet. Use a dedicated output folder so local files cannot be overwritten during a rebuild.
