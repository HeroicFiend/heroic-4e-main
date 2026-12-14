/**
 * 0.8.353 (T-STACK, V7japyTXATsjT8aTcaEB — "I can't click to attack the bat swarm because it's flying on top of
 * downed Battlebrain"): two creatures on one square — a swarm over a hero, a creature over a corpse, a DM's stacked tokens.
 *
 * The map used to answer a press on such a square with ONE token, chosen by a fixed preference: your selected hero, then
 * any hero of yours, then anything not down. A player who runs the whole party therefore always got their own dying hero and
 * never the swarm on top of that hero: with a card primed the tap marked nothing (an ally is no target for the attack), and with
 * no card primed it only re-picked the hero.
 *
 * Now:
 *   - with a card primed, the press is for the card: the one creature on the square it can take (an attack prefers the
 *     enemy), or — when two or more could be meant — a small picker naming them (`primedStackPick`);
 *   - with no card primed, a second press on the same square takes the next creature down the stack, and so on round
 *     (`cycleStackPick`);
 *   - the token layer draws a stack of same-sized tokens side by side, each at a smaller scale (`stackSlots`).
 * Pure functions: VttPage and MapEditorEngine call them; tests/unit/t-stack-1106.test.ts pins them.
 */

export interface StackToken {
  id: string;
  x: number;
  y: number;
  size?: string | null;
  name: string;
  isPlayerControlled?: boolean;
  characterId?: string | null;
  ownerId?: string | null;
  monsterData?: unknown;
  currentHp?: number | null;
  maxHp?: number | null;
  hidden?: boolean;
}

export interface StackPrefs<T extends StackToken> {
  /** The hero the seat has selected (its token wins a plain press first). */
  selectedCharId?: string | null;
  currentUserId?: string | null;
  /** A creature at 0 hit points that is not a hero (a corpse). */
  isDown: (t: T) => boolean;
}

/**
 * The tokens on a square in the order a press takes them: the map's old preference first (your selected hero, a hero of
 * yours, anything not down), then the rest in their own order. The first entry is what a single press always took.
 */
export function stackOrder<T extends StackToken>(here: readonly T[], p: StackPrefs<T>): T[] {
  const first = here.find(t => !!t.characterId && t.characterId === p.selectedCharId)
    ?? here.find(t => !!p.currentUserId && t.ownerId === p.currentUserId && !!t.isPlayerControlled && !t.monsterData)
    ?? here.find(t => !p.isDown(t))
    ?? here[0];
  if (!first) return [];
  const rest = here.filter(t => t !== first);
  // The living before the fallen, so a second press reaches the creature before the corpse under it.
  return [first, ...rest.filter(t => !p.isDown(t)), ...rest.filter(t => p.isDown(t))];
}

/** Where the last plain press on a stacked square landed (one per tab). */
export interface StackPress {
  cellKey: string;
  tokenId: string;
  /** When it was pressed (ms) — a second press inside a double-click is the same press, not the next one. */
  at?: number;
  /** That press marked it (the next press there un-marks it). */
  marked?: boolean;
}

/** Two presses closer than this are a double-click (the table's info popup), which must not walk the stack. */
export const STACK_DOUBLE_PRESS_MS = 350;

/**
 * A plain press (no card primed): the first press takes the stack's first token; a press on the same square after one
 * there takes the next one, and round again. A square with one token is never a stack; the second press of a double-click
 * stays on the token the first one took.
 */
export function cycleStackPick<T extends StackToken>(order: readonly T[], cellKey: string, last: StackPress | null, now?: number): T | null {
  if (order.length === 0) return null;
  if (order.length === 1 || !last || last.cellKey !== cellKey) return order[0];
  const i = order.findIndex(t => t.id === last.tokenId);
  if (i < 0) return order[0];
  if (now != null && last.at != null && now - last.at < STACK_DOUBLE_PRESS_MS) return order[i];
  return order[(i + 1) % order.length];
}

export interface PrimedStackQuery<T extends StackToken> {
  /** Does the primed card's Target line admit this creature (engineUi `primedTapMarks`)? */
  takes: (t: T) => boolean;
  /** Is it at 0 hit points under an attack card (engineUi `primedTapRefusesDowned`)? */
  refusesDowned: (t: T) => boolean;
  isEnemy: (t: T) => boolean;
  /** The card is an attack: an enemy on the square is the one meant. */
  isAttack: boolean;
}

