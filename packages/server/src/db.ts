/**
 * Database connection pool for the API server.
 * Single pool shared across all request handlers.
 * Cloud SQL Postgres via Cloud Run uses a Unix socket or TCP — both work with pg.Pool.
 */

import pg from 'pg';
import { poolMaxFromEnv } from './util/dbPoolBudget.js';

const { Pool } = pg;

let pool: pg.Pool | null = null;

export function initPool(connectionString: string): pg.Pool {
  pool = new Pool({
    connectionString,
    // 0.8.353 (decision 13): 4 per instance by default (DB_POOL_MAX overrides). 20 per instance × 5 instances ran
    // the db-f1-micro instance (max_connections 25) out of slots on Nov 5. util/dbPoolBudget.ts holds the math.
    max: poolMaxFromEnv(),
    idleTimeoutMillis: 30_000,
    // Cold Cloud Run instance + Cloud SQL connector first-connect can take
    // >5s — at 5s the first request after an idle period 500'd instead of
    // waiting (prod logs 2026-07-30: /api/entries 500s at exactly 5.005s).
    // Cloud Run's request timeout is minutes; let the connect finish.
    connectionTimeoutMillis: 20_000,
  });
  return pool;
}

export function getPool(): pg.Pool {
  if (!pool) throw new Error('Database pool not initialized');
  return pool;
}

export async function closePool(): Promise<void> {
  if (pool) {
    await pool.end();
    pool = null;
  }
}
