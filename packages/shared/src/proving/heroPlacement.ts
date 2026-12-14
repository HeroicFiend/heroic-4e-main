/**
 * 0.8.351 (lane O-CONJ-C — owed from O-CONJ-A: "the hero bot never picks squares for these utility dailies, so it no
 * longer uses them (the engine refuses them without squares)"): the hero bot's pick of squares for a card that conjures
 * into PICKED squares (`conjure.placement` — Static Mote, Guardian Archons, Tentacles of Cryonax, Spellplague Guardians,
 * Call Forth the Seven Keys, Knights of Unyielding Valor, Void Shard, Shaped Consciousness).
 *
 * One simple rule, the nearest useful square: of the squares the engine would light for the seat (`placementCells`:
 * within range, in the map, open, seen, line of effect), the ones nearest the nearest alerted enemy first (beside it
 * where it can — a mote or tentacle that hurts what stands by it, a guardian that blocks its way or makes an opportunity
 * attack through it), then nearest the hero, then by the square's name; N distinct squares for a card that conjures N.
 * The spirit companion has its own call (`companionCallCandidates`). A card whose conjuration of the same name already
 * stands is not used again while it does.
 */
import type { Cell, Combatant, EncounterState, PowerDef } from '../combat/types.js';
import { footprintCells, footprintDistance, keyOf, type Terrain } from '../combat/geometry.js';
import { placementCells, placementOf } from '../combat/engine/conjurations.js';
import type { ExtraCandidate } from './brain.js';
import { byCodePoint } from '../combat/compare.js';

type Conjure = Extract<PowerDef['effect'][number], { kind: 'conjure' }>;
const conjureOf = (p: PowerDef): Conjure | undefined => [...(p.before ?? []), ...p.effect].find((e): e is Conjure => e.kind === 'conjure');

/** The N squares the hero bot puts a card's conjurations in (null when it has none to pick or no enemy to aim at). */
export function heroPlacementSquares(state: EncounterState, t: Terrain, actor: Combatant, power: PowerDef, enemies: readonly Combatant[]): Cell[] | null {
  const place = placementOf(power);
  if (!place || !enemies.length) return null;
  const count = Math.max(1, place.count ?? 1);
  const occupied = new Set<string>();
  for (const c of Object.values(state.combatants)) if (!c.status.dead && !c.status.removed) for (const f of footprintCells(c.pos, c.sizeCells)) occupied.add(keyOf(f));
  for (const cj of state.conjurations) if (cj.blocks === 'all') for (const k of cj.cells) occupied.add(k);
  const cells = placementCells(t, actor, place.range, occupied, state.battlefield.elevation);
  if (cells.length < count) return null;
  const nearest = [...enemies].sort((a, b) => footprintDistance(actor.pos, actor.sizeCells, a.pos, a.sizeCells) - footprintDistance(actor.pos, actor.sizeCells, b.pos, b.sizeCells) || byCodePoint(a.id, b.id))[0];
  const toFoe = (c: Cell): number => footprintDistance(c, 1, nearest.pos, nearest.sizeCells);
  const toMe = (c: Cell): number => footprintDistance(actor.pos, actor.sizeCells, c, 1);
  const ranked = [...cells].sort((a, b) => toFoe(a) - toFoe(b) || toMe(a) - toMe(b) || byCodePoint(keyOf(a), keyOf(b)));
  return ranked.slice(0, count);
}

/** The hero bot's candidates: each usable placed-conjuration card of this action, aimed by `heroPlacementSquares`. */
export function heroPlacementCandidates(state: EncounterState, t: Terrain, actor: Combatant, enemies: readonly Combatant[], usable: (p: PowerDef) => boolean, action: 'standard' | 'minor'): ExtraCandidate[] {
  const out: ExtraCandidate[] = [];
  const powers = actor.powers.map(p => p.def).filter(p => p.action === action && !!placementOf(p) && !!conjureOf(p) && !conjureOf(p)?.companion && usable(p)).sort((a, b) => byCodePoint(a.id, b.id));
  for (const power of powers) {
    const cj = conjureOf(power);
    const label = cj?.label ?? power.name;
    if (state.conjurations.some(x => x.ownerId === actor.id && (x.sourcePowerId === power.id || x.label === label || x.label.startsWith(`${label} `)))) continue;
    const squares = heroPlacementSquares(state, t, actor, power, enemies);
    if (!squares) continue;
    const near = enemies.filter(e => squares.some(c => footprintDistance(c, 1, e.pos, e.sizeCells) <= 2)).length;
    // A daily is kept for a fight with something to use it on; an at-will or encounter card is a fair use any turn.
    if (power.usage.kind === 'daily' && near < 2) continue;
    const score = 3 + Math.min(3, near) + (power.usage.kind === 'atWill' ? 0.5 : 0);
    out.push({
      command: { type: 'UsePower', actorId: actor.id, powerId: power.id, targetIds: [], origin: squares[0], ...(squares.length > 1 ? { options: { placements: squares.slice(1) } } : {}) },
      score,
      rationale: `${actor.name} places ${label} at ${squares.map(c => `${c.x},${c.y}`).join(' / ')}`,
    });
  }
  return out;
}
