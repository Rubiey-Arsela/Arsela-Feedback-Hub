# Arsela App Hub: MVP handover

**Status, 17 Dec 2026: live** at **https://arsela-app-hub.arsela.workers.dev** (owner decision: deploy straight to live, no staging copy).
Worker `arsela-app-hub`, App Hub database `app-hub`; sign-in reads the live Feedback Hub accounts.
Live checks on 17 Dec 2026:
- page, styles and icons served;
- all seven apps listed with the expected links, with Haqsetara's link confirmed;
- admin API refuses signed-out requests (401);
- sign-in reads Feedback Hub accounts (a made-up address got the normal "incorrect" reply);
- three columns on a laptop and one on an iPhone, search working, no page errors.

## Who can open which app (live 17 Dec 2026)

Everyone sees every card. Whether a card shows "Open app" depends on who is signed in:

| Who | Can open |
| --- | --- |
| Anyone, signed in or not | Arsela Feedback Hub |
| @arselaresources.com.au | Every app |
| @maidavale.com.my | CoProjecta, Beacon by Arsela, Costentra, Coordinatra, Maida Vale Weekly Brief |
| @meridienone.ai, @sfr.com.my | CoProjecta, Beacon by Arsela, Costentra, Coordinatra |
| Admins (Feedback Hub admins) | Every app |
| Anyone else | Feedback Hub only |

- Signed-out visitors see "Sign in to open" on the other cards. Signed-in staff see a lock and "Request access" (which goes to Feedback Hub) on apps they can't open.
- Admins change a company's apps under **Manage apps → Edit → Who can open it**, and allow or block one app for one person under **People and access**. A person's allow or block wins over their company's setting, and every change is in the audit log.
- Links to apps a person can't open are not sent to their browser. **This is not yet a lock inside the apps themselves:** anyone who already knows an app's address can still go there and use that app's own sign-in. Making the apps check the App Hub ("Sign in with Arsela") is the next phase, and Keith's apps (Coordinatra, Costentra, WiraSafe, Haqsetara) need his changes for it.
- Checked live after deploying: the database rules match the table above, signed-out visitors get only Feedback Hub's link, the People API refuses signed-out requests (401), and the page shows no errors on a laptop or a phone.

## Sign in with Arsela (phase 2, started 17 Dec 2026)

The App Hub is now a sign-in provider (OpenID Connect) for the listed apps, live at
`https://arsela-app-hub.arsela.workers.dev/.well-known/openid-configuration`.

- **How it works:** an app sends people to the App Hub to sign in. Anyone already signed in to the App Hub goes straight back with no password prompt. People who may not open that app (see the access table above) get a "You don't have access" page, and the app receives nothing.
- **Access is checked again** when the app collects the sign-in and every time it asks who the person is. A block in **People and access** therefore applies at the app's next check.
- **Turning it on for an app:** **Manage apps → Edit → Sign in with Arsela**. Enter the app's return address. The client ID and a one-time client secret are then shown for the app's developer.
- **The signing key** is the Worker secret `OIDC_PRIVATE_JWK` (a private RSA key, set on 17 Dec 2026). Replacing it signs everyone out of connected apps the next time those apps check.
- **email_verified is false** in what the App Hub sends. Feedback Hub's interim password sign-in does not prove that a person owns the inbox, because anyone with the shared starting password can claim an unused company address. Fix this (one-time email codes, or Microsoft 365) before relying on email domains for anything sensitive.

| App | Status |
| --- | --- |
| CoProjecta | **Live since 18 Dec 2026.** Its card opens `https://coprojecta.pages.dev/api/auth/arsela/start`, so people signed in to the App Hub go straight in. It matches people by email to their existing CoProjecta account and never creates accounts. Code is on branch `claude/vigilant-fermat-030cfu` in the coprojecta repo (not yet merged to main). |
| Beacon by Arsela | **Live since 18 Dec 2026, Sign in with Arsela only (no Beacon passwords).** Beacon's server now checks sign-in for all its data; before this, its data and user passwords could be read and changed by anyone with the link. People must also be Active in Beacon's Admin > Users (matched by email). Merged into Beacon's main branch, which Cloudflare builds automatically. |
| Maida Vale Weekly Brief | Staff tab has "Sign in with Arsela" (code on branch `claude/vigilant-fermat-030cfu` in the weeklybrief repo). Arsela sign-ins are view-only unless the email is in `app_settings.arsela_editor_emails`. Reader Access (name + shared code) is unchanged. Live since 18 Dec 2026 (Pages deployment 429beac4). The App Hub card opens `/auth/arsela/start` (migration 0016). |
| Coordinatra, Costentra, WiraSafe, Haqsetara | Keith's apps: his changes are needed |
| Arsela Feedback Hub | Stays the source of accounts for now (the App Hub reads its users), so it does not use Sign in with Arsela |

