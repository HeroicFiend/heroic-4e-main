/**
 * (mKZD36FJ): "Split the basic powers into their own power dropdown." Every character has the same six
 * actions — the five basic attacks (melee basic attack, ranged basic attack, bull rush, grab, opportunity attack) and
 * Second Wind — granted by the builder's Level1Rules (the six the .dnd4e export writes there, export/exportDnd4eXml.ts).
 * They sat among the class at-wills and encounter powers on the Digital, Dense and Classic sheets and pushed the
 * powers that differ from character to character down the page. They now get one group of their own, collapsed until
 * the player opens it (remembered: preferences.basicActionsOpen).
 *
 * Only these six, by id (names only for rows that carry no id). A class power usable AS a basic attack (Eldritch Blast,
 * a _BasicAttack modify) is the class's power and stays with the class powers.
 *
 * The table's power bar (components/vtt/PowerBar.vue) is another lane's file in 0.8.363: `splitUniversalActions`
 * is the helper for it.
 */

import type { Monster, MonsterPower } from '@heroic4e/shared';
import { statblockAbilityMod } from '../engine/monsterMath.js';

export const BASIC_ACTIONS_GROUP = 'Basic Actions';

export const UNIVERSAL_ACTION_IDS: ReadonlySet<string> = new Set([
  'ID_INTERNAL_POWER_MELEE_BASIC_ATTACK',
  'ID_INTERNAL_POWER_RANGED_BASIC_ATTACK',
  'ID_INTERNAL_POWER_BULL_RUSH_ATTACK',
  'ID_INTERNAL_POWER_GRAB_ATTACK',
  'ID_INTERNAL_POWER_OPPORTUNITY_ATTACK',
  'ID_KDM_POWER_SECOND_WIND',
]);

const UNIVERSAL_ACTION_NAMES: ReadonlySet<string> = new Set([
  'melee basic attack', 'ranged basic attack', 'bull rush attack', 'grab attack', 'opportunity attack', 'second wind',
]);

export interface ActionLike { id: string; name?: string | null; internalId?: string | null }

/** One of the six actions every character has. */
export function isUniversalAction(p: ActionLike): boolean {
  const ids = [p.internalId, p.id].filter((x): x is string => typeof x === 'string' && !!x).map(x => x.toUpperCase());
  if (ids.some(id => UNIVERSAL_ACTION_IDS.has(id))) return true;
  // A row with a real compendium id that is not one of the six is not one of them, whatever its name.
  if (ids.some(id => id.startsWith('ID_'))) return false;
  return UNIVERSAL_ACTION_NAMES.has(String(p.name ?? '').trim().toLowerCase());
}

/**
 * The same groups with the universal actions moved into BASIC_ACTIONS_GROUP, listed first (a collapsed one-line
 * header). Each card keeps its own usage (Second Wind stays an encounter power on its card). Empty when the character
 * has none of them (the group key is then absent).
 */
export function splitUniversalActions<T extends ActionLike>(groups: Record<string, T[]>): Record<string, T[]> {
  const basics: T[] = [];
  const rest: Record<string, T[]> = {};
  for (const [key, list] of Object.entries(groups)) {
    if (key === BASIC_ACTIONS_GROUP) { basics.push(...list); continue; }
    const keep: T[] = [];
    for (const p of list) (isUniversalAction(p) ? basics : keep).push(p);
    rest[key] = keep;
  }
  if (!basics.length) return rest;
  basics.sort((a, b) => universalOrder(a) - universalOrder(b));
  return { [BASIC_ACTIONS_GROUP]: basics, ...rest };
}

const ORDER = [...UNIVERSAL_ACTION_IDS];
const NAME_ORDER = [...UNIVERSAL_ACTION_NAMES];
function universalOrder(p: ActionLike): number {
  const ids = [p.internalId, p.id].filter((x): x is string => !!x).map(x => x.toUpperCase());
  for (const id of ids) { const i = ORDER.indexOf(id); if (i >= 0) return i; }
  const n = NAME_ORDER.indexOf(String(p.name ?? '').trim().toLowerCase());
  return n >= 0 ? n : ORDER.length;
}

// ── The printed cards every creature has (Rules Compendium; the compendium's ID_INTERNAL_POWER_* cards on prod) ──────
// 0.8.365 (c7XKR4Cp) built a hero's Bull Rush Attack, Grab Attack and Opportunity Attack from these words (they
// lived in composables/usePowerUsage); 0.8.366 (LbzLhnpu) gives a monster the same cards with its own numbers.

