/**
 * The delve between fights and the map's taps and overlays — pure view logic (0.8.330, three of a user's reports).
 *
 *  - GgBlDr76eyOysT8CuW8B: "did i miss a chance to take a short rest after the second room?
 *    didn't see one pop up". The Legend delve allows one short rest; the party took it after room 1. After room 2 the
 *    room card still said "Rest here or press on" with no rest left and no button to press. The break now says what
 *    is left (`breakHint`), and the log says it at every clear (`breakLogLine`).
 *  - WsWmnyiuDTrt46rdx9X6 item 8c: a prone hero had no way up between fights (`exploringStandUp`); item 5: the fallen
 *    can be hidden from the map (`fallenFoeIds`) and a door no longer opens or closes on the press of a pan or a drag,
 *    nor closes from a tap on the floor beside it (`isTap`, `floorTapMayToggle`).
 *  - rVbW4vGDYo5ojsYDCW32 item 2: zones and auras drawn on the map with a hover/tap card (`mapAreas`, `areasAtCell`).
 */
import type { PlayerView } from '@heroic4e/shared/combat/types.js';

// ── The break after a room (GgBlDr76eyOysT8CuW8B) ──────────────────────────

export interface BreakState {
  /** The HUD's phase: 'cleared' while the party still stands where the last room fell. */
  phase: string | null;
  /** Breaks still to come, the one the party stands in included (`restBreaksLeft`). */
  breaksLeft: number;
  /** Rests left on the delve's budget. */
  restsRemaining: number;
  /** Of those, how many have a break left to be spent in. */
  restsUsable: number;
  /** Only the host's room card has the Short rest button. */
  isHost: boolean;
  /** A rest already taken in this break (one per break). */
  restedThisBreak?: boolean;
}

/** The room card's line in the break after a clear — never "rest here" when there is no rest to take. */
export function breakHint(s: BreakState): string | null {
  if (s.phase !== 'cleared') return null;
  const onward = s.breaksLeft <= 1 ? 'this is the last break; the delve ends when the final room falls.' : 'the next room waits.';
  if (s.restsRemaining <= 0) return `No short rest left in this delve — press on; ${onward}`;
  if (s.restsUsable <= 0) return `Press on — ${onward}`;
  if (s.restedThisBreak) return `Rested — press on; ${onward}`;
  return s.isHost
    ? `Rest here (Short rest, below) or press on — ${onward}`
    : `The host can take a short rest here, or press on — ${onward}`;
}

/**
 * The log's line at a clear that opens a break — the "pop up" the reporter looked for, in the one place every seat
 * reads. Null when the clear ended the delve (no break follows the last room).
 */
export function breakLogLine(s: { restsRemaining: number; restsAllowed: number; tierLabel: string; delveOver: boolean }): string | null {
  if (s.delveOver) return null;
  if (s.restsRemaining > 0) {
    const n = s.restsRemaining;
    return `A break: ${n} short rest${n === 1 ? '' : 's'} left this delve — the host's Short rest button on the room card spends one here, or press on.`;
  }
  if (s.restsAllowed <= 0) return `No short rest in this delve (${s.tierLabel}) — press on.`;
  return `No short rest left — this ${s.tierLabel} delve allows ${s.restsAllowed} and ${s.restsAllowed === 1 ? 'it has' : 'they have all'} been taken. Press on.`;
}

// ── Standing up between fights (WsWmnyiuDTrt46rdx9X6 8c) ───────────────────

/** The hero card's way up while exploring: free, no action economy between fights. Null when not prone or fighting. */
export function exploringStandUp(phase: string | null | undefined, conditions: ReadonlyArray<{ kind: string }>): { label: string; hint: string } | null {
  if (phase !== 'exploration') return null;
  if (!conditions.some(c => c.kind === 'prone')) return null;
  return { label: 'Stand up', hint: 'Free while exploring — there is no action economy between fights.' };
}

// ── The fallen, and taps that are taps (WsWmnyiuDTrt46rdx9X6 5) ────────────

/** The fallen foes (and fallen creatures of any side but the party's): what "Hide the fallen" takes off the map and
 *  out of the tap. A hero or companion down on the floor stays — a dying ally is someone to reach. */
export function fallenFoeIds(combatants: ReadonlyArray<{ id: string; side: string; kind: string; wound: string }>): Set<string> {
  const out = new Set<string>();
  for (const c of combatants) if (c.side !== 'party' && c.kind !== 'object' && c.wound === 'dead') out.add(c.id);
  return out;
}

