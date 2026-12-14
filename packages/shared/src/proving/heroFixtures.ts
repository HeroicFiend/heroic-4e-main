/**
 * Hero archetype fixtures — real PHB1-shaped characters as engine `PcSetup`s
 * (ENCOUNTER-ENGINE-PLAN.md §3.18, Session B sim battery).
 *
 *   heroSetup('defender', 5, { id: 'h1', pos })  → a level-5 fighter
 *   heroParty(5, defaultParty(4), positions)     → a balanced party of four
 *   heroSummary(setup)                           → the sweep's printout row
 *
 * These are DATA, not a brain: nothing here decides anything. They exist so
 * the battery can run "500+ delves per tier × party size" against creatures
 * whose numbers are the ones a real table would bring.
 *
 * ── Conventions ──────────────────────────────────────────────────────────
 *
 * 1. Numbers are PRE-RESOLVED, exactly as the VTT sheet hands them to the
 *    engine: `attack.bonus` is the whole workup (half level + ability mod +
 *    proficiency + enhancement + expertise) and defenses are the finished
 *    totals. The engine adds only situational math on top.
 *
 * 2. Weapon damage rides `{ weaponDice: N, ability: 'str' }`; the engine
 *    substitutes `Combatant.weapon.dieExpr` AND adds `weapon.enhancement`,
 *    so the enhancement bonus must NOT also be baked into the DamageSpec.
 *    Implement damage rides `{ dice: '2d8', ability: 'int' }`, which the
 *    engine does NOT enhance — those characters carry an `enhancement`
 *    damage `Modifier` gated on the `implement` keyword instead.
 *
 * 3. Every place RAW could not be expressed in the `Effect` grammar is
 *    listed in `HERO_FIXTURE_NOTES` (and commented at the site). Nothing is
 *    silently approximated, and no fixture power carries `notAutomated` —
 *    the sim must never spend a round emitting NotAutomated events.
 *
 * Shared code: never imports from packages/client.
 */

import type {
  AbilityKey, Controller, DamageSpec, DefenseKey, Effect, Modifier, PcSetup,
  PowerDef, TriggerDef, WeaponInfo,
} from '../combat/types.js';
import { classFeaturesFor } from '../combat/featureOverrides.js';

/**
 * Healing Word's own printed progression (PHB, ID_FMP_POWER_1455): "regain 1d6 additional hit points",
 * then 2d6 at 6th, 3d6 at 11th, 4d6 at 16th, 5d6 at 21st, 6d6 at 26th. The fixture builds this card by
 * hand rather than through the compiler, so it carries the numbers itself. It used to import them from
 * the compiler's `healWordDice`, a table that was applied to six other cards by NAME and was wrong for
 * three of them (§ 0.8.308); the table is gone and every real card now compiles from its own text.
 */
const healingWordDice = (level: number): string => `${1 + [6, 11, 16, 21, 26].filter(t => level >= t).length}d6`;

// ── Public shape ──────────────────────────────────────────────────────────

export type HeroArchetype = 'striker' | 'defender' | 'leader' | 'controller';

/** The levels the sim battery sweeps: one per heroic-tier power step, then the paragon and epic steps the
 *  delve's tiers above 10 are proven at (Update 1, S12). */
export const HERO_LEVELS: readonly number[] = [1, 3, 5, 7, 10, 15, 25];
/** The heroic steps alone (the balance envelopes of §3.18 were tuned on these). */
export const HERO_LEVELS_HEROIC: readonly number[] = [1, 3, 5, 7, 10];

export const ARCHETYPE_CLASS: Record<HeroArchetype, string> = {
  striker: 'ranger',
  defender: 'fighter',
  leader: 'cleric',
  controller: 'wizard',
};

export const HERO_ARCHETYPES: readonly HeroArchetype[] = ['defender', 'striker', 'leader', 'controller'];

export interface HeroBase {
  id: string;
  name?: string;
  pos: { x: number; y: number; elev: number };
  controller?: Controller;
  roomId?: string | null;
  consumables?: PcSetup['consumables'];
}

/**
 * Every RAW clause these fixtures could not express in the engine's
 * `Effect` / `TargetSpec` grammar, and every deliberate divergence. The doc
 * generator lists this verbatim; the sim's calibration report should too.
 */
export const HERO_FIXTURE_NOTES: string[] = [
  // ── grammar gaps (Appendix D shaped) ──────────────────────────────────
  'EffectWho has no "one adjacent enemy other than the target": Cleave\'s splash uses '
  + '`who: "eachAdjacentEnemy"`, so it hits EVERY adjacent enemy — including the primary '
  + 'target, which takes Str-mod damage on top of its 1[W]+Str. Cleave over-performs by '
  + '(adjacent enemies) × Str mod per hit.',
  'EffectWho "ally" resolves to `env.targetId` (resolveWho in engine/effects.ts), which for '
  + 'an enemy-targeting power is the ENEMY. Every "one ally …" rider on an attack therefore '
  + 'uses `eachAdjacentAlly` (Lance of Faith\'s +2 attack, Sacred Flame\'s temp hp) or '
  + '`self` (Healing Strike\'s surge) instead — the RAW "one ally within 5 squares" choice '
  + 'is not expressible without buffing the monster.',
  'Lance of Faith grants its ally bonus as a blanket `attackBonus` condition: RAW it applies '
  + 'only to attacks AGAINST the lanced target, and only for one ally. The fixture gives '
  + 'every adjacent ally +2 to all attacks until the end of the cleric\'s next turn.',
  'Sacred Flame\'s "one ally … gains temp hp OR makes a saving throw" loses the choice: the '
  + 'fixture always grants the temp hp, to each adjacent ally.',
  'Daunting Light\'s "an ally gains combat advantage against the target" becomes `grantCA` on '
  + 'the target, i.e. the target grants CA to EVERYONE until the end of the cleric\'s next turn.',
  'Beacon of Hope\'s "you and each ally in the burst regain 5 hit points" heals only the '
  + 'cleric (`who: "self"`). An `eachAllyInArea` heal in an Effect line is re-applied once per '
  + 'attack target, so a 3-enemy burst would heal 15 — the engine has no once-per-power '
  + 'area effect hook. Its "+5 to your healing powers for the encounter" has no hook at all.',
  'Consecrated Ground keeps only the enemy half: `ZoneEffects.filter` is single-valued and '
  + 'the sustain bookkeeping tracks one zone per power, so the allies-regain-hp half is '
  + 'dropped. The zone is also STATIC — RAW it is centred on (and moves with) the cleric.',
  'Rain of Steel is a `stance` plus a static `closeBurst 1` zone anchored where the fighter '
  + 'stood when he entered it (RAW: an aura that follows him). A `PcSetup.aura` would be the '
  + 'closer shape but is always-on, which would hand the defender free damage from round 1 '
  + 'without ever spending the daily.',
  'Force Orb and Acid Arrow resolve their secondary "each creature adjacent to the target" '
  + 'attack as AUTOMATIC damage on `targetAlliesAdjacent` (no attack roll, and only the '
  + 'target\'s own allies — an adjacent PC is spared).',
  'Come and Get It pulls AFTER its attack resolves (Effect lines run after the attack in '
  + 'usePowerNow) and targets every enemy in burst 3 rather than "each enemy you pulled '
  + 'adjacent". Net effect is close to RAW because the burst already covers the pull radius.',
  'Tide of Iron\'s shift is a plain `shift 1` — "into the square the target just vacated" is '
  + 'not expressible; the engine picks the square.',
  'Hit and Run\'s "you do not provoke from the target when you move away" is approximated as '
  + 'a free `shift 1`.',
  'Two-Wolf Pounce\'s per-hit shift is actor-scoped, so it fires once even when both attacks '
  + 'hit. Cut and Run\'s shift is an Effect line and always fires.',
  'Brute Strike is not `reliable`: PowerUsage has no "not expended on a miss" form, so a '
  + 'missed Brute Strike is spent. The defender\'s daily throughput is understated.',
  'Rain of Blows makes exactly two attacks. RAW it makes three with a light blade or a monk '
  + 'weapon; the fixture wields a longsword, so two is correct for this build.',
  'Twin Strike rolls both attacks with the MAIN hand: `weaponFor` only switches to the '
  + 'off-hand when the command passes `options.weapon = "offHand"`, which no fixture does. '
  + 'The two-blade ranger\'s short sword is carried but never swung (longsword 1d8 vs the '
  + 'RAW 1d8 + 1d6 pair — a small over-count on the second attack).',
  'Area and close powers target `filter: "enemy"` even where RAW says "each creature in '
  + 'burst" (Scorching Burst, Thunderwave, Fireball, Flame Strike, Ice Storm). The hero bot '
  + 'is therefore incapable of friendly fire; a friendly-fire-aware brain would need '
  + '`filter: "creature"` plus `friendlyFire: true`.',
  // ── engine behaviour the fixtures inherit ─────────────────────────────
  'Healer\'s Lore is registered (classFeaturesFor) but INERT: `heal()` applies healing '
  + 'modifiers only when `predicate.kind === "always"`, and the registry scopes it with a '
  + '`keyword: ["healing"]` predicate. Every cleric heal in the battery is short by the '
  + 'cleric\'s Wisdom modifier until the engine evaluates healing predicates.',
  'Combat Challenge marks EVERY enemy the fighter hits (the registry\'s afterAttack trigger); '
  + 'RAW the mark is optional and lands on one target of a multi-target attack.',
  'Hunter\'s Quarry rides the FIRST qualifying hit of the round; RAW the ranger picks which '
  + 'hit carries the dice after all attacks are rolled.',
  // ── build choices ─────────────────────────────────────────────────────
  'The fighter and the wizard carry three at-wills each (Cleave / Reaping Strike / Tide of '
  + 'Iron; Magic Missile / Scorching Burst / Thunderwave). PHB1 grants two — the extra one '
  + 'is deliberate, so the bot always has a single-target, a splash and a control option and '
  + 'the battery is not measuring a power-selection accident.',
  'Magic Missile is the PHB1 attack-roll version (Int vs Reflex, 2d4 + Int force), not the '
  + 'Essentials auto-hit errata.',
  'Flame Strike carries ongoing 5 fire (save ends) per the fixture spec; RAW Flame Strike '
  + 'deals its damage and halves on a miss with no ongoing.',
  'No racial powers, no feats beyond Weapon/Implement Expertise (+1 attack from level 5, +2 from 15, +3 from '
  + '25), no magic-item powers, no second wind power entry (the engine\'s SecondWind command covers '
  + 'it), and no ranged basic attack for the two-blade ranger.',
  // ── paragon and epic (Update 1, S12) ───────────────────────────────────
  'Above level 10 the fixture is the same character grown, not a rebuilt one: no paragon path, no epic '
  + 'destiny, no L17/L19/L27/L29 powers and no utilities. It gains one encounter and one daily per tier, read '
  + 'from the compendium cards — the fighter Anvil of Doom (13), Unerring Blow (15), Skullcrusher (23) and Reign '
  + 'of Terror (25); the ranger Armor Splinter, Stunning Steel, Flickering Blades and Circling Cascade; the cleric '
  + 'Plague of Doom, Holy Spark, Haunting Strike and Sacred Word; the wizard Thunderlance, Blast of Cold, '
  + 'Thunderclap and Necrotic Web — and the numbers scale: half level, the +1/+1 bumps at 14, 18, 24 and 28, '
  + '+1 to every ability at 11 and 21, enhancement +3/+4/+5/+6 from 12/17/22/27 (armour from 14/19/24/29), and '
  + 'every at-will attack\'s dice doubled from level 21 (PHB p.54).',
  'Reign of Terror marks only its target (RAW: every enemy you can see) and, like Brute Strike, is not '
  + 'reliable. Unerring Blow\'s heavy-blade rider is folded into the attack bonus (+Dex). Holy Spark\'s '
  + '"allies of the target take 2d10 while the ongoing lasts" is dropped. Haunting Strike\'s +2 to the next '
  + 'attack against the target is dropped. Armor Splinter applies its Wisdom AC penalty per hit (RAW once) and '
  + 'the extra 2 when both hit. Flickering Blades\' Dexterity attack is the workup with Dex in place of Str. '
  + 'Necrotic Web\'s zone slows on a start of turn (save ends) and lasts the encounter '
  + 'unsustained; its damage is the card\'s.',
];

