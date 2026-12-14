/**
 * 4e Encounter Engine — the feature OVERRIDE table (Update 1, Phase 0).
 *
 * Every class feature, racial trait, theme / path / destiny feature, feat and
 * item property goes through the one grammar (`compileFeature.ts`). This
 * table is consulted FIRST and only for prose the grammar genuinely cannot
 * express: a mark's punishment, an engine flag, a shared use pool, a stack
 * counter, a pre-roll declaration. Each entry states its `reason` the way the
 * builder's ~500 curation patches state theirs; an entry without a reason
 * fails the battery and the coverage audit. Entries whose reason names a
 * phase retire when that phase's grammar rule lands.
 *
 * Nothing here imports the engine core — this file is pure data plus a few
 * pure functions, so it compiles and tests on its own.
 *
 * ── Conventions (read before adding a definition) ────────────────────────
 *
 * 0. Grammar first. Before adding an entry, run the feature's text through
 *    `compileFeature` (or the audit) and read the notes: if the phrase family
 *    is one a grammar rule could serve, write the rule (families, not cards).
 *    An entry here is the exception, and its `reason` must say why.
 *
 * 1. RAW first. Every definition carries the compendium text it encodes in
 *    a comment above it (fetched from the live site's API, /api/entries/…).
 *    Where the type contract cannot express a clause, the clause goes in
 *    `notAutomated` (per build) and/or `notes` (per definition) — never in
 *    an invented field and never silently dropped.
 *
 * 2. Dice are PRE-RESOLVED for `ctx.level` — `build()` already picks 2d6 vs
 *    3d6 vs 5d6, 3 vs 6 vs 9, 1[W] vs 2[W] — with ONE exception fixed by
 *    the engine contract: the quarry/curse designation dice ship as
 *    `{ dice: '1d6', perTier: true }` and the engine scales them 1d6/2d6/3d6
 *    by tier. Nothing else ever sets `perTier`.
 *
 * 3. Trigger ownership. For `hit` / `missed` / `crit` / `afterAttack` the
 *    OWNER IS THE ATTACKER and `who` is omitted ("you hit"); `who: 'enemy'`
 *    on those would mean "an enemy hits you". `who` inside a trigger's
 *    effects:
 *      'self'       the feature's owner (the fighter, the swordmage…)
 *      'triggering' the creature that fired the trigger (the marked enemy
 *                   that attacked, the ally that was missed)
 *      'target'     the target of the OWNER's own attack — only meaningful
 *                   on `hit` / `crit` / `afterAttack` triggers
 *
 *    `filter.oncePerTurn|Round|Encounter` are keyed by `feature ?? label`,
 *    so every trigger that needs its own budget carries a distinct
 *    `feature`.
 *
 * 4. Two different "feature" namespaces:
 *      `FEATURE_FLAGS`  → `Passives.features` / `PcSetup.features`; rules
 *                         the engine consults directly (Combat Superiority
 *                         stopping movement, the Avenger's reroll…).
 *      `MARK_FEATURES`  → `Effect.mark.feature` / `ConditionData.markFeature`;
 *                         which punishment a mark carries.
 *    `TriggerDef.feature` names the flag / mark-feature it implements, for
 *    logging and `MarkPunished` attribution.
 *
 * 5. Penalties are negative numbers (matching `attackerConditionTerms` in
 *    conditions.ts): a −2 aura penalty is `attackPenalty: -2`.
 */

import type {
  AbilityKey, AuraDef, Effect, EffectWho, Modifier, ModifierType,
  PowerDef, PowerUsage, Predicate, TriggerDef,
} from './types.js';
import { BARE_IMPLEMENT_TYPES, BARE_WEAPON_GROUPS, manifestationDamageTypes, type StampedRider } from '../rules/attackRiders.js';
import { flurryCountForLevel, flurryNotTargetedBonus, flurryPackets as buildFlurryPackets } from './flurry.js';
import { riderTagPredicate } from './riderChoice1106.js';
import { regainOnDropGrant } from './regainOnDrop1129.js';

/** An aura carried by a stance (`Effect { kind: 'stance', aura }`): the id is
 *  optional because the engine stamps `stance:<label>` when it is missing. */
export type StanceAura = Omit<AuraDef, 'id'> & { id?: string };

// ── Public shapes ─────────────────────────────────────────────────────────

export interface FeatureCtx {
  level: number;
  abilities: Record<AbilityKey, number>;
  className: string;
  /** Groups of the wielded weapon, lowercase ('light blade'…). Reserved for
   *  definitions that must fail closed on the wield; unused today. */
  weaponGroups?: string[];
  hasShield?: boolean;
  /** SC2: the feats the sheet carries, lowercase — for entries a feat rewrites (Lethal Hunter's d8 quarry dice, Agile
   *  Superiority's Dexterity on Combat Superiority). `FEAT_REWRITES` lists them; compileFeature reads that list. */
  featNames?: string[];
}

export interface FeatureData {
  triggers?: TriggerDef[];
  modifiers?: Modifier[];
  features?: string[];
  auras?: AuraDef[];
  powers?: PowerDef[];
  /** RAW clauses this data could NOT express — surfaced by the coverage
   *  audit and the NotAutomated event (fail loud, never silently wrong). */
  notAutomated?: string[];
  /** Update 1 (SC1): RAW clauses this data automates in a DECIDED shape (the seat's choice replaced by a rule
   *  the plan named — Hunter's Quarry's dice on the first hit against the quarry each turn, the quarry moved by
   *  hand; Combat Challenge's mark on an attack's first target) or through ANOTHER compiler (the Healing Word
   *  family, the Channel Divinity pool, the power-point pool). Each is an automated line that keeps its text as
   *  its note, so the Start summary and the audit print the shape beside the verdict. */
  automated?: string[];
  /** 0.8.325 (Blood Is Life): RAW clauses the entry leaves to the RESIDUAL policy — play the delve has no moment for
   *  (a short-rest heal an ally chooses to give). Each becomes a no-play-effect line in the family the residual
   *  rules name for its words (`none.outOfCombat` when they name none), exactly as the grammar path would file it. */
  residual?: string[];
}

export interface ClassFeatureDef {
  /** Stable key ('combatChallenge', 'sneakAttack'…). Unique. */
  key: string;
  /** Lowercase class name this belongs to ('fighter', 'essentials-knight'…).
   *  Documentation only — matching is by `names`. */
  className: string;
  /** Character Builder feature/power names that grant it (lowercase, exactly
   *  as they appear in `cachedStats.grantedPowers[].name`). */
  names: string[];
  /** Class-name guard for names that COLLIDE with an unrelated power of the
   *  same title (the Cleric's "Armor of Faith" utility vs. the Avenger's
   *  class feature). Matched as a substring of the character's lowercase
   *  class name so hybrids still qualify; when the class name is unknown
   *  the guard fails open and the definition still matches. */
  restrictTo?: string[];
  label: string;
  /** WHY the grammar cannot express this feature (required; the audit fails an entry
   *  without one). The override table is the delve's patch list, like the builder's
   *  curation patches: every row states its reason and, where known, the phase that
   *  retires it. */
  reason: string;
  /** Build the engine data for a character of this level. */
  build(ctx: FeatureCtx): FeatureData;
  /** What is NOT automated (prose; the per-build list is `notAutomated`). */
  notes?: string;
  /** The compendium element is an executable power card. Saved setup should
   *  use that compiled PowerDef when present and retain this override only as
   *  a fallback for callers that have feature names without source cards. */
  sourcePowerOwned?: boolean;
  /** Canonical compendium internal IDs for a source-owned power. */
  sourcePowerIds?: string[];
}

// ── Tier helpers ──────────────────────────────────────────────────────────

/** 1 = heroic (1–10), 2 = paragon (11–20), 3 = epic (21+). */
export function tierOf(level: number): 1 | 2 | 3 {
  if (level >= 21) return 3;
  if (level >= 11) return 2;
  return 1;
}

/** '1d6' | '2d6' | '3d6' (or another die). */
export function tierDice(level: number, die = 6): string {
  return `${tierOf(level)}d${die}`;
}

/** 3 / 6 / 9 style tier steps ("3 + your Charisma modifier", "5/10/15"). */
function byTier(level: number, heroic: number, paragon: number, epic: number): number {
  const t = tierOf(level);
  return t === 3 ? epic : t === 2 ? paragon : heroic;
}

const mod = (score: number): number => Math.floor((score - 10) / 2);
const abilityMod = (ctx: FeatureCtx, k: AbilityKey): number => mod(ctx.abilities?.[k] ?? 10);

/**
 * 0.8.297 (third pass on Flurry of Blows × Starblade Flurry): the flurry's PRINTED target scaling —
 * "Target: One creature. Level 11: One or two creatures. Level 21: Each enemy adjacent to you." — and its
 * not-targeted bonus, "If the target wasn't targeted by the triggering attack, the damage increases by 2 (4 at 11th
 * level and 6 at 21st level)", which the engine now judges against the triggering attack's own target list
 * (`DamageSpec.notAttackTargetBonus` / `EffectEnv.attackTargetIds`).
 *   - below 11: the triggering attack's target (the RAW alternative — an adjacent enemy it did not target,
 *     INSTEAD — stays a note);
 *   - 11–20: the triggering target AND one adjacent enemy of the monk's choice other than it (a seat's chooser
 *     when more than one qualifies; the engine's pick otherwise; nobody when none is adjacent) — "one or two";
 *   - 21+: each enemy adjacent to the monk.
 * `extra(who)` adds the packet's companions (Centered's slide) on the same subject.
 */
/**
 * 0.8.301 (schema 68, a user's sixth pass): the card's printed target line, at last in full. The flurry is
 * Melee 1 — "One creature" (11th: "one or two creatures"; 21st: "each enemy adjacent to you") — ANY adjacent
 * enemy, not only the one the attack hit. Below 21st each pick is a one-adjacent-enemy chooser (a seat picks; the
 * engine and the chooser's default take the attack's own target first while it stands, so the common case reads
 * as it always did), the second of "one or two" skips whatever the first hit, and a target the attack just killed
 * drops out of the list so the flurry finishes the neighbour instead of landing on a corpse. The not-targeted
 * bonus rides each packet by the triggering attack's own target list (`notAttackTargetBonus`).
 */
function flurryPackets(level: number, dice: string, _unused = 0, extra?: (who: EffectWho) => Effect[]): Effect[] {
  const riders: Effect[] = [
    { kind: 'damage', damage: { dice, type: [], auto: true, notAttackTargetBonus: flurryNotTargetedBonus(level) }, who: 'target' },
    ...(extra ? extra('target') : []),
  ];
  return buildFlurryPackets(flurryCountForLevel(level), riders);
}

function flurryNotes(_level: number): string[] {
  return [];
}

// ── Feature flags + mark features ─────────────────────────────────────────

/**
 * `features` strings the ENGINE consults directly. Anything not on this
 * list must be expressed as a trigger/modifier/aura instead — a flag the
 * engine does not know is silently inert.
 *
 *  combatSuperiority     an opportunity attack that HITS stops the target's
 *                        movement for that action (PHB Fighter).
 *  oathReroll            melee attacks against the oath target roll two d20s
 *                        and keep either, while no other enemy is adjacent.
 *  divineChallengeEngage the paladin must attack the marked target, or end
 *                        its turn adjacent to it, or the mark ends (checked
 *                        in the endOfTurn pipeline).
 *  defenderAura          INFORMATIONAL since Session E: the exemptions are
 *                        the aura's own `unlessTargets: 'auraOwner'` +
 *                        `exemptIfMarked`, which `zoneStatesFor` reads. The
 *                        flag stays so the client can label the surface.
 *  quarry / curse        designation dice ride the first qualifying hit of
 *                        the round (quarry) / turn (curse).
 *  sneakAttack           sneak dice ride the first qualifying hit of the
 *                        active turn (Sneak-only trigger receipt).
 *  shroud                shrouds are invoked all-or-nothing before the roll
 *                        and then vanish (`extraDamage.dicePerStack`).
 *  firstStrike           combat advantage against any enemy that has not yet
 *                        started a turn this encounter (real CA, so Sneak
 *                        Attack's requiresCA is satisfied by it).
 *  powerStrike           INFORMATIONAL: the encounter budget is the trigger's
 *                        own `filter.oncePerEncounter`; the flag only tells a
 *                        client the character has the resource.
 *  unhinderingGrowth     0.8.311: the owner's Nature's Growth is difficult
 *                        terrain for enemies only (Circle of Shelter) — read
 *                        where the zone is created.
 *  bloodIsLife           0.8.325: a vampire may hold more healing surges than
 *                        its daily number (`gainSurge`); the end of a short
 *                        rest trims the excess and restores every hit point
 *                        (`shortRest`).
 */
export const FEATURE_FLAGS: readonly string[] = [
  'bloodIsLife',
  'combatSuperiority',
  'oathReroll',
  'divineChallengeEngage',
  'defenderAura',
  'quarry',
  'curse',
  'sneakAttack',
  'shroud',
  'powerStrike',
  'firstStrike',
  'unhinderingGrowth',
];

/**
 * `Effect.mark.feature` / `ConditionData.markFeature` values — which
 * punishment a mark carries. This file emits `combatChallenge` and
 * `naturesWrath` directly; the rest are applied by the compiled compendium
 * powers (Divine Challenge, the three Aegis powers) and are listed here so
 * the punishment triggers below and the power compiler agree on spelling.
 *
 * These same strings are the `TriggerDef.feature` keys, which is also what
 * the engine keys `filter.oncePerTurn|Round|Encounter` on.
 */
export const MARK_FEATURES: readonly string[] = [
  'combatChallenge',
  'divineChallenge',
  'divineSanction',
  'aegisShielding',
  'aegisAssault',
  'aegisEnsnarement',
  'naturesWrath',
  'wardensFury',
  'wardensGrasp',
  'mindSpike',
  'blurredStep',
];

/**
 * Phase 3 (marks): the MARK_FEATURES whose card keeps its mark on ONE creature at a time, so a use on another
 * creature ends the marker's earlier one. Divine Challenge: "The mark lasts until you use this power again."; the
 * Aegis powers: "The target remains marked until you use this power against another target." The compiled cards
 * carry `duration: 'encounter'` (compilePcPower's FEATURE_EFFECTS), and before this the first target stayed marked
 * and punished beside the second for the rest of the encounter. Read by `applyMark` (engine/effects.ts).
 */
export const ONE_TARGET_MARK_FEATURES: readonly string[] = [
  'divineChallenge',
  'aegisShielding',
  'aegisAssault',
  'aegisEnsnarement',
];

// ── Class → party role ────────────────────────────────────────────────────

export type ClassRole = 'striker' | 'defender' | 'leader' | 'controller';

/** Copied from packages/client/src/data/classRoles.ts (shared never imports
 *  client code). Hybrids and homebrew resolve to null. */
const CLASS_ROLES: Record<string, ClassRole> = {
  // Defenders
  fighter: 'defender', paladin: 'defender', swordmage: 'defender',
  warden: 'defender', battlemind: 'defender', knight: 'defender',
  berserker: 'defender', cavalier: 'defender',
  // Leaders
  cleric: 'leader', warlord: 'leader', bard: 'leader', shaman: 'leader',
  artificer: 'leader', ardent: 'leader', runepriest: 'leader',
  warpriest: 'leader', sentinel: 'leader', skald: 'leader',
  // Strikers
  rogue: 'striker', ranger: 'striker', warlock: 'striker',
  barbarian: 'striker', avenger: 'striker', sorcerer: 'striker',
  monk: 'striker', assassin: 'striker', vampire: 'striker',
  slayer: 'striker', thief: 'striker', scout: 'striker',
  hexblade: 'striker', executioner: 'striker', blackguard: 'striker',
  elementalist: 'striker',
  // Controllers
  wizard: 'controller', invoker: 'controller', druid: 'controller',
  psion: 'controller', seeker: 'controller', mage: 'controller',
  hunter: 'controller', witch: 'controller', binder: 'controller',
  protector: 'controller', bladesinger: 'controller',
};

