/**
 * 0.8.365 (lane Z3 — a zone's actions do what they print): the actions a zone gives (`ZoneEffects.acts`, zoneActs1206.ts) laid
 * on the bar as engine powers for as long as the zone stands — the same shape `grantedAction` lays (a granted card kept by a
 * condition on a `while zoneStands` clock; the card goes when the zone does):
 *
 *  - the owner's: "Zone: <power> — Move Action" (moving the zone), one creature in the zone (a target that must stand in it,
 *    `TargetSpec.predicate` `zone`), each creature in it (`zoneEach1206`);
 *  - a creature in the zone's ("While within the zone, you and any ally can teleport 2 squares as a move action"): laid on
 *    every creature of the side it names, usable only while it stands inside (`PowerDef.requires` `zone` `selfIn`).
 * An action that names another of the owner's cards ("You can use the Grease Attack power") is that card, used from the bar;
 * one said only keeps its reason in the power's notes. The monsters' brain may ignore them.
 */
import type { Cell, Combatant, Effect, PowerDef, Zone, ZoneAct1206, ZoneFilter } from '../types.js';
import type { Ctx } from './ctx.js';
import { addCondition, applyEffects, type EffectEnv } from './effects.js';
import { zoneHolds, zoneSideOf } from '../zoneHolds1206.js';
import { moveZoneByAct1206 } from './oGrammarDEngine.js';

const COST: Record<ZoneAct1206['action'], PowerDef['action'] | null> = {
  free: 'free', minor: 'minor', move: 'move', standard: 'standard', opportunity: null, immediate: null, atWill: 'standard', any: null,
};
const COST_WORDS: Record<string, string> = { free: 'Free Action', minor: 'Minor Action', move: 'Move Action', standard: 'Standard Action', opportunity: 'Opportunity Action', immediateReaction: 'Immediate Reaction' };

/** The engine card for one act of a zone, or null when the act is said only or names another card. */
export function zoneActPower1206(zone: Pick<Zone, 'id' | 'label'>, act: ZoneAct1206, id: string): PowerDef | null {
  const d = act.do;
  if (!d || 'power' in d) return null;
  const action = COST[act.action];
  if (!action) return null;
  const base = {
    id, name: `Zone: ${zone.label} — ${COST_WORDS[action] ?? action}`, granted: true as const, action,
    usage: { kind: 'atWill' as const }, keywords: ['zone'], kind: 'utility' as const, hit: [], miss: [],
    ...('once' in d && d.once === 'round' ? { oncePerRound: true } : {}),
    text: { effect: act.text },
  };
  if ('move' in d) return { ...base, area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' }, effect: [{ kind: 'zoneMove1206', zoneId: zone.id, squares: d.move }] } as unknown as PowerDef;
  if (d.on === 'oneInZone') {
    return { ...base, area: { kind: 'ranged', range: 20 }, targets: { count: 'one', filter: (d.filter ?? 'creature') as 'creature', predicate: { kind: 'zone', zoneId: zone.id, targetIn: true } }, effect: d.effects } as unknown as PowerDef;
  }
  if (d.on === 'eachInZone') return { ...base, area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' }, effect: [{ kind: 'zoneEach1206', zoneId: zone.id, filter: d.filter ?? 'creature', effects: d.effects }] } as unknown as PowerDef;
  return { ...base, area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' }, effect: d.effects } as unknown as PowerDef;
}

/** Lay a new zone's acts on the bars they belong to (called once the zone is on the board). */
export function layZoneActs1206(ctx: Ctx, owner: Combatant, zone: Zone): void {
  const acts = [zone.effects, ...(zone.sides ?? [])].flatMap(t => t.acts ?? []);
  for (const act of acts) {
    const holders = act.who === 'owner' ? [owner] : ctx.living().filter(c => c.kind !== 'object' && zoneSideOf(act.who as ZoneFilter, owner, c));
    for (const c of holders) {
      const def = zoneActPower1206(zone, act, ctx.nextId('gp'));
      if (!def) continue;
      if (act.who !== 'owner') def.requires = { kind: 'zone', zoneId: zone.id, selfIn: true };
      const condId = addCondition(ctx, c, 'custom', { kind: 'while', state: 'zoneStands', subjectId: c.id, zoneId: zone.id, label: `${zone.label} (act)` } as never, {
        sourceId: owner.id, sourceLabel: zone.label, data: { text: `${def.name}: ${act.text}`, grantedPowerId: def.id },
      });
      c.powers.push({ def, expended: false, ...(condId ? { grantedBy: condId } : {}), sustaining: null });
    }
  }
}

/** `zoneMove1206`: the zone moves up to its squares — to the use's origin when the seat named one, else the seat's window or
 *  the engine's pick (oGrammarDEngine `moveZoneByAct1206`). */
export function applyZoneMove1206(ctx: Ctx, actor: Combatant, e: Extract<Effect, { kind: 'zoneMove1206' }>, env: EffectEnv): { decisionId: string } | null {
  const zone = ctx.s.zones.find(z => z.id === e.zoneId);
  if (!zone) { ctx.note(`${env.label ?? 'the zone'} is gone — nothing to move`, 'info'); return null; }
  return moveZoneByAct1206(ctx, actor, zone, e.squares, (env.origin as Cell | undefined) ?? undefined);
}

/** `zoneEach1206`: the effects on each creature in the zone the filter names. */
export function applyZoneEach1206(ctx: Ctx, actor: Combatant, e: Extract<Effect, { kind: 'zoneEach1206' }>, env: EffectEnv): void {
  const zone = ctx.s.zones.find(z => z.id === e.zoneId);
  if (!zone) return;
  const owner = ctx.maybe(zone.ownerId) ?? actor;
  for (const c of ctx.living().filter(x => x.kind !== 'object' && zoneHolds(zone, x) && zoneSideOf(e.filter, owner, x))) {
    applyEffects(ctx, e.effects, { ...env, targetId: c.id, pausable: false });
  }
}
