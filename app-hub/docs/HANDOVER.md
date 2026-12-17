# Arsela App Hub: MVP handover

**Status, 17 Dec 2026:** working MVP, tested locally. **Not deployed.** Staging and production deployment each need separate approval.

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
  - All seven SOW apps show with distinct icons and the right links; Haqsatara shows "Link to be confirmed" and no link.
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

1. **Haqsatara:** launch URL and short description. Until then it shows as a placeholder card ("Link to be confirmed") with no link. Add them in `/admin`, or hide it.
2. **Feedback Hub production URL.** Staging is set to the current live address, `https://arsela-feedback-hub.arsela.workers.dev/`. The SOW's `arsela-feedback-hub-staging.rubieysuhaimi.workers.dev` address did not respond when checked on 17 Dec 2026. When the company-domain address is approved, set `FEEDBACK_HUB_URL` for the environment and redeploy.
3. **WiraSafe staff link.** It points to `https://whsapp-admin.pages.dev/`. That page is titled "WiraSafe Admin" ("hazard reporting, investigation and safety insights for MM"), so it is the admin portal. Its app icon is the MMC company logo, not a WiraSafe logo, so it was not used. Confirm the link staff should use and update it in `/admin`.
4. **Directory access.** `DIRECTORY_ACCESS` is `open`: the app list is visible to anyone with the link, and each app still asks for its own sign-in. Set it to `signed_in` if only signed-in staff should see the list.
5. **Feedback Hub app list.** Each listed app should be selectable by its intended users in Feedback Hub (SOW requirement; it is managed in Feedback Hub).
6. **Approved logos** for CoProjecta, Coordinatra, Maida Vale Weekly Brief, WiraSafe and Haqsatara, and confirmation of Costentra's.
7. **Install options.** Add and tick each one only once its store link, download or instructions have been checked.
8. **Each production destination URL** in the initial list (all are currently `*.pages.dev` addresses).
9. **If Feedback Hub moves to Microsoft 365 sign-in,** the App Hub needs the same sign-in added. It currently accepts Feedback Hub passwords only.

## Deploying (after approval)

Run from `app-hub/`:

```bash
bash scripts/deploy-staging.sh
```

It:
1. creates the App Hub's own `app-hub-staging` database if it is missing, and writes its id into `wrangler.jsonc` (commit that change);
2. applies the App Hub migrations to that database only;
3. deploys the `arsela-app-hub` Worker at `https://arsela-app-hub.<account subdomain>.workers.dev`. In a Claude cloud session the page files are bundled into the Worker, because the proxy breaks static-asset uploads.

Check it afterwards: sign in as an admin, then add, edit and hide a test app, and delete it.

A dry run built cleanly on 17 Dec 2026. It shows the bindings `HUB_DB` (`app-hub-staging`), `IDENTITY_DB` (`feedback-hub-staging`, the live Feedback Hub database) and `FEEDBACK_HUB_URL` (the live Feedback Hub). The steps that call Cloudflare have not been run.

**Note:** Feedback Hub's "staging" environment is the live Feedback Hub. A staging App Hub is therefore reachable by anyone with its link and signs staff in against real accounts. The App Hub only reads the `users` table.

**Never** apply the `identity-dev/` files to `IDENTITY_DB`: they are for local use only, and no migrations directory is set for that binding in staging or production.
