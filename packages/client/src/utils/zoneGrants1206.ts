/**
 * 0.8.365 (lane Z2): what the zones on the map give an attack at the by-hand table — "You and your allies gain a +2 power
 * bonus to damage rolls against enemies in the zone", "Whenever you hit a creature within the zone, that attack deals 1d6
 * extra radiant damage", "Your allies have concealment against enemies within the zone" (a -2 to those enemies' melee and
 * ranged attacks against your allies). The shared zone reader's grants (`ZoneEffects.grants`) are judged here against where
 * the attacker and the target stand and what kind of attack it is — the same reading the delve's engine makes
 * (zoneHolds1206.ts `zonePredicateHolds`).
 */
import { parseZoneText } from '@heroic4e/shared/combat/effectText.js';
import type { AttackKind, Effect, Predicate, ZoneFilter } from '@heroic4e/shared/combat/types.js';

export interface ZoneOnMap1206 {
  cells: string[];
  description?: string | null;
  label?: string | null;
  /** The token that made it, and its side. */
  ownerTokenId?: string | null;
  ownerPc?: boolean | null;
}
export interface TokenAt1206 { id: string; cells: string[]; pc: boolean }
export interface ZoneAttackTerms1206 { attack: number; damage: number; dice: string[]; reasons: string[] }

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

/** A zone filter judged against the zone's maker (owner = the token that made it). */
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

/** Does the attack's kind satisfy a modifier's own condition (an `attackType` one, alone or in an `and`)? Others pass. */
function kindHolds(p: Predicate | undefined, kind: AttackKind | null): boolean {
  if (!p || p.kind === 'always') return true;
  if (p.kind === 'attackType') return !!kind && p.any.includes(kind);
  if (p.kind === 'and') return p.all.every(q => kindHolds(q, kind));
  return true;
}

export function zoneAttackTerms1206(zones: ZoneOnMap1206[], attacker: TokenAt1206 | null, target: TokenAt1206, kind: AttackKind | null): ZoneAttackTerms1206 {
  const out: ZoneAttackTerms1206 = { attack: 0, damage: 0, dice: [], reasons: [] };
  if (!attacker) return out;
  for (const zone of zones) {
    if (!zone.description) continue;
    const z = readZone(zone.description);
    if (!z) continue;
    for (const t of [z.effects, ...(z.sides ?? [])]) {
      for (const g of t.grants ?? []) {
        if (!sideMatches(g.by, zone, attacker)) continue;
        if (g.selfIn && !inside(zone, attacker)) continue;
        if (g.targetIn && !inside(zone, target)) continue;
        if (g.targetOf && !sideMatches(g.targetOf, zone, target)) continue;
        for (const e of g.effects as Effect[]) {
          if (e.kind !== 'modifier' || !kindHolds(e.modifier.predicate, kind)) continue;
          const m = e.modifier;
          const name = zone.label || 'zone';
          if (m.applies === 'attack' && m.value) { out.attack += m.value; out.reasons.push(`${name} ${m.value > 0 ? '+' : ''}${m.value}`); }
          if (m.applies === 'damage') {
            if (m.value) out.damage += m.value;
            if (m.dice) out.dice.push(m.dice);
            if (m.value || m.dice) out.reasons.push(`${name} damage ${[m.dice, m.value ? `${m.value > 0 ? '+' : ''}${m.value}` : ''].filter(Boolean).join('')}`);
          }
        }
      }
    }
  }
  return out;
}

export interface ZoneActionEntry1206 { id: string; name: string; action: string; text: string; zoneLabel: string }

/** 0.8.365 (lane Z2, item 6): the actions the zones on the map give this creature while they stand — its owner's ("As a
 *  move action, you can move the zone 3 squares") and an occupant's ("While within the zone, you and your allies can
 *  teleport 2 squares as a move action") — as entries for the power bar, labelled "Zone: <power> — <action type>". */
export function zoneActionEntries1206(zones: Array<ZoneOnMap1206 & { id: string }>, actor: TokenAt1206 | null): ZoneActionEntry1206[] {
  if (!actor) return [];
  const out: ZoneActionEntry1206[] = [];
  for (const zone of zones) {
    if (!zone.description) continue;
    const z = readZone(zone.description);
    for (const [i, a] of (z?.actions ?? []).entries()) {
      const mine = a.who === 'owner' ? zone.ownerTokenId === actor.id : inside(zone, actor) && sideMatches(a.who, zone, actor);
      if (!mine) continue;
      const cost = a.action === 'atWill' ? 'At-Will' : a.action === 'any' ? 'Action' : `${a.action.charAt(0).toUpperCase()}${a.action.slice(1)} Action`;
      const name = zone.label || 'Zone';
      out.push({ id: `zone:${zone.id}:${i}`, name: `Zone: ${name} — ${cost}`, action: cost, text: a.text, zoneLabel: name });
    }
  }
  return out;
}
