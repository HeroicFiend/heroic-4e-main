/**
 * 0.8.348 (D-WEAPONS, item 3 — Living Death Strike, Well of Death; Dragon 372's vampire/necromancer cards): the surge-
 * bought damage sentence printed in a card's Effect (or Special) line.
 *
 *   "You can lose a healing surge to deal an additional 2[W] necrotic damage."                       (Living Death Strike)
 *   "An ally within 5 squares of you can lose a healing surge to allow you to deal an additional 2d8 necrotic damage."
 *                                                                                                      (Well of Death)
 *
 * Before 0.8.348 the grammar read the sentence as an Effect that ALWAYS dealt the extra damage (hit or miss) and
 * ALWAYS lost the surge. The option is the user's, made as the power is used, so it is seated the way 0.8.331 seated
 * Feral Assault's "You can lose a healing surge when you use this power to …" (`compileSurgeVariants`): the printed card
 * is the no-surge use, and a sibling card of the same power ("<Name> (lose a healing surge: +2[W] necrotic)") loses the
 * surge before the attack and adds the dice to the hit.
 *  - Dice that share the Hit's own type (Well of Death: 2d8 necrotic on a necrotic hit) join the Hit's damage roll, so a
 *    miss's "Half damage" halves them with the rest and a critical hit maximizes them.
 *  - Dice of another type, or weapon dice (Living Death Strike: 2[W] necrotic on an untyped hit), are their own typed
 *    packet on a HIT. 0.8.351 (O-WEAPONS): printed in the EFFECT line they are dealt hit or miss — on a miss they are
 *    rolled into the packet the Miss line's "Half damage" halves (`DamageSpec.alsoOnMiss`); 0.8.348 left them off the
 *    miss. A Special-line option keeps the hit only.
 *  - The payer: "You" is the user (`surgeCost`, refused without a surge); "An ally within N squares of you" is the
 *    nearest ally within N that has a surge (`surgeCostAlly`, refused when none does).
 *  - 0.8.351 (O-WEAPONS): the ally CAN lose the surge — it is the ally's to give. Before the attack the ally's seat is
 *    asked (`choose`, `decider: 'subject'`, a `chooseEffect` window for that ally's seat): "Lose a healing surge" or
 *    "Keep the healing surge". A brain-run ally, a delve with automatic reactions and a lapsed window take the first
 *    (lose it), as 0.8.348 always did. The ally's dice are then their own packet behind that answer (a `when` on the
 *    labelled condition the answer leaves on the user for the turn), dealt hit or miss like the Effect line says; kept,
 *    the card is the printed attack and no surge is lost.
 */
import type { PcPowerInput } from './compilePcPower.js';
import type { Effect } from './types.js';
import { SPLIT_AFTER_DOT_BANG_QUERY_CAP } from '../rules/lookbehindFree.js';

export interface SurgeDamageOption {
  /** The sentence as printed (for the card's note). */
  sentence: string;
  /** The line it was printed in. */
  line: 'effectLine' | 'specialLine';
  payer: { kind: 'self' } | { kind: 'ally'; within: number };
  /** "2[W]" → weapon dice; "2d8" → literal dice. */
  weaponDice?: number;
  dice?: string;
  /** The damage type the sentence names ("necrotic"); empty when it names none. */
  type: string[];
}

const DAMAGE_TYPES = 'acid|cold|fire|force|lightning|necrotic|poison|psychic|radiant|thunder';
const OPTION = new RegExp(
  String.raw`^(you|an ally within (\d+) squares? of you) can lose (?:a|one) healing surge to (?:allow you to )?deal (?:an )?(?:additional|extra) (\d+)\[W\]|^(you|an ally within (\d+) squares? of you) can lose (?:a|one) healing surge to (?:allow you to )?deal (?:an )?(?:additional|extra) (\d+d\d+)`,
  'i',
);
const TAIL = new RegExp(String.raw`^\s*(?:(${DAMAGE_TYPES})\s+)?damage(?: to (?:the|that|each) target)?\s*\.?\s*$`, 'i');

function sentences(line: string | null | undefined): string[] {
  return (line ?? '').split(SPLIT_AFTER_DOT_BANG_QUERY_CAP).map(s => s.trim()).filter(Boolean);
}

/** The card's surge-bought damage sentence, read; null when it prints none (or one this reader does not take whole). */
export function surgeDamageOption(p: Pick<PcPowerInput, 'effectLine' | 'specialLine'>): SurgeDamageOption | null {
  for (const line of ['effectLine', 'specialLine'] as const) {
    for (const s of sentences(p[line])) {
      const m = OPTION.exec(s);
      if (!m) continue;
      const who = (m[1] ?? m[4]).toLowerCase();
      const within = m[2] ?? m[5];
      const tail = TAIL.exec(s.slice(m[0].length));
      if (!tail) continue;
      return {
        sentence: s, line,
        payer: who === 'you' ? { kind: 'self' } : { kind: 'ally', within: parseInt(within, 10) },
        ...(m[3] ? { weaponDice: parseInt(m[3], 10) } : { dice: m[6].toLowerCase() }),
        type: tail[1] ? [tail[1].toLowerCase()] : [],
      };
    }
  }
  return null;
}

