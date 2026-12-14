/**
 * 0.8.351 (V-SIGHT-SEAT; OWED-1105 items 3 and 22, plan §3c decision 7) — what ONE seat is shown of an engine-run fight.
 *
 * One token doc serves every seat, and the engine mirror writes one shared `hidden` flag into it (`hiddenFromParty`:
 * kept from the whole party only when no party creature sees it). Hidden is per observer since 0.8.331 (`hiddenFrom`),
 * so an enemy hidden from one hero but seen by another was drawn for both heroes' players. This module is the seat's
 * own answer, read from the seat's own engine view (`engineClient.view`) and nothing else:
 *
 *  - a creature of another side is kept from this seat when it is hidden from every one of the seat's own living
 *    creatures (the view's `status.hiddenFrom`, which names the viewing side's own creatures — `hiddenFromOurs`), or
 *    when the view does not place it at all (`PlayerView.unseenIds`: never seen, or hidden from the whole side);
 *  - the DM / host of a campaign table sees everything (`seesAll`);
 *  - a seat with no view yet, or with no living creature of its own in it (a spectator, a player whose hero died),
 *    keeps the shared flag alone — the party-wide fallback;
 *  - the seat's own side is never kept from it (allies always see one another, `hiddenFrom`).
 *
 * The same context answers the fog's question (`fogViewerIds`: whose squares see for this seat) and the fog's source
 * (`engineFogSource`: the engine's sight over the view's battlefield), so the token layer, the taps, the targeting and
 * the fog read one rule. Pure: no Vue, no store, no Firestore.
 */
import type { CombatantId, PlayerView, ViewCombatant } from '@heroic4e/shared/combat/types.js';
import { heightOf, type TerrainSource, type TerrainZone } from '@heroic4e/shared/combat/geometry.js';
import { sightTargetsOf, sightZonesOf, type SightTarget } from '../engine/fog/engineSight.js';

/** The seat's view, as much of it as this module reads. */
export type SeatView = Pick<PlayerView, 'combatants'> & Partial<Pick<PlayerView, 'unseenIds' | 'battlefield' | 'zones' | 'conjurations'>>;

/** The map token a conjuration is drawn as on every seat (VttPage's local conjuration tokens). */
export const CONJURATION_TOKEN_PREFIX = 'proving-conj-';
export function conjurationTokenId(conjurationId: string): string { return `${CONJURATION_TOKEN_PREFIX}${conjurationId}`; }

/** 0.8.351 (O-CONJ-B — Shaped Consciousness: "You can see … as if you were in your fragment's space"): the tokens of the
 *  conjurations that see for these creatures (the view's `seesFrom`). */
export function seeingConjurationTokenIds(view: SeatView, ownerIds: ReadonlySet<CombatantId>): string[] {
  return (view.conjurations ?? []).filter(cj => cj.seesFrom && ownerIds.has(cj.ownerId)).map(cj => conjurationTokenId(cj.id));
}

/** 0.8.353 (O-CONJ-D — owed from O-CONJ-B: "in a delve another player's fragment does not light MY fog"): in a delve the fog
 *  is the party's (`fogViewerIds` → null: every party token with vision), so a seeing conjuration of ANY living party
 *  creature lights it — its token is given vision whoever's seat it is. A campaign table keeps each seat's own
 *  (`fogViewerIds` lists the seat's creatures and their own fragments). */
export function conjurationSeesForParty(view: SeatView, cj: { ownerId: CombatantId; seesFrom?: true }): boolean {
  if (!cj.seesFrom) return false;
  const owner = view.combatants.find(c => c.id === cj.ownerId);
  return !!owner && owner.side === 'party' && !owner.status.dead;
}

export interface SeatContext {
  /** The seat's own engine view; null = no view yet (the shared token flag alone). */
  view: SeatView | null;
  /** The ids of this seat's own creatures (`engineClient.myCombatantIds`). */
  mine: ReadonlySet<CombatantId>;
  /** The DM / host of a campaign table (not in a delve, where nobody has DM sight): sees everything. */
  seesAll: boolean;
}

/** The seat's own creatures that can look: in its view, not dead. Empty = the seat falls back to the party's answer. */
export function seatSeers(ctx: SeatContext): ViewCombatant[] {
  if (!ctx.view) return [];
  return ctx.view.combatants.filter(c => ctx.mine.has(c.id) && !c.status.dead);
}

