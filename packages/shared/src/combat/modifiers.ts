/**
 * 4e Encounter Engine — modifiers and predicates (§3.5).
 *
 * Every bonus/penalty is a declarative Modifier with a predicate over
 * things the engine knows. Evaluation happens at resolution time, per
 * target, and the SAME function serves the preview: each conditional
 * comes back with ✓/✗/manual and a reason. Typed stacking: same type
 * takes the highest, untyped stacks, penalties stack (bonusStacking).
 */

import { miscDefenseTerm } from './miscModifiers.js';
import { basicKindOf } from './keywordRules.js';
import { resolveNamedEffectBonuses } from '../rules/bonusStacking.js';
import type { TypedBonus } from '../rules/types.js';
import type {
  AttackFilter, AttackKind, Combatant, CombatantId, DefenseKey, Effect, EncounterState, Modifier, ModifierApplies, PowerDef, Predicate, RollTerm, WeaponInfo,
} from './types.js';
import { adjacent, combatantsSee, visibleSquaresOf, distanceBetween, flanks, footprintCells, inVerticalBand, keyOf, obscuredAround, specialSenseSees, zoneExempt, type Terrain } from './geometry.js';
import { lightConcealment } from './lightVision1106.js';
import { zonePredicateHolds } from './zoneHolds1206.js';
import { canFlank, conditionsOf, hiddenFrom, grantsCombatAdvantage, has, hasAgainst, isHelpless, traitActive, stanceOf, inBeastForm, affectedBy, forbids, powerKeywordsOf } from './conditions.js';
import { adjacentToCompanion, companionSpot } from './companions.js';
import { mainHeldInBothHands } from './weaponGrip.js';
import { conjurationFlankers, ownConjurationFlankReason } from './conjurationFlank.js';
import { windowVerdict } from './oGrammarB.js';
import { judgeOpenWindows } from './oGrammarE.js';

export interface EvalContext {
  state: EncounterState;
  terrain: Terrain;
  attacker: Combatant;
  /** Null for self-only evaluation (Actor panel). */
  target: Combatant | null;
  power: PowerDef | null;
  /** Keywords of the condition group being saved against; absent for attack evaluation. */
  effectKeywords?: string[];
  attackKind: AttackKind | null;
  weapon: WeaponInfo | null;
  charging: boolean;
  /** 0.8.351 (O-GRAMMAR-B item 2): the owner's own move is a run (`moveMode` predicates; engine/movement.ts `speedFor`). */
  running?: boolean;
  isOpportunityAttack: boolean;
  /** 0.8.358 (Track G, G-j): the feature whose response the attack in flight is (`Predicate 'attackVia'`). */
  viaFeature?: string | null;
  /** 0.8.295: what provoked the opportunity attack in flight (`AttackFilter.provokedBy`). Absent otherwise. */
  oaProvokedBy?: 'move' | 'ranged' | 'area' | 'act';
  /** Result of the combat-advantage derivation (computed before predicates). */
  ca: boolean;
  flanking: boolean;
  /** Update 2 (C5): this context judges a DEFENDER's modifiers against an incoming attack (`defenseWithTerms`):
   *  `attacker` is the defender, `target` the creature attacking it, and `ca` is not the defender's (it is false). */
  defending?: boolean;
  /** S5 (attack.multiHit): how the swings of the use in flight have gone for the target the rider is about —
   *  `onTarget` hits so far, `sequence` the outcome of each swing in order, `attacks` how many swings the use
   *  makes against it. Absent outside an attack. */
  hits?: { onTarget: number; attacks: number; sequence: boolean[] };
  /** 0.8.290: the natural d20 of the swing a rider is judged after ("rolled an even number for the primary attack
   *  roll" — Chaos Bolt). Absent before the die is cast. */
  natural?: number;
  /** 0.8.309: how many creatures the use in flight targeted (`self.targetCount`). Absent when no target list is
   *  known, and the gate then does not apply. */
  targetCount?: number;
  /** 0.8.318 (owed round, Cosmic Vengeance): the hit a trigger's answer is about was a critical hit
   *  (`Predicate 'triggeringCrit'`). Absent = not a critical hit, or no triggering hit. */
  triggeringCrit?: boolean;
  /** 0.8.330: the target's hit points before the hit a rider rides (`target.atFullHp`). Absent outside a hit's riders. */
  targetHpBefore?: number;
  /** 0.8.330 (Furious Assault): the attack a trigger's answer is about was a weapon attack (`Predicate 'weaponAttack'`).
   *  Absent outside such an answer. */
  triggeringWeaponAttack?: boolean;
}

export interface ConditionalResult {
  /** Stable key (the modifier's id, else its source): what `manualOverrides` is keyed by. */
  id: string;
  label: string;
  applies: boolean | 'manual';
  reason: string;
  value: number;
}

function usageKey(p: PowerDef | null): 'atWill' | 'encounter' | 'daily' | null {
  if (!p) return null;
  const k = p.usage.kind;
  return k === 'atWill' || k === 'encounter' || k === 'daily' ? k : null;
}

/** SB2: an off-hand item of the Unarmed weapon group (a spiked gauntlet) — worn on the hand, not held in it. */
export function unarmedGroup(w: { groups?: string[]; name?: string }): boolean {
  return (w.groups ?? []).some(g => g === 'unarmed') || /\bspiked gauntlet\b/i.test(w.name ?? '');
}

function wielding(ctx: EvalContext, what: Extract<Predicate, { kind: 'self.wielding' }>['what']): boolean {
  return wieldingOf(ctx.weapon ?? ctx.attacker.weapon, ctx.attacker, what);
}

/**
 * pass69 GAP-5: the same hand model, asked about a creature rather than an attack in flight, so a COMMAND can
 * consult it — RC p.243 / PHB p.290 make "you must have a hand free" a requirement of the Grab action, and the
 * requirement has no attack context to hang on.
 */
export function hasFreeHand(c: Combatant): boolean {
  return wieldingOf(c.weapon, c, 'handFree');
}

/**
 * 0.8.325 (the Phase 3 grab pass's open case): how many hands are free to START a grab. RC Grabbed (wording from
 * memory): holding a creature "occupies whatever appendage … the grabber used to initiate the grab", so each creature
 * already held takes a hand: two hands, less a two-handed or double weapon (both), a main-hand weapon, and a shield or
 * an off-hand item (the hand model `handFree` reads: a spiked gauntlet leaves its hand free), less `status.grabbing`.
 * A longsword and one empty hand hold one creature; two empty hands hold two.
 */
export function freeHandsForGrab(c: Combatant): number {
  const w = c.weapon;
  if (w?.twoHanded || w?.double) return 0;
  const off = c.offHand;
  const shield = !!off?.shield || !!c.shield;
  let hands = 2;
  if (w && !unarmedGroup(w)) hands -= 1;
  if (shield || (off && !unarmedGroup(off))) hands -= 1;
  return Math.max(0, hands - (c.status.grabbing?.length ?? 0));
}

/** 0.8.314: the grip in words a player can act on, instead of the predicate's own token. */
function wieldingWords(what: Extract<Predicate, { kind: 'self.wielding' }>['what'], ok: boolean): string {
  const no = ok ? '' : 'not ';
  switch (what) {
    case 'offhand': case 'twoWeapons': return `${no}wielding a weapon in each hand`;
    case 'twoHanded': return `${no}wielding a two-handed weapon`;
    case 'inTwoHands': return `${no}wielding a weapon in two hands`;
    case 'versatileTwoHands': return `${no}wielding a versatile weapon in two hands`;
    case 'oneHanded': return `${no}wielding a one-handed weapon`;
    case 'shield': return ok ? 'using a shield' : 'not using a shield';
    case 'handFree': return ok ? 'a hand is free' : 'no hand is free';
    case 'unarmed': return ok ? 'unarmed' : 'not unarmed';
    case 'lightBlade': return `${no}wielding a light blade`;
    case 'heavyBlade': return `${no}wielding a heavy blade`;
    default: return `${no}wielding a ${what}`;
  }
}

/** What the ENGINE has in the two hands, named — the state every wielding requirement is read against. */
function handsInHand(c: Combatant): string {
  const main = c.weapon?.name ?? null;
  const off = c.offHand?.name ?? null;
  if (!main && !off) return 'both hands empty';
  return `in hand: ${main ?? 'nothing'}${off ? ` / off hand: ${off}` : '; the off hand is empty'}`;
}

function wieldingOf(w: WeaponInfo | null | undefined, attacker: Combatant, what: Extract<Predicate, { kind: 'self.wielding' }>['what']): boolean {
  const off = attacker.offHand;
  const shield = !!off?.shield || !!attacker.shield;
  switch (what) {
    case 'twoHanded': return !!w?.twoHanded;
    // 0.8.351 (O-WEAPONS): "in two hands" — the main weapon held in both (a two-handed one, or a versatile one in the
    // two-hand grip with the other hand empty, the 0.8.348 Two hands switch).
    case 'inTwoHands': return mainHeldInBothHands(attacker);
    case 'versatileTwoHands': return !!attacker.weapon?.versatile && !attacker.weapon.twoHanded && mainHeldInBothHands(attacker);
    case 'shield': return shield;
    // sHlLtCzaugYjDO3VJ3LA: a double weapon's secondary end counts as an off-hand weapon (Adventurer's Vault,
    // "Double Weapons") — Twin Strike / Two-Weapon Fighting / the ranger's Two-Blade Fighting Style all read
    // this. The seat (heroSetup) normally synthesizes an actual off-hand WeaponInfo for the secondary end, so
    // `off` is usually set too; `w?.double` is the fallback for a combatant built without that seat step.
    case 'offhand': case 'twoWeapons': return (!!off && !off.shield) || !!w?.double;
    // SB2 (schema 15): a weapon of the Unarmed group in the off hand — a spiked gauntlet — leaves the hand free,
    // the reading the builder took for Brawler Style in 0.8.256 (the gauntlet occupies the hands slot, not the
    // hand). A dagger or a shield still fills it. A double weapon fills both hands regardless of `off`.
    case 'handFree': return (!w || !w.twoHanded) && !w?.double && !(off && !off.shield && !unarmedGroup(off)) && !shield;
    case 'oneHanded': return !!w && !w.twoHanded;
    case 'unarmed': return !w && !off;
    // 0.8.339 (u2vy6CKj — Sudden Bolt beside Two-Fisted Shooter): "you must be wielding a crossbow" is met
    // by EITHER hand. The predicate read the main hand alone, so a dagger in the main hand and the hand crossbow in
    // the off hand refused the card while its ranged attack (which `weaponFor` already swings with the off hand)
    // was fine. A shield is not a weapon in hand.
    case 'lightBlade': return inEitherHand(w, off, 'light blade');
    // SC2: "while wielding a heavy blade" (Heavy Blade Expertise's +2 to all defenses against opportunity attacks).
    case 'heavyBlade': return inEitherHand(w, off, 'heavy blade');
    case 'bow': return inEitherHand(w, off, 'bow');
    case 'crossbow': return inEitherHand(w, off, 'crossbow');
    case 'sling': return inEitherHand(w, off, 'sling');
    case 'shuriken': return inEitherHand(w, off, 'shuriken') || /shuriken/i.test(w?.name ?? '') || /shuriken/i.test(off && !off.shield ? off.name : '');
  }
}

