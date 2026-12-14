/**
 * 0.8.351 (lane O-CONJ-A — owed from 0.8.348 F-CONJ "Honest gaps"): the placement of a card that conjures SEVERAL things,
 * and of the shaman's spirit companion, read onto the `conjure` effect after F-CONJ's readers (`refineConjurations`).
 *
 *   "You conjure three elemental guardians, each in an unoccupied square in the burst."   (Guardian Archons, Close burst 5)
 *   "You conjure two icy tentacles, each in an unoccupied square in the burst."           (Tentacles of Cryonax, Close burst 10)
 *   "You conjure five human-shaped creatures. Each occupies 1 square."                    (Spellplague Guardians, Ranged 10)
 *   "You conjure seven keybearers in unoccupied squares within range."                    (Call Forth the Seven Keys, Close burst 10)
 *   "You conjure four ghostly knights, each occupying a different square within range."   (Knights of Unyielding Valor, Ranged 10)
 *       → `count: N` and `placement: { range }` — N one-square conjurations, each in a square the seat picks (they all
 *         used to stand as ONE conjuration beside the caster, or one square at the aimed point);
 *   "You conjure your spirit companion in an unoccupied square in the burst."             (Call Spirit Companion, Close burst 20)
 *       → `placement: { range: 20 }` — the seat picks its square (F-CONJ left it beside the caster).
 *
 * The range is the card's: a close burst's size, a ranged card's range. A shaped conjuration (a wall, a zone-like area)
 * is not one of these and is left alone.
 */
import type { Effect, PowerDef } from '../types.js';
import type { PcPowerInput } from '../compilePcPower.js';

type Conjure = Extract<Effect, { kind: 'conjure' }>;

const WORDS: Record<string, number> = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const SEVERAL = /\byou conjure (two|three|four|five|six|seven|eight|nine|ten|\d{1,2})\s+[a-z]/i;
const IN_BURST = /\bin\s+an\s+unoccupied\s+(?:square|space)\s+(?:in|within)\s+the\s+burst\b/i;

function cardRange(def: PowerDef): number | null {
  if (def.area.kind === 'closeBurst') return def.area.size;
  if (def.area.kind === 'ranged') return def.area.range;
  return null;
}

/** Mutates `def`: the count and placement of a several-conjuration card, the spirit companion's picked square. */
export function refineConjurationPlacements(def: PowerDef, p: Pick<PcPowerInput, 'effectLine'>): void {
  const conjures = [...(def.before ?? []), ...def.effect].filter((e): e is Conjure => e.kind === 'conjure');
  if (conjures.length !== 1) return;
  const cj = conjures[0];
  const text = (p.effectLine ?? '').replace(/\s+/g, ' ');
  const range = cardRange(def);
  if (range == null) return;
  if (cj.companion === 'spirit') {
    if (!cj.placement && def.area.kind === 'closeBurst' && IN_BURST.test(text)) cj.placement = { range, unoccupied: true };
    return;
  }
  const m = SEVERAL.exec(text);
  if (!m) return;
  const n = WORDS[m[1].toLowerCase()] ?? parseInt(m[1], 10);
  if (!Number.isFinite(n) || n < 2) return;
  // A ranged "shape" here is the S7 reader's one square at the aimed point; any other shape is a real footprint.
  if (cj.shape && cj.shape.kind !== 'ranged') return;
  delete cj.shape;
  cj.count = n;
  cj.placement = { range, unoccupied: true };
}