// ── Small math ────────────────────────────────────────────────────────────

const ABILITY_KEYS: readonly AbilityKey[] = ['str', 'con', 'dex', 'int', 'wis', 'cha'];

const mod = (score: number): number => Math.floor((score - 10) / 2);
const halfLevel = (level: number): number => Math.floor(level / 2);

/** Weapon / implement enhancement by level (L1 +0, L3/L5 +1, L7/L10 +2, then +3/+4/+5/+6 from 12/17/22/27 —
 *  the treasure-parcel expectation of a weapon one step ahead of the armour). */
export const weaponEnhancement = (level: number): number =>
  (level >= 27 ? 6 : level >= 22 ? 5 : level >= 17 ? 4 : level >= 12 ? 3 : level >= 7 ? 2 : level >= 3 ? 1 : 0);
/** Armour + neck enhancement by level (L1/L3 +0, L5/L7 +1, L10 +2, then +3/+4/+5/+6 from 14/19/24/29). */
export const armorEnhancement = (level: number): number =>
  (level >= 29 ? 6 : level >= 24 ? 5 : level >= 19 ? 4 : level >= 14 ? 3 : level >= 10 ? 2 : level >= 5 ? 1 : 0);
/** Weapon / Implement Expertise: +1 to attack rolls from level 5, +2 from 15, +3 from 25. */
const expertise = (level: number): number => (level >= 25 ? 3 : level >= 15 ? 2 : level >= 5 ? 1 : 0);

/** The last level a fixture is built at (the delve's tiers stop at 30). */
export const HERO_MAX_LEVEL = 30;

function assertLevel(level: number): void {
  if (!Number.isInteger(level) || level < 1 || level > HERO_MAX_LEVEL) {
    throw new Error(`[heroFixtures] level ${level} is out of range: these fixtures run levels 1–${HERO_MAX_LEVEL}`);
  }
}

/** Average of a dice expression ("2d8+3" → 12). Integers and NdM only. */
function avgDiceExpr(expr: string | undefined | null): number {
  if (!expr) return 0;
  let total = 0;
  const re = /([+-])?\s*(?:(\d*)d(\d+)|(\d+))/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(expr)) !== null) {
    const sign = m[1] === '-' ? -1 : 1;
    if (m[3]) {
      const n = m[2] ? parseInt(m[2], 10) : 1;
      total += sign * n * (parseInt(m[3], 10) + 1) / 2;
    } else if (m[4]) {
      total += sign * parseInt(m[4], 10);
    }
  }
  return total;
}

// ── Ability arrays ────────────────────────────────────────────────────────

type Abilities = Record<AbilityKey, number>;

interface AbilityPlan {
  /** The level-1 array (22-point buy plus the racial +2/+2). */
  base: Abilities;
  /** The two abilities the +1/+1 level bumps go to (levels 4, 8, 14, 18, 24 and 28). */
  bumps: [AbilityKey, AbilityKey];
}

function abilitiesAt(plan: AbilityPlan, level: number): Abilities {
  const out: Abilities = { ...plan.base };
  const bumps = [4, 8, 14, 18, 24, 28].filter(l => level >= l).length;
  for (let i = 0; i < bumps; i++) for (const k of plan.bumps) out[k] += 1;
  // Levels 11 and 21: +1 to every ability score (PHB p.29).
  const all = [11, 21].filter(l => level >= l).length;
  for (const k of ABILITY_KEYS) out[k] += all;
  return out;
}

/** Multiply every die count in a dice expression ("2d4+3" → "4d4+3" for a factor of 2). */
function scaleDiceExpr(expr: string, factor: number): string {
  return expr.replace(/(\d*)d(\d+)/g, (_m, n: string, sides: string) => `${(n ? parseInt(n, 10) : 1) * factor}d${sides}`);
}

/** PHB p.54: at 21st level an at-will attack power's damage dice double (1[W] → 2[W], 2d4 → 4d4). Applied to the
 *  power's own hit damage (not a rider's automatic splash, not a flat number). */
export function epicAtWillDice(powers: PowerDef[], level: number): PowerDef[] {
  if (level < 21) return powers;
  return powers.map(p => {
    if (p.usage.kind !== 'atWill' || p.kind !== 'attack' || !p.attack) return p;
    const hit = p.hit.map((e): Effect => {
      if (e.kind !== 'damage' || e.damage.auto || (e.who != null && e.who !== 'target')) return e;
      const d = { ...e.damage };
      if (d.weaponDice) d.weaponDice *= 2;
      if (d.dice) d.dice = scaleDiceExpr(d.dice, 2);
      return { ...e, damage: d };
    });
    return { ...p, hit };
  });
}

// ── Class chassis ─────────────────────────────────────────────────────────

