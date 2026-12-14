/**
 * 0.8.365 (lane Z3): what a zone's actions and events do at the by-hand table — the same reading the delve's engine makes
 * (shared zoneActs1206.ts `ZoneAct1206.do`, zoneEvents1206.ts `ZoneEvent1206`), turned into steps the table's own tools
 * take: a damage roll through the zone-damage prompt (Roll & apply), healing through the regeneration prompt (Apply), a
 * condition laid on the token, a forced move or anything else said for the DM. Pure: VttPage runs the steps.
 *
 *  - `zoneActPlan1206` — the "Zone: <power> — <action>" entry on the bar: move the zone (`move`, the template re-aimed and
 *    the zone moved at most that far, `zoneMovedCells1206`), lay what it does on the creatures in the zone (`steps`), the
 *    owner's named card (`power`), or its reason (`hand`).
 *  - `zoneDropSteps1206` — "When any enemy within the zone drops to 0 hit points, each ally within the zone regains 10 hit
 *    points": the steps for a creature the table saw drop to 0 inside a zone with such a sentence. The table sees a drop
 *    (the HP it shows); the other events (a hit, damage from an attack, a surge spent, a forced move) are the delve's
 *    engine's — at the table they stay in the zone's by-hand notes (zoneTiming `byHand`).
 */
import { parseZoneText } from '@heroic4e/shared/combat/effectText.js';
import type { Effect, ZoneAct1206, ZoneEvent1206, ZoneFilter } from '@heroic4e/shared/combat/types.js';
import type { TokenAt1206, ZoneOnMap1206 } from './zoneGrants1206.js';

export type ZoneTableStep1206 =
  | { kind: 'damage'; tokenId: string; expr: string; type: string; label: string }
  | { kind: 'heal'; tokenId: string; amount: number; label: string }
  | { kind: 'temp'; tokenId: string; amount: number; label: string }
  | { kind: 'condition'; tokenId: string; conditionId: string; clock: 'saveEnds' | 'endOfOwnerNext' | 'endOfThisTurn' | 'encounter'; label: string }
  | { kind: 'note'; tokenId: string | null; text: string };

export type ZoneActPlan1206 =
  | { kind: 'move'; zoneId: string; squares: number; label: string; text: string }
  | { kind: 'steps'; steps: ZoneTableStep1206[]; label: string; text: string; none?: string }
  | { kind: 'power'; name: string; label: string; text: string }
  | { kind: 'hand'; why: string; label: string; text: string };

const cache = new Map<string, ReturnType<typeof parseZoneText> | null>();
function readZone(text: string): ReturnType<typeof parseZoneText> | null {
  if (!cache.has(text)) {
    let z: ReturnType<typeof parseZoneText> | null = null;
    try { z = parseZoneText(text, { split: true }); } catch { z = null; }
    if (cache.size > 200) cache.clear();
    cache.set(text, z);
  }
  return cache.get(text) ?? null;
}

const inside = (zone: ZoneOnMap1206, tok: TokenAt1206): boolean => tok.cells.some(c => zone.cells.includes(c));

function sideMatches(f: ZoneFilter, zone: ZoneOnMap1206, tok: TokenAt1206): boolean {
  const own = zone.ownerTokenId != null && tok.id === zone.ownerTokenId;
  const sameSide = zone.ownerPc == null ? null : tok.pc === zone.ownerPc;
  switch (f) {
    case 'creature': return true;
    case 'self': return own;
    case 'allyOrSelf': return own || sameSide === true;
    case 'ally': return !own && sameSide === true;
    default: return sameSide === false;
  }
}

const CLOCK: Record<string, 'saveEnds' | 'endOfOwnerNext' | 'endOfThisTurn' | 'encounter'> = {
  saveEnds: 'saveEnds', eont: 'endOfOwnerNext', thisTurn: 'endOfThisTurn', encounter: 'encounter',
};

/** The table's steps for engine effects landing on these tokens (the effects' own `who` is the creature they land on). */
export function zoneEffectSteps1206(effects: Effect[], tokenIds: string[], label: string): ZoneTableStep1206[] {
  const out: ZoneTableStep1206[] = [];
  for (const id of tokenIds) {
    for (const e of effects) {
      if (e.kind === 'damage') {
        const d = (e as { damage?: { dice?: string | number; type?: string[]; ability?: string } }).damage;
        const expr = String(d?.dice ?? '').replace(/\s+/g, '');
        if (expr && !d?.ability) out.push({ kind: 'damage', tokenId: id, expr, type: d?.type?.[0]?.toLowerCase() ?? 'untyped', label });
        else out.push({ kind: 'note', tokenId: id, text: `${label}: damage worked out by hand` });
      } else if (e.kind === 'heal') {
        const h = e as { amount?: number; tempHp?: number };
        if (typeof h.amount === 'number' && h.amount > 0) out.push({ kind: 'heal', tokenId: id, amount: h.amount, label });
        else if (typeof h.tempHp === 'number' && h.tempHp > 0) out.push({ kind: 'temp', tokenId: id, amount: h.tempHp, label });
        else out.push({ kind: 'note', tokenId: id, text: `${label}: healing worked out by hand (a surge's worth or a modifier)` });
      } else if (e.kind === 'knockProne') {
        out.push({ kind: 'condition', tokenId: id, conditionId: 'prone', clock: 'encounter', label });
      } else if (e.kind === 'condition') {
        const c = e as { condition?: string; duration?: unknown };
        const clock = typeof c.duration === 'string' ? CLOCK[c.duration] : undefined;
        if (c.condition && clock) out.push({ kind: 'condition', tokenId: id, conditionId: c.condition, clock, label });
        else out.push({ kind: 'note', tokenId: id, text: `${label}: ${c.condition ?? 'a condition'} laid by hand (its clock is not one the table keeps)` });
      } else if (e.kind === 'forcedMove') {
        const f = e as { move?: string; squares?: number };
        out.push({ kind: 'note', tokenId: id, text: `${label}: ${f.move ?? 'move'} it ${f.squares ?? ''} square${f.squares === 1 ? '' : 's'} — drag it on the map` });
      } else if (e.kind === 'teleport' || e.kind === 'shift') {
        const f = e as { squares?: number };
        out.push({ kind: 'note', tokenId: id, text: `${label}: ${e.kind} ${f.squares ?? ''} squares — drag it on the map` });
      } else {
        out.push({ kind: 'note', tokenId: id, text: `${label}: ${e.kind} — by hand` });
      }
    }
  }
  return out;
}

