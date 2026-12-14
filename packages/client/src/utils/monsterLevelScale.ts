/**
 * 0.8.361 (Discord — "can I modify the level of monsters in an encounter? In Masterplan I can increase or
 * decrease monster level, which updates its health, defenses, and damage accordingly").
 *
 * The Dungeon Master's Guide's own procedure (p.174, "Increasing or Decreasing Level"), and nothing beyond it:
 *
 *   - attack rolls, AC and the other defenses change by 1 per level;
 *   - damage changes by 1 for every TWO levels;
 *   - hit points change per level by the role's number — 10 for a brute, 6 for artillery and lurkers, 8 for the
 *     others — doubled for an elite, four times for a solo; a minion keeps its 1 hit point;
 *   - the book says to keep the change within five levels, and so does this.
 *
 * Ability scores, skills, initiative and the powers' riders are left as printed: the book's procedure leaves them too.
 * Pure — the Encounter Tracker applies it to a row and to the stat block it shows. Nothing here saves a monster.
 */
import type { Monster } from '@heroic4e/shared';
import { XP_BY_LEVEL } from '../engine/monsterMath.js';

/** The furthest a level may be moved from the printed one (DMG p.174). */
export const LEVEL_ADJUST_MAX = 5;

export function clampLevelAdjust(printedLevel: number, adjust: number): number {
  const a = Math.max(-LEVEL_ADJUST_MAX, Math.min(LEVEL_ADJUST_MAX, Math.trunc(adjust) || 0));
  // A monster is never below level 1.
  return printedLevel + a < 1 ? 1 - printedLevel : a;
}

/** Hit points gained or lost per level, from the row's role words ("Elite Brute", "Minion Skirmisher", "Solo Soldier"). */
export function hpPerLevel(roleWords: string): number {
  const r = roleWords.toLowerCase();
  if (/\bminion\b/.test(r)) return 0;
  const base = /\bbrute\b/.test(r) ? 10 : /\bartillery\b|\blurker\b/.test(r) ? 6 : 8;
  return base * (/\bsolo\b/.test(r) ? 4 : /\belite\b/.test(r) ? 2 : 1);
}

/** The damage change for a level change: 1 per two levels, toward zero (a single level changes no damage). */
export function damageShift(adjust: number): number {
  return Math.trunc(adjust / 2);
}

/** A printed damage line with its flat number moved: "2d8 + 5 fire damage" → "2d8 + 6 fire damage", "1d10 damage" →
 *  "1d10 + 1 damage", a minion's "6 damage" → "7 damage". A line with no dice and no leading number is returned as is. */
export function shiftDamageText(text: string, shift: number): string {
  if (!shift || !text) return text;
  // `(?!\d)` after each number: without it the die size gives a digit back ("1d10" read as "1d1" and "0").
  const dice = /(\d+\s*d\s*\d+)(?!\d)(\s*([+-])\s*(\d+)(?!\d|\s*d\s*\d))?/i.exec(text);
  if (dice) {
    const flat = (dice[2] ? (dice[3] === '-' ? -1 : 1) * Number(dice[4]) : 0) + shift;
    const tail = flat === 0 ? '' : ` ${flat > 0 ? '+' : '-'} ${Math.abs(flat)}`;
    return text.slice(0, dice.index) + dice[1] + tail + text.slice(dice.index + dice[0].length);
  }
  const flatOnly = /^(\s*)(\d+)(\s+(?:[a-z]+\s+)*damage)/i.exec(text);
  if (flatOnly) return `${flatOnly[1]}${Math.max(1, Number(flatOnly[2]) + shift)}${flatOnly[3]}${text.slice(flatOnly[0].length)}`;
  return text;
}

const roleWordsOf = (m: Monster): string => `${m.groupRole ?? ''} ${m.role ?? ''}`;

/** The stat block at `adjust` levels from the printed one. `adjust` 0 returns the same object. */
export function scaleMonster(m: Monster, adjust: number): Monster {
  const a = clampLevelAdjust(m.level ?? 1, adjust);
  if (!a) return m;
  const level = (m.level ?? 1) + a;
  const minion = /\bminion\b/i.test(String(m.groupRole ?? ''));
  const hp = minion ? m.hp : Math.max(1, m.hp + hpPerLevel(roleWordsOf(m)) * a);
  const shift = damageShift(a);
  const xpBase = XP_BY_LEVEL[level];
  const group = String(m.groupRole ?? '').toLowerCase();
  const xp = xpBase == null ? m.xp : Math.round(xpBase * (group === 'minion' ? 0.25 : group === 'elite' ? 2 : group === 'solo' ? 5 : 1));
  return {
    ...m,
    level, hp, xp,
    bloodiedValue: minion ? m.bloodiedValue : Math.floor(hp / 2),
    ac: m.ac + a, fortitude: m.fortitude + a, reflex: m.reflex + a, will: m.will + a,
    powers: (m.powers ?? []).map(p => ({
      ...p,
      ...(p.attackBonus != null ? { attackBonus: p.attackBonus + a } : {}),
      ...(p.hitDamage ? { hitDamage: shiftDamageText(p.hitDamage, shift) } : {}),
    })),
  };
}

/** What one step of the adjuster changes on a tracker row: its level, defenses and hit points (current and maximum). */
export function rowLevelStep(
  row: { level: number | null; role: string; hp: number; maxHp: number; ac: number | null; fortitude: number | null; reflex: number | null; will: number | null },
  step: number,
): { level: number; hp: number; maxHp: number; ac: number | null; fortitude: number | null; reflex: number | null; will: number | null } {
  const dHp = hpPerLevel(row.role) * step;
  const maxHp = Math.max(1, row.maxHp + dHp);
  const bump = (v: number | null): number | null => (v == null ? null : v + step);
  return {
    level: (row.level ?? 1) + step,
    maxHp,
    // A creature already at 0 stays there; a wounded one keeps its wound.
    hp: row.hp <= 0 ? row.hp : Math.max(1, Math.min(maxHp, row.hp + dHp)),
    ac: bump(row.ac), fortitude: bump(row.fortitude), reflex: bump(row.reflex), will: bump(row.will),
  };
}
