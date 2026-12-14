/**
 * 4e Encounter Engine — the condition table (§3.8) as engine queries.
 *
 * Nothing here is a label: every condition answers `canAct`, `grantsCA`,
 * `attackPenalty`, `defenseMod`, movement caps, immediate/OA legality,
 * damage scaling, sight, targetability. Application implements the RC
 * stacking rule (same condition from any source → one instance, longest
 * duration) and marks' "newest supersedes".
 */

import type {
  AttackFilter, AttackKind, Combatant, CombatantId, ConditionData, ConditionInstance, ConditionKind, Duration, EffectInstanceId, PowerDef, Restriction, RollTerm, TraitKey,
} from './types.js';
import { damageTypes } from '../rules/damageIntake.js';
import { durationRank } from './durations.js';
import { printedSwarmResist, printedSwarmVulnerable, swarmDefensePrinted } from './swarmRules1106.js';
import { enterSqueezedSpace, leaveSqueezedSpace } from './squeezeSpace1110.js';

export const CONDITION_LABELS: Record<ConditionKind, string> = {
  blinded: 'Blinded', dazed: 'Dazed', deafened: 'Deafened', dominated: 'Dominated', dying: 'Dying',
  grabbed: 'Grabbed', helpless: 'Helpless', immobilized: 'Immobilized', marked: 'Marked', petrified: 'Petrified',
  prone: 'Prone', restrained: 'Restrained', slowed: 'Slowed', stunned: 'Stunned', surprised: 'Surprised',
  unconscious: 'Unconscious', weakened: 'Weakened', removedFromPlay: 'Removed from play',
  concealed: 'Concealed', totallyConcealed: 'Totally concealed', cover: 'Cover', superiorCover: 'Superior cover',
  invisible: 'Invisible', hidden: 'Hidden', grantingAdvantage: 'Granting combat advantage',
  insubstantial: 'Insubstantial', phasing: 'Phasing', flying: 'Flying', hover: 'Hovering', swarm: 'Swarm',
  running: 'Running', charging: 'Charging', squeezing: 'Squeezing', totalDefense: 'Total defense',
  secondWindDefense: 'Second wind', ongoing: 'Ongoing damage', regeneration: 'Regeneration',
  defenseBonus: 'Defense bonus', attackBonus: 'Attack bonus', attackPenalty: 'Attack penalty',
  resist: 'Resistance', vulnerable: 'Vulnerability', quarry: 'Quarry', curse: 'Cursed', oath: 'Oath of Enmity',
  shroud: 'Shroud', sanction: 'Divine Sanction', aegis: 'Aegis', stance: 'Stance', custom: 'Effect',
  noOpportunityActions: 'Cannot take opportunity actions', cannotShift: 'Cannot shift', suppressed: 'Trait suppressed',
  modifier: 'Bonus',
  // S3 (Phase 3): the damage/healing riders that had no state to sit in.
  noHealing: 'Cannot regain hit points', immune: 'Immunity', concealmentDenied: 'No concealment benefit',
  // 0.8.330 (Brilliant Thought): other creatures have concealment against this one.
  attacksConcealed: 'Others concealed from it',
  // S5 (Phase 5): movement modes, denials and the turn's no-provoke.
  cannotTeleport: 'Cannot teleport', noForcedMove: 'Cannot be pulled, pushed or slid', moveSpeed: 'Movement speed',
  ignoreDifficultTerrain: 'Ignores difficult terrain', noProvokeMove: 'Movement does not provoke',
  // S6 (Phase 6): a named restriction the engine enforces, and an aura granted for a while.
  restricted: 'Restricted', aura: 'Aura',
  // Schema 61: Thunder Hooves Rage.
  passThroughEnemies: "Moves through enemies' spaces",
  // 0.8.351 (O-CONJ-C): an act that provokes while it lasts (standing up, shifting, attacking).
  provokes: 'Provokes opportunity attacks',
};

/** S6 (condition.custom): the panel's words for what a restriction forbids. */
export const RESTRICTION_LABELS: Record<Restriction, string> = {
  standUp: 'cannot stand up', moveActions: 'cannot take move actions', standardActions: 'cannot take standard actions',
  minorActions: 'cannot take minor actions', immediateActions: 'cannot take immediate actions', actions: 'cannot take actions',
  attacks: 'cannot attack', fly: 'cannot fly', gainCA: 'cannot gain combat advantage', actionPoints: 'cannot spend action points',
  dailyPowers: 'cannot use daily powers', encounterPowers: 'cannot use encounter powers', beMarked: 'cannot be marked',
  mark: 'cannot mark', resistances: 'no benefit from resistances', walkOrRun: 'cannot walk or run', charge: 'cannot charge', run: 'cannot run',
  spendSurges: 'cannot spend healing surges',
  grantCA: 'enemies gain no combat advantage against it',
  beFlanked: 'enemies gain no combat advantage against it by flanking',
};

/**
 * 0.8.342 (eJAyJsEl5dHllUUzqccX #3 — "I think Merrisara is getting +2 to all DEFs with vigilante stance, should
 * only apply to opportunity attacks provoked by moving"): the words of an `AttackFilter`, so a scoped bonus is never shown
 * as an unconditional one. The engine always applied Mark of the Vigilante's +2 only to an opportunity attack provoked by
 * moving (`attackFilterMatches`); the log said "+2 to all defences". Empty when the bonus has no scope.
 */
