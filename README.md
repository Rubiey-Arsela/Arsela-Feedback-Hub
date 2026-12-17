# Arsela Feedback Hub

Internal tracker for bugs and feature requests across Arsela Resources and participating companies. It has a quick-log modal, a single-page triage queue, a testing and closure workflow, screenshots, Resend email notifications and optional per-app GitHub issues.

Stack: TypeScript · Hono · Cloudflare Workers · D1 · private R2 · Preact. Sign-in uses Arsela's managed identity provider (OpenID Connect).

- [Setup and deployment](docs/SETUP.md): local development, identity provider, Cloudflare, Resend, GitHub App, restores
- [Admin guide](docs/ADMIN_GUIDE.md)
- [User guide](docs/USER_GUIDE.md)
- [Staging setup runbook](docs/STAGING_RUNBOOK.md): step-by-step, in order
- [Acceptance record](docs/ACCEPTANCE.md)

Quick start (local, synthetic data only):

```bash
npm install && cp .dev.vars.example .dev.vars
npx wrangler d1 migrations apply DB --local
node scripts/gen-fixtures.mjs > fixtures/synthetic.sql && npx wrangler d1 execute DB --local --file fixtures/synthetic.sql
npm run mock-idp   # in one terminal
npm run dev        # in another, then open http://localhost:8787
```
