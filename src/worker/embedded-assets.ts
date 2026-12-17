// Empty by default. scripts/deploy-staging.sh fills this in temporarily when the deploy cannot use
// Workers Static Assets (e.g. from a cloud session whose proxy rewrites the upload's Authorization header).
export const EMBEDDED_ASSETS: Record<string, { type: string; b64: string }> = {};