/** The card with the sentence lifted out of its line, so the printed card is the no-surge use. Same object back when
 *  the card prints no such sentence. */
export function withoutSurgeDamageOption<T extends Pick<PcPowerInput, 'effectLine' | 'specialLine'>>(p: T): T {
  const opt = surgeDamageOption(p);
  if (!opt) return p;
  const rest = sentences(p[opt.line]).filter(s => s !== opt.sentence).join(' ');
  return { ...p, [opt.line]: rest || null };
}

/** The sibling's label: what the surge buys. */
export function surgeDamageLabel(opt: SurgeDamageOption): string {
  const dice = opt.weaponDice ? `${opt.weaponDice}[W]` : opt.dice;
  const who = opt.payer.kind === 'ally' ? 'an ally loses a healing surge' : 'lose a healing surge';
  return `${who}: +${dice}${opt.type.length ? ` ${opt.type.join(' ')}` : ''}`;
}

/**
 * Apply the option to a compiled sibling's hit/before lines: the surge loss before the attack and the dice on the hit.
 * Returns false when the card has no Hit damage to add to (the sibling is then not seated).
 */
export function applySurgeDamageOption(def: { name?: string; hit: Effect[]; before?: Effect[]; surgeCost?: number; surgeCostAlly?: { within: number } }, opt: SurgeDamageOption): boolean {
  const primary = def.hit.find((e): e is Extract<Effect, { kind: 'damage' }> => e.kind === 'damage' && (e.who == null || e.who === 'target'));
  if (!primary) return false;
  const sameType = opt.type.length === 0 || (primary.damage.type.length === opt.type.length && opt.type.every(t => primary.damage.type.includes(t)));
  const allyPays = opt.payer.kind === 'ally';
  const paidLabel = `${def.name ?? 'the power'}: an ally's healing surge paid`;
  if (allyPays) {
    // 0.8.351: the ally's dice, behind the ally's answer (see above).
    const extra: Extract<Effect, { kind: 'damage' }> = {
      kind: 'damage', who: 'target',
      damage: { ...(opt.weaponDice ? { weaponDice: opt.weaponDice } : { dice: opt.dice }), type: [...(opt.type.length ? opt.type : primary.damage.type)], extra: true, ...(opt.line === 'effectLine' ? { alsoOnMiss: true } : {}) },
    };
    def.hit.splice(def.hit.indexOf(primary) + 1, 0, { kind: 'when', predicate: { kind: 'self.affectedBy', label: paidLabel }, then: [extra] });
  } else if (opt.dice && sameType) {
    primary.damage = { ...primary.damage, dice: primary.damage.dice ? `${primary.damage.dice}+${opt.dice}` : opt.dice };
  } else {
    const extra: Extract<Effect, { kind: 'damage' }> = {
      kind: 'damage', who: 'target',
      damage: { ...(opt.weaponDice ? { weaponDice: opt.weaponDice } : { dice: opt.dice }), type: [...opt.type], extra: true, ...(opt.line === 'effectLine' ? { alsoOnMiss: true } : {}) },
    };
    def.hit.splice(def.hit.indexOf(primary) + 1, 0, extra);
  }
  if (opt.payer.kind === 'self') {
    def.surgeCost = 1;
    def.before = [{ kind: 'loseSurge', who: 'self' }, ...(def.before ?? [])];
  } else {
    def.surgeCostAlly = { within: opt.payer.within };
    const dice = opt.weaponDice ? `${opt.weaponDice}[W]` : opt.dice;
    // 0.8.353 (O-GEAR2): any willing ally in range with a surge, nearest first; a keep asks the next (engine/allySurgeAsk.ts).
    def.before = [{
      kind: 'allySurgeAsk', within: opt.payer.within, paidLabel, label: def.name?.replace(/\s*\(.*\)$/, '') ?? 'the attack',
      offer: `Lose a healing surge so ${def.name?.replace(/\s*\(.*\)$/, '') ?? 'the attack'} deals +${dice}${opt.type.length ? ` ${opt.type.join(' ')}` : ''} damage`,
    }, ...(def.before ?? [])];
  }
  return true;
}

/** The legality reason for an option an ALLY pays for (`surgeCostAlly`): null when an ally within range has a surge. */
export function allySurgeRefusal(
  power: { name: string; surgeCostAlly?: { within: number } },
  actor: { id: string; side: string; name: string },
  living: ReadonlyArray<{ id: string; side: string; kind?: string; surges: number; status: { dead?: boolean } }>,
  distance: (other: never) => number,
): string | null {
  const need = power.surgeCostAlly;
  if (!need) return null;
  const payer = living.find(c => c.id !== actor.id && c.side === actor.side && c.kind !== 'object' && !c.status.dead && c.surges > 0 && distance(c as never) <= need.within);
  return payer ? null : `${power.name}: no ally within ${need.within} squares of ${actor.name} has a healing surge to lose`;
}