/** Best-effort party role for a class name; null for hybrids/homebrew. */
export function classRoleOf(className: string | null | undefined): ClassRole | null {
  if (!className) return null;
  return CLASS_ROLES[className.trim().toLowerCase()] ?? null;
}

// ── Small builders (keep the definitions below readable) ──────────────────

const all = (...ps: Predicate[]): Predicate => (ps.length === 1 ? ps[0] : { kind: 'and', all: ps });

function attackMod(source: string, value: number, predicate: Predicate, type: ModifierType = 'untyped'): Modifier {
  return { id: `cf:${source}:attack`, source, applies: 'attack', type, value, predicate };
}
function damageMod(source: string, value: number, predicate: Predicate, type: ModifierType = 'untyped'): Modifier {
  return { id: `cf:${source}:damage`, source, applies: 'damage', type, value, predicate };
}

/** Marked-enemy punishment trigger skeleton: "an enemy marked by you makes
 *  an attack that does not include you as a target". */
function markedAttacksOther(
  label: string,
  feature: string,
  actionCost: TriggerDef['actionCost'],
  then: TriggerDef['then'],
  filter: NonNullable<TriggerDef['filter']> = {},
): TriggerDef {
  return {
    when: 'markedEnemyAttacksOther',
    who: 'marked',
    filter: { onlyIfMarkedByMe: true, onlyIfNotIncludingMe: true, ...filter },
    then,
    actionCost,
    auto: true,
    label,
    feature,
  };
}

// ── The override table ────────────────────────────────────────────────────