export function againstPhrase(f: AttackFilter | undefined, vsName?: string | null): string {
  if (!f) return vsName ? `against ${vsName}` : '';
  const parts: string[] = [];
  const kinds = f.attackType?.length ? `${f.attackType.join(' and ')} ` : '';
  const words = f.keyword?.length ? `${f.keyword.join(' and ')} ` : '';
  if (f.opportunity) {
    const cause = f.provokedBy === 'move' ? ' provoked by moving' : f.provokedBy === 'ranged' ? ' provoked by a ranged attack' : f.provokedBy === 'area' ? ' provoked by an area attack' : '';
    parts.push(`${words}opportunity attacks${cause}`);
  } else if (kinds || words) parts.push(`${words}${kinds}attacks`.replace(/\s+/g, ' '));
  if (f.creatureType?.length) parts.push(f.creatureType.join(' and '));
  const by = f.from && vsName ? `${vsName}'s ` : '';
  if (by) return `against ${by}${parts.length ? parts.join(', ') : 'attacks'}`;
  if (f.vsCreature && vsName) parts.push(vsName);
  return parts.length ? `against ${parts.join(', ')}` : vsName ? `against ${vsName}` : '';
}

/** S6: the panel's line for a condition — a restriction says what it forbids, a labelled effect its name. */
/** 0.8.367 (lane C fix round, the verifier's item 4): a mark feature's printed name — the chips read "Marked
 *  (combatChallenge)", "Marked by aegisShielding". The keys are featureOverrides' MARK_FEATURES (and the few others a
 *  card's mark names); an unknown key is spelled out from its camel case. */
const MARK_FEATURE_NAMES: Record<string, string> = {
  combatChallenge: 'Combat Challenge', divineChallenge: 'Divine Challenge', divineSanction: 'Divine Sanction',
  aegisShielding: 'Aegis of Shielding', aegisAssault: 'Aegis of Assault', aegisEnsnarement: 'Aegis of Ensnarement',
  naturesWrath: 'Nature\'s Wrath', wardensFury: 'Warden\'s Fury', wardensGrasp: 'Warden\'s Grasp', mindSpike: 'Mind Spike',
  blurredStep: 'Blurred Step', draconicChallenge: 'Draconic Challenge',
};
export function markFeatureName(key: string): string {
  const known = MARK_FEATURE_NAMES[key];
  if (known) return known;
  return key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, c => c.toUpperCase());
}
/** The words a mark's chip and token carry after "Marked by": the marker, and the feature's printed name when one is
 *  named ("Tor (Combat Challenge)"). */
export function markSourceLabel(markerName: string, feature: string | null | undefined): string {
  return feature ? `${markerName} (${markFeatureName(feature)})` : markerName;
}

export function conditionChipLabel(inst: ConditionInstance): string {
  // 0.8.367 (lane C fix round): a mark names its marker ("Marked by Tor (Combat Challenge)"). A mark laid before this
  // carried the bare feature key or the word "mark" — read as the feature's printed name, or plain "Marked".
  if (inst.kind === 'marked') {
    const src = inst.sourceLabel ?? '';
    if (!src || src === 'mark') return CONDITION_LABELS.marked;
    if (/^[a-z]+[A-Z]/.test(src) && !src.includes(' ')) return `${CONDITION_LABELS.marked} (${markFeatureName(src)})`;
    return `${CONDITION_LABELS.marked} by ${src}`;
  }
  if (inst.kind === 'restricted') {
    const what = (inst.data?.forbids ?? []).map(f => RESTRICTION_LABELS[f]).concat((inst.data?.immuneTo ?? []).map(k => `cannot be ${CONDITION_LABELS[k].toLowerCase()}`));
    return `${inst.sourceLabel ?? CONDITION_LABELS.restricted}: ${what.join(', ') || inst.data?.text || 'restricted'}`;
  }
  if (inst.kind === 'custom' && inst.data?.label) return `Affected by ${inst.data.label}`;
  // 0.8.342: a scoped defence bonus says its scope on the chip ("Defense bonus against opportunity attacks provoked by
  // moving (Mark of the Vigilante)").
  if (inst.kind === 'defenseBonus' && inst.data?.against) {
    const scope = againstPhrase(inst.data.against);
    if (scope) return `${CONDITION_LABELS.defenseBonus} ${scope}${inst.sourceLabel ? ` (${inst.sourceLabel})` : ''}`;
  }
  return inst.sourceLabel ? `${CONDITION_LABELS[inst.kind]} (${inst.sourceLabel})` : CONDITION_LABELS[inst.kind];
}

/** Conditions that may coexist as several instances (numeric riders are
 *  distinct effects; the engine stacks their VALUES by type instead). */
const MULTI_INSTANCE = new Set<ConditionKind>([
  'ongoing', 'defenseBonus', 'attackBonus', 'attackPenalty', 'resist', 'vulnerable', 'custom', 'regeneration', 'suppressed', 'modifier',
  // S3: an immunity carries its damage type in `data`, so "immune to fire" and "immune to poison" are two effects.
  'immune',
  // S6: each restriction and each granted aura is its own effect; a stance and a rage coexist (the engine ends the
  // one of the same shape itself).
  'restricted', 'aura', 'stance', 'noOpportunityActions',
]);

/** S6 (condition.custom): is the act forbidden by a restriction the creature carries? */
export function forbids(c: Combatant, what: Restriction, againstId?:string, attackKind?:AttackKind): boolean {
  return c.conditions.some(x => x.kind === 'restricted' && !!x.data?.forbids?.includes(what)
    && (what!=='attacks'||((!x.data?.vsId||x.data.vsId===againstId)&&(!x.data?.restrictedAttackKinds?.length||!!attackKind&&x.data.restrictedAttackKinds.includes(attackKind)))));
}

/** S6 (condition.markMulti): "cannot be slowed until …" — the creature refuses that condition while it lasts. */
/** RC225: these keyword immunities block non-damaging power effects. */
export function immuneToNonDamage(c:Combatant,keywords:readonly string[]):boolean {
  const kinds=new Set(['charm','fear','illusion','poison','sleep']);
  const immune=new Set(c.passives.immune.map(x=>x.trim().toLowerCase()));
  return keywords.some(k=>kinds.has(k.toLowerCase())&&immune.has(k.toLowerCase()));
}

export function immuneToCondition(c: Combatant, kind: ConditionKind): boolean {
  return c.passives.immune.some(x=>x.trim().toLowerCase()===kind) || c.conditions.some(x => x.kind === 'restricted' && !!x.data?.immuneTo?.includes(kind));
}

