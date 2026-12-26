# Pocket Node — Developer Documentation
**Developed by Neuradesk** · v0.23.0 — Multilingual Help & Documentation

## Purpose and current boundaries
Pocket Node turns a user-controlled Windows PC into a local server manager. The WinForms/WebView2 launcher opens a loopback-only Node.js dashboard. The user's files and SQLite databases stay on the device or the storage they configure. Optional public static-site tunnels and login/message providers use external services. Remote personal cloud, public backend/database publishing, automatic updates, public certificate issuance and production security certification are not implemented.

## Architecture
```text
Windows tray + WebView2         Browser fallback (node monitor.mjs)
            |                                  |
            +--- 127.0.0.1 dashboard ----------+
                 private random path, origin guards
                              |
                         monitor.mjs
        +---------+---------+---------+--------+---------+
        |         |         |         |        |         |
     hosting    cloud    backend   database  security   release
        |         |         |         |        |         |
   HTTP/HTTPS   LAN TLS  Node child  SQLite   vault    preferences
   static site   files     /worker   backups  audit   & guide language
        |
   Optional cloudflared public static-site tunnel
```
The management dashboard is distinct from hosted sites and the LAN cloud listener. Never publish the dashboard or expose its random URL. The public/static website and personal cloud file routes cannot invoke dashboard APIs. WebView2 native messages are restricted to approved dashboard pages.

## Source tree
| Component | Files | Responsibility |
|---|---|---|
| Desktop and lifecycle | `windows/Tray.cs`, `DesktopWindow.cs`, `Requirements.cs`, `desktop.mjs`, `dashboard-port.mjs` | Window/tray, local child process, automatic management port fallback, native file dialogs |
| Packaging | `windows/Setup.cs`, `Uninstall.cs`, `InstallSupport.cs`, `ReleaseInfo.cs`, `build.ps1`, `package-files.txt`, `release-package.mjs` | Versioned per-user install, requirements and SHA-256 file manifest, safe uninstall source |
| Dashboard | `monitor.mjs`, `engine.mjs`, `telemetry.mjs`, `index.html`, `local.js`, `view.js`, `style.css`, `visibility.js` | HTTP routing, service health, CPU/RAM/storage, local UI |
| Static hosting | `hosting.mjs`, `hosting-project.mjs`, `hosting-tls.mjs`, `hosting-startup.mjs`, `hosting-proxy.mjs` and hosting HTML/JS/CSS | Build detection, static files, LAN HTTPS, local startup recovery, local API proxy |
| Public hosting | `publish.mjs`, `publish.html`, `publish.js` | cloudflared connector; one static website through HTTPS; user configures custom DNS |
| Personal cloud | `cloud.mjs`, `files.mjs`, `cloud-bundle.mjs`, `cloud-collections.mjs`, `transfer.mjs`, `identity.mjs`, `cloud.html`, `cloud.js`, `cloud.css`, `qr/` | Authenticated LAN file sharing, media, albums, ranges, uploads, bundles, local certificates and QR |
| Backend | `backend.mjs` and backend HTML/JS/CSS, `example-api/` | One trusted managed Node app, npm tasks, logs, restart; not a code sandbox |
| Database | `database.mjs`, `database-backup.mjs`, `database-external.mjs` and database HTML/JS/CSS | SQLite records, read-only SELECT, snapshots/imports; optional read-only existing MySQL/PostgreSQL |
| Website sign-in | `auth.mjs`, `google.mjs`, `providers.mjs`, `channels.mjs`, `mail.js`, `sdk.js`, `login.html`, auth HTML/JS/CSS | Website sessions, OAuth/OTP, login UI, message templates and users |
| Security | `security.mjs`, `security-store.mjs`, `security-limits.mjs`, `credential-vault.mjs`, security HTML/JS/CSS | Dashboard origin/host validation, request limits, vault, local audit and write locks |
| Diagnostics and setup | `diagnostics.html/js/css`, `setup.html/js`, `release.html/js/css`, `release-info.mjs` | Service status, first run wizard, persistent settings, release metadata |
| Help and legal | `guide-content.js`, `guide.html`, `guide.js`, `guide.css`, `privacy.html`, `terms.html` | Offline guide, 14 sections in English and ten Indian languages, branding and draft notices |
| Prototype | `src-tauri/`, `main.tsx`, `tsconfig.json` | Historical prototype; the supported developer launcher is WinForms/WebView2 |
| Examples and tests | `example-site/`, `example-api/`, `test.mjs`, `*-test.mjs` | Demo content and automated local protocol/feature regressions |

