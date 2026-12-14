/**
 * The Proving Grounds weekly Gauntlet seed (0.8.368).
 *
 * The seed is HMAC-SHA256(secret, weekId), first four bytes as an unsigned big-endian integer. Until 0.8.368 the
 * secret was PROVING_WEEK_SECRET or, when unset (as production always ran), a constant written in this source —
 * public once the source is, so anyone could compute next week's dungeon in advance.
 *
 * The switch to a real secret lands on a week boundary without breaking the running week or old boards:
 *   PROVING_WEEK_SECRET       the real secret (a Secret Manager secret in production)
 *   PROVING_WEEK_SECRET_FROM  the first ISO week id (`YYYY-Www`, UTC weeks, as isoWeekId gives them) that uses it
 * Week ids strictly before FROM keep the legacy constant (their seeds, boards and runs stay valid); FROM and every
 * later week, and any week id that is not a well-formed ISO week, use the real secret.
 *
 * With either variable missing the behaviour is exactly the earlier one: PROVING_WEEK_SECRET alone keys every week
 * (as it always did), FROM alone changes nothing. A malformed FROM, or FROM with an empty secret, throws at startup.
 */

import { createHmac } from 'node:crypto';
import { isoWeekId } from '@heroic4e/shared/proving/runTypes.js';

/** The constant every week used before the switch (and still uses for weeks before FROM). Public; not a secret. */
export const LEGACY_WEEK_SECRET = 'heroic4e-proving-grounds-v1';

const WEEK_ID = /^(\d{4})-W(\d{2})$/;

/**
 * Parse a real ISO week id: the exact `YYYY-Www` shape AND a week that exists (2026-W53 does, 2025-W53 does not),
 * checked by round-tripping that week's Monday through isoWeekId. Null for anything else.
 */
export function parseIsoWeekId(id: unknown): { year: number; week: number } | null {
  if (typeof id !== 'string') return null;
  const m = WEEK_ID.exec(id);
  if (!m) return null;
  const year = Number(m[1]);
  const week = Number(m[2]);
  if (week < 1 || week > 53) return null;
  // Monday of ISO week 1 is the Monday on or before 4 January.
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const jan4Dow = jan4.getUTCDay() || 7;
  const monday = new Date(Date.UTC(year, 0, 4 - (jan4Dow - 1) + (week - 1) * 7));
  if (isoWeekId(monday) !== id) return null;
  return { year, week };
}

/** A sortable number for a parsed week: year * 100 + week (week <= 53, so years never overlap). */
function weekKey(w: { year: number; week: number }): number {
  return w.year * 100 + w.week;
}

export type WeekSecretConfig =
  | { mode: 'legacy' }
  | { mode: 'secretForAllWeeks'; secret: string }
  | { mode: 'switch'; secret: string; fromWeekId: string };

/**
 * Read the two variables. Throws on a malformed PROVING_WEEK_SECRET_FROM (whether or not the secret is set) and on
 * FROM with an empty secret; `warn` hears about the half-configured cases.
 */
export function resolveWeekSecretConfig(
  env: Record<string, string | undefined>,
  warn: (message: string) => void = () => {},
): WeekSecretConfig {
  const secret = env.PROVING_WEEK_SECRET;
  const fromRaw = env.PROVING_WEEK_SECRET_FROM;
  const from = fromRaw === undefined || fromRaw.trim() === '' ? null : fromRaw.trim();

  if (from !== null && !parseIsoWeekId(from)) {
    throw new Error(
      `PROVING_WEEK_SECRET_FROM must be an existing ISO week id like 2027-W02 (UTC weeks); got ${JSON.stringify(fromRaw)}`,
    );
  }
  if (secret === undefined) {
    if (from !== null) warn('PROVING_WEEK_SECRET_FROM is set but PROVING_WEEK_SECRET is not: every week keeps the legacy seed.');
    return { mode: 'legacy' };
  }
  if (from === null) {
    warn('PROVING_WEEK_SECRET is set without PROVING_WEEK_SECRET_FROM: it keys EVERY week, the current one included.');
    return { mode: 'secretForAllWeeks', secret };
  }
  if (secret === '') {
    throw new Error('PROVING_WEEK_SECRET is empty while PROVING_WEEK_SECRET_FROM is set: an empty secret is not a secret.');
  }
  return { mode: 'switch', secret, fromWeekId: from };
}

function hmacSeed(secret: string, weekId: string): number {
  return createHmac('sha256', secret).update(weekId).digest().readUInt32BE(0);
}

/** Which secret a week id is keyed with under a config. */
export function weekSecretFor(cfg: WeekSecretConfig, weekId: string): string {
  if (cfg.mode === 'legacy') return LEGACY_WEEK_SECRET;
  if (cfg.mode === 'secretForAllWeeks') return cfg.secret;
  const week = parseIsoWeekId(weekId);
  const from = parseIsoWeekId(cfg.fromWeekId)!;
  // Only a real week strictly before FROM keeps the public constant; anything else cannot be computed in advance.
  return week && weekKey(week) < weekKey(from) ? LEGACY_WEEK_SECRET : cfg.secret;
}

/** The seed function for a config. */
export function makeWeekSeedFor(cfg: WeekSecretConfig): (weekId: string) => number {
  return (weekId: string) => hmacSeed(weekSecretFor(cfg, weekId), weekId);
}