export const FEATURE_OVERRIDES: ClassFeatureDef[] = [
  // ═══ FIGHTER ═══════════════════════════════════════════════════════════
  {
    // Combat Challenge (PHB Fighter, class-feature 47405bb4 + power a0e280da):
    //   "Mark foes you attack. They get -2 to attacks not including you.
    //    Make basic melee attack against adjacent marked foe who shifts or
    //    makes attack not including you. Mark lasts until end of your next
    //    turn or marked by other."
    //   Power — Immediate Interrupt, At-Will, Melee. Trigger: "An enemy
    //   marked by you is adjacent to you and shifts or makes an attack that
    //   does not include you as a target." Effect: "you can make a melee
    //   basic attack against that enemy."
    key: 'combatChallenge',
    reason:
      'the mark carries an engine feature key (combatChallenge) and two immediate-action punishments keyed to that mark; the grammar has no word for a mark\'s punishment or for the shared immediate budget',
    className: 'fighter',
    names: ['combat challenge'],
    label: 'Combat Challenge',
    notes:
      'RAW the mark is optional and applies to ONE target of the attack; the '
      + 'afterAttack trigger marks every enemy the fighter attacks. Shifting '
      + 'and attacking are one shared immediate action between the fighter\'s '
      + 'turns (the engine enforces immediateUsedRound, PHB p.268).',
    build: () => ({
      triggers: [
        {
          when: 'afterAttack',
          // SC1 (schema 16): one target per attack — the attack's first (PHB: one target of the fighter's choice).
          filter: { primaryTargetOnly: true },
          then: { effects: [{ kind: 'mark', duration: 'eont', feature: 'combatChallenge', who: 'target' }] },
          actionCost: 'none',
          auto: true,
          label: 'Combat Challenge — mark',
          feature: 'combatChallenge',
        },
        markedAttacksOther(
          'Combat Challenge — marked enemy attacks another',
          'combatChallenge',
          'immediateInterrupt',
          { usePower: '$mba' },
          { adjacent: true, markFeature: 'combatChallenge' },
        ),
        {
          when: 'markedEnemyShifts',
          who: 'marked',
          filter: { adjacent: true, onlyIfMarkedByMe: true, markFeature: 'combatChallenge' },
          then: { usePower: '$mba' },
          actionCost: 'immediateInterrupt',
          auto: true,
          label: 'Combat Challenge — marked enemy shifts',
          feature: 'combatChallenge',
        },
      ],
      automated: [
        "Combat Challenge: the mark lands on every attack's first target — one target per attack, the one you "
        + 'pick first (PHB: "you can choose to mark that target"; the choice not to mark is not offered).',
      ],
    }),
  },
  {
    // Combat Superiority (PHB Fighter, class-feature 1e49d7b7):
    //   "+Wisdom modifier Combat Superiority; +Combat Superiority attack
    //    rolls (with opportunity attacks)" /
    //   "Add Wis mod to opportunity attacks. Hit ends foe's movement (if
    //    any) this action."
    key: 'combatSuperiority',
    reason:
      'the movement-stopping half is the combatSuperiority engine flag; the grammar can say \'+Wis to opportunity attacks\' but not \'a hit ends the move\'',
    className: 'fighter',
    names: ['combat superiority'],
    label: 'Combat Superiority',
    notes: 'The movement-stopping half is the `combatSuperiority` engine flag (an OA that hits ends the move).',
    build: (ctx) => {
      // SC2: Agile Superiority — "The bonus granted by your Combat Superiority class feature is equal to your Dexterity
      // modifier instead of your Wisdom modifier."
      const agile = !!ctx.featNames?.includes('agile superiority');
      return {
        modifiers: [attackMod('Combat Superiority', abilityMod(ctx, agile ? 'dex' : 'wis'), { kind: 'opportunityAttack' })],
        features: ['combatSuperiority'],
        ...(agile ? { automated: ['Combat Superiority: the bonus to opportunity attacks is your Dexterity modifier (Agile Superiority)'] } : {}),
      };
    },
  },
  {
    // Battlerager Vigor (Martial Power, Fighter class feature 1028 / hybrid 2170):
    //   "Whenever you hit an enemy with a melee or a close weapon attack, you
    //    gain temporary hit points equal to your Constitution modifier, plus
    //    any temporary hit points normally granted by the power. You gain the
    //    hit points only after the attack is resolved. If you use an
    //    invigorating fighter attack power and miss every target with it, you
    //    gain temporary hit points equal to your Constitution modifier. When
    //    wearing light armor or chainmail, +1 to damage rolls with melee and
    //    close weapon attacks whenever you have temporary hit points (+2 with
    //    an axe, a hammer, a mace, or a pick)."
    //   (2026-09-02): Crushing Surge gave +4 (Invigorating) where +8
    //   was owed — Vigor's Con mod ADDS to the power's own temp hp.
    key: 'battleragerVigor',
    reason:
      'the on-hit temp hp must combine with the power\'s own temp hp as one bounded grant (stackTempHp), a rule the heal grammar has no spelling for',
    className: 'fighter',
    names: ['battlerager vigor', 'battlerager vigor (hybrid)'],
    label: 'Battlerager Vigor',
    notes:
      'The on-hit temp hp (combined with what the power itself grants, then compared with existing temp hp) and the +1/+2 damage while '
      + 'holding temp hp in light armor or chainmail (SC1: `self.hasTempHp`) are automated, and so is the '
      + 'miss-with-an-invigorating-power grant (SC2: the `missedAll` event).',
    build: (ctx) => ({
      triggers: [{
        when: 'hit', who: 'self',
        filter: { attackKind: ['melee', 'close'], weaponOnly: true },
        actionCost: 'none', auto: true,
        label: 'Battlerager Vigor', feature: 'battleragerVigor',
        then: { effects: [{ kind: 'heal', tempHp: Math.max(0, abilityMod(ctx, 'con')), who: 'self', stackTempHp: true }] },
      }, {
        // SC2 (schema 17): "If you use an invigorating fighter attack power and miss every target with it, you gain
        // temporary hit points equal to your Constitution modifier." — the `missedAll` event, filtered to the
        // Invigorating keyword and the fighter's own powers; the usual keep-the-higher temp hp rule (no "plus").
        when: 'missedAll', who: 'self',
        filter: { keyword: ['invigorating'], powerClass: ['fighter'] },
        actionCost: 'none', auto: true,
        label: 'Battlerager Vigor (missed every target)', feature: 'battleragerVigor',
        then: { effects: [{ kind: 'heal', tempHp: Math.max(0, abilityMod(ctx, 'con')), who: 'self' }] },
      }],
      // SC1: "When wearing light armor or chainmail, you gain a +1 bonus to damage rolls with melee and close weapon
      // attacks whenever you have temporary hit points. This bonus increases to +2 if you're wielding an axe, a
      // hammer, a mace, or a pick." — the +1 under the armor, the weapon and the temp-hp scopes; a second +1 under the
      // weapon groups (the two stack to the printed +2, both untyped from one source).
      modifiers: [
        { id: 'cf:Battlerager Vigor:damage', source: 'Battlerager Vigor', applies: 'damage', type: 'untyped', value: 1, predicate: { kind: 'and', all: [
          { kind: 'self.hasTempHp' }, { kind: 'self.armor', any: ['light', 'chainmail'] }, { kind: 'attackType', any: ['melee', 'close'] }, { kind: 'keyword', any: ['weapon'] },
        ] } },
        { id: 'cf:Battlerager Vigor:damage:group', source: 'Battlerager Vigor', applies: 'damage', type: 'untyped', value: 1, predicate: { kind: 'and', all: [
          { kind: 'self.hasTempHp' }, { kind: 'self.armor', any: ['light', 'chainmail'] }, { kind: 'attackType', any: ['melee', 'close'] }, { kind: 'keyword', any: ['weapon'] }, { kind: 'weaponGroup', any: ['axe', 'hammer', 'mace', 'pick'] },
        ] } },
      ],
      automated: [
        'Battlerager Vigor: temp hp equal to your Con modifier when an invigorating fighter power misses every target (SC2: the missedAll event, after the last target resolves)',
      ],
    }),
  },
  {
    // Weapon Talent (Player Essentials: Heroes of the Fallen Lands, Fighter):
    //   "You gain a +1 bonus to the attack rolls of weapon attacks."
    //   (CB stamp: "+1 weapon:attack")
    key: 'weaponTalent',
    reason:
      'a permanent scoped modifier (\'+1 to weapon attack rolls\'); the grammar has no clock-less modifier rule until Phase 2 (row 2.1), when this entry retires',
    className: 'essentials-fighter',
    names: ['weapon talent'],
    label: 'Weapon Talent',
    build: () => ({
      modifiers: [attackMod('Weapon Talent', 1, { kind: 'keyword', any: ['weapon'] })],
    }),
  },

  // ═══ PALADIN ═══════════════════════════════════════════════════════════
  {
    // Divine Challenge (PHB Paladin, power dc0e987f) — Minor Action,
    // At-Will, Divine/Radiant, Close burst 5:
    //   "You mark the target. The mark lasts until you use this power again.
    //    The mark also ends at the end of your turn if you didn't engage the
    //    target, meaning you neither attacked it during your turn nor are
    //    adjacent to it at the end of your turn. Until the mark ends, the
    //    target takes radiant damage the first time each round when it
    //    targets any of your allies with an attack power that doesn't
    //    include you as a target. The damage equals 3 + your Charisma
    //    modifier. Level 11: 6 + … Level 21: 9 + …"
    //   Special: "You can use this power only once per turn."
    // The minor-action power itself is a compendium power the sheet
    // compiles; this definition supplies the punishment + the engage rule.
    key: 'divineChallenge',
    reason:
      'the punishment is keyed to the mark\'s feature (markFeature) with a once-per-round budget, and the engagement rule is the divineChallengeEngage engine flag',
    className: 'paladin',
    names: ['divine challenge'],
    label: 'Divine Challenge',
    notes:
      'The engagement rule (mark ends at the end of the paladin\'s turn unless it '
      + 'attacked the target or ends adjacent) is the `divineChallengeEngage` flag, '
      + 'checked in the endOfTurn pipeline against history.engagedMarkedThisTurn.',
    build: (ctx) => {
      const dmg = byTier(ctx.level, 3, 6, 9) + abilityMod(ctx, 'cha');
      return {
        triggers: [
          markedAttacksOther(
            'Divine Challenge — radiant punishment',
            'divineChallenge',
            'none',
            {
              effects: [{
                kind: 'damage',
                damage: { dice: String(dmg), type: ['radiant'], auto: true },
                who: 'triggering',
              }],
            },
            // Appendix D #12: only a mark that carries THIS feature punishes, so a
            // paladin holding both a challenge and a sanction never double-punishes.
            // SC2 (schema 17): "targets any of your allies with an attack power that doesn't include you" — the attack
            // must include one of the paladin's allies; one aimed at nobody of the paladin's side is not punished.
            { oncePerRound: true, markFeature: 'divineChallenge', targetsIncludeAlly: true },
          ),
        ],
        features: ['divineChallengeEngage'],
        automated: [
          'Divine Challenge: the punishment lands the first time each round the marked enemy attacks one of your allies '
          + 'with an attack that does not include you (SC2: an attack at nobody of your side is not punished).',
        ],
      };
    },
  },
  {
    // Divine Sanction (Divine Power p.82, glossary c2bfa9ce/…):
    //   "Being subject to it means the target is marked by you for a
    //    duration specified in the description of the power or feat. …
    //    Until the mark ends, the target takes radiant damage equal to
    //    3 + your Charisma modifier the first time each round it makes an
    //    attack that doesn't include you as a target. The damage increases
    //    to 6 + … at 11th level and 9 + … at 21st level."
    key: 'divineSanction',
    reason:
      'the punishment is keyed to a mark feature that other powers and feats apply; no sentence of its own carries the mark',
    className: 'paladin',
    names: ['divine sanction'],
    label: 'Divine Sanction',
    notes: 'Divine sanction is applied BY paladin powers/feats; this definition only carries the punishment.',
    build: (ctx) => {
      const dmg = byTier(ctx.level, 3, 6, 9) + abilityMod(ctx, 'cha');
      return {
        triggers: [
          markedAttacksOther(
            'Divine Sanction — radiant punishment',
            'divineSanction',
            'none',
            {
              effects: [{
                kind: 'damage',
                damage: { dice: String(dmg), type: ['radiant'], auto: true },
                who: 'triggering',
              }],
            },
            // Its own mark only (Appendix D #12): a paladin who challenges one enemy
            // and sanctions another punishes each with exactly one of these triggers.
            { oncePerRound: true, markFeature: 'divineSanction' },
          ),
        ],
      };
    },
  },

  {
    // Draconic Challenge (Divine Power, dragonborn paladin feat):
    //   "When you use your dragon breath racial power, you subject each enemy targeted by that power to your
    //    divine sanction. This divine sanction lasts until the start of your next turn."
    // 0.8.311 (zuDbocvw6fdwg1JKzqOG): the grammar noted both sentences and no sanction ever landed.
    // `usedPower` fires when the use begins with the whole target list on the payload; the sanction is the
    // divineSanction mark (its punishment is the entry above), on every enemy the breath targeted, until the
    // start of the paladin's next turn.
    key: 'draconicChallenge',
    reason:
      '"each enemy targeted by that power" is the triggering use\'s target list, a subject the feature grammar has no word for',
    className: 'paladin',
    names: ['draconic challenge'],
    label: 'Draconic Challenge',
    notes: 'The sanction lands on the breath\'s targets (allies never); the mark itself is the Divine Sanction entry\'s.',
    build: () => ({
      triggers: [{
        when: 'usedPower', who: 'self',
        filter: { powerName: ['dragon breath'] },
        then: { effects: [{ kind: 'mark', duration: 'sont', feature: 'divineSanction', who: 'eachTargetEnemy' }] },
        actionCost: 'none', auto: true,
        label: 'Draconic Challenge — divine sanction', feature: 'draconicChallenge',
      }],
    }),
  },

  // ═══ DRUID ═════════════════════════════════════════════════════════════
  {
    // Circle of Shelter (Heroes of the Feywild Protector druid, class feature):
    //   "Primal Predator: While you are not wearing heavy armor, you gain a +1 bonus to your speed.
    //    Unhindering Growth: Your allies ignore the difficult terrain created by your nature's growth."
    // 0.8.311 (xNjnn2zC9g7ZYRzQBYTX): both halves were notes; allies paid double for every square of
    // the druid's own Nature's Growth. The speed bonus is the builder's (it is on the sheet's speed already);
    // the terrain exemption is a standing feature the zone reads when Nature's Growth is placed.
    key: 'circleOfShelter',
    reason:
      '"your allies ignore the difficult terrain created by your nature\'s growth" is a property of a zone another card creates; no sentence on this feature can reach that zone',
    className: 'druid',
    names: ['circle of shelter'],
    label: 'Circle of Shelter',
    notes: 'Unhindering Growth is automated (Nature\'s Growth is difficult terrain for enemies only); Primal Predator\'s +1 speed is the builder\'s stamp.',
    build: () => ({
      features: ['unhinderingGrowth'],
      automated: ['Unhindering Growth: Your allies ignore the difficult terrain created by your nature\'s growth'],
    }),
  },

  // ═══ SWORDMAGE ═════════════════════════════════════════════════════════
  {
    // Swordmage Warding (FRPG/PHB3 Swordmage, class feature ID_FMP_CLASS_FEATURE_629):
    //   "While you are conscious and wielding either a light blade or a heavy blade, you maintain a field of magical
    //    force around you. This field provides a +1 bonus to AC, or a +3 bonus if you are wielding a blade in one hand
    //    and have your other hand free (not carrying a shield, an off-hand weapon, a two-handed weapon, or anything else)."
    // Rules: "Swordmage Warding" +1 and +3 (not-wearing SLOT:off hand), and AC += Swordmage Warding while wearing a light
    // or heavy blade — the builder settles +1 or +3 at save and the seat's AC IS that stamp.
    // 0.8.330 (four seated swordmages): read as a standing modifier, the second sentence compiled to a +1 AC switch the
    // seat could turn on over the stamped AC (and the first sentence was a note); the bonus is the stamp's. What the
    // stamp cannot do is drop the field while the swordmage is unconscious — that stays a note (unless Immortal Warding).
    key: 'swordmageWarding',
    reason: 'the AC bonus is the builder\'s stamp (its wield rules pick +1 or +3 at save); the grammar reads the "+1 …, or +3 if …" pair as a +1 switch over the stamped AC',
    className: 'swordmage',
    names: ['swordmage warding'],
    restrictTo: ['swordmage'],
    label: 'Swordmage Warding',
    notes: 'The field ending while you are unconscious is not modelled: the delve keeps the saved AC.',
    build: (ctx) => {
      const immortal = (ctx.featNames ?? []).includes('immortal warding');
      return {
        automated: [
          'Swordmage Warding: the saved AC carries the field — +1, or +3 with a blade in one hand and the other hand free (the builder settles which when the character is saved)',
          ...(immortal ? ['Immortal Warding: the field stays while you are unconscious, as the saved AC does'] : []),
        ],
        ...(immortal ? {} : { notAutomated: ['Swordmage Warding ends while you are unconscious: the delve keeps the saved AC (with the field) on an unconscious swordmage'] }),
      };
    },
  },
  {
    // Aegis of Shielding (PHB3/FRPG Swordmage, power) — Minor, At-Will:
    //   "If your marked target makes an attack that doesn't include you as a
    //    target, it takes a –2 penalty to attack rolls. If that attack hits
    //    and the marked target is within 10 squares of you, you can use an
    //    immediate interrupt to reduce the damage dealt by that attack to
    //    any one creature by an amount equal to 5 + your Constitution
    //    modifier. At 11th level, reduce the damage dealt by 10 + …
    //    At 21st level, … 15 + …"
    key: 'aegisOfShielding',
    reason:
      'damage reduction on an ally\'s hit is an interrupt payload (then.reduceDamage) the effect grammar cannot produce, and the range is measured to the marked target',
    className: 'swordmage',
    names: ['aegis of shielding'],
    label: 'Aegis of Shielding',
    notes: 'The marking half is the compiled minor-action power; the mark carries feature "aegisShielding".',
    build: (ctx) => ({
      triggers: [{
        when: 'allyHit',
        who: 'ally',
        filter: { onlyIfMarkedByMe: true, onlyIfNotIncludingMe: true, range: 10, markFeature: 'aegisShielding' },
        then: { reduceDamage: byTier(ctx.level, 5, 10, 15) + abilityMod(ctx, 'con') },
        actionCost: 'immediateInterrupt',
        auto: true,
        label: 'Aegis of Shielding — reduce damage',
        feature: 'aegisShielding',
      }],
      notAutomated: [
        'Aegis of Shielding: RAW protects "any one creature" hit by the attack — the swordmage picks; '
        + 'the trigger always shields the triggering ally.',
        'Aegis of Shielding: the 10 squares are measured to the MARKED TARGET, which is RAW — this trigger '
        + 'leaves TriggerDef.filter.rangeTo unset, and an allyHit range with no rangeTo measures to the '
        + 'attacker (0.8.314). The older note here claimed it measured to the ally; it never did.',
      ],
    }),
  },
  {
    // Aegis of Assault (PHB3/FRPG Swordmage, power):
    //   "If that attack hits and the marked target is within 10 squares of
    //    you, you can use an immediate reaction to teleport to a square
    //    adjacent to the target and make a melee basic attack against it.
    //    If no unoccupied space exists adjacent to the target, you can't use
    //    this immediate reaction."
    key: 'aegisOfAssault',
    reason:
      'a teleport to a named destination followed by a basic attack inside one reaction, in that order; the grammar has no sequencing rule',
    className: 'swordmage',
    names: ['aegis of assault'],
    label: 'Aegis of Assault',
    notes:
      'Order of resolution: effects first (the teleport), THEN usePower (the melee basic '
      + 'attack) — the swordmage must arrive adjacent before swinging.',
    build: () => ({
      triggers: [
        markedAttacksOther(
          'Aegis of Assault — teleport + melee basic attack',
          'aegisAssault',
          'immediateReaction',
          {
            // Appendix D #16: the destination is named, not guessed.
            effects: [{ kind: 'teleport', squares: 10, who: 'self', destination: 'adjacentToTarget' }],
            usePower: '$mba',
          },
          // Appendix D #15: "If that attack HITS and the marked target is within 10 squares of you".
          { range: 10, onlyOnHit: true, markFeature: 'aegisAssault' },
        ),
      ],
      notAutomated: [
        'Aegis of Assault: RAW forbids the reaction outright when no unoccupied space is adjacent to '
        + 'the target; the engine spends the immediate action and reports the failed teleport instead.',
      ],
    }),
  },
  {
    // Aegis of Ensnarement (Arcane Power / PHB3 Swordmage, power):
    //   "If a target marked by this power is within 10 squares of you when
    //    it hits with an attack that does not include you as a target, you
    //    can use an immediate reaction after the target's entire attack is
    //    resolved to teleport the target to any space adjacent to you. In
    //    addition, the target grants combat advantage to all creatures until
    //    the end of your next turn."
    key: 'aegisOfEnsnarement',
    reason:
      'the triggering enemy teleports to a square adjacent to the swordmage (destination adjacentToSelf) plus a scoped combat-advantage grant; the destination word is not in the grammar',
    className: 'swordmage',
    names: ['aegis of ensnarement'],
    label: 'Aegis of Ensnarement',
    build: () => ({
      triggers: [
        markedAttacksOther(
          'Aegis of Ensnarement — teleport the attacker to you',
          'aegisEnsnarement',
          'immediateReaction',
          {
            effects: [
              // The ENEMY teleports: `who: 'target'` + `adjacentToSelf` puts it next to the swordmage.
              { kind: 'teleport', squares: 10, who: 'target', destination: 'adjacentToSelf' },
              { kind: 'grantCA', duration: 'eont', who: 'target' },
            ],
          },
          { range: 10, onlyOnHit: true, markFeature: 'aegisEnsnarement' },
        ),
      ],
      notAutomated: [
        'Aegis of Ensnarement: RAW the whole reaction is illegal when no space is free adjacent to the '
        + 'swordmage, so the target would not grant combat advantage either; the engine reports the '
        + 'failed teleport and still applies the combat advantage.',
      ],
    }),
  },

  // ═══ WARDEN ════════════════════════════════════════════════════════════
  {
    // Nature's Wrath (PHB2 Warden, class-feature):
    //   "On your turn, you can mark each adjacent enemy as a free action
    //    until the end of your next turn."
    key: 'naturesWrath',
    reason:
      '\'on your turn, as a free action\' is an any-time action the engine schedules at the end of the turn, after the seat has moved; the grammar has no free-action-any-time rule',
    className: 'warden',
    names: ["nature's wrath", 'natures wrath'],
    label: "Nature's Wrath",
    // 0.8.311 (DOMbaf59DgI0c8wr2kxG): the mark fired at the START of the turn, before the warden had
    // moved, so the enemies it walked up to were never marked. The mark lasts until the end of the warden's NEXT
    // turn either way, so marking at the END of the turn — once the seat has finished moving — covers every enemy
    // turn the start-of-turn mark covered, plus the ones it missed.
    // 0.8.312 (schema 75): the printed any-time free action is a BUTTON too — a free-action feature card the seat
    // can press at any point of its own turn (`ownTurnOnly`; a free action is otherwise legal off-turn), marking
    // every enemy adjacent to the warden as it stands. The end-of-turn mark stays as the safety net: a seat that
    // never presses still marks what it ends its turn beside, and a re-mark only refreshes the same clock.
    notes: 'RAW may be used at any point on the warden\'s turn: a free-action card on the bar (own turn only), and the end of the turn marks whatever is adjacent then.',
    build: () => ({
      powers: [{
        id: 'cf-natures-wrath',
        name: "Nature's Wrath",
        action: 'free',
        usage: { kind: 'atWill' },
        keywords: ['primal'],
        kind: 'feature',
        area: { kind: 'personal' },
        targets: { count: 'one', filter: 'self', text: 'Personal' },
        hit: [],
        miss: [],
        effect: [{ kind: 'mark', duration: 'eont', feature: 'naturesWrath', who: 'eachAdjacentEnemy' }],
        className: 'warden',
        ownTurnOnly: true,
        special: 'On your turn, as a free action: mark each enemy adjacent to you until the end of your next turn. Enemies still adjacent at the end of your turn are marked either way.',
      }],
      triggers: [{
        when: 'endOfTurn',
        who: 'self',
        then: { effects: [{ kind: 'mark', duration: 'eont', feature: 'naturesWrath', who: 'eachAdjacentEnemy' }] },
        actionCost: 'free',
        auto: true,
        label: "Nature's Wrath — mark each adjacent enemy",
        feature: 'naturesWrath',
      }],
    }),
  },
  {
    // Warden's Fury (PHB2 Warden, power) — Immediate Interrupt, At-Will,
    // Primal/Weapon, Melee weapon:
    //   Trigger: "An enemy marked by you makes an attack that does not
    //   include you as a target"  Target: "The triggering enemy"
    //   Attack: "Strength vs. Fortitude"
    //   Hit: "1[W] + Strength modifier damage, and the target grants combat
    //   advantage to you and your allies until the end of your next turn.
    //   Level 21: 2[W] + Strength modifier damage."
    key: 'wardensFury',
    reason:
      'an at-will interrupt ATTACK against the marked enemy that attacked; the compiled PowerDef rides on the mark-punishment trigger, which no sentence can express',
    className: 'warden',
    names: ["warden's fury", 'wardens fury'],
    label: "Warden's Fury",
    notes: 'attack.bonus is 0 here — the compiler resolves the real workup from the wielded weapon.',
    build: (ctx) => {
      const power: PowerDef = {
        id: 'cf-wardens-fury',
        name: "Warden's Fury",
        action: 'immediateInterrupt',
        usage: { kind: 'atWill' },
        keywords: ['primal', 'weapon'],
        kind: 'attack',
        area: { kind: 'melee', reach: 1, weapon: true },
        targets: { count: 'one', filter: 'enemy', text: 'The triggering enemy' },
        attack: { vs: 'fort', bonus: 0, kind: 'melee', weapon: true },
        hit: [
          { kind: 'damage', damage: { weaponDice: ctx.level >= 21 ? 2 : 1, ability: 'str', type: [] } },
          // "grants combat advantage to YOU AND YOUR ALLIES" — scoped to the warden's side.
          { kind: 'grantCA', duration: 'eont', who: 'target', to: 'ownerSide' },
        ],
        miss: [],
        effect: [],
        className: 'warden',
        text: {
          trigger: 'An enemy marked by you makes an attack that does not include you as a target',
          hit: '1[W] + Strength modifier damage, and the target grants combat advantage to you and your allies until the end of your next turn.',
        },
      };
      return {
        triggers: [
          // No markFeature filter: RAW punishes ANY enemy the warden has marked
          // (Nature's Wrath or a warden power), unlike the paladin's two marks.
          markedAttacksOther("Warden's Fury", 'wardensFury', 'immediateInterrupt', { power }),
        ],
      };
    },
  },
  {
    // Warden's Grasp (PHB2 Warden, power) — Immediate Reaction, At-Will,
    // Primal, Close burst 5:
    //   Trigger: "An enemy marked by you that is within 5 squares of you
    //   makes an attack that does not include you as a target"
    //   Effect: "You slide the target 1 square. The target is slowed and
    //   cannot shift until the end of its turn."
    key: 'wardensGrasp',
    reason:
      'a reaction keyed to a marked enemy within 5 with two \'until the end of its turn\' riders on the triggering enemy; the who-grammar has no \'triggering enemy\' subject',
    className: 'warden',
    names: ["warden's grasp", 'wardens grasp'],
    label: "Warden's Grasp",
    build: () => ({
      triggers: [
        markedAttacksOther(
          "Warden's Grasp — slide and slow",
          'wardensGrasp',
          'immediateReaction',
          {
            effects: [
              { kind: 'forcedMove', move: 'slide', squares: 1, who: 'triggering' },
              // "slowed AND cannot shift until the end of its turn" — the reaction lands
              // during the marked enemy's own turn, so `thisTurn` is that end.
              { kind: 'condition', condition: 'slowed', duration: 'thisTurn', who: 'triggering' },
              { kind: 'condition', condition: 'cannotShift', duration: 'thisTurn', who: 'triggering' },
            ],
          },
          { range: 5 },
        ),
      ],
    }),
  },

  // ═══ BATTLEMIND ════════════════════════════════════════════════════════
  {
    // Mind Spike (PHB3 Battlemind, power) — Immediate Reaction, At-Will,
    // Force/Psionic/Psychic, Melee 1:
    //   Trigger: "An adjacent enemy marked by you deals damage to your ally
    //   with an attack that doesn't include you as a target"
    //   Effect: "The target takes force and psychic damage equal to the
    //   damage that its attack dealt to your ally."
    key: 'mindSpike',
    reason:
      'echoDamage (damage equal to what the triggering attack dealt) reads the reaction payload; the damage grammar has no \'equal to the damage dealt\' form',
    className: 'battlemind',
    names: ['mind spike'],
    restrictTo: ['battlemind'],
    label: 'Mind Spike',
    notes:
      'Appendix D #11: `echoDamage` reads the damage the triggering attack dealt off the allyHit '
      + 'REACTION payload, so the trigger must be `allyHit` (markedEnemyAttacksOther carries no '
      + 'damage figure). For allyHit the effect\'s `who: \'target\'` is the ATTACKER (the marked '
      + 'enemy) and `who: \'triggering\'` is the ally — the spike goes to the attacker.',
    build: () => ({
      triggers: [{
        when: 'allyHit',
        who: 'ally',
        filter: { onlyIfMarkedByMe: true, onlyIfNotIncludingMe: true, adjacent: true },
        then: {
          effects: [{ kind: 'echoDamage', of: 'triggeringAttack', type: ['force', 'psychic'], who: 'target' }],
        },
        actionCost: 'immediateReaction',
        auto: true,
        label: 'Mind Spike',
        feature: 'mindSpike',
      }],
      notAutomated: [
        'Mind Spike: RAW requires the marked enemy to be ADJACENT to the battlemind (Melee 1); on an '
      ],
    }),
  },
  {
    // Blurred Step (PHB3 Battlemind, power) — Free Action, At-Will, Psionic,
    // Personal:
    //   Trigger: "An adjacent enemy marked by you shifts"
    //   Effect: "You shift 1 square."   Special: "only once per turn"
    //
    // 0.8.354 (FNoUBLfWSS3xl4K5JSCw — "Blurred Step didn't activate from Common Bandit's shift"; and the item
    // 0.8.353 left open, "Blurred Step isn't offered as a choice and its square isn't yours to pick"): the trigger was
    // the engine's BEFORE-the-step event (`markedEnemyShifts`, the pass a fighter's interrupt needs), fired while the
    // bandit still stood on the square it was leaving — a moment that cannot wait for a seat, and in which that square
    // is not free. In the reported run (V6WxFSus, #767) Battlebrain stood at (16,26) in a passage one square wide, the bandit
    // shifted (17,26)→(18,26), the only square beside the bandit's new one was the one it had just left, and the engine
    // "left Battlebrain where it stands". A free action that is not an interrupt follows its trigger (RC p.195): it
    // answers the FINISHED shift (`moved`, shift mode, "adjacent" judged from the square the shift began on — the event
    // the monster compiler already gives a reaction to a shift). The seat is asked (use it or not, once per turn) and
    // picks the square; with nobody to ask, the engine follows the mark.
    key: 'blurredStep',
    reason:
      'a free shift when an adjacent marked enemy shifts, once per turn; the marked-enemy-shifts event has no trigger sentence in the grammar',
    className: 'battlemind',
    names: ['blurred step'],
    label: 'Blurred Step',
    build: () => ({
      triggers: [{
        when: 'moved',
        who: 'enemy',
        filter: { moveMode: ['shift'], adjacent: true, onlyIfMarkedByMe: true, oncePerTurn: true },
        then: { effects: [{ kind: 'shift', squares: 1, who: 'self' }] },
        actionCost: 'free',
        label: 'Blurred Step — shift 1',
        feature: 'blurredStep',
      }],
    }),
  },

  // ═══ ESSENTIALS DEFENDERS (Knight / Cavalier / Blackguard) ═════════════
  {
    // Defender Aura (HotFL, power 12660, Fighter/Paladin Utility) — Minor,
    // At-Will, Aura:
    //   "You activate an aura 1 that lasts until you end it as a minor
    //    action or until you fall unconscious. While in the aura, any enemy
    //    takes a -2 penalty to attack rolls when it makes an attack that
    //    does not include among its targets either you or an ally of yours
    //    who has this aura active. Marked enemies are not subject to this
    //    aura."
    key: 'defenderAura',
    reason:
      'an aura whose two exemptions (attacks that include the owner or an allied aura holder; marked enemies) are aura data, not effects the grammar emits',
    className: 'essentials-knight',
    names: ['defender aura'],
    label: 'Defender Aura',
    notes:
      'Appendix D #20: both exemptions are the aura\'s own data — `unlessTargets: \'auraOwner\'` '
      + '(an attack that includes the knight, or any ally whose aura carries the same LABEL, is '
      + 'unpenalised) and `exemptIfMarked` (a marked enemy ignores the aura). The `defenderAura` '
      + 'flag is now informational (client labelling); the engine reads the aura.',
    build: () => ({
      auras: [{
        id: 'aura-defender',
        label: 'Defender Aura',
        radius: 1,
        effects: { attackPenalty: -2, filter: 'enemy', unlessTargets: 'auraOwner', exemptIfMarked: true },
        activeWhile: 'always',
        text: 'While in the aura, any enemy takes a -2 penalty to attack rolls when it makes an attack that does not include among its targets either you or an ally of yours who has this aura active. Marked enemies are not subject to this aura.',
      }],
      features: ['defenderAura'],
      notAutomated: [
        'Defender Aura: RAW it is switched on and off with a minor action; the aura here is always on.',
      ],
    }),
  },
  {
    // Power Strike (HotFL, power 12668, Fighter/Ranger Attack) — No Action,
    // Encounter, Martial/Weapon:
    //   Trigger: "You hit an enemy with a melee basic attack using a weapon."
    //   Target: "The enemy you hit"
    //   Effect: "The target takes 1[W] extra damage from the triggering
    //   attack. Level 17: 2[W] extra damage. Level 27: 3[W] extra damage."
    key: 'powerStrike',
    reason:
      'a free-action extra-damage trigger that must be OFFERED (auto: false) with an encounter budget; the grammar has no player-choice trigger until Phase 1\'s attackHit stage',
    className: 'essentials-knight',
    names: ['power strike'],
    label: 'Power Strike',
    notes:
      'The Knight/Slayer gain additional uses of power strike as they level through their "Improved Power Strike" '
      + 'features (0.8.330: read from each of those features\' own sentence as a trigger rewrite, one use each).',
    build: (ctx) => ({
      triggers: [{
        when: 'hit',
        // Appendix D #13: "a melee BASIC attack using a weapon" — `basic: 'melee'` is
        // matched against PowerDef.basic, so Cleave and Tide of Iron no longer qualify.
        filter: { attackKind: ['melee'], weaponOnly: true, basic: 'melee', oncePerEncounter: true },
        then: { extraDamage: { weaponDice: ctx.level >= 27 ? 3 : ctx.level >= 17 ? 2 : 1 } },
        actionCost: 'free',
        auto: false,
        label: 'Power Strike',
        feature: 'powerStrike',
      }],
      features: ['powerStrike'],
      // 0.8.330 (hero_not_automated): the extra uses are the sheet's "Improved Power Strike" / "Enhanced Power Strike"
      // features ("You gain one more use of power strike per encounter, but you can still use it only once per
      // turn"), read as trigger rewrites (`triggerRewritesFrom` → `usesPerEncounter`, `oncePerAnyTurn`).
    }),
  },
  {
    // Blood Is Life (HoS Vampire, class feature 3612):
    //   "Once during a short rest, an ally adjacent to you can willingly lose one healing surge to allow you to regain
    //    hit points equal to your bloodied value. … If you end a short rest with more healing surges than your usual
    //    number of healing surges for the day, you lose any healing surges beyond that number but regain all your hit
    //    points."
    // 0.8.325 (Gt4Cjwz1G5IBGKistBng): the second sentence says a vampire can HOLD more surges than its daily
    // number (Blood Drinker's "you gain a healing surge" is how), which the engine's `gainSurge` capped at the day's
    // total — and the rest never trimmed the excess nor gave the hit points back. `bloodIsLife` lets a gained surge
    // exceed the number, and the short rest's end trims it and restores every hit point (`shortRest`).
    key: 'bloodIsLife',
    reason: 'a rest-boundary rule over the surge count (excess surges held, then traded for full hit points at a short rest) — the grammar reads rest sentences as out-of-combat residue',
    className: 'vampire',
    names: ['blood is life'],
    restrictTo: ['vampire'],
    label: 'Blood Is Life',
    notes: 'The ally who willingly loses a surge during a short rest is asked at the end of the delve short rest (engine/bloodIsLife.ts, 0.8.351).',
    build: () => ({
      features: ['bloodIsLife'],
      automated: [
        'Blood Is Life: healing surges gained beyond the daily number are kept until a short rest ends; then the excess is lost and every hit point comes back.',
        // 0.8.351 (O-TRAITS): the ally's willing surge — at the end of the delve's short rest a brain-run ally gives it and a
        // player's ally is asked in a window to its own seat (no answer is no); the vampire regains its bloodied value.
        'Once during a short rest, an ally adjacent to you can willingly lose one healing surge to allow you to regain hit points equal to your bloodied value',
      ],
    }),
  },

  // ═══ DESIGNATIONS ══════════════════════════════════════════════════════
  {
    // Hunter's Quarry (PHB Ranger, power 5e0b6ec6) — Minor Action, At-Will:
    //   "You can designate the nearest enemy to you that you can see as your
    //    quarry. Once per round, when you hit your quarry with an attack,
    //    the attack deals extra damage based on your level. If you can make
    //    multiple attacks in a round, you decide which attack to apply the
    //    extra damage to after all the attacks are rolled. If you have dealt
    //    Hunter's Quarry damage since the start of your turn, you cannot
    //    deal it again until the start of your next turn. … 1st–10th +1d6,
    //    11th–20th +2d6, 21st–30th +3d6."
    key: 'huntersQuarry',
    reason:
      'designation dice ride the first qualifying hit of the round through the quarry engine flag; the grammar names designations only through FEATURE_EFFECTS',
    className: 'ranger',
    names: ["hunter's quarry", 'hunters quarry'],
    label: "Hunter's Quarry",
    notes:
      'The engine checks target.designations.quarryOf === owner when the hit trigger fires '
      + '(TriggerDef.filter carries no predicate).',
    build: (ctx) => ({
      powers: [{
        id: 'cf-hunters-quarry',
        name: "Hunter's Quarry",
        action: 'minor',
        usage: { kind: 'atWill' },
        keywords: [],
        kind: 'feature',
        area: { kind: 'ranged', range: 100 },
        targets: { count: 'one', filter: 'enemy', nearestVisible: true, text: 'the nearest enemy to you that you can see' },
        hit: [],
        miss: [],
        effect: [{ kind: 'designate', which: 'quarry', who: 'target' }],
        className: 'ranger',
        special: 'You can designate one enemy as your quarry at a time. The quarry lasts until the end of the encounter, until the quarry is defeated, or until you designate a different target. The extra dice land on your first hit against the quarry each turn; use this power again to move the quarry.',
      }],
      triggers: [{
        when: 'hit',
        // SC1 (schema 16): `oncePerTurn` is the OWNER'S turn-to-turn window in this engine (the key clears at the
        // owner's turn start) — PHB: "If you have dealt Hunter's Quarry damage since the start of your turn, you
        // cannot deal it again until the start of your next turn." `oncePerRound` had let an opportunity attack in
        // the next round, before the ranger's turn, carry a second set of dice.
        filter: { oncePerTurn: true },
        // The printed dice. SC2 read Lethal Hunter's d8 upgrade here by FEAT NAME; pass69 replaced that with the
        // generic reader — `triggerRewritesFrom` takes the upgrade out of the feat's own printed sentence and
        // `applyTriggerRewrites` lands it on whichever trigger the sentence named, so any feat that rewrites any
        // class trigger's dice works, not the one pair this entry knew about.
        then: { extraDamage: { dice: '1d6', perTier: true } },
        actionCost: 'none',
        auto: true,
        label: "Hunter's Quarry damage",
        feature: 'quarry',
      }],
      features: ['quarry'],
      automated: [
        "Hunter's Quarry: the dice land on your first hit against the quarry each turn (from the start of your "
        + 'turn to the start of your next); use the Quarry power again to move it. PHB lets you pick which of '
        + "several hits carries the dice after they are rolled — Joe's ask, decided as the first hit (SC1).",
      ],
    }),
  },
  {
    // Warlock's Curse (PHB Warlock, power) — Minor Action, At-Will:
    //   "Once per turn as a minor action, you can place a Warlock's Curse on
    //    the enemy nearest to you that you can see. … If you hit a cursed
    //    enemy with an attack, you deal extra damage. You decide whether to
    //    apply the extra damage after making the damage roll. You can deal
    //    this extra damage only once per turn. … 1st–10th +1d6, 11th–20th
    //    +2d6, 21st–30th +3d6."
    key: 'warlocksCurse',
    reason:
      'designation dice ride the first qualifying hit of the turn through the curse engine flag; the grammar names designations only through FEATURE_EFFECTS',
    className: 'warlock',
    names: ["warlock's curse", 'warlocks curse'],
    label: "Warlock's Curse",
    build: (ctx) => ({
      powers: [{
        id: 'cf-warlocks-curse',
        name: "Warlock's Curse",
        action: 'minor',
        usage: { kind: 'atWill' },
        keywords: [],
        kind: 'feature',
        area: { kind: 'ranged', range: 100 },
        targets: { count: 'one', filter: 'enemy', nearestVisible: true, text: 'the enemy nearest to you that you can see' },
        hit: [],
        miss: [],
        effect: [{ kind: 'designate', which: 'curse', who: 'target' }],
        className: 'warlock',
        special: "Once per turn. You can't curse a creature already affected by a Warlock's Curse. Curses last until the end of the encounter or until the cursed enemy is defeated.",
      }],
      triggers: [{
        when: 'hit',
        filter: { oncePerTurn: true },
        then: { extraDamage: { dice: '1d6', perTier: true } },
        actionCost: 'none',
        auto: true,
        label: "Warlock's Curse damage",
        feature: 'curse',
      }],
      features: ['curse'],
      automated: [
        "Warlock's Curse: the dice land on your first hit against a cursed enemy each turn (any creature's "
        + 'turn — an opportunity attack carries them too). PHB lets you decide after the damage roll; decided as '
        + 'the first hit, the same shape as Hunter\'s Quarry (S4, SC1).',
      ],
    }),
  },
  {
    // Oath of Enmity (PHB2 Avenger, power 3069) — Minor Action, Encounter
    // (Special), Divine, Close burst 10:
    //   "When you make a melee attack against the target and the target is
    //    the only enemy adjacent to you, you make two attack rolls and use
    //    either result. This effect lasts until the end of the encounter or
    //    until the target drops to 0 hit points, at which point you regain
    //    the use of this power."
    key: 'oathOfEnmity',
    reason:
      'roll-twice against the oath target while it is the only adjacent enemy is the oathReroll engine flag; the grammar has no roll-twice rule',
    className: 'avenger',
    names: ['oath of enmity'],
    label: 'Oath of Enmity',
    notes: 'The reroll itself is the `oathReroll` engine flag (two d20s, keep either).',
    build: () => ({
      powers: [{
        id: 'cf-oath-of-enmity',
        name: 'Oath of Enmity',
        action: 'minor',
        usage: { kind: 'encounter' },
        keywords: ['divine'],
        kind: 'feature',
        area: { kind: 'closeBurst', size: 10 },
        targets: { count: 'one', filter: 'enemy', text: 'One enemy you can see in burst' },
        hit: [],
        miss: [],
        // Lane E1 (PrcVm57Y): the refund on the target's drop is the drop trigger the sheet card compiles to.
        effect: [{ kind: 'designate', which: 'oath', who: 'target' }, regainOnDropGrant('Oath of Enmity')],
        className: 'avenger',
        special: 'You regain the use of this power when the oath target drops to 0 hit points.',
      }],
      features: ['oathReroll'],
      notAutomated: [
        'Oath of Enmity: the reroll applies only to MELEE attacks while the oath target is the '
        + 'only enemy adjacent to you, never stacks with another roll-twice effect, and is '
        + 'cancelled by roll-twice-take-lower — all of that lives behind the oathReroll flag.',
      ],
    }),
  },
  {
    // Sneak Attack (PHB Rogue, class-feature): "Once per turn, if you have
    // combat advantage and hit with a light blade, hand crossbow, shortbow, or
    // sling, deal extra damage." Dice grants: +2 at 1st, +1 at 11th,
    // +2 at 21st → 2d6 / 3d6 / 5d6. The named ranged weapons are exact
    // identities; shuriken qualifies through its retained Light Blade group.
    key: 'sneakAttack',
    reason:
      'once per active turn, with combat advantage, with exact source weapon groups or names (requiresCA + weaponGroups/weaponName); that filter set has no sentence form',
    className: 'rogue',
    names: ['sneak attack'],
    label: 'Sneak Attack',
    notes:
      'Retained source limits damage to once per active turn; the Sneak receipt refreshes at each turn start. '
      + 'Eligible attacks use a light blade or sling group, or the exact Hand Crossbow or Shortbow identity; Treetop Sniper adds the Bow group.',
    build: (ctx) => ({
      triggers: [{
        when: 'hit',
        filter: {
          requiresCA: true,
          weaponOnly: true,
          weaponGroups: ['light blade', 'sling', ...(ctx.featNames?.includes('treetop sniper') ? ['bow'] : [])],
          weaponName: ['hand crossbow', 'shortbow'],
          oncePerTurn: true,
        },
        then: { extraDamage: { dice: ctx.level >= 21 ? '5d6' : ctx.level >= 11 ? '3d6' : '2d6' } },
        actionCost: 'none',
        // 0.8.330 (WsWmnyiuDTrt46rdx9X6 — "sneak attack should be an optional add-on for rogues (like flurry
        // for monks) rather than automatic in case of minor actions, multi-target attacks, and AP attacks"): the
        // feature reads "you CAN deal extra damage", and "only once per turn" — a seat may hold it for a later hit
        // (the first hit of a two-target card, a minor-action jab before the action point's big swing). A seat is
        // OFFERED it on the hit, the way the monk's flurries have been since 0.8.311: use it now, or hold it; a lapsed
        // window uses it, and so does a hit made inside another action that cannot wait (`fireTriggers`). The brain
        // and a table with automatic reactions take it on the first qualifying hit, as before. Declining leaves the
        // turn's receipt unspent, so a later hit this turn is offered it again.
        auto: false,
        offer: true,
        offerDefault: 'use',
        offerDeclineLabel: 'Save it for a later hit',
        label: 'Sneak Attack',
        feature: 'sneakAttack',
      }],
      features: ['sneakAttack'],
    }),
  },
  {
    // Assassin's Shroud (Dragon 379 Assassin, power) — Free Action, At-Will,
    // Shadow, Close burst 10:
    //   "You subject the target to your shroud. If any of your shrouds are
    //    already on the target, you subject it to an additional shroud, up to
    //    a maximum of four. … Before you make an attack roll against the
    //    target, you choose to invoke either all your shrouds on it or none
    //    of them. If you invoke your shrouds, the attack deals 1d6 damage per
    //    shroud, minus one shroud if the attack misses, and all your shrouds
    //    then vanish from the target. This damage roll never benefits from
    //    bonuses to damage rolls… Level 11: 1d6 + 3 damage per shroud.
    //    Level 21: 1d6 + 6 damage per shroud."
    //   Special: "only on your turn and only once per turn."
    key: 'assassinsShroud',
    reason:
      'shroud stacks invoked all-or-nothing before the roll (dicePerStack, stacksMinus); a stack counter is an engine concept, not a sentence',
    className: 'assassin',
    names: ["assassin's shroud", 'assassins shroud'],
    label: "Assassin's Shroud",
    build: (ctx) => {
      // "1d6 damage per shroud … Level 11: 1d6 + 3 per shroud. Level 21: 1d6 + 6 per shroud."
      // `dicePerStack` is a DIE, not a dice expression: the engine builds
      // `${stacks}${die}` ("d6" → "3d6"). Anything else ("1d6") parses as a flat
      // number and silently deals 1 point per attack, so the flat half of the
      // paragon/epic line has no home (see notAutomated).
      const perShroud = 'd6';
      const perShroudFlat = byTier(ctx.level, 0, 3, 6);
      return {
        powers: [{
          id: 'cf-assassins-shroud',
          name: "Assassin's Shroud",
          action: 'free',
          usage: { kind: 'atWill' },
          keywords: ['shadow'],
          kind: 'feature',
          area: { kind: 'closeBurst', size: 10 },
          targets: { count: 'one', filter: 'enemy', text: 'One enemy you can see in burst' },
          hit: [],
          miss: [],
          effect: [{ kind: 'designate', which: 'shroud', who: 'target' }],
          className: 'assassin',
          special: 'You can use this power only on your turn and only once per turn. Up to four shrouds on one target.',
        }],
        // Two triggers, one budget: the engine clears every shroud on the target the
        // first time either fires (`extraDamage.dicePerStack`), so a hit spends them
        // all and a miss spends them all for (stacks − 1) dice.
        triggers: [
          {
            when: 'hit',
            then: { extraDamage: { dicePerStack: perShroud } },
            actionCost: 'none',
            auto: true,
            label: "Assassin's Shroud — invoke",
            feature: 'shroud',
          },
          {
            when: 'missed',
            then: { extraDamage: { dicePerStack: perShroud, stacksMinus: 1 } },
            actionCost: 'none',
            auto: true,
            label: "Assassin's Shroud — invoke (miss)",
            feature: 'shroud',
          },
        ],
        features: ['shroud'],
        notAutomated: [
          "Assassin's Shroud: RAW the assassin chooses all-or-nothing BEFORE the attack roll; in "
          + 'delves the shrouds are always invoked on the first attack against the shrouded target.',
          ...(perShroudFlat > 0
            ? [`Assassin's Shroud: RAW deals 1d6 + ${perShroudFlat} PER SHROUD at this level; `
              + 'extraDamage has `dicePerStack` but no flat-per-stack, so only the dice scale '
              + `(${perShroudFlat} × stacks is dropped).`]
            : []),
        ],
      };
    },
  },
  {
    // Backstab (HotFL Thief, power 12710) — Free Action, Encounter, Martial:
    //   Trigger: "You make an attack roll against an enemy within 5 squares
    //   of you using a basic attack with a weapon. The enemy must be granting
    //   combat advantage to you."
    //   Effect: "You gain a +3 power bonus to the attack roll, and the enemy
    //   takes 1d6 extra damage if the attack hits. Level 7: 2d6 extra
    //   damage. Level 17: 3d6. Level 27: 4d6."
    key: 'backstab',
    reason:
      'a pre-roll declared +3 (a manual leaf defaulted off) sharing one encounter use with the extra-damage trigger; the grammar has no declared-before-the-roll rule',
    className: 'thief',
    names: ['backstab'],
    label: 'Backstab',
    notes:
      'The +3 is declared BEFORE the roll, so it ships as a modifier whose manual leaf defaults '
      + 'to off (override "off") — the player turns it on for the attack they spend it on.',
    build: (ctx) => ({
      triggers: [{
        when: 'hit',
        filter: { requiresCA: true, weaponOnly: true, range: 5, oncePerEncounter: true },
        then: { extraDamage: { dice: ctx.level >= 27 ? '4d6' : ctx.level >= 17 ? '3d6' : ctx.level >= 7 ? '2d6' : '1d6' } },
        actionCost: 'free',
        auto: false,
        label: 'Backstab',
        feature: 'backstab',
      }],
      modifiers: [{
        id: 'cf:Backstab:attack',
        source: 'Backstab',
        applies: 'attack',
        type: 'power',
        value: 3,
        predicate: all(
          { kind: 'basic' },
          { kind: 'target.grantsCA' },
          { kind: 'manual', label: 'Backstab declared for this attack (once per encounter)' },
        ),
        override: 'off',
      }],
      notAutomated: [
        'Backstab: the +3 power bonus to the attack roll is a pre-roll declaration — it ships as an '
        + 'opt-in modifier (override "off"), not as an automatic bonus.',
        'Backstab: one encounter use is shared between the attack bonus and the extra damage; the '
        + 'modifier and the trigger track it separately.',
      ],
    }),
  },

  // ═══ BARBARIAN / MONK ══════════════════════════════════════════════════
  {
    // Rampage (PHB2/PHB3 Barbarian, class-feature):
    //   "Once per round, when you score a critical hit with a barbarian
    //    attack power, you can immediately make a melee basic attack as a
    //    free action. You do not have to attack the same target that you
    //    scored a critical hit against."
    key: 'rampage',
    reason:
      'a free basic attack on a critical hit with a barbarian power (filter.powerClass); the crit event with a power-class filter has no sentence form',
    className: 'barbarian',
    names: ['rampage'],
    label: 'Rampage',
    notes:
      'Rage stances are daily powers compiled by the PC power compiler, not class-feature data. '
      + '`filter.powerClass` (Session E) reads PowerDef.className off the crit payload, so a crit '
      + 'with a feat power, an item power or a paragon-path power of another class does not rampage.',
    build: () => ({
      triggers: [{
        when: 'crit',
        // "Critical hit grants free melee basic attack; once per round, barbarian
        //  attack power only" (compendium short description, c68badd4).
        filter: { oncePerRound: true, powerClass: ['barbarian'] },
        then: { usePower: '$mba' },
        actionCost: 'free',
        auto: true,
        label: 'Rampage — free melee basic attack',
        feature: 'rampage',
      }],
      automated: [
        'Rampage: the free melee basic attack is aimed at the creature you critted (PHB2 lets you swing at any '
        + 'creature in reach; decided as the same target, the shape of every free swing the engine offers — SC1).',
      ],
    }),
  },
  {
    // Stone Fist Flurry of Blows (PHB3 Monk, power) — No Action, At-Will,
    // Psionic, Melee 1:
    //   Trigger: "You hit with an attack during your turn"
    //   Target: "One creature" (L11 one or two; L21 each enemy adjacent)
    //   Effect: "The target takes damage equal to 3 + your Strength
    //   modifier. If the target wasn't targeted by the triggering attack,
    //   the damage increases by 2 (4 at 11th level and 6 at 21st level)."
    //   Special: "You can use this power only once per round."
    key: 'flurryOfBlowsStoneFist',
    reason:
      'an afterAttack trigger with onlyOnHit and a per-round budget whose damage is a fixed number (3 + Str); the grammar has no \'you hit with an attack during your turn\' event',
    className: 'monk',
    names: ['stone fist flurry of blows'],
    label: 'Stone Fist Flurry of Blows',
    sourcePowerOwned: true,
    sourcePowerIds: ['ID_FMP_POWER_11207'],
    notes: 'One of five Monastic Tradition flurries; Desert Wind / Iron Soul / Eternal Tide are not encoded.',
    build: (ctx) => ({
      triggers: [{
        when: 'afterAttack',
        // Appendix D #15: "you HIT with an attack during your turn" — the afterAttack
        // payload carries `hit`, so a miss no longer triggers the flurry.
        filter: { oncePerRound: true, onlyOnHit: true, ownTurn: true },
        then: {
          effects: flurryPackets(ctx.level, String(3 + abilityMod(ctx, 'str'))),
        },
        actionCost: 'none',
        auto: true,
        label: 'Stone Fist Flurry of Blows',
        feature: 'flurry',
      }],
      notAutomated: flurryNotes(ctx.level),
    }),
  },
  {
    // Centered Flurry of Blows (PHB3 Monk, power) — No Action, At-Will,
    // Psionic, Melee 1:
    //   Effect: "The target takes damage equal to 2 + your Wisdom modifier,
    //   and you slide it 1 square to a square adjacent to you, or 1 square in
    //   any direction if the target wasn't targeted by the triggering
    //   attack."   Special: "only once per round."
    key: 'flurryOfBlowsCentered',
    reason:
      'an afterAttack trigger with onlyOnHit and a per-round budget plus a slide; the grammar has no \'you hit with an attack during your turn\' event',
    className: 'monk',
    names: ['centered flurry of blows'],
    label: 'Centered Flurry of Blows',
    sourcePowerOwned: true,
    sourcePowerIds: ['ID_FMP_POWER_7448'],
    build: (ctx) => ({
      triggers: [{
        when: 'afterAttack',
        filter: { oncePerRound: true, onlyOnHit: true, ownTurn: true },
        then: {
          // The slide rides each packet's subject (the same creature the damage lands on). 0.8.312 (schema 75):
          // "to a square adjacent to you, OR 1 square in any direction if the target wasn't targeted by the
          // triggering attack" — the destination binds only the attack's own target (the source card reads the
          // same flag from its text; the two producers stay in step).
          effects: flurryPackets(ctx.level, String(2 + abilityMod(ctx, 'wis')), 0, who => [{ kind: 'forcedMove', move: 'slide', squares: 1, destination: 'adjacentToSelf', destinationOnlyIfTargeted: true, who }]),
        },
        actionCost: 'none',
        auto: true,
        label: 'Centered Flurry of Blows',
        feature: 'flurry',
      }],
      notAutomated: [
        ...flurryNotes(ctx.level),
      ],
    }),
  },

  // ═══ LEADERS ═══════════════════════════════════════════════════════════
  // ═══ WARLORD — the Commanding Presence family (SC2) ═══════════════════
  // Four class features of one shape ("When an ally who can see you spends an action point to take an extra
  // action, …") whose second sentence is a stacking rule ("If multiple warlord allies who have this class feature
  // can see the ally, he or she gains the bonus from only one of them (ally's choice)"). The grammar read the trigger
  // and lost the value ("The bonus equals half your Intelligence modifier" sits in the sentence after it) and had
  // read Resourceful Presence's "If the attack hits no target" as an ENEMY'S HIT on the warlord (a trigger that
  // fired wrong); the entries decide the shapes and say so. "Who can see you" is not enforced (no line of sight
  // for a feature's ally scope).
  {
    key: 'tacticalPresence',
    reason:
      'the bonus\'s value is stated in the sentence after the trigger and "only one of them" is a stacking rule — decided as a POWER bonus on the ally\'s next attack roll this turn',
    className: 'warlord',
    names: ['tactical presence'],
    label: 'Tactical Presence',
    notes: 'A power bonus of half the warlord\'s Intelligence modifier on the ally\'s next attack roll this turn, granted when the ally spends an action point; two warlords\' presences do not stack (the type). "Who can see you" is not enforced.',
    build: (ctx) => ({
      triggers: [{
        when: 'spendActionPoint', who: 'ally', actionCost: 'none', auto: true,
        label: 'Tactical Presence', feature: 'tacticalPresence',
        then: { effects: [{ kind: 'modifier', modifier: { source: 'Tactical Presence', applies: 'attack', type: 'power', value: Math.max(0, Math.floor(abilityMod(ctx, 'int') / 2)) }, duration: 'thisTurn', who: 'triggeringAlly', oneUse: true }] },
      }],
      automated: [
        'Tactical Presence: when an ally spends an action point, its next attack roll this turn gains half your Intelligence modifier '
        + '(SC2: decided as a POWER bonus, so two warlords\' presences do not stack — RAW "the bonus from only one of them"; "who can see you" is not enforced).',
      ],
    }),
  },
  {
    key: 'resourcefulPresence',
    reason:
      'the damage half rides the ally\'s next attack this turn (a one-use modifier); the temp hp on "hits no target" is a trigger granted to the ally for that turn, answering the missedAll of the attack its action point bought (0.8.351)',
    className: 'warlord',
    names: ['resourceful presence'],
    label: 'Resourceful Presence',
    notes: 'A one-use damage bonus of one-half the warlord\'s level + Intelligence modifier on the ally\'s next attack this turn; temporary hit points of one-half level + Charisma modifier when that attack hits no target (0.8.351; SC2 replaced a trigger the grammar had read as an enemy\'s hit on the warlord).',
    build: (ctx) => ({
      triggers: [{
        when: 'spendActionPoint', who: 'ally', actionCost: 'none', auto: true,
        label: 'Resourceful Presence', feature: 'resourcefulPresence',
        then: { effects: [
          { kind: 'modifier', modifier: { source: 'Resourceful Presence', applies: 'damage', type: 'untyped', value: Math.max(0, Math.floor(ctx.level / 2) + abilityMod(ctx, 'int')) }, duration: 'thisTurn', who: 'triggeringAlly', oneUse: true },
          // 0.8.351 (O-LEADERS, the D-LEADERS leftover): "If the attack hits no target, the ally gains temporary hit points
          // equal to one-half your level + your Charisma modifier" — a trigger granted to the ally for this turn, answering
          // the miss-every-target of the attack its action point bought (`missedAll` + `filter.apAttack`), once. Improved
          // Resources' "+2 to the temporary hit points" rides it (`applyTriggerRewrites`, the tempHp noun).
          { kind: 'grantTrigger', duration: 'thisTurn', who: 'triggeringAlly', trigger: {
            when: 'missedAll', who: 'self', filter: { apAttack: true, oncePerEncounter: true }, actionCost: 'none', auto: true,
            label: 'Resourceful Presence (no target hit)', feature: 'resourcefulPresence',
            then: { effects: [{ kind: 'heal', tempHp: Math.max(0, Math.floor(ctx.level / 2) + abilityMod(ctx, 'cha')), who: 'self' }] },
          } },
        ] },
      }],
      automated: [
        'Resourceful Presence: when an ally spends an action point, its next attack this turn deals one-half your level + your Intelligence modifier extra damage (a one-use bonus; "who can see you" is not enforced).',
        'Resourceful Presence: if that attack hits no target, the ally gains temporary hit points equal to one-half your level + your Charisma modifier (0.8.351).',
      ],
    }),
  },
  {
    key: 'bravuraPresence',
    reason:
      'a choice the ally makes before the attack roll with a reward on a hit and a cost on a miss — a seat control the engine does not have; the grammar had left three noted fragments',
    className: 'warlord',
    names: ['bravura presence'],
    label: 'Bravura Presence',
    notes: 'Not automated: the ally\'s pre-roll choice (a free basic attack or move on a hit; combat advantage granted on a miss).',
    build: () => ({
      notAutomated: [
        'Bravura Presence: the ally\'s choice before the attack roll — a free basic attack or move action on a hit, combat advantage granted to all enemies on a miss',
      ],
    }),
  },
  {
    // Combat Leader (PHB Warlord, class-feature):
    //   "You, and allies within 10 that see and hear you, gain +2 to
    //    initiative." (CB stamp: "+2 Combat Leader; +Combat Leader
    //    Initiative Misc" — a miscellaneous, i.e. untyped, bonus.)
    key: 'combatLeader',
    reason:
      'an initiative modifier; the grammar has no initiative-bonus rule, and the allies\' share needs an engine concept',
    className: 'warlord',
    names: ['combat leader'],
    label: 'Combat Leader',
    notes:
      'Modifiers are per-combatant, so only the warlord\'s own initiative is automated; the engine '
      + 'extends it to allies within 10 who can see and hear the warlord.',
    // 0.8.348 D-RUNS: Combat Commander ("the bonus … is now equal to your Charisma modifier or your Intelligence modifier,
    // whichever is higher") rewrites the number. A seat with a stamp takes the builder's own Combat Leader row instead
    // (heroSetup), so the warlord's share is not counted twice and allies get the same number the sheet shows.
    build: (ctx) => ({
      modifiers: [{
        id: 'cf:Combat Leader:initiative',
        source: 'Combat Leader',
        applies: 'initiative',
        type: 'untyped',
        value: ctx.featNames?.includes('combat commander') ? Math.max(abilityMod(ctx, 'cha'), abilityMod(ctx, 'int'), 2) : 2,
        predicate: { kind: 'always' },
      }],
      // 0.8.348 D-RUNS: the engine hands the bonus to the allies (engine/turns.ts rollInitiative). 0.8.351 (O-LEADERS): the
      // reach is checked too (`leaderShareReaches`), so the line is automated.
      automated: [
        'Combat Leader: when initiative is rolled, each ally within 10 squares of you who can see you (line of sight, not blinded) '
        + 'and hear you (not deafened) gets the bonus; an ally out of reach is told so in the log.',
      ],
    }),
  },
  {
    // Healer's Lore (PHB Cleric, class-feature):
    //   "When you let a creature spend a healing surge to regain hit points
    //    with one of your cleric powers that has the healing keyword, add
    //    your Wisdom modifier to the hit points the recipient regains."
    key: 'healersLore',
    reason:
      'a healing modifier scoped to cleric healing-keyword powers (applies: \'healing\'); the grammar has no healing-modifier rule',
    className: 'cleric',
    names: ["healer's lore", 'healers lore'],
    label: "Healer's Lore",
    notes:
      'Appendix D #30: `applies: \'healing\'` is evaluated with the healing power in context, so '
      + 'the predicate can demand both the healing keyword and a CLERIC power (PowerDef.className, '
      + 'lowercase — the PC power compiler stamps it).',
    build: (ctx) => ({
      modifiers: [{
        id: "cf:Healer's Lore:healing",
        source: "Healer's Lore",
        applies: 'healing',
        type: 'untyped',
        value: abilityMod(ctx, 'wis'),
        predicate: all(
          { kind: 'keyword', any: ['healing'] },
          { kind: 'power.class', any: ['cleric'] },
        ),
      }],
      notAutomated: [
        "Healer's Lore: RAW applies only when the power lets the recipient SPEND A HEALING SURGE; "
        + 'the modifier adds Wisdom to any cleric healing-keyword heal, surge or not.',
      ],
    }),
  },
  {
    // Virtue of Cunning (PHB2 Bard, class-feature):
    //   "Once per round, when an enemy attack misses an ally within a number
    //    of squares of you equal to 5 + your Intelligence modifier, you can
    //    slide that ally 1 square as a free action."
    key: 'virtueOfCunning',
    reason:
      'allyMissed within 5 + Int squares with a slide of THAT ally; the who-grammar has no \'that ally\' subject',
    className: 'bard',
    names: ['virtue of cunning'],
    label: 'Virtue of Cunning',
    notes:
      'Session E: `allyMissed` is the event (subject = the missed ally, other = the attacker), so '
      + '`filter.range` measures bard → ally exactly as RAW does and `who: \'triggeringAlly\'` names '
      + 'that ally. The old encoding listened on `allyAttacked`, which the engine never fires.',
    build: (ctx) => ({
      triggers: [{
        when: 'allyMissed',
        who: 'ally',
        filter: { range: 5 + abilityMod(ctx, 'int'), oncePerRound: true },
        then: { effects: [{ kind: 'forcedMove', move: 'slide', squares: 1, who: 'triggeringAlly' }] },
        actionCost: 'free',
        auto: true,
        label: 'Virtue of Cunning — slide the missed ally',
        feature: 'virtueOfCunning',
      }],
      notAutomated: [
        'Virtue of Cunning: RAW the bard chooses the square the ally slides to; the engine picks it '
        + '(a table seat gets a forcedMoveDestination decision).',
      ],
    }),
  },
  {
    // Virtue of Valor (PHB2 Bard, class-feature):
    //   "Once per round, when any ally within 5 squares of you reduces an
    //    enemy to 0 hit points or bloodies an enemy, you can grant temporary
    //    hit points to that ally as a free action. The number of temporary
    //    hit points equals 1 + your Constitution modifier at 1st level,
    //    3 + … at 11th level, and 5 + … at 21st level."
    key: 'virtueOfValor',
    reason:
      'two events under one per-round budget with a tier-stepped temp hp; the grammar has no shared-budget rule',
    className: 'bard',
    names: ['virtue of valor'],
    label: 'Virtue of Valor',
    notes:
      'Two triggers under ONE feature key, because RAW allows one grant per round across both '
      + 'halves. `allyBloodiesEnemy` (Session E) has the ally as subject, so range and '
      + '`triggeringAlly` both resolve correctly. The drop half needs `selfKills` scoped to an ally '
      + '(see notAutomated); it fails closed today rather than healing the wrong hero.',
    build: (ctx) => {
      const temp = byTier(ctx.level, 1, 3, 5) + abilityMod(ctx, 'con');
      const grant: TriggerDef['then'] = {
        effects: [{ kind: 'heal', tempHp: temp, who: 'triggeringAlly' }],
      };
      return {
        triggers: [
          {
            when: 'allyBloodiesEnemy',
            who: 'ally',
            filter: { range: 5, oncePerRound: true },
            then: grant,
            actionCost: 'free',
            auto: true,
            label: 'Virtue of Valor — an ally bloodies an enemy',
            feature: 'virtueOfValor',
          },
          {
            when: 'selfKills',
            who: 'ally',
            filter: { range: 5, oncePerRound: true },
            then: grant,
            actionCost: 'free',
            auto: true,
            label: 'Virtue of Valor — an ally drops an enemy',
            feature: 'virtueOfValor',
          },
        ],
        notAutomated: [
          'Virtue of Valor: the "reduces an enemy to 0 hit points" half does not fire — `selfKills` '
          + 'is the only event whose subject is the killer and triggers.ts matches it only when the '
          + 'owner IS the killer, ignoring `who: \'ally\'`. It fails closed (`triggeringAlly` finds '
          + 'no ally when the bard is the killer) rather than healing an arbitrary hero, and it does '
          + 'spend the shared once-per-round budget on the bard\'s own kills.',
        ],
      };
    },
  },
  {
    // Virtue of Prescience (Arcane Power Bard, class-feature):
    //   "Once per encounter as an immediate interrupt, when an enemy hits
    //    one ally within 5 squares of you, you grant that ally a power bonus
    //    equal to your Wisdom modifier to the defense targeted by the
    //    triggering enemy until the end of that enemy's turn."
    key: 'virtueOfPrescience',
    reason:
      'a defense bonus to \'the defense targeted by the triggering attack\' (which: \'attacked\'); the grammar has no such defense reference',
    className: 'bard',
    names: ['virtue of prescience'],
    label: 'Virtue of Prescience',
    notes:
      'Appendix D: `which: \'attacked\'` reads the defense off the interrupt payload (`vs`), and '
      + 'the engine re-checks the attack total against the raised defense, so the interrupt can turn '
      + 'the hit into a miss. On an allyHit trigger the hit ally is `who: \'triggeringAlly\'` '
      + '(`triggering` and `target` are both the ATTACKER), and `filter.range` measures bard → ally.',
    build: (ctx) => ({
      triggers: [{
        when: 'allyHit',
        who: 'ally',
        // 0.8.314: "an ally within 5 squares of you is hit" — the range is printed on the ALLY, which is what
        // this override's own note below has always said it measured (`filter.range` measures bard → ally).
        filter: { range: 5, rangeTo: 'ally', oncePerEncounter: true },
        then: {
          effects: [{
            kind: 'defenseBonus',
            value: abilityMod(ctx, 'wis'),
            which: 'attacked',
            duration: 'thisTurn',
            who: 'triggeringAlly',
            bonusType: 'power',
          }],
        },
        actionCost: 'immediateInterrupt',
        auto: true,
        label: 'Virtue of Prescience — bolster the defense',
        feature: 'virtueOfPrescience',
      }],
    }),
  },
  {
    // Healing Word (PHB Cleric/Druid) / Inspiring Word (PHB Warlord) /
    // Majestic Word (PHB2 Bard) — Minor Action, Encounter (Special),
    // Healing:
    //   "The target can spend a healing surge and regain 1d6 additional hit
    //    points. Level 6: 2d6 … Level 26: 6d6."
    //   Special: "You can use this power twice per encounter, but only once
    //   per round. At 16th level, … three times per encounter."
    // These are compendium powers the PC power compiler emits (usage
    // encounter with `uses`, `oncePerRound`, `heal surge` + tier dice); the
    // registry only records the delegation so the name is not "unknown".
    key: 'healingWord',
    reason:
      'a delegation record only: the powers compile as powers; the entry exists so the name is owned and its card text is not noted twice',
    className: 'cleric',
    names: ['healing word', 'inspiring word', 'majestic word'],
    label: 'Healing Word / Inspiring Word / Majestic Word',
    notes: 'Compiled by the PC power compiler as a power, not as class-feature data.',
    build: () => ({
      automated: [
        'Healing Word family: compiled by the PC power compiler from its own card (encounter power with uses = 2, '
        + '3 at 16th level, once per round, heal surge + 1d6 per 5 levels).',
      ],
    }),
  },
  {
    // Channel Divinity (PHB Cleric / Paladin, the Avenger's; class-feature 324):
    //   "Once per encounter you can invoke divine power, filling yourself with
    //    the might of your patron deity. … Regardless of how many different
    //    uses for Channel Divinity you know, you can use only one such
    //    ability per encounter. The special ability or power you invoke
    //    works just like your other powers."
    key: 'channelDivinity',
    reason:
      'a delegation record only: every Channel Divinity power compiles as a power on the shared once-per-encounter pool the engine tracks; this text is the pool\'s rules, not a rule of its own',
    className: 'cleric',
    names: ['channel divinity'],
    label: 'Channel Divinity',
    notes: 'The Channel Divinity powers themselves compile through the PC power compiler onto the shared pool (the bar carries the feature as a pool, not a card); the divinity feats\' extra uses are the builder\'s grants.',
    build: () => ({
      automated: [
        'Channel Divinity: one use per encounter shared by every Channel Divinity power you know — the engine\'s pool; '
        + 'the powers compile from their own cards, the uses the divinity feats add are the builder\'s grants (SC1).',
      ],
    }),
  },
  {
    // Psionic Augmentation (PHB3 Ardent / Battlemind / Psion; class-feature 1812):
    //   "You channel psionic energy into a reservoir of personal power—
    //    represented in the game as power points—that you can use to augment
    //    your at-will attack powers, replacing the encounter attack powers
    //    that other characters use. … Power Points: You start with 2 power
    //    points. You gain 2 additional power points at 3rd and 7th level …
    //    You regain all your power points when you take a short or an
    //    extended rest. … Power Point Cost: An augmentation specifies its
    //    cost in power points. You must spend the required power points when
    //    you decide to use the augmentation. … Replace Base Effects: … At-Will
    //    Attack Powers: When a power or some other effect lets you use an
    //    at-will attack power, you can choose to use one of your augmentable
    //    at-will attack powers, but you must use it unaugmented."
    key: 'psionicAugmentation',
    reason:
      'a delegation record only: the power-point pool and the augment tiers are the engine\'s (S4), compiled on every augmentable power; this text is the system\'s rules and the builder\'s at-will swaps, not a rule of its own',
    className: 'psion',
    names: ['psionic augmentation'],
    label: 'Psionic Augmentation',
    notes: 'The pool (`Combatant.usage.pools.pp`, the level\'s total from the stamp, refilled at a rest) and each augment tier (`PowerDef.augments`) are S4\'s; the at-will swaps at 7th/13th/17th/23rd/27th are the builder\'s (S11, E5).',
    build: () => ({
      automated: [
        'Psionic Augmentation: the power-point pool (your level\'s total, refilled at a rest) and every augment tier are '
        + 'the engine\'s, compiled on each augmentable power; a free at-will use from another effect is unaugmented; the '
        + 'at-will swaps at 7th, 13th, 17th, 23rd and 27th are the builder\'s (SC1).',
      ],
    }),
  },
  {
    // Healing Infusion (Eberron Player's Guide Artificer, class-feature 1b5e52c2):
    //   "You can create healing infusions for later use. At the end of an
    //    extended rest, you create two healing infusions that last until the
    //    end of your next extended rest. At 16th level, you instead create
    //    three healing infusions. … When you use a Healing Infusion power,
    //    you expend one of the infusions you created during your last
    //    extended rest. During a short rest, you or an ally can spend a
    //    healing surge to replenish one of the infusions expended."
    //    (Short description: "Access related powers 2/encounter, 3/encounter
    //    at level 16+"; the powers are Curative Admixture, Resistive Formula
    //    and Shielding Elixir.)
    key: 'healingInfusion',
    reason:
      'a shared use pool (PowerUsage.pool) across three powers; pools are an engine concept the grammar cannot name',
    className: 'artificer',
    names: ['healing infusion'],
    label: 'Healing Infusion',
    notes:
      'The infusion powers themselves are compiled by the PC power compiler; each one MUST carry '
      + '`usage: healingInfusionUsage(level)` so all of them draw on the single pool the engine '
      + 'tracks in `Combatant.usage.pools.healingInfusion` (PowerUsage.pool, Session E).',
    build: () => ({
      notAutomated: [
        'Healing Infusion: RAW the infusions are created at an extended rest and a SHORT rest '
        + 'replenishes one only when someone spends a healing surge; the engine refills the whole '
        + 'pool at a short rest for free.',
      ],
    }),
  },
  {
    // Companion Spirit (PHB2 Shaman, class-feature):
    //   "Gain the call spirit companion power and choose a Companion Spirit
    //    option."
    key: 'companionSpirit',
    reason:
      'the spirit companion is a companion creature (Phase 7); until then the feature is a stated note, not a silent one',
    className: 'shaman',
    names: ['companion spirit'],
    label: 'Companion Spirit',
    notes: 'Conjuration wiring (a conjured companion that powers target through) is Session B.',
    build: () => ({
      notAutomated: [
        'Companion Spirit: the spirit companion is a conjuration that shaman powers originate from '
        + 'and that enemies can attack; `conjure` is recorded and expired but not wired in Session A.',
      ],
    }),
  },

  // ═══ STRIKERS AND OTHERS ═══════════════════════════════════════════════
  {
    // Draconic Power (PHB2 Sorcerer, Dragon Magic, class-feature):
    //   "Add Strength modifier to damage, +2 at 11th, +4 at 21st"
    //   (CB stamp: "+Strength modifier arcane:damage; +2 arcane:damage;
    //    +2 arcane:damage")
    key: 'dragonMagic',
    reason:
      'a permanent damage modifier with tier steps from a CB stat stamp; retires in Phase 2 (row 2.1) when the modifier grammar reads it',
    className: 'sorcerer',
    names: ['draconic power', 'dragon magic'],
    label: 'Dragon Magic — Draconic Power',
    notes: 'Dragon Soul (a chosen resistance that your spells pierce) is not automated.',
    build: (ctx) => ({
      modifiers: [damageMod(
        'Draconic Power',
        abilityMod(ctx, 'str') + byTier(ctx.level, 0, 2, 4),
        { kind: 'keyword', any: ['arcane'] },
      )],
      notAutomated: [
        'Dragon Magic: Dragon Soul (choose a damage type, gain resistance to it and ignore that '
        + 'resistance in others) is not automated.',
      ],
    }),
  },
  {
    // Chaos Power (PHB2 Sorcerer, Wild Magic, class-feature):
    //   "Add Dexterity modifier to damage, +2 at 11th, +4 at 21st"
    key: 'wildMagic',
    reason:
      'a permanent damage modifier with tier steps from a CB stat stamp; retires in Phase 2 (row 2.1) when the modifier grammar reads it',
    className: 'sorcerer',
    names: ['chaos power', 'wild magic'],
    label: 'Wild Magic — Chaos Power',
    notes: 'Wild Soul (a random daily resistance) and Chaos Burst are not automated.',
    build: (ctx) => ({
      modifiers: [damageMod(
        'Chaos Power',
        abilityMod(ctx, 'dex') + byTier(ctx.level, 0, 2, 4),
        { kind: 'keyword', any: ['arcane'] },
      )],
      notAutomated: [
        'Wild Magic: Wild Soul (a randomly determined resistance each day) and Chaos Burst (a free '
        + 'shift on a natural 20) are not automated.',
      ],
    }),
  },
  {
    // Armor of Faith (PHB2 Avenger, class-feature):
    //   "Gain +3 bonus to AC while wearing cloth or no armor and not using a
    //    shield."
    key: 'armorOfFaith',
    reason:
      'an armor-category predicate (cloth or none) the grammar lacks until Phase 2 puts armorCategory on the combatant; a manual leaf until then',
    className: 'avenger',
    names: ['armor of faith'],
    // The Cleric's "Armor of Faith" (Divine Power, Utility 2) shares the title.
    restrictTo: ['avenger'],
    label: 'Armor of Faith',
    notes:
      'The armour half is a manual leaf defaulted ON (avengers are cloth-only by proficiency); '
      + 'the shield half is checked by the engine.',
    build: () => ({
      modifiers: [{
        id: 'cf:Armor of Faith:defense',
        source: 'Armor of Faith',
        applies: 'defense',
        type: 'untyped',
        value: 3,
        defenses: ['ac'],
        predicate: all(
          { kind: 'not', p: { kind: 'self.wielding', what: 'shield' } },
          { kind: 'manual', label: 'wearing cloth armor or no armor' },
        ),
        override: 'on',
      }],
      notAutomated: [
        'Armor of Faith: the armour requirement (cloth or none) is a manual leaf — the predicate '
        + 'grammar has no armour-category test.',
      ],
    }),
  },
  {
    // Prime Shot (PHB Ranger, class-feature):
    //   "If no allies are closer to target than you, get +1 on ranged
    //    attacks against that target."
    //   (CB stamp: "+Prime Shot Bonus ranged:attack (if none of your allies
    //    are closer to the target)")
    key: 'primeShot',
    reason:
      'an ally-distance comparison no predicate can express; a manual leaf',
    className: 'ranger',
    names: ['prime shot'],
    label: 'Prime Shot',
    notes: 'CONTRACT GAP: no predicate compares ally distance to the target, so the range half is manual.',
    build: () => ({
      modifiers: [attackMod(
        'Prime Shot',
        1,
        all(
          { kind: 'attackType', any: ['ranged'] },
          { kind: 'manual', label: 'no ally is nearer to the target than you' },
        ),
      )],
      notAutomated: [
        'Prime Shot: "none of your allies are closer to the target than you" is a manual leaf — the '
        + 'Predicate grammar has no ally-distance comparison.',
      ],
    }),
  },
  {
    // First Strike (PHB Rogue, class-feature):
    //   "At the start of an encounter, you have combat advantage against any
    //    creatures that have not yet acted in that encounter."
    key: 'firstStrike',
    reason:
      'the firstStrike engine flag makes combat advantage real against creatures that have not acted; the grammar cannot grant CA by a history test',
    className: 'rogue',
    names: ['first strike'],
    restrictTo: ['rogue', 'thief'],
    label: 'First Strike',
    notes:
      'Session E: the `firstStrike` engine flag makes `combatAdvantage()` grant REAL combat '
      + 'advantage against an enemy whose history.turnStartedRound is still null, with the reason '
      + '"First Strike: target has not acted" — so it also satisfies Sneak Attack\'s requiresCA. '
      + 'The `target.hasNotActed` predicate exists for anything that wants the test on a modifier.',
    build: () => ({
      features: ['firstStrike'],
    }),
  },
  {
    // Shadow Walk (PHB Warlock, class-feature):
    //   "During your turn, if you move 3 or more squares away from where you
    //    started your turn, you gain partial concealment until the end of
    //    your next turn."
    key: 'shadowWalk',
    reason:
      'a \'moved 3 or more squares from where you started your turn\' trigger (filter.movedAtLeast); no sentence form',
    className: 'warlock',
    names: ['shadow walk'],
    // The Shadowthief Utility 12 power and the level 12 ritual share the title.
    // SC2: the binder is a warlock subclass (two seated sheets carried the feature unread).
    restrictTo: ['warlock', 'hexblade', 'binder'],
    label: 'Shadow Walk',
    notes:
      'Appendix D #18: `when: \'moved\'` fires when a voluntary move completes and '
      + '`filter.movedAtLeast: 3` compares the mover\'s square with history.turnStartPos '
      + '(Chebyshev), which is exactly RAW\'s "3 or more squares away from where you started your '
      + 'turn" — not "moved 3 squares". oncePerTurn stops a second move re-applying it.',
    // 0.8.317 (round 2, review): "DURING YOUR TURN" — `ownTurn`. `moved` answers a push too now (forced movement is
    // movement), and a warlock pushed 3 squares on the enemy's turn gained concealment the card never gives.
    build: () => ({
      triggers: [{
        when: 'moved',
        who: 'self',
        filter: { movedAtLeast: 3, oncePerTurn: true, ownTurn: true },
        then: { effects: [{ kind: 'condition', condition: 'concealed', duration: 'eont', who: 'self' }] },
        actionCost: 'none',
        auto: true,
        label: 'Shadow Walk — concealment',
        feature: 'shadowWalk',
      }],
    }),
  },
  {
    // Rogue Weapon Talent (PHB Rogue, class-feature be51fee3):
    //   "When you wield a shuriken, your weapon damage die increases by one
    //    size. In addition, you gain a +1 bonus to weapon attack rolls with
    //    daggers."
    //   (CB stamp: "+1 weapon,Dagger:attack; +1 weapon,Kukri:attack;
    //    +1 weapon,Parrying dagger:attack")
    key: 'rogueWeaponTalent',
    reason:
      'a damage-die size swap (applies: \'damageDie\') and a per-weapon (dagger) bonus the feature grammar does not read '
      + '(0.8.330: the dagger is matched by the wielded weapon\'s name, `weaponName`)',
    className: 'rogue',
    names: ['rogue weapon talent'],
    label: 'Rogue Weapon Talent',
    notes:
      'Appendix D #22: `applies: \'damageDie\'` replaces the [W] die size when the predicate holds. '
      + 'A shuriken is d4, one size up is d6, so `value: 6` — the engine only ever swaps UP.',
    build: () => ({
      modifiers: [
        // 0.8.330 (hero_not_automated: the "+1 with daggers" manual-leaf note on real seated rogues): the wielded
        // weapon's own NAME is a predicate since S2a (`weaponName`, "with a bastard sword"), so the leaf reads the
        // dagger in hand instead of asking. The builder stamps the same +1 as attack riders (restored by
        // `ridersToModifiers`); both carry the stacking key `rider:Rogue Weapon Talent`, so the roll counts it once.
        // 0.8.330 (review fix A4): the weapons are the builder's own rule nodes' — "weapon,Dagger:attack",
        // "weapon,Kukri:attack", "weapon,Parrying dagger:attack" (raw_elements ID_FMP_CLASS_FEATURE_391 / _2470) — so a
        // kukri rogue keeps the +1 the stamp gave (the stamp's copy is claimed by this one). The rule node's "requires
        // Weapon Proficiency (Kukri)" is not checked here: a rogue swinging a kukri it is not proficient with is not read.
        { ...attackMod('Rogue Weapon Talent', 1, { kind: 'and', all: [{ kind: 'keyword', any: ['weapon'] }, { kind: 'weaponName', any: ['dagger', 'kukri', 'parrying dagger'] }] }), stackingKey: 'rider:Rogue Weapon Talent' },
        {
          id: 'cf:Rogue Weapon Talent:damageDie',
          source: 'Rogue Weapon Talent',
          applies: 'damageDie',
          type: 'untyped',
          value: 6,
          predicate: { kind: 'self.wielding', what: 'shuriken' },
        },
      ],
    }),
  },
];

