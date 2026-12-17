import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

export default defineConfig(async () => {
  const hubMigrations = await readD1Migrations('migrations');
  const identityMigrations = await readD1Migrations('identity-dev');
  return {
    plugins: [
      cloudflareTest({
        main: './src/worker/index.ts',
        wrangler: { configPath: './wrangler.jsonc' },
        miniflare: {
          bindings: {
            HUB_MIGRATIONS: hubMigrations,
            IDENTITY_MIGRATIONS: identityMigrations,
            ENVIRONMENT: 'test',
            FEEDBACK_HUB_URL: 'https://feedback.test/',
            DIRECTORY_ACCESS: 'open',
          },
        },
      }),
    ],
    test: {
      include: ['tests/**/*.test.ts'],
      setupFiles: ['./tests/setup.ts'],
    },
  };
});