/**
 * The creatures (= token ids) this seat must not be shown, tapped or targeted. Empty for the DM, for a seat with no
 * view, and — apart from what the view leaves out (`unseenIds`) — for a seat with no living creature of its own.
 */
export function seatHiddenIds(ctx: SeatContext): Set<CombatantId> {
  const out = new Set<CombatantId>();
  if (ctx.seesAll || !ctx.view) return out;
  const seers = seatSeers(ctx);
  // What the view does not place is kept from every seat of the side, mine or not (a table's DM owns the token flag).
  for (const id of ctx.view.unseenIds ?? []) if (!ctx.mine.has(id)) out.add(id);
  if (!seers.length) return out;
  const sides = new Set(seers.map(c => c.side));
  for (const c of ctx.view.combatants) {
    if (sides.has(c.side) || ctx.mine.has(c.id)) continue;
    const from = c.status.hiddenFrom;
    if (!from?.length) continue;
    if (seers.every(s => from.includes(s.id))) out.add(c.id);
  }
  return out;
}

/** Is this creature (token) kept from the seat? One read of `seatHiddenIds` for a single id. */
export function seatHides(ctx: SeatContext, id: CombatantId): boolean {
  return seatHiddenIds(ctx).has(id);
}

/**
 * Whose squares see for this seat's fog. `perSeat` false (a delve: every seat is a party seat and the explored trail is
 * the party's) → null, the caller's own rule (every party token with vision). `perSeat` true (a campaign table run with
 * the engine): the seat's own living creatures; with none (the DM, a spectator, a player whose hero died) the party's
 * living creatures in the view.
 */
export function fogViewerIds(ctx: SeatContext, opts: { perSeat: boolean }): ReadonlySet<CombatantId> | null {
  if (!opts.perSeat || !ctx.view) return null;
  const seers = ctx.seesAll ? [] : seatSeers(ctx);
  // 0.8.351 (O-CONJ-B): a seer's fragment sees for the seat too.
  const withEyes = (ids: CombatantId[]): Set<string> => new Set([...ids, ...seeingConjurationTokenIds(ctx.view!, new Set(ids))]);
  if (seers.length) return withEyes(seers.map(c => c.id));
  return withEyes(ctx.view.combatants.filter(c => c.side === 'party' && !c.status.dead).map(c => c.id));
}

/** The fog's two sources: the engine's own sight (a delve; a campaign table while the engine runs it) or the map's own
 *  line of sight from each token's vision radius (a table with the engine off). */
export type FogSightSource =
  | {
    kind: 'engine';
    /** The battlefield the engine sees by (`PlayerView.battlefield`). */
    battlefield: TerrainSource;
    /** The zones that hinder sight, as the engine's terrain reads them. */
    zones: readonly TerrainZone[];
    /** The creatures the view places, at their heights (a flyer seen over a low cloud has its squares lit). */
    targets: readonly SightTarget[];
    /** The engine's committed square of every creature the view places — sight never reads a dragged sprite. */
    committed: ReadonlyMap<string, { x: number; y: number; altitude?: number }>;
    /** The tokens that see (`fogViewerIds`); null = every party token with vision. Lit tokens always light. */
    viewerIds: ReadonlySet<string> | null;
  }
  | { kind: 'client'; committed?: ReadonlyMap<string, { x: number; y: number; altitude?: number }> | null }
  /** 0.8.353 (T-FOG2, `delveFogSource`): a delve with no engine view yet — shade nothing new, remember nothing. */
  | { kind: 'wait'; committed?: null };

/** The committed squares (and heights) of every creature the view places. */
export function committedSquares(view: Pick<PlayerView, 'combatants'>): Map<string, { x: number; y: number; altitude?: number }> {
  const at = new Map<string, { x: number; y: number; altitude?: number }>();
  for (const c of view.combatants) at.set(c.id, { x: c.pos.x, y: c.pos.y, altitude: heightOf(c) });
  return at;
}