interface ClassChassis {
  className: string;
  role: HeroArchetype;
  hpBase: number;
  hpPerLevel: number;
  surges: number;
  /** Armour bonus (scale 7, chain 6, leather 2, cloth 0). */
  armor: number;
  /** Light armour adds the better of the Dex/Int modifier to AC. */
  lightArmor: boolean;
  /** A heavy shield: +2 AC and +2 Reflex. */
  shield: boolean;
  speed: number;
  /** Class defence bonuses. */
  fort: number;
  ref: number;
  will: number;
  /** Trained Perception (ranger) adds +5. */
  trainedPerception: boolean;
  abilities: AbilityPlan;
  /** Class-feature names handed to `classFeaturesFor`. */
  featureNames: string[];
}

const CHASSIS: Record<HeroArchetype, ClassChassis> = {
  defender: {
    className: 'fighter', role: 'defender',
    hpBase: 15, hpPerLevel: 6, surges: 9,
    armor: 7, lightArmor: false, shield: true, speed: 5,
    fort: 2, ref: 0, will: 0, trainedPerception: false,
    abilities: { base: { str: 18, con: 14, dex: 13, int: 10, wis: 13, cha: 8 }, bumps: ['str', 'con'] },
    featureNames: ['Combat Challenge', 'Combat Superiority'],
  },
  striker: {
    className: 'ranger', role: 'striker',
    hpBase: 12, hpPerLevel: 5, surges: 6,
    armor: 2, lightArmor: true, shield: false, speed: 6,
    fort: 1, ref: 1, will: 0, trainedPerception: true,
    abilities: { base: { str: 18, con: 13, dex: 16, int: 10, wis: 13, cha: 8 }, bumps: ['str', 'dex'] },
    featureNames: ["Hunter's Quarry"],
  },
  leader: {
    className: 'cleric', role: 'leader',
    hpBase: 12, hpPerLevel: 5, surges: 7,
    armor: 6, lightArmor: false, shield: false, speed: 5,
    fort: 0, ref: 0, will: 2, trainedPerception: false,
    abilities: { base: { str: 16, con: 13, dex: 10, int: 10, wis: 18, cha: 12 }, bumps: ['wis', 'str'] },
    featureNames: ["Healer's Lore"],
  },
  controller: {
    className: 'wizard', role: 'controller',
    hpBase: 10, hpPerLevel: 4, surges: 6,
    armor: 0, lightArmor: true, shield: false, speed: 6,
    fort: 0, ref: 0, will: 2, trainedPerception: false,
    abilities: { base: { str: 10, con: 14, dex: 14, int: 18, wis: 13, cha: 8 }, bumps: ['int', 'wis'] },
    featureNames: [],
  },
};

// ── Gear ──────────────────────────────────────────────────────────────────

const weapon = (
  name: string, dieExpr: string, groups: string[], properties: string[],
  enhancement: number, extra: Partial<WeaponInfo> = {},
): WeaponInfo => ({ name, dieExpr, groups, properties, enhancement, ...extra });

// ── Power builder ─────────────────────────────────────────────────────────

/** A PowerDef with every field defaulted (the engine reads all of them). */
function def(p: Partial<PowerDef> & { id: string; name: string }): PowerDef {
  return {
    id: p.id,
    name: p.name,
    action: p.action ?? 'standard',
    usage: p.usage ?? { kind: 'atWill' },
    keywords: p.keywords ?? [],
    kind: p.kind ?? (p.attack ? 'attack' : 'utility'),
    area: p.area ?? { kind: 'melee', reach: 1, weapon: true },
    targets: p.targets ?? { count: 'one', filter: 'creature' },
    ...(p.attack ? { attack: p.attack } : {}),
    hit: p.hit ?? [],
    miss: p.miss ?? [],
    effect: p.effect ?? [],
    ...(p.trigger ? { trigger: p.trigger } : {}),
    ...(p.secondary ? { secondary: p.secondary } : {}),
    ...(p.bothHit ? { bothHit: p.bothHit } : {}),
    ...(p.sustain ? { sustain: p.sustain } : {}),
    ...(p.basic ? { basic: p.basic } : {}),
    ...(p.chargeable ? { chargeable: true } : {}),
    ...(p.oncePerRound ? { oncePerRound: true } : {}),
    ...(p.requirement ? { requirement: p.requirement } : {}),
    ...(p.special ? { special: p.special } : {}),
    ...(p.className ? { className: p.className } : {}),
    ...(p.level != null ? { level: p.level } : {}),
    ...(p.modifiers ? { modifiers: p.modifiers } : {}),
    ...(p.friendlyFire ? { friendlyFire: true } : {}),
  };
}

type DamageWho = NonNullable<Extract<Effect, { kind: 'damage' }>['who']>;

const dmg = (d: DamageSpec, who?: DamageWho): Effect =>
  ({ kind: 'damage', damage: d, ...(who ? { who } : {}) });

// ── The build context ─────────────────────────────────────────────────────

interface BuildCtx {
  id: string;
  level: number;
  ab: Abilities;
  m: Record<AbilityKey, number>;
  /** Attack workup for weapon powers (half level + ability + prof + enh + expertise). */
  weaponAttack: number;
  /** Attack workup for implement powers. */
  implementAttack: number;
  surgeValue: number;
}

// ═══ FIGHTER — defender ═══════════════════════════════════════════════════