/** A press that travelled this far (CSS pixels) is a pan or a drag, not a tap. */
export const TAP_MAX_TRAVEL_PX = 10;
/** A press held this long is a long-press (the context menu opens at 550 ms), not a tap. */
export const TAP_MAX_MS = 500;

/** `touch`: the press came from a finger. 0.8.330 (client review): the time limit tells a tap from a long-press on a
 *  phone; a mouse click held longer than half a second is still a click, so it is judged by travel alone. */
export interface PressPoint { x: number; y: number; at: number; touch?: boolean }

export function isTap(down: PressPoint, up: PressPoint): boolean {
  return Math.hypot(up.x - down.x, up.y - down.y) <= TAP_MAX_TRAVEL_PX && (!down.touch || up.at - down.at <= TAP_MAX_MS);
}

/** A tap on the floor near a door: in a delve it OPENS a closed door and never closes an open one — a tap aimed at a
 *  creature or the floor beside the doorway closed doors by mistake. Closing is the door's own CLOSE tag or the hero
 *  card's door button. Outside a delve the table keeps its old toggle. */
export function floorTapMayToggle(doorState: string | null | undefined, inDelve: boolean): boolean {
  return !inDelve || doorState !== 'open';
}

// ── Zones and auras on the map (rVbW4vGDYo5ojsYDCW32 2) ────────────────────

export interface MapArea {
  id: string;
  kind: 'zone' | 'aura';
  /** "Cloud of Darkness" — the zone's or aura's own name. */
  title: string;
  /** One line: the kind, the maker and the power, the clock, what the engine does with it. */
  detail: string;
  cells: Array<{ x: number; y: number }>;
  /** Overlay tint: zones one colour, the party's auras another, everyone else's a third. */
  color: number;
}

export const ZONE_COLOR = 0xd946ef;
export const PARTY_AURA_COLOR = 0x14b8a6;
export const FOE_AURA_COLOR = 0xf59e0b;

const SMALL_WORDS = new Set(['of', 'the', 'a', 'an', 'and', 'or', 'in', 'on', 'to', 'with', 'at', 'by', 'for']);
/** "cloud of darkness" → "Cloud of Darkness" (the engine keeps zone labels lower-case). */
const titleCase = (s: string): string => s.split(/(\s+)/).map((w, i) => (i > 0 && SMALL_WORDS.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1))).join('');

function zoneDetail(maker: string | null, source: string | null, duration: string | null | undefined, does: readonly string[] | undefined): string {
  const head = source && maker ? `Zone from ${maker}'s ${source}` : maker ? `Zone made by ${maker}` : source ? `Zone from ${source}` : 'Zone';
  return [head, duration ?? null, does?.length ? does.join(', ') : null].filter((x): x is string => !!x).join(' · ');
}

/** 0.8.353 (O-FLOW-UX2): a fog bank's card line — its band in plain words. */
export function fogBankDetail(band: { low: number; high: number } | null): string {
  if (!band) return 'Part of the map · Blocks sight at every height';
  const reach = band.low === 0 && band.high === 0 ? 'at ground level only'
    : band.low === 0 ? `up to ${band.high + 1} squares high` : `from ${band.low} to ${band.high + 1} squares up`;
  return `Part of the map · Blocks sight ${reach} — from a ledge or flying higher you see over it`;
}

function auraDetail(radius: number, owner: string, duration: string | null | undefined, does: readonly string[] | undefined): string {
  return [`Aura ${radius} around ${owner}`, duration ?? null, does?.length ? does.join(', ') : null].filter((x): x is string => !!x).join(' · ');
}

/**
 * Every zone on the board and every aura of a creature this side can see, as overlays with their card. A zone is its
 * own cells; an aura N covers every square within N of the creature's space (4e measures in squares). A fallen
 * creature's aura is not drawn.
 */