/** 0.8.339: a weapon of `group` in the attacking hand or the off hand (a shield there is no weapon). */
function inEitherHand(w: WeaponInfo | null | undefined, off: WeaponInfo | null | undefined, group: string): boolean {
  return !!w?.groups.includes(group) || (!!off && !off.shield && off.groups.includes(group));
}

/** 0.8.317 (round 2): what a card leaves on the board that `self.powerActive` can look for — a zone or a
 *  conjuration, anywhere in its lines (a `when` or a `choose` branch, a mid-line area). Null when it places neither. */
export function placedBy(def: PowerDef): 'zone' | 'conjuration' | null {
  let found: 'zone' | 'conjuration' | null = null;
  const walk = (list: Effect[] | undefined): void => {
    for (const e of list ?? []) {
      if (found) return;
      if (e.kind === 'zone') found = 'zone';
      else if (e.kind === 'conjure') found = 'conjuration';
      else if (e.kind === 'when') { walk(e.then); walk(e.else); }
      else if (e.kind === 'choose') { walk(e.then); for (const o of e.options ?? []) walk(o.then); }
      else if (e.kind === 'areaEffect') walk(e.effects);
    }
  };
  walk(def.effect); walk(def.hit); walk(def.miss); walk(def.before);
  return found;
}

/** Evaluate one predicate. Manual predicates return 'manual' unless an
 *  override says on/off. */