/** S6 (stance.entry): the stance the creature is in, if any (one per shape; a rage and a stance may coexist). */
export function stanceOf(c: Combatant, form?: 'stance' | 'rage' | 'aspect' | 'form'): ConditionInstance | undefined {
  return c.conditions.find(x => x.kind === 'stance' && (!form || (x.data?.form ?? 'stance') === form));
}

/**
 * 0.8.305 (tracker O1X8hR67zWWkVH9Irx4f): is this creature in BEAST FORM?
 *
 * Wild Shape enters a form labelled "beast" (PHB2 p.83: "you can change from your humanoid form into beast form
 * or vice versa"). A druid's "Form of …" daily (Form of the Primeval Bear and its kin) is a BEAST FORM card that
 * enters a form of its own — "You assume the form of the primeval bear until the end of the encounter" — and a
 * form supersedes the form before it, so the druid stood in the bear and counted as in NO beast form: every beast
 * form power, Grasping Claws included, was refused and the beast-form defense profile was dropped. The bear IS a
 * beast form, which is what the card's printed Beast Form keyword says, so the stance carries the flag and every
 * beast-form gate asks this one question.
 */
export function inBeastForm(c: Combatant): boolean {
  const st = stanceOf(c, 'form');
  return !!st && (st.data?.beastForm === true || (st.sourceLabel ?? '').toLowerCase() === 'beast');
}

/** 0.8.363 (E, NXh6logE, Fluid Form): a power's keywords as its user holds it now — the printed ones, and the
 *  ones it has only in beast form (`PowerDef.keywordsInBeastForm`) while the user is in beast form. The beast-form gate,
 *  the keyword predicate and the attack's trigger facts read this. */
export function powerKeywordsOf(c: Combatant | null | undefined, power: Pick<PowerDef, 'keywords' | 'keywordsInBeastForm'>): string[] {
  const own = power.keywords ?? [];
  const inForm = power.keywordsInBeastForm ?? [];
  if (!inForm.length || !c || !inBeastForm(c)) return own;
  return [...own, ...inForm.filter(k => !own.some(o => o.toLowerCase() === k.toLowerCase()))];
}

/** S6 (condition.custom): the labelled effect ("affected by shade venom") on the creature, by its printed name. */
export function affectedBy(c: Combatant, label: string, byId?: CombatantId): boolean {
  const strip = (s: string): string => s.toLowerCase().replace(/^(?:your|the|its|his or her|this)\s+/, '').trim();
  const want = strip(label);
  // "Until the flames end" names the effect "the flames of the smoking crown" by its head word: either name may
  // be the other's beginning. Coverage batch 1: `byId` — only the effect that creature put there (a user's repeat
  // lasts while the target is affected by THAT user's effect, not another's of the same name).
  return c.conditions.some(x => x.kind === 'custom' && !!x.data?.label && (!byId || x.sourceId === byId) && (() => { const have = strip(x.data!.label!); return have === want || have.startsWith(`${want} `) || want.startsWith(`${have} `); })());
}

export function has(c: Combatant, kind: ConditionKind): boolean {
  return c.conditions.some(x => x.kind === kind);
}

/** 0.8.330 (Veiled Missile, Shade Strike, Beguiling Flash, Rod of the Shadow Walker): does the condition hold AGAINST
 *  `observerId`? A condition scoped to one creature — "you gain concealment against the target", "you are invisible to
 *  the target" — carries that creature in `data.vsId` (effects.ts `resolveScope`) and answers that creature alone; an
 *  unscoped one answers everybody. `has` asked only whether the creature carried the condition at all, so a rogue's
 *  concealment against one goblin also hid it from every other goblin. */
export function hasAgainst(c: Combatant, kind: ConditionKind, observerId: CombatantId | null | undefined): boolean {
  // 0.8.351 (O-FLIGHT-B — Dustwalk): a condition that counts only while its holder is flying (up in the air, or moving
  // by flight).
  return c.conditions.some(x => x.kind === kind && (!x.data?.vsId || x.data.vsId === observerId)
    && (!x.data?.whileFlying || (c.altitude ?? 0) > 0 || c.moveMode === 'fly'));
}

export function conditionsOf(c: Combatant, kind: ConditionKind): ConditionInstance[] {
  return c.conditions.filter(x => x.kind === kind);
}

export function findCondition(c: Combatant, id: EffectInstanceId): ConditionInstance | undefined {
  return c.conditions.find(x => x.id === id);
}

/** 0.8.348 (D-TRAITS, the revenant's Unnatural Vitality): dying AND out of the fight. A creature that chose to stay
 *  conscious at 0 hit points or fewer (`status.dyingConscious`) is still dying — it makes death saving throws, healing
 *  wakes it, a Heal check stabilizes it — but it is not unconscious, so it can act (dazed). Every "a dying creature
 *  cannot act" check reads this instead of `status.dying`. */
export function dyingOut(c: Combatant): boolean {
  return c.status.dying && !c.status.dyingConscious;
}

/** The source label of the daze Unnatural Vitality lays (engine/effects.ts `startDyingConscious`). */
export const CONSCIOUS_DYING_DAZE_LABEL = 'Unnatural Vitality';

/**
 * 0.8.362 (E2, a user's revenant — 5HGIt2Ib): the actions a conscious dying creature takes on top of the one its daze
 * allows — Death's Quickening's minor action, Ghostly Vitality's move and minor ("in addition to the standard action
 * Unnatural Vitality allows"; traitSentences.ts `consciousDyingExtensionSentence`). Only while the daze it is dazed by is
 * Unnatural Vitality's own: a daze or domination laid by anything else limits the turn as it always does.
 * 0.8.363: also once Unnatural Vitality's daze is gone (Superior Will's save) — the feats grant their actions to a creature
 * that "chose to remain conscious due to Unnatural Vitality", dazed or not, so the turn is then one standard action plus
 * the normal move and minor plus these (engine/turns.ts `startTurn`, `startOfTurnConditionSaves`).
 */
