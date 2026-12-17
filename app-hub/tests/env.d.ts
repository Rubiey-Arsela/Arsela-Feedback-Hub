import type { D1Migration } from 'cloudflare:test';
import type { Env as AppEnv } from '../src/worker/env';
declare global {
  namespace Cloudflare {
    interface Env extends AppEnv {
      HUB_MIGRATIONS: D1Migration[];
      IDENTITY_MIGRATIONS: D1Migration[];
    }
  }
}
export {};