/** Bull Rush Attack, printed. Not a weapon attack. */
export const BULL_RUSH_CARD: Readonly<Record<string, string>> = {
  'Power Usage': 'At-Will', 'Action Type': 'Standard Action', 'Attack Type': 'Melee 1', _AttackTypeDetail: 'Melee 1',
  Target: 'One creature', Attack: 'Strength vs. Fortitude',
  Hit: 'You can push the target 1 square and then shift 1 square into the space it left.',
  _DisplayText: 'Basic Attack · the PHB card',
};
/** Grab Attack, printed. Not a weapon attack. */
export const GRAB_CARD: Readonly<Record<string, string>> = {
  'Power Usage': 'At-Will', 'Action Type': 'Standard Action', 'Attack Type': 'Melee touch', _AttackTypeDetail: 'Melee touch',
  Target: 'One creature that is no more than one size category larger than you', Attack: 'Strength vs. Reflex',
  Hit: 'You grab the target until the end of your next turn. You can end the grab as a free action.',
  'Sustain Minor': 'The grab persists until the end of your next turn.', Requirement: 'You must have a hand free.',
  _DisplayText: 'Basic Attack · the PHB card',
};
/** Opportunity Attack, printed: its effect is a melee basic attack. */
export const OPPORTUNITY_ATTACK_CARD = {
  Trigger: 'An enemy that you can see either leaves a square adjacent to you or uses a ranged or an area power while adjacent to you.',
  Effect: 'You make a melee basic attack against the target.',
} as const;

/** The creature's own melee basic attack: the block's basic attack that is melee (by its attack type or its range line). */
export function monsterMeleeBasic(m: Pick<Monster, 'powers'>): MonsterPower | null {
  const melee = (p: MonsterPower): boolean => p.attackType === 'melee' || /^\s*melee\b/i.test(p.range ?? '');
  return (m.powers ?? []).find(p => p.isBasicAttack && melee(p)) ?? null;
}

/**
 * 0.8.366 (LbzLhnpuWMGiT8WMoZPO — "The actions that all actors get -- like Charge, Bull Rush, Grab -- should be
 * listed on all enemy tokens"): the basic attacks every creature has, as the monster's own cards with its own numbers.
 * Bull Rush and Grab are Strength attacks; a monster's attack bonus for one is its Strength modifier plus one-half its level
 * (the number its stat block prints beside Str, the MM's rule for an attack no power gives). The Opportunity Attack is the
 * monster's own melee basic attack (its bonus and damage), made as an opportunity action. Cards the block already has by
 * these names are not repeated; a block with no Strength score has no Bull Rush or Grab here, one with no melee basic
 * attack no Opportunity Attack. Charge, Run and Shift are moves: the panel arms the creature's next drag with them.
 */
export function monsterBasicActions(m: Pick<Monster, 'powers' | 'level'> & { abilities?: Partial<Monster['abilities']> | null }): MonsterPower[] {
  const has = (name: string) => (m.powers ?? []).some(p => p.name.trim().toLowerCase() === name);
  const out: MonsterPower[] = [];
  const str = Number(m.abilities?.str);
  const strBonus = Number.isFinite(str) && str > 0 ? statblockAbilityMod(str, m.level ?? 0) : null;
  const card = (id: string, name: string, c: Readonly<Record<string, string>>, defense: 'Fortitude' | 'Reflex', order: number): MonsterPower => ({
    id, name, actionType: 'standard', usage: 'at-will', keywords: [], attackType: 'melee',
    range: c._AttackTypeDetail, targets: c.Target, attackBonus: strBonus ?? undefined, defense,
    hitEffect: c.Hit, ...(c.Requirement ? { requirement: c.Requirement } : {}), sortOrder: 1000 + order,
  });
  if (strBonus != null && !has('bull rush') && !has('bull rush attack')) out.push(card('basic-bull-rush', 'Bull Rush', BULL_RUSH_CARD, 'Fortitude', 1));
  if (strBonus != null && !has('grab') && !has('grab attack')) out.push(card('basic-grab', 'Grab', GRAB_CARD, 'Reflex', 2));
  const mba = monsterMeleeBasic(m);
  if (mba && !has('opportunity attack')) {
    out.push({
      ...mba, id: 'basic-opportunity-attack', name: 'Opportunity Attack', actionType: 'triggered', triggerResponse: 'opportunity',
      usage: 'at-will', triggerCondition: OPPORTUNITY_ATTACK_CARD.Trigger, isBasicAttack: false,
      effect: `${OPPORTUNITY_ATTACK_CARD.Effect.replace(/^You make/, 'It makes')} (${mba.name})`, sortOrder: 1003,
    });
  }
  return out;
}