## Data layout
Source builds use the adjacent `PocketNode-data/` directory (not inside the public project folder). Installed Windows apps use `%LOCALAPPDATA%\PocketNode\app-<version>` with shared data beside versioned app folders. Do not ship or publish any of the data directory. Uninstall is designed to keep shared data, old versions and modified files.
- User SQLite databases: `<name>.sqlite`. Backups: `.db-backups/`; temporary transfer staging is separate.
- Private app SQLite files: `.pocket-preferences.sqlite` (name, interval, guide language), security, hosting recovery, cloud collection and authentication metadata. The credential vault separately stores supported encrypted secrets. Inspect the owning module for exact schemas.
- Cloud media stays in the selected folder; albums/favourites store references, not copied images. Site files stay in the selected production output. Do not share `PocketNode-data`, application/source directories, private keys or service credentials.
- Third-party connector configuration (such as Cloudflare credentials) belongs to the user's own provider directory, not the app package.

## Request boundaries
The dashboard listens on loopback and generates a random base URL. The exact host, base path and same-origin guards are enforced before routing. Manager route prefixes are `hosting/`, `cloud/`, `backend/`, `database/`, `auth/`, `publish/`, `security/`, and `release/`. Route handlers validate mutation headers and inputs as appropriate. The guide language endpoint accepts only a supported code, uses the existing release request header and persists it in the private settings DB independently of the first-run setup. Phone clients only receive static documentation, not the dashboard language API. Guide navigation uses an allowlist of section links. Guides are shipped locally, so no translation API is contacted.

## Development and verification
- Use Node.js 24.18+ (24.x LTS recommended); Windows needs x64, .NET Framework 4.7.2+ and WebView2 Runtime. Run `Start-PocketNode.cmd` to build and launch the shell on Windows. Use `node monitor.mjs` for the browser fallback; it binds the loopback address and prints the private URL.
- `npm test`: local automated backend and protocol tests; these use temporary data directories or test fixtures. `node desktop.mjs --self-test`: isolated dashboard startup test. `node release-package.mjs --check-source`: package inventory validation.
- To make the Windows installer, run `windows/build.ps1 -Installer -Force` on Windows. The build produces an unsigned setup EXE and SHA-256 sidecar. Actual Windows install/uninstall, UI rendering and real provider/network tests are still release gates.
- Before changing APIs, add a regression test. Before public release, use disposable test folders and databases; test upgrade/uninstall preserves data, LAN downloads on phone, TLS fingerprint/trust, real provider flows, and security boundaries. Never commit secrets, keys, databases or generated binaries. Review `SECURITY.md`, `README.md` and `CHANGELOG.md`.

## Updating translations
`guide-content.js` contains a fixed list of 14 section IDs. Each language has one row per section: title, three short steps, and one caution, separated by a pipe. English is the reference for translating feature names and restrictions. Keep visible controls such as Start, Save, and Require login recognizable. Run the guide tests to verify coverage, asset routing, and language persistence. The guide is translated, not the entire existing management UI. Phone cloud guides use browser-local preferences; dashboard preferences persist across ports in SQLite. Have fluent speakers review wording before public release.

## Legal and branding
The local Privacy Policy and Terms & Conditions pages are development drafts describing current behavior. Confirm the final publisher identity, contact channel, distribution license, third-party notices and applicable requirements before a public release. The app footer identifies Neuradesk as developer. This document is architectural documentation, not a security audit or legal opinion.
