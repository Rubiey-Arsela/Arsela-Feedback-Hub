export interface Env {
  /** App Hub's own data: apps, install options, logos, sessions, audit. */
  HUB_DB: D1Database;
  /** The Arsela Feedback Hub database. The App Hub only ever reads its users table. */
  IDENTITY_DB: D1Database;
  ASSETS?: Fetcher;
  ENVIRONMENT: 'development' | 'test' | 'staging' | 'production';
  FEEDBACK_HUB_URL: string;
  DIRECTORY_ACCESS: 'open' | 'signed_in';
  SESSION_TTL_HOURS: string;
  /** Private RSA key (JWK JSON) that signs "Sign in with Arsela" ID tokens. Secret; required in production. */
  OIDC_PRIVATE_JWK?: string;
}

/** The Feedback Hub account fields the App Hub relies on. */
export interface IdentityUser {
  id: number;
  email: string;
  display_name: string;
  is_admin: number;
  status: 'invited' | 'active' | 'deactivated';
  password_hash: string | null;
  must_change_password: number;
}

export interface SessionUser {
  id: number;
  email: string;
  name: string;
  isAdmin: boolean;
}
