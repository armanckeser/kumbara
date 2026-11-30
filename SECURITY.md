# Security Policy

Kumbara is built for one household on a server the household runs. One install holds one household's data, and everyone who signs in sees the same data.

## Reporting a vulnerability

Report security problems privately through GitHub Security Advisories:

**[Report a vulnerability](https://github.com/armanckeser/kumbara/security/advisories/new)**

Please do not open a public issue for anything security-sensitive.

## Running Kumbara safely

- Sign-in is off until you set `AUTH_PASSWORD`, or turn on OIDC with `AUTH_ENABLED=1`. Without one of them, anyone who can reach the app port can read your bank data. If something in front of Kumbara (Authelia, Authentik, a VPN-only port) already decides who gets in, that works too.
- Only the app port is published. Postgres and Electric are reachable only on the stack's own Docker network. Set `DB_PASSWORD` before the first start.
- Your SimpleFIN access URL is stored in your own database. Anyone with that URL can read your transactions, so treat database backups like bank statements.
- The README's [Security and privacy](README.md#security-and-privacy) section lists every request Kumbara makes outside your server.

## Secrets in development

Development secrets (the SimpleFIN access URL, VAPID keys, database credentials) live in `app/server/.env`, which is git-ignored. Never commit real values.