export type PrimedStackAnswer<T> = { kind: 'one'; token: T } | { kind: 'pick'; candidates: T[] } | null;

/**
 * A press on a stacked square with a card primed: who the card is for. Null = nobody here the card can take (the old
 * single-token answer stands, with its own "already down" / "not a target" sentence).
 */
export function primedStackPick<T extends StackToken>(order: readonly T[], q: PrimedStackQuery<T>): PrimedStackAnswer<T> {
  const valid = order.filter(t => q.takes(t) && !q.refusesDowned(t));
  if (valid.length === 0) return null;
  if (q.isAttack) {
    const enemies = valid.filter(q.isEnemy);
    if (enemies.length === 1) return { kind: 'one', token: enemies[0] };
    if (enemies.length > 1) return { kind: 'pick', candidates: enemies };
  }
  return valid.length === 1 ? { kind: 'one', token: valid[0] } : { kind: 'pick', candidates: valid };
}

/** One line for a hover card: "Battlebrain (dying) · Bat Swarm". */
export function stackLine<T extends StackToken>(order: readonly T[], woundOf: (t: T) => string | null): string {
  return order.map(t => { const w = woundOf(t); return w ? `${t.name} (${w})` : t.name; }).join(' · ');
}

/** A creature as the engine's view gives it (enough of `ViewCombatant` for the square test). */
export interface SquareCreature { id: string; name: string; pos: { x: number; y: number }; sizeCells?: number; kind?: string; wound?: string }

/**
 * The Targets panel's "Same square" line: the other living creatures whose space overlaps this one's (a swarm on a dying
 * hero, a creature on another's square), that this seat is shown (`shown`). Objects and the dead are not listed.
 */
export function sameSquareOthers<C extends SquareCreature>(c: C, all: readonly C[], shown: (o: C) => boolean): C[] {
  const span = (o: C): number => Math.max(1, o.sizeCells ?? 1);
  const overlaps = (a: C, b: C): boolean => a.pos.x < b.pos.x + span(b) && b.pos.x < a.pos.x + span(a)
    && a.pos.y < b.pos.y + span(b) && b.pos.y < a.pos.y + span(a);
  return all.filter(o => o.id !== c.id && o.kind !== 'object' && o.wound !== 'dead' && overlaps(c, o) && shown(o));
}

const SIZE_CELLS: Record<string, number> = { tiny: 1, small: 1, medium: 1, large: 2, huge: 3, gargantuan: 4 };

/** The drawing of one token in a stack: its place among `count`, as a scale and an offset in pixels inside its space. */
export interface StackSlot { index: number; count: number; scale: number; dx: number; dy: number }

/**
 * Tokens that stand on exactly the same space (same corner, same size) and are drawn for this viewer, with where each is
 * drawn: two side by side on the diagonal (top-left, bottom-right) at 70 %, three or four in the corners at 55 %. A
 * token alone, or one the viewer cannot see, keeps its full square. `pixelSize` is one square's size.
 */
export function stackSlots<T extends StackToken>(tokens: readonly T[], drawn: (t: T) => boolean, cellPx: number): Map<string, StackSlot> {
  const groups = new Map<string, T[]>();
  for (const t of tokens) {
    if (!drawn(t)) continue;
    const k = `${t.x},${t.y},${SIZE_CELLS[t.size ?? 'medium'] ?? 1}`;
    const g = groups.get(k);
    if (g) g.push(t); else groups.set(k, [t]);
  }
  const out = new Map<string, StackSlot>();
  for (const [k, g] of groups) {
    if (g.length < 2) continue;
    const span = Number(k.split(',')[2]) * cellPx;
    const count = g.length;
    const scale = count === 2 ? 0.7 : 0.55;
    const room = span * (1 - scale);
    g.forEach((t, index) => {
      if (count === 2) out.set(t.id, { index, count, scale, dx: index === 0 ? 0 : room, dy: index === 0 ? 0 : room });
      else {
        const corner = index % 4;
        out.set(t.id, { index, count, scale, dx: corner % 2 === 0 ? 0 : room, dy: corner < 2 ? 0 : room });
      }
    });
  }
  return out;
}
