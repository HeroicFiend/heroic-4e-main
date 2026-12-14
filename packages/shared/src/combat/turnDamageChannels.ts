/**
 * 0.8.351 (B-HYB2 — the hybrid striker's tier damage, OWED-1105 item 26): the compendium's once-per-turn extra-damage
 * channels, read as hit triggers.
 *
 * The Character Builder writes a striker's tier damage as `textstring` rules on the tier element it grants by level:
 *
 *   Attack Finesse (Executioner - Heroic)          name="one-hand:damage"              value="+1d8"  condition="once per turn (Attack Finesse)"
 *                                                   name="Garrote:damage" / "Blowgun:damage" / "Shortbow:damage"
 *                                                   name="Kusari-gama:damage" requires="Way of the Ninja"
 *   Attack Finesse (Hybrid Executioner - Heroic)   name="one-hand,melee basic:damage"  name="Garrote,melee basic:damage"
 *                                                   name="ID_FMP_CLASS_466,one-hand:damage" (the assassin's own powers) …
 *
 * The key before ":damage" is a comma-joined AND of conditions; each rule is one alternative; every rule that names
 * the same `once per turn (<label>)` shares one receipt, so the extra damage lands once a turn whichever alternative
 * the hit matched. The feature's own sentence ("once per turn you can deal 1d8 extra damage …") was a NOTED line on
 * every executioner's seat — nothing applied the dice. Read generically: an atom this reader does not know (a keyword,
 * an expression) drops that ONE alternative (fail closed), never the rest.
 *
 * Atoms read: "one-hand" (the weapon is not two-handed), "melee basic" / "ranged basic" / "basic", a class id
 * (`ID_FMP_CLASS_466` → that class's powers, through `className`), and anything else as a weapon NAME ("Garrote").
 */
import type { TriggerDef } from './types.js';

export interface TurnDamageRule {
  tag: string;
  attrs?: Record<string, string | undefined> | null;
}

export interface TurnDamageChannel {
  /** The label inside "once per turn (…)" — the receipt the alternatives share. */
  label: string;
  /** Extra dice ("1d8"). */
  dice: string;
  /** The element that carries the rule (the tier element's name). */
  sourceName: string;
  basic?: 'melee' | 'ranged' | 'any';
  /** Lowercase class names whose powers qualify (from a class-id atom). */
  powerClass?: string[];
  oneHanded?: boolean;
  weaponName?: string[];
}

const ONCE_PER_TURN = /^once per turn \(([^)]+)\)$/i;
/** Atoms that are keywords or attack kinds, never a weapon's name — an alternative naming one is not read. */
const NOT_A_WEAPON = /^(?:melee|ranged|close|area|weapon|implement|arcane|divine|martial|primal|psionic|shadow|elemental|ki|acid|cold|fire|force|lightning|necrotic|poison|psychic|radiant|thunder|at-will|encounter|daily|two-hand|two-handed|off-hand|charge|opportunity|this)$/i;

/**
 * The channels on the given elements' rules. `className(id)` resolves a class id to its name (null = unknown → that
 * alternative is dropped); `held(req)` answers a rule's `requires` (null/undefined = cannot tell → dropped).
 */
export function turnDamageChannelsFrom(
  elements: Array<{ name: string; rules?: ReadonlyArray<TurnDamageRule> | null }>,
  className: (id: string) => string | null,
  held: (requires: string) => boolean | null,
): TurnDamageChannel[] {
  const out: TurnDamageChannel[] = [];
  for (const el of elements) {
    for (const rule of el.rules ?? []) {
      if (rule.tag !== 'textstring') continue;
      const a = rule.attrs ?? {};
      const cond = ONCE_PER_TURN.exec(String(a.condition ?? '').trim());
      if (!cond) continue;
      const m = /^(.+):damage$/i.exec(String(a.name ?? '').trim());
      if (!m) continue;
      const dice = /^\+?\s*(\d+d\d+)$/i.exec(String(a.value ?? '').trim());
      if (!dice) continue;
      const req = String(a.requires ?? '').trim();
      if (req && held(req) !== true) continue;
      const ch: TurnDamageChannel = { label: cond[1].trim(), dice: dice[1].toLowerCase(), sourceName: el.name };
      let ok = true;
      for (const raw of m[1].split(',')) {
        const atom = raw.trim();
        const lower = atom.toLowerCase();
        if (!atom) { ok = false; break; }
        if (lower === 'one-hand') { ch.oneHanded = true; continue; }
        if (lower === 'melee basic' || lower === 'ranged basic' || lower === 'basic') {
          const b = lower === 'basic' ? 'any' : lower === 'melee basic' ? 'melee' : 'ranged';
          if (ch.basic && ch.basic !== b) { ok = false; break; }
          ch.basic = b;
          continue;
        }
        if (/^ID_[A-Z0-9_]+_CLASS_\d+$/i.test(atom)) {
          const cls = className(atom);
          if (!cls) { ok = false; break; }
          ch.powerClass = [...(ch.powerClass ?? []), cls.toLowerCase()];
          continue;
        }
        if (/^ID_/i.test(atom) || NOT_A_WEAPON.test(atom)) { ok = false; break; }
        ch.weaponName = [...(ch.weaponName ?? []), lower];
      }
      // An alternative must say which weapons: one-handed or a named one.
      if (!ok || (!ch.oneHanded && !ch.weaponName?.length)) continue;
      out.push(ch);
    }
  }
  return out;
}

/**
 * Hit triggers for the channels: alternatives with the same label, power scope and dice share ONE trigger whose weapon
 * alternatives are joined (`weaponOneHanded` / `weaponName` pass on either), and every trigger of a label carries the
 * same `feature` key, so the engine's once-per-turn receipt is one per label. Offered on the hit like Sneak Attack
 * ("you can deal … once per turn" — a seat may hold it for a later hit); the brain and automatic tables take it.
 */
export function turnDamageTriggers(channels: readonly TurnDamageChannel[]): TriggerDef[] {
  const groups = new Map<string, TurnDamageChannel[]>();
  for (const c of channels) {
    const k = [c.label.toLowerCase(), c.dice, c.basic ?? '', (c.powerClass ?? []).join('|')].join('#');
    groups.set(k, [...(groups.get(k) ?? []), c]);
  }
  const out: TriggerDef[] = [];
  for (const list of groups.values()) {
    const c0 = list[0];
    const names = [...new Set(list.flatMap(c => c.weaponName ?? []))];
    const oneHanded = list.some(c => c.oneHanded);
    out.push({
      when: 'hit',
      filter: {
        weaponOnly: true,
        oncePerTurn: true,
        ...(c0.basic ? { basic: c0.basic } : {}),
        ...(c0.powerClass?.length ? { powerClass: c0.powerClass } : {}),
        ...(oneHanded ? { weaponOneHanded: true } : {}),
        ...(names.length ? { weaponName: names } : {}),
      },
      then: { extraDamage: { dice: c0.dice } },
      actionCost: 'none',
      auto: false,
      offer: true,
      offerDefault: 'use',
      offerDeclineLabel: 'Save it for a later hit',
      label: c0.label,
      feature: `turnDamage:${c0.label.toLowerCase()}`,
    } as TriggerDef);
  }
  return out;
}