// ── Stance auras (powers, not features — exported for the PC compiler) ─────

/**
 * Stances whose aura the `Effect { kind: 'stance', aura }` shape now carries.
 *
 * Rain of Steel (PHB Fighter Attack 5, power 9f167a3a) — Minor Action, Daily,
 * Martial/Stance/Weapon, Personal:
 *   Effect: "You assume the rain of steel stance. Until the stance ends, any
 *   enemy that starts its turn adjacent to you takes 1[W] damage, but only if
 *   you're able to make opportunity attacks."
 *
 * The aura lives exactly as long as the stance does (the engine pushes it onto
 * `passives.auras` when the stance lands and drops it when the stance ends).
 * `weaponDice: 1` resolves against the STANCE OWNER's weapon because the aura's
 * effects are applied with the owner as actor.
 */
const STANCE_AURAS: Record<string, StanceAura> = {
  'rain of steel': {
    label: 'Rain of Steel',
    radius: 1,
    effects: {
      onStartTurn: [{ kind: 'damage', damage: { weaponDice: 1, type: [] } }],
      filter: 'enemy',
    },
    activeWhile: 'always',
    text: "Any enemy that starts its turn adjacent to you takes 1[W] damage, but only if you're able to make opportunity attacks.",
  },
};

/** The aura a named stance power carries, or null. Case/apostrophe-insensitive.
 *  NOT AUTOMATED: Rain of Steel's "only if you're able to make opportunity
 *  actions" clause — `AuraDef.activeWhile` has no such state. */