function fighterPowers(c: BuildCtx): PowerDef[] {
  const { id, level, m } = c;
  const atk = c.weaponAttack;
  const base = { className: 'fighter', keywords: ['martial', 'weapon'] };
  const melee = { kind: 'melee' as const, reach: 1, weapon: true };
  const oneCreature = { count: 'one' as const, filter: 'creature' as const };
  const vsAc = { vs: 'ac' as const, bonus: atk, kind: 'melee' as const, weapon: true };
  const powers: PowerDef[] = [];

  powers.push(def({
    ...base, id: `${id}-mba`, name: 'Melee Basic Attack', basic: 'melee', chargeable: true,
    area: melee, targets: oneCreature, attack: vsAc,
    hit: [dmg({ weaponDice: 1, ability: 'str', type: [] })],
  }));

  // Cleave — "1[W] + Str damage, and an enemy adjacent to you other than
  // the target takes damage equal to your Strength modifier." The grammar
  // has no "one adjacent enemy other than the target" (see the notes).
  powers.push(def({
    ...base, id: `${id}-cleave`, name: 'Cleave', level: 1,
    area: melee, targets: oneCreature, attack: vsAc,
    hit: [
      dmg({ weaponDice: 1, ability: 'str', type: [] }),
      dmg({ flat: Math.max(0, m.str), type: [] }, 'eachAdjacentEnemy'),
    ],
  }));

  // Reaping Strike — "Miss: half your Strength modifier damage (your full
  // Strength modifier with a two-handed weapon)." This build is sword+board.
  powers.push(def({
    ...base, id: `${id}-reaping-strike`, name: 'Reaping Strike', level: 1,
    area: melee, targets: oneCreature, attack: vsAc,
    hit: [dmg({ weaponDice: 1, ability: 'str', type: [] })],
    miss: [dmg({ flat: Math.max(0, Math.floor(m.str / 2)), type: [] }, 'target')],
  }));

  // Tide of Iron — push 1 and shift into the vacated square (the engine
  // picks the shift destination).
  powers.push(def({
    ...base, id: `${id}-tide-of-iron`, name: 'Tide of Iron', level: 1,
    requirement: 'You must be using a shield.',
    area: melee, targets: oneCreature, attack: vsAc,
    hit: [
      dmg({ weaponDice: 1, ability: 'str', type: [] }),
      { kind: 'forcedMove', move: 'push', squares: 1, who: 'target' },
      { kind: 'shift', squares: 1, who: 'self' },
    ],
  }));

  // L1 encounter — Spinning Sweep.
  powers.push(def({
    ...base, id: `${id}-spinning-sweep`, name: 'Spinning Sweep', level: 1,
    usage: { kind: 'encounter' },
    area: melee, targets: oneCreature, attack: vsAc,
    hit: [dmg({ weaponDice: 1, ability: 'str', type: [] }), { kind: 'knockProne', who: 'target' }],
  }));

  // L3 encounter — Rain of Blows: one creature, two attacks.
  if (level >= 3) {
    powers.push(def({
      ...base, id: `${id}-rain-of-blows`, name: 'Rain of Blows', level: 3,
      usage: { kind: 'encounter' },
      area: melee, targets: { count: 'one', filter: 'creature', attacksPerTarget: 2 }, attack: vsAc,
      hit: [dmg({ weaponDice: 1, ability: 'str', type: [] })],
    }));
  }

  // L7 encounter — Come and Get It: burst 3, pull 2, then 1[W] + Str.
  if (level >= 7) {
    powers.push(def({
      ...base, id: `${id}-come-and-get-it`, name: 'Come and Get It', level: 7,
      usage: { kind: 'encounter' },
      area: { kind: 'closeBurst', size: 3 },
      targets: { count: 'each', filter: 'enemy' },
      attack: { vs: 'ac', bonus: atk, kind: 'close', weapon: true },
      hit: [dmg({ weaponDice: 1, ability: 'str', type: [] })],
      effect: [{ kind: 'forcedMove', move: 'pull', squares: 2, who: 'eachEnemyInArea' }],
    }));
  }

  // L1 daily — Brute Strike (reliable is not modelled).
  powers.push(def({
    ...base, id: `${id}-brute-strike`, name: 'Brute Strike', level: 1,
    usage: { kind: 'daily' }, special: 'Reliable.',
    area: melee, targets: oneCreature, attack: vsAc,
    hit: [dmg({ weaponDice: 3, ability: 'str', type: [] })],
  }));

  // L5 daily — Rain of Steel: a stance plus a static burst-1 zone.
  if (level >= 5) {
    powers.push(def({
      ...base, id: `${id}-rain-of-steel`, name: 'Rain of Steel', level: 5,
      usage: { kind: 'daily' }, keywords: ['martial', 'stance', 'weapon'],
      area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
      effect: [
        { kind: 'stance', label: 'Rain of Steel', modifiers: [] },
        {
          kind: 'zone', label: 'Rain of Steel',
          shape: { kind: 'closeBurst', size: 1 },
          effects: { onStartTurn: [dmg({ weaponDice: 1, type: [] })], filter: 'enemy' },
          duration: 'encounter',
        },
      ],
    }));
  }

  // L9 daily — Victorious Surge (available from level 9, so at the L10 tier).
  if (level >= 9) {
    powers.push(def({
      ...base, id: `${id}-victorious-surge`, name: 'Victorious Surge', level: 9,
      usage: { kind: 'daily' },
      area: melee, targets: oneCreature, attack: vsAc,
      hit: [
        dmg({ weaponDice: 3, ability: 'str', type: [] }),
        { kind: 'heal', surge: false, amount: c.surgeValue, who: 'self' },
      ],
    }));
  }

  // ── Paragon and epic (Update 1, S12): one encounter and one daily per tier, from the compendium cards ──
  if (level >= 13) {
    powers.push(def({
      ...base, id: `${id}-anvil-of-doom`, name: 'Anvil of Doom', level: 13,
      usage: { kind: 'encounter' },
      area: melee, targets: oneCreature, attack: vsAc,
      hit: [dmg({ weaponDice: 2, ability: 'str', type: [] }), { kind: 'condition', condition: 'dazed', duration: 'eont', who: 'target' }],
    }));
  }
  if (level >= 15) {
    // Unerring Blow — Str vs. Reflex; "with a light blade, heavy blade or spear, +Dex to the attack roll" (the
    // longsword is a heavy blade, so the bonus is folded into the workup); half damage on a miss.
    powers.push(def({
      ...base, id: `${id}-unerring-blow`, name: 'Unerring Blow', level: 15,
      usage: { kind: 'daily' },
      area: melee, targets: oneCreature, attack: { ...vsAc, vs: 'ref', bonus: atk + Math.max(0, m.dex) },
      hit: [dmg({ weaponDice: 3, ability: 'str', type: [], halfOnMiss: true })],
    }));
  }
  if (level >= 23) {
    powers.push(def({
      ...base, id: `${id}-skullcrusher`, name: 'Skullcrusher', level: 23,
      usage: { kind: 'encounter' },
      area: melee, targets: oneCreature, attack: vsAc,
      hit: [dmg({ weaponDice: 4, ability: 'str', type: [] }), { kind: 'condition', condition: 'dazed', duration: 'eont', who: 'target' }],
    }));
  }
  if (level >= 25) {
    // Reign of Terror — 6[W] + Str; the mark lands on the target only (see the notes); reliable is not expressible.
    powers.push(def({
      ...base, id: `${id}-reign-of-terror`, name: 'Reign of Terror', level: 25,
      usage: { kind: 'daily' },
      area: melee, targets: oneCreature, attack: vsAc,
      hit: [dmg({ weaponDice: 6, ability: 'str', type: [] }), { kind: 'mark', duration: 'eont', who: 'target' }],
    }));
  }
  return powers;
}

// ═══ RANGER — striker (two-blade) ═════════════════════════════════════════

function rangerPowers(c: BuildCtx): PowerDef[] {
  const { id, level } = c;
  const atk = c.weaponAttack;
  const base = { className: 'ranger', keywords: ['martial', 'weapon'] };
  const melee = { kind: 'melee' as const, reach: 1, weapon: true };
  const vsAc = { vs: 'ac' as const, bonus: atk, kind: 'melee' as const, weapon: true };
  const closeVsAc = { vs: 'ac' as const, bonus: atk, kind: 'close' as const, weapon: true };
  const burst1 = { kind: 'closeBurst' as const, size: 1 };
  const eachEnemy = { count: 'each' as const, filter: 'enemy' as const };
  const powers: PowerDef[] = [];

  powers.push(def({
    ...base, id: `${id}-mba`, name: 'Melee Basic Attack', basic: 'melee', chargeable: true,
    area: melee, targets: { count: 'one', filter: 'creature' }, attack: vsAc,
    hit: [dmg({ weaponDice: 1, ability: 'str', type: [] })],
  }));

  // Twin Strike — "one or two creatures; two attacks". With one chosen
  // target `attacksPerTarget` gives both swings; with two, one each.
  powers.push(def({
    ...base, id: `${id}-twin-strike`, name: 'Twin Strike', level: 1,
    area: melee, targets: { count: 'two', filter: 'creature', attacksPerTarget: 2 }, attack: vsAc,
    hit: [dmg({ weaponDice: 1, type: [] })],
  }));

  // Hit and Run — the "no opportunity attack when you move away" clause is
  // approximated as a free shift.
  powers.push(def({
    ...base, id: `${id}-hit-and-run`, name: 'Hit and Run', level: 1,
    area: melee, targets: { count: 'one', filter: 'creature' }, attack: vsAc,
    hit: [dmg({ weaponDice: 1, ability: 'str', type: [] }), { kind: 'shift', squares: 1, who: 'self' }],
  }));

  powers.push(def({
    ...base, id: `${id}-dire-wolverine-strike`, name: 'Dire Wolverine Strike', level: 1,
    usage: { kind: 'encounter' },
    area: burst1, targets: eachEnemy, attack: closeVsAc,
    hit: [dmg({ weaponDice: 1, ability: 'str', type: [] })],
  }));

  if (level >= 3) {
    powers.push(def({
      ...base, id: `${id}-cut-and-run`, name: 'Cut and Run', level: 3,
      usage: { kind: 'encounter' },
      area: melee, targets: { count: 'two', filter: 'creature', attacksPerTarget: 2 }, attack: vsAc,
      hit: [dmg({ weaponDice: 1, ability: 'str', type: [] })],
      effect: [{ kind: 'shift', squares: 2, who: 'self' }],
    }));
  }

  if (level >= 7) {
    powers.push(def({
      ...base, id: `${id}-sweeping-whirlwind`, name: 'Sweeping Whirlwind', level: 7,
      usage: { kind: 'encounter' },
      area: burst1, targets: eachEnemy, attack: closeVsAc,
      hit: [
        dmg({ weaponDice: 1, ability: 'str', type: [] }),
        { kind: 'forcedMove', move: 'push', squares: 1, who: 'target' },
        { kind: 'knockProne', who: 'target' },
      ],
    }));
  }

  powers.push(def({
    ...base, id: `${id}-jaws-of-the-wolf`, name: 'Jaws of the Wolf', level: 1,
    usage: { kind: 'daily' },
    area: melee, targets: { count: 'two', filter: 'creature', attacksPerTarget: 2 }, attack: vsAc,
    hit: [dmg({ weaponDice: 2, ability: 'str', type: [], halfOnMiss: true })],
  }));

  if (level >= 5) {
    powers.push(def({
      ...base, id: `${id}-two-wolf-pounce`, name: 'Two-Wolf Pounce', level: 5,
      usage: { kind: 'daily' },
      area: melee, targets: { count: 'two', filter: 'creature', attacksPerTarget: 2 }, attack: vsAc,
      hit: [dmg({ weaponDice: 2, ability: 'str', type: [] }), { kind: 'shift', squares: 1, who: 'self' }],
    }));
  }

  if (level >= 9) {
    powers.push(def({
      ...base, id: `${id}-swirling-leaves-of-steel`, name: 'Swirling Leaves of Steel', level: 9,
      usage: { kind: 'daily' },
      area: burst1, targets: eachEnemy, attack: closeVsAc,
      hit: [dmg({ weaponDice: 3, ability: 'str', type: [] })],
      effect: [{ kind: 'defenseBonus', value: 2, which: ['ac'], duration: 'eont', who: 'self' }],
    }));
  }

  // ── Paragon and epic (Update 1, S12): one encounter and one daily per tier, from the compendium cards ──
  const oneTwice = { count: 'one' as const, filter: 'creature' as const, attacksPerTarget: 2 };
  if (level >= 13) {
    // Armor Splinter — two attacks, 1[W] + Str each; a hit costs the target Wis to AC, both hits 2 more.
    powers.push(def({
      ...base, id: `${id}-armor-splinter`, name: 'Armor Splinter', level: 13,
      usage: { kind: 'encounter' },
      area: melee, targets: oneTwice, attack: vsAc,
      hit: [
        dmg({ weaponDice: 1, ability: 'str', type: [] }),
        { kind: 'defenseBonus', value: -Math.max(1, c.m.wis), which: ['ac'], duration: 'eont', who: 'target' },
      ],
      bothHit: [{ kind: 'defenseBonus', value: -2, which: ['ac'], duration: 'eont', who: 'target' }],
    }));
  }
  if (level >= 15) {
    // Stunning Steel — two attacks vs. Fortitude; one hit immobilizes (save ends), both stun as well; half on a miss.
    powers.push(def({
      ...base, id: `${id}-stunning-steel`, name: 'Stunning Steel', level: 15,
      usage: { kind: 'daily' },
      area: melee, targets: oneTwice, attack: { ...vsAc, vs: 'fort' },
      hit: [
        dmg({ weaponDice: 1, ability: 'str', type: [], halfOnMiss: true }),
        { kind: 'condition', condition: 'immobilized', duration: 'saveEnds', who: 'target' },
      ],
      bothHit: [{ kind: 'condition', condition: 'stunned', duration: 'saveEnds', who: 'target' }],
    }));
  }
  if (level >= 23) {
    // Flickering Blades — Dex vs. AC against up to three creatures: 3[W] + Dex, and the target takes -2 to
    // attack rolls until the end of the ranger's next turn.
    const dexAtk = atk - c.m.str + c.m.dex;
    powers.push(def({
      ...base, id: `${id}-flickering-blades`, name: 'Flickering Blades', level: 23,
      usage: { kind: 'encounter' },
      area: melee, targets: { count: 'three', filter: 'creature' }, attack: { ...vsAc, bonus: dexAtk },
      hit: [dmg({ weaponDice: 3, ability: 'dex', type: [] }), { kind: 'attackPenalty', value: 2, duration: 'eont', who: 'target' }],
    }));
  }
  if (level >= 25) {
    // Circling Cascade — shift 2 before the attack; 2[W] + Str, half on a miss.
    powers.push(def({
      ...base, id: `${id}-circling-cascade`, name: 'Circling Cascade', level: 25,
      usage: { kind: 'daily' },
      area: melee, targets: { count: 'one', filter: 'creature' }, attack: vsAc,
      hit: [dmg({ weaponDice: 2, ability: 'str', type: [], halfOnMiss: true })],
      effect: [{ kind: 'shift', squares: 2, who: 'self', timing: 'before' }],
    }));
  }
  return powers;
}

