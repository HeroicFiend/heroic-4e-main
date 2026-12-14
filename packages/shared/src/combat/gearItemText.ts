/**
 * 0.8.353 (O-GEAR2 — the O-WEAPONS leftover, Battle Standard of the Fiery Legion, prod ID_FMP_MAGIC_ITEM_3904):
 *
 *   "When you plant the battle standard in your space or an adjacent square, it creates a zone in a close burst 10. You and
 *    each ally in the zone gain resist 10 fire and can choose to have any attack you make deal fire damage instead of its
 *    normal damage type. This effect lasts until the end of the encounter or until the battle standard is removed from the
 *    ground. Any character in or adjacent to a battle standard's square can remove it from the ground as a standard action."
 *
 * The grammar laid the zone, but three parts of it were wrong without a note: the resist was dropped, the CHOICE ("can
 * choose to have any attack you make deal fire damage") was compiled as a forced retype of every attack made in the zone,
 * and the zone ended at the end of the user's next turn. This post-pass, on the compiled item card, puts the resist inside
 * the zone in place of the forced retype, says the per-attack choice is by hand, and gives the zone the encounter's clock
 * ("or until the battle standard is removed" stays the noted removal line it already was). By the card's words only.
 */
import type { Effect, ZoneEffects } from './types.js';

const RESIST_AND_CHOICE = /\b(?:you and )?each ally in the zone gains? resist (\d+) ([a-z]+) and can choose to have any attack (?:you|they) make deal ([a-z]+) damage instead of its normal damage type\b/i;
const ENCOUNTER_OR_UNTIL = /\bthis effect lasts until the end of the encounter or until\b/i;

type Out = { def: { effect: Effect[]; notAutomated?: string[] }; notAutomated: string[] };

export function readZoneResistChoice(out: Out, effectLine: string | null | undefined): void {
  const line = effectLine ?? '';
  const m = RESIST_AND_CHOICE.exec(line);
  if (!m) return;
  const zone = out.def.effect.find((e): e is Extract<Effect, { kind: 'zone' }> => e.kind === 'zone');
  if (!zone) return;
  const inside = zone.effects.whileInside ?? [];
  const forced = inside.findIndex(e => e.kind === 'setDamageType' && e.type.length === 1 && e.type[0].toLowerCase() === m[3].toLowerCase());
  if (forced < 0) return;
  const resist: Effect = { kind: 'resist', value: Number(m[1]), type: m[2].toLowerCase(), duration: 'encounter' };
  const next: ZoneEffects = { ...zone.effects, whileInside: [...inside.slice(0, forced), resist, ...inside.slice(forced + 1)] };
  zone.effects = next;
  if (ENCOUNTER_OR_UNTIL.test(line)) zone.duration = 'encounter';
  const note = `each creature in the zone may choose to have an attack deal ${m[3].toLowerCase()} damage instead — by hand (the resist ${m[1]} ${m[2].toLowerCase()} is applied)`;
  if (!out.notAutomated.includes(note)) out.notAutomated.push(note);
  out.def.notAutomated = [...(out.def.notAutomated ?? []), note];
}

/**
 * 0.8.353 (O-GEAR2 — the damage-type pick the delve's Targets panel offers, `ViewPower.damageTypes`): a Special line that
 * makes the choice at each use — Elemental Spirits (Seeker, ID_FMP_POWER_9502): "Choose cold, fire, lightning, or thunder
 * whenever you use this power. Your choice determines the power's damage type." The Special line was read for its
 * movement sentences only, so the card dealt untyped damage and the pick never showed. The sentence becomes the card's
 * `chooseDamageType` (the engine gives the chosen type to every damage of the power that prints none — "damage of the
 * chosen type"); "Your choice determines the power's damage type" is its own restatement. Null when the line is not this.
 */
const TYPES = '(?:acid|cold|fire|force|lightning|necrotic|poison|psychic|radiant|thunder)';
const CHOOSE_EACH_USE = new RegExp(`^choose (${TYPES}(?:(?:,\\s*|\\s+)(?:or\\s+)?${TYPES})+) (?:damage )?(?:whenever|each time|every time) you use this power\\.?$`, 'i');
const RESTATED = /^your choice determines the power's damage type\.?$/i;

export function specialDamageTypeChoice(sentences: readonly string[]): { any: string[]; used: string[] } | null {
  for (const s of sentences) {
    const m = CHOOSE_EACH_USE.exec(s.trim());
    if (!m) continue;
    const any = [...new Set(m[1].toLowerCase().match(new RegExp(TYPES, 'g')) ?? [])];
    if (any.length < 2) return null;
    return { any, used: [s, ...sentences.filter(x => RESTATED.test(x.trim()))] };
  }
  return null;
}