export function evalPredicate(p: Predicate, ctx: EvalContext, override?: 'auto' | 'on' | 'off'): { applies: boolean | 'manual'; reason: string } {
  const t = ctx.target;
  const need = (what: string): { applies: boolean | 'manual'; reason: string } => ({ applies: false, reason: `needs a ${what}` });
  switch (p.kind) {
    case 'always': return { applies: true, reason: 'always' };
    case 'manual':
      if (override === 'on') return { applies: true, reason: `${p.label} (set on)` };
      if (override === 'off') return { applies: false, reason: `${p.label} (set off)` };
      return { applies: 'manual', reason: p.label };
    case 'and': {
      const parts = p.all.map(q => evalPredicate(q, ctx, override));
      if (parts.some(r => r.applies === false)) return { applies: false, reason: parts.find(r => r.applies === false)!.reason };
      if (parts.some(r => r.applies === 'manual')) return { applies: 'manual', reason: parts.find(r => r.applies === 'manual')!.reason };
      return { applies: true, reason: parts.map(r => r.reason).join(', ') };
    }
    case 'or': {
      const parts = p.any.map(q => evalPredicate(q, ctx, override));
      const hit = parts.find(r => r.applies === true);
      if (hit) return hit;
      if (parts.some(r => r.applies === 'manual')) return { applies: 'manual', reason: parts.find(r => r.applies === 'manual')!.reason };
      return { applies: false, reason: parts.map(r => r.reason).join('; ') };
    }
    case 'not': {
      const r = evalPredicate(p.p, ctx, override);
      if (r.applies === 'manual') return r;
      return { applies: !r.applies, reason: r.applies ? `not (${r.reason})` : `not: ${r.reason}` };
    }
    // 0.8.365 (lane Z2): a zone's grant — "+2 to attack rolls against creatures in the zone" (`zonePredicateHolds`).
    case 'zone': return zonePredicateHolds(ctx.state, p, ctx.attacker, t);
    case 'attackType': {
      const ok = ctx.attackKind != null && p.any.includes(ctx.attackKind);
      return { applies: ok, reason: ok ? `${ctx.attackKind} attack` : `not a ${p.any.join('/')} attack` };
    }
    case 'weaponGroup': {
      // 0.8.351 (O-TRAITS): `hand` asks what that hand holds (a shield is no weapon), as `weaponName` does.
      const w = p.hand === 'offHand' ? (ctx.attacker.offHand?.shield ? null : ctx.attacker.offHand) : p.hand === 'main' ? ctx.attacker.weapon : ctx.weapon ?? ctx.attacker.weapon;
      const ok = !!w && p.any.some(g => w.groups.includes(g));
      return { applies: ok, reason: ok ? `wielding a ${p.any.find(g => w!.groups.includes(g))}` : `not wielding a ${p.any.join('/')}` };
    }
    case 'keyword': {
      // 0.8.363 (E, NXh6logE): a power's beast-form-only keywords count while its user is in beast form (`powerKeywordsOf`).
      const kws = new Set((ctx.effectKeywords ?? (ctx.power ? powerKeywordsOf(ctx.attacker, ctx.power) : [])).map(k => k.toLowerCase()));
      const extra = new Set<string>([ctx.power?.className ?? '', ctx.power?.name.toLowerCase() ?? '']);
      const hit = p.any.find(k => kws.has(k.toLowerCase()) || extra.has(k.toLowerCase()));
      return { applies: !!hit, reason: hit ? `${hit} power` : `power lacks ${p.any.join('/')}` };
    }
    case 'usage': {
      const u = usageKey(ctx.power);
      const ok = u != null && p.any.includes(u);
      return { applies: ok, reason: ok ? `${u} power` : `not a ${p.any.join('/')} power` };
    }
    case 'vsDefense': {
      const vs = ctx.power?.attack?.vs ?? null;
      const ok = vs != null && p.any.includes(vs);
      return { applies: ok, reason: ok ? `attack vs ${vs}` : `not vs ${p.any.join('/')}` };
    }
    case 'defense': return { applies: true, reason: `applies to ${p.which.join('/')}` };
    case 'basic': {
      const b = basicKindOf(ctx.power);
      const ok = b != null && (!p.which || p.which === b);
      return { applies: ok, reason: ok ? `${b} basic attack` : 'not a basic attack' };
    }
    case 'opportunityAttack': return { applies: ctx.isOpportunityAttack, reason: ctx.isOpportunityAttack ? 'opportunity attack' : 'not an opportunity attack' };
    case 'attackVia': {
      const ok = (ctx.isOpportunityAttack && p.any.includes('opportunity')) || (!!ctx.viaFeature && p.any.includes(ctx.viaFeature));
      return { applies: ok, reason: ok ? `made because of ${ctx.viaFeature ?? 'an opportunity attack'}` : `not made because of ${p.any.join(' or ')}` };
    }
    case 'charging': return { applies: ctx.charging, reason: ctx.charging ? 'charging' : 'not charging' };
    case 'target.has': {
      if (!t) return need('target');
      // 0.8.330 (Assassin's Strike's "if the target is helpless"): helpless is also what unconsciousness, petrification
      // and dying make a creature (RC p.231), not only the explicit condition.
      const ok = p.condition === 'helpless' ? isHelpless(t) : has(t, p.condition);
      return { applies: ok, reason: ok ? `target is ${p.condition}` : `target is not ${p.condition}` };
    }
    case 'target.isEnemy': {
      const actor = ctx.attacker;
      if (!t || !actor) return need('target and attacker');
      // Match ordinary target filtering: different known sides are enemies.
      // Explicit identity/context guards keep panel or malformed input closed.
      const sides = ['party', 'enemy', 'neutral'];
      const ok = t.id !== actor.id && sides.includes(t.side) && sides.includes(actor.side) && t.side !== actor.side;
      return { applies: ok, reason: ok ? 'target is an enemy' : 'target is not an enemy' };
    }
    case 'target.atFullHp': {
      if (!t) return need('target');
      const ok = (ctx.targetHpBefore ?? t.hp) >= t.maxHp;
      return { applies: ok, reason: ok ? 'target was at full hit points' : 'target was not at full hit points' };
    }
    case 'target.isBloodied': {
      if (!t) return need('target');
      const ok = t.hp <= t.bloodiedValue;
      return { applies: ok, reason: ok ? 'target is bloodied' : 'target is not bloodied' };
    }
    case 'target.surgesAtLeast': {
      if (!t) return need('target');
      const ok = t.surges >= p.count;
      return { applies: ok, reason: ok ? `target has ${t.surges} healing surge${t.surges === 1 ? '' : 's'}` : `target has ${t.surges} healing surge${t.surges === 1 ? '' : 's'} (needs ${p.count})` };
    }
    case 'target.isolated': {
      if (!t) return need('target');
      const others = Object.values(ctx.state.combatants).filter(c => c.id !== t.id && c.id !== ctx.attacker.id && !c.status.dead && !c.status.removed && adjacent(c, t));
      const ok = others.length === 0;
      return { applies: ok, reason: ok ? 'no other creature is adjacent to the target' : `${others[0].name} is adjacent to the target` };
    }
    case 'target.adjacentToFoe': {
      // 0.8.353 (O-GRAMMAR-E item 6 — Corralling Song): a creature hostile to the target stands beside it.
      if (!t) return need('target');
      const foe = Object.values(ctx.state.combatants).find(c => c.id !== t.id && c.side !== t.side && c.kind !== 'object' && !c.status.dead && !c.status.removed && adjacent(c, t));
      return { applies: !!foe, reason: foe ? `${foe.name} is adjacent to the target` : 'nobody hostile to the target is adjacent to it' };
    }
    case 'target.noAlliesAdjacent': {
      if (!t) return need('target');
      const others = Object.values(ctx.state.combatants).filter(c => c.id !== t.id && c.side === t.side && c.kind !== 'object' && !c.status.dead && !c.status.removed && adjacent(c, t));
      const ok = others.length === 0;
      return { applies: ok, reason: ok ? 'no other enemy is adjacent to the target' : `${others[0].name} is adjacent to the target` };
    }
    case 'target.grantsCA': {
      if (!t) return need('target');
      return { applies: ctx.ca, reason: ctx.ca ? 'combat advantage' : 'no combat advantage' };
    }
    case 'self.advantageOver': {
      if (!t) return need('target');
      // The owner's own attack: the attack's combat advantage is the answer.
      if (!ctx.defending) return { applies: ctx.ca, reason: ctx.ca ? `combat advantage against ${t.name}` : `no combat advantage against ${t.name}` };
      // A defense: would the defender have combat advantage against its attacker right now? Judged as the attack it
      // could make from where it stands — a melee one when the attacker is in its reach (so flanking counts), a ranged
      // one otherwise — and never against a creature it cannot see (PHB p.279, "Must See Target").
      const me = ctx.attacker;
      if (t.id === me.id || t.side === me.side || t.kind === 'object') return { applies: false, reason: `${t.name} is not an enemy` };
      const kind: AttackKind = distanceBetween(me, t) <= Math.max(1, me.reach) ? 'melee' : 'ranged';
      const r = combatAdvantage({ state: ctx.state, terrain: ctx.terrain, attacker: me, target: t, power: null, attackKind: kind, weapon: me.weapon, charging: false, isOpportunityAttack: false });
      const ok = r.ca && seesCreature(ctx.terrain, me, t);
      return { applies: ok, reason: ok ? `you have combat advantage against ${t.name} (${r.reasons[0] ?? 'combat advantage'})` : `you do not have combat advantage against ${t.name}` };
    }
    case 'target.markedByMe': {
      if (!t) return need('target');
      const ok = t.marks.markedBy === ctx.attacker.id;
      return { applies: ok, reason: ok ? 'target is marked by you' : 'target is not marked by you' };
    }
    case 'target.designated': {
      if (!t) return need('target');
      const d = t.designations;
      const ok = p.which === 'quarry' ? d.quarryOf === ctx.attacker.id
        : p.which === 'curse' ? d.cursedBy.includes(ctx.attacker.id)
        : p.which === 'oath' ? d.oathOf === ctx.attacker.id
        : d.shroudsBy.some(s => s.by === ctx.attacker.id);
      return { applies: ok, reason: ok ? `target is your ${p.which}` : `target is not your ${p.which}` };
    }
    case 'target.grabbedByMe': {
      if(!t)return need('target');const ok=conditionsOf(t,'grabbed').some(g=>g.sourceId===ctx.attacker.id);
      return {applies:ok,reason:ok?'target is grabbed by you':'target is not grabbed by you'};
    }
    case 'target.creatureType': {
      if (!t) return need('target');
      const types = (t.creatureType ?? []).map(x => x.toLowerCase());
      const hit = p.any.find(x => types.includes(x.toLowerCase()));
      return { applies: !!hit, reason: hit ? `target is ${hit}` : `target is not ${p.any.join('/')}` };
    }
    case 'target.size': {
      if (!t) return need('target');
      const ok = p.any.includes(t.size);
      return { applies: ok, reason: ok ? `target is ${t.size}` : `target is ${t.size}, not ${p.any.join('/')}` };
    }
    case 'self.itemMode': {
      const set = ctx.attacker.conditions.find(x => x.kind === 'custom' && x.data?.itemMode?.item === p.item)?.data?.itemMode?.mode;
      const ok = set ? set === p.mode : !!p.isDefault;
      return { applies: ok, reason: ok ? `${p.item}: ${p.mode}` : `${p.item} is set to another property` };
    }
    case 'self.has': {
      const ok = has(ctx.attacker, p.condition);
      return { applies: ok, reason: ok ? `you are ${p.condition}` : `you are not ${p.condition}` };
    }
    case 'self.grabbing': {
      const ok = ctx.attacker.status.grabbing.length > 0;
      return { applies: ok, reason: ok ? 'you are grabbing a creature' : 'you are not grabbing a creature' };
    }
    case 'self.bloodied': {
      const ok = ctx.attacker.hp <= ctx.attacker.bloodiedValue;
      return { applies: ok, reason: ok ? 'you are bloodied' : 'you are not bloodied' };
    }
    case 'self.adjacentToSource': return { applies: false, reason: 'the granting creature is not known' };
    case 'self.adjacentToId': {
      // SC2: the holder is adjacent to the creature that granted the bonus (Battleborn Acuity's allies beside the ardent).
      const src = ctx.state.combatants[p.id];
      const ok = !!src && !src.status.dead && !src.status.removed && (src.id === ctx.attacker.id || adjacent(src, ctx.attacker));
      return { applies: ok, reason: ok ? `adjacent to ${src?.name ?? 'the source'}` : `not adjacent to ${src?.name ?? 'the source'}` };
    }
    case 'self.extraSurges': {
      // 0.8.348 (D-TRAITS, Vampiric Action): more healing surges than the usual number for the day.
      const ok = ctx.attacker.surgesPerDay > 0 && ctx.attacker.surges > ctx.attacker.surgesPerDay;
      return { applies: ok, reason: ok ? `${ctx.attacker.surges} healing surges, more than your usual ${ctx.attacker.surgesPerDay}` : 'no more healing surges than usual' };
    }
    case 'self.hasTempHp': {
      // SC1 (predicate.selfState): "whenever you have temporary hit points" (Battlerager Vigor).
      const ok = ctx.attacker.tempHp > 0;
      return { applies: ok, reason: ok ? `you have ${ctx.attacker.tempHp} temporary hit points` : 'you have no temporary hit points' };
    }
    case 'self.wielding': {
      const ok = wielding(ctx, p.what);
      // 0.8.314 (ugzhPd2EA9UordDzSrB6): Jaws of the Wolf refused with the bare predicate word —
      // "(not wielding offhand)" — while the gear drawer showed two longswords, and there was no way to tell
      // whether the card was wrong or the table simply had not been told about the second sword. The refusal
      // says what the ENGINE has in hand, which is the state the requirement is read against.
      return { applies: ok, reason: `${wieldingWords(p.what, ok)} (${handsInHand(ctx.attacker)})` };
    }
    case 'weaponName': {
      const w = p.hand === 'offHand' ? (ctx.attacker.offHand?.shield ? null : ctx.attacker.offHand) : p.hand === 'main' ? ctx.attacker.weapon : ctx.weapon ?? ctx.attacker.weapon;
      const name = (w?.name ?? '').toLowerCase().replace(/\s*\+\d+\s*$/, '');
      // 0.8.330: the enchantment the weapon carries answers to its own item's name ("with this weapon" on Master's Blade).
      const ench = (w?.enchantmentName ?? '').toLowerCase().replace(/\s*\+\d+\s*$/, '');
      const hit = w ? p.any.find(n => name === n.toLowerCase() || name.endsWith(` ${n.toLowerCase()}`) || name.startsWith(`${n.toLowerCase()} `) || (!!ench && ench === n.toLowerCase())) : undefined;
      return { applies: !!hit, reason: hit ? `wielding a ${hit}` : `not wielding a ${p.any.join('/')}` };
    }
    case 'implement': {
      const ok = !!ctx.power && (!!ctx.power.attack?.implement || (ctx.power.keywords.includes('implement') && !ctx.power.keywords.includes('weapon')));
      return { applies: ok, reason: ok ? 'implement attack' : 'not an implement attack' };
    }
    // pass69 (epic delve GAP-1): Implement Expertise's chosen type. The implement the sheet resolved is the one
    // the attack goes through; its groups carry the type ("staff", "orb", "wand", "rod", "holy symbol", "totem"),
    // and the printed name is the fallback for a row whose groups the import did not fill. A sheet with no
    // implement at all leaves the scope to the seat rather than silently claiming or denying the bonus.
    case 'implementName': {
      const bare = (n: string | undefined): string => (n ?? '').toLowerCase().replace(/\s*\+\d+\s*$/, '').trim();
      const imp = ctx.attacker.implement;
      const hit = imp ? p.any.find(n => bare(n) === bare(imp.name) || (!!imp.enchantmentName && bare(n) === bare(imp.enchantmentName))) : undefined;
      return { applies: !!hit, reason: hit ? `using the ${hit}` : `not using the ${p.any.join('/')}` };
    }
    case 'implementType': {
      const imp = ctx.attacker.implement ?? ctx.weapon ?? ctx.attacker.weapon;
      if (!imp) return { applies: 'manual', reason: `no implement on the sheet to match ${p.any.join('/')}` };
      const name = imp.name.toLowerCase();
      const groups = imp.groups.map(g => g.toLowerCase());
      const hit = p.any.find(t => { const k = t.toLowerCase(); return groups.includes(k) || name === k || name.includes(k); });
      return { applies: !!hit, reason: hit ? `using a ${hit}` : `not using a ${p.any.join('/')}` };
    }
    case 'self.armor': {
      const cat = (ctx.attacker.armorCategory ?? '').toLowerCase();
      const type = ctx.attacker.armorType ?? null;
      // A sheet that names no armor at all (no equipment loaded) leaves the scope to the seat; 'none' is explicit.
      if (!cat && !type) return { applies: 'manual', reason: `armor worn (${p.any.join('/')}) is not on the sheet` };
      const worn = type === 'none' || !cat ? 'none' : cat;
      const hit = p.any.find(a => a === worn || (a === 'light' && type === 'light') || (a === 'heavy' && type === 'heavy') || (a === 'none' && worn === 'none'));
      return { applies: !!hit, reason: hit ? `wearing ${worn === 'none' ? 'no armor' : worn}` : `wearing ${worn === 'none' ? 'no armor' : worn}, not ${p.any.join('/')}` };
    }
    case 'self.adjacentTo': {
      const min = p.min ?? 1;
      const n = Object.values(ctx.state.combatants).filter(c => c.id !== ctx.attacker.id && !c.status.dead && !c.status.removed && c.kind !== 'object'
        && !(p.exceptTarget && ctx.target && c.id === ctx.target.id)
        && (p.who === 'ally' ? c.side === ctx.attacker.side : c.side !== ctx.attacker.side) && adjacent(c, ctx.attacker)).length;
      // 0.8.348 (D-LEADERS): `max` — "while no allies are adjacent to you" (at most 0).
      const ok = n >= min && (p.max == null || n <= p.max);
      return { applies: ok, reason: ok ? `${n} ${p.who === 'ally' ? 'allies' : 'enemies'} adjacent to you` : p.max != null && n > p.max ? `${n} ${p.who === 'ally' ? 'allies' : 'enemies'} adjacent to you (at most ${p.max})` : `only ${n} of ${min} ${p.who === 'ally' ? 'allies' : 'enemies'} adjacent to you` };
    }
    case 'ally.within': {
      // Coverage batch 1: `bloodied` — a bloodied ally (Rallying Lure's "if no bloodied allies are within 5 squares of you").
      const ally = Object.values(ctx.state.combatants).find(c => c.id !== ctx.attacker.id && c.side === ctx.attacker.side && !c.status.dead && !c.status.removed && c.kind !== 'object' && distanceBetween(c, ctx.attacker) <= p.squares
        && (!p.bloodied || c.hp <= c.bloodiedValue)
        && (p.race?.length && (c.race || c.creatureType?.length)
          // 0.8.353 (O-REROLL-C): the ally's race on the board (a hero's from the sheet, a monster's creature type).
          ? p.race.some(r => c.race === r || (c.creatureType ?? []).some(t => t.toLowerCase() === r))
          : (!p.hasPower?.length || c.powers.some(x => p.hasPower!.includes(x.def.name.toLowerCase().replace(/\s*\([^)]*\)\s*$/, '').trim())))));
      const what = p.bloodied ? 'bloodied ally' : p.race?.length ? `${p.race.join(' or ')} ally` : p.hasPower?.length ? `ally with ${p.hasPower.join(' or ')}` : 'ally';
      return { applies: !!ally, reason: ally ? `${ally.name} is within ${p.squares} squares of you` : `no ${what} within ${p.squares} squares of you` };
    }
    case 'target.attackedMeThisTurn': {
      if (!t) return need('target');
      const ok = (t.history.attackedThisTurn ?? []).includes(ctx.attacker.id);
      return { applies: ok, reason: ok ? `${t.name} attacked you this turn` : `${t.name} did not attack you this turn` };
    }
    case 'target.movedThisTurn': {
      if (!t) return need('target');
      const all = (t.history.squaresMovedThisTurn ?? 0) + (t.history.effectMovedSquaresThisTurn ?? 0);
      const n = p.walkOnly ? Math.max(0, all - (t.history.shiftedSquaresThisTurn ?? 0)) : all;
      const ok = n >= p.atLeast;
      return { applies: ok, reason: `${t.name} moved ${n} square${n === 1 ? '' : 's'}${p.walkOnly ? ' (not counting shifts)' : ''} this turn` };
    }
    case 'target.near': {
      if (!t) return need('target');
      // Coverage batch 1: a creature other than the target within `squares` of it (any creature, or the actor's
      // enemies / allies — the actor itself counts as neither side's "ally" here but is a creature).
      const near = Object.values(ctx.state.combatants).find(c => c.id !== t.id && !c.status.dead && !c.status.removed && c.kind !== 'object'
        && (p.side === 'creature' || (p.side === 'enemy' ? c.side !== ctx.attacker.side : c.side === ctx.attacker.side && c.id !== ctx.attacker.id))
        && distanceBetween(c, t) <= p.squares);
      const what = p.side === 'creature' ? 'creature' : p.side;
      return { applies: !!near, reason: near ? `${near.name} is within ${p.squares} squares of the target` : `no ${what} within ${p.squares} squares of the target` };
    }
    case 'target.within': {
      if (!t) return need('target');
      const d = distanceBetween(ctx.attacker, t);
      const ok = p.min ? d >= p.squares : d <= p.squares;
      return { applies: ok, reason: ok ? `target is ${d} squares away` : `target is ${d} squares away, ${p.min ? 'closer than' : 'farther than'} ${p.squares}` };
    }
    case 'target.sizeRelative': {
      if (!t) return need('target');
      // S5 (Tide of Iron): "no larger than one size category larger than you" counts categories, not cells —
      // tiny, small and medium are three categories in one cell.
      const RANK: Record<string, number> = { tiny: 0, small: 1, medium: 2, large: 3, huge: 4, gargantuan: 5 };
      const a=RANK[ctx.attacker.size]??2,b=RANK[t.size]??2;
      const ok = p.is === 'larger' ? b > a : p.is === 'smaller' ? b < a : p.is === 'sameOrSmaller' ? b <= a : p.is === 'sameOrLarger' ? b >= a
        : p.is === 'atMostOneLarger' ? (RANK[t.size] ?? 2) - (RANK[ctx.attacker.size] ?? 2) <= 1 : b === a;
      return { applies: ok, reason: ok ? `target is ${t.size} (${p.is} than you)` : `target is ${t.size}, not ${p.is}` };
    }
    case 'attackHits': {
      // S5 (attack.multiHit): read off the frame's tally; with no attack in flight the rider does not apply.
      const h = ctx.hits;
      if (!h) return { applies: false, reason: 'no attack in flight' };
      const ok = p.count === 'both' ? h.onTarget >= 2 || (h.attacks < 2 && h.onTarget >= h.attacks)
        : p.count === 'all' ? h.onTarget >= h.attacks
        : p.count === 'atLeastOne' ? h.onTarget >= 1
        : p.count === 'none' ? h.sequence.length >= h.attacks && h.onTarget === 0
        : p.count === 'first' ? h.sequence[0] === true
        : p.count === 'second' ? h.sequence[1] === true
        : h.onTarget >= p.count;
      return { applies: ok, reason: ok ? `${h.onTarget} of ${h.attacks} attacks hit` : `${h.onTarget} of ${h.attacks} attacks hit (${String(p.count)} needed)` };
    }
    case 'self.targetCount': {
      // 0.8.309 (Vault the Fallen): a rider the card grants only at the top of its target range. With no target
      // list known the gate does NOT apply — the permission is never granted on a guess.
      const n = ctx.targetCount;
      if (n == null) return { applies: false, reason: 'the number of targets is not known here' };
      const ok = n >= p.min && (p.max == null || n <= p.max);
      const want = p.max == null ? `${p.min} or more` : p.max === p.min ? `exactly ${p.min}` : `${p.min}-${p.max}`;
      return { applies: ok, reason: `${n} target${n === 1 ? '' : 's'} (${want} needed)` };
    }
    case 'self.ability': {
      const score = ctx.attacker.abilities[p.ability] ?? 10;
      const ok = score >= p.min;
      return { applies: ok, reason: ok ? `${p.ability} ${score}` : `${p.ability} ${score}, below ${p.min}` };
    }
    case 'self.charged': return { applies: ctx.charging, reason: ctx.charging ? 'charging' : 'not charging' };
    case 'self.firstAttackThisTurn': {
      const ok = ctx.attacker.history.attacksThisTurn === 0;
      return { applies: ok, reason: ok ? 'first attack this turn' : 'not the first attack this turn' };
    }
    case 'range': {
      if (!t) return need('target');
      const adj = adjacent(ctx.attacker, t);
      const ok = p.is === 'adjacent' ? adj : !adj;
      return { applies: ok, reason: ok ? `target is ${p.is}` : `target is ${adj ? 'adjacent' : 'not adjacent'}` };
    }
    case 'ally.adjacentTo': {
      if (!t) return need('target');
      const ally = Object.values(ctx.state.combatants).find(c => c.id !== ctx.attacker.id && c.side === ctx.attacker.side && !c.status.dead && !c.status.removed && adjacent(c, t));
      return { applies: !!ally, reason: ally ? `${ally.name} is adjacent to the target` : 'no ally is adjacent to the target' };
    }
    case 'flanking': return { applies: ctx.flanking, reason: ctx.flanking ? 'flanking' : 'not flanking' };
    // 0.8.351 (O-SIGHT-OA, Enmity's Eye): the power used, by name.
    case 'power.name': {
      const name = (ctx.power?.name ?? '').toLowerCase().replace(/\s*\([^)]*\)\s*$/, '').trim();
      const ok = !!name && p.any.some(x => x.toLowerCase() === name);
      return { applies: ok, reason: ok ? `using ${ctx.power!.name}` : `not ${p.any.join(' / ')}` };
    }
    case 'power.class': {
      const cls = (ctx.power?.className ?? '').toLowerCase();
      const ok = !!cls && p.any.some(x => x.toLowerCase() === cls);
      return { applies: ok, reason: ok ? `${cls} power` : `not a ${p.any.join('/')} power` };
    }
    case 'target.hasNotActed': {
      if (!t) return need('target');
      const ok = !t.history.actedThisEncounter;
      return { applies: ok, reason: ok ? 'target has not acted yet' : 'target has already acted' };
    }
    // 0.8.330 (Dancing Cobra): an opportunity attack of the target's against the actor, in the turn now running.
    case 'target.oaAgainstMeThisTurn': {
      if (!t) return need('target');
      const ok = (t.history.oaAgainstThisTurn ?? []).includes(ctx.attacker.id);
      return { applies: ok, reason: ok ? 'the target made an opportunity attack against you this turn' : 'no opportunity attack from the target this turn' };
    }
    case 'alliesAdjacentToTarget': {
      if (!t) return need('target');
      const n = Object.values(ctx.state.combatants).filter(c => c.id !== ctx.attacker.id && c.side === ctx.attacker.side && !c.status.dead && !c.status.removed && c.kind !== 'object' && adjacent(c, t)).length;
      const ok = n >= p.min;
      return { applies: ok, reason: ok ? `${n} allies adjacent to the target` : `only ${n} of ${p.min} allies adjacent to the target` };
    }
    case 'target.isHelpless': {
      if (!t) return need('target');
      const ok = isHelpless(t);
      return { applies: ok, reason: ok ? 'target is helpless' : 'target is not helpless' };
    }
    // 0.8.348 (F-ALT): flying = up in the air or moving by flight (engine/altitude.ts `isFlying`, inlined: this module
    // sits below the engine).
    case 'target.flying': {
      if (!t) return need('target');
      const ok = (t.altitude ?? 0) > 0 || t.moveMode === 'fly';
      return { applies: ok, reason: ok ? 'the target is flying' : 'the target is not flying' };
    }
    case 'self.flying': {
      const me = ctx.attacker;
      const ok = (me.altitude ?? 0) > 0 || me.moveMode === 'fly';
      return { applies: ok, reason: ok ? 'you are flying' : 'you are not flying' };
    }
    case 'target.isMinion': {
      if (!t) return need('target');
      const ok = t.groupRole === 'minion';
      return { applies: ok, reason: ok ? 'target is a minion' : 'target is not a minion' };
    }
    // 0.8.330 (Challenge-Seeking Weapon, Rod of First Blood, Spiteful Glamor's shape): "an enemy at maximum hit points";
    // and the owner's own ("while you're at maximum hit points" — Symbol of Vigor, Heaven's Shield).
    case 'target.atMaxHp': {
      if (!t) return need('target');
      const ok = t.hp >= t.maxHp;
      return { applies: ok, reason: ok ? 'target is at maximum hit points' : 'target is below maximum hit points' };
    }
    case 'self.atMaxHp': {
      const ok = ctx.attacker.hp >= ctx.attacker.maxHp;
      return { applies: ok, reason: ok ? 'you are at maximum hit points' : 'you are below maximum hit points' };
    }
    // 0.8.348 (D-GRAMMAR item 9): the actor's own state, judged where the bonus is rolled (saves, speed, initiative).
    case 'self.resource': {
      const have = p.what === 'actionPoints' ? (ctx.attacker.actions?.actionPoints ?? 0) : p.what === 'healingSurges' ? (ctx.attacker.surges ?? 0) : p.what === 'milestones' ? (ctx.attacker.usage?.milestones ?? 0) : (ctx.attacker.usage?.pools?.pp ?? 0);
      const ok = (p.min == null || have >= p.min) && (p.max == null || have <= p.max);
      const word = p.what === 'actionPoints' ? 'action point' : p.what === 'healingSurges' ? 'healing surge' : p.what === 'milestones' ? 'milestone' : 'power point';
      return { applies: ok, reason: `${have} ${word}${have === 1 ? '' : 's'}` };
    }
    case 'self.powerReady': {
      const name = (d: { name: string }): string => d.name.toLowerCase().replace(/\s*\([^)]*\)\s*$/, '').trim();
      const ready = ctx.attacker.powers.find(x => !x.expended && p.any.includes(name(x.def)));
      return { applies: !!ready, reason: ready ? `${ready.def.name} is not expended` : `no ${p.any.join(' or ')} left to expend` };
    }
    case 'self.initiativeAboveEnemies': {
      const mine = ctx.state.initiative?.[ctx.attacker.id];
      const theirs = Object.values(ctx.state.combatants).filter(c => c.side !== ctx.attacker.side && !c.status.dead && !c.status.removed && c.kind !== 'object').map(c => ctx.state.initiative?.[c.id]).filter((n): n is number => n != null);
      const ok = mine != null && theirs.every(n => mine > n);
      return { applies: ok, reason: ok ? "your initiative is above every enemy's" : "an enemy's initiative is not below yours" };
    }
    case 'self.firstTurn': {
      const ok = !!ctx.attacker.history?.firstTurnOfEncounter;
      return { applies: ok, reason: ok ? 'your first turn of the encounter' : 'not your first turn of the encounter' };
    }
    case 'self.flying': {
      const ok = (ctx.attacker.altitude ?? 0) > 0;
      return { applies: ok, reason: ok ? 'you are flying' : 'you are not flying' };
    }
    // S7 (summon.spiritCompanion): "while adjacent to your spirit companion", "against enemies adjacent to your
    // spirit companion", "Your spirit companion must (not) be present". The companion is the ATTACKER's (an owned
    // creature's owner is the one whose companion it is).
    case 'self.adjacentToCompanion': {
      const ownerId = ctx.attacker.ownerId ?? ctx.attacker.id;
      const ok = adjacentToCompanion(ctx.state, ctx.attacker, ownerId);
      return { applies: ok, reason: ok ? 'adjacent to your companion' : companionSpot(ctx.state, ownerId) ? 'not adjacent to your companion' : 'no companion is present' };
    }
    case 'target.adjacentToCompanion': {
      if (!t) return need('target');
      const ownerId = ctx.attacker.ownerId ?? ctx.attacker.id;
      const ok = adjacentToCompanion(ctx.state, t, ownerId);
      return { applies: ok, reason: ok ? 'target is adjacent to your companion' : companionSpot(ctx.state, ownerId) ? 'target is not adjacent to your companion' : 'no companion is present' };
    }
    // 0.8.318 (owed round, Clever Teamwork): "If your beast companion is a target" — the target is the actor's own.
    case 'target.isCompanion': {
      if (!t) return need('target');
      const ok = !!t.companion && t.ownerId === ctx.attacker.id;
      return { applies: ok, reason: ok ? 'the target is your companion' : 'the target is not your companion' };
    }
    // 0.8.318 (owed round, Cosmic Vengeance): "If that hit was also a critical hit" — the hit the trigger answers.
    case 'triggeringCrit': {
      const ok = ctx.triggeringCrit === true;
      return { applies: ok, reason: ok ? 'that hit was a critical hit' : 'that hit was not a critical hit' };
    }
    // 0.8.330 (Furious Assault): "if it's a weapon attack" — the triggering attack in a trigger's answer, else the power
    // in flight (the same test the attack pipeline's `weaponAttack` makes: a weapon named by the attack or the Weapon
    // keyword). With no attack known it does not apply.
    case 'weaponAttack': {
      const ok = ctx.triggeringWeaponAttack ?? (ctx.power ? !!(ctx.power.attack?.weapon || ctx.power.keywords.includes('weapon')) : null);
      if (ok == null) return { applies: false, reason: 'no attack to judge' };
      return { applies: ok, reason: ok ? 'a weapon attack' : 'not a weapon attack' };
    }
    case 'rollParity': {
      const n = ctx.natural;
      if (n == null) return { applies: false, reason: 'no attack roll yet' };
      const even = n % 2 === 0;
      const ok = even === (p.parity === 'even');
      return { applies: ok, reason: `rolled ${n} (${even ? 'even' : 'odd'})` };
    }
    case 'companionPresent': {
      const ownerId = ctx.attacker.ownerId ?? ctx.attacker.id;
      const present = !!companionSpot(ctx.state, ownerId, p.which);
      const ok = present === p.present;
      const what = p.which === 'spirit' ? 'spirit companion' : p.which === 'beast' ? 'beast companion' : p.which === 'familiar' ? 'familiar' : 'companion';
      return { applies: ok, reason: ok ? (present ? `your ${what} is present` : `your ${what} is not present`) : (present ? `your ${what} is already present` : `your ${what} must be present`) };
    }
    // S6 (stance.entry): "if you are raging", "while you are in beast form", "while in the X stance".
    case 'self.stance': {
      const st = stanceOf(ctx.attacker, p.form);
      // 0.8.305: "while you are in beast form" compiles to the `beast` label, and a "Form of …" daily's own
      // form answers it — the card's Beast Form keyword says the form IS a beast form.
      const ok = p.form === 'form' && p.label?.toLowerCase() === 'beast'
        ? inBeastForm(ctx.attacker)
        : !!st && (!p.label || (st.sourceLabel ?? '').toLowerCase() === p.label.toLowerCase());
      const what = p.label ? `the ${p.label} ${p.form ?? 'stance'}` : p.form === 'rage' ? 'a rage' : p.form === 'form' ? 'a form' : 'a stance';
      return { applies: ok, reason: ok ? `in ${what}` : `not in ${what}` };
    }
    // S6 (condition.custom): "while the target is affected by your thought harvest" / "while you are affected by X".
    case 'target.affectedBy': {
      if (!t) return need('target');
      const ok = affectedBy(t, p.label);
      return { applies: ok, reason: ok ? `target is affected by ${p.label}` : `target is not affected by ${p.label}` };
    }
    case 'self.affectedBy': {
      const ok = affectedBy(ctx.attacker, p.label);
      return { applies: ok, reason: ok ? `affected by ${p.label}` : `not affected by ${p.label}` };
    }
    /**
     * 0.8.306: "The power Form of the Primeval Bear must be active in order to use this power" (Primeval Bear
     * Attack, and the rest of the druid's Form-of family). The line used to compile to a `manual` predicate,
     * which never blocks, so the attack was legal in any beast form — or in none.
     *
     * Answered from the actor itself: a stance the named CARD entered (`sourcePower`, stamped by the compiler
     * because the stance's own label is the form's name, "primeval bear"), the stance's label when the
     * Requirement names the form rather than the card, or any ongoing effect the actor carries labelled with
     * the power (a card that leaves something behind without entering a stance).
     *
     * It fails OPEN, deliberately: a power the actor does not have, or one whose compiled body enters nothing
     * the engine can see — a passive feature named in a Requirement line — answers `manual`, which is exactly
     * what the line did before this leaf existed. Only a card the actor HAS and that the engine knows enters a
     * stance can refuse, so nothing that worked yesterday is refused today for a reason the engine invented.
     */
    // 0.8.351 (O-GRAMMAR-B item 2): "when you charge or run" — the move being counted (`speedFor` sets `charging` / `running`).
    case 'moveMode': {
      const ok = (ctx.charging && p.modes.includes('charge')) || (!!ctx.running && p.modes.includes('run'));
      return { applies: ok, reason: ok ? (ctx.charging ? 'you are charging' : 'you are running') : 'you are not charging or running' };
    }
    // 0.8.351 (O-GRAMMAR-B item 2): "If you teleport on your turn" (Liberating Teleport).
    case 'self.teleportedThisTurn': {
      const ok = !!ctx.attacker.history.teleportedThisTurn;
      return { applies: ok, reason: ok ? 'you teleported this turn' : 'you have not teleported this turn' };
    }
    case 'self.powerActive': {
      const wanted = p.power.trim().toLowerCase();
      // 0.8.351 (O-GRAMMAR-B item 3): a parent that opens a WINDOW for its child ("Until the end of your next turn, you can
      // use the Echoing Boom Attack power") and enters no stance and places nothing is judged by that window's marker:
      // open while it stands, closed — with the reason — once it has ended (`windowVerdict`).
      {
        const parent = ctx.attacker.powers.find(i => (i.def.name ?? '').trim().toLowerCase() === wanted);
        if (parent && !(parent.def.effect ?? []).some(e => e.kind === 'stance') && !placedBy(parent.def)) {
          const v = windowVerdict(ctx.state?.combatants, ctx.attacker, parent, p.power);
          // 0.8.353 (O-GRAMMAR-E item 7): an open window's qualifier the engine tracks (once, once per round/turn, against the target,
          // the primary target within N squares) is judged; the rest stays the seat's, named.
          if (v?.applies === 'manual') return judgeOpenWindows(ctx.state as never, ctx.attacker, ctx.target ?? null, parent.def.name) ?? v;
          if (v) return v;
        }
      }
      const active = ctx.attacker.conditions.some(x =>
        (x.kind === 'stance'
          && (String((x.data as { sourcePower?: string } | undefined)?.sourcePower ?? '').toLowerCase() === wanted
            || (x.sourceLabel ?? '').toLowerCase() === wanted))
        || (x.sourceLabel ?? '').toLowerCase() === wanted);
      if (active) return { applies: true, reason: `${p.power} is active` };
      const known = ctx.attacker.powers.find(i => (i.def.name ?? '').trim().toLowerCase() === wanted);
      // 0.8.317 (round 2): a parent that PLACES something — a zone (Grease, Wicked Flames, Evard's Dreadful Mist) or a
      // conjuration (Wall of Blades, Force Cube, Psychic Anomaly) — is active while what it placed stands, and the
      // engine can see that on the board (`Zone`/`Conjuration.sourcePowerId`, else the label). These used to fail
      // open: Grease Attack could be used with no grease anywhere. Now they fail CLOSED, with the reason.
      const placed = known && !(known.def.effect ?? []).some(e => e.kind === 'stance') ? placedBy(known.def) : null;
      if (known && placed) {
        const zones = ctx.state?.zones ?? [];
        const cjs = ctx.state?.conjurations ?? [];
        const mine = (x: { ownerId: string; sourcePowerId?: string; label: string }): boolean =>
          x.ownerId === ctx.attacker.id && (x.sourcePowerId === known.def.id || x.label.trim().toLowerCase() === wanted);
        if (zones.some(mine) || cjs.some(mine)) return { applies: true, reason: `${p.power} is active` };
        return { applies: false, reason: `${p.power} is not active — its ${placed} is not on the battlefield` };
      }
      const entersAStance = !!known && (known.def.effect ?? []).some(e => e.kind === 'stance');
      if (!entersAStance) {
        // 0.8.348 (D-GRAMMAR item 10, owed since 0.8.306): an encounter or daily parent the user still has unspent has not
        // been used since its last refresh, so it cannot be active (Echoing Boom Attack before Echoing Boom; Fearsome Roar
        // Attack before Fearsome Roar) — that fails CLOSED now. A spent or at-will parent whose window the engine cannot
        // see ("Until the end of your next turn, you can use the Echoing Boom Attack power") stays the seat's call.
        const u = known?.def.usage as { kind: string; uses?: number; pool?: string; usesAbility?: string } | undefined;
        if (known && u && (u.kind === 'encounter' || u.kind === 'daily') && !u.uses && !u.pool && !u.usesAbility && !known.expended) {
          return { applies: false, reason: `${p.power} is not active — it has not been used` };
        }
        return { applies: 'manual', reason: `${p.power} must be active` };
      }
      return { applies: false, reason: `${p.power} is not active` };
    }
  }
}