// ═══ CLERIC — leader ══════════════════════════════════════════════════════

function clericPowers(c: BuildCtx): PowerDef[] {
  const { id, level, m } = c;
  const wAtk = c.weaponAttack;
  const iAtk = c.implementAttack;
  const divine = ['divine', 'implement'];
  const powers: PowerDef[] = [];

  powers.push(def({
    id: `${id}-mba`, name: 'Melee Basic Attack', className: 'cleric', keywords: ['weapon'],
    basic: 'melee', chargeable: true,
    area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'creature' },
    attack: { vs: 'ac', bonus: wAtk, kind: 'melee', weapon: true },
    hit: [dmg({ weaponDice: 1, ability: 'str', type: [] })],
  }));

  // Lance of Faith — the "one ally gains +2 to attack the target" rider
  // lands on every adjacent ally instead (see the notes).
  powers.push(def({
    id: `${id}-lance-of-faith`, name: 'Lance of Faith', className: 'cleric', level: 1,
    keywords: [...divine, 'radiant'],
    area: { kind: 'ranged', range: 5 }, targets: { count: 'one', filter: 'creature' },
    attack: { vs: 'ref', bonus: iAtk, kind: 'ranged', implement: true },
    hit: [
      dmg({ dice: '1d8', ability: 'wis', type: ['radiant'] }),
      { kind: 'attackBonus', value: 2, duration: 'eont', who: 'eachAdjacentAlly' },
    ],
  }));

  // Sacred Flame — the ally's temp hp (RAW: "or makes a saving throw").
  powers.push(def({
    id: `${id}-sacred-flame`, name: 'Sacred Flame', className: 'cleric', level: 1,
    keywords: [...divine, 'radiant'],
    area: { kind: 'ranged', range: 5 }, targets: { count: 'one', filter: 'creature' },
    attack: { vs: 'ref', bonus: iAtk, kind: 'ranged', implement: true },
    hit: [dmg({ dice: '1d6', ability: 'wis', type: ['radiant'] })],
    effect: [{ kind: 'heal', tempHp: Math.max(1, m.wis), who: 'eachAdjacentAlly' }],
  }));

  // Healing Word — minor, twice per encounter, once per round, burst 5.
  powers.push(def({
    id: `${id}-healing-word`, name: 'Healing Word', className: 'cleric', level: 1,
    action: 'minor', usage: { kind: 'encounter', uses: 2 }, oncePerRound: true,
    keywords: ['divine', 'healing'],
    area: { kind: 'closeBurst', size: 5 }, targets: { count: 'one', filter: 'allyOrSelf' },
    effect: [{ kind: 'heal', surge: true, dice: healingWordDice(level), who: 'ally', allowUnconscious: true }],
  }));

  // L1 encounter — Healing Strike. RAW lets "you or one ally within 5" spend
  // the surge; the fixture always picks the cleric.
  powers.push(def({
    id: `${id}-healing-strike`, name: 'Healing Strike', className: 'cleric', level: 1,
    usage: { kind: 'encounter' }, keywords: ['divine', 'healing', 'radiant', 'weapon'],
    area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'creature' },
    attack: { vs: 'ac', bonus: wAtk, kind: 'melee', weapon: true },
    hit: [
      dmg({ weaponDice: 1, ability: 'str', type: ['radiant'] }),
      { kind: 'mark', duration: 'eont', who: 'target' },
      { kind: 'heal', surge: true, who: 'self' },
    ],
  }));

  if (level >= 3) {
    powers.push(def({
      id: `${id}-daunting-light`, name: 'Daunting Light', className: 'cleric', level: 3,
      usage: { kind: 'encounter' }, keywords: [...divine, 'radiant'],
      area: { kind: 'ranged', range: 10 }, targets: { count: 'one', filter: 'creature' },
      attack: { vs: 'ref', bonus: iAtk, kind: 'ranged', implement: true },
      hit: [
        dmg({ dice: '2d10', ability: 'wis', type: ['radiant'] }),
        { kind: 'grantCA', duration: 'eont', who: 'target' },
      ],
    }));
  }

  if (level >= 7) {
    powers.push(def({
      id: `${id}-searing-light`, name: 'Searing Light', className: 'cleric', level: 7,
      usage: { kind: 'encounter' }, keywords: [...divine, 'radiant'],
      area: { kind: 'ranged', range: 10 }, targets: { count: 'one', filter: 'creature' },
      attack: { vs: 'ref', bonus: iAtk, kind: 'ranged', implement: true },
      hit: [
        dmg({ dice: '3d8', ability: 'wis', type: ['radiant'] }),
        { kind: 'condition', condition: 'blinded', duration: 'eont', who: 'target' },
      ],
    }));
  }

  // L1 daily — Beacon of Hope. Only the cleric's own 5 hp survives the
  // once-per-power gap (see the notes).
  powers.push(def({
    id: `${id}-beacon-of-hope`, name: 'Beacon of Hope', className: 'cleric', level: 1,
    usage: { kind: 'daily' }, keywords: ['divine', 'healing', 'implement'],
    area: { kind: 'closeBurst', size: 3 }, targets: { count: 'each', filter: 'enemy' },
    attack: { vs: 'will', bonus: iAtk, kind: 'close', implement: true },
    hit: [{ kind: 'condition', condition: 'weakened', duration: 'eont', who: 'target' }],
    effect: [{ kind: 'heal', amount: 5, who: 'self' }],
  }));

  // L5 daily — Consecrated Ground (enemy half only; static zone).
  if (level >= 5) {
    powers.push(def({
      id: `${id}-consecrated-ground`, name: 'Consecrated Ground', className: 'cleric', level: 5,
      usage: { kind: 'daily' }, keywords: ['divine', 'healing', 'implement', 'zone'],
      sustain: 'minor',
      area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
      effect: [{
        kind: 'zone', label: 'Consecrated Ground',
        shape: { kind: 'closeBurst', size: 1 },
        effects: { onStartTurn: [dmg({ flat: 5, type: ['radiant'] })], filter: 'enemy' },
        duration: 'sustainMinor',
      }],
    }));
  }

  // L9 daily — Flame Strike (ongoing 5 fire per the fixture spec).
  if (level >= 9) {
    powers.push(def({
      id: `${id}-flame-strike`, name: 'Flame Strike', className: 'cleric', level: 9,
      usage: { kind: 'daily' }, keywords: ['divine', 'fire', 'implement'],
      area: { kind: 'areaBurst', size: 2, within: 10 }, targets: { count: 'each', filter: 'enemy' },
      attack: { vs: 'ref', bonus: iAtk, kind: 'area', implement: true },
      hit: [
        dmg({ dice: '2d10', ability: 'wis', type: ['fire'], halfOnMiss: true }),
        { kind: 'ongoing', amount: 5, type: 'fire', who: 'target' },
      ],
    }));
  }

  // ── Paragon and epic (Update 1, S12): one encounter and one daily per tier, from the compendium cards ──
  if (level >= 13) {
    // Plague of Doom — 3d8 + Wis vs. Fortitude; the target's defenses drop by the cleric's Cha until the end of
    // the cleric's next turn.
    powers.push(def({
      id: `${id}-plague-of-doom`, name: 'Plague of Doom', className: 'cleric', level: 13,
      usage: { kind: 'encounter' }, keywords: [...divine],
      area: { kind: 'ranged', range: 10 }, targets: { count: 'one', filter: 'creature' },
      attack: { vs: 'fort', bonus: iAtk, kind: 'ranged', implement: true },
      hit: [
        dmg({ dice: '3d8', ability: 'wis', type: [] }),
        { kind: 'defenseBonus', value: -Math.max(1, m.cha), which: 'all', duration: 'eont', who: 'target' },
      ],
    }));
  }
  if (level >= 15) {
    // Holy Spark — 2[W] + Str lightning vs. Will, ongoing 10 lightning (save ends), half on a miss (the ally
    // splash while the ongoing lasts is dropped, see the notes).
    powers.push(def({
      id: `${id}-holy-spark`, name: 'Holy Spark', className: 'cleric', level: 15,
      usage: { kind: 'daily' }, keywords: ['divine', 'lightning', 'weapon'],
      area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'creature' },
      attack: { vs: 'will', bonus: wAtk, kind: 'melee', weapon: true },
      hit: [
        dmg({ weaponDice: 2, ability: 'str', type: ['lightning'], halfOnMiss: true }),
        { kind: 'ongoing', amount: 10, type: 'lightning', who: 'target' },
      ],
    }));
  }
  if (level >= 23) {
    // Haunting Strike — Str + 2 vs. AC, 4[W] + Str (the +2 to the next attack against the target is dropped).
    powers.push(def({
      id: `${id}-haunting-strike`, name: 'Haunting Strike', className: 'cleric', level: 23,
      usage: { kind: 'encounter' }, keywords: ['divine', 'weapon'],
      area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'creature' },
      attack: { vs: 'ac', bonus: wAtk + 2, kind: 'melee', weapon: true },
      hit: [dmg({ weaponDice: 4, ability: 'str', type: [] })],
    }));
  }
  if (level >= 25) {
    // Sacred Word — close burst 2, each enemy: 4d10 + Wis psychic vs. Fortitude, stunned until the end of the
    // cleric's next turn; half on a miss.
    powers.push(def({
      id: `${id}-sacred-word`, name: 'Sacred Word', className: 'cleric', level: 25,
      usage: { kind: 'daily' }, keywords: [...divine, 'psychic'],
      area: { kind: 'closeBurst', size: 2 }, targets: { count: 'each', filter: 'enemy' },
      attack: { vs: 'fort', bonus: iAtk, kind: 'close', implement: true },
      hit: [
        dmg({ dice: '4d10', ability: 'wis', type: ['psychic'], halfOnMiss: true }),
        { kind: 'condition', condition: 'stunned', duration: 'eont', who: 'target' },
      ],
    }));
  }
  return powers;
}

