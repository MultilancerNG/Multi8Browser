# Multi8Browser for Windows

Install Multi8Browser for your own Windows account on 64-bit Windows 10 or 11 with Microsoft Edge or Google Chrome. The desktop installer includes the app, Node.js, and the local demo backend. The Windows package is currently unsigned.

## Open a workspace

Launch **Multi8Browser** from Start, enter the trusted HTTPS origin from your administrator, then choose **Connect**. Sign in inside the dedicated browser window. Multi8Browser uses your installed browser's certificate trust and stores this app's browser data separately from your everyday browsing profile. To change the server, use **Configure workspace** from Start. The workspace must serve the Multi8Browser backend and frontend over HTTPS.

## Try it locally

Choose **Try local demo** in the connection dialog or **Local demo** from Start. The packaged backend listens on a random port on 127.0.0.1, and opens in a separate app window. Explore the sample profiles, invite a test member, and sign in to the offline Notebook sample. In a remote browser, select the sample sign-in button, then end the session to save its state. A teammate with a grant can open the same profile on that backend.

Close the app window to end a local demo. If Edge or Chrome keeps its background process running, choose **Stop local demo** from Start. On a startup failure, see %LOCALAPPDATA%\Multi8Browser\demo-status.txt. The local demo is available only on this PC. To host a real TLS workspace for desktop and mobile, use the bundled runtime\Start-TeamHost.ps1 and the project's backend setup instructions.

## Host a team workspace

Use a hostname reachable by the Windows desktop and Android clients, and provide a valid TLS certificate chain and matching private key. In PowerShell, substitute your hostname, port, and certificate paths:

    $runtime = Join-Path $env:LOCALAPPDATA 'Programs\Multi8Browser\runtime'
    & (Join-Path $runtime 'Start-TeamHost.ps1') -WorkspaceOrigin 'https://browser.example.org:8443' -Certificate 'C:\Multi8TLS\fullchain.pem' -PrivateKey 'C:\Multi8TLS\privkey.pem' -InitializeAdmin

Enter the administrator's email and a new workspace password at the local prompts. On later starts omit -InitializeAdmin. Keep the host running while clients use it. Permit the selected inbound TCP port for your team through the Windows firewall and network, then enter the same HTTPS origin in the desktop client and Android app. The devices must trust the certificate chain. Stop the server with Ctrl+C before an update or backup. Restore encrypted Windows browser data under the same hosting Windows account.

## Updates and removal

Run the new installer under the same Windows account to update the client. Close the desktop window and stop a local demo before updating. Uninstall from **Settings → Apps → Installed apps**. User settings and data are retained for reinstallation, including the selected server in HKCU\Software\Multi8Browser, and client sign-ins and backend state under %LOCALAPPDATA%\Multi8Browser. Removing that data permanently removes the local demo sessions and browser storage.

## Build

From the repository root, prepare the Windows x64 runtime using clients/windows/prepare-runtime.py, then run:

    clients/windows/build.sh /path/to/staged-runtime /path/to/Multi8Browser-Setup.exe

The packager needs NSIS 3.11 with amd64-unicode plugins, Bash, and Python 3. The staged runtime must include the Windows node.exe, production node_modules, compiled dist, server, and package.json. The launcher icon uses public/mark.svg. The application launcher and installer are compiled from launcher.nsi and installer.nsi. The installer registers per-user Start menu shortcuts and an uninstall entry. The optional team backend runs independently of these shortcuts.
