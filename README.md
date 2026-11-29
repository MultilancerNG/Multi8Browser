# Multi8Browser

Multi8Browser is a self-hosted workspace for sharing access to signed-in websites. A Windows or Linux host runs a sandboxed Chromium browser for each open profile. Team members use the same responsive web application on desktop or mobile. The default dark theme and optional light theme share the same controls. The sun or moon button in the top bar saves the theme on the device.

## Install on Windows or Android

The [v0.1.0 release folder](releases/v0.1.0/) contains the installers, checksums, captioned installation video, and website deployment bundles.

**Windows 10 or 11, x64.** Run `Multi8Browser-Setup.exe` under your own Windows account. Open **Multi8Browser** from Start. Choose **Try local demo** to explore on this PC, or enter your team's HTTPS workspace address to sign in. The installer bundles the backend and Node.js runtime and uses an installed Microsoft Edge or Google Chrome browser. The current installer has no Authenticode publisher signature.

**Android 8.0 and later.** Open `Multi8Browser.apk` with the Android package installer and launch **Multi8Browser**. Enter the same HTTPS workspace address, or paste the private invitation link from a teammate. Confirm the hostname and sign in. Use an up-to-date Android System WebView. The current APK is signed with a development key. A production release should use the publisher's long-lived signing identity.

Both clients load the workspace from its host. A phone needs a reachable team server and a TLS certificate chain trusted by Android's system CA store. A desktop loopback demo is private to that computer.

### Host a team workspace from the Windows installation

Use a hostname your desktop and phone can reach. Supply its PEM certificate chain and private key, and allow the chosen inbound TCP port on your team network. From PowerShell under the Windows account that will host the workspace, run the following example with your hostname and certificate paths.

```powershell
$runtime = Join-Path $env:LOCALAPPDATA 'Programs\Multi8Browser\runtime'
& (Join-Path $runtime 'Start-TeamHost.ps1') -WorkspaceOrigin 'https://browser.example.org:8443' -Certificate 'C:\Multi8TLS\fullchain.pem' -PrivateKey 'C:\Multi8TLS\privkey.pem' -InitializeAdmin
```

On first start, enter the admin email and password at the prompts. On subsequent starts omit `-InitializeAdmin`. Keep the server running while clients use the workspace. Store and restore the data directory under the hosting Windows account. Its browser-vault key uses Windows Data Protection API (DPAPI). For maintenance, stop the host before an update or backup.

[Windows install, uninstall and build guide](clients/windows/README.md) · [Android installation and signing guide](clients/android/BUILD.md)

## Run the local demo

Install Node.js 24.5 or later, npm, OpenSSL and a current Linux Chromium package with its OS sandbox enabled. Run the application as an unprivileged user. Chromium defaults to `/usr/bin/chromium`. Set `MULTI8_CHROMIUM_PATH` to use another compatible executable.

```sh
npm ci
npm run dev
```

