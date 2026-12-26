# Pocket Node 0.23.0 — Multilingual Help & Documentation

- Offline contextual guides for all 14 management sections in English and ten Indian languages (Hindi, Marathi, Bengali, Gujarati, Tamil, Telugu, Kannada, Malayalam, Punjabi and Odia).
- Guide-language preference saved on the PC independently of setup; phone cloud guide has browser-local selection and no dashboard access.
- Neuradesk footer with links to draft privacy and terms pages; developer architecture and source-tree documentation in DOC.md.
- Original monochrome theme maintained. Existing management controls remain English; language quality and legal notices require review before public distribution.

# Pocket Node 0.22.1 — Regression Fixes

- Fixed record browsing and CRUD for signed SQLite 64-bit integers, including IDs outside JavaScript's safe integer range and imported zero/negative IDs.
- Consistent Windows case-insensitive canonical path comparison for databases, saved hosting startup and cloud collection metadata; existing link checks remain.
- Setup and dashboard tolerate unavailable legacy browser storage when server preferences are present. Settings save blocks cancel while pending and reapplies the refresh interval.
- Serialize JSON before committing response headers, so serialization errors can return a normal failure.
- Hardened Windows tray shutdown when its child stdin is already closed (native Windows validation pending).

# Pocket Node 0.22.0 — Release Preparation

- Windows installer source: requirements checks, package SHA-256 manifest verification, staged per-user version install, Start menu and Installed Apps registration.
- Version-specific uninstall source preserves shared data, other versions and modified files.
- Monochrome first-run wizard, SQLite-backed preferences across ports, and local release information.
- Isolated desktop self-test and source package validation. Windows compile/install/uninstall and signing remain pending.

# Pocket Node 0.21.0 — Performance & Reliability

- Single-flight cached telemetry, bounded drive probes, cached dashboard assets and visibility-aware background polling.
- Local diagnostics page with process memory, event-loop activity, transfer counters and service status.
- Bounded Drive listing and 120-entry UI pagination, streaming byte-range downloads, upload progress/cancellation and non-overwriting staged uploads with explicit filesystem fallback.
- LAN cloud stops safely after network address loss; revokes sessions and requires manual re-share.
- Startup recovery waits for successful dashboard binding. Backend crash recovery checks original port/entry, does not kill unrelated listeners, invalidates old proxy attachments, and bounds shutdown waits.
- New reliability tests; Windows performance measurements, native rendering and installer remain unverified.

# Pocket Node 0.20.0 — Security

- Security dashboard with opt-in passphrase-protected AES-256-GCM provider credential vault. Session-only credentials remain default; locking revokes affected sign-in sessions.
- Persistent SQLite dashboard write protection (not actual database roles or OS-level access control).
- Bounded dashboard, hosted site and LAN cloud request limits; strict dashboard origin and framing defenses.
- Fixed a timing race where completing a SQLite download could temporarily block a new import.
- Local bounded, redacted security event history with selected operation outcomes.
- Read-only Windows firewall profile status and native shortcut to firewall settings; no automatic firewall changes.
- Automated security tests cover vault, provider lifecycle, rate limiting, access guards and audit retention. Windows firewall and native rendering remain unverified. No production security certification.

# Pocket Node 0.19.0 — Database Management

- SQLite snapshot backup, download, restore into a new database, standalone file import and full export; bounded storage, integrity checks and no overwrite.
- Table CSV/JSON export and read-only preview for unsupported custom schemas.
- Optional existing MySQL/PostgreSQL connections with TLS verification, per-request credentials, read-only transactions and limited previews.
- Native Save As allowlist extended to database exports; monochrome branding retained.
- Automated SQLite integration and external driver-mock tests; actual external servers and Windows shell remain unverified.

# Pocket Node 0.18.0 — Advanced Hosting

- Explicit local same-origin /api reverse proxy to the active managed Node backend; no arbitrary upstream, LAN/public exposure, WebSocket upgrades or cookie forwarding. Origin, request-size, concurrency and timeout limits.
- Opt-in static website startup recovery retains the assigned local port and project output. Conflicts are reported without stopping unrelated processes. Stop/disable forgets the saved entry.
- Imported LAN TLS expiry warnings and validated hot reload of externally renewed PEM certificate and key. No automatic ACME issuance/renewal.
- Blocks hosting projects overlapping PocketNode-data. Original monochrome branding untouched.
- Tests cover proxy requests and isolation, recovery and conflict handling, and valid/invalid TLS replacement. Windows UI, actual sign-in startup, trusted CA and production security testing remain pending.

# Pocket Node 0.17.0 — Cloud Collections

