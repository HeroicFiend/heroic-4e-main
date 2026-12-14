/**
 * 0.8.353 (O-OPS-C, plan decision 13): the Postgres connection budget.
 *
 * On Nov 5 the public API answered 500 ("53300 too many connections") for about seven minutes and 429 for about
 * an hour while 15 lanes probed it. The pool was `max: 20` per Cloud Run instance and the service could scale to 5
 * instances (100 possible connections) against a db-f1-micro Cloud SQL instance whose max_connections is 25
 * (3 of them reserved for superusers, 2 held by Cloud SQL's own agent). Two busy instances were enough to run out.
 *
 * The rule: pool-per-instance × (max instances + the instances of the previous revision still draining during a
 * deploy) + the admin/migration headroom + Cloud SQL's own connections ≤ max_connections − superuser_reserved.
 *
 * Live numbers of the hosted site (read-only, 2026-11-06, `SHOW max_connections` etc. through the Cloud SQL proxy and
 * `gcloud sql instances describe <instance>` / `gcloud run services describe <service>`):
 *   tier db-f1-micro, no database flags → max_connections 25, superuser_reserved_connections 3,
 *   reserved_connections 0, cloudsqladmin/cloudsqlagent 2 idle connections; Cloud Run maxScale 5, minScale 1,
 *   containerConcurrency 80.
 *
 * If the Cloud SQL tier or its max_connections flag changes, change CLOUD_SQL_LIMITS and re-run
 * tests/unit/db-pool-budget.test.ts — it fails when the deploy flags or the pool default no longer fit.
 */

export interface CloudSqlLimits {
  /** Postgres max_connections on the instance. */
  maxConnections: number;
  /** superuser_reserved_connections (+ reserved_connections): slots the app user can never take. */
  superuserReserved: number;
  /** Connections Cloud SQL itself keeps open as a superuser (cloudsqlagent), which still count toward the total. */
  platformConnections: number;
}

export interface PoolPlan {
  /** pg Pool `max` per API instance. */
  poolMax: number;
  /** Cloud Run --max-instances for the API service. */
  maxInstances: number;
  /** Instances of the old revision that may still hold connections while a deploy shifts traffic. */
  overlapInstances: number;
  /** Slots kept free for prod-read-query / prod-apply-migration / ad-hoc proxy sessions. */
  adminHeadroom: number;
}

export interface PoolBudget {
  /** Slots the app user can hold before Postgres answers 53300. */
  appSlots: number;
  /** What the API can open at worst: poolMax × (maxInstances + overlapInstances). */
  apiWorstCase: number;
  /** apiWorstCase + adminHeadroom. */
  totalWorstCase: number;
  /** appSlots − totalWorstCase (negative = over budget). */
  spare: number;
  fits: boolean;
  /** The largest pool per instance that still fits this plan's instances and headroom. */
  largestPoolThatFits: number;
}

/** The hosted site's Cloud SQL instance as read on 2026-11-06 (db-f1-micro, default flags). */
export const CLOUD_SQL_LIMITS: CloudSqlLimits = {
  maxConnections: 25,
  superuserReserved: 3,
  platformConnections: 2,
};

/** The plan the deploy script (npm run deploy:api, flags in scripts/deploy-api.mjs) and the pool default implement. */
export const POOL_PLAN: PoolPlan = {
  poolMax: 4,
  maxInstances: 3,
  overlapInstances: 1,
  adminHeadroom: 4,
};

/** The pool size when DB_POOL_MAX is unset or unreadable. */
export const DEFAULT_POOL_MAX = POOL_PLAN.poolMax;

export function poolBudget(limits: CloudSqlLimits, plan: PoolPlan): PoolBudget {
  const appSlots = Math.max(0, limits.maxConnections - limits.superuserReserved - limits.platformConnections);
  const instances = plan.maxInstances + plan.overlapInstances;
  const apiWorstCase = plan.poolMax * instances;
  const totalWorstCase = apiWorstCase + plan.adminHeadroom;
  const spare = appSlots - totalWorstCase;
  const largestPoolThatFits = instances > 0 ? Math.max(0, Math.floor((appSlots - plan.adminHeadroom) / instances)) : 0;
  return { appSlots, apiWorstCase, totalWorstCase, spare, fits: spare >= 0, largestPoolThatFits };
}

/**
 * The pool size for this process: DB_POOL_MAX when it is a whole number from 1 to 50, else the default.
 * (An override is for local harnesses or an emergency; production runs the default, which the budget test pins.)
 */
export function poolMaxFromEnv(env: Record<string, string | undefined> = process.env): number {
  const raw = env.DB_POOL_MAX?.trim();
  if (!raw || !/^\d+$/.test(raw)) return DEFAULT_POOL_MAX;
  const n = Number.parseInt(raw, 10);
  return n >= 1 && n <= 50 ? n : DEFAULT_POOL_MAX;
}

/**
 * Postgres / pg-pool failures that mean "out of connections right now", not a bug: 53300 too_many_connections,
 * 57P03 cannot_connect_now (the server is starting or shutting down), and pg-pool's own wait timeout.
 * The API answers these 503 with Retry-After instead of a bare 500.
 */
export function isConnectionExhaustion(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const code = (error as { code?: unknown }).code;
  if (code === '53300' || code === '57P03') return true;
  const message = (error as { message?: unknown }).message;
  return typeof message === 'string' && /timeout exceeded when trying to connect/i.test(message);
}

/** Seconds a client should wait after a 503 for connection exhaustion. */
export const EXHAUSTION_RETRY_AFTER_SECONDS = 5;