export function consciousDyingExtraActions(c: Combatant): { move: number; minor: number; total: number } {
  const none = { move: 0, minor: 0, total: 0 };
  if (!c.status.dying || !c.status.dyingConscious || c.status.dead) return none;
  if (has(c, 'dominated') || c.conditions.some(x => x.kind === 'dazed' && !(x.sourceLabel === CONSCIOUS_DYING_DAZE_LABEL && x.sourceId == null))) return none;
  // 0.8.363 (E, IAPhojSU): each feat's actions count. The flag names its source
  // (`consciousDyingExtra:minor:Death's Quickening`), so Death's Quickening's minor and Ghostly Vitality's minor are two
  // flags, not one deduplicated string (0.8.362's `consciousDyingExtra:minor` gave the pair one minor action between them).
  // A sourceless flag (a hero seated before 0.8.363) still counts once.
  const flags = new Set(c.passives.features ?? []);
  const count = (k: 'move' | 'minor'): number => [...flags].filter(f => f === `consciousDyingExtra:${k}` || f.startsWith(`consciousDyingExtra:${k}:`)).length;
  const move = count('move');
  const minor = count('minor');
  return { move, minor, total: move + minor };
}

/** 0.8.362 (E2 — Fierce Vitality, Unkillable): does this failed death saving throw drop a conscious dying creature
 *  unconscious? Unnatural Vitality alone: the first does. `consciousDyingFallsAt:<n>` waits for the n-th failure,
 *  `consciousDyingFallsAt:never` never falls (death still comes at the failures that kill). */
export function consciousDyingFallsOnFailure(c: Combatant): boolean {
  const flags = c.passives.features ?? [];
  if (flags.includes('consciousDyingFallsAt:never')) return false;
  const at = flags.map(f => /^consciousDyingFallsAt:(\d+)$/.exec(f)).filter((m): m is RegExpExecArray => !!m).map(m => Number(m[1]));
  const need = at.length ? Math.max(...at) : 1;
  return c.status.deathFailures >= need;
}

/** Helpless = unconscious, petrified, dying, or the explicit state. */
export function isHelpless(c: Combatant): boolean {
  return has(c, 'helpless') || has(c, 'unconscious') || has(c, 'petrified') || dyingOut(c);
}

export function isUnconscious(c: Combatant): boolean {
  return has(c, 'unconscious') || dyingOut(c);
}

/** Can the creature take any action at all this turn? */
export function canAct(c: Combatant): boolean {
  if (c.status.dead || c.status.removed) return false;
  if (isUnconscious(c)) return false;
  for (const k of ['stunned', 'surprised', 'petrified', 'removedFromPlay'] as const) if (has(c, k)) return false;
  return true;
}

export function whyCannotAct(c: Combatant): string | null {
  if (c.status.dead) return `${c.name} is dead`;
  if (c.status.removed) return `${c.name} is not in the encounter`;
  if (dyingOut(c)) return `${c.name} is dying and cannot act`;
  if (has(c, 'unconscious')) return `${c.name} is unconscious and cannot act`;
  if (has(c, 'stunned')) return `${c.name} is stunned and cannot act`;
  if (has(c, 'surprised')) return `${c.name} is surprised and cannot act`;
  if (has(c, 'petrified')) return `${c.name} is petrified`;
  if (has(c, 'removedFromPlay')) return `${c.name} is removed from play`;
  return null;
}

/** Dazed/dominated: one action per turn, no immediates or OAs. */
export function isDazed(c: Combatant): boolean {
  return has(c, 'dazed') || has(c, 'dominated');
}

export function canTakeImmediate(c: Combatant): boolean {
  return canAct(c) && !isDazed(c) && !forbids(c, 'immediateActions') && !forbids(c, 'actions');
}

/** Has this creature taken its immediate action since the start of its own last turn? PHB p.268: "If you take an
 *  immediate action, you can't take another one until the start of your next turn" — the budget is the creature's
 *  own turn, not the round (engine/turns.ts `refreshImmediate`). */
export function immediateSpent(c: Combatant): boolean {
  return c.actions.immediateUsedRound != null;
}

/** The refusal every immediate-action gate gives while `immediateSpent`. */
export const IMMEDIATE_SPENT = 'immediate action already used — it comes back at the start of your next turn';

export function canTakeOpportunityAction(c: Combatant, againstId?:string, isAttack=true): boolean {
  const blocked=c.conditions.some(x=>x.kind==='noOpportunityActions'&&(!x.data?.vsId||x.data.vsId===againstId)&&(!x.data?.opportunityAttacksOnly||isAttack));
  return canAct(c) && !isDazed(c) && !blocked && !forbids(c, 'actions');
}

/** Is a trait (statblock or condition-granted) in force — not switched off by a
 *  `suppressed` condition ("loses insubstantial until the end of its next turn")? */
/** 0.8.359: how many failed death saving throws kill this creature — three (RC p.260), four with `fourDeathSaves`. */
export function deathSavesToDie(c: Combatant): number {
  return c.passives.traits.includes('fourDeathSaves') ? 4 : 3;
}

export function traitActive(c: Combatant, trait: TraitKey): boolean {
  const granted = c.passives.traits.includes(trait)
    || (trait === 'insubstantial' && has(c, 'insubstantial')) || (trait === 'phasing' && has(c, 'phasing'))
    || (trait === 'swarm' && has(c, 'swarm')) || (trait === 'flying' && (has(c, 'flying') || c.moveMode === 'fly'))
    || (trait === 'hover' && (has(c, 'hover') || !!c.speeds.hover)) || (trait === 'invisible' && has(c, 'invisible'))
    // S5 (move.speedAndModes): "you ignore difficult terrain" — a standing trait, or the same under a clock.
    || (trait === 'ignoreDifficultTerrain' && has(c, 'ignoreDifficultTerrain'))
    // 0.8.348 (D-GRAMMAR item 8): a trait a card's condition grants for a while (Underfoot Hustle's shift through enemies).
    || c.conditions.some(x => x.kind === 'custom' && x.data?.grantsTrait === trait);
  if (!granted) return false;
  return !c.conditions.some(x => x.kind === 'suppressed' && x.data?.trait === trait);
}

