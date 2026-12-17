# Staging setup runbook

> **Fast path (review link only):** with a Cloudflare API token available (Workers Scripts Edit, D1 Edit, Workers R2 Storage Edit), run `bash scripts/deploy-staging.sh`. It creates the database and bucket, fills in `wrangler.jsonc`, loads synthetic data, sets the review sign-in secrets, deploys, and prints the link. Staging then uses the built-in **review sign-in** (synthetic `@example.test` accounts only, switched off in production). The steps below switch staging to Microsoft 365 sign-in and real test emails.

Work through these steps in order. Each step names who does it and how you know it worked. Steps marked **(Claude)** are ones Claude can do in a session once the values exist. Nothing here touches production.

Estimated time: about half a day, mostly waiting for DNS (Resend) and Microsoft 365 admin access.

---

## Step 0: Decide three things first

| Decision | Recommendation | Why it matters |
| --- | --- | --- |
| **Staging web address** | **Decided: the free workers.dev address**, `https://arsela-feedback-hub-staging.<account-subdomain>.workers.dev`. Step 1 shows how to find `<account-subdomain>` | The sign-in redirect URI and email links use it. Changing it later means updating Entra too |
| **Who has the Microsoft 365 / Entra admin role** | Whoever manages Arsela's Microsoft 365 tenant | Only they can register the sign-in app (Step 2) |
| **Test accounts for role testing** | 4 Microsoft 365 test users in the Arsela tenant, e.g. `fh.test.reporter@`, `fh.test.dev@`, `fh.test.tester@`, `fh.test.viewer@` | The synthetic `@example.test` accounts only work with the local mock sign-in. Staging needs real mailboxes that Microsoft verifies |

> **Invited testers outside Arsela (e.g. sister-company staff on other email systems):** Entra guest accounts may not get `xms_edov` from Microsoft, so they would be refused. That is the safe default. If the pilot needs them, choose one of these before Step 2: (a) give them Arsela tenant accounts, or (b) put Cloudflare Access with email one-time PIN in front as the identity provider. Option (b) needs no code change.

---

## Step 1: Cloudflare account (Rubiey or Keith)

1. Log in at dash.cloudflare.com with the Arsela-owned account (or create one under an Arsela address).
2. On your laptop, in a clone of the repository:
   ```bash
   npm install
   npx wrangler login
   npx wrangler d1 create feedback-hub-staging
   npx wrangler r2 bucket create feedback-hub-evidence-staging
   ```
3. Copy the `database_id` printed by the first command into `wrangler.jsonc` under `env.staging.d1_databases`.
4. Do **not** turn on public access for the R2 bucket.
5. Find the account's workers.dev subdomain: in the Cloudflare dashboard, open **Workers & Pages**. The right-hand panel shows **Subdomain**, e.g. `arsela.workers.dev`. On first use it asks you to choose one; pick something like `arsela`. Your staging address is then:
   `https://arsela-feedback-hub-staging.<subdomain>.workers.dev`
   (for example `https://arsela-feedback-hub-staging.arsela.workers.dev`). Use this exact address in Steps 2 and 4.

✅ Done when `npx wrangler d1 list` shows `feedback-hub-staging`, `npx wrangler r2 bucket list` shows the bucket, and you have written down the staging address.

---

## Step 2: Microsoft 365 sign-in (Entra admin)

1. Go to **entra.microsoft.com → App registrations → New registration**.
   - Name: `Arsela Feedback Hub (staging)`
   - Account types: **Accounts in this organizational directory only**
   - Redirect URI, platform **Web**: `https://<staging address>/auth/callback`
2. Under **Certificates & secrets → New client secret** (24 months), copy the **Value** right away. It is shown once.
3. Under **Token configuration → Add optional claim → ID**, tick `email` and `xms_edov`. Accept the prompt to add the Microsoft Graph `email` permission.
4. Under **API permissions**, select **Grant admin consent** so staff don't see a consent prompt.
5. From **Overview**, note the **Application (client) ID** and **Directory (tenant) ID**.
6. Confirm both admin mailboxes exist with these exact addresses: `rubieysuhaimi@arselaresources.com.au` and `keithsymondson@arselaresources.com.au`.
7. Create the test users from Step 0.

✅ Done when you have the client ID, tenant ID and secret value. Keep the secret value private: only paste it into the command in Step 4.

---

## Step 3: Resend email (Rubiey)

