# Security policy

Pocket Node is currently a development-stage local server manager (v0.17.0). It is not production-security audited. Do not expose sensitive files or services to the public internet until the applicable security controls have been reviewed and tested.

## Reporting
Report suspected vulnerabilities privately to the repository maintainer, using GitHub private vulnerability reporting if enabled. Do not post credentials, private keys, user data, or exploit details in public issues. Include the affected version and a safe description of the issue.

## Current scope
The desktop dashboard is restricted to loopback; LAN cloud shares require a session and have a read-only option. Collection names and favourites are visible to authenticated shares; changes require the local admin. Cloud rejects folders overlapping the application data directory. Media and archive fetches reuse authenticated file access checks. Imported TLS certificates must be trusted by the client. The signature/trust of temporary self-signed certificates must be independently verified. Authentication for hosted static files does not automatically protect a separate backend API. Only run trusted source projects. The repository contains source and test fixtures, not user data or live provider secrets.

## Release readiness
Windows runtime verification, dependency scanning, threat modeling, security regression testing, credential storage hardening, access-control review and signed release distribution remain pending. Report suspected security issues even if the affected feature is provisional.
