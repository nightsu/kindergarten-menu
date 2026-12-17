# Security Policy

## Reporting a Vulnerability

If you discover a security vulnerability in `kabu-menu` (`kindergarten-menu`), please **do not** open a public GitHub issue with exploit details.

Instead, report it privately via GitHub Security Advisories (or contact the repository maintainer directly) with:
- A clear description of the vulnerability and affected endpoints/files
- Steps to reproduce or a minimal proof of concept
- Any suggested remediation

We aim to acknowledge reports within 72 hours and ship a fix promptly.

## Production Deployment Security Checklist

Before exposing `kabu-menu` on the public internet, verify every item below:

1. **Strong Secrets (Fail-Fast Enforced)**
   - `NODE_ENV=production` refuses to boot unless `ADMIN_PASSWORD` is at least 10 characters and `SESSION_SECRET` is at least 32 characters (`openssl rand -hex 32`).
   - Rotating `ADMIN_PASSWORD` immediately invalidates all existing admin sessions (HMAC signing keys bind to `SESSION_SECRET`, password hash, and `session_version`).
2. **Loopback Binding + Reverse Proxy TLS**
   - Keep `HOST=127.0.0.1` (native) or `127.0.0.1:3000:3000` (Docker) so Node never listens directly on public interfaces.
   - Terminate TLS 1.2/1.3 in Nginx with Certbot and set `TRUST_PROXY=true` only when Nginx overwrites `X-Real-IP`.
3. **Privacy & Crawlers**
   - Keep `hideSchoolName: true` (default) in `/admin` settings so kindergarten names are masked from public responses.
   - Configure `FAMILY_PASSCODE` if you want to restrict public viewing and original menu photos to family members via a zero-friction `?k=` share link.
   - Never commit `.env`, `data/`, `backups/`, `*.db*`, or real menu photos (`fixtures/local/`) to Git.
4. **Scoped Automation & Least Privilege**
   - `SHORTCUT_DRAFT_TOKEN` is intentionally restricted to creating `MenuDraft`s (`POST /api/admin/drafts/parse`); it can never publish menus, roll back revisions, or change settings.
   - Store backups outside `DATA_DIR` with `umask 077` (`0700` directories, `0600` database and image files).