export function stanceAuraFor(powerName: string): StanceAura | null {
  const hit = STANCE_AURAS[normalizeName(powerName)];
  return hit ? { ...hit, effects: { ...hit.effects } } : null;
}

// ── Shared use pools ──────────────────────────────────────────────────────

/**
 * Healing Infusion's pool (Eberron Player's Guide): "At the end of an extended
 * rest, you create two healing infusions … At 16th level, you instead create
 * three." Every compiled Healing Infusion power must carry this usage so they
 * all draw on one counter (`PowerUsage.pool`, Session E).
 */
export function healingInfusionUsage(level: number): PowerUsage {
  return { kind: 'encounter', uses: level >= 16 ? 3 : 2, pool: 'healingInfusion' };
}

// ── Resolution ────────────────────────────────────────────────────────────

/** Lowercase, collapse whitespace, straighten curly apostrophes. */
function normalizeName(raw: string): string {
  return raw.normalize('NFKC').replace(/[‘’ʼ]/g, "'").replace(/\s+/g, ' ').trim().toLowerCase();
}

/** CB exports hybrid variants as "<name> (Hybrid)" — they grant the same
 *  trigger with a class-power restriction we cannot express anyway. */
function nameVariants(raw: string): string[] {
  const n = normalizeName(raw);
  const stripped = n.replace(/\s*\(hybrid\)$/, '');
  return stripped === n ? [n] : [n, stripped];
}