- Persistent virtual albums and favourites stored locally per selected folder; originals remain in place. Local admin edits collections, authenticated LAN clients can browse them.
- Media library includes supported videos with authenticated byte-range playback and seeking. Playback depends on client codec support.
- Multi-media selection and streamed ZIP download, up to 25 files and 512 MiB, preserving relative names. No temporary ZIP is stored on disk.
- Prevent personal cloud from selecting a folder overlapping PocketNode-data. Keep original monochrome design.
- Tests cover persistent metadata, local/LAN access controls, video ranges, ZIP CRC/content and unsafe path rejection. Native Windows UI and actual codec playback still require device verification.

# Pocket Node 0.16.0 — Drive & Photos

- Independent Drive and Photos workspaces using the same selected storage folder. Original layered Pocket Node logo and monochrome branding retained.
- Drive separates folders and files, preserves nested navigation, grid/list, scoped search, upload and download.
- Photos recursively discovers supported images, groups by modification day, offers month filter, filename/path search, chronological sort, lazy image loading and staged rendering. Viewer can open each original image in Drive.
- Bounded read-only scanning uses the same filesystem sandbox, marks partial scans, and preserves LAN authentication. No duplicate storage, EXIF indexing, thumbnail conversion or video player.
- Windows build and live UI rendering still require device verification.

# Pocket Node 0.15.0 — Personal Cloud Gallery

Theme hotfix: restored original monochrome branding and original Pocket Node layered logo in the cloud interface. No functional or native binary change.

- Responsive cloud file manager with photo grid, list layout, in-folder search and sort, breadcrumb navigation and full-image viewer.
- Preview and download supported existing files without re-upload; improved file metadata, Unicode attachment filenames, content length, and file-handle checks. LAN preview/download still require authentication.
- Native folder picker and explicit Save As for desktop cloud downloads. Existing destination files are not overwritten.
- File previews are lazy-loaded originals up to 30 MiB, not a recursive gallery or separate thumbnail cache. Unsupported images remain downloadable.
- 29 automated backend/protocol tests passed, including pre-existing Unicode filenames and binary downloads over verified local TLS. Windows compilation and actual browser rendering/Save As require device testing; local Chromium binary was unavailable. No production security audit.

# Pocket Node 0.14.0 — SSL, Ports & Authentication Wizard

- Management dashboard automatically selects a free loopback port when the preferred port is occupied, with no process termination.
- Optional automatic port fallback for website hosting; explicitly requested ports remain strict unless selected.
- LAN HTTPS supports importing an existing certificate chain and matching PEM key, validates name, validity, chain order and key, and supports a LAN DNS hostname. Certificate issuance, client trust installation, DNS and automatic renewal are not provided; public hosting with a configured domain handles public HTTPS separately.
- Guided authentication wizard selects or creates a database, configures a supported method, tests real sign-in, then enables protection after a successful session. Advanced settings remain available.
- Windows first-run build can reuse WebView2 SDK libraries from a prior installation.

Validation: 28 backend/protocol tests pass on Linux/Node 24, including occupied ports, certificate validation, pinned TLS and test OTP before enabling protection. Windows compilation, client/browser trust with a real CA, live providers, and on-device rendering still need verification. No production security audit has been performed.

# Pocket Node 0.13.0 — Desktop & Authentication

- Windows WinForms + WebView2 management window with normal window chrome, tray behavior, restricted loopback navigation, and a native hosting folder picker. Hosted site previews go to the system browser.
- First-run Windows compilation from a pinned official WebView2 SDK; no previous-version launcher/installer shipped.
- Production build detection handles quoted paths, UTF-8 BOM, unreadable manifests, mixed-case output folder names and nested conventional browser builds. Multiple valid outputs still require explicit selection.
- All running sites now appear in Authentication. LAN HTTP requests to configure authentication are refused with a clear explanation.
- Optional LAN HTTPS listener with IP-bound temporary self-signed certificate, displayed SHA-256 fingerprint, secure session cookies, email/SMS OTP only, no OAuth on private LAN IPs. Restart preserves same certificate and sessions; stop/start regenerates certificate. Never sign in unless the certificate is independently verified.
- Existing Google, OAuth, cloud, backend, database, public hosting and static hosting regression coverage retained.

Validation: 25 backend automated tests pass on Linux/Node 24; includes simulated LAN and actual local TLS with certificate verification, mock OTP delivery, restart, and prior authentication/public-connector fixtures. Windows compilation, runtime rendering, Novamart's actual source directory, physical phone/browser compatibility, and live provider delivery remain unverified. No production security audit has been performed.

## 0.12.0 — Smart Hosting
Framework recognition, production output selection and preflight diagnostics; trusted npm build and cancellation; SPA fallback; same-address restart, live request logs; existing LAN QR workflow.