Open the local URL printed by Vite (normally http://127.0.0.1:5173). The development backend listens on loopback port 3001. Each fresh visitor gets a private demo workspace. The seeded profiles all open a packaged offline notebook so you can try a sign-in, invite a teammate, and verify a handoff without a third-party account. Demo and team data occupy separate directories.

For the built app, run `npm run build`, then `DEMO_MODE=1 npm start` and open http://127.0.0.1:3001. A host with an unavailable OS browser sandbox can serve the management UI but will refuse to launch profiles. Run the application on a machine that supports sandboxed Chromium.

## Run a team workspace over HTTPS

Use one backend process per private persistent data directory. Give the host a DNS name reachable by your team and a TLS certificate trusted by their devices. Provide the paths and bootstrap credentials through the deployment environment. On first start the backend creates the administrator and stores a salted scrypt password hash.

```sh
npm ci
npm run build
export NODE_ENV=production DEMO_MODE=0
export HOST=0.0.0.0 PORT=8443
export MULTI8_PUBLIC_ORIGIN=https://browser.example.org:8443
export MULTI8_TLS_CERT=/run/tls/fullchain.pem
export MULTI8_TLS_KEY=/run/tls/privkey.pem
export MULTI8_DATA_DIR=/var/lib/multi8browser
# Set MULTI8_ADMIN_EMAIL and MULTI8_ADMIN_PASSWORD through your local secret store.
npm start
```

Replace the example address and paths with values for your host. The default host limit is six starting or running browsers. Set `MULTI8_MAX_BROWSERS` to an integer from 1 through 32 to match the memory available.

The service account needs read access to the TLS files and ownership of the data directory. The bootstrap password must be 12–256 characters. After initialization subsequent starts use the stored account. The health endpoint is `GET /api/health`.

On a phone, open the same HTTPS address, accept a private invitation or sign in, and use the menu to access every workspace view. A supported mobile browser can add the web app to its home screen. The host stays online while clients browse. The viewer provides tap, zoom, scroll, text entry, and keyboard controls.

## Share an existing sign-in

1. In **Browser profiles**, choose **New profile** and enter the site's HTTPS address. Add exact HTTPS origins for any identity provider or static assets the site requires. The profile name, group, and color help your team find it.
2. **Launch** the profile, sign in to the target site yourself, and choose **End session**. Regular completion saves cookies, local storage and supported IndexedDB state in the encrypted host vault.
3. In **Team members**, use **Invite member**. Send the one-time link privately. The invitee chooses their own workspace password. Links expire after 24 hours.
4. In the profile's actions menu, choose **Share access** and grant **View only**, **Use profile** or **Manage profile**. The next authorized user can launch the saved sign-in. Only one session holds a profile at a time.
5. In **Sessions**, review or end open sessions. In **Share access**, change a grant or revoke it to terminate that member's active connection. **Audit log** records profile, invitation, grant, sign-in, and browser session events. **Getting started** walks through these actions and provides a live MCP connection test.

| Permission | Capabilities |
| --- | --- |
| View only | Open a remote view of the signed-in page |
| Use profile | View and interact with the site as the signed-in account |
| Manage profile | Use, edit, share or delete the profile and end its sessions |
| Workspace admin | Manage every workspace profile and invite colleagues |

Site permissions still apply to actions that someone takes through the remote browser. Grant interactive access to trusted members. For finer control within a site, use its own roles. Profile grants control access through Multi8Browser. To end credentials issued independently by a site, use that site's session settings.

## Transport, storage, and compatibility

- The API uses HTTPS with HttpOnly, Secure, SameSite cookies in team mode. A cookie expires after eight hours. A browser lease expires after 30 minutes without frame or input requests. A session is bound to the member and their particular sign-in.
- Client devices receive image frames and send pointer or keyboard events. Credentials and browser storage stay on the host. The host is trusted with the live browser process, encryption key and workspace database. Protect the data volume, operating system and backups accordingly.
- Browser state is saved with AES-256-GCM and bound to its profile and approved origin set. Changing that set may require a new login. Restarting the backend invalidates active browser leases. Active sessions checkpoint approximately every 30 seconds. A crash can lose changes since the last successful checkpoint.
- Hosted pages can use approved public HTTPS origins. DNS answers are checked and connections are pinned to public IPv4 addresses. Dialogs, extra tabs, downloads, local file selection, device permissions, and unapproved origins are restricted. Sites that require cross-window authentication, passkeys, hardware access, DRM or persistent session storage beyond the supported state may require a different sign-in flow.
- `POST /mcp` implements stateless MCP Streamable HTTP over TLS with the official SDK. The authenticated tools `list_profiles` and `list_sessions` return the caller's permitted inventory. The mobile and desktop clients use the JSON API for changes and the MCP client for inventory checks. Loopback demo mode permits HTTP for local development.
- Operators on managed networks may configure `MULTI8_BROWSER_PROXY_URL` with a trusted CONNECT endpoint, or `system` to use the host's HTTPS_PROXY. Set `MULTI8_BROWSER_PROXY_ORIGINS` to a comma-separated list of vetted public HTTPS origins. The upstream proxy must enforce public-only destinations. For an operator-managed trust anchor, on Linux set `MULTI8_BROWSER_CA_FILE` and install the NSS `certutil` utility. On Windows, configure the OS certificate trust store. Chromium continues to verify TLS.

## Development and verification

```sh
npm test
npm run test:e2e
```

To reproduce the Windows setup executable on a Linux build host with Python 3.11+, curl, Node.js, npm and NSIS 3 with the amd64 Unicode target, run:

```sh
npm ci
python3 clients/windows/prepare-runtime.py ./dist-windows-runtime
clients/windows/build.sh ./dist-windows-runtime ./Multi8Browser-Setup.exe
```

The runtime staging command requires a new destination and verifies the pinned Windows Node archive. On a Windows test host, run `node --test test/platform.mjs test/browser-engine.mjs` from a development checkout to verify the Windows data-directory permissions, DPAPI, browser startup, and saved sign-in handoff. Build the Android artifact with the [Android SDK and signing instructions](clients/android/BUILD.md).

The main test command builds the app, starts disposable services, generates short-lived test certificates, and runs the browser, API, access-control and MCP tests. Run it under an unprivileged account with a functional Chromium OS sandbox. The end-to-end suite drives separate desktop and touch-emulated browser contexts. Test workspaces use temporary directories.

| Area | Implementation |
| --- | --- |
| App shell, theme, profile library | `src/App.jsx`, `src/ProfileLibrary.jsx`, `src/app.css` |
| Account and profile workflows | `src/Dialogs.jsx`, `src/WorkspaceViews.jsx` |
| Remote screen and input | `src/RemoteBrowser.jsx`, `server/browser.js`, `server/browser-network.js` |
| HTTP, TLS, authorization, SQLite | `server/index.js`, `server/core.js` |
| MCP server and mobile/web client | `server/mcp.js`, `src/mcp.js` |
| Regression coverage | `test/` |

This repository is the implementation baseline. It uses Chromium via Playwright, React, Vite, Node SQLite and the MCP SDK. Exact npm dependencies are captured in the lockfile. When updating the browser runtime or dependencies, run the full suite against the intended Chromium version. Back up the stopped service's private data directory, including the database and browser key, before upgrading an existing installation.