An admin sign-in on the live site has not been tried yet: Rubiey or Keith should sign in at `/admin` with their Feedback Hub password.

## What was delivered

- **Directory (`/`)**
  - Arsela navy and electric-blue styling from the mockup.
  - Three columns on laptops, two on tablets and one on phones.
  - Live search by name, description or category, with an empty state.
  - Each card has its icon, name, one-line description and **Open app**. The whole card is the link, and it opens in a new tab.
- **Feedback**
  - **Report an issue or share feedback** sits at the top on every screen size.
  - The Arsela Feedback Hub card is listed first and highlighted.
  - Both go to the `FEEDBACK_HUB_URL` setting.
- **Install options**
  - Hidden unless an admin has added an option *and* ticked that it is checked and approved.
  - Supported: App Store (only `apps.apple.com` or `testflight.apple.com`), Google Play (only `play.google.com`), Windows and macOS downloads (HTTPS), and browser install instructions.
  - Only the platforms configured for an app are listed, and the visitor's own platform is listed first.
  - None are configured yet, including CoProjecta.
- **Admin (`/admin`)**
  - Add, edit, reorder (up and down buttons), hide and show apps. Hidden apps can be deleted.
  - Fields: name, description, optional category, launch URL (or "use the Feedback Hub address"), placeholder text when there is no link, built-in icon or uploaded logo (PNG, JPEG or WebP, up to 256 KB), highlight, visibility, and install options.
  - Changes are stored in D1 and survive reloads. Each change is recorded in `hub_audit`.
- **Access**
  - Uses the Feedback Hub sign-in and admin list (see the README).
  - Admin rights are enforced on the server.
  - Changes need same-origin requests with the App Hub request header. Sign-in failures are rate limited.

### Icons

- The **Feedback Hub** card uses its approved logo.
- **Costentra** uses the hexagon mark cropped from the logo on its own site (`/static/costentra-logo.png`). Confirm it is the approved version.
- The others use **temporary, distinct icons** (`public/icons/*.svg`). Their sites offer no usable logo: CoProjecta's icon is the generic Arsela "A" mark, Maida Vale Weekly Brief only has a 16-pixel favicon, and Coordinatra publishes none.
- To use the real logos, upload each approved logo in `/admin` → Edit → *Upload approved logo*. No code change is needed.

## Testing on 17 Dec 2026 (local, Chromium)

- **Server tests (`npm test`): 23 passed.**
  - Directory order and links, and the configurable Feedback Hub URL.
  - The optional sign-in-only mode.
  - Only approved install options shown; hidden apps excluded.
  - Sign-in with Feedback Hub passwords:
    - wrong passwords and unknown emails get the same message;
    - people still on a starting password, and deactivated accounts, are refused;
    - a password change ends App Hub sessions;
    - repeated failures are rate limited.
  - Request checks: header required, cross-origin refused.
  - Admins only: signed-out visitors get 401 and staff get 403 on every admin endpoint; admin rights are lost at once when removed.
  - Admin maintenance: add, update link, hide, reorder and audit.
  - Validation of URLs, store hosts and install options.
  - Logo upload: SVG and oversized files refused; served with `nosniff`.
  - Delete only works on hidden apps.
- **Browser tests (`npm run e2e`): 30 passed** (10 checks each on laptop 1366×860, iPhone 13 and Pixel 7 viewports).
  - The feedback button is in the top half of the screen and goes to the configured URL.
  - All seven SOW apps show with distinct icons and the right links; Haqsetara links to its sign-in page.
  - There is no install button on any app.
  - Three columns on the laptop, one on phones, and no sideways scrolling.
  - Search and its empty state work.
  - Tapping a card opens the app in a new tab.
  - Staff are refused in the page and by the API.
  - An admin adds an app, changes its link, adds one approved and one unapproved install option (only the approved one shows), hides the app (gone from the directory, still listed for admins after a reload), deletes it, and reorders apps.
- Screenshots: `docs/screenshots/`.

**Not tested yet:**

- Real Safari on an iPhone and real Android devices (only emulated in Chromium).
- Signing in to the listed apps. Each destination was fetched on 17 Dec 2026 and loaded (HTTP 200): CoProjecta, Coordinatra, Maida Vale Weekly Brief (redirects to its sign-in page), Costentra and WiraSafe.
- The App Hub against the live Feedback Hub database (a local stand-in with the same columns was used).

