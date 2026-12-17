import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

export default defineConfig(async () => {
  const migrations = await readD1Migrations('migrations');
  return {
    plugins: [
      cloudflareTest({
        main: './src/worker/index.ts',
        wrangler: { configPath: './wrangler.jsonc' },
        miniflare: {
          bindings: {
            TEST_MIGRATIONS: migrations,
            ENVIRONMENT: 'test',
            APP_BASE_URL: 'https://hub.test',
            OIDC_ISSUER: 'https://idp.test',
            OIDC_CLIENT_ID: 'feedback-hub-test',
            OIDC_CLIENT_SECRET: 'test-only-secret',
            EMAIL_MODE: 'log',
            GITHUB_APP_ID: '12345',
            GITHUB_API_BASE: 'https://github-api.test',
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