export function canFlank(c: Combatant): boolean {
  if (!canAct(c)) return false;
  for (const k of ['dazed', 'dominated', 'blinded', 'stunned', 'surprised', 'helpless'] as const) if (has(c, k)) return false;
  return true;
}

/** Can the creature see at all? (blinded creatures cannot.) */
export function canSee(c: Combatant): boolean {
  return !has(c, 'blinded') && !isUnconscious(c);
}

/** Voluntary movement legality. */
export function movementState(c: Combatant): { canMove: boolean; reason?: string; mustCrawl: boolean; speedCap: number | null; canTeleport: boolean; canShift: boolean } {
  if (!canAct(c)) return { canMove: false, reason: whyCannotAct(c) ?? 'cannot act', mustCrawl: false, speedCap: null, canTeleport: false, canShift: false };
  if (has(c, 'restrained')) return { canMove: false, reason: `${c.name} is restrained`, mustCrawl: false, speedCap: null, canTeleport: true, canShift: false };
  if (has(c, 'grabbed')) return { canMove: false, reason: `${c.name} is grabbed`, mustCrawl: false, speedCap: null, canTeleport: true, canShift: false };
  if (has(c, 'immobilized')) return { canMove: false, reason: `${c.name} is immobilized`, mustCrawl: false, speedCap: null, canTeleport: true, canShift: false };
  const prone = has(c, 'prone');
  const slowed = has(c, 'slowed');
  // S5 (move.speedAndModes): "cannot teleport" (Grasp of the Obsidian Tomb, Bead of Force).
  return { canMove: true, mustCrawl: prone, speedCap: slowed ? 2 : null, canTeleport: !has(c, 'cannotTeleport'), canShift: !prone && !has(c, 'cannotShift') };
}

/** Can the creature be moved by forced movement? S5 (move.forcedSpecial): "cannot be pulled, pushed, or slid".
 *
 *  pass69 (object targets): an OBJECT is not moved by a push, pull or slide unless the effect's own target line
 *  names objects — RC applies forced movement and conditions to a thing only when a power says so. `objectsAllowed`
 *  is the caller's explicit opt-in and defaults to FALSE, so every path that has not thought about it fails closed:
 *  a ward stone is furniture, not a creature to be shoved around the room. A trap's stationary attacker is refused
 *  by the same test, which is what it wants (it never moves at all). */
export function canBeForcedMoved(c: Combatant, objectsAllowed = false): boolean {
  if (c.kind === 'object' && !objectsAllowed) return false;
  return !c.passives.immune.some(x=>x.trim().toLowerCase()==='forced movement') && !has(c, 'restrained') && !has(c, 'noForcedMove') && !c.status.dead && !c.status.removed;
}

/** Attack-roll penalties from the ATTACKER's own conditions. */
export function attackerConditionTerms(c: Combatant): RollTerm[] {
  const out: RollTerm[] = [];
  if (has(c, 'prone')) out.push({ label: 'prone', value: -2, type: 'condition' });
  if (has(c, 'restrained')) out.push({ label: 'restrained', value: -2, type: 'condition' });
  if (has(c, 'running')) out.push({ label: 'running', value: -5, type: 'condition' });
  if (has(c, 'squeezing')) out.push({ label: 'squeezing', value: -5, type: 'condition' });
  return out;
}

/** Does the TARGET grant combat advantage to this kind of attack? Returns
 *  the reasons (empty = no). `attackerAdjacent` matters for prone. */
export function grantsCombatAdvantage(target: Combatant, attackKind: AttackKind, attackerAdjacent: boolean, attacker?: Combatant | null): string[] {
  const reasons: string[] = [];
  const isMelee = attackKind === 'melee';
  if (has(target, 'prone') && isMelee) reasons.push('target is prone');
  for (const k of ['dazed', 'dominated', 'stunned', 'helpless', 'restrained', 'surprised', 'unconscious', 'running', 'squeezing', 'petrified'] as const) {
    if (has(target, k)) reasons.push(`target is ${CONDITION_LABELS[k].toLowerCase()}`);
  }
  // Granted advantage may be scoped to one creature or one side (Warden's Fury: "to you and your allies").
  for (const g of conditionsOf(target, 'grantingAdvantage')) {
    const d = g.data;
    if (d?.toId && attacker && d.toId !== attacker.id) continue;
    if (d?.toSide && attacker && d.toSide !== attacker.side) continue;
    reasons.push('target is granting combat advantage');
    break;
  }
  if (target.status.dying && !has(target, 'unconscious')) reasons.push('target is dying');
  void attackerAdjacent;
  return reasons;
}

/** Defense modifiers from the target's conditions vs this attack. */
export function targetDefenseConditionTerms(target: Combatant, attackKind: AttackKind, attackerAdjacent: boolean): RollTerm[] {
  const out: RollTerm[] = [];
  if (isUnconscious(target)) out.push({ label: 'unconscious', value: -5, type: 'condition' });
  if (has(target, 'prone') && attackKind === 'ranged' && !attackerAdjacent) out.push({ label: 'prone vs ranged', value: 2, type: 'condition' });
  if (has(target, 'totalDefense')) out.push({ label: 'total defense', value: 2, type: 'power' });
  if (has(target, 'secondWindDefense')) out.push({ label: 'second wind', value: 2, type: 'power' });
  return out;
}

/** Concealment state of the target vs an attacker (conditions only;
 *  terrain concealment is added by the engine from the battlefield). */
