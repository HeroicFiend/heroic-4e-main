/**
 * 0.8.353 (T-WEAPONLINE): a power card's "Weapon:" line — a benefit that holds only while the user wields a weapon of a
 * named group ("If you're wielding a heavy blade or a light blade, you gain a bonus to the damage roll equal to your
 * Dexterity modifier." — Storm of Blows).
 *
 * What was found: the compendium keys the line " Weapon" (one leading space, 87 powers), "Weapon" (5) or "  Weapon" (3,
 * the secondary stage's own line on Giant's Wake / Fangs of Steel / Barreling Swing). `stageLinesFrom` picked only
 * "Weapon", and `compilePcPower` read the line only for Rain of Blows' extra attack (`extraAttacksFrom`). Every other line
 * was dropped without a note: a user's Storm of Blows rolled 2d4+9 with a Glaive (heavy blade AND polearm) where the
 * card says 2d4+11, and nothing on the Start summary said so.
 *
 * One reader, one rule: the head names the weapon(s) through the scope grammar the feats already use (`scopePredicate`:
 * weapon groups, "your weapon with both hands", "two melee weapons", "a two-handed weapon"); the body is
 *   - a roll bonus — "a bonus to the damage/attack roll equal to [one-half] your <ability> modifier", "a +N bonus to the
 *     damage roll", "the attack(s) deal(s) extra damage equal to your <ability> modifier", "the attack deals 1[W] extra
 *     damage against prone targets", "you can score a critical hit on a roll of 18–20" — laid as an ACTOR modifier gated
 *     on this power by name AND on the weapon in hand, judged at the roll like every other modifier, so a weapon swap
 *     mid-fight is read at the next roll;
 *   - or a rider the effect grammar reads ("the target is also immobilized until the end of its next turn", "you knock the
 *     target prone") — laid on the Hit line inside a `when` on the same weapon predicate;
 *   - or "the target is X instead of Y" — the Hit line's Y becomes a `when` (weapon: X, else Y).
 * Anything else — an unread head ("a simple weapon", "a flail and are adjacent to the target at the end of your turn"),
 * a body that silently replaces a number the card prints elsewhere (Silverstep's shift, Salamander Lash's slide, Chains of
 * Sorrow's penalty), a choice ("you can knock the target prone instead of slowing it") — is NOTED whole ("Weapon: …"),
 * never dropped.
 */
import type { AbilityKey, ConditionKind, Effect, Modifier, PowerDef, Predicate } from './types.js';
import { parseEffectText, scopePredicate } from './effectText.js';
import { SPLIT_AFTER_DOT_BANG } from '../rules/lookbehindFree.js';

const ABILITY: Record<string, AbilityKey> = { strength: 'str', constitution: 'con', dexterity: 'dex', intelligence: 'int', wisdom: 'wis', charisma: 'cha' };
const mod = (score: number | undefined): number => Math.floor(((score ?? 10) - 10) / 2);

/** The two cards' dual-wield head ("two light blades, two heavy blades, or a heavy blade and a light blade" — Blade Dance,
 *  Cross-Body Parry): a blade in each hand. The plain scope grammar reads it as two loose group leaves. */
const BLADE_PAIR = /^two (?:light|heavy) blades, two (?:light|heavy) blades,? or a (?:light|heavy) blade and a (?:light|heavy) blade$/i;

