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