export function concealmentOf(
  target: Combatant, attacker: Combatant,
  /** 0.8.325: what the attacker's special senses see through (geometry.ts `specialSenseSees`); absent = nothing. */
  sees?: { invisible: boolean; obscured: boolean },
): 'none' | 'partial' | 'total' {
  if (has(attacker, 'blinded') && !sees?.obscured) return 'total';
  // 0.8.330: a condition scoped to one creature (`data.vsId`) conceals the target from that creature alone.
  if (hasAgainst(target, 'hidden', attacker.id)) return 'total';
  if (hasAgainst(target, 'invisible', attacker.id) && !sees?.invisible) return 'total';
  if (hasAgainst(target, 'totallyConcealed', attacker.id) && !sees?.obscured) return 'total';
  if (hasAgainst(target, 'concealed', attacker.id) && !sees?.obscured) return 'partial';
  return 'none';
}

/** Painted/applied cover states on the target. */
export function coverStateOf(target: Combatant): 'none' | 'cover' | 'superior' {
  if (has(target, 'superiorCover')) return 'superior';
  if (has(target, 'cover')) return 'cover';
  return 'none';
}

/** Damage dealt by the attacker is halved while weakened (attacks only). */
export function damageDealtScale(attacker: Combatant): number {
  return has(attacker, 'weakened') ? 0.5 : 1;
}

/** Can this creature be targeted by attacks at all? */
export function isTargetable(c: Combatant): boolean {
  return c.kind !== 'object' && !c.status.dead && !c.status.removed && !has(c, 'removedFromPlay');
}

/** Resistance granted by conditions/traits (petrified resist 20 all; swarm). */
export function conditionResistances(c: Combatant, attackKind: AttackKind | null, origin?: DamageOrigin): Array<{ type: string; value: number; label: string }> {
  const out: Array<{ type: string; value: number; label: string }> = [];
  if (has(c, 'petrified')) out.push({ type: 'all', value: 20, label: 'petrified (resist 20)' });
  const tierValue = c.level >= 21 ? 15 : c.level >= 11 ? 10 : 5;
  // 0.8.353 (T-STACK): a swarm whose card was read takes its own Resist line (half damage is a halving — effects.ts — and
  // a printed number is this resistance); the tier value stands only for a swarm with no card behind it.
  if (traitActive(c, 'swarm') && (attackKind === 'melee' || attackKind === 'ranged')) {
    const printed = printedSwarmResist(c, attackKind);
    if (printed) out.push({ type: 'all', value: printed, label: `swarm (resist ${printed} vs melee/ranged)` });
    else if (!swarmDefensePrinted(c)) out.push({ type: 'all', value: tierValue, label: `swarm (resist ${tierValue} vs melee/ranged)` });
  }
  for (const r of conditionsOf(c, 'resist')) {
    // 0.8.330 (Anvil of Battle): a resistance "against the target's attacks" answers that creature's ATTACKS only — not
    // its ongoing damage, not anyone else's attack. An unanswerable question is a no, as with scoped vulnerabilities.
    if (r.data?.vsId && (!origin?.fromAttack || origin.sourceId !== r.data.vsId)) continue;
    // 0.8.365 (lane Z2): "resist 5 to melee and ranged attacks" — an attack of those kinds only.
    if (r.data?.vsKinds?.length && (!origin?.fromAttack || !attackKind || !r.data.vsKinds.includes(attackKind))) continue;
    out.push({ type: r.data?.damageType ?? 'all', value: r.data?.value ?? 0, label: r.sourceLabel ?? `resist ${r.data?.value ?? 0} ${r.data?.damageType ?? ''}`.trim() });
  }
  return out;
}

/** pass69 (report wYR8UhPOKysFkfPyoTG5): what a damage packet can be asked about when a vulnerability is
 *  SCOPED to a class of attack or to one creature's attacks. Every field is what the attack frame already
 *  knows; nothing here is inferred. */
export interface DamageOrigin {
  /** Whether the packet is an ATTACK's damage at all. Ongoing damage, a zone tick, a hazard and an Effect
   *  line's automatic damage are not, and no attack-scoped vulnerability reaches them — including one scoped
   *  by attacker, which `sourceId` alone cannot tell apart, because ongoing damage carries the id of whoever
   *  inflicted it (`turns.ts`, the OngoingTicked packet). Set only by the call sites that resolve an attack. */
  fromAttack?: boolean;
  /** The attack's class, from its printed keyword (`weaponAttack`'s own test). Null for an attack of no
   *  printed class at all — a burst with neither keyword — which is still an attack. */
  attackClass?: 'weapon' | 'implement' | null;
  /** Who dealt it. */
  sourceId?: CombatantId | null;
  /** 0.8.330: the attack is an opportunity attack (`VulnerableScope.opportunity`). */
  opportunity?: boolean;
}

export function conditionVulnerabilities(c: Combatant, attackKind: AttackKind | null, origin?: DamageOrigin): Array<{ type: string; value: number; label: string; increase?: boolean }> {
  const out: Array<{ type: string; value: number; label: string; increase?: boolean }> = [];
  const tierValue = c.level >= 21 ? 15 : c.level >= 11 ? 10 : 5;
  // 0.8.353 (T-STACK): the card's own "Vulnerable 10 against area and close attacks" when it prints one.
  if (traitActive(c, 'swarm') && (attackKind === 'close' || attackKind === 'area')) {
    const printed = printedSwarmVulnerable(c, attackKind);
    if (printed) out.push({ type: 'all', value: printed, label: `swarm (vulnerable ${printed} vs close/area)` });
    else if (!swarmDefensePrinted(c)) out.push({ type: 'all', value: tierValue, label: `swarm (vulnerable ${tierValue} vs close/area)` });
  }
  for (const v of conditionsOf(c, 'vulnerable')) {
    // pass69 (report wYR8UhPOKysFkfPyoTG5): a SCOPED vulnerability answers only the attacks the card names.
    // An unanswerable question is a NO, so a scope never widens what the printed line said.
    //
    // EVERY scope here is about ATTACKS, so the first question is whether this damage is one. It is not enough
    // to ask who dealt it: ongoing damage carries the id of whoever inflicted it, so "vulnerable 10 to your
    // attacks" plus an "ongoing 5" from the same creature would have ticked for 15. Nor is it enough to ask
    // the class: an Effect line's automatic damage on a weapon-keyword power has a class and is not an attack.
    const scope = v.data?.scope;
    if (scope) {
      if (!origin?.fromAttack) continue;
      if (scope.attackClass && (origin.attackClass ?? null) !== scope.attackClass) continue;
      if (scope.attacker === 'source' && (!origin.sourceId || origin.sourceId !== v.sourceId)) continue;
      // 0.8.330 (Word of Diminishment): "but vulnerable 5 against opportunity attacks".
      if (scope.opportunity && !origin.opportunity) continue;
    }
    out.push({ type: v.data?.damageType ?? 'all', value: v.data?.value ?? 0, label: v.sourceLabel ?? `vulnerable ${v.data?.value ?? 0} ${v.data?.damageType ?? ''}`.trim(), ...(v.data?.vulnIncrease ? { increase: true } : {}) });
  }
  return out;
}

