# Setup and deployment guide

Arsela Feedback Hub is one Cloudflare Worker (TypeScript, Hono) with:

- **D1** for issue records
- a **private R2 bucket** for screenshots (served only through the Worker, after a permission check)
- **static assets** for the single-page app (Preact)
- a **cron trigger** every 5 minutes that retries notification emails

Environments are set in `wrangler.jsonc`: top level = local development, `env.staging`, `env.production`.
Each environment has its own database and bucket. Never load `fixtures/synthetic.sql` into production.

## 1. Local development

```bash
npm install
cp .dev.vars.example .dev.vars
npx wrangler d1 migrations apply DB --local
node scripts/gen-fixtures.mjs > fixtures/synthetic.sql
npx wrangler d1 execute DB --local --file fixtures/synthetic.sql
npm run mock-idp          # terminal 1: local-only test sign-in on :8788
npm run dev               # terminal 2: app on http://localhost:8787
```

The mock identity provider (`tools/mock-idp.mjs`) runs the **real** OIDC code path: code flow, PKCE, RS256 ID tokens and a JWKS endpoint. It can sign in as any synthetic account, or as an unverified email to test refusals. It is never deployed. Staging and production point `OIDC_ISSUER` at Arsela's real identity provider.

Tests:

```bash
npm test                  # 32 API/integration tests inside the Workers runtime (D1 + R2)
npm run e2e               # Playwright browser tests on iPhone, Android and laptop viewports (fresh local DB each run)
npm run typecheck
```

## 2. Sign-in provider (needed to activate Rubiey and Keith)

The app works with any OpenID Connect provider. Microsoft Entra ID (Microsoft 365) is recommended because Arsela email runs on `arselaresources.com.au`.

### Microsoft Entra ID

1. Entra admin centre → **App registrations → New registration**
   - Name: `Arsela Feedback Hub (staging)`. Repeat later for production.
   - Supported account types: **Accounts in this organizational directory only** (single tenant).
   - Redirect URI (Web): `https://<staging-host>/auth/callback`
2. **Certificates & secrets → New client secret**. Copy the value. It is the `OIDC_CLIENT_SECRET`.
3. **Token configuration → Add optional claim → ID token**: add `email` and `xms_edov`.
   `xms_edov` tells the app the email's domain is verified by its owner. Without it, or `email_verified`, **nobody can sign in**. This is deliberate: an unverified email never grants access.
4. Note the **Directory (tenant) ID** and **Application (client) ID**.
5. Make sure both admin mailboxes exist in that tenant with these exact addresses:
   `rubieysuhaimi@arselaresources.com.au` and `keithsymondson@arselaresources.com.au`.

In `wrangler.jsonc` → `env.staging.vars` (and later `env.production.vars`):

| Variable | Value |
| --- | --- |
| `APP_BASE_URL` | `https://<staging-host>` (no trailing slash) |
| `OIDC_ISSUER` | `https://login.microsoftonline.com/<tenant-id>/v2.0` |
| `OIDC_CLIENT_ID` | Application (client) ID |
| `OIDC_ALLOWED_TENANT_ID` | Directory (tenant) ID (blocks accounts from other tenants) |
| `OIDC_PROVIDER_LABEL` | `Microsoft 365` |

Secret, never committed:

```bash
npx wrangler secret put OIDC_CLIENT_SECRET --env staging
```

Google Workspace, Okta or Cloudflare Access (as an OIDC SaaS app) also work. They must send `email_verified: true`.

### How admin access is granted

- The two launch admins are seeded by `migrations/0002_launch_data.sql` as **invited** accounts. They are also listed in `BOOTSTRAP_ADMIN_EMAILS`, which is server configuration.
- Admin rights take effect only after the person signs in through the provider **and** the provider reports that exact email address as verified. The account is then bound to the provider's subject ID. Another identity presenting the same email later is refused.
- A matching domain, a look-alike address, or a role, group or header sent by the browser never grants admin access. These cases are covered by tests in `tests/auth.test.ts`.
- There are no passwords and no shared accounts.

## 3. Cloudflare resources

```bash
npx wrangler login
npx wrangler d1 create feedback-hub-staging          # paste database_id into env.staging
npx wrangler r2 bucket create feedback-hub-evidence-staging
npx wrangler d1 migrations apply DB --remote --env staging
npx wrangler deploy --env staging
```

Keep the R2 bucket private: do **not** enable public access or an r2.dev URL. Repeat for production with the `production` names when you approve the release.

## 4. Email (Resend)

1. In Resend, **Domains → Add domain** with an Arsela domain or subdomain (e.g. `notify.arselaresources.com.au`). Add the DNS records it shows and wait for **Verified**.
2. **API Keys → Create API key** with *Sending access*, restricted to that domain.
3. Store it as a secret. Do not paste it into chat, code or `wrangler.jsonc`:
   ```bash
   npx wrangler secret put RESEND_API_KEY --env staging
   ```
4. Set `EMAIL_FROM`, e.g. `Arsela Feedback Hub <feedback@notify.arselaresources.com.au>`.

`EMAIL_MODE` controls delivery:

| Mode | Behaviour | Use |
| --- | --- | --- |
| `log` | Records each email in the outbox; nothing is sent | local, tests |
| `redirect` | Sends every email to `EMAIL_TEST_RECIPIENTS` only, subject tagged with the real recipient | staging |
| `live` | Sends to real recipients. **Refused unless `ENVIRONMENT=production`** | production |

Every email is saved as a job in the same database transaction as the ticket change, sent after commit, and retried by the cron with backoff. The job key is sent as Resend's `Idempotency-Key`, so retries never duplicate. Admins can see every email under **Admin → Email log**.

## 5. GitHub App (optional, per app)

1. GitHub → Arsela organisation → **Settings → Developer settings → GitHub Apps → New**.
   - Repository permissions: **Issues: Read and write**, **Metadata: Read-only**. Nothing else.
   - No webhook needed.
2. Generate a private key (`.pem`). Install the app **only** on the approved repositories.
3. Set `GITHUB_APP_ID` in `wrangler.jsonc`, then:
   ```bash
   npx wrangler secret put GITHUB_APP_PRIVATE_KEY --env staging < arsela-feedback-hub.private-key.pem
   ```
   Both PKCS#1 (GitHub's default) and PKCS#8 keys are accepted.
4. In the app: **Admin → Applications → Edit → GitHub repository → Connect & test**.

Only the reviewed title, description and the Feedback Hub reference are sent to GitHub. Reporter details, comments and screenshots stay in the tracker.

## 6. Restoring data

- D1 keeps 30 days of point-in-time history (Time Travel):
  `npx wrangler d1 time-travel info DB --env production`, then
  `npx wrangler d1 time-travel restore DB --env production --timestamp <ISO time>`.
- Export a copy: `npx wrangler d1 export DB --remote --env production --output backup.sql`.
- Screenshots in R2 are never deleted by the app. Back them up with `rclone` or R2 replication if required.

## 7. Deploying updates

```bash
npm test && npm run e2e
npx wrangler d1 migrations apply DB --remote --env staging
npx wrangler deploy --env staging
# after sign-off:
npx wrangler d1 migrations apply DB --remote --env production
npx wrangler deploy --env production
```
