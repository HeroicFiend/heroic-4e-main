/**
 * 0.8.353 (lane O-ITEMS2) — the item lines 0.8.351 (O-ITEMS) left noted on the 14 augment items, read where the grammar can.
 * Card text as production prints it (the live site's API, /api/entries/<id>, read 2026-11-06).
 *
 *   POWER    Psychokinetic Weapon (ID_FMP_MAGIC_ITEM_8653..8658): "Make a ranged basic attack using this weapon, even if it
 *            doesn't have the light thrown or the heavy thrown property. [If the weapon doesn't have a range specified, its
 *            range is 5/10 for this attack.] The weapon returns to your hand after the attack." — `readThrownAnyway`.
 *   PROPERTY Nimble Shoes: "When you would make an Athletics check, you can make an Acrobatics check instead." (and any "When
 *            you would make an X check, you can make a Y check instead") — `skillInstead`, the better skill rolled.
 *            Nightmare's Keen Senses: "You can make a Perception check to locate a hidden enemy as a free action once on your
 *            turn." — the Search command is free once on the owner's turn (`freeSearchOncePerTurn`).
 *            Diadem of Exquisite Communication: "While you have at least 1 power point, you have telepathy 5." — telepathy
 *            changes nothing the engine plays (speech); the line is no-play-effect with its rule, not a silent automation.
 *            Staff of Scourging Revelation's Critical line: "The target gains vulnerability to psychic damage equal to twice
 *            the staff's enhancement bonus (save ends)" — the count folded to its number before the crit reader
 *            (`foldTwiceEnhancement`).
 */
import type { CompiledFeature } from '../compileFeature.js';
import type { SheetLine } from '../compileFeature.js';
import type { Effect, PowerDef } from '../types.js';

const SKILLS = 'Acrobatics|Arcana|Athletics|Bluff|Diplomacy|Dungeoneering|Endurance|Heal|History|Insight|Intimidate|Nature|Perception|Religion|Stealth|Streetwise|Thievery';

/** Psychokinetic Weapon's card: a ranged attack card at the printed range (5/10 — the +1's sentence; the +2..+6 cards print
 *  no range sentence and play by the same family rule) whose use is the ranged basic attack made with this weapon as if
 *  thrown (`usePower.thrownAnyway`), and its augment tier's 1[W] riding that same swing. Returns whether it read. */
export function readThrownAnyway(def: PowerDef, effectLine: string | null | undefined, itemName: string, notAutomated: string[]): boolean {
  const line = String(effectLine ?? '').replace(/\s+/g, ' ').trim();
  const m = /^Make a ranged basic attack using this weapon, even if it doesn't have the light thrown or the heavy thrown property\.(?: If the weapon doesn't have a range specified, its range is (\d+)\/(\d+) for this attack\.)?(?: The weapon returns to your hand after the attack\.)?/i.exec(line);
  if (!m) return false;
  const spec = { range: m[1] ? Number(m[1]) : 5, long: m[2] ? Number(m[2]) : 10 };
  const swing = (onHit?: Effect[]): Effect => ({ kind: 'usePower', power: '$rba', who: 'target', withItem: itemName, thrownAnyway: { ...spec }, ...(onHit?.length ? { onHit } : {}) });
  def.area = { kind: 'ranged', range: spec.range, long: spec.long };
  def.targets = { count: 'one', filter: 'creature', text: 'one creature' };
  def.effect = [swing()];
  for (const tier of def.augments ?? []) {
    const rba = (tier.effect ?? []).find((e): e is Extract<Effect, { kind: 'usePower' }> => e.kind === 'usePower' && e.power === '$rba');
    if (rba) tier.effect = [swing(rba.onHit)];
  }
  const own = (n: string): boolean => /\blight thrown or the heavy thrown\b|\brange specified\b|\breturns to your hand\b/i.test(n);
  const kept = notAutomated.filter(n => !own(n));
  notAutomated.splice(0, notAutomated.length, ...kept);
  if (kept.length) def.notAutomated = [...kept]; else delete def.notAutomated;
  return true;
}

/** "…equal to twice the staff's enhancement bonus" → the number, before the Critical line's reader. */
export function foldTwiceEnhancement(text: string, enhancement: number): string {
  if (!enhancement) return text;
  return text.replace(/\bequal to twice (?:the|this) (?:staff|weapon|rod|orb|wand|totem|implement|item|armor)\s*'s enhancement bonus\b/gi, `equal to ${enhancement * 2}`);
}

/** The property sentences above. `property.lines` noted for them become automated (or no play effect, with its rule). */
export function readItemPropertyLines1106(itemName: string, property: CompiledFeature, sentences: string[]): void {
  const settle = (s: string, verdict: SheetLine['verdict'], extra: Partial<SheetLine> = {}): void => {
    const own = s.replace(/\s+/g, ' ').trim().replace(/\.$/, '');
    let found = false;
    for (const l of property.lines) {
      if (l.verdict !== 'noted') continue;
      const hay = `${l.text} ${l.note ?? ''}`;
      if (!(hay.includes(own) || own.includes(l.text.replace(/\.$/, '')) || (l.note && own.includes(l.note.replace(/^trigger not understood:\s*/i, '').replace(/\.$/, '').split(' (standing scope')[0])))) continue;
      l.verdict = verdict; l.via = verdict === 'noPlayEffect' ? 'residual' : 'engine'; Object.assign(l, extra);
      if (verdict === 'automated') delete l.note;
      found = true;
    }
    if (!found && verdict === 'automated') property.lines.push({ source: itemName, kind: 'itemProperty', text: own, verdict: 'automated', via: 'engine' });
    property.notAutomated = property.notAutomated.filter(n => !(own.includes(n.replace(/^trigger not understood:\s*/i, '').replace(/\.$/, '').split(' (standing scope')[0]) || n.includes(own)));
  };
  for (const raw of sentences) {
    const s = raw.replace(/\s+/g, ' ').trim();
    let m: RegExpExecArray | null;
    if ((m = new RegExp(`^When(?:ever)? you would make an? (${SKILLS}) check, you can make an? (${SKILLS}) check instead\\.?$`, 'i').exec(s))) {
      property.modifiers.push({ source: itemName, applies: 'skillInstead', type: 'untyped', value: 0, skill: m[1], insteadSkill: m[2], predicate: { kind: 'always' } });
      settle(s, 'automated');
      continue;
    }
    if (/^You can make a Perception check to locate a hidden (?:enemy|creature) as a free action once (?:on|during) (?:each of )?your turns?\.?$/i.test(s)) {
      if (!property.features.includes('freeSearchOncePerTurn')) property.features.push('freeSearchOncePerTurn');
      settle(s, 'automated');
      continue;
    }
    if (/^(?:While [^,]+, )?you (?:have|gain) telepathy \d+\.?$/i.test(s)) {
      settle(s, 'noPlayEffect', { family: 'none.outOfCombat', rule: 1 });
      continue;
    }
  }
  if (property.lines.length && property.lines.every(l => l.verdict !== 'noted')) {
    property.verdict = property.lines.some(l => l.verdict === 'automated') ? 'automated' : property.lines.some(l => l.verdict === 'manual') ? 'manual' : 'noPlayEffect';
  }
}