1. Go to **resend.com → Domains → Add domain**: `notify.arselaresources.com.au` (a subdomain keeps Arsela's main mail reputation separate).
2. Add the DNS records Resend shows (SPF, DKIM, and MX for bounces) wherever `arselaresources.com.au` DNS is managed. Wait for **Verified**, usually minutes and up to a few hours.
3. Under **API Keys → Create API key**: name `feedback-hub-staging`, permission **Sending access**, domain `notify.arselaresources.com.au`.
4. Choose 1–3 **test inboxes** that should receive every staging email, e.g. your own mailbox.

✅ Done when the domain shows **Verified** and you have the API key. Keep the key private: only paste it into the command in Step 4.

---

## Step 4: Fill in configuration and secrets (Rubiey, with Claude for the file edit)

1. In `wrangler.jsonc` → `env.staging.vars`, set these values. **(Claude)** can make this edit and push it if you send the non-secret values:

   | Variable | Value |
   | --- | --- |
   | `APP_BASE_URL` | `https://<staging address>` |
   | `OIDC_ISSUER` | `https://login.microsoftonline.com/<tenant ID>/v2.0` |
   | `OIDC_CLIENT_ID` | client ID |
   | `OIDC_ALLOWED_TENANT_ID` | tenant ID |
   | `EMAIL_FROM` | `Arsela Feedback Hub <feedback@notify.arselaresources.com.au>` |
   | `EMAIL_TEST_RECIPIENTS` | the test inboxes, comma-separated |
   | `EMAIL_MODE` | `redirect` (already set: every email goes only to the test inboxes) |

2. Store the secrets from your own terminal. Each command prompts for the value. Never put them in chat, files or commits.
   ```bash
   npx wrangler secret put OIDC_CLIENT_SECRET --env staging
   npx wrangler secret put RESEND_API_KEY --env staging
   ```

✅ Done when `npx wrangler secret list --env staging` shows both names.

---

## Step 5: Create the database and deploy (Rubiey)

```bash
npm test                                                     # should report 32 passed
npx wrangler d1 migrations apply DB --remote --env staging   # creates tables, 4 companies, 8 apps, 2 admins
npm run build:web
npx wrangler deploy --env staging
```

`wrangler deploy` prints the workers.dev address at the end. It must match `APP_BASE_URL` exactly; if it doesn't, fix `APP_BASE_URL` and the Entra redirect URI, then deploy again.

✅ Done when `https://<staging address>` shows the Arsela sign-in page with **Sign in with Microsoft 365**.

---

## Step 6: Activate the two admins (Rubiey and Keith, a few minutes each)

1. Each of you opens the staging address and signs in with your work account.
2. Check that **Admin** appears in the top bar and the queue loads.
3. Rubiey opens **Admin → Users & access** and confirms both admins show **Verified** and **Admin**.

If sign-in shows *"has not verified your email address"*, the `xms_edov` claim is missing: repeat Step 2.3. If it shows *"different organisation"*, the tenant ID in Step 4 is wrong.

✅ Done when both of you are signed in as admins. This is milestone 1, live.

---

## Step 7: Load test data and run the acceptance checks (Rubiey, Keith, testers)

1. Load the synthetic scale data (staging only):
   ```bash
   node scripts/gen-fixtures.mjs > fixtures/synthetic.sql
   npx wrangler d1 execute DB --remote --env staging --file fixtures/synthetic.sql
   ```
   This adds 2 test apps (10 in total) and 120 active synthetic tickets.
2. In **Admin → Users & access**, invite the Step 0 test users and grant them roles. For example, the reporter gets Reporter on Maida Vale × all apps; the developer gets Developer on all.
3. Work through the table and tick each line in `docs/ACCEPTANCE.md`:

| Check | Who | What to look for |
| --- | --- | --- |
| Staff blocked from admin | test reporter | No **Admin** link; `/admin` says *Admin access required* |
| Company isolation | test reporter (Maida Vale only) | No SFR tickets in the queue, search or counts; an SFR ticket link says *Issue not found* |
| Quick-log on phone | test reporter, real iPhone (Safari) and Android (Chrome) | Save button stays visible with the keyboard open; 2+ screenshots upload; reference shown |
| Workflow | coordinator → developer → tester | Fail returns the ticket to In Progress; pass, then close; reopen keeps the history |
| Emails | any | Test inboxes get exactly 1 per admin per new ticket, 1 per update, 1 per closure. **Admin → Email log** shows `sent` |
| Routing and hand-off | admin | New CoProjecta ticket goes to Rubiey; **Hand off to secondary** emails the secondary |
| Scale | admin | Dashboard tiles match list totals with 10 apps / 120 tickets |
| Laptops | anyone | Chrome, Edge and Safari: filter, assign and update using only the keyboard |
| Sign-out | anyone | After **Sign out**, back button or reload shows the sign-in page |

✅ Done when every line passes. Record any failures in the acceptance record; **(Claude)** can fix them in a session.

---

## Step 8 (optional): GitHub App

Only if you want GitHub issue creation in the pilot. See `docs/SETUP.md` §5. It needs a GitHub organisation owner to create the app, install it on one test repository, and run `npx wrangler secret put GITHUB_APP_PRIVATE_KEY --env staging`.

---

## Step 9: Pilot, then production

1. The sponsor nominates the pilot reporters and testers from at least two companies. Invite them in Admin.
2. When the pilot is signed off, repeat Steps 1–5 with the `production` names. In production, `EMAIL_MODE` is `live`, and a separate Entra app registration and Resend key are recommended. **Do not** load fixtures.
3. Claude will not deploy to production or send real notifications without your explicit go-ahead.

## If something goes wrong

- **Roll back the app:** `npx wrangler rollback --env staging`, which restores the previous deployment.
- **Roll back data:** `npx wrangler d1 time-travel restore DB --env staging --timestamp <ISO time>`.
- **Start staging fresh:** delete and recreate the D1 database, then re-run Step 5.
