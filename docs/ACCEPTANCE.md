# Acceptance record

The SOW (section 9) requires the acceptance criteria to be verified **in staging** before production sign-off. Staging does not exist yet; it needs Arsela's Cloudflare account, identity provider and Resend domain. This record shows what was verified locally and what remains.

Local verification, 17 Dec 2026:

- `npm test`: 32 tests passed. They run inside the Workers runtime against real D1 and R2 bindings, with a fake OIDC provider, Resend and GitHub.
- `npm run e2e`: 22 browser tests passed (2 laptop-only tests skipped on phone projects). They run in Chromium with iPhone 13, Pixel 7 and laptop profiles against `wrangler dev`, with the local mock IdP and synthetic fixtures.

| # | Criterion | Local result | Still to do |
| --- | --- | --- | --- |
| M1 | Both admins have full access; unverified email, matching domain, look-alike or browser-supplied role never grants admin; staff blocked from admin and other companies; sign-out ends the session | **Pass** (`tests/auth.test.ts`, `e2e/hub.spec.ts`) | Repeat with the real identity provider in staging |
| 1 | Quick-log both types, reference shown, filters preserved, company/submitter/timestamp recorded, file on behalf of another company | **Pass** | Staging |
| 2 | Triage, submit for testing, fail → In Progress, retest pass, close, reopen keeps history | **Pass** | Staging |
| 3 | Search, combined filters, dashboard drill-down keeps filters, overdue excludes closed/archived, launch companies seeded, add company/app without code, 10 apps / 120 active tickets | **Pass** (counts checked against list totals for each filter) | Load `fixtures/synthetic.sql` in staging and repeat |
| 4 | Multiple screenshots up to the limit (10); oversized, unsupported and excess files rejected individually; retry; Company A cannot see Company B's issues, screenshots or counts via search, links or API; shared support works across both; viewer read-only | **Pass** | Staging |
| 5 | One email per admin on submission; one each for update and closure; no duplicates on closure note or retry; routing, hand-off, admin fallback; launch-admin primary gets one email | **Pass** (log mode, plus a Resend redirect-mode test against a fake Resend API) | Real Resend sends to test inboxes in staging |
| 6 | Connect repo, create/link, GitHub state shown separately, no duplicate on repeat or lost response, GitHub closure leaves the ticket open, unconnected apps unaffected | **Pass** (fake GitHub API) | Real GitHub App on an approved test repo |
| 7 | Safari iPhone, Chrome Android, Chrome/Edge/Safari laptops; keyboard open on phones; brand check; admin handover; sponsor approval | **Partial**: Chromium emulation only. Keyboard simulated by shrinking the viewport | Pilot on real devices, brand review, sponsor sign-off |
