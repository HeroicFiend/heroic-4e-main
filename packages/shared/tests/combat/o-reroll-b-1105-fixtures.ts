/**
 * 0.8.351 (lane O-REROLL-B) — shared fixtures of the O-REROLL-B engine tests: a hero (+7 vs AC 17, 2d6+4, Cha 16) and an
 * ally beside one or more orcs. Not a test file itself.
 */
import { encounter, evs, mba, monster, pc, runner, type Runner } from './harness.js';
import type { Effect, EncounterEvent, TriggerDef } from '../../src/combat/types.js';

type Spec = Extract<Effect, { kind: 'rerollDamage' }>;
export const damageReroll = (label: string, spec: Omit<Spec, 'kind'>, over: Partial<TriggerDef> = {}): TriggerDef =>
  ({ when: 'hit', who: 'self', actionCost: 'free', label, then: { effects: [{ kind: 'rerollDamage', ...spec }] }, ...over });

export function table(opts: { hero?: Parameters<typeof pc>[1]; ally?: Parameters<typeof pc>[1]; seats?: boolean; orcs?: number } = {}): Runner {
  const orcs = Array.from({ length: opts.orcs ?? 1 }, (_, i) => monster(i ? `orc${i + 1}` : 'orc', { pos: { x: 3, y: 2 + i, elev: 0 }, initiativeBonus: 0, maxHp: 200 }));
  const r = runner(encounter({
    combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [mba(7, '2d6+4')], abilities: { str: 18, con: 15, dex: 13, int: 10, wis: 12, cha: 16 }, ...(opts.seats ? { controller: 'player:u1' } : {}), ...opts.hero }),
      pc('ally', { pos: { x: 1, y: 2, elev: 0 }, initiativeBonus: 10, powers: [mba(7, '1d8+2')], ...(opts.seats ? { controller: 'player:u2' } : {}), ...opts.ally }),
      ...orcs,
    ],
    options: { autoPlayerReactions: !opts.seats },
  }));
  r.start();
  return r;
}
export const swing = (r: Runner, actorId = 'hero', targetIds = ['orc']): EncounterEvent[] => r.do({ type: 'Attack', actorId, powerId: r.at(actorId).powers[0].def.id, targetIds });
export const dealt = (events: EncounterEvent[], id = 'orc'): number => evs(events, 'DamageApplied').filter(d => d.targetId === id).reduce((n, d) => n + d.amount, 0);