/** Modifiers carried by conditions: active stances and timed `modifier` effects. */
export function conditionModifiers(c: Combatant): Modifier[] {
  const out: Modifier[] = [];
  for (const st of conditionsOf(c, 'stance')) if (st.data?.modifiers) out.push(...st.data.modifiers);
  // SC2: a timed modifier scoped to one creature ("against the enemy that damaged the target") carries the condition's
  // resolved `vsId`; `evaluateModifiers` skips it against any other target.
  for (const st of conditionsOf(c, 'modifier')) if (st.data?.modifiers) out.push(...(st.data.vsId ? st.data.modifiers.map(m => ({ ...m, vsId: st.data!.vsId! })) : st.data.modifiers));
  return out;
}

/** All modifiers in play for this attacker: sheet/feature modifiers, the
 *  power's own, active stances and timed modifier effects. */
export function activeModifiers(attacker: Combatant, power: PowerDef | null): Modifier[] {
  const out: Modifier[] = [...attacker.modifiers];
  if (power?.modifiers) out.push(...power.modifiers);
  out.push(...conditionModifiers(attacker));
  return out;
}

export interface TermSet {
  /** Terms after typed stacking (what the roll uses). */
  terms: RollTerm[];
  /** Every conditional with its evaluation (for the preview). */
  conditionals: ConditionalResult[];
  total: number;
  /** Extra dice from modifiers that apply ("1d6 extra damage while flanking"); rolled by the caller. */
  dice: Array<{ label: string; dice: string }>;
}

