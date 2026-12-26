# Security policy

Pocket Node is currently a development-stage local server manager (v0.23.0). It is not production-security audited. Do not expose sensitive files or services to the public internet until the applicable security controls have been reviewed and tested.

## Reporting
Report suspected vulnerabilities privately to the repository maintainer, using GitHub private vulnerability reporting if enabled. Do not post credentials, private keys, user data, or exploit details in public issues. Include the affected version and a safe description of the issue.

## Current scope
The desktop dashboard is restricted to loopback; LAN cloud shares require a session and have a read-only option. Collection names and favourites are visible to authenticated shares; changes require the local admin. Cloud rejects folders overlapping the application data directory. Media and archive fetches reuse authenticated file access checks. Imported TLS certificates must be trusted by the client. The signature/trust of temporary self-signed certificates must be independently verified. Authentication for hosted static files does not automatically protect a separate backend API. The same-origin API proxy is restricted to the explicitly attached managed local backend, excludes LAN/public hosting, and strips cookies. It is not a substitute for backend authorization. Only local static sites are eligible for opt-in recovery; provider keys and public tunnels are not restored. Only run trusted source projects. The repository contains source and test fixtures, not user data or live provider secrets.

## Release readiness
Windows runtime verification, dependency scanning, threat modeling, security regression testing, credential vault on-device verification, access-control review and signed release distribution remain pending. Report suspected security issues even if the affected feature is provisional.


## Database management
Database imports and exports are restricted to the local dashboard. Imports require explicit trust and reject active schema objects; they are not a general-purpose sandbox for untrusted SQLite files. Snapshots can contain sensitive data, are not encrypted by the app and must be protected on disk. External database access requires an existing trusted server and read-only role; use verified TLS remotely. Credentials are not persisted. Optional external drivers have not been exercised against real servers in this environment.

## v0.20.0 security controls and limitations
Optional provider secret vault uses authenticated encryption and scrypt; it is locked at startup and opt-in per credential. Account IDs and other configuration remain local and unencrypted. The vault is not an OS keychain and does not prevent code execution by another process under the same user. Only the dashboard write API enforces the SQLite write-protection switch; actual database-server RBAC and OS file permissions are outside its scope. Request counters are fixed-window, process-local and bounded; public tunnels can share a peer address. The audit log records fixed event categories and outcomes only and is not tamper-resistant. Firewall profile status is informational; Pocket Node never changes Windows firewall policy automatically. Full independent review, Windows runtime tests and actual provider/DB integration tests are outstanding.