const BY_NAME: Map<string, ClassFeatureDef> = (() => {
  const m = new Map<string, ClassFeatureDef>();
  for (const def of FEATURE_OVERRIDES) for (const n of def.names) m.set(normalizeName(n), def);
  return m;
})();

/** Does `def.restrictTo` allow this character's class? Fails open when the
 *  class name is unknown, and matches as a substring so "hybrid avenger"
 *  still counts. */
function classAllows(def: ClassFeatureDef, className: string): boolean {
  if (!def.restrictTo?.length || !className) return true;
  return def.restrictTo.some(c => className.includes(c));
}

/**
 * Look one CB feature name up. Returns null for regular powers.
 * `className` (lowercase) enables the `restrictTo` guard for names that
 * collide with unrelated powers.
 */
/** SC2: feats that REWRITE a class feature the override table builds — the feature's entry reads `ctx.featNames` and
 *  the feat itself compiles to one automated line that names the entry. */
export const FEAT_REWRITES: ReadonlyArray<{ name: string; modifies: string; note: string }> = [
  // 0.8.348 D-RUNS: Combat Commander's number is the Combat Leader entry's (in the saved initiative too).
  { name: 'combat commander', modifies: 'combatLeader', note: 'Combat Commander: Combat Leader\'s initiative bonus is your Charisma or Intelligence modifier — in the saved initiative, and shared with allies at that number' },
  { name: 'agile superiority', modifies: 'combatSuperiority', note: 'Agile Superiority: Combat Superiority\'s bonus is your Dexterity modifier — read by the Combat Superiority entry when the sheet carries this feat' },
  { name: 'treetop sniper', modifies: 'sneakAttack', note: 'Treetop Sniper: bows are eligible for Sneak Attack — read by the Sneak Attack entry when the sheet carries this feat' },
  // 0.8.330: the two warding feats whose numbers the builder stamps ("+1 Swordmage Warding" in cloth, leather or no
  // armor; "+1 AC/Fortitude/Reflex/Will", "+2" at epic, unconditional). The grammar compiled Greater Swordmage Warding to
  // a +1-to-all-defenses switch ("while your Swordmage Warding is active") over defenses that already carry it.
  { name: 'improved swordmage warding', modifies: 'swordmageWarding', note: 'Improved Swordmage Warding: +1 to the field\'s AC bonus in cloth, leather or no armor — in the saved AC' },
  { name: 'greater swordmage warding', modifies: 'swordmageWarding', note: 'Greater Swordmage Warding: the +1 feat bonus to all defenses (+2 at 21st level) — in the saved defenses' },
];