/** Scope is shared by roll calculation and one-use expiration (and, 0.8.317 E1 fix round, by the attacker's standing
 *  `ignoreCover` / `ignoreConcealment` reads — a waiver bound to one creature waives nothing against another). */
export function modifierScopeMatches(m:Modifier,ctx:EvalContext,defense?:DefenseKey):boolean {
  if(defense&&m.defenses&&!m.defenses.includes(defense))return false;
  return (!m.vsId||ctx.target?.id===m.vsId)&&attackFilterMatches(m.against,{attacker:ctx.target,kind:ctx.attackKind,power:ctx.power,keywords:ctx.effectKeywords,opportunity:ctx.effectKeywords?null:ctx.isOpportunityAttack,provokedBy:ctx.oaProvokedBy??null},m.vsId);
}

/** Matching bonuses expire on their stated roll even if a stronger typed bonus suppresses them. */
export function oneUseModifierIds(c:Combatant,kinds:ModifierApplies[],ctx:EvalContext,defense?:DefenseKey,overrides?:Record<string,'auto'|'on'|'off'>):string[] {
  return conditionsOf(c,'modifier').filter(st=>st.data?.oneUse&&st.data.modifiers?.some(raw=>{
    const m={...raw,...(st.data?.vsId?{vsId:st.data.vsId}:{})};
    return kinds.includes(m.applies)&&modifierScopeMatches(m,ctx,defense)&&evalPredicate(m.predicate,ctx,overrides?.[m.id??m.source]??m.override).applies===true;
  })).map(st=>st.id);
}