// ═══ WIZARD — controller ══════════════════════════════════════════════════

function wizardPowers(c: BuildCtx): PowerDef[] {
  const { id, level, m } = c;
  const iAtk = c.implementAttack;
  const arcane = ['arcane', 'implement'];
  const powers: PowerDef[] = [];

  powers.push(def({
    id: `${id}-mba`, name: 'Melee Basic Attack', className: 'wizard', keywords: ['weapon'],
    basic: 'melee', chargeable: true,
    area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'creature' },
    attack: { vs: 'ac', bonus: c.weaponAttack, kind: 'melee', weapon: true },
    hit: [dmg({ weaponDice: 1, ability: 'str', type: [] })],
  }));

  // Magic Missile — PHB1 (an attack roll, not the Essentials auto-hit).
  powers.push(def({
    id: `${id}-magic-missile`, name: 'Magic Missile', className: 'wizard', level: 1,
    keywords: [...arcane, 'force'],
    area: { kind: 'ranged', range: 20 }, targets: { count: 'one', filter: 'creature' },
    attack: { vs: 'ref', bonus: iAtk, kind: 'ranged', implement: true },
    hit: [dmg({ dice: '2d4', ability: 'int', type: ['force'] })],
  }));

  powers.push(def({
    id: `${id}-scorching-burst`, name: 'Scorching Burst', className: 'wizard', level: 1,
    keywords: [...arcane, 'fire'],
    area: { kind: 'areaBurst', size: 1, within: 10 }, targets: { count: 'each', filter: 'enemy' },
    attack: { vs: 'ref', bonus: iAtk, kind: 'area', implement: true },
    hit: [dmg({ dice: '1d6', ability: 'int', type: ['fire'] })],
  }));

  powers.push(def({
    id: `${id}-thunderwave`, name: 'Thunderwave', className: 'wizard', level: 1,
    keywords: [...arcane, 'thunder'],
    area: { kind: 'closeBlast', size: 3 }, targets: { count: 'each', filter: 'enemy' },
    attack: { vs: 'fort', bonus: iAtk, kind: 'close', implement: true },
    hit: [
      dmg({ dice: '1d6', ability: 'int', type: ['thunder'] }),
      { kind: 'forcedMove', move: 'push', squares: Math.max(1, m.wis), who: 'target' },
    ],
  }));

  // L1 encounter — Force Orb. The secondary attack becomes automatic damage
  // on the target's own adjacent allies.
  powers.push(def({
    id: `${id}-force-orb`, name: 'Force Orb', className: 'wizard', level: 1,
    usage: { kind: 'encounter' }, keywords: [...arcane, 'force'],
    area: { kind: 'ranged', range: 20 }, targets: { count: 'one', filter: 'creature' },
    attack: { vs: 'ref', bonus: iAtk, kind: 'ranged', implement: true },
    hit: [
      dmg({ dice: '2d8', ability: 'int', type: ['force'] }),
      dmg({ dice: '1d10', ability: 'int', type: ['force'], auto: true }, 'targetAlliesAdjacent'),
    ],
  }));

  if (level >= 3) {
    powers.push(def({
      id: `${id}-fire-shroud`, name: 'Fire Shroud', className: 'wizard', level: 3,
      usage: { kind: 'encounter' }, keywords: [...arcane, 'fire'],
      area: { kind: 'closeBurst', size: 3 }, targets: { count: 'each', filter: 'enemy' },
      attack: { vs: 'fort', bonus: iAtk, kind: 'close', implement: true },
      hit: [
        dmg({ dice: '1d8', ability: 'int', type: ['fire'] }),
        { kind: 'ongoing', amount: 5, type: 'fire', who: 'target' },
      ],
    }));
  }

  if (level >= 7) {
    powers.push(def({
      id: `${id}-fire-burst`, name: 'Fire Burst', className: 'wizard', level: 7,
      usage: { kind: 'encounter' }, keywords: [...arcane, 'fire'],
      area: { kind: 'areaBurst', size: 2, within: 20 }, targets: { count: 'each', filter: 'enemy' },
      attack: { vs: 'ref', bonus: iAtk, kind: 'area', implement: true },
      hit: [dmg({ dice: '3d6', ability: 'int', type: ['fire'] })],
    }));
  }

  // L1 daily — Acid Arrow.
  powers.push(def({
    id: `${id}-acid-arrow`, name: 'Acid Arrow', className: 'wizard', level: 1,
    usage: { kind: 'daily' }, keywords: [...arcane, 'acid'],
    area: { kind: 'ranged', range: 20 }, targets: { count: 'one', filter: 'creature' },
    attack: { vs: 'ref', bonus: iAtk, kind: 'ranged', implement: true },
    hit: [
      dmg({ dice: '2d8', ability: 'int', type: ['acid'], halfOnMiss: true }),
      { kind: 'ongoing', amount: 5, type: 'acid', who: 'target' },
      dmg({ dice: '1d8', ability: 'int', type: ['acid'], auto: true }, 'targetAlliesAdjacent'),
      { kind: 'ongoing', amount: 5, type: 'acid', who: 'targetAlliesAdjacent' },
    ],
    miss: [{ kind: 'ongoing', amount: 2, type: 'acid', who: 'target' }],
  }));

  if (level >= 5) {
    powers.push(def({
      id: `${id}-fireball`, name: 'Fireball', className: 'wizard', level: 5,
      usage: { kind: 'daily' }, keywords: [...arcane, 'fire'],
      area: { kind: 'areaBurst', size: 3, within: 20 }, targets: { count: 'each', filter: 'enemy' },
      attack: { vs: 'ref', bonus: iAtk, kind: 'area', implement: true },
      hit: [dmg({ dice: '3d6', ability: 'int', type: ['fire'], halfOnMiss: true })],
    }));
  }

  if (level >= 9) {
    powers.push(def({
      id: `${id}-ice-storm`, name: 'Ice Storm', className: 'wizard', level: 9,
      usage: { kind: 'daily' }, keywords: [...arcane, 'cold', 'zone'], sustain: 'minor',
      area: { kind: 'areaBurst', size: 3, within: 20 }, targets: { count: 'each', filter: 'enemy' },
      attack: { vs: 'fort', bonus: iAtk, kind: 'area', implement: true },
      hit: [
        dmg({ dice: '2d8', ability: 'int', type: ['cold'] }),
        { kind: 'condition', condition: 'slowed', duration: 'saveEnds', who: 'target' },
      ],
      effect: [{
        kind: 'zone', label: 'Ice Storm',
        shape: { kind: 'areaBurst', size: 3, within: 20 },
        effects: { difficult: true, filter: 'creature' },
        duration: 'sustainMinor',
      }],
    }));
  }

  // ── Paragon and epic (Update 1, S12): one encounter and one daily per tier, from the compendium cards ──
  if (level >= 13) {
    // Thunderlance — close blast 5: 4d6 + Int thunder vs. Reflex and a push of 4; a miss still pushes 4.
    powers.push(def({
      id: `${id}-thunderlance`, name: 'Thunderlance', className: 'wizard', level: 13,
      usage: { kind: 'encounter' }, keywords: [...arcane, 'thunder'],
      area: { kind: 'closeBlast', size: 5 }, targets: { count: 'each', filter: 'enemy' },
      attack: { vs: 'ref', bonus: iAtk, kind: 'close', implement: true },
      hit: [
        dmg({ dice: '4d6', ability: 'int', type: ['thunder'] }),
        { kind: 'forcedMove', move: 'push', squares: 4, who: 'target' },
      ],
      miss: [{ kind: 'forcedMove', move: 'push', squares: 4, who: 'target' }],
    }));
  }
  if (level >= 15) {
    // Blast of Cold — close blast 5: 6d6 + Int cold vs. Reflex, immobilized (save ends); a miss halves and slows.
    powers.push(def({
      id: `${id}-blast-of-cold`, name: 'Blast of Cold', className: 'wizard', level: 15,
      usage: { kind: 'daily' }, keywords: [...arcane, 'cold'],
      area: { kind: 'closeBlast', size: 5 }, targets: { count: 'each', filter: 'enemy' },
      attack: { vs: 'ref', bonus: iAtk, kind: 'close', implement: true },
      hit: [
        dmg({ dice: '6d6', ability: 'int', type: ['cold'], halfOnMiss: true }),
        { kind: 'condition', condition: 'immobilized', duration: 'saveEnds', who: 'target' },
      ],
      miss: [{ kind: 'condition', condition: 'slowed', duration: 'saveEnds', who: 'target' }],
    }));
  }
  if (level >= 23) {
    // Thunderclap — ranged 20: 3d10 + Int thunder vs. Fortitude, stunned until the end of the wizard's next
    // turn; a miss dazes instead.
    powers.push(def({
      id: `${id}-thunderclap`, name: 'Thunderclap', className: 'wizard', level: 23,
      usage: { kind: 'encounter' }, keywords: [...arcane, 'thunder'],
      area: { kind: 'ranged', range: 20 }, targets: { count: 'one', filter: 'creature' },
      attack: { vs: 'fort', bonus: iAtk, kind: 'ranged', implement: true },
      hit: [
        dmg({ dice: '3d10', ability: 'int', type: ['thunder'] }),
        { kind: 'condition', condition: 'stunned', duration: 'eont', who: 'target' },
      ],
      miss: [{ kind: 'condition', condition: 'dazed', duration: 'eont', who: 'target' }],
    }));
  }
  if (level >= 25) {
    // Necrotic Web — area burst 3 within 20: 4d6 + Int necrotic vs. Reflex, immobilized (save ends); the burst
    // leaves a zone of difficult terrain for the encounter that deals 4d6 necrotic and slows at the start of a turn.
    powers.push(def({
      id: `${id}-necrotic-web`, name: 'Necrotic Web', className: 'wizard', level: 25,
      usage: { kind: 'daily' }, keywords: [...arcane, 'necrotic', 'zone'],
      area: { kind: 'areaBurst', size: 3, within: 20 }, targets: { count: 'each', filter: 'enemy' },
      attack: { vs: 'ref', bonus: iAtk, kind: 'area', implement: true },
      hit: [
        dmg({ dice: '4d6', ability: 'int', type: ['necrotic'] }),
        { kind: 'condition', condition: 'immobilized', duration: 'saveEnds', who: 'target' },
      ],
      effect: [{
        kind: 'zone', label: 'Necrotic Web',
        shape: { kind: 'areaBurst', size: 3, within: 20 },
        effects: {
          difficult: true, filter: 'enemy',
          onStartTurn: [dmg({ dice: '4d6', type: ['necrotic'] }), { kind: 'condition', condition: 'slowed', duration: 'saveEnds' }],
        },
        duration: 'encounter',
      }],
    }));
  }
  return powers;
}

