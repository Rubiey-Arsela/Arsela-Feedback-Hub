# Arsela App Hub

An internal directory where staff find and open Arsela apps on laptops, iPhones and Android phones, with one clear route to Arsela Feedback Hub. Built to the *Arsela App Hub SOW (draft for review)* and its design mockup.

**Live:** https://arsela-app-hub.arsela.workers.dev

It is a separate Cloudflare Worker, built with the same stack as Feedback Hub: Hono, Preact, D1, Vitest and Playwright.

| | |
| --- | --- |
| Directory | `/`: searchable cards, the **Report an issue or share feedback** button and a highlighted Feedback Hub card |
| Admin | `/admin`: add, edit, reorder, hide and delete apps; logos; install options |
| Handover | [docs/HANDOVER.md](docs/HANDOVER.md): what was tested, what to confirm before launch, and how to deploy |

## Preview locally

```bash
cd app-hub
npm install
npm run dev
```

Open <http://127.0.0.1:8790>. `npm run dev` builds the page, creates local databases, and seeds two **synthetic, local-only** accounts:

| Account | Password | Can do |
| --- | --- | --- |
| `admin@example.test` | `local-admin-password` | Everything, including `/admin` |
| `staff@example.test` | `local-staff-password` | See the directory; refused at `/admin` |

`newstarter@example.test` is still on a starting password, so the App Hub sends it to Feedback Hub first.

## Tests

```bash
npm run typecheck
npm test
npm run e2e
```

`npm test` runs the server tests. `npm run e2e` runs the browser tests on laptop, iPhone and Android viewports in Chromium, against a fresh local server.

## How it fits with Feedback Hub

- **Sign-in is Feedback Hub's.** The App Hub reads (and never writes) the Feedback Hub `users` table through a second D1 binding, `IDENTITY_DB`.
  - Staff sign in with the same email and password as Feedback Hub.
  - **Admins are Feedback Hub admins** (`users.is_admin`), checked on the server on every request.
  - Deactivating someone, removing admin rights or changing a password in Feedback Hub takes effect in the App Hub straight away.
  - First-time staff set their password in Feedback Hub.
- **Directory data is the App Hub's own:** apps, install options, logos, sessions and the audit log live in `HUB_DB`. Nothing is added to the Feedback Hub database.
- **Who can open which app** is set in the App Hub (`hub_domains`, `hub_domain_rules`, `hub_user_access` and `hub_apps.open_to_all`). The order of precedence is: admin, then the person's block, then the person's allow, then open to everyone, then their email's company. See `src/worker/access.ts` and the table in `docs/HANDOVER.md`.
- **Each listed app still has its own sign-in.** The App Hub hides links a person can't use, but the apps don't check it yet (next phase: "Sign in with Arsela").

## Configuration (`wrangler.jsonc`)

| Setting | Purpose |
| --- | --- |
| `FEEDBACK_HUB_URL` | Where the feedback button and the Feedback Hub card go. Set per environment. |
| `DIRECTORY_ACCESS` | `open`: anyone with the link sees the directory. `signed_in`: staff sign in first. Admin always needs sign-in. |
| `SESSION_TTL_HOURS` | Session length. "Keep me signed in" lasts 30 days. |