/** Evaluate modifiers of one kind against the context and stack them. */
/** pass69 synergy GAP-11: how many allies or enemies stand adjacent to the roller right now. */
function adjacentCount(ctx: EvalContext, who: 'ally' | 'enemy'): number {
  return Object.values(ctx.state.combatants).filter(c => c.id !== ctx.attacker.id && !c.status.dead && !c.status.removed
    && c.kind !== 'object' && (who === 'ally' ? c.side === ctx.attacker.side : c.side !== ctx.attacker.side)
    && adjacent(c, ctx.attacker)).length;
}

/** 0.8.330 (Twisted Eye): how many allies OF THE APPLIER (`Modifier.perOf`, never the applier itself) stand within
 *  `perRange` squares of the roller — "a penalty to attack rolls equal to the number of your allies adjacent to it". */
function sourceAlliesNear(ctx: EvalContext, m: Modifier): number {
  const source = m.perOf ? ctx.state.combatants[m.perOf] : undefined;
  if (!source) return 0;
  const range = m.perRange ?? 1;
  return Object.values(ctx.state.combatants).filter(c => c.id !== source.id && c.id !== ctx.attacker.id && !c.status.dead && !c.status.removed
    && c.kind !== 'object' && c.side === source.side && (range <= 1 ? adjacent(c, ctx.attacker) : distanceBetween(c, ctx.attacker) <= range)).length;
}

/** 0.8.353 (O-GRAMMAR-E item 5 — Seasoned Veteran): one per ally within `perRange` carrying the same feature flag (`perFeature`),
 *  capped at `perMax`. */
function alliesWithFeature(ctx: EvalContext, m: Modifier): number {
  return alliesWithFeatureOf(ctx.state, ctx.attacker, m);
}
export function alliesWithFeatureOf(state: { combatants: Record<string, Combatant> }, roller: Combatant, m: Modifier): number {
  const range = m.perRange ?? 5;
  const n = Object.values(state.combatants).filter(c => c.id !== roller.id && !c.status.dead && !c.status.removed && c.kind !== 'object'
    && c.side === roller.side && !!m.perFeature && c.passives.features.includes(m.perFeature) && distanceBetween(c, roller) <= range).length;
  return Math.min(n, m.perMax ?? Number.POSITIVE_INFINITY);
}

export function evaluateModifiers(
  applies: ModifierApplies,
  ctx: EvalContext,
  overrides: Record<string, 'on' | 'off'> | undefined,
  extraTyped: Array<{ label: string; value: number; type: string; stackingKey?:string }> = [],
  defense?: DefenseKey,
): TermSet {
  const mods = activeModifiers(ctx.attacker, ctx.power).filter(m => m.applies === applies);
  const conditionals: ConditionalResult[] = [];
  const bonuses: TypedBonus[] = [];
  const dice: TermSet['dice'] = [];
  for (const m of mods) {
    if(!modifierScopeMatches(m,ctx,applies==='defense'?defense:undefined))continue;
    const key = m.id ?? m.source;
    const override = overrides?.[key] ?? m.override;
    const r = evalPredicate(m.predicate, ctx, override === 'auto' ? undefined : override);
    const isConditional = m.predicate.kind !== 'always';
    if (isConditional) conditionals.push({ id: key, label: m.source, applies: r.applies, reason: r.reason, value: m.value });
    if (r.applies === true) {
      // pass69 synergy GAP-11: a bonus counted PER adjacent creature is multiplied at roll time; with none
      // adjacent it is worth nothing and never reaches the roll, which is what the printed line says.
      const times = m.per === 'alliesWithFeature' ? alliesWithFeature(ctx, m) : m.per === 'sourceAllies' ? sourceAlliesNear(ctx, m) : m.per ? adjacentCount(ctx, m.per === 'adjacentAllies' ? 'ally' : 'enemy') : 1;
      const value = m.value * times;
      if (value) bonuses.push({ value, type: m.type as TypedBonus['type'], source: m.per ? `${m.source} (${times})` : m.source, stackingKey:m.stackingKey, conditional: null });
      if (m.dice) dice.push({ label: m.source, dice: m.dice });
    }
  }
  for (const e of extraTyped) bonuses.push({ value: e.value, type: e.type as TypedBonus['type'], source: e.label, stackingKey:e.stackingKey, conditional: null });
  const resolved = resolveNamedEffectBonuses(bonuses);
  const terms: RollTerm[] = resolved.active.filter(b => b.value !== 0).map(b => ({ label: b.source, value: b.value, type: b.type }));
  return { terms, conditionals, total: terms.reduce((s, t) => s + t.value, 0), dice };
}

/** Can this creature make a melee attack at all — a melee attack power, or
 *  a hand free for an unarmed strike? RC: flanking needs a melee attack. */
export function canMeleeAttack(c: Combatant): boolean {
  if (c.powers.some(p => p.def.kind === 'attack' && p.def.area.kind === 'melee')) return true;
  if (c.powers.length === 0) return true;
  const w = c.weapon;
  if (!w) return true;
  return !(w.ranged && w.twoHanded);
}