/** "If you're wielding <head>, <body>" — the body opens on the sentence's subject. */
const HEAD = /^if\s+you(?:'re|\s+are)\s+wielding\s+(.+?),\s*((?:you|the|your|targets?|enemies|each|it|that)\b.*)$/i;

/** Rain of Blows' extra attack is `extraAttacksFrom`'s (compilePcPower) — the reader leaves it alone. */
const EXTRA_ATTACK = /\bmake\s+(?:the|this)\s+attack\s+(?:a\s+(?:second|third|fourth)\s+time|(?:one|two|three)\s+more\s+times?|one\s+more\s+time)\b/i;

export function weaponHeadPredicate(head: string): Predicate | null {
  const h = head.trim().replace(/\btwohanded\b/gi, 'two-handed').replace(/\s+/g, ' ');
  if (BLADE_PAIR.test(h)) {
    const blades = ['light blade', 'heavy blade'];
    return { kind: 'and', all: [{ kind: 'self.wielding', what: 'twoWeapons' }, { kind: 'weaponGroup', any: blades, hand: 'main' }, { kind: 'weaponGroup', any: blades, hand: 'offHand' }] };
  }
  return scopePredicate(h);
}

export interface WeaponLinePower {
  id: string;
  name: string;
  /** The card has a secondary stage (compiled as `<name> (secondary)`). */
  hasSecondary: boolean;
}

export interface WeaponLineRead {
  modifiers: Modifier[];
  /** Riders for the Hit line, each a `when` on the weapon predicate. */
  hit: Effect[];
  /** Hit-line replacements: the index of the Hit effect replaced and what replaces it. */
  replace: Array<{ index: number; effect: Effect }>;
  notes: string[];
  /** The sentences read (automated), for the tests and the report. */
  read: string[];
}

type Stage = 'all' | 'primary' | 'secondary';

/** The power scope of a modifier: by name (every stage, a renamed alternative "X (…)" too), or one stage of a two-stage card. */
function powerScope(power: WeaponLinePower, stage: Stage): Predicate {
  const name = power.name.toLowerCase();
  const secondary = `${name} (secondary)`;
  if (stage === 'secondary') return { kind: 'keyword', any: [secondary] };
  if (stage === 'primary' && power.hasSecondary) return { kind: 'and', all: [{ kind: 'power.name', any: [name] }, { kind: 'not', p: { kind: 'keyword', any: [secondary] } }] };
  return { kind: 'power.name', any: [name] };
}

/** A roll-bonus body → the modifier's shape (no predicate yet), or null when the body is not one. */
function rollBonus(body: string, abilities: Record<AbilityKey, number> | undefined): { stage?: Stage; m: Omit<Modifier, 'predicate' | 'source'>; extra?: Predicate } | null {
  const b = body.trim().replace(/[.\s]+$/, '');
  let m = /^you gain a bonus to the (attack|damage) roll equal to (one-half |half )?your (strength|constitution|dexterity|intelligence|wisdom|charisma) modifier$/i.exec(b);
  if (m) {
    const v = mod(abilities?.[ABILITY[m[3].toLowerCase()]]);
    return { m: { applies: m[1].toLowerCase() === 'attack' ? 'attack' : 'damage', type: 'untyped', value: m[2] ? Math.floor(v / 2) : v } };
  }
  m = /^you gain a \+(\d+) bonus to the (attack|damage) roll$/i.exec(b);
  if (m) return { m: { applies: m[2].toLowerCase() === 'attack' ? 'attack' : 'damage', type: 'untyped', value: parseInt(m[1], 10) } };
  m = /^(the primary attack|the attacks|each attack|the attack|your attack) deals? extra damage equal to your (strength|constitution|dexterity|intelligence|wisdom|charisma) modifier$/i.exec(b);
  if (m) {
    const who = m[1].toLowerCase();
    return { stage: who === 'the primary attack' ? 'primary' : who === 'the attacks' || who === 'each attack' ? 'all' : undefined, m: { applies: 'damage', type: 'untyped', value: mod(abilities?.[ABILITY[m[2].toLowerCase()]]) } };
  }
  m = /^(the primary attack|the attacks|each attack|the attack|your attack) deals? (\d+d\d+|\d+\[W\]) extra (?:([a-z]+) )?damage( against prone targets)?$/i.exec(b);
  if (m) {
    const who = m[1].toLowerCase();
    return {
      stage: who === 'the primary attack' ? 'primary' : who === 'the attacks' || who === 'each attack' ? 'all' : undefined,
      m: { applies: 'damage', type: 'untyped', value: 0, dice: m[2], ...(m[3] ? { damageType: [m[3].toLowerCase()] } : {}) },
      ...(m[4] ? { extra: { kind: 'target.has', condition: 'prone' } as Predicate } : {}),
    };
  }
  m = /^you can score a critical hit on a roll of (\d+)\s*[–—-]\s*20$/i.exec(b);
  if (m) return { m: { applies: 'critRange', type: 'untyped', value: parseInt(m[1], 10) } };
  return null;
}

/** The conditions a "the target is X instead of Y" swap may name (the Hit line's own condition keeps its clock and subject). */
const SWAPPABLE = new Set(['blinded', 'dazed', 'deafened', 'dominated', 'immobilized', 'petrified', 'prone', 'restrained', 'slowed', 'stunned', 'unconscious', 'weakened', 'helpless']);

const CONDITION_WORD: Record<string, string> = { slowing: 'slowed', dazing: 'dazed', stunning: 'stunned', immobilizing: 'immobilized', weakening: 'weakened', blinding: 'blinded', deafening: 'deafened' };

/** Effects of the same kind already on the card — a Weapon rider of that kind REPLACES the printed one without saying
 *  "instead" (Silverstep's shift, Salamander Lash's slide, Chains of Sorrow's penalty); laid beside it, both would land. */
function collides(e: Effect, printed: readonly Effect[]): boolean {
  const flat = (xs: readonly Effect[]): Effect[] => xs.flatMap(x => (x.kind === 'when' ? [...flat(x.then), ...flat(x.else ?? [])] : [x]));
  return flat(printed).some(x => {
    if (x.kind !== e.kind) return false;
    if (x.kind === 'condition' && e.kind === 'condition') return x.condition === e.condition;
    return true;
  });
}

/**
 * Read one card's Weapon line(s). `stage`: the line's own stage — the primary's " Weapon" line, the secondary's
 * "  Weapon" line, or 'all' when one printed line covers both (the same sentence printed twice, or a lone deep line).
 */
export function readWeaponLine(line: string | null | undefined, power: WeaponLinePower, def: Pick<PowerDef, 'hit' | 'effect'>, abilities: Record<AbilityKey, number> | undefined, stage: Stage = 'primary'): WeaponLineRead {
  const out: WeaponLineRead = { modifiers: [], hit: [], replace: [], notes: [], read: [] };
  const text = String(line ?? '').trim();
  if (!text) return out;
  // Sentences; one that does not open on "If you're wielding" continues the condition before it (Serpent's Coil: "…, you
  // grab the target. The grab ends automatically at the end of your next turn.").
  const groups: string[] = [];
  for (const s of text.split(SPLIT_AFTER_DOT_BANG).map(x => x.trim()).filter(Boolean)) {
    if (/^if\s+you(?:'re|\s+are)\s+wielding\b/i.test(s) || !groups.length) groups.push(s); else groups[groups.length - 1] += ` ${s}`;
  }
  const hitPrinted = def.hit ?? [];
  const printed = [...hitPrinted, ...(def.effect ?? [])];
  groups.forEach((sentence, gi) => {
    const shown = sentence.replace(/[.\s]+$/, '');
    if (EXTRA_ATTACK.test(sentence)) return; // extraAttacksFrom's
    const note = (): void => { out.notes.push(`Weapon: ${shown}`); };
    const h = HEAD.exec(sentence.trim());
    if (!h) return note();
    const weapon = weaponHeadPredicate(h[1]);
    if (!weapon) return note();
    // A roll bonus, alone or before ", and <rider>" (Skullcrusher, Crippling Smash, Boggling Smash).
    const split = /^(.*?),\s+and\s+(.+)$/i.exec(h[2]);
    const bonusAll = rollBonus(h[2], abilities);
    const bonusHead = bonusAll ? null : split ? rollBonus(split[1], abilities) : null;
    const bonus = bonusAll ?? bonusHead;
    const riderText = bonusAll ? null : bonusHead ? split![2] : h[2];
    const mods: Modifier[] = [];
    if (bonus) {
      const st: Stage = stage === 'secondary' ? 'secondary' : stage === 'all' ? (bonus.stage === 'primary' ? 'primary' : 'all') : (bonus.stage ?? 'primary');
      const parts: Predicate[] = [powerScope(power, st), weapon, ...(bonus.extra ? [bonus.extra] : [])];
      mods.push({ id: `weaponLine:${power.id}:${stage}:${gi}`, source: `${power.name} (Weapon)`, ...bonus.m, predicate: { kind: 'and', all: parts } } as Modifier);
    }
    const riders: Effect[] = [];
    let replacement: { index: number; effect: Effect } | null = null;
    if (riderText) {
      const body = riderText.trim().replace(/[.\s]+$/, '');
      // "the target is stunned instead of dazed" / "… instead of slowing it": the Hit line's condition is swapped under the weapon.
      const inst = /^the target is (?:also )?([a-z]+) instead of (?:being )?([a-z]+)(?: it)?$/i.exec(body);
      if (inst) {
        const to = inst[1].toLowerCase();
        const from = CONDITION_WORD[inst[2].toLowerCase()] ?? inst[2].toLowerCase();
        const index = hitPrinted.findIndex(e => e.kind === 'condition' && e.condition === from);
        if (index < 0 || !SWAPPABLE.has(to)) return note();
        const was = hitPrinted[index] as Extract<Effect, { kind: 'condition' }>;
        replacement = { index, effect: { kind: 'when', predicate: weapon, then: [{ ...was, condition: to as ConditionKind }], else: [was] } };
      } else {
        if (/\binstead\b|\byou can\b|\byou may\b/i.test(body)) return note();
        // "targets you hit are also knocked prone" (Bloodspike Sweep) is each hit target's own rider: the Hit line's subject.
        const said = body.replace(/^targets you hit are (?:also )?/i, 'the target is ');
        const parsed = parseEffectText(`${said}.`, { who: 'hit', sourceLabel: power.name, abilities });
        if (parsed.notAutomated.length || !parsed.effects.length) return note();
        if (parsed.effects.some(e => collides(e, printed))) return note();
        riders.push(...parsed.effects);
      }
    }
    if (stage === 'secondary' && riders.length) return note(); // the secondary stage's own Hit line is not this def's
    out.modifiers.push(...mods);
    if (riders.length) out.hit.push({ kind: 'when', predicate: weapon, then: riders });
    if (replacement) out.replace.push(replacement);
    out.read.push(shown);
  });
  return out;
}

/** The PcPowerInput fields this hook reads (kept structural so compilePcPower's own type stays the source). */
interface WeaponLineInput { id: string; name: string; weaponLine?: string | null; secondaryWeaponLine?: string | null; secondaryAttackLine?: string | null }

/**
 * compilePcPower's hook: read the card's Weapon line(s) into the compiled power — modifiers onto the actor (Hero Setup
 * merges `CompiledPcPower.modifiers` into the seat), riders onto the Hit line, and every sentence not read onto the notes.
 */
export function applyWeaponLine1106(p: WeaponLineInput, def: PowerDef, notAutomated: string[], modifiers: Modifier[], ctx: { abilities?: Record<AbilityKey, number> }): void {
  const primary = p.weaponLine?.trim() || null;
  const deep = p.secondaryWeaponLine?.trim() || null;
  if (!primary && !deep) return;
  const power: WeaponLinePower = { id: p.id, name: p.name, hasSecondary: !!p.secondaryAttackLine };
  const reads: WeaponLineRead[] = [];
  if (primary && deep && primary === deep) reads.push(readWeaponLine(primary, power, def, ctx.abilities, 'all'));
  else {
    if (primary) reads.push(readWeaponLine(primary, power, def, ctx.abilities, 'primary'));
    if (deep) reads.push(readWeaponLine(deep, power, def, ctx.abilities, primary ? 'secondary' : 'all'));
  }
  let noted = false;
  for (const r of reads) {
    modifiers.push(...r.modifiers);
    if (r.replace.length || r.hit.length) {
      const hit = [...(def.hit ?? [])];
      for (const x of r.replace) hit[x.index] = x.effect;
      hit.push(...r.hit);
      def.hit = hit;
    }
    for (const n of r.notes) if (!notAutomated.includes(n)) { notAutomated.push(n); noted = true; }
  }
  if (noted) def.notAutomated = [...notAutomated];
}