const POWERS_BY_ARCHETYPE: Record<HeroArchetype, (c: BuildCtx) => PowerDef[]> = {
  defender: fighterPowers,
  striker: rangerPowers,
  leader: clericPowers,
  controller: wizardPowers,
};

// ── Gear per archetype ────────────────────────────────────────────────────

function gearFor(archetype: HeroArchetype, level: number): Pick<PcSetup, 'weapon' | 'offHand' | 'implement'> {
  const we = weaponEnhancement(level);
  switch (archetype) {
    case 'defender':
      return {
        weapon: weapon('Longsword', '1d8', ['heavy blade'], ['versatile'], we),
        offHand: weapon('Heavy Shield', '1d4', ['shield'], [], 0, { shield: true }),
        implement: null,
      };
    case 'striker':
      return {
        weapon: weapon('Longsword', '1d8', ['heavy blade'], ['versatile'], we),
        offHand: weapon('Short Sword', '1d6', ['light blade'], ['off-hand'], we, { offHand: true }),
        implement: null,
      };
    case 'leader':
      return {
        weapon: weapon('Mace', '1d8', ['mace'], [], we),
        offHand: null,
        implement: weapon('Holy Symbol', '1d4', ['holy symbol'], ['implement'], we),
      };
    case 'controller':
      return {
        // Magic on both: the staff carries the enhancement the melee basic
        // attack workup assumes, the wand the one implement powers use.
        weapon: weapon('Quarterstaff', '1d8', ['staff'], ['two-handed'], weaponEnhancement(level), { twoHanded: true }),
        offHand: null,
        implement: weapon('Magic Wand', '1d4', ['wand'], ['implement'], we),
      };
  }
}

/** Weapon proficiency bonus of the archetype's main weapon. */
function proficiency(archetype: HeroArchetype): number {
  switch (archetype) {
    case 'defender': return 3;  // longsword
    case 'striker': return 3;   // longsword
    case 'leader': return 2;    // mace
    case 'controller': return 2; // quarterstaff
  }
}

/** The ability each archetype attacks with (weapon / implement). */
function attackAbilities(archetype: HeroArchetype): { weapon: AbilityKey; implement: AbilityKey } {
  switch (archetype) {
    case 'defender': return { weapon: 'str', implement: 'str' };
    case 'striker': return { weapon: 'str', implement: 'str' };
    case 'leader': return { weapon: 'str', implement: 'wis' };
    case 'controller': return { weapon: 'str', implement: 'int' };
  }
}

