/**
 * How a monster stat block prints the lines the book prints its own way (0.8.318, the stat-block reports):
 *
 * - Speed: "Speed 6 (8 while charging), fly 8 (hover)". The base speed's own note sits in parentheses right after
 *   the number; each movement mode follows, comma-separated, keeping its own parenthetical. `speedModifiers` holds
 *   both kinds in one list (compendiumMonster.ts puts the base note first), so a movement mode is told apart by its
 *   mode word.
 * - A power with no attack roll: the "Melee 1" the ⚔ glyph implies is the engine's reach, not printed text, so it
 *   gets no line of its own (Warrior's Surge printed "Melee 1; + vs"). A printed range ("Close burst 2") stays.
 *
 * One reading for the stat block, the builder's review copy, the Roll20 export and the builder's speed field.
 */
import type { MonsterPower } from '@heroic4e/shared';

/** A movement mode ("fly 8 (hover)", "swim 6", "climb 4 (spider climb)", "teleport 5", "overland flight 10"), as
 *  opposed to a note on the base speed ("8 while charging", "swamp walk", "earth walk"). */
export function isMovementMode(mod: string): boolean {
  return /^\s*(?:fly|swim|climb|burrow|teleport|jump|overland flight)\b/i.test(mod);
}

/** Split a written speed-modifier list on the commas BETWEEN entries — never inside a parenthetical:
 *  "fly 8 (clumsy, altitude limit 2), swim 6" is two entries. */
export function splitSpeedModifiers(text: string | null | undefined): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of text ?? '') {
    if (ch === '(') depth++;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    if (ch === ',' && depth === 0) { out.push(cur); cur = ''; continue; }
    cur += ch;
  }
  out.push(cur);
  return out.map(s => s.trim()).filter(Boolean);
}

/** Everything after the word "Speed": "6 (8 while charging), fly 8 (hover)". A mode word prints in lower case, as
 *  the books print it ("Speed 5, swim 10"; some entries write "Swim 10"). */
export function formatMonsterSpeed(speed: number | string | null | undefined, mods: readonly string[] | null | undefined): string {
  const list = (mods ?? []).map(s => s.trim()).filter(Boolean);
  const notes = list.filter(s => !isMovementMode(s));
  const modes = list.filter(isMovementMode).map(s => s.replace(/^(?:fly|swim|climb|burrow|teleport|jump|overland flight)\b/i, w => w.toLowerCase()));
  return `${speed ?? '?'}${notes.length ? ` (${notes.join(', ')})` : ''}${modes.length ? `, ${modes.join(', ')}` : ''}`;
}

/** The range and what it targets, as the attack line prints them: "Close burst 10 (enemies)", "Ranged 10 (a dazed
 *  humanoid)". The target phrase was parsed and never printed (0.8.318). */
export function attackRangeText(p: Pick<MonsterPower, 'range' | 'targets'> & Partial<Pick<MonsterPower, 'targetText'>>): string {
  const targets = (p.targetText ?? p.targets)?.trim();
  return `${p.range ?? ''}${targets ? ` (${targets})` : ''}`;
}

/** The range a stat block prints on its own line for a power with no attack roll, or null: never the "Melee 1" the
 *  ⚔ glyph implies; any printed range stays, with its targets. */
export function rangeOnlyLine(p: Pick<MonsterPower, 'range' | 'attackBonus' | 'attackType'> & Partial<Pick<MonsterPower, 'targets' | 'targetText'>>): string | null {
  if (!p.range || p.attackBonus != null) return null;
  if (p.attackType === 'melee' && /^melee\s*1$/i.test(p.range.trim())) return null;
  return attackRangeText(p);
}

/** A recharge power's label: "Recharge 5+", or the printed condition ("Recharge when first bloodied"). A recharge
 *  with no die and no condition is the kit's recharge-when-bloodied (compileMonster `usageFrom`), so it says so
 *  instead of the "Recharge 6+" it used to print. */
export function rechargeLabel(p: Pick<MonsterPower, 'rechargeValue'> & { rechargeCondition?: string }): string {
  const cond = p.rechargeCondition?.trim();
  if (p.rechargeValue != null) return cond ? `Recharge ${p.rechargeValue}+ (or ${cond})` : `Recharge ${p.rechargeValue}+`;
  return `Recharge ${cond || 'when first bloodied'}`;
}

/**
 * 0.8.366 (g5LRC5Yc): a stat block as a token carries it (`token.monsterData`, saved at placement — an older
 * or hand-made one may lack lists) made whole for the full block (components/monster/MonsterStatBlock reads every list and
 * the six scores without guards). Lists that are absent are empty, scores absent are 10; nothing present is changed.
 */
export function statBlockReady<T extends object>(m: T): T {
  const o = { ...(m as Record<string, unknown>) };
  for (const k of ['powers', 'traits', 'keywords', 'resistances', 'immunities', 'vulnerabilities', 'senses', 'languages', 'equipment', 'speedModifiers']) {
    if (!Array.isArray(o[k])) o[k] = [];
  }
  if (!o.skills || typeof o.skills !== 'object') o.skills = {};
  const a = (o.abilities && typeof o.abilities === 'object' ? o.abilities : {}) as Record<string, unknown>;
  o.abilities = Object.fromEntries(['str', 'con', 'dex', 'int', 'wis', 'cha'].map(k => [k, Number.isFinite(Number(a[k])) && a[k] != null ? Number(a[k]) : 10]));
  return o as T;
}