/** 0.8.365 (lane Z3): "gain vulnerable 10 radiant OR INCREASE THEIR VULNERABILITY to radiant damage by 10" — an entry marked
 *  `increase` adds its value to the largest other vulnerability of its type (RC p.225: vulnerabilities of one type do not add
 *  up, so the printed increase is the one way they do); with none, it is that vulnerability by itself. */
export function withVulnerabilityIncreases<T extends { type: string; value: number; label: string; increase?: boolean }>(entries: T[]): T[] {
  if (!entries.some(e => e.increase)) return entries;
  return entries.map(e => {
    if (!e.increase) return e;
    const base = Math.max(0, ...entries.filter(o => !o.increase && String(o.type).toLowerCase() === String(e.type).toLowerCase()).map(o => o.value));
    return base ? { ...e, value: base + e.value, label: `${e.label} (increases vulnerable ${base} to ${base + e.value})` } : e;
  });
}

/** pass69 (report wYR8UhPOKysFkfPyoTG5): the class of attack a damage packet came from. The printed keyword
 *  decides it, exactly as `weaponAttack` in the attack frame does — a weapon in hand or the `weapon` keyword
 *  is a weapon attack, the `implement` keyword an implement attack, and anything else has no class.
 *
 *  A power printed with BOTH keywords resolves to 'weapon', because the weapon test is asked first — the same
 *  precedence `weaponAttack` has always had. Nothing in the retained corpus scopes a vulnerability to
 *  implement attacks, so no printed row turns on that order today; a card that did would need the grammar to
 *  say which keyword the scope means, not this helper to guess. */
export function attackClassOf(keywords: readonly string[] | undefined, hasWeapon: boolean): 'weapon' | 'implement' | null {
  const kw = (keywords ?? []).map(k => k.toLowerCase());
  if (hasWeapon || kw.includes('weapon')) return 'weapon';
  if (kw.includes('implement')) return 'implement';
  return null;
}

export function isInsubstantial(c: Combatant): boolean {
  return traitActive(c, 'insubstantial');
}

// ── Application with stacking ─────────────────────────────────────────────

export interface ApplyConditionInput {
  id: EffectInstanceId;
  kind: ConditionKind;
  sourceId: string | null;
  sourceLabel?: string;
  duration: Duration;
  data?: ConditionData;
  appliedRound: number;
  armed: boolean;
}

export interface ApplyConditionResult {
  /** The instance now on the target (new, or the survivor of a merge). */
  instance: ConditionInstance;
  /** Id of an instance that was replaced (or the new id when the
   *  existing one survived and the new one was dropped). */
  superseded: EffectInstanceId | null;
  /** True when nothing changed (existing instance already longer). */
  absorbed: boolean;
}

/** RC p.226: a condition applied to a creature that already has it from
 *  any source does not stack — one instance remains, with the longest
 *  remaining duration. Numeric riders and ongoing keep separate instances
 *  (their values are stacked by type at evaluation). Marks are handled by
 *  the engine (newest supersedes). */
export function applyCondition(target: Combatant, input: ApplyConditionInput): ApplyConditionResult {
  // 0.8.354 (squeezeSpace1110.ts): a squeezing creature's space is one size smaller for as long as the condition is on.
  if (input.kind === 'squeezing') enterSqueezedSpace(target);
  if(input.kind==='ongoing' && input.data)input={...input,data:{...input.data,damageType:damageTypes(input.data.damageType).sort().join(' and ')||'untyped'}};
  const instance: ConditionInstance = {
    id: input.id, kind: input.kind, sourceId: input.sourceId,
    ...(input.sourceLabel ? { sourceLabel: input.sourceLabel } : {}),
    duration: input.duration,
    ...(input.data ? { data: input.data } : {}),
    appliedRound: input.appliedRound,
    armed: input.armed,
  };
  if(input.duration.kind==='saveEnds' && input.duration.saveGroupId){
    target.conditions.push(instance);
    return {instance,superseded:null,absorbed:false};
  }
  if (MULTI_INSTANCE.has(input.kind)) {
    // RC224/227: only the highest same-type amount ticks, but nonidentical
    // effects retain their own saves/clocks. Ending the stronger one must
    // not erase a weaker effect that is still active.
    if (input.kind === 'ongoing') {
      const same=target.conditions.find(x=>x.kind==='ongoing' && JSON.stringify(x.duration)===JSON.stringify(input.duration) && JSON.stringify(x.data)===JSON.stringify(input.data));
      if(same)return {instance:same,superseded:input.id,absorbed:true};
    }
    target.conditions.push(instance);
    return { instance, superseded: null, absorbed: false };
  }
  // Progression is per applied effect, not per condition kind. Merging a
  // petrifying slow into an unrelated slow would discard its future stages.
  const tracked = (d: Duration): boolean => !!d.aftereffect || d.kind === 'saveEnds';
  if (tracked(input.duration)) {
    const same=target.conditions.find(x=>x.kind===input.kind && JSON.stringify(x.duration)===JSON.stringify(input.duration) && JSON.stringify(x.data)===JSON.stringify(input.data));
    if(same) return {instance:same,superseded:input.id,absorbed:true};
    target.conditions.push(instance);
    return {instance, superseded:null, absorbed:false};
  }
  // 0.8.330 (Veiled Missile): a condition scoped to one creature (`data.vsId` — concealment against THE TARGET) is its
  // own effect beside the same condition against another creature or against everybody: merging them kept one scope's
  // clock and dropped the other scope (or narrowed an unscoped concealment to one creature).
  const existing = target.conditions.find(x => x.kind === input.kind && (input.kind !== 'grabbed' || x.sourceId === input.sourceId) && !tracked(x.duration) && ((x.duration.kind==='saveEnds')===(input.duration.kind==='saveEnds'))
    && (x.data?.vsId ?? null) === (input.data?.vsId ?? null));
  if (!existing) {
    target.conditions.push(instance);
    return { instance, superseded: null, absorbed: false };
  }
  if (durationRank(existing.duration) >= durationRank(input.duration)) {
    return { instance: existing, superseded: input.id, absorbed: true };
  }
  const idx = target.conditions.indexOf(existing);
  target.conditions.splice(idx, 1, instance);
  return { instance, superseded: existing.id, absorbed: false };
}

