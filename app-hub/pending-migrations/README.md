# Pending migrations

Migrations that must wait for something outside the App Hub. Move one into `migrations/` with the next free number once its condition is met, then deploy.

- `weekly_brief_sign_in_with_arsela.sql`: apply after the Weekly Brief's "Sign in with Arsela" build is live (otherwise the card would open a route that doesn't exist yet). Also change the Weekly Brief URL in `tests/directory.test.ts` and `e2e/directory.spec.ts` to `/auth/arsela/start`.
