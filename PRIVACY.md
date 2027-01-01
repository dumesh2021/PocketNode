# Privacy Policy · PocketNode

**Last updated:** 1 January 2027 · **PocketNode v0.23.0** · **Publisher:** Neuradesk

PocketNode is a self-hosted server management application developed by Neuradesk. This notice describes how the application handles information. A website or service operated by an individual PocketNode user may have its own privacy notice and practices.

## 1. Information on your computer

The app reads hardware and network information, selected folder paths, storage, and service status to display its dashboard. Website files, cloud files, databases, node preferences, configuration, local audit events, and backups remain on your device or storage that you choose. No Neuradesk account is required, and this version does not send telemetry, analytics, or user files to Neuradesk. The Node runtime, Windows launcher, and local web dashboard run locally on your own computer.

## 2. Personal cloud and hosted content

When you enable Wi-Fi sharing, authorized clients can view and download files in the folder you choose, and can upload if you enable that permission. File and media metadata are displayed to those clients. Cloud sessions use a temporary password and an HTTPS certificate; you must verify its fingerprint. Personal cloud is intended for the same private network. Website hosting can make selected website files available locally, to your LAN, or to the public when you enable a supported public tunnel. Do not select sensitive, system, or credential folders.

## 3. Authentication, credentials and third parties

When you configure website sign-in, user identity information such as provider identifier, name, email, and sign-in time may be stored in the selected local users database. Optional OAuth, email, SMS, and Cloudflare services exchange the data needed for those functions with their respective providers. External database connections also exchange information with the server you select. Optional downloadable plugins (such as `cloudflared` from GitHub Releases or database drivers from npm) are downloaded only upon explicit user action with checksum verification. Providers have their own policies and may charge fees. API secrets are kept in memory by default; supported provider secrets may be encrypted locally if you explicitly save them in an unlocked credential vault.

## 4. Local logs and retention

The app keeps bounded local service and security diagnostics. Site access logs and backend logs may contain information supplied by requests or your application. Authentication profiles, saved preferences, configuration, and backups remain on your device until you remove them. Exiting the app stops its managed services and clears active in-memory sessions; it does not erase saved files. Uninstall preserves shared user data, and you can review or remove it when appropriate.

## 5. Controls and limitations

You choose which folders, services, plugins, and providers to enable. Stop sharing or publishing to revoke access through the managed service; remote recipients may retain copies already received. Do not share passwords, tokens, or logs containing personal information. Your operating-system permissions, drive encryption, backups, and security settings are your responsibility.

## 6. Contact and changes

For questions about PocketNode, contact Neuradesk through the official repository and support channel:
- **Repository & Support:** https://github.com/dumesh2021/PocketNode/issues

For information collected by a hosted website, contact that website's operator. This notice may be updated as features change.