/** 0.8.330: can `viewer` not see `subject` — the subject totally concealed from it (the `totallyConcealed` condition, or
 *  every square of its space in a totally obscured square whose obscurement does not exempt the viewer), or no line of
 *  sight between them? A viewer that cannot see at all (blinded, unconscious) is the callers' own case; blindsight and
 *  tremorsense in reach perceive the subject (`specialSenseSees`); a subject that "gains no benefit from concealment"
 *  is seen through its concealment. */
export function targetCannotSee(terrain: Terrain, viewer: Combatant, subject: Combatant): boolean {
  if (!terrain || has(viewer, 'blinded') || viewer.status.dead) return false;
  if (specialSenseSees(viewer, subject).obscured) return false;
  if (!has(subject, 'concealmentDenied')) {
    if (has(subject, 'totallyConcealed')) return true;
    const cells = footprintCells(subject.pos, subject.sizeCells);
    if (cells.every(c => obscuredAround(terrain, keyOf(c), subject) && !zoneExempt(terrain, c, viewer.id))) return true;
    // 0.8.353 (O-ITEMS2, plan decision 11): every square of it in darkness the viewer has no darkvision for.
    if (lightConcealment(terrain.light, viewer, subject) === 'total') return true;
  }
  return !combatantsSee(terrain, viewer, subject);
}

/** Combat-advantage derivation with reasons. */
export function combatAdvantage(ctx: Omit<EvalContext, 'ca' | 'flanking'>): { ca: boolean; reasons: string[]; flanking: boolean } {
  const reasons: string[] = [];
  const t = ctx.target;
  if (!t || !ctx.attackKind) return { ca: false, reasons, flanking: false };
  const adj = adjacent(ctx.attacker, t);
  reasons.push(...grantsCombatAdvantage(t, ctx.attackKind, adj, ctx.attacker));
  let flanking = false;
  if (ctx.attackKind === 'melee' && canFlank(ctx.attacker) && !traitActive(t, 'immuneToFlanking') && !forbids(t, 'beFlanked') && distanceBetween(ctx.attacker, t) <= Math.max(1, ctx.attacker.reach)) {
    for (const ally of Object.values(ctx.state.combatants)) {
      if (ally.id === ctx.attacker.id || ally.side !== ctx.attacker.side) continue;
      if (ally.status.dead || ally.status.removed || ally.kind === 'object' || !canFlank(ally)) continue;
      if (distanceBetween(ally, t) > Math.max(1, ally.reach)) continue;
      if (!canMeleeAttack(ally)) continue;
      // Ranged-only allies (no melee reach weapon) still flank if adjacent
      // and able to attack; RC requires a melee attack to be possible —
      // a creature with reach 1 adjacent to the target qualifies.
      if (flanks(ctx.attacker, ally, t)) { flanking = true; reasons.push(`flanking with ${ally.name}`); break; }
    }
    // 0.8.351 (O-CONJ-B — Manifest Dream Form: "Your dream form can flank with your allies"): a flanking conjuration of
    // the attacker's side stands in its square as one more flanker.
    if (!flanking) {
      for (const ghost of conjurationFlankers(ctx.state, ctx.attacker.side)) {
        if (distanceBetween(ghost, t) > 1) continue;
        if (flanks(ctx.attacker, ghost, t)) { flanking = true; reasons.push(`flanking with ${ghost.name}'s conjuration`); break; }
      }
    }
  }
  // 0.8.351 (O-CONJ-B): "… and you gain combat advantage against any target your dream form is flanking" — any attack.
  if (t.side !== ctx.attacker.side && !traitActive(t, 'immuneToFlanking') && !forbids(t, 'beFlanked')) {
    const why = ownConjurationFlankReason(ctx.state, ctx.attacker, t, a => canFlank(a) && canMeleeAttack(a));
    if (why) reasons.push(why);
  }
  // 0.8.344 (SsOeLwRvZhOICiNhVotn #6 — Distant Advantage, PHB2: "You gain combat advantage for ranged or area
  // attacks against any enemy flanked by your allies"): flanking gives combat advantage only to the flankers' own melee
  // attacks (RC p.221, above); the feat extends it to the owner's ranged and area attacks against an enemy two of its
  // allies flank (`distantAdvantage`, read off the feat by compileFeature).
  if ((ctx.attackKind === 'ranged' || ctx.attackKind === 'area') && ctx.attacker.passives.features.includes('distantAdvantage')
    && t.side !== ctx.attacker.side && !traitActive(t, 'immuneToFlanking') && !forbids(t, 'beFlanked')) {
    const flankers = Object.values(ctx.state.combatants).filter(a => a.id !== ctx.attacker.id && a.side === ctx.attacker.side
      && !a.status.dead && !a.status.removed && a.kind !== 'object' && canFlank(a) && canMeleeAttack(a)
      && distanceBetween(a, t) <= Math.max(1, a.reach));
    let pair: [Combatant, Combatant] | null = null;
    for (let i = 0; i < flankers.length && !pair; i++) for (let j = i + 1; j < flankers.length && !pair; j++) if (flanks(flankers[i], flankers[j], t)) pair = [flankers[i], flankers[j]];
    if (pair) reasons.push(`Distant Advantage: ${t.name} is flanked by ${pair[0].name} and ${pair[1].name}`);
  }
  // 0.8.325 (the Phase 3 attack pass's open case): an invisible attacker is not unseen by a target whose truesight,
  // blindsight or tremorsense reaches it.
  // 0.8.330: an invisibility scoped to one creature (`data.vsId`, "invisible to the target") unseats that creature alone.
  if ((hasAgainst(ctx.attacker, 'invisible', t.id) && !specialSenseSees(t, ctx.attacker).invisible) || hasAgainst(ctx.attacker, 'hidden', t.id)) reasons.push('you are unseen');
  // First Strike (rogue): combat advantage against creatures that have not yet acted this encounter.
  if (ctx.attacker.passives.features.includes('firstStrike') && !t.history.actedThisEncounter && t.side !== ctx.attacker.side) reasons.push('First Strike: target has not acted');
  // 0.8.348 D-RUNS (Superior Reflexes): combat advantage against every enemy during the owner's first turn of the fight.
  if (ctx.attacker.passives.features.includes('firstTurnAdvantage') && ctx.attacker.history.firstTurnOfEncounter && t.side !== ctx.attacker.side
    && ctx.state.turnIndex >= 0 && ctx.state.order[ctx.state.turnIndex] === ctx.attacker.id) reasons.push('Superior Reflexes: your first turn of the encounter');
  // 0.8.325: a blinded target whose blindsight or tremorsense reaches the attacker still perceives it.
  if (has(t, 'blinded') && !hasAgainst(ctx.attacker, 'invisible', t.id) && !specialSenseSees(t, ctx.attacker).obscured) reasons.push('target is blinded');
  // 0.8.330 (WsWmnyiuDTrt46rdx9X6 — "creatures that can't be seen due to cloud of darkness (or anything else)
  // are granted CA by enemies"): PHB p.279 lists a defender "unable to see the attacker" among those that grant combat
  // advantage. Invisible, hidden and a blinded target were read above; an attacker the target cannot see for any
  // other reason was not — a drow attacking out of her own Cloud of Darkness ("The cloud blocks line of sight, squares
  // within it are totally obscured … You are immune to these effects"), a creature in a totally obscured square, one
  // the target has no line of sight to. The "Must See Target" half (RC p.217: "A creature must be able to see a
  // target to gain combat advantage against it") is `computeAttack`'s, so the drow's blinded ally inside the cloud
  // still gains nothing. Judged only when nothing else gave combat advantage (it is the costly test). A trap or a
  // turret is not an unseen attacker: its statblock bonus is its whole bonus (MAP_CONVERSION_NOTES).
  if (!reasons.length && ctx.attacker.kind !== 'object' && t.kind !== 'object' && targetCannotSee(ctx.terrain, t, ctx.attacker)) reasons.push('the target cannot see you');
  // Zones whose creatures grant combat advantage to the owner's side ("any enemy in the zone grants CA to you").
  const tcells = new Set<string>();
  for (let dy = 0; dy < t.sizeCells; dy++) for (let dx = 0; dx < t.sizeCells; dx++) tcells.add(`${t.pos.x + dx},${t.pos.y + dy}`);
  for (const z of ctx.state.zones) {
    if (!z.effects.grantCA) continue;
    // 0.8.365 (lane Z2): "grant combat advantage to melee and close attacks" — attacks of those kinds only.
    if (z.effects.grantCAvs?.length && !(ctx.attackKind && z.effects.grantCAvs.includes(ctx.attackKind))) continue;
    const owner = ctx.state.combatants[z.ownerId];
    if (!owner || owner.side !== ctx.attacker.side) continue;
    // 0.8.351 (O-GRAMMAR-A item 2): the side that grants it has a field filter of its own when the zone speaks to two sides.
    const f = z.effects.filters?.grantCA ?? z.effects.filter ?? 'enemy';
    const matches = f === 'creature' || (f === 'enemy' ? t.side !== owner.side : t.side === owner.side);
    // 0.8.306: the same occupancy reading as `insideZone` (engine/effects.ts), inlined because this module
    // is below the engine and must not import it — `entire` ("any creature entirely within the cloud") needs
    // the WHOLE footprint, everything else one square.
    const inside = (!z.band || inVerticalBand(t, z.band.low, z.band.high)) && (z.effects.occupancy === 'entire'
      ? tcells.size > 0 && [...tcells].every(c => z.cells.includes(c))
      : z.cells.some(c => tcells.has(c)));
    if (matches && inside) { reasons.push(`target is in ${z.label}`); break; }
  }
  // 0.8.351 (O-ITEMS — Nightmare's Keen Senses: "you gain combat advantage for this attack"): a granted `combatAdvantage`
  // modifier the attack satisfies (its predicate judged without combat advantage, which it is deciding).
  for (const m of [...ctx.attacker.modifiers, ...conditionModifiers(ctx.attacker)]) {
    if (m.applies !== 'combatAdvantage' || m.value < 1) continue;
    const ec = { ...ctx, ca: false, flanking: false } as EvalContext;
    if ((m.vsId || m.against) && !modifierScopeMatches(m, ec)) continue;
    if (m.predicate.kind !== 'always' && evalPredicate(m.predicate, ec, m.override === 'auto' ? undefined : m.override).applies !== true) continue;
    reasons.push(`${m.source}: combat advantage`);
    break;
  }
  // S6 (condition.custom): "the target cannot gain combat advantage until the end of your next turn" (Ego Crush).
  if (reasons.length > 0 && forbids(ctx.attacker, 'gainCA')) return { ca: false, reasons: [`cannot gain combat advantage (${reasons[0]})`], flanking };
  // 0.8.331 (Holy Symbol Expertise): "your enemies cannot gain combat advantage against you …, unless you use a power or
  // another ability that states that you grant combat advantage" — a grant the target laid on itself still counts.
  if (reasons.length > 0 && t.side !== ctx.attacker.side && forbids(t, 'grantCA')
    && !t.conditions.some(x => x.kind === 'grantingAdvantage' && x.sourceId === t.id)) return { ca: false, reasons: [`no combat advantage against ${t.name} (${reasons[0]})`], flanking: false };
  return { ca: reasons.length > 0, reasons, flanking };
}

