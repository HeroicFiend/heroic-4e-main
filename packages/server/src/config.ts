/**
 * Server configuration loaded from environment variables.
 *
 * Supports two database connection modes:
 * 1. DATABASE_URL directly (local dev, Cloud SQL proxy)
 * 2. Individual DB_* vars composed into a Cloud SQL Unix socket URL (Cloud Run)
 */

export interface Config {
  port: number;
  host: string;
  databaseUrl: string;
  logLevel: string;
  /**
   * Legacy name for more ALLOWED_ORIGINS entries (comma-separated hosts or origins). `*` (the default) adds
   * nothing: reads are open to every origin anyway, and a wildcard never opens writes or credentials.
   */
  corsOrigin: string;
  authDisabled: boolean;
  /**
   * Comma-separated hosts or full origins (exact host match) that may make state-changing requests from a browser,
   * besides the site's own host. Empty = only the site's own host (and localhost outside production).
   */
  allowedOrigins: string;
  /** NODE_ENV; `production` refuses localhost origins on writes. Unset = read process.env.NODE_ENV. */
  nodeEnv?: string;
  /**
   * TRUST_PROXY. `off` = believe no forwarded address (a server that faces the internet with no proxy in front).
   * Unset = believe what the connection and the proxies of TRUSTED_PROXY_RANGES forwarded (util/clientAddress.ts).
   */
  trustProxy?: string;
  /**
   * TRUSTED_PROXY_RANGES: comma-separated addresses or CIDR ranges of more proxies whose forwarded addresses are
   * believed, besides Google's own services. Empty for a site on Firebase Hosting and Cloud Run.
   */
  trustedProxyRanges?: string;
}

export function loadConfig(): Config {
  return {
    port: parseInt(process.env.PORT || '3000', 10),
    host: process.env.HOST || '0.0.0.0',
    databaseUrl: buildDatabaseUrl(),
    logLevel: process.env.LOG_LEVEL || 'info',
    corsOrigin: process.env.CORS_ORIGIN || '*',
    authDisabled: process.env.AUTH_DISABLED === 'true',
    allowedOrigins: process.env.ALLOWED_ORIGINS || '',
    nodeEnv: process.env.NODE_ENV || 'development',
    trustProxy: process.env.TRUST_PROXY || '',
    trustedProxyRanges: process.env.TRUSTED_PROXY_RANGES || '',
  };
}

function buildDatabaseUrl(): string {
  // Direct URL takes priority (local dev, proxy)
  if (process.env.DATABASE_URL) {
    return process.env.DATABASE_URL;
  }

  // Compose from individual Cloud SQL secrets
  const user = process.env.DB_USER;
  const password = process.env.DB_PASSWORD;
  const name = process.env.DB_NAME;
  const instanceConnection = process.env.DB_INSTANCE_CONNECTION_NAME;

  if (user && password && name && instanceConnection) {
    return `postgresql://${user}:${encodeURIComponent(password)}@/${name}?host=/cloudsql/${instanceConnection}`;
  }

  throw new Error(
    'Missing database config. Set DATABASE_URL or all of: DB_USER, DB_PASSWORD, DB_NAME, DB_INSTANCE_CONNECTION_NAME'
  );
}