export function mapAreas(v: (Pick<PlayerView, 'zones' | 'combatants'> & { battlefield?: Pick<PlayerView['battlefield'], 'fogBanks'> }) | null | undefined): MapArea[] {
  if (!v) return [];
  const out: MapArea[] = [];
  // 0.8.353 (O-FLOW-UX2, generator v15): the map's own fog banks — drawn and carded like a zone, with how high each
  // reaches (`Battlefield.fogBanks[].band`): a ground-level bank is one a ledge's top or a flier sees over.
  (v.battlefield?.fogBanks ?? []).forEach((f, i) => {
    const cells = f.cells.map(k => { const [x, y] = k.split(',').map(Number); return { x, y }; }).filter(c => Number.isFinite(c.x) && Number.isFinite(c.y));
    if (!cells.length) return;
    out.push({ id: `fog:${i}`, kind: 'zone', title: 'Fog bank', detail: fogBankDetail(f.band ?? null), cells, color: ZONE_COLOR });
  });
  for (const z of v.zones ?? []) {
    const cells = z.cells.map(k => { const [x, y] = k.split(',').map(Number); return { x, y }; }).filter(c => Number.isFinite(c.x) && Number.isFinite(c.y));
    if (!cells.length) continue;
    const owner = v.combatants.find(c => c.id === z.ownerId);
    const maker = z.ownerName ?? owner?.name ?? null;
    // 0.8.369 (ORhjG0BD): the name on the map is the power that made it (the view's `source`), as at the by-hand table;
    // the zone's own label only when the view names no power.
    out.push({ id: `zone:${z.id}`, kind: 'zone', title: z.source?.trim() || titleCase(z.label), detail: zoneDetail(maker, z.source ?? null, z.duration, z.does), cells, color: ZONE_COLOR });
  }
  for (const c of v.combatants) {
    if (c.wound === 'dead' || c.kind === 'object' || !c.auras?.length) continue;
    const size = Math.max(1, c.sizeCells ?? 1);
    for (const a of c.auras) {
      if (!(a.radius > 0)) continue;
      const cells: Array<{ x: number; y: number }> = [];
      for (let x = c.pos.x - a.radius; x <= c.pos.x + size - 1 + a.radius; x++) {
        for (let y = c.pos.y - a.radius; y <= c.pos.y + size - 1 + a.radius; y++) {
          if (x < 0 || y < 0) continue;
          cells.push({ x, y });
        }
      }
      out.push({
        id: `aura:${c.id}:${a.id}`, kind: 'aura', title: titleCase(a.label),
        detail: auraDetail(a.radius, c.name, a.duration ?? null, a.does),
        cells, color: c.side === 'party' ? PARTY_AURA_COLOR : FOE_AURA_COLOR,
      });
    }
  }
  return out;
}

/** The areas covering a square, zones first. */
export function areasAtCell(areas: readonly MapArea[], cell: { x: number; y: number }): MapArea[] {
  return areas.filter(a => a.cells.some(c => c.x === cell.x && c.y === cell.y)).sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'zone' ? -1 : 1));
}

/** A stable signature for redrawing only when something on the map changed. */
export function areasSignature(areas: readonly MapArea[]): string {
  return areas.map(a => `${a.id}|${a.cells.map(c => `${c.x},${c.y}`).join(';')}|${a.detail}`).join('\n');
}

// ── What a drag will spend (U-FLOW: pYRec7PL, hr4UVreX) ────────────────────

/** The engine's answer for a drag, as much of it as the seat needs: is it legal, what action pays, and whether it is
 *  the second half of a double move the seat already agreed to. */
export interface DragLeg {
  legal: boolean;
  /** 'none' = the squares come out of the move action already open (a continue-move). */
  action: 'none' | 'move' | 'standard' | 'minor' | 'free' | string | null;
  squares: number | null;
}

export type DragSpend =
  | { kind: 'continue'; note: string | null }
  | { kind: 'move' }
  | { kind: 'standard'; prompt: { title: string; sub: string; options: Array<{ key: 'yes' | 'no'; label: string; primary?: boolean }> } }
  | { kind: 'other' };

/**
 * One rule for what a combat drag costs, read off the engine's own answer (`propose`): the squares left in an open
 * move action carry on (RC: a move action can be split until something else is done — the engine keeps
 * `moveInProgress`); a fresh move action is spent quietly; and a drag the engine would pay with the STANDARD action
 * (the move is gone) asks first, in the campaign table's words — "Use anyway" — instead of quietly costing the attack.
 */
export function dragSpend(leg: DragLeg | null | undefined, opts: { inCombat: boolean; doubleMoveAgreed: boolean; remainingAfter?: number | null }): DragSpend {
  if (!leg || !leg.legal || !opts.inCombat) return { kind: 'other' };
  if (leg.action === 'none') {
    const left = opts.remainingAfter;
    return { kind: 'continue', note: left != null ? `${left} square${left === 1 ? '' : 's'} left in this move.` : null };
  }
  if (leg.action === 'move') return { kind: 'move' };
  if (leg.action === 'standard' && !opts.doubleMoveAgreed) {
    return {
      kind: 'standard',
      prompt: {
        title: 'That drag will spend your standard action',
        sub: 'Your move action is used up, so this move takes your standard action — no attack this turn. Use anyway?',
        options: [{ key: 'yes', label: 'Use anyway' }, { key: 'no', label: 'Stay', primary: true }],
      },
    };
  }
  return { kind: 'other' };
}