/** The engine's sight as the fog's source, from a seat's view; null without a view or a battlefield. */
export function engineFogSource(view: SeatView | null, viewerIds: ReadonlySet<string> | null): FogSightSource | null {
  if (!view?.battlefield) return null;
  return {
    kind: 'engine',
    battlefield: view.battlefield,
    zones: sightZonesOf(view.zones),
    targets: sightTargetsOf(view.combatants),
    committed: committedSquares(view),
    viewerIds,
  };
}

/** The fog mode this viewer is drawn with: a campaign table run with the engine shades by sight whatever the DM's own
 *  fog mode is (the DM's manual reveals are kept underneath and come back at End); otherwise the table's mode. */
export function fogModeFor(engineTable: boolean, tableMode: 'manual' | 'lineOfSight'): 'manual' | 'lineOfSight' {
  return engineTable ? 'lineOfSight' : tableMode;
}

/** The explored squares the fog is painted with: at an engine-run table the DM's manual reveals read as explored
 *  (dimmed, the layout the DM showed stays readable) under the engine's sight; otherwise the explored trail alone. */
export function fogExploredFor(engineTable: boolean, explored: ReadonlySet<string>, revealed: ReadonlySet<string>): Set<string> {
  if (!engineTable || !revealed.size) return explored as Set<string>;
  const out = new Set(explored);
  for (const k of revealed) out.add(k);
  return out;
}

// ── 0.8.351 (V-TABLE-B): the words a seat reads (V-SIGHT-SEAT's open gap) ──────────────────────────────────────────

/** How a seat-hidden creature is named on that seat: the feed, the banners, the log and the turn lines. */
export const SEAT_UNSEEN_NAME = 'An unseen creature';

/** The names of the creatures kept from this seat (from its own view), longest first so "Kobold Archer" is replaced
 *  before "Kobold". */
export function seatHiddenNames(view: Pick<PlayerView, 'combatants'> | null, hidden: ReadonlySet<string>, nameOfId?: (id: string) => string | null | undefined): string[] {
  if (!hidden.size) return [];
  // A creature hidden from the whole side is not in the view at all (`unseenIds`): its token names it (the browser probe
  // found the log's "Round 1 — Kobold Wallcaller's turn." left named that way).
  const fromView = new Map((view?.combatants ?? []).map(c => [c.id, c.name] as const));
  const names = [...hidden].map(id => fromView.get(id) ?? nameOfId?.(id) ?? '').filter(n => !!n && n.trim().length > 1);
  return [...new Set(names)].sort((a, b) => b.length - a.length);
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A line of text with every seat-hidden creature's name replaced (whole words only). */
export function maskSeatText(text: string, names: readonly string[]): string {
  if (!text || !names.length) return text;
  let out = text;
  for (const n of names) out = out.replace(new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRe(n)}(?=$|[^\\p{L}\\p{N}])`, 'gu'), (_m, pre: string) => `${pre}${pre === '' || /[.!?]\s*$/.test(pre) ? SEAT_UNSEEN_NAME : SEAT_UNSEEN_NAME.toLowerCase()}`);
  return out;
}

/** A structured combat-log entry as this seat reads it: an actor or target the seat is kept from is unnamed (by token
 *  id when the entry carries one, by name otherwise), and its note text masked. The DM (`hidden` empty) reads it whole. */
export function maskSeatCombatEntry<T extends { actor: { name: string; tokenId?: string | null; hidden?: boolean }; targets?: Array<{ name: string; tokenId?: string | null }>; note?: string | null }>(
  e: T, hidden: ReadonlySet<string>, names: readonly string[],
): T {
  if (!hidden.size && !names.length) return e;
  const kept = (who: { name: string; tokenId?: string | null }): boolean => (who.tokenId ? hidden.has(who.tokenId) : names.includes(who.name));
  const actorKept = kept(e.actor);
  const targets = e.targets?.map(t => (kept(t) ? { ...t, name: SEAT_UNSEEN_NAME, tokenId: null } : t));
  const touched = actorKept || (targets ?? []).some((t, i) => t !== e.targets![i]) || (!!e.note && maskSeatText(e.note, names) !== e.note);
  if (!touched) return e;
  return {
    ...e,
    actor: actorKept ? { ...e.actor, name: SEAT_UNSEEN_NAME, tokenId: null, hidden: true } : e.actor,
    ...(targets ? { targets } : {}),
    ...(e.note ? { note: maskSeatText(e.note, names) } : {}),
  };
}