## Confirm before launch

1. **Haqsetara:** link (`https://humanrightsos.pages.dev/login`) and description ("A migrant workers app.") confirmed on 18 Dec 2026. Confirmed on 18 Dec 2026 that only Arsela staff and admins can open it. It uses the logo from its own sign-in page.
2. **Feedback Hub production URL.** Staging is set to the current live address, `https://arsela-feedback-hub.arsela.workers.dev/`. The SOW's `arsela-feedback-hub-staging.rubieysuhaimi.workers.dev` address did not respond when checked on 17 Dec 2026. When the company-domain address is approved, set `FEEDBACK_HUB_URL` for the environment and redeploy.
3. **WiraSafe staff link.** It points to `https://whsapp-admin.pages.dev/`. That page is titled "WiraSafe Admin" ("hazard reporting, investigation and safety insights for MM"), so it is the admin portal. Its app icon is the MMC company logo, not a WiraSafe logo, so it was not used. Confirm the link staff should use and update it in `/admin`.
4. **Directory access.** `DIRECTORY_ACCESS` is `open`: anyone with the link sees every card, as agreed; only Feedback Hub opens without signing in. Set it to `signed_in` to hide the list from signed-out visitors.
5. **Feedback Hub app list.** Each listed app should be selectable by its intended users in Feedback Hub (SOW requirement; it is managed in Feedback Hub).
6. **Approved logos** for CoProjecta, Coordinatra, Maida Vale Weekly Brief and WiraSafe, and confirmation of Costentra's.
7. **Install options.** Add and tick each one only once its store link, download or instructions have been checked.
8. **Each production destination URL** in the initial list (all are currently `*.pages.dev` addresses).
9. **If Feedback Hub moves to Microsoft 365 sign-in,** the App Hub needs the same sign-in added. It currently accepts Feedback Hub passwords only.

## Redeploying

Run from `app-hub/`:

```bash
bash scripts/deploy.sh
```

It:
- reuses the `app-hub` database (it creates it only if missing, and writes its id into `wrangler.jsonc`);
- applies any new App Hub migrations to that database only;
- redeploys the `arsela-app-hub` Worker.

In a Claude cloud session, the page files are bundled into the Worker because the proxy breaks static-asset uploads. Directory content (apps, links, logos, install options) is managed in `/admin` and needs no redeploy.

To change the Feedback Hub address (e.g. the company domain), set `FEEDBACK_HUB_URL` in `env.production` in `wrangler.jsonc`, then redeploy.

`IDENTITY_DB` is the live Feedback Hub database. Its wrangler environment there is named "staging". The App Hub only reads its `users` table. **Never** apply the `identity-dev/` files to it: they are for local use only.

## Evolusi Learning and Comentrix (added 18 Dec 2026)

- **Evolusi Learning** (training platform): https://evolusilearning.com/en/home
- **Comentrix** (policy compliance): https://comentrix.pages.dev/
- Logos are taken from each app's own site.
- Like other apps not assigned to a company, only Arsela staff and admins can open them for now. Change this under **Who can open it**.
- Neither is connected to "Sign in with Arsela" yet, so people sign in to them separately.

## Branding (18 Dec 2026)

Styled to the Arsela Resources Branding Guidelines (14 Apr 2026) after Keith's review:
- Arsela Resources logo in the header, and a "Powered by Arsela Resources" badge in the footers and on the sign-in page.
- Brand colours (`public/styles.css`):
  - Deep Navy #0B2A4A for structure, headings and main buttons.
  - Electric Blue #2F80ED for links, highlights and focus.
  - Charcoal #2B2F33 for text, Cool Grey #6B7280, Light Grey #E5E7EB.
- Fonts: Inter for text and Montserrat for headings. Both are self-hosted from `public/fonts/` (SIL Open Font License), so every device shows the same type.

## MMC group (18 Dec 2026)

MMC Corporation Berhad (mmc.com.my) and its group companies are a key group for these apps. MMC's logo, taken from mmc.com.my, is in `public/brand/companies/mmc.png`.

As of 18 Dec 2026, mmc.com.my is not an approved sign-up domain. Approving it means adding it in two places:
- the Feedback Hub worker's `SIGNUP_DOMAINS`;
- the App Hub's `hub_domains`, with `hub_domain_rules` for the apps MMC staff may open.

Other MMC group companies use their own email domains, which still need confirming. Examples: ptp.com.my, johorport.com.my, northport.com.my, malakoff.com.my, gasmalaysia.com.