/** What the bar entry `zone:<zoneId>:<index>` does, for this actor and these tokens (picked = the creatures selected). */
export function zoneActPlan1206(zone: ZoneOnMap1206 & { id: string }, index: number, actor: TokenAt1206, tokens: TokenAt1206[], picked: TokenAt1206[]): ZoneActPlan1206 | null {
  const z = zone.description ? readZone(zone.description) : null;
  const a = (z?.actions ?? [])[index] as (ZoneAct1206 & { do?: ZoneAct1206['do']; why?: string }) | undefined;
  if (!a) return null;
  const label = zone.label || 'Zone';
  const text = a.text;
  const d = a.do;
  if (!d) return { kind: 'hand', why: a.why ?? 'what the action does is not read', label, text };
  if ('move' in d) return { kind: 'move', zoneId: zone.id, squares: d.move, label, text };
  if ('power' in d) return { kind: 'power', name: d.power, label, text };
  if (d.on === 'self') {
    return { kind: 'steps', steps: zoneEffectSteps1206(d.effects, [actor.id], label), label, text };
  }
  const reach = (t: TokenAt1206): boolean => inside(zone, t) && sideMatches((d.filter ?? 'creature') as ZoneFilter, zone, t);
  if (d.on === 'oneInZone') {
    const one = picked.filter(reach);
    if (one.length !== 1) return { kind: 'steps', steps: [], label, text, none: one.length ? 'select only one creature in the zone' : 'select the creature in the zone it is for' };
    return { kind: 'steps', steps: zoneEffectSteps1206(d.effects, [one[0].id], label), label, text };
  }
  const each = tokens.filter(reach);
  return { kind: 'steps', steps: zoneEffectSteps1206(d.effects, each.map(t => t.id), label), label, text, ...(each.length ? {} : { none: 'no creature stands in the zone' }) };
}

/** The steps a creature's drop to 0 hit points sets off in the zones it stood in. */
export function zoneDropSteps1206(zones: Array<ZoneOnMap1206 & { id: string }>, dropped: TokenAt1206, tokens: TokenAt1206[]): ZoneTableStep1206[] {
  const out: ZoneTableStep1206[] = [];
  for (const zone of zones) {
    const z = zone.description ? readZone(zone.description) : null;
    if (!z) continue;
    const events = [z.effects, ...(z.sides ?? [])].flatMap(t => (t.onEvent ?? []) as ZoneEvent1206[]).filter(e => e.when === 'creatureDrops');
    for (const ev of events) {
      if (!sideMatches(ev.who, zone, dropped)) continue;
      if (ev.whoIn && !inside(zone, dropped)) continue;
      const to = ev.to === 'subject' ? [dropped]
        : ev.to === 'inZone' ? tokens.filter(t => inside(zone, t) && sideMatches(ev.toWho ?? 'creature', zone, t) && !(ev.exceptSubject && t.id === dropped.id) && t.id !== dropped.id)
        : [];
      if (!to.length) { out.push({ kind: 'note', tokenId: null, text: `${zone.label || 'Zone'}: ${ev.text} — nobody it names stands in the zone` }); continue; }
      out.push(...zoneEffectSteps1206(ev.effects, to.map(t => t.id), zone.label || 'Zone'));
    }
  }
  return out;
}

/** The zone moved toward where the template was pinned, at most `squares` squares (each axis — a diagonal counts as one):
 *  its own squares shifted, whatever shape it has. */
export function zoneMovedCells1206(cells: string[], pinned: Array<{ x: number; y: number }>, squares: number): string[] {
  if (!cells.length || !pinned.length) return cells;
  const pts = cells.map(k => k.split(',').map(Number) as [number, number]);
  const cx = (Math.min(...pts.map(p => p[0])) + Math.max(...pts.map(p => p[0]))) / 2;
  const cy = (Math.min(...pts.map(p => p[1])) + Math.max(...pts.map(p => p[1]))) / 2;
  const px = (Math.min(...pinned.map(p => p.x)) + Math.max(...pinned.map(p => p.x))) / 2;
  const py = (Math.min(...pinned.map(p => p.y)) + Math.max(...pinned.map(p => p.y))) / 2;
  const clamp = (v: number): number => Math.max(-squares, Math.min(squares, Math.round(v)));
  const dx = clamp(px - cx);
  const dy = clamp(py - cy);
  return pts.map(([x, y]) => `${x + dx},${y + dy}`);
}