/** Defense value with every term (typed stacking for bonus riders).
 *  `opts.attack` (Session E) evaluates the defender's CONDITIONAL defense
 *  modifiers ("+2 AC vs opportunity attacks", "+1 to all defenses vs
 *  ranged") against the incoming attack — the predicate grammar reads
 *  `self.*` as the defender and `target.*` as the attacker — and scopes
 *  aid-another style bonuses (`data.vsId`) to the attacker. */
export function defenseWithTerms(target: Combatant, key: DefenseKey, conditionTerms: RollTerm[], opts: { attackerId?: CombatantId | null; attack?: EvalContext | null } = {}): { value: number; terms: RollTerm[] } {
  const beastForm = inBeastForm(target);
  const base = beastForm && target.beastFormDefenses ? target.beastFormDefenses[key] : target.defenses[key];
  const incoming={attacker:opts.attack?.attacker??null,attackerId:opts.attackerId??undefined,kind:opts.attack?.attackKind??null,power:opts.attack?.power??null,opportunity:opts.attack?.isOpportunityAttack??null,provokedBy:opts.attack?.oaProvokedBy??null,defender:target};
  const bonuses: TypedBonus[] = [];
  for (const b of conditionsOf(target, 'defenseBonus')) {
    const which = b.data?.which ?? 'all';
    if (which !== 'all' && !which.includes(key)) continue;
    if(!attackFilterMatches(b.data?.against,incoming,b.data?.vsId))continue;
    bonuses.push({ value: b.data?.value ?? 0, type: (b.data?.bonusType ?? 'power') as TypedBonus['type'], source: b.sourceLabel ?? 'defense bonus', stackingKey:b.sourceLabel, conditional: null });
  }
  const defenderCtx: EvalContext | null = opts.attack
    ? { ...opts.attack, attacker: target, target: opts.attack.attacker, weapon: target.weapon, ca: false, flanking: false, defending: true }
    : null;
  for (const m of [...target.modifiers, ...conditionModifiers(target)]) {
    if (m.applies !== 'defense') continue;
    if(!attackFilterMatches(m.against,incoming,m.vsId))continue;
    if (m.defenses && !m.defenses.includes(key)) continue;
    if (m.predicate.kind !== 'always') {
      // 0.8.362 (E2, 5HGIt2Ib: "The defense bonus of the mercenary theme level 10 feature while bloodied might
      // or might not have been applied, but at least I didn't see it marked anywhere"): with no attack in hand (the seat's
      // own defence numbers, a check against a defence, the brain's estimate) a bonus scoped only by the defender's own
      // state — "while you are bloodied" — is judged off that state. It used to be skipped, so the card's AC never showed it.
      const ctx = defenderCtx ?? (selfJudgedPredicate(m.predicate) ? selfEval(target) : null);
      if (!ctx) continue;
      const r = evalPredicate(m.predicate, ctx, m.override === 'auto' ? undefined : m.override);
      if (r.applies !== true) continue;
    }
    bonuses.push({ value: m.value, type: m.type as TypedBonus['type'], source: m.source, stackingKey:m.stackingKey, conditional: null });
  }
  const resolved = resolveNamedEffectBonuses(bonuses);
  const terms: RollTerm[] = [{ label: `${key.toUpperCase()} ${base}`, value: base, type: 'base' }];
  for (const b of resolved.active) if (b.value !== 0) terms.push({ label: b.source, value: b.value, type: b.type });
  terms.push(...conditionTerms);
  // 0.8.351 (F-MISC): the table's standing misc number on this defence ("AC 19 = … + misc +2").
  { const misc = miscDefenseTerm(target, key); if (misc) terms.push(misc); }
  return { value: terms.reduce((s, t) => s + t.value, 0), terms };
}

/** Every stated attack/effect scope must match before stacking. */
export function attackFilterMatches(f: AttackFilter | undefined, at: { attacker: Combatant | null; attackerId?: CombatantId; kind: AttackKind | null; power: PowerDef | null; keywords?:string[]; opportunity: boolean | null; provokedBy?: 'move' | 'ranged' | 'area' | 'act' | null; defender?: Combatant | null }, vsId?:CombatantId|null): boolean {
  if(vsId && (at.attacker?.id??at.attackerId)!==vsId)return false;
  if (!f) return true;
  if (f.attackType && (!at.kind || !f.attackType.includes(at.kind))) return false;
  if (f.opportunity != null && f.opportunity !== at.opportunity) return false;
  // 0.8.295: "against opportunity attacks you provoke by making a ranged attack" — an unknown cause fails closed.
  if (f.provokedBy && at.provokedBy !== f.provokedBy) return false;
  // 0.8.348 (D-LEADERS, Level 10 Elderboy Feature): "against allies' attacks" — the attacker is the defender's ally; with no
  // defender known (an attack-side read) it fails closed.
  if (f.byAlly && !(at.defender && at.attacker && at.attacker.id !== at.defender.id && at.attacker.side === at.defender.side)) return false;
  if (f.keyword?.length) {
    if (!at.power && !at.keywords) return false;
    const words = new Set<string>([
      ...(at.keywords ?? at.power?.keywords ?? []).map(k => k.toLowerCase()),
      ...(at.power?.hit ?? []).flatMap(e => (e.kind === 'damage' ? e.damage.type : [])).map(t => t.toLowerCase()),
    ]);
    if (!f.keyword.some(k => words.has(k.toLowerCase()))) return false;
  }
  if (f.creatureType?.length) {
    const ct = (at.attacker?.creatureType ?? []).map(t => t.toLowerCase());
    if (!ct.length || !f.creatureType.some(t => ct.includes(t.toLowerCase()))) return false;
  }
  // 0.8.365 (lane Z2): "against attacks by traps" — the attacker is an object on the board (a trap's attack comes from one).
  if (f.trap != null && ((at.attacker?.kind === 'object') !== f.trap)) return false;
  // `from` is resolved to `ConditionData.vsId` when the effect lands; an unresolved one grants nothing.
  if (f.from && !vsId) return false;
  // 0.8.309: "against that enemy" — resolved to `vsId` when the effect landed (the creature at the other end of
  // the exchange). An unresolved one grants nothing, exactly as `from` does.
  if (f.vsCreature && !vsId) return false;
  return true;
}

/**
 * 0.8.331 (lane sight-oa-1003; 5q7iSrscb83CUyYVhOXR #2 — "bianxy provoked with a ranged attack from within
 * her cloud of darkness"): can `viewer` see `subject` right now? The one sight predicate the opportunity-attack paths
 * (the move's step, the ranged/area provoke, its preview) and "an enemy you can see" read:
 *   - the viewer can see at all (not unconscious; not blinded unless blindsight/tremorsense reach the subject);
 *   - the subject is not hidden from it (`hiddenFrom`, per observer) and not invisible to it (`hasAgainst`, truesight
 *     sees through) or totally concealed from it, unless it "gains no benefit from concealment";
 *   - some square of the subject's space is in the viewer's line of sight and not hidden by what fills it
 *     (`visibleSquaresOf`: a totally obscured square, a cloud that blocks this viewer's sight — Cloud of Darkness hides
 *     its maker from the enemy next to her, and never from herself).
 * RC p.246 ("Able to See Enemy"); PHB p.273 / RC p.219 (line of sight to any part of the space); RC p.220 (totally
 * obscured: total concealment).
 */
export function seesCreature(terrain: Terrain, viewer: Combatant, subject: Combatant): boolean {
  if (viewer.id === subject.id) return true;
  if (viewer.status.dead || has(viewer, 'unconscious') || viewer.status.dying) return false;
  const senses = specialSenseSees(viewer, subject);
  if (has(viewer, 'blinded') && !senses.obscured) return false;
  if (hiddenFrom(subject, viewer)) return false;
  const denied = has(subject, 'concealmentDenied');
  if (!denied && hasAgainst(subject, 'invisible', viewer.id) && !senses.invisible) return false;
  if (!denied && !senses.obscured && hasAgainst(subject, 'totallyConcealed', viewer.id)) return false;
  return visibleSquaresOf(terrain, viewer, subject, denied || senses.obscured).length > 0;
}

/** 0.8.331 (owed item 6): a predicate made only of the creature's OWN state — judged with no board (`selfEval`): its
 *  hit points, its stance or form, its armor, what it wields, a condition or a labelled effect on it, a charge. */
const SELF_JUDGED = new Set(['self.itemMode', 'self.bloodied', 'self.stance', 'self.armor', 'self.wielding', 'self.has', 'self.affectedBy', 'self.atMaxHp', 'self.hasTempHp', 'self.extraSurges', 'charging',
  // 0.8.348 (D-GRAMMAR item 9): the actor's resources, its first turn, its altitude.
  'self.resource', 'self.firstTurn', 'self.flying',
  // 0.8.351 (O-GRAMMAR-B item 2): the move being counted, a teleport this turn, a card's form or window being up.
  'moveMode', 'self.teleportedThisTurn', 'self.powerActive']);
export function selfJudgedPredicate(p: Predicate): boolean {
  switch (p.kind) {
    case 'and': return p.all.every(selfJudgedPredicate);
    case 'or': return p.any.every(selfJudgedPredicate);
    case 'not': return selfJudgedPredicate(p.p);
    default: return SELF_JUDGED.has(p.kind);
  }
}
/** 0.8.331: the evaluation context of a creature's own state (no target, no power, no board). */
export function selfEval(c: Combatant, charging = false): EvalContext {
  return { state: undefined as never, terrain: undefined as never, attacker: c, target: null, power: null, attackKind: null, weapon: c.weapon ?? null, charging, isOpportunityAttack: false, ca: false, flanking: false };
}