export function featureByName(name: string, className = ''): ClassFeatureDef | null {
  for (const v of nameVariants(name)) {
    const hit = BY_NAME.get(v);
    if (hit) return classAllows(hit, className.trim().toLowerCase()) ? hit : null;
  }
  return null;
}

/** True when the source power card is the authoritative runtime producer.
 *  The override remains available for legacy/fixture feature-only intake. */
export function sourcePowerOwnsFeatureRuntime(id: string | null | undefined, name: string, className = ''): boolean {
  const def = featureByName(name, className);
  if (!def?.sourcePowerOwned) return false;
  // Saved compendium grants carry an internal ID: require the canonical one
  // when present so a same-name custom entry cannot suppress its own feature
  // intake. Name-only callers retain the tightly bounded canonical fallback.
  if (id) return !!def.sourcePowerIds?.includes(id);
  return def.names.some(candidate => normalizeName(candidate) === normalizeName(name));
}

const DEFAULT_ABILITIES: Record<AbilityKey, number> = { str: 10, con: 10, dex: 10, int: 10, wis: 10, cha: 10 };

/**
 * Resolve everything a character gets from its granted feature names.
 * Unknown names are ignored (they're regular powers).
 *
 * `matched` lists the ClassFeatureDef KEYS that fired, in the order their
 * names first appeared in `grantedNames`; `matchedNames` lists the granted
 * names that were consumed, so the caller can skip compiling them as
 * ordinary powers.
 */