// ── The builder ───────────────────────────────────────────────────────────

/**
 * A complete `PcSetup` for one archetype at one level.
 *
 * Levels 1/3/5/7/10 are the exact heroic power steps and 13/15/23/25 the
 * paragon and epic ones; any other level interpolates (a level-4 fighter
 * has the L1 + L3 powers, a level-6 wizard the L1 + L3 + L5 ones) while
 * the numbers scale continuously to 30.
 */
export function heroSetup(archetype: HeroArchetype, level: number, base: HeroBase): PcSetup {
  assertLevel(level);
  const cfg = CHASSIS[archetype];
  const ab = abilitiesAt(cfg.abilities, level);
  const m = ABILITY_KEYS.reduce((acc, k) => { acc[k] = mod(ab[k]); return acc; }, {} as Record<AbilityKey, number>);
  const hl = halfLevel(level);
  const we = weaponEnhancement(level);
  const ae = armorEnhancement(level);
  const exp = expertise(level);
  const abil = attackAbilities(archetype);

  const maxHp = cfg.hpBase + ab.con + cfg.hpPerLevel * (level - 1);
  const surgeValue = Math.floor(maxHp / 4);
  const surges = cfg.surges + m.con;

  const dexInt = Math.max(m.dex, m.int);
  const strCon = Math.max(m.str, m.con);
  const wisCha = Math.max(m.wis, m.cha);
  const defenses: Record<DefenseKey, number> = {
    ac: 10 + hl + cfg.armor + (cfg.lightArmor ? dexInt : 0) + (cfg.shield ? 2 : 0) + ae,
    fort: 10 + hl + strCon + cfg.fort + ae,
    ref: 10 + hl + dexInt + (cfg.shield ? 2 : 0) + cfg.ref + ae,
    will: 10 + hl + wisCha + cfg.will + ae,
  };

  const ctx: BuildCtx = {
    id: base.id,
    level,
    ab,
    m,
    weaponAttack: hl + m[abil.weapon] + proficiency(archetype) + we + exp,
    implementAttack: hl + m[abil.implement] + we + exp,
    surgeValue,
  };

  const powers = epicAtWillDice(POWERS_BY_ARCHETYPE[archetype](ctx), level);

  // Class features: triggers, modifiers, flags and (the ranger) the
  // Hunter's Quarry designate power. Registry power ids are re-stamped so
  // ids stay unique per hero.
  const feats = classFeaturesFor(cfg.className, level, cfg.featureNames, { abilities: ab, hasShield: cfg.shield });
  for (const p of feats.powers ?? []) powers.push({ ...p, id: `${base.id}-${p.id}` });

  // Implement enhancement is NOT added by damageAmount (it only enhances
  // `weaponDice` damage), so implement users carry it as a modifier.
  const modifiers: Modifier[] = [...(feats.modifiers ?? [])];
  if (we > 0 && (archetype === 'leader' || archetype === 'controller')) {
    modifiers.push({
      id: `${base.id}:implement-enhancement`,
      source: 'implement enhancement',
      applies: 'damage',
      type: 'enhancement',
      value: we,
      predicate: { kind: 'keyword', any: ['implement'] },
    });
  }

  const perception = (cfg.trainedPerception ? 5 : 0) + hl + m.wis;
  const triggers: TriggerDef[] = feats.triggers ?? [];

  return {
    kind: 'pc',
    id: base.id,
    name: base.name ?? `${cfg.className[0].toUpperCase()}${cfg.className.slice(1)} ${level}`,
    side: 'party',
    controller: base.controller ?? 'brain',
    pos: { ...base.pos },
    roomId: base.roomId ?? null,
    level,
    role: cfg.role,
    className: cfg.className,
    size: 'medium',
    maxHp,
    surges,
    surgeValue,
    speed: cfg.speed,
    abilities: ab,
    defenses,
    saveBonus: 0,
    initiativeBonus: hl + m.dex,
    skills: { Perception: perception },
    perception,
    actionPoints: 1,
    powers,
    ...(triggers.length ? { triggers } : {}),
    ...(feats.features?.length ? { features: feats.features } : {}),
    ...(modifiers.length ? { modifiers } : {}),
    ...gearFor(archetype, level),
    ...(base.consumables ? { consumables: base.consumables } : {}),
  };
}

// ── Parties ───────────────────────────────────────────────────────────────

const PARTY_ORDER: HeroArchetype[] = ['defender', 'striker', 'leader', 'controller'];

/**
 * The archetypes a party of `size` brings. One hero is a striker (a solo
 * delver needs damage); two through four fill the roles in defender →
 * striker → leader → controller order; beyond four the extra seats cycle
 * back through the same order starting with a second striker.
 */
export function defaultParty(size: number): HeroArchetype[] {
  if (!Number.isInteger(size) || size < 0) throw new Error(`[heroFixtures] party size ${size} is not a non-negative integer`);
  if (size === 0) return [];
  if (size === 1) return ['striker'];
  const out = PARTY_ORDER.slice(0, Math.min(size, 4));
  for (let i = 4; i < size; i++) out.push(PARTY_ORDER[(i + 1) % PARTY_ORDER.length]);
  return out;
}

/** Build a whole party at one level. Positions are 1:1 with `archetypes`. */
export function heroParty(
  level: number,
  archetypes: HeroArchetype[],
  positions: Array<{ x: number; y: number; elev: number }>,
  opts: { idPrefix?: string; controller?: PcSetup['controller'] } = {},
): PcSetup[] {
  if (positions.length < archetypes.length) {
    throw new Error(`[heroFixtures] ${archetypes.length} heroes need ${archetypes.length} positions, got ${positions.length}`);
  }
  const prefix = opts.idPrefix ?? 'hero';
  return archetypes.map((a, i) => heroSetup(a, level, {
    id: `${prefix}-${a}-${i + 1}`,
    name: `${a[0].toUpperCase()}${a.slice(1)} ${i + 1}`,
    pos: positions[i],
    ...(opts.controller ? { controller: opts.controller } : {}),
  }));
}

// ── Summary (the sweep's printout) ────────────────────────────────────────

export interface HeroSummary {
  hp: number;
  surges: number;
  ac: number;
  fort: number;
  ref: number;
  will: number;
  attackBonus: number;
  avgAtWillDamage: number;
}

/** Expected on-hit damage of one power (all of its attacks), rounded to 0.1. */
function expectedDamage(p: PowerDef, setup: PcSetup): number {
  const isImplement = p.attack?.implement || p.keywords.includes('implement');
  const w = isImplement ? (setup.implement ?? setup.weapon ?? null) : (setup.weapon ?? null);
  const spec = p.hit.find(
    (e): e is Extract<Effect, { kind: 'damage' }> => e.kind === 'damage' && (e.who == null || e.who === 'target'),
  )?.damage;
  if (!spec) return 0;
  let total = 0;
  if (spec.weaponDice) total += spec.weaponDice * avgDiceExpr(w?.dieExpr) + (w?.enhancement ?? 0);
  total += avgDiceExpr(spec.dice);
  if (spec.ability) total += mod(setup.abilities[spec.ability]);
  total += spec.flat ?? 0;
  if (isImplement) {
    const enh = (setup.modifiers ?? []).find(x => x.applies === 'damage' && x.type === 'enhancement');
    total += enh?.value ?? 0;
  }
  const swings = p.targets.attacksPerTarget ?? 1;
  return Math.round(total * swings * 10) / 10;
}

/**
 * The battery's per-hero row: finished defences, the signature at-will's
 * attack bonus, and the best at-will's expected damage on a hit (counting
 * every swing a single use makes, so Twin Strike reads as two).
 */
export function heroSummary(setup: PcSetup): HeroSummary {
  const atWills = setup.powers.filter(p => p.usage.kind === 'atWill' && !!p.attack);
  // The signature at-will = the first non-basic one (Cleave, Twin Strike,
  // Lance of Faith, Magic Missile); it is what the bot opens with.
  const signature = atWills.find(p => !p.basic) ?? atWills[0] ?? null;
  const best = atWills.reduce(
    (acc, p) => Math.max(acc, expectedDamage(p, setup)),
    0,
  );
  return {
    hp: setup.maxHp,
    surges: setup.surges,
    ac: setup.defenses.ac,
    fort: setup.defenses.fort,
    ref: setup.defenses.ref,
    will: setup.defenses.will,
    attackBonus: signature?.attack?.bonus ?? 0,
    avgAtWillDamage: Math.round(best * 10) / 10,
  };
}
