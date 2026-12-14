/**
 * Skill-challenge skill rows with their DCs (the campaign table's Skill Challenge panel).
 *
 * 0.8.345 (bNcLntsYZmCj3KS4TEnv) showed each PRIMARY skill's DC; 0.8.349 carries the SECONDARY skills the
 * Encounter Builder saves too (owed) — same row shape, `{ skill, tier, note }`, DC read from the challenge's level.
 */
import { dcsForLevel } from '@heroic4e/shared/rules/skillDcs.js';

export type SkillTier = 'easy' | 'moderate' | 'hard';
export interface SkillDcRow { skill: string; tier: SkillTier; dc: number }

const TIERS = new Set<string>(['easy', 'moderate', 'hard']);

/** Saved rows (unknown shape from Firestore) → rows with the level's DC. A missing tier reads as `fallbackTier`. */
export function skillRowsWithDcs(rows: unknown, level: number, fallbackTier: SkillTier = 'moderate'): SkillDcRow[] {
  if (!Array.isArray(rows)) return [];
  const lv = Math.max(1, Math.min(30, Number(level) || 1));
  const dcs = dcsForLevel(lv);
  const out: SkillDcRow[] = [];
  for (const r of rows) {
    if (!r || typeof r !== 'object') continue;
    const row = r as { skill?: unknown; tier?: unknown };
    const skill = String(row.skill ?? '').trim();
    if (!skill) continue;
    const tier = (TIERS.has(String(row.tier)) ? String(row.tier) : fallbackTier) as SkillTier;
    out.push({ skill, tier, dc: dcs[tier] });
  }
  return out;
}

/** Re-read the DCs for another level (the DM changed the level before Begin). */
export function withLevelDcs(rows: ReadonlyArray<{ skill: string; tier: SkillTier }>, level: number): SkillDcRow[] {
  const dcs = dcsForLevel(Math.max(1, Math.min(30, Number(level) || 1)));
  return rows.map(r => ({ skill: r.skill, tier: r.tier, dc: dcs[r.tier] }));
}

export function skillDcLabel(r: SkillDcRow): string {
  return `${r.skill} DC ${r.dc} (${r.tier})`;
}
