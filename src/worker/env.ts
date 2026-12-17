export interface Env {
  DB: D1Database;
  EVIDENCE: R2Bucket;
  ASSETS: Fetcher;
  ENVIRONMENT: 'development' | 'test' | 'staging' | 'production';
  APP_BASE_URL: string;
  OIDC_ISSUER: string;
  OIDC_CLIENT_ID: string;
  OIDC_CLIENT_SECRET?: string;
  OIDC_PROVIDER_LABEL: string;
  OIDC_ALLOWED_TENANT_ID?: string;
  BOOTSTRAP_ADMIN_EMAILS: string;
  SESSION_TTL_HOURS: string;
  EMAIL_MODE: 'log' | 'redirect' | 'live';
  EMAIL_FROM: string;
  EMAIL_TEST_RECIPIENTS: string;
  RESEND_API_KEY?: string;
  GITHUB_APP_ID: string;
  GITHUB_APP_PRIVATE_KEY?: string;
  GITHUB_API_BASE: string;
  /** Staging only: "on" enables the built-in review sign-in with synthetic test accounts. */
  REVIEW_SIGNIN?: string;
  /** Email domains whose verified users may sign themselves up as staff: "domain=Company,...". */
  SIGNUP_DOMAINS?: string;
  /** Interim: "on" enables email + password sign-in. INITIAL_PASSWORD is a Worker secret. */
  PASSWORD_SIGNIN?: string;
  INITIAL_PASSWORD?: string;
  /** Only for providers that verify every email before issuing a token (Cloudflare Access one-time PIN). */
  OIDC_EMAILS_ALWAYS_VERIFIED?: string;
  REVIEW_IDP_PRIVATE_KEY?: string;
}

export type Role = 'reporter' | 'developer' | 'tester' | 'coordinator' | 'viewer';
export const ROLES: Role[] = ['reporter', 'developer', 'tester', 'coordinator', 'viewer'];

export interface UserRow {
  id: number;
  email: string;
  display_name: string;
  home_company_id: number | null;
  is_admin: number;
  status: 'invited' | 'active' | 'deactivated';
  idp_issuer: string | null;
  idp_subject: string | null;
  verified_at: string | null;
  must_change_password?: number;
  last_login_at: string | null;
  created_at: string;
}

export interface IssueRow {
  id: number;
  ref: string;
  company_id: number;
  application_id: number;
  type: 'bug' | 'feature';
  title: string;
  description: string;
  area: string;
  steps: string;
  expected: string;
  actual: string;
  environment: string;
  benefit: string;
  status: IssueStatus;
  priority: Priority | null;
  triage_owner_id: number | null;
  assignee_id: number | null;
  tester_id: number | null;
  target_date: string | null;
  submitted_by_id: number;
  raised_by_name: string;
  raised_by_email: string;
  raised_by_user_id: number | null;
  intake_channel: string;
  close_reason: string | null;
  close_note: string;
  duplicate_of_id: number | null;
  closed_at: string | null;
  archived_at: string | null;
  archived_by_id: number | null;
  archive_reason: string;
  github_repo: string | null;
  github_issue_number: number | null;
  github_issue_url: string | null;
  github_create_state: 'creating' | 'done' | 'unknown' | null;
  github_create_started_at: string | null;
  created_at: string;
  updated_at: string;
}

export type IssueStatus = 'open' | 'in_progress' | 'needs_testing' | 'testing_complete' | 'closed';
export type Priority = 'low' | 'medium' | 'high' | 'critical';
