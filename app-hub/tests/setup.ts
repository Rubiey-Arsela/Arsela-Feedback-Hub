import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeAll } from 'vitest';

beforeAll(async () => {
  await applyD1Migrations(env.HUB_DB, env.HUB_MIGRATIONS);
  await applyD1Migrations(env.IDENTITY_DB, env.IDENTITY_MIGRATIONS);
});
