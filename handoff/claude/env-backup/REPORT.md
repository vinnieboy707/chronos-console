# Encrypted per-device .env backups on Drive (accepted 2026-11-28, in dev for 2.9.24)
- chronos env backup / restore / --common / --auto. scrypt + AES-256-GCM, authenticated header; private keys never included; one passphrase for all devices.
- The daemon hook still has to be placed (see the cell report): require("./envbackup.cjs").watch(...)
- Tests: 8/8. 16 planted bugs, all caught. Not yet run against a real Drive.