export function removeCondition(target: Combatant, id: EffectInstanceId): ConditionInstance | null {
  const idx = target.conditions.findIndex(x => x.id === id);
  if (idx < 0) return null;
  const [gone] = target.conditions.splice(idx, 1);
  // 0.8.354 (squeezeSpace1110.ts): the last squeezing condition coming off gives the creature its full space back.
  if (gone.kind === 'squeezing' && !target.conditions.some(x => x.kind === 'squeezing')) leaveSqueezedSpace(target);
  return gone;
}

export function removeConditionsOfKind(target: Combatant, kinds: ConditionKind[] | 'all'): ConditionInstance[] {
  const gone: ConditionInstance[] = [];
  target.conditions = target.conditions.filter(x => {
    const drop = kinds === 'all' ? true : kinds.includes(x.kind);
    if (drop) gone.push(x);
    return !drop;
  });
  if (gone.some(x => x.kind === 'squeezing')) leaveSqueezedSpace(target);
  return gone;
}

/** 0.8.331 (lane sight-oa-1003, the 0.8.330 owed item): is `c` hidden from `observer`? RC Stealth: you are hidden from
 *  the creatures your check beat and that you had cover or concealment against, and stay hidden from each until you
 *  attack, lose cover or concealment from it, or it notices you. The Hide command records one `hidden` condition per
 *  such creature (`data.vsId`); an unscoped `hidden` condition hides from everyone; a creature marked hidden with no
 *  condition at all (`status.hidden` alone — a lurker placed hidden, an older record) is hidden from every creature of
 *  another side, as before. Allies always see one another. */
export function hiddenFrom(c: Combatant, observer: Combatant | null | undefined): boolean {
  if (!observer || observer.id === c.id || observer.side === c.side) return false;
  const marks = c.conditions.filter(x => x.kind === 'hidden');
  if (marks.length) return marks.some(x => !x.data?.vsId || x.data.vsId === observer.id);
  return !!c.status.hidden;
}

/**
 * 0.8.331 (tracker tkcI0L0puFQabJEx7g7t #1 — "druid beast form isn't a stance, saw that tag added"): the word
 * a `stance` condition is shown by. The engine keeps one condition kind for every shape a card enters (stance, rage,
 * aspect, form — `Effect.stance.form`), but only a stance is a stance: Wild Shape's beast form (PHB2 p.83; RC p.308,
 * "Beast Form") is a FORM, has no Stance keyword, and is neither ended by a stance nor ends one. Every other kind is
 * its own word.
 */
export function stanceShapeWord(inst: Pick<ConditionInstance, 'kind' | 'sourceLabel' | 'data'>): string {
  const form = inst.data?.form ?? 'stance';
  if (form === 'form') return inst.data?.beastForm === true || (inst.sourceLabel ?? '').toLowerCase() === 'beast' ? 'beast form' : 'form';
  return form;
}

/** 0.8.331: the tag a condition shows where only a word fits (the initiative tracker's chips, a sheet's live list). */
export function conditionTag(inst: Pick<ConditionInstance, 'kind' | 'sourceLabel' | 'data'>): string {
  return inst.kind === 'stance' ? stanceShapeWord(inst) : inst.kind;
}

/** 0.8.348 (D-SIGHT; the per-observer answer the display reads): the living creatures of the other side that `c` is
 *  hidden from (`hiddenFrom` per observer), in code-point order of id. Empty when it is hidden from none. A mark left by
 *  an observer that has since died or left the fight names nobody. */
export function hiddenFromIds(state: { combatants: Record<string, Combatant> }, c: Combatant): CombatantId[] {
  if (!c.status.hidden) return [];
  return Object.values(state.combatants)
    .filter(o => o.side !== c.side && o.kind !== 'object' && !o.status.dead && !o.status.removed && hiddenFrom(c, o))
    .map(o => o.id).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/** 0.8.331 (fix-engine-1003, review #1): is `c` hidden from the whole of `side` — what a side's shared view, its spoiler
 *  gate and its walkers' map read? Hidden is per observer (`hiddenFrom`): a creature hidden from one enemy but seen by
 *  that enemy's ally is seen by the side. `status.hidden` false = seen; with no living creature of the side to ask, the
 *  flag alone (as before). */
export function hiddenFromSide(state: { combatants: Record<string, Combatant> }, c: Combatant, side: Combatant['side']): boolean {
  if (c.side === side || !c.status.hidden) return false;
  const watchers = Object.values(state.combatants).filter(o => o.side === side && o.kind !== 'object' && !o.status.dead && !o.status.removed);
  return !watchers.length || watchers.every(o => hiddenFrom(c, o));
}