export function classFeaturesFor(
  className: string | null,
  level: number,
  grantedNames: Iterable<string>,
  ctx?: Partial<FeatureCtx>,
): FeatureData & { matched: string[]; matchedNames: string[] } {
  const full: FeatureCtx = {
    level,
    abilities: { ...DEFAULT_ABILITIES, ...(ctx?.abilities ?? {}) },
    className: (ctx?.className ?? className ?? '').toLowerCase(),
    weaponGroups: ctx?.weaponGroups,
    hasShield: ctx?.hasShield,
    ...(ctx?.featNames ? { featNames: ctx.featNames } : {}),
  };

  const seen = new Set<string>();
  const matched: string[] = [];
  const matchedNames: string[] = [];
  const triggers: TriggerDef[] = [];
  const modifiers: Modifier[] = [];
  const features: string[] = [];
  const auras: AuraDef[] = [];
  const powers: PowerDef[] = [];
  const notAutomated: string[] = [];
  const automated: string[] = [];

  for (const raw of grantedNames) {
    if (typeof raw !== 'string' || !raw.trim()) continue;
    const def = featureByName(raw, full.className);
    if (!def) continue;
    matchedNames.push(raw);
    if (seen.has(def.key)) continue;
    seen.add(def.key);
    matched.push(def.key);

    const data = def.build(full);
    if (data.triggers) triggers.push(...data.triggers);
    if (data.modifiers) modifiers.push(...data.modifiers);
    if (data.auras) auras.push(...data.auras);
    if (data.powers) powers.push(...data.powers);
    if (data.notAutomated) notAutomated.push(...data.notAutomated);
    if (data.automated) automated.push(...data.automated);
    for (const f of data.features ?? []) if (!features.includes(f)) features.push(f);
  }

  return {
    matched,
    matchedNames,
    ...(triggers.length ? { triggers } : {}),
    ...(modifiers.length ? { modifiers } : {}),
    ...(features.length ? { features } : {}),
    ...(auras.length ? { auras } : {}),
    ...(powers.length ? { powers } : {}),
    ...(notAutomated.length ? { notAutomated } : {}),
    ...(automated.length ? { automated } : {}),
  };
}

// ── ENG-1 stamp → engine modifiers ────────────────────────────────────────

/** BonusType (attackRiders) → ModifierType. Every name maps 1:1 except
 *  'ability', which has no ModifierType and becomes 'untyped'. */
function riderType(t: StampedRider['type']): ModifierType {
  switch (t) {
    case 'untyped': case 'enhancement': case 'feat': case 'item': case 'power':
    case 'racial': case 'proficiency': case 'shield': case 'armor':
    case 'implement': case 'morale': case 'insight': case 'circumstance':
      return t;
    case 'ability':
    default:
      return 'untyped';
  }
}

const RIDER_DEFENSES: Record<string, 'ac' | 'fort' | 'ref' | 'will'> = {
  ac: 'ac', fortitude: 'fort', fort: 'fort', reflex: 'ref', ref: 'ref', will: 'will',
};

const RIDER_KINDS = new Set(['melee', 'ranged', 'close', 'area']);

/**
 * ENG-1 stamp → engine modifiers (the feat/item attack+damage bonuses
 * already carried by every saved character).
 *
 * The predicate is the `and` of every scope the rider carries; a rider with
 * no scopes becomes `{ kind: 'always' }`. `tags` become `keyword` predicates
 * because `evalPredicate`'s keyword case matches the power's keywords AND
 * its className AND its name — exactly the tag semantics of `riderApplies`.
 * `hitAbilities` (the Tactician's Armor family, "the Hit line mentions
 * Strength") has no predicate and becomes a manual toggle.
 */
export function ridersToModifiers(riders: StampedRider[] | null | undefined,
  /** 0.8.317 (E1 fix round): the rider SOURCE's own text (the feat's benefit), where the seat has it — the damage type a
   *  manifestation's bonus deals is read off it (`manifestationDamageTypes`), never off a table. */
  opts: { sourceText?: (src: string) => string | null | undefined } = {}): Modifier[] {
  const out: Modifier[] = [];
  /** pass69 synergy GAP-3: one FEATURE may be stamped as several riders — Rogue Weapon Talent arrives three
   *  times (one per weapon bucket it can satisfy). `stackRiders`, which the SHEET uses, already folds those by
   *  source and type and keeps the highest ("a two-group weapon matching two OR buckets counts once"); the
   *  engine restore did not, so it summed all three and the roll came out +16 where the card says +14. The
   *  restore now folds them the same way: one modifier per source, type and roll, the highest value, and its
   *  predicate the OR of the scopes that were folded — so a rider still applies in every case it did. */
  const bySource = new Map<string, { mod: Modifier; scopes: Predicate[] }>();
  (riders ?? []).forEach((r, i) => {
    if (!r || (r.t !== 'attack' && r.t !== 'damage')) return;
    const parts: Predicate[] = [];

    // 0.8.305 (Staff Expertise ID_FMP_FEAT_3151): `w` records WHICH SLOT held the thing that satisfied
    // the bucket, and `requires` is the bucket's own printed word about the POWER. ANDing them refused every power
    // for a bucket whose wield-half matched the other slot: "You gain a +1 feat bonus to the attack rolls of
    // implement powers and weapon powers that you use with a staff" is stamped as two buckets, and the weapon half
    // matched the quarterstaff sitting in the IMPLEMENT slot, so the restored modifier read `implement AND weapon`
    // and never applied to anything. When `requires` is set it is the authority; `w` only speaks when it is not.
    if (!r.requires) {
      if (r.w === 'weapon') parts.push({ kind: 'keyword', any: ['weapon'] });
      else if (r.w === 'implement') parts.push({ kind: 'keyword', any: ['implement'] });
    }

    // pass69 synergy GAP-8: the rider's SOURCE names its scope when the feat was chosen for a group or a type —
    // "Weapon Focus (Polearm) (Feat)", "Weapon Expertise (Heavy Blade)", "Implement Expertise (Staff)". The
    // stamp resolves the wield at SAVE time and carries no group of its own, so the restored modifier read
    // `weapon AND weapon` and applied to any weapon attack: the number was right only until the wield changed.
    // The parenthesised qualifier is the scope the feat was taken for, and it is general over every such feat.
    for (const q of r.src.matchAll(/\(([^)]{2,30})\)/g)) {
      const t = q[1].trim().toLowerCase();
      if (BARE_WEAPON_GROUPS.has(t)) parts.push({ kind: 'weaponGroup', any: [t] });
      else if (BARE_IMPLEMENT_TYPES.has(t)) parts.push({ kind: 'implementType', any: [t] });
    }

    if (r.requires === 'weapon') parts.push({ kind: 'keyword', any: ['weapon'] });
    else if (r.requires === 'implement') parts.push({ kind: 'keyword', any: ['implement'] });

    // 0.8.305: the thing the bucket's wield-half NAMED ("weapon,staff group" → the staff group; "wand implement"
    // → the wand type). The wield itself is resolved at save, so without this the restored modifier carried no
    // scope at all and Staff Expertise's +1 would reach a wand, or Wand Expertise's a rod. GAP-8's read of the
    // parenthesised source name stays for stamps made before these fields existed.
    if (r.wg?.length) parts.push({ kind: 'weaponGroup', any: [...r.wg] });
    if (r.it?.length) parts.push({ kind: 'implementType', any: [...r.it] });

    const kinds = (r.kinds ?? []).filter(k => RIDER_KINDS.has(k));
    if (kinds.length) parts.push({ kind: 'attackType', any: kinds as Array<'melee' | 'ranged' | 'close' | 'area'> });

    if (r.basic) parts.push({ kind: 'basic', which: r.basic });

    if (r.usage) {
      const u = r.usage === 'at-will' || r.usage === 'atwill' ? 'atWill'
        : r.usage === 'encounter' ? 'encounter'
          : r.usage === 'daily' ? 'daily' : null;
      if (u) parts.push({ kind: 'usage', any: [u] });
    }

    // pass69 synergy GAP-8: a tag that names a WEAPON GROUP or an IMPLEMENT TYPE is a scope on the thing HELD,
    // not on the power's own words. Read as a keyword it tested the power's keywords, class and name — none of
    // which ever says "polearm" — so a restored Weapon Focus (Polearm) rider collapsed to `weapon AND weapon`
    // and applied to any weapon attack. The number was right only because the stamp is recomputed for the
    // weapon held at save time; a weapon swapped mid-encounter kept the wrong bonus.
    for (const tag of r.tags ?? []) {
      if (!tag) continue;
      const t = tag.toLowerCase();
      if (BARE_WEAPON_GROUPS.has(t)) parts.push({ kind: 'weaponGroup', any: [t] });
      else if (BARE_IMPLEMENT_TYPES.has(t)) parts.push({ kind: 'implementType', any: [t] });
      // 0.8.353 (T-FIGHTER15 — a user's Wx7JAanaLitklacPXR9u, "Kensei Focus Glaive": "+1 Glaive,weapon:attack"): a tag is the
      // stamp's flex token — "exact wield name, weapon property, class name, power name, or keyword" — left as a tag when the
      // wield did not answer it at save (an enchanted glaive is named "Magic Weapon +4 Glaive" there). Read as a keyword
      // only, the weapon NAME never matched (the power's keywords, class and name never say "glaive"), so the chosen weapon's
      // +1 reached no attack. On a weapon-scoped rider ("…,weapon"), the weapon in hand by that name answers it too
      // (`riderTagPredicate`); a tag on any other rider (a damage type, a class name) stays the keyword it was.
      else parts.push(r.requires === 'weapon' || r.w === 'weapon' ? riderTagPredicate(tag) : { kind: 'keyword', any: [tag] });
    }

    if (r.defense) {
      const d = RIDER_DEFENSES[r.defense.toLowerCase()];
      if (d) parts.push({ kind: 'vsDefense', any: [d] });
    }

    if (r.hitAbilities?.length) {
      parts.push({ kind: 'manual', label: `the power's Hit line uses ${r.hitAbilities.join(' and ')}` });
    }
    // 0.8.317 (E1, Shocking Flame): a genasi with two manifestations says which one is up — a toggle on the seat, one
    // the grammar understood (E1 fix round: `toggle`), so it is offered even inside the rider's other scopes.
    if (r.man) parts.push({ kind: 'manual', label: `Manifesting ${r.man}`, toggle: true });
    // E1 fix round: the type that manifestation's bonus deals, as the source prints it.
    const manifestation = r.mf ?? r.man;
    const damageType = r.t === 'damage' && manifestation ? manifestationDamageTypes(opts.sourceText?.(r.src))[manifestation] : undefined;

    // 0.8.305: the same leaf can arrive twice (GAP-8's parenthesised source name and the stamp's own `wg`/`it`
    // both say "heavy blade"); one of each keeps the card's reason line readable.
    const seenLeaf = new Set<string>();
    const unique = parts.filter(p => { const k = JSON.stringify(p); if (seenLeaf.has(k)) return false; seenLeaf.add(k); return true; });
    const predicate: Predicate = unique.length === 0 ? { kind: 'always' } : unique.length === 1 ? unique[0] : { kind: 'and', all: unique };
    // 0.8.317 (E1): one modifier per manifestation, each its own toggle and its own damage type.
    const key = `${r.src}|${riderType(r.type)}|${r.t}${r.man ? `|${r.man}` : ''}`;
    const seen = bySource.get(key);
    if (!seen) {
      // 0.8.330: an untyped rider and a compiled feature's modifier for the same bonus (Rogue Weapon Talent's +1 with
      // daggers) share this key, so the roll counts the bonus once whichever of them holds.
      bySource.set(key, { mod: { id: `rider:${i}:${r.t}`, stackingKey: `rider:${r.src}`, source: r.man ? `${r.src} — ${r.man}` : r.src, applies: r.t, type: riderType(r.type), value: r.v, predicate, ...(damageType?.length ? { damageType: [...damageType] } : {}) }, scopes: [predicate] });
      return;
    }
    // Same feature, same bonus type, same roll: the highest value stands, and the scopes widen to their union.
    if (r.v > seen.mod.value) seen.mod.value = r.v;
    if (!seen.scopes.some(q => JSON.stringify(q) === JSON.stringify(predicate))) seen.scopes.push(predicate);
  });
  for (const { mod, scopes } of bySource.values()) {
    // An `always` scope among them makes the union unconditional; otherwise the union is the OR.
    out.push(scopes.some(q => q.kind === 'always') ? { ...mod, predicate: { kind: 'always' } }
      : scopes.length === 1 ? mod : { ...mod, predicate: { kind: 'or', any: scopes } });
  }
  return out;
}
